import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, appendFileSync, chmodSync, closeSync, copyFileSync, createReadStream, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { t } from "elysia";
import { BackupEntrySchema, BackupExecutionHistoryEntrySchema, BackupSchedulerConfigSchema, BackupSchedulerUpdateSchema, BackupStatusSchema, CreatedBackupSchema, DeleteBackupResultSchema, RecoveryHistoryPageSchema, RestorePreflightSchema, RestoreRequestSchema, RestoreResultSchema } from "@operatoros/contracts/backup";
import { syncDirectory, syncFile } from "./durable-files";
import { actor } from "./core";
import type { AuthContext } from "../auth/service";
import { verifyPasswordSync } from "../auth/password";
import { isFirstAdminSetupRequired, restoreAdministratorCredentialMatches, restoreIdentityState } from "../auth/admin-state";
import { assertMigrationLedgerShape, compareSchemaVersions, CURRENT_SCHEMA_FINGERPRINT, CURRENT_SCHEMA_VERSION, ensureOperatorOSDataDirectory, ensureOperatorOSDataFile, openDatabase, operatorOSDataDirectoryMode, operatorOSDataFileMode, PROTECTED_DATABASE_BASENAME, REQUIRED_TABLES as DATABASE_REQUIRED_TABLES, schemaFingerprint, type SqliteClient } from "@operatoros/db";
import { BACKUP_ENVELOPE_MAGIC, BACKUP_ENVELOPE_VERSION, BACKUP_ENCRYPTION_ALGORITHM, backupSha256, decryptBackupFileSync, encryptBackupFileSync, hashBackupFileSync, isEncryptedBackupFile, type BackupEncryptionConfig, type BackupFileVerification } from "../security/backup-crypto";
import { appendRestoreAudit, restoreAuditReason, type RestoreAuditEvent, type RestoreAuditOutcome } from "./restore-audit";
import { performRestoreSwap, type RestoreFileSystem } from "./restore-transaction";
import { hasPendingRestoreRollback } from "./backup-scratch";
import { backupAttachmentSources, backupAttachmentsMatch, installBackupAttachments, referencedReportFiles } from "./upp-report-files";
import { extractBackupPayload, isBackupPayload, writeBackupPayload, type BackupAttachment } from "../security/backup-payload";

type Row = Record<string, any>;
type Context = any;
type DecryptedBackupFile = BackupFileVerification | { encrypted: false; encryptedSize: number; encryptedSha256: string; plaintextSize: number; plaintextSha256: string; envelope: null };
/** Filesystem capacity probe seam: bytes available to the service user (`availableBytes`) and free bytes (`freeBytes`) for the filesystem hosting the resolved path. */
export type DiskSpaceProbe = (resolvedPath: string) => { availableBytes: number; freeBytes: number };
export type SafetyConfig = { backupDir: string; destructiveOperationsEnabled: boolean; reportStorageDir?: string; backupEncryption?: BackupEncryptionConfig | null; diskSpaceProbe?: DiskSpaceProbe | null; restoreFileSystem?: RestoreFileSystem | null };

/** Stable refusal codes for the backup free-space preflight. The HTTP detail string is `"<CODE>: <message>"`. */
export const BACKUP_LOW_DISK_SPACE = "BACKUP_LOW_DISK_SPACE";
export const BACKUP_DISK_SPACE_PROBE_FAILED = "BACKUP_DISK_SPACE_PROBE_FAILED";
/** Conservative floor for the preflight minimum on small or empty databases (about 2.95 MiB). */
export const BACKUP_MINIMUM_SPACE_FLOOR_BYTES = 3_088_384;
const BACKUP_HISTORY_LIMIT = 200;
const BACKUP_AUDIT_READ_CHUNK_BYTES = 64 * 1024;
const BACKUP_STATUS_READ_CHUNK_BYTES = 64 * 1024;
const BACKUP_ENVELOPE_HEADER_MAX_BYTES = 4096;
const BACKUP_AUDIT_MAX_LINE_BYTES = 1024 * 1024;
const RECOVERY_HISTORY_LIMIT = BACKUP_HISTORY_LIMIT;
const RECOVERY_HISTORY_MAX_SCAN_BYTES = 1024 * 1024;
/** Count-based retention: keep the newest N complete backup generations. The newest backup and a backup selected for restore are never eviction candidates. */
export const BACKUP_RETENTION_LIMIT = 10;
const BACKUP_TRIGGERS = new Set(["manual", "scheduled", "pre_restore_auto"]);

const REQUIRED_OPERATIONAL_TABLES = ["attendance", "attendance_override_history", "student_enrollments"];
const backupFile = /^backup_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z(?:_\d+)?\.sqlite3$/;
let backupBusy = false;
let restoreBusy = false;

function now(): string { return new Date().toISOString().replace(/\.\d{3}Z$/, "Z"); }
function dbPath(context: AuthContext): string { return context.database.path; }
function backupRoot(config: SafetyConfig): string {
  if (config.backupDir.split(/[\\/]/).includes("..")) throw new Error("BACKUP_DIR must not contain path traversal segments.");
  const path = resolve(config.backupDir);
  if (basename(path) === PROTECTED_DATABASE_BASENAME) throw new Error("BACKUP_DIR cannot be the protected database.");
  return path;
}
function ensureRoot(config: SafetyConfig): string { const path = backupRoot(config); mkdirSync(path, { recursive: true, mode: operatorOSDataDirectoryMode() }); ensureOperatorOSDataDirectory(path); return path; }
function sha256(path: string): string { return hashBackupFileSync(path); }
function rows(context: AuthContext, sql: string, params: any[] = []): Row[] { return context.database.client.query(sql).all(...params) as Row[]; }
function row(context: AuthContext, sql: string, params: any[] = []): Row | null { return (context.database.client.query(sql).get(...params) as Row | null) ?? null; }
function fail(set: any, status: number, detail: unknown): { detail: unknown } { set.status = status; return { detail }; }
function auth(context: AuthContext, ctx: Context): any { return actor(context, ctx, { role: "admin", refreshSession: false }); }
function denied(ctx: Context): { detail: string } { return { detail: ctx.set.status === 401 ? "Authentication required" : "Insufficient permissions" }; }
function regularFile(path: string): boolean { try { return lstatSync(path).isFile(); } catch { return false; } }

// The writer emits a canonical JSON envelope, so status can validate its small header and stream the large ciphertext.
function verifyBackupArtifact(path: string, expectedSize: number, expectedChecksum: string): Row {
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before = fstatSync(descriptor, { bigint: true });
    if (!before.isFile() || before.size !== BigInt(expectedSize)) throw new Error("Backup size mismatch.");
    const header = Buffer.alloc(Math.min(expectedSize, BACKUP_ENVELOPE_HEADER_MAX_BYTES));
    let headerBytes = 0;
    while (headerBytes < header.length) {
      const bytesRead = readSync(descriptor, header, headerBytes, header.length - headerBytes, headerBytes);
      if (bytesRead === 0) break;
      headerBytes += bytesRead;
    }
    const marker = Buffer.from(',"ciphertext":"');
    const markerStart = header.subarray(0, headerBytes).indexOf(marker);
    if (markerStart < 0 || markerStart + marker.length >= headerBytes) throw new Error("Backup envelope header invalid.");
    const envelope = JSON.parse(Buffer.concat([header.subarray(0, markerStart), Buffer.from(',"ciphertext":""}')]).toString("utf8"));
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) throw new Error("Backup envelope invalid.");

    const size = expectedSize;
    const payloadStart = markerStart + marker.length;
    const payloadEnd = size - 2;
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(BACKUP_STATUS_READ_CHUNK_BYTES);
    let offset = 0;
    let payloadBytes = 0;
    let paddingStarted = false;
    let paddingBytes = 0;
    while (offset < size) {
      const bytesRead = readSync(descriptor, chunk, 0, Math.min(chunk.length, size - offset), offset);
      if (bytesRead === 0) throw new Error("Backup artifact was truncated during verification.");
      const bytes = chunk.subarray(0, bytesRead);
      hash.update(bytes);
      for (let index = Math.max(0, payloadStart - offset); index < Math.min(bytesRead, payloadEnd - offset); index += 1) {
        const byte = bytes[index]!;
        payloadBytes += 1;
        if (byte === 0x3d) {
          paddingStarted = true;
          paddingBytes += 1;
          if (paddingBytes > 2) throw new Error("Backup ciphertext encoding invalid.");
        } else if (paddingStarted || !(byte >= 0x41 && byte <= 0x5a || byte >= 0x61 && byte <= 0x7a || byte >= 0x30 && byte <= 0x39 || byte === 0x2b || byte === 0x2f)) {
          throw new Error("Backup ciphertext encoding invalid.");
        }
      }
      offset += bytesRead;
    }
    const suffix = Buffer.alloc(2);
    if (readSync(descriptor, suffix, 0, suffix.length, payloadEnd) !== suffix.length || suffix[0] !== 0x22 || suffix[1] !== 0x7d || payloadBytes === 0 || payloadBytes % 4 !== 0) throw new Error("Backup envelope ending invalid.");
    const after = fstatSync(descriptor, { bigint: true });
    if (offset !== size || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs || before.dev !== after.dev || before.ino !== after.ino) throw new Error("Backup artifact changed during verification.");
    if (hash.digest("hex") !== expectedChecksum) throw new Error("Backup checksum mismatch.");
    return envelope;
  } finally {
    closeSync(descriptor);
  }
}

function audit(root: string, event: string, values: Record<string, unknown> = {}): void {
  mkdirSync(root, { recursive: true, mode: operatorOSDataDirectoryMode() });
  ensureOperatorOSDataDirectory(root);
  const path = `${root}/backup_operations_audit.jsonl`;
  appendFileSync(path, `${JSON.stringify({ timestamp: now(), event, ...values })}\n`, { mode: operatorOSDataFileMode() });
  ensureOperatorOSDataFile(path);
}
function assertOperationsAuditWritable(root: string): void {
  const path = `${root}/backup_operations_audit.jsonl`;
  appendFileSync(path, "", { mode: operatorOSDataFileMode() });
  ensureOperatorOSDataFile(path);
}
function recordRestoreEvent(root: string, event: RestoreAuditEvent, outcome: RestoreAuditOutcome, filename: string, actor: string, operationId: string, snapshot: string | null, reason: string | null): void {
  try { appendRestoreAudit(root, { event, outcome, target_filename: backupFile.test(filename) ? filename : "unknown", authenticated_username: actor, operation_id: operationId, pre_restore_snapshot_filename: snapshot, reason }); }
  catch { console.error(`WARN: ${event} restore audit record could not be written.`); }
}

function dbSchemaVersion(database: SqliteClient): string {
  const versions = (database.query("SELECT version FROM operatoros_schema_migrations").all() as Row[]).map((value) => String(value.version));
  return versions.reduce((latest, version) => {
    const order = compareSchemaVersions(version, latest);
    return order === 1 || order === undefined && version > latest ? version : latest;
  }, versions[0] ?? CURRENT_SCHEMA_VERSION);
}

/** Scheduler next run time for the status payload: null when no schedule row exists, the scheduler is disabled, or no run time has been computed yet. */
function scheduledNextRunAt(context: AuthContext): string | null {
  try {
    const value = row(context, "SELECT enabled, next_run_at FROM backup_scheduler_config WHERE id = 1");
    return value?.enabled && value.next_run_at ? String(value.next_run_at) : null;
  } catch { return null; }
}

/** Live SQLite journal mode of the active connection; fail-safe "unknown" when the pragma cannot be read. */
function activeJournalMode(context: AuthContext): string {
  try { return String((context.database.client.query("PRAGMA journal_mode").get() as Row | null)?.journal_mode ?? "unknown"); } catch { return "unknown"; }
}

type DatabaseInspection = { integrity: string; quick: string; schemaValid: boolean; foreignKeyViolationCount: number | null; tables: Set<string>; counts: Record<string, number | null>; schema: string; identityCompatible: boolean; restoreIdentityEligible: boolean | null; restoreIdentityBlockingReason: string | null };
type InspectionMode = "restore-candidate" | "trusted-database";

function incompatibleDatabaseInspection(tables: Set<string>, schema = "unknown"): DatabaseInspection {
  return {
    integrity: "not_checked",
    quick: "not_checked",
    schemaValid: false,
    foreignKeyViolationCount: null,
    tables,
    counts: { students: null, attendance: null, enrollments: null },
    schema,
    identityCompatible: false,
    restoreIdentityEligible: null,
    restoreIdentityBlockingReason: null,
  };
}

function inspectDatabase(path: string, mode: InspectionMode = "restore-candidate"): DatabaseInspection {
  const handle = openDatabase(path, { readonly: true, validate: false });
  const database = handle.client;
  try {
    const tableList = database.query("PRAGMA main.table_list").all() as Row[];
    const mainObjects = tableList.filter((value) => value.schema === "main");
    const tables = new Set(mainObjects.filter((value) => value.type === "table").map((value) => String(value.name)));
    const ordinarySchemaObjects = mainObjects.every((value) => value.type === "table");
    const requiredTablesPresent = [...DATABASE_REQUIRED_TABLES, "operatoros_schema_migrations"].every((table) => tables.has(table));
    if (!ordinarySchemaObjects || !requiredTablesPresent) return incompatibleDatabaseInspection(tables);

    try { assertMigrationLedgerShape(database); }
    catch { return incompatibleDatabaseInspection(tables); }
    const physicalSchemaValid = schemaFingerprint(database) === CURRENT_SCHEMA_FINGERPRINT;
    if (!physicalSchemaValid && mode === "restore-candidate") return incompatibleDatabaseInspection(tables);

    const migrations = database.query("SELECT version, schema_fingerprint FROM operatoros_schema_migrations").all() as Row[];
    const currentMigration = migrations.find((value) => value.version === CURRENT_SCHEMA_VERSION);
    const schemaValid = physicalSchemaValid && currentMigration?.schema_fingerprint === CURRENT_SCHEMA_FINGERPRINT &&
      !migrations.some((value) => compareSchemaVersions(String(value.version), CURRENT_SCHEMA_VERSION) === 1);
    const schema = dbSchemaVersion(database);
    if (!schemaValid && mode === "restore-candidate") return incompatibleDatabaseInspection(tables, schema);

    const integrity = String((database.query("PRAGMA integrity_check").get() as Row | null)?.integrity_check ?? "");
    const quick = String((database.query("PRAGMA quick_check").get() as Row | null)?.quick_check ?? "");
    let foreignKeyViolationCount: number | null;
    try { foreignKeyViolationCount = database.query("PRAGMA foreign_key_check").all().length; }
    catch { foreignKeyViolationCount = null; }
    const counts: Record<string, number | null> = {};
    for (const [key, table] of Object.entries({ students: "students", attendance: "attendance", enrollments: "student_enrollments" })) {
      try { counts[key] = tables.has(table) ? Number((database.query(`SELECT COUNT(*) AS count FROM ${table}`).get() as Row).count) : null; }
      catch { counts[key] = null; }
    }
    const userColumns = new Set((database.query("PRAGMA table_info(users)").all() as Row[]).map((value) => String(value.name)));
    const sessionColumns = new Set((database.query("PRAGMA table_info(sessions)").all() as Row[]).map((value) => String(value.name)));
    const identityCompatible = ["id", "username", "password_hash", "role", "is_active", "failed_login_attempts", "locked_until"].every((value) => userColumns.has(value)) && ["id", "user_id", "token_hash", "created_at", "last_used_at", "expires_at", "absolute_expires_at", "revoked_at"].every((value) => sessionColumns.has(value));
    const restoreIdentity = mode === "restore-candidate" ? restoreIdentityState(database) : null;
    return { integrity, quick, schemaValid, foreignKeyViolationCount, tables, counts, schema, identityCompatible, restoreIdentityEligible: restoreIdentity?.eligible ?? null, restoreIdentityBlockingReason: restoreIdentity?.blockingReason ?? null };
  } finally { handle.close(); }
}

function validateSnapshot(path: string, sourceTables: Set<string>, mode: InspectionMode = "restore-candidate"): ReturnType<typeof inspectDatabase> {
  const value = inspectDatabase(path, mode);
  if (value.integrity !== "ok" || value.quick !== "ok") throw new Error("Backup integrity validation failed.");
  if (value.foreignKeyViolationCount !== 0) throw new Error("Backup foreign-key validation failed.");
  const missing = REQUIRED_OPERATIONAL_TABLES.filter((table) => !value.tables.has(table));
  if (missing.length > 0 || (sourceTables.has("student_subject_grades") && !value.tables.has("student_subject_grades"))) throw new Error(`Backup is missing required operational tables: ${missing.join(", ")}`);
  return value;
}

function nextFilename(root: string): string {
  const stamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-");
  const base = `backup_${stamp}.sqlite3`;
  const prefix = `backup_${stamp}`;
  let next = 0;
  for (const name of readdirSync(root)) {
    if (name === base || name === `${base}.meta.json`) { next = Math.max(next, 1); continue; }
    if (!name.startsWith(prefix)) continue;
    const suffix = /^_(\d+)\.sqlite3(?:\.meta\.json)?$/.exec(name.slice(prefix.length));
    if (suffix) next = Math.max(next, Number(suffix[1]) + 1);
  }
  return next === 0 ? base : base.replace(".sqlite3", `_${next}.sqlite3`);
}
function statSafe(path: string): boolean { try { statSync(path); return true; } catch { return false; } }

const defaultDiskSpaceProbe: DiskSpaceProbe = (path) => {
  const stats = statfsSync(path);
  return { availableBytes: stats.bsize * stats.bavail, freeBytes: stats.bsize * stats.bfree };
};

function diskSpaceProbeFor(config: SafetyConfig): DiskSpaceProbe { return config.diskSpaceProbe ?? defaultDiskSpaceProbe; }

/** Minimum free bytes required for the plaintext snapshot and its base64 envelope, with bounded header/manifest space and a conservative floor for small databases. */
export function minimumRequiredSpaceBytes(activeDatabasePath: string, attachmentBytes = 0): number {
  const size = statSafe(activeDatabasePath) ? statSync(activeDatabasePath).size : 0;
  const plaintextBytes = size + attachmentBytes;
  const headerBytes = BACKUP_ENVELOPE_HEADER_MAX_BYTES * (attachmentBytes > 0 ? 2 : 1);
  return Math.max(plaintextBytes + Math.ceil(plaintextBytes / 3) * 4 + headerBytes, BACKUP_MINIMUM_SPACE_FLOOR_BYTES);
}

/** Resolves the nearest existing ancestor of the backup destination so the probe covers the filesystem that will host new output and never an unrelated mount. */
function diskSpaceProbePath(root: string): string {
  let candidate = resolve(root);
  for (;;) {
    try { return realpathSync(candidate); } catch { /* not created yet: keep walking up */ }
    const parent = dirname(candidate);
    if (parent === candidate) throw new Error("Backup destination filesystem could not be resolved.");
    candidate = parent;
  }
}

/** Fails closed (503) when the capacity probe itself fails; refuses (507) when available bytes are below the documented minimum. */
function assertBackupDiskSpace(context: AuthContext, config: SafetyConfig, root: string): void {
  const attachmentBytes = referencedReportFiles(context.database.client).reduce((total, entry) => total + entry.sizeBytes, 0);
  const required = minimumRequiredSpaceBytes(dbPath(context), attachmentBytes);
  let probe: { availableBytes: number; freeBytes: number };
  try { probe = diskSpaceProbeFor(config)(diskSpaceProbePath(root)); } catch { throw Object.assign(new Error("Backup free-space probe failed; refusing to create a backup."), { status: 503, code: BACKUP_DISK_SPACE_PROBE_FAILED }); }
  if (probe.availableBytes < required) throw Object.assign(new Error(`Insufficient free disk space for backup: ${required} bytes required, ${probe.availableBytes} bytes available.`), { status: 507, code: BACKUP_LOW_DISK_SPACE });
}

function decryptedBackup(config: SafetyConfig, path: string, scratchRoot: string, operation: (path: string, artifact: DecryptedBackupFile) => Row): Row {
  if (!regularFile(path)) throw Object.assign(new Error("Backup artifact is not a regular file."), { status: 404, code: "BACKUP_ARTIFACT_INVALID" });
  if (!config.backupEncryption) throw Object.assign(new Error("BACKUP_ENCRYPTION_KEY is required for backup restore."), { status: 503, code: "BACKUP_ENCRYPTION_KEY_REQUIRED" });
  const directory = mkdtempSync(join(scratchRoot, ".operatoros-restore-api-"));
  chmodSync(directory, 0o700);
  const plaintextPath = join(directory, "snapshot.sqlite");
  try {
    let artifact: DecryptedBackupFile;
    if (isEncryptedBackupFile(path)) artifact = decryptBackupFileSync(path, plaintextPath, config.backupEncryption);
    else if (config.backupEncryption.allowLegacyPlaintext) {
      copyFileSync(path, plaintextPath);
      chmodSync(plaintextPath, 0o600);
      const size = statSync(plaintextPath).size;
      const checksum = hashBackupFileSync(plaintextPath);
      artifact = { encrypted: false, encryptedSize: size, encryptedSha256: checksum, plaintextSize: size, plaintextSha256: checksum, envelope: null };
    } else throw Object.assign(new Error("Legacy plaintext backups require explicit operator opt-in."), { status: 409, code: "LEGACY_PLAINTEXT_BACKUP_REFUSED" });
    return operation(plaintextPath, artifact);
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

function backupContents(plaintextPath: string, temporaryDirectory: string, manifest: Row): { databasePath: string; attachments: BackupAttachment[] } {
  const bundled = isBackupPayload(plaintextPath);
  if (manifest.payload_format_version == null) {
    if (bundled) throw Object.assign(new Error("Backup payload metadata is missing."), { status: 409, code: "BACKUP_METADATA_INVALID" });
    return { databasePath: plaintextPath, attachments: [] };
  }
  if (manifest.payload_format_version !== 1 || !bundled) throw Object.assign(new Error("Backup payload format is unsupported."), { status: 409, code: "BACKUP_METADATA_INVALID" });
  const extracted = extractBackupPayload(plaintextPath, join(temporaryDirectory, "contents"));
  if (statSync(extracted.databasePath).size !== manifest.sqlite_file_size_bytes ||
      statSync(plaintextPath).size !== manifest.payload_file_size_bytes ||
      extracted.attachments.length !== manifest.report_attachment_count) {
    throw Object.assign(new Error("Backup attachment metadata does not match its payload."), { status: 409, code: "BACKUP_METADATA_INVALID" });
  }
  return extracted;
}

function createBackup(context: AuthContext, config: SafetyConfig, trigger: "manual" | "scheduled" | "pre_restore_auto", preserve?: string): Row {
  if (backupBusy) throw Object.assign(new Error("Another backup execution is already active."), { status: 409 });
  const active = dbPath(context);
  if (basename(active) === PROTECTED_DATABASE_BASENAME) throw new Error("Protected database access is forbidden.");
  const root = backupRoot(config);
  const startedAt = now();
  const started = Date.now();
  backupBusy = true;
  let temporaryDirectory = "";
  try {
    if (!config.backupEncryption) throw Object.assign(new Error("BACKUP_ENCRYPTION_KEY is required. Plaintext backups are disabled."), { status: 503, code: "BACKUP_ENCRYPTION_KEY_REQUIRED" });
    assertBackupDiskSpace(context, config, root);
    ensureRoot(config);
    syncDirectory(dirname(root));
    const filename = nextFilename(root);
    temporaryDirectory = mkdtempSync(join(root, ".operatoros-backup-"));
    chmodSync(temporaryDirectory, 0o700);
    const temporary = join(temporaryDirectory, "snapshot.sqlite");
    const encryptedTemporary = join(temporaryDirectory, "backup.encrypted");
    const metadataTemporary = join(temporaryDirectory, "backup.meta.json");
    context.database.client.run("PRAGMA wal_checkpoint(TRUNCATE)");
    const bytes = context.database.client.serialize();
    writeFileSync(temporary, bytes);
    chmodSync(temporary, 0o600);
    const sourceTables = new Set((context.database.client.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Row[]).map((value) => String(value.name)));
    validateSnapshot(temporary, sourceTables, "trusted-database");
    const references = referencedReportFiles(context.database.client);
    let payloadPath = temporary;
    let payloadInfo: { databaseSizeBytes: number; payloadSizeBytes: number; attachments: { sha256: string; sizeBytes: number }[] } | null = null;
    if (references.length) {
      if (!config.reportStorageDir) throw Object.assign(new Error("UPP report storage is required for a complete backup."), { status: 503, code: "UPP_REPORT_STORAGE_UNAVAILABLE" });
      const attachments = backupAttachmentSources(context.database.client, config.reportStorageDir);
      payloadPath = join(temporaryDirectory, "full-backup.payload");
      payloadInfo = writeBackupPayload(temporary, attachments, payloadPath);
    }
    const encrypted = encryptBackupFileSync(payloadPath, encryptedTemporary, config.backupEncryption);
    const metadata = {
      filename, created_at: now(), trigger, schema_version: dbSchemaVersion(context.database.client),
      sqlite_file_size_bytes: payloadInfo?.databaseSizeBytes ?? encrypted.plaintextSize,
      ...(payloadInfo ? { payload_format_version: 1, payload_file_size_bytes: payloadInfo.payloadSizeBytes, report_attachment_count: payloadInfo.attachments.length } : {}),
      backup_file_size_bytes: encrypted.encryptedSize, sha256: encrypted.encryptedSha256, plaintext_sha256: encrypted.plaintextSha256,
      encrypted: true, format_version: 1, algorithm: "aes-256-gcm", key_id: config.backupEncryption.activeKeyId,
      source_db_path: basename(active), backup_tool_version: "1.0",
    };
    writeFileSync(metadataTemporary, `${JSON.stringify(metadata, null, 2)}\n`, { mode: operatorOSDataFileMode() });
    chmodSync(encryptedTemporary, operatorOSDataFileMode());
    chmodSync(metadataTemporary, operatorOSDataFileMode());
    syncFile(encryptedTemporary);
    syncFile(metadataTemporary);
    renameSync(encryptedTemporary, `${root}/${filename}`);
    renameSync(metadataTemporary, `${root}/${filename}.meta.json`);
    syncDirectory(temporaryDirectory);
    syncDirectory(root);
    let removedBackups: string[] = [];
    try { removedBackups = evictBeyondRetention(root, filename, preserve); }
    catch (error) { try { audit(root, "backup_retention_failed", { error: error instanceof Error ? error.constructor.name : "Error", retention_limit: BACKUP_RETENTION_LIMIT }); } catch { /* retention must not fail the published backup */ } }
    try { syncDirectory(root); }
    catch (error) { try { audit(root, "backup_retention_failed", { error: error instanceof Error ? error.constructor.name : "Error", retention_limit: BACKUP_RETENTION_LIMIT }); } catch { /* retention must not fail the published backup */ } }
    try { audit(root, "backup_succeeded", { filename, trigger, started_at: startedAt, completed_at: now(), duration_seconds: (Date.now() - started) / 1000, size_bytes: metadata.backup_file_size_bytes, checksum: metadata.sha256, integrity_verified: true, removed_backups: removedBackups }); }
    catch { console.error("WARN: backup completed but the operations audit line could not be written."); }
    return metadata;
  } catch (error) {
    try {
      if (statSync(root).isDirectory()) {
        try { audit(root, "backup_failed", { trigger, started_at: startedAt, completed_at: now(), duration_seconds: (Date.now() - started) / 1000, failure_code: typeof (error as Row)?.code === "string" ? (error as Row).code : error instanceof Error ? error.constructor.name : "Error" }); }
        catch { console.error("WARN: backup failed and the operations audit line could not be written."); }
      }
    } catch { /* no existing backup directory is available to hold failure history */ }
    throw error;
  } finally {
    try {
      if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
    } finally {
      backupBusy = false;
    }
  }
}

export function createPreResetBackup(context: AuthContext, config: SafetyConfig): string {
  return String(createBackup(context, config, "manual").filename);
}

function backupSequence(filename: string): number {
  const match = /_(\d+)\.sqlite3$/.exec(filename);
  return match ? Number(match[1]) : 0;
}
function backupTimestamp(filename: string): string {
  return /^backup_(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z)(?:_\d+)?\.sqlite3$/.exec(filename)?.[1] ?? "";
}
/** Newest first. Filename timestamp and suffix break ties when metadata timestamps have second precision. */
function compareBackupDescending(a: Row, b: Row): number {
  const byCreatedAt = String(b.created_at).localeCompare(String(a.created_at));
  if (byCreatedAt !== 0) return byCreatedAt;
  const byFilenameTimestamp = backupTimestamp(String(b.filename)).localeCompare(backupTimestamp(String(a.filename)));
  if (byFilenameTimestamp !== 0) return byFilenameTimestamp;
  const bySequence = backupSequence(String(b.filename)) - backupSequence(String(a.filename));
  return bySequence !== 0 ? bySequence : String(b.filename).localeCompare(String(a.filename));
}
function metadata(root: string): Row[] {
  return rowsFromFiles(root).sort(compareBackupDescending);
}
function rowsFromFiles(root: string): Row[] {
  const result: Row[] = [];
  for (const entry of (readdirSync(root, { withFileTypes: true }) as { name: string; isFile(): boolean }[])) {
    if (!entry.isFile() || !backupFile.test(entry.name)) continue;
    const manifest = `${root}/${entry.name}.meta.json`;
    try {
      if (!regularFile(manifest)) continue;
      const value = JSON.parse(readFileSync(manifest, "utf8"));
      const size = value.backup_file_size_bytes ?? value.sqlite_file_size_bytes;
      if (typeof value.created_at !== "string" || !Number.isFinite(Date.parse(value.created_at)) ||
        !BACKUP_TRIGGERS.has(value.trigger) || !Number.isSafeInteger(size) || size <= 0 ||
        typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256) ||
        typeof value.schema_version !== "string" || !value.schema_version ||
        value.format_version != null && !Number.isSafeInteger(value.format_version) ||
        value.algorithm != null && typeof value.algorithm !== "string" || value.key_id != null && typeof value.key_id !== "string") continue;
      result.push({ filename: entry.name, created_at: value.created_at, trigger: value.trigger, size, checksum: value.sha256, schema_version: value.schema_version, encrypted: value.encrypted === true, format_version: value.format_version ?? null, algorithm: value.algorithm ?? null, key_id: value.key_id ?? null });
    } catch { /* incomplete pairs stay invisible */ }
  }
  return result;
}

function verifiedBackup(root: string, filename: string): string {
  if (!backupFile.test(filename)) throw Object.assign(new Error("Invalid backup filename."), { status: 404 });
  const path = `${root}/${filename}`;
  if (!regularFile(path) || !regularFile(`${path}.meta.json`)) throw Object.assign(new Error("Backup not found."), { status: 404 });
  return path;
}

const TAR_BLOCK_BYTES = 512;
const TAR_MAX_OCTAL_SIZE = (1n << 33n) - 1n;

type TarMember = { name: string; path: string; fd: number | null; size: bigint; stream: ReturnType<typeof createReadStream> | null };

function openTarMember(name: string, path: string): TarMember {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile()) throw Object.assign(new Error("Backup artifact and metadata must be regular files."), { status: 404 });
    return { name, path, fd, size: stat.size, stream: null };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

function closeTarMembers(members: TarMember[]): void {
  for (const member of members) {
    member.stream?.destroy();
    if (member.fd !== null) {
      try { closeSync(member.fd); } catch { /* cleanup after a canceled or failed response is best-effort */ }
      member.fd = null;
    }
  }
}

function writeTarOctal(header: Buffer, value: bigint, offset: number, length: number): void {
  const digits = value.toString(8);
  if (digits.length > length - 1) throw new Error("Tar header value exceeds its octal field.");
  header.write(digits.padStart(length - 1, "0"), offset, length - 1, "ascii");
  header[offset + length - 1] = 0;
}

function tarHeader(name: string, size: bigint, modifiedAt: bigint, type: "0" | "x" = "0"): Buffer {
  if (Buffer.byteLength(name) > 100) throw new Error("Backup filename cannot be represented in a tar header.");
  const header = Buffer.alloc(TAR_BLOCK_BYTES);
  header.write(name, 0, 100, "utf8");
  writeTarOctal(header, 0o600n, 100, 8);
  writeTarOctal(header, 0n, 108, 8);
  writeTarOctal(header, 0n, 116, 8);
  writeTarOctal(header, size, 124, 12);
  writeTarOctal(header, modifiedAt, 136, 12);
  header.fill(0x20, 148, 156);
  header[156] = type === "x" ? 0x78 : 0x30;
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(checksum.toString(8).padStart(6, "0"), 148, 6, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function paxRecord(key: string, value: string): Buffer {
  const field = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(field) + 1;
  for (;;) {
    const record = `${length}${field}`;
    const actualLength = Buffer.byteLength(record);
    if (actualLength === length) return Buffer.from(record);
    length = actualLength;
  }
}

function tarPadding(size: bigint): number {
  return Number((BigInt(TAR_BLOCK_BYTES) - size % BigInt(TAR_BLOCK_BYTES)) % BigInt(TAR_BLOCK_BYTES));
}

async function* tarBundle(members: TarMember[]): AsyncGenerator<Buffer> {
  try {
    const modifiedAt = BigInt(Math.floor(Date.now() / 1000));
    for (const member of members) {
      const oversized = member.size > TAR_MAX_OCTAL_SIZE;
      if (oversized) {
        const pax = paxRecord("size", member.size.toString());
        yield tarHeader(`PaxHeaders/${member.name}`, BigInt(pax.length), modifiedAt, "x");
        yield pax;
        const paxPadding = tarPadding(BigInt(pax.length));
        if (paxPadding) yield Buffer.alloc(paxPadding);
      }
      yield tarHeader(member.name, oversized ? 0n : member.size, modifiedAt);
      if (member.fd === null) throw new Error("Backup bundle file handle is unavailable.");
      const stream = createReadStream(member.path, { fd: member.fd, autoClose: true });
      member.fd = null;
      member.stream = stream;
      try {
        let streamedSize = 0n;
        for await (const chunk of stream) {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          streamedSize += BigInt(bytes.byteLength);
          yield bytes;
        }
        if (streamedSize !== member.size) throw new Error("Backup bundle file changed during download.");
      } finally {
        member.stream = null;
        stream.destroy();
      }
      const padding = tarPadding(member.size);
      if (padding) yield Buffer.alloc(padding);
    }
    yield Buffer.alloc(TAR_BLOCK_BYTES * 2);
  } finally {
    closeTarMembers(members);
  }
}

function backupFileStream(path: string): ReadableStream<Uint8Array> {
  const member = openTarMember(basename(path), path);
  try {
    if (member.fd === null) throw new Error("Backup file handle is unavailable.");
    const stream = createReadStream(member.path, { fd: member.fd, autoClose: true });
    member.fd = null;
    member.stream = stream;
    const body = Readable.toWeb(stream) as ReadableStream<Uint8Array>;
    member.stream = null;
    return body;
  } catch (error) {
    closeTarMembers([member]);
    throw error;
  }
}

function backupBundleStream(filename: string, path: string): ReadableStream<Uint8Array> {
  const members: TarMember[] = [];
  try {
    members.push(openTarMember(filename, path));
    members.push(openTarMember(`${filename}.meta.json`, `${path}.meta.json`));
    return Readable.toWeb(Readable.from(tarBundle(members))) as ReadableStream<Uint8Array>;
  } catch (error) {
    closeTarMembers(members);
    throw error;
  }
}

function deleteBackup(root: string, filename: string): void {
  const path = verifiedBackup(root, filename);
  rmSync(path);
  rmSync(`${path}.meta.json`);
  audit(root, "backup_deleted", { filename });
}

/**
 * Best-effort cleanup after a backup pair is published. Only complete, visible
 * pairs beyond the newest `BACKUP_RETENTION_LIMIT` are candidates. The newest
 * backup, an explicitly preserved restore source, and any file that cannot be
 * removed are skipped. Cleanup never turns a verified backup into a failure.
 */
export function evictBeyondRetention(root: string, newest: string, preserve?: string): string[] {
  const entries = metadata(root);
  if (entries.length <= BACKUP_RETENTION_LIMIT) return [];
  const keep = new Set(entries.slice(0, BACKUP_RETENTION_LIMIT).map((entry) => String(entry.filename)));
  keep.add(newest);
  if (preserve) keep.add(preserve);
  const removed: string[] = [];
  for (const entry of entries.slice(BACKUP_RETENTION_LIMIT)) {
    const filename = String(entry.filename);
    if (keep.has(filename)) continue;
    const path = `${root}/${filename}`;
    if (!statSafe(path) || !statSafe(`${path}.meta.json`)) continue;
    try {
      rmSync(path);
      rmSync(`${path}.meta.json`, { force: true });
    } catch (error) {
      try { audit(root, "backup_eviction_skipped", { filename, reason: error instanceof Error ? error.constructor.name : "Error", retention_limit: BACKUP_RETENTION_LIMIT }); } catch { /* retention must not fail the published backup */ }
      continue;
    }
    removed.push(filename);
    try { audit(root, "backup_evicted", { filename, trigger: entry.trigger ?? null, size_bytes: entry.size ?? null, reason: "retention_limit", retention_limit: BACKUP_RETENTION_LIMIT }); } catch { /* retention must not fail the published backup */ }
  }
  return removed;
}

function readBackupExecutionHistory(root: string): { entries: Row[]; latestAttemptKnown: boolean } {
  const path = join(root, "backup_operations_audit.jsonl");
  let descriptor: number | null = null;
  let size: number;
  try {
    const entry = lstatSync(path);
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error("BACKUP_AUDIT_INVALID");
    descriptor = openSync(path, "r");
    const opened = fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== entry.dev || opened.ino !== entry.ino || !Number.isSafeInteger(opened.size)) throw new Error("BACKUP_AUDIT_INVALID");
    size = opened.size;
  } catch (error) {
    if (descriptor !== null) closeSync(descriptor);
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { entries: [], latestAttemptKnown: false };
    throw error;
  }
  const history: Row[] = [];
  let latestBackupAttemptFound = false;
  let latestAttemptKnown = size === 0;
  const addLine = (line: Buffer, offset: number): "empty" | "other" | "backup" | "invalid" => {
    if (line.length === 0) return "empty";
    if (line.length > BACKUP_AUDIT_MAX_LINE_BYTES) return "invalid";
    try {
      const event = JSON.parse(line.toString("utf8")) as Row;
      if (event.event !== "backup_succeeded" && event.event !== "backup_failed") return "other";
      const filename = typeof event.filename === "string" && backupFile.test(event.filename) ? event.filename : null;
      let manifest: Row | null = null;
      if (filename) {
        try {
          const manifestPath = join(root, `${filename}.meta.json`);
          const file = lstatSync(manifestPath);
          if (file.isFile() && !file.isSymbolicLink()) manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Row;
        } catch { /* old/evicted artifacts have no readable manifest */ }
      }
      const completedAt = typeof event.completed_at === "string" ? event.completed_at : typeof event.timestamp === "string" ? event.timestamp : null;
      const rawTrigger = String(event.trigger ?? manifest?.trigger ?? "manual").toUpperCase();
      const errorMessage = typeof event.failure_code === "string" ? event.failure_code : typeof event.error === "string" ? event.error : "Backup failed";
      const manifestBackupSize = manifest?.backup_file_size_bytes;
      const manifestSqliteSize = manifest?.sqlite_file_size_bytes;
      history.push({
        id: offset + 1,
        backup_filename: filename,
        started_at: typeof event.started_at === "string" ? event.started_at : completedAt ?? "",
        completed_at: completedAt,
        duration_seconds: Number.isFinite(event.duration_seconds) ? event.duration_seconds : null,
        status: event.event === "backup_succeeded" ? "SUCCESS" : "FAILED",
        error_message: event.event === "backup_failed" ? errorMessage : null,
        trigger_type: rawTrigger,
        size_bytes: Number.isFinite(event.size_bytes) ? event.size_bytes : Number.isFinite(manifestBackupSize) ? manifestBackupSize : Number.isFinite(manifestSqliteSize) ? manifestSqliteSize : null,
        checksum: typeof event.checksum === "string" ? event.checksum : manifest?.sha256 ?? null,
        integrity_verified: event.event === "backup_succeeded" && typeof event.integrity_verified === "boolean" ? event.integrity_verified : null,
        removed_backups: Array.isArray(event.removed_backups) ? event.removed_backups.filter((value: unknown) => typeof value === "string" && backupFile.test(value)) : [],
      });
      return "backup";
    } catch { return "invalid"; /* a partial final line or malformed legacy record is not a backup execution */ }
  };
  try {
    if (size > 0) {
      const finalByte = Buffer.allocUnsafe(1);
      if (readSync(descriptor!, finalByte, 0, 1, size - 1) !== 1) throw new Error("BACKUP_AUDIT_CHANGED");
      latestAttemptKnown = finalByte[0] === 0x0a;
    }
    let position = size;
    let partial = Buffer.alloc(0);
    let skippingOversizedLine = false;
    while (position > 0 && history.length < BACKUP_HISTORY_LIMIT) {
      const length = Math.min(BACKUP_AUDIT_READ_CHUNK_BYTES, position);
      position -= length;
      const chunk = Buffer.allocUnsafe(length);
      let bytesRead = 0;
      while (bytesRead < length) {
        const count = readSync(descriptor!, chunk, bytesRead, length - bytesRead, position + bytesRead);
        if (count === 0) throw new Error("BACKUP_AUDIT_CHANGED");
        bytesRead += count;
      }
      const combined = skippingOversizedLine ? chunk : Buffer.concat([chunk, partial]);
      let end = combined.length;
      let newline = combined.lastIndexOf(0x0a);
      let skipRightFragment: boolean = skippingOversizedLine;
      while (newline >= 0 && history.length < BACKUP_HISTORY_LIMIT) {
        const result = skipRightFragment ? "invalid" : addLine(combined.subarray(newline + 1, end), position + newline + 1);
        if (!latestBackupAttemptFound) {
          if (result === "invalid") latestAttemptKnown = false;
          if (result === "backup") latestBackupAttemptFound = true;
        }
        skipRightFragment = false;
        end = newline;
        if (newline === 0) break;
        newline = combined.lastIndexOf(0x0a, newline - 1);
      }
      partial = skipRightFragment ? Buffer.alloc(0) : combined.subarray(0, end);
      skippingOversizedLine = skipRightFragment || partial.length > BACKUP_AUDIT_MAX_LINE_BYTES;
      if (skippingOversizedLine) partial = Buffer.alloc(0);
    }
    if (position === 0 && history.length < BACKUP_HISTORY_LIMIT && partial.length > 0) {
      const result = addLine(partial, 0);
      if (!latestBackupAttemptFound) {
        if (result === "invalid") latestAttemptKnown = false;
        if (result === "backup") latestBackupAttemptFound = true;
      }
    } else if (position === 0 && skippingOversizedLine && !latestBackupAttemptFound) latestAttemptKnown = false;
  } finally {
    closeSync(descriptor);
  }
  return { entries: history, latestAttemptKnown };
}

function recoveryHistoryCursorError(): Error & { code: string; status: number } {
  return Object.assign(new Error("Recovery history changed. Refresh and try again."), { code: "RECOVERY_HISTORY_CURSOR_STALE", status: 409 });
}

function readRecoveryAuditBytes(descriptor: number, position: number, length: number): Buffer {
  const buffer = Buffer.allocUnsafe(length);
  let bytesRead = 0;
  while (bytesRead < length) {
    const count = readSync(descriptor, buffer, bytesRead, length - bytesRead, position + bytesRead);
    if (count === 0) throw recoveryHistoryCursorError();
    bytesRead += count;
  }
  return buffer;
}

function readRecoveryHistory(root: string, encodedCursor?: string): { entries: Row[]; next_cursor: string | null } {
  const path = join(root, "backup_restore_audit.jsonl");
  let cursor: { dev: number; ino: number; offset: number; fingerprint: string } | null = null;
  if (encodedCursor !== undefined) {
    try {
      if (encodedCursor.length > 256 || !/^[A-Za-z0-9_-]+$/.test(encodedCursor)) throw new Error();
      const decoded = Buffer.from(encodedCursor, "base64url").toString("utf8");
      const value = JSON.parse(decoded);
      if (Buffer.from(decoded).toString("base64url") !== encodedCursor || !Number.isSafeInteger(value.dev) || !Number.isSafeInteger(value.ino) || !Number.isSafeInteger(value.offset) || value.offset < 1 || typeof value.fingerprint !== "string" || !/^[a-f\d]{64}$/.test(value.fingerprint)) throw new Error();
      cursor = value;
    } catch { throw recoveryHistoryCursorError(); }
  }
  let descriptor: number | null = null;
  let fileSize: number;
  let head: string;
  let dev: number;
  let ino: number;
  try {
    const entry = lstatSync(path);
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error("BACKUP_AUDIT_INVALID");
    descriptor = openSync(path, "r");
    const opened = fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== entry.dev || opened.ino !== entry.ino || !Number.isSafeInteger(opened.size) || !Number.isSafeInteger(opened.dev) || !Number.isSafeInteger(opened.ino)) throw new Error("BACKUP_AUDIT_INVALID");
    fileSize = opened.size;
    dev = opened.dev;
    ino = opened.ino;
    const prefixLength = Math.min(fileSize, 256);
    const prefix = readRecoveryAuditBytes(descriptor, 0, prefixLength);
    head = backupSha256(prefix);
  } catch (error) {
    if (descriptor !== null) closeSync(descriptor);
    if ((error as NodeJS.ErrnoException).code === "ENOENT" && cursor === null) return { entries: [], next_cursor: null };
    if (cursor !== null && (error as NodeJS.ErrnoException).code === "ENOENT") throw recoveryHistoryCursorError();
    throw error;
  }

  try {
    if (cursor && (cursor.dev !== dev || cursor.ino !== ino || cursor.offset >= fileSize)) throw recoveryHistoryCursorError();
    if (cursor) {
      const anchorStart = Math.max(0, cursor.offset - 256);
      const anchor = backupSha256(readRecoveryAuditBytes(descriptor, anchorStart, cursor.offset - anchorStart));
      if (backupSha256(Buffer.from(`${head}:${anchor}`)) !== cursor.fingerprint) throw recoveryHistoryCursorError();
    }
    const endOffset = cursor?.offset ?? fileSize;
    if (endOffset === 0) return { entries: [], next_cursor: null };
    const scanStart = Math.max(0, endOffset - RECOVERY_HISTORY_MAX_SCAN_BYTES);
    const buffer = readRecoveryAuditBytes(descriptor, scanStart, endOffset - scanStart);
    const firstNewline = scanStart === 0 ? 0 : buffer.indexOf(0x0a);
    const contentStart = scanStart === 0 ? 0 : firstNewline < 0 ? buffer.length : firstNewline + 1;

    const entries: Row[] = [];
    let oldestEntryOffset: number | null = null;
    const addLine = (line: Buffer, offset: number): void => {
      try {
        const event = JSON.parse(line.toString("utf8")) as Row;
        const text = (candidate: unknown): string | null => typeof candidate === "string" ? candidate : null;
        entries.push({
          timestamp: text(event.timestamp),
          filename: text(event.target_filename),
          event: text(event.event),
          actor_display: text(event.authenticated_username) ?? "unknown",
          result: text(event.outcome),
          safe_reason_code: text(event.reason),
          operation_reference_id: text(event.request_context?.operation_id),
          safety_backup_filename: text(event.pre_restore_snapshot_filename),
        });
        oldestEntryOffset = offset;
      } catch { /* malformed or partial lines are not recovery events */ }
    };

    let end = buffer.length;
    while (end > contentStart && entries.length < RECOVERY_HISTORY_LIMIT) {
      const newline = buffer.lastIndexOf(0x0a, end - 1);
      if (newline < contentStart) {
        if (contentStart < end) addLine(buffer.subarray(contentStart, end), scanStart + contentStart);
        break;
      }
      const lineStart = newline + 1;
      if (lineStart < end) addLine(buffer.subarray(lineStart, end), scanStart + lineStart);
      end = newline;
    }
    const nextOffset = entries.length === RECOVERY_HISTORY_LIMIT ? oldestEntryOffset : scanStart > 0 ? (contentStart < buffer.length ? scanStart + contentStart : scanStart) : null;
    const next_cursor = nextOffset !== null && nextOffset > 0 && nextOffset < endOffset
      ? Buffer.from(JSON.stringify({ dev, ino, offset: nextOffset, fingerprint: backupSha256(Buffer.from(`${head}:${backupSha256(readRecoveryAuditBytes(descriptor, Math.max(0, nextOffset - 256), Math.min(256, nextOffset)))}`)) })).toString("base64url")
      : null;
    return { entries, next_cursor };
  } finally {
    closeSync(descriptor);
  }
}

function statusPayload(context: AuthContext, config: SafetyConfig): Row {
  const root = backupRoot(config); const active = dbPath(context);
  let entries: Row[] = [];
  let available = false;
  let incomplete = false;
  try {
    const destination = diskSpaceProbePath(root);
    available = statSync(destination).isDirectory();
    accessSync(destination, constants.R_OK | constants.W_OK | constants.X_OK);
    if (statSafe(root)) {
      entries = metadata(root);
      const generations = new Set(readdirSync(root).map((name) => name.replace(/\.meta\.json$/, "")).filter((name) => backupFile.test(name)));
      incomplete = generations.size !== entries.length;
    }
  } catch { available = false; }
  const latest = entries[0] ?? null;
  let actualSize: number | null = null;
  let checksumStatus: string | null = latest ? "failed" : null;
  if (latest) {
    try {
      const path = join(root, latest.filename);
      const stats = statSync(path);
      actualSize = stats.size;
      if (!stats.isFile() || stats.size <= 0 || stats.size !== latest.size) throw new Error("Backup size mismatch.");
      const manifest = JSON.parse(readFileSync(`${path}.meta.json`, "utf8"));
      if (manifest.filename !== latest.filename || manifest.source_db_path !== basename(active) ||
        !Number.isFinite(Date.parse(latest.created_at)) || !BACKUP_TRIGGERS.has(manifest.trigger) || !Number.isSafeInteger(manifest.sqlite_file_size_bytes) || manifest.sqlite_file_size_bytes <= 0 ||
        manifest.backup_file_size_bytes !== stats.size || typeof manifest.schema_version !== "string" || !manifest.schema_version ||
        typeof manifest.plaintext_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(manifest.plaintext_sha256)) throw new Error("Backup metadata invalid.");
      const envelope = verifyBackupArtifact(path, stats.size, latest.checksum);
      if (envelope.magic !== BACKUP_ENVELOPE_MAGIC || manifest.encrypted !== true || manifest.format_version !== BACKUP_ENVELOPE_VERSION || manifest.format_version !== envelope.version || manifest.algorithm !== BACKUP_ENCRYPTION_ALGORITHM || manifest.algorithm !== envelope.algorithm || manifest.key_id !== envelope.keyId || latest.encrypted !== true || latest.format_version !== envelope.version || latest.algorithm !== envelope.algorithm || latest.key_id !== envelope.keyId) throw new Error("Backup metadata mismatch.");
      checksumStatus = "verified";
    } catch { /* fail closed; creation-time checks do not verify the current artifact */ }
  }
  const minimumRequired = minimumRequiredSpaceBytes(active);
  let probeValues: { availableBytes: number; freeBytes: number } | null = null;
  try {
    const value = diskSpaceProbeFor(config)(diskSpaceProbePath(root));
    if (Number.isFinite(value.availableBytes) && value.availableBytes >= 0 && Number.isFinite(value.freeBytes) && value.freeBytes >= 0) probeValues = value;
  } catch { /* fail-safe: unknown capacity is never reported as healthy */ }
  const lowSpace = probeValues === null || probeValues.availableBytes < minimumRequired;
  let history: { entries: Row[]; latestAttemptKnown: boolean } = { entries: [], latestAttemptKnown: false };
  try { history = readBackupExecutionHistory(root); } catch { /* history failure is represented as unknown outcome, not a failed artifact check */ }
  const historyEntries = history.latestAttemptKnown ? history.entries : [];
  const latestAttempt = historyEntries[0] ?? null;
  const lastSuccessful = historyEntries.find((entry) => entry.status === "SUCCESS");
  const lastFailed = historyEntries.find((entry) => entry.status === "FAILED");
  const latestOutcome = latestAttempt?.status === "FAILED" ? "FAILED" : latestAttempt?.status === "SUCCESS" && latestAttempt.backup_filename === latest?.filename ? "SUCCESS" : null;
  const health = restoreBusy ? "RESTORE_IN_PROGRESS" : backupBusy ? "BACKUP_IN_PROGRESS" : !available ? "DESTINATION_UNAVAILABLE" : incomplete ? "UNKNOWN" : !latest ? "NO_BACKUP" : checksumStatus !== "verified" || probeValues === null ? "UNKNOWN" : lowSpace ? "LOW_DISK_SPACE" : latestAttempt?.status === "FAILED" ? "LAST_BACKUP_FAILED" : "HEALTHY";
  return { health_state: health, last_successful_backup_at: lastSuccessful?.completed_at ?? null, last_failed_backup_at: lastFailed?.completed_at ?? null, last_failure_code: lastFailed?.error_message ?? null, last_failure_message: lastFailed ? "The most recent backup attempt failed." : null, latest_backup_filename: latest?.filename ?? null, latest_backup_type: latest?.trigger ?? null, latest_backup_size_bytes: actualSize, latest_backup_checksum_status: checksumStatus, latest_backup_integrity_status: latest ? "not_checked" : null, latest_backup_schema_version: latest?.schema_version ?? null, latest_backup_encrypted: latest?.encrypted ?? false, latest_backup_key_id: latest?.key_id ?? null, backup_encryption_configured: Boolean(config.backupEncryption), backup_age_seconds: latest ? Math.max(0, Math.floor((Date.now() - Date.parse(latest.created_at)) / 1000)) : null, next_scheduled_backup_at: scheduledNextRunAt(context), backup_count: entries.length, retention_limit: BACKUP_RETENTION_LIMIT, backup_directory_display: basename(root), backup_directory_available: available, free_space_bytes: probeValues?.availableBytes ?? null, minimum_required_space_bytes: minimumRequired, low_space: lowSpace, backup_in_progress: backupBusy, restore_in_progress: restoreBusy, generated_at_utc: now(), latest_backup_timestamp: latest?.created_at ?? null, latest_backup_outcome: latestOutcome, free_disk_space_bytes: probeValues?.freeBytes ?? null, database_basename: basename(active), sqlite_journal_mode: activeJournalMode(context), destructive_operations_enabled: config.destructiveOperationsEnabled, authentication_available: true, restore_support_mode: "single_process_only", restore_requires_admin: true, restore_requires_reauthentication: true, restore_multi_worker_safe: false };
}

function schedulerPayload(value: Row): Row {
  return { ...value, enabled: Boolean(value.enabled), interval_minutes: Number(value.interval_minutes), hour_utc: Number(value.hour_utc), minute_utc: Number(value.minute_utc), weekday_utc: Number(value.weekday_utc), keep_daily: Number(value.keep_daily), keep_weekly: Number(value.keep_weekly), keep_monthly: Number(value.keep_monthly), next_run_at: value.next_run_at ?? null };
}

function preflight(context: AuthContext, config: SafetyConfig, filename: string): Row {
  if (!backupFile.test(filename)) throw Object.assign(new Error("Invalid backup filename."), { status: 400 });
  if (hasPendingRestoreRollback(dbPath(context))) throw Object.assign(new Error("RESTORE_RECOVERY_PENDING: resolve the existing rollback database through operator recovery before retrying restore."), { status: 409, code: "RESTORE_RECOVERY_PENDING" });
  const root = backupRoot(config); const target = `${root}/${filename}`;
  if (!regularFile(target) || !regularFile(`${target}.meta.json`)) throw Object.assign(new Error("Backup artifact and metadata must be regular files."), { status: 404, code: "BACKUP_ARTIFACT_INVALID" });
  const manifest = JSON.parse(readFileSync(`${target}.meta.json`, "utf8"));
  return decryptedBackup(config, target, dirname(dbPath(context)), (plaintextPath, artifact) => {
    const sourceChecksum = artifact.encryptedSha256;
    if (manifest.sha256 !== sourceChecksum) throw Object.assign(new Error("Backup checksum verification failed."), { status: 409, code: "BACKUP_CHECKSUM_MISMATCH" });
    if (artifact.encrypted) {
      const envelope = artifact.envelope;
      const plaintextSize = statSync(plaintextPath).size;
      const expectedPayloadSize = manifest.payload_format_version === 1 ? manifest.payload_file_size_bytes : manifest.sqlite_file_size_bytes;
      if (manifest.encrypted !== true || manifest.filename !== filename || manifest.source_db_path !== basename(dbPath(context)) ||
        manifest.created_at === undefined || !Number.isFinite(Date.parse(manifest.created_at)) || !BACKUP_TRIGGERS.has(manifest.trigger) ||
        manifest.format_version !== envelope.version || manifest.algorithm !== envelope.algorithm || manifest.key_id !== envelope.keyId ||
        manifest.backup_file_size_bytes !== artifact.encryptedSize || expectedPayloadSize !== plaintextSize ||
        manifest.plaintext_sha256 !== artifact.plaintextSha256) throw Object.assign(new Error("Backup metadata does not match the encrypted artifact."), { status: 409, code: "BACKUP_METADATA_INVALID" });
    }
    const contents = backupContents(plaintextPath, dirname(plaintextPath), manifest);
    const source = inspectDatabase(contents.databasePath);
    if (source.schemaValid) {
      const candidate = openDatabase(contents.databasePath, { readonly: true, validate: false });
      try {
        if (!backupAttachmentsMatch(candidate.client, contents.attachments)) {
          const code = contents.attachments.length ? "BACKUP_ATTACHMENTS_INVALID" : "BACKUP_ATTACHMENTS_MISSING";
          throw Object.assign(new Error("Backup attachment references do not match its database."), { status: 409, code });
        }
      } finally { candidate.close(); }
    }
    const active = source.schemaValid ? inspectDatabase(dbPath(context), "trusted-database") : incompatibleDatabaseInspection(new Set());
    const activeChecksum = backupSha256(context.database.client.serialize()); const plaintextChecksum = sha256(contents.databasePath);
    if (artifact.encrypted && source.schema !== "unknown" && manifest.schema_version !== source.schema) throw Object.assign(new Error("Backup schema metadata does not match the encrypted artifact."), { status: 409, code: "BACKUP_METADATA_INVALID" });
    const attachmentStorageReady = contents.attachments.length === 0 || Boolean(config.reportStorageDir);
    const same = plaintextChecksum === activeChecksum; const compatible = source.schemaValid && source.schema === active.schema && source.identityCompatible;
    const classification = same ? "NO_CHANGE" : !compatible ? "SCHEMA_INCOMPATIBLE" : "LOW_IMPACT";
    const reasons = [
      ...(same ? ["source_identical_to_active"] : []),
      ...(classification === "SCHEMA_INCOMPATIBLE" ? ["schema_incompatible"] : []),
      ...(source.integrity !== "ok" && source.integrity !== "not_checked" ? ["integrity_check_failed"] : []),
      ...(source.quick !== "ok" && source.quick !== "not_checked" ? ["quick_check_failed"] : []),
      ...(source.foreignKeyViolationCount === null && source.schemaValid ? ["foreign_key_check_unavailable"] : source.foreignKeyViolationCount !== null && source.foreignKeyViolationCount > 0 ? ["foreign_key_violations"] : []),
      ...(source.restoreIdentityBlockingReason ? [source.restoreIdentityBlockingReason] : []),
      ...(!attachmentStorageReady ? ["upp_report_storage_unavailable"] : []),
    ];
    const sourceStudents = source.counts.students ?? null;
    const sourceAttendance = source.counts.attendance ?? null;
    const sourceEnrollments = source.counts.enrollments ?? null;
    const activeStudents = active.counts.students ?? null;
    const activeAttendance = active.counts.attendance ?? null;
    const activeEnrollments = active.counts.enrollments ?? null;
    const delta = (sourceCount: number | null, activeCount: number | null) => sourceCount === null || activeCount === null ? null : sourceCount - activeCount;
    const createdAt = typeof manifest.created_at === "string" && Number.isFinite(Date.parse(manifest.created_at)) ? manifest.created_at : undefined;
    const sizeBytes = Number.isSafeInteger(manifest.backup_file_size_bytes) && manifest.backup_file_size_bytes >= 0 ? manifest.backup_file_size_bytes : Number.isSafeInteger(manifest.sqlite_file_size_bytes) && manifest.sqlite_file_size_bytes >= 0 ? manifest.sqlite_file_size_bytes : statSync(plaintextPath).size;
    return { source: { filename, backup_type: typeof manifest.trigger === "string" ? manifest.trigger : undefined, created_at: createdAt, age_seconds: createdAt ? Math.max(0, Math.floor((Date.now() - Date.parse(createdAt)) / 1000)) : undefined, size_bytes: sizeBytes, sha256: sourceChecksum, checksum_matches_manifest: sourceChecksum === manifest.sha256, encrypted: manifest.encrypted === true, format_version: Number.isSafeInteger(manifest.format_version) ? manifest.format_version : null, algorithm: typeof manifest.algorithm === "string" ? manifest.algorithm : null, key_id: typeof manifest.key_id === "string" ? manifest.key_id : null, integrity_check: source.integrity, quick_check: source.quick, foreign_key_violation_count: source.foreignKeyViolationCount, schema_version: source.schema, identity_compatible: source.identityCompatible, application_compatible: compatible, restore_eligible: classification === "LOW_IMPACT" && source.integrity === "ok" && source.quick === "ok" && source.foreignKeyViolationCount === 0 && source.restoreIdentityEligible === true && attachmentStorageReady, blocking_reasons: reasons, warning_reasons: [] }, active: { active_sha256: activeChecksum, active_schema_version: active.schema, active_students: activeStudents, active_attendance: activeAttendance, active_enrollments: activeEnrollments, source_students: sourceStudents, source_attendance: sourceAttendance, source_enrollments: sourceEnrollments, student_delta: delta(sourceStudents, activeStudents), attendance_delta: delta(sourceAttendance, activeAttendance), enrollment_delta: delta(sourceEnrollments, activeEnrollments), same_database_content: same, source_is_older: null, possible_data_loss: same ? false : null, sessions_will_be_revoked: true, restart_required: true, pre_restore_backup_will_be_created: true }, impact_classification: classification };
  });
}

function missingRestoreFields(body: Row): string[] { return ["acknowledge_complete_replacement", "acknowledge_session_revocation", "acknowledge_restart_required", "acknowledge_safety_backup", "expected_source_sha256", "expected_active_sha256"].filter((key) => body[key] === undefined); }
function restoreValidationError(set: any, fields: string[]): { detail: unknown } { set.status = 422; return { detail: fields.map((field) => ({ loc: ["body", field], msg: "Field required", type: "missing" })) }; }

function restoredAdministratorCredentialsMatch(client: SqliteClient, body: Row, operator: { username: string }): boolean {
  return isFirstAdminSetupRequired(client) ||
    restoreAdministratorCredentialMatches(client, operator.username, body.current_password) ||
    restoreAdministratorCredentialMatches(client, body.candidate_admin_username, body.candidate_admin_password);
}

function restore(context: AuthContext, config: SafetyConfig, filename: string, body: Row, operator: { id: number; username: string }, operationId: string): Row {
  const root = backupRoot(config);
  let checked: Row;
  try {
    if (!config.destructiveOperationsEnabled) throw Object.assign(new Error("Destructive operations are disabled."), { status: 403, code: "RESTORE_DISABLED" });
    if (!body.current_password || !body.confirmation_filename || !body.confirmation_phrase) throw Object.assign(new Error("Restore fields are required."), { status: 422, code: "RESTORE_FIELDS_REQUIRED" });
    const user = row(context, "SELECT password_hash FROM users WHERE id = ?", [operator.id]);
    if (!user || !verifyPasswordSync(body.current_password, String(user.password_hash))) throw Object.assign(new Error("Restore authorization failed."), { status: 401, code: "RESTORE_REAUTHENTICATION_FAILED" });
    if (body.confirmation_filename !== filename) throw Object.assign(new Error("The confirmation filename does not match."), { status: 400, code: "RESTORE_CONFIRMATION_FILENAME_MISMATCH" });
    if (body.confirmation_phrase !== "RESTORE_DATABASE") throw Object.assign(new Error("The restore confirmation phrase is invalid."), { status: 400, code: "RESTORE_CONFIRMATION_PHRASE_INVALID" });
    if (![body.acknowledge_complete_replacement, body.acknowledge_session_revocation, body.acknowledge_restart_required, body.acknowledge_safety_backup].every(Boolean)) throw Object.assign(new Error("Every restore safety acknowledgement is required."), { status: 400, code: "RESTORE_ACKNOWLEDGEMENT_REQUIRED" });
    checked = preflight(context, config, filename);
    if (checked.source.sha256 !== body.expected_source_sha256 || checked.active.active_sha256 !== body.expected_active_sha256) throw Object.assign(new Error("The restore source changed after verification."), { status: 409, code: "RESTORE_SOURCE_CHANGED" });
    if (!checked.source.restore_eligible) throw Object.assign(new Error("The selected backup is not eligible for restore."), { status: 409, code: "RESTORE_SOURCE_INVALID" });
    if (restoreBusy) throw Object.assign(new Error("Another destructive operation is already active."), { status: 409, code: "SYSTEM_MAINTENANCE_OPERATION_ACTIVE" });
  } catch (error) {
    recordRestoreEvent(root, "restore_denied", "DENIED", filename, operator.username, operationId, null, restoreAuditReason(error));
    throw error;
  }
  restoreBusy = true; const active = dbPath(context); const rollback = `${active}.${randomUUID()}.rollback`; const candidate = `${active}.${randomUUID()}.candidate`; let snapshot: Row | null = null; let restoreStarted = false;
  const recordFailure = (error: unknown, outcome?: string): void => {
    const reason = restoreAuditReason(error);
    try { audit(root, "restore_failed", { filename, operation_id: operationId, reason, ...(outcome ? { rollback_outcome: outcome } : {}) }); }
    catch { console.error("WARN: restore failure could not be written to the operations audit."); }
    recordRestoreEvent(root, outcome === "rolled_back" ? "restore_rolled_back" : "restore_failed", outcome === "rolled_back" ? "ROLLED_BACK" : "FAILED", filename, operator.username, operationId, snapshot?.filename ?? null, reason);
  };
  try {
    try {
      decryptedBackup(config, `${root}/${filename}`, dirname(active), (plaintextPath, artifact) => {
        if (artifact.encryptedSha256 !== checked.source.sha256) throw Object.assign(new Error("The restore source changed after verification."), { status: 409, code: "RESTORE_SOURCE_CHANGED" });
        const manifest = JSON.parse(readFileSync(`${root}/${filename}.meta.json`, "utf8")) as Row;
        if (manifest.sha256 !== artifact.encryptedSha256) throw Object.assign(new Error("The restore manifest changed after verification."), { status: 409, code: "RESTORE_SOURCE_CHANGED" });
        const contents = backupContents(plaintextPath, dirname(plaintextPath), manifest);
        copyFileSync(contents.databasePath, candidate);
        chmodSync(candidate, 0o600);
        const candidateInspection = validateSnapshot(candidate, new Set(REQUIRED_OPERATIONAL_TABLES));
        if (candidateInspection.restoreIdentityEligible !== true) throw new Error("Restore candidate has no eligible active administrator and first-run setup is closed.");
        if (candidateInspection.foreignKeyViolationCount !== 0) throw new Error("Restore candidate foreign-key validation failed.");
        const candidateDatabase = openDatabase(candidate, { readonly: true, validate: false });
        try {
          if (!backupAttachmentsMatch(candidateDatabase.client, contents.attachments)) throw Object.assign(new Error("Backup attachment references do not match its database."), { status: 409, code: "BACKUP_ATTACHMENTS_INVALID" });
          if (!restoredAdministratorCredentialsMatch(candidateDatabase.client, body, operator)) throw Object.assign(new Error("A password for an active administrator in the selected backup could not be verified."), { status: 409, code: "RESTORE_ADMIN_CREDENTIAL_REQUIRED" });
        } finally { candidateDatabase.close(); }
        if (contents.attachments.length) {
          if (!config.reportStorageDir) throw Object.assign(new Error("UPP report storage is required to restore referenced files."), { status: 409, code: "UPP_REPORT_STORAGE_UNAVAILABLE" });
          installBackupAttachments(config.reportStorageDir, contents.attachments);
        }
        chmodSync(candidate, operatorOSDataFileMode());
        return {};
      });
      snapshot = createBackup(context, config, "pre_restore_auto", filename);
      try { assertOperationsAuditWritable(root); }
      catch { throw Object.assign(new Error("Restore stopped because its audit storage is unavailable; the active database was not changed."), { status: 503, code: "RESTORE_AUDIT_UNAVAILABLE" }); }
    } catch (error) {
      if (restoreStarted) recordFailure(error);
      else recordRestoreEvent(root, "restore_denied", "DENIED", filename, operator.username, operationId, snapshot?.filename ?? null, restoreAuditReason(error));
      if ((error as Row)?.code === "RESTORE_ADMIN_CREDENTIAL_REQUIRED") throw Object.assign(new Error("Restore was refused because no active administrator credential from the selected backup was verified; the active database is unchanged."), { status: 409, code: "RESTORE_ADMIN_CREDENTIAL_REQUIRED" });
      if ((error as Row)?.code === "RESTORE_AUDIT_UNAVAILABLE") throw error;
      throw Object.assign(new Error("Restore failed before replacing the active database; the active database is unchanged."), { status: 500, code: "RESTORE_NOT_APPLIED" });
    }
    restoreStarted = true;
    recordRestoreEvent(root, "restore_started", "STARTED", filename, operator.username, operationId, snapshot?.filename ?? null, null);
    const restoreFileSystem = config.restoreFileSystem ?? undefined;
    const swap = performRestoreSwap({
      active, candidate, rollback,
      fileSystem: restoreFileSystem,
      close: () => context.database.close(),
      reopen: () => context.database.reopen(),
      afterSwap: () => {
        context.database.client.run("UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP WHERE revoked_at IS NULL");
        const checkedRestored = inspectDatabase(active);
        const postRestoreForeignKeyViolations = checkedRestored.foreignKeyViolationCount;
        if (checkedRestored.integrity !== "ok" || checkedRestored.quick !== "ok" || postRestoreForeignKeyViolations !== 0 || !checkedRestored.restoreIdentityEligible || !restoredAdministratorCredentialsMatch(context.database.client, body, operator)) throw new Error("Post-restore integrity validation failed.");
        return checkedRestored;
      },
      beforeCommit: () => appendRestoreAudit(root, { event: "restore_completed", outcome: "COMPLETED", target_filename: filename, authenticated_username: operator.username, operation_id: operationId, pre_restore_snapshot_filename: snapshot!.filename, reason: null }),
    });
    if (swap.outcome === "committed") {
      const checkedRestored = swap.value!;
      try { audit(root, "restore_completed", { filename, operation_id: operationId, safety_backup_filename: snapshot!.filename }); }
      catch { console.error("WARN: restore completed but the operations audit line could not be written."); }
      return { operation_id: operationId, status: "COMPLETED", restored_backup_filename: filename, completed_at: now(), safety_backup_filename: snapshot!.filename, post_restore_integrity: "ok", post_restore_quick_check: "ok", post_restore_foreign_key_violations: checkedRestored.foreignKeyViolationCount, post_restore_students: checkedRestored.counts.students, post_restore_attendance: checkedRestored.counts.attendance, post_restore_enrollments: checkedRestored.counts.enrollments, sessions_revoked: true, restart_required: true, rollback_attempted: false, safe_message: "Restore completed. Close and reopen OperatorOS, then sign in again." };
    }
    if (swap.outcome === "recovery_required") {
      // The preserved rollback/rejected files are the operator's recovery source.
      try { recordFailure(swap.error, swap.outcome); } catch { console.error("WARN: restore failure could not be fully recorded."); }
      throw Object.assign(new Error("Restore failed and automatic rollback could not be verified. The service preserved the remaining database files in the data directory; stop OperatorOS and recover the prior database before retrying."), { status: 500, code: "RESTORE_ROLLBACK_FAILED" });
    }
    recordFailure(swap.error, swap.outcome);
    throw Object.assign(new Error(swap.outcome === "unchanged" ? "Restore failed before replacing the active database; the active database is unchanged." : "Restore failed and the prior active database was restored and verified."), { status: 500, code: swap.outcome === "unchanged" ? "RESTORE_NOT_APPLIED" : "RESTORE_ROLLED_BACK" });
  } finally { rmSync(candidate, { force: true }); restoreBusy = false; }
}

function schedulerNext(config: Row, at = Date.now()): string | null { if (!config.enabled) return null; const date = new Date(at); if (config.schedule_type === "interval") date.setUTCMinutes(date.getUTCMinutes() + Number(config.interval_minutes)); else { date.setUTCHours(Number(config.hour_utc), Number(config.minute_utc), 0, 0); if (date.getTime() <= at || config.schedule_type === "weekly" && date.getUTCDay() !== Number(config.weekday_utc)) date.setUTCDate(date.getUTCDate() + (config.schedule_type === "weekly" ? ((Number(config.weekday_utc) - date.getUTCDay() + 7) % 7 || 7) : 1)); } return date.toISOString(); }

class Scheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  start(context: AuthContext, config: SafetyConfig): void { if (this.timer) return; this.timer = setInterval(() => { const value = row(context, "SELECT * FROM backup_scheduler_config WHERE id = 1"); if (value?.enabled && (!value.next_run_at || Date.parse(value.next_run_at) <= Date.now())) { const next = schedulerNext(value); context.database.client.run("UPDATE backup_scheduler_config SET next_run_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1", [next]); try { createBackup(context, config, "scheduled"); } catch { /* history and audit record the failure */ } } }, 30000); this.timer.unref?.(); }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }
  get running(): boolean { return this.timer !== null; }
}
export const backupScheduler = new Scheduler();

export function safetyRoutes(app: any, context: AuthContext, config: SafetyConfig): void {
  app.get("/api/admin/backups/status", (ctx: Context) => { if (!auth(context, ctx)) return denied(ctx); try { return statusPayload(context, config); } catch { return fail(ctx.set, 500, { code: "BACKUP_STATUS_UNAVAILABLE", message: "Backup status is unavailable." }); } }, { response: { 200: BackupStatusSchema } });
  app.get("/api/admin/backups", (ctx: Context) => { if (!auth(context, ctx)) return denied(ctx); const root = backupRoot(config); return statSafe(root) ? metadata(root) : []; }, { response: { 200: t.Array(BackupEntrySchema) } });
  app.post("/api/admin/backups", (ctx: Context) => { if (!auth(context, ctx)) return denied(ctx); try { const value = createBackup(context, config, "manual"); const entry = metadata(backupRoot(config)).find((item) => item.filename === value.filename); return { ...(entry ?? value), sha256: value.sha256 }; } catch (error) { const failure = error as any; const message = String((error as Error).message); return fail(ctx.set, Number(failure?.status ?? 400), typeof failure?.code === "string" ? `${failure.code}: ${message}` : message); } }, { response: { 200: CreatedBackupSchema } });
  app.delete("/api/admin/backups/:filename", (ctx: Context) => { if (!auth(context, ctx)) return denied(ctx); try { deleteBackup(backupRoot(config), ctx.params.filename); return { status: "success" }; } catch (error) { return fail(ctx.set, Number((error as any)?.status ?? 400), String((error as Error).message)); } }, { response: { 200: DeleteBackupResultSchema } });
  app.get("/api/admin/backups/:filename/download", (ctx: Context) => {
    if (!auth(context, ctx)) return denied(ctx);
    try {
      const filename = ctx.params.filename;
      const path = verifiedBackup(backupRoot(config), filename);
      const bundle = ctx.query.bundle === "true";
      const body = bundle ? backupBundleStream(filename, path) : backupFileStream(path);
      return new Response(body, { headers: {
        "content-type": bundle ? "application/x-tar" : "application/vnd.operatoros.backup+json",
        "cache-control": "no-store, no-cache, must-revalidate, private",
        "content-disposition": `attachment; filename="${bundle ? `${filename}.tar` : filename}"`,
      } });
    } catch (error) {
      return fail(ctx.set, Number((error as any)?.status ?? 404), String((error as Error).message));
    }
  }, { query: t.Object({ bundle: t.Optional(t.Union([t.Literal("true"), t.Literal("false")])) }) });
  app.get("/api/admin/backups/history", (ctx: Context) => { if (!auth(context, ctx)) return denied(ctx); return readBackupExecutionHistory(backupRoot(config)).entries; }, { response: { 200: t.Array(BackupExecutionHistoryEntrySchema) } });
  app.get("/api/admin/backups/recovery-history", (ctx: Context) => { if (!auth(context, ctx)) return denied(ctx); try { return readRecoveryHistory(backupRoot(config), ctx.query.cursor); } catch (error) { if ((error as any)?.code === "RECOVERY_HISTORY_CURSOR_STALE") return fail(ctx.set, 409, { code: (error as any).code, message: (error as Error).message }); throw error; } }, { query: t.Object({ cursor: t.Optional(t.String({ maxLength: 256 })) }), response: { 200: RecoveryHistoryPageSchema, 409: t.Object({ detail: t.Object({ code: t.String(), message: t.String() }) }) } });
  app.get("/api/admin/backups/scheduler", (ctx: Context) => { if (!auth(context, ctx)) return denied(ctx); let value = row(context, "SELECT * FROM backup_scheduler_config WHERE id = 1"); if (!value) { context.database.client.run("INSERT INTO backup_scheduler_config (id, updated_at) VALUES (1, CURRENT_TIMESTAMP)"); value = row(context, "SELECT * FROM backup_scheduler_config WHERE id = 1"); } return schedulerPayload(value!); }, { response: { 200: BackupSchedulerConfigSchema } });
  app.put("/api/admin/backups/scheduler", (ctx: Context) => { if (!auth(context, ctx)) return denied(ctx); const body = ctx.body as Row; const next = schedulerNext(body); context.database.client.run("INSERT INTO backup_scheduler_config (id, enabled, schedule_type, interval_minutes, hour_utc, minute_utc, weekday_utc, keep_daily, keep_weekly, keep_monthly, next_run_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, schedule_type=excluded.schedule_type, interval_minutes=excluded.interval_minutes, hour_utc=excluded.hour_utc, minute_utc=excluded.minute_utc, weekday_utc=excluded.weekday_utc, keep_daily=excluded.keep_daily, keep_weekly=excluded.keep_weekly, keep_monthly=excluded.keep_monthly, next_run_at=excluded.next_run_at, updated_at=CURRENT_TIMESTAMP", [body.enabled ? 1 : 0, body.schedule_type, body.interval_minutes, body.hour_utc, body.minute_utc, body.weekday_utc, body.keep_daily, body.keep_weekly, body.keep_monthly, next]); return schedulerPayload(row(context, "SELECT * FROM backup_scheduler_config WHERE id = 1")!); }, { body: BackupSchedulerUpdateSchema, response: { 200: BackupSchedulerConfigSchema } });
  app.post("/api/admin/backups/:filename/restore-preflight", (ctx: Context) => { if (!auth(context, ctx)) return denied(ctx); try { return preflight(context, config, ctx.params.filename); } catch (error) { return fail(ctx.set, Number((error as any)?.status ?? 400), String((error as Error).message)); } }, { response: { 200: RestorePreflightSchema } });
  app.post("/api/admin/backups/:filename/restore", (ctx: Context) => {
    const user = auth(context, ctx); if (!user) return denied(ctx);
    const operationId = randomUUID(); const filename = backupFile.test(ctx.params.filename) ? ctx.params.filename : "unknown";
    try { recordRestoreEvent(backupRoot(config), "restore_requested", "REQUESTED", filename, user.username, operationId, null, null); } catch { /* invalid storage configuration cannot be audited */ }
    const missing = missingRestoreFields(ctx.body ?? {});
    if (missing.length > 0) {
      try { recordRestoreEvent(backupRoot(config), "restore_denied", "DENIED", filename, user.username, operationId, null, "RESTORE_FIELDS_REQUIRED"); } catch { /* invalid storage configuration cannot be audited */ }
      return restoreValidationError(ctx.set, missing);
    }
    try { return restore(context, config, ctx.params.filename, ctx.body, { id: user.id, username: user.username }, operationId); }
    catch (error) { const value = error as any; return fail(ctx.set, Number(value.status ?? 400), { code: value.code ?? "RESTORE_SOURCE_INVALID", message: String(value.message ?? "Restore failed.") }); }
  }, { body: RestoreRequestSchema, response: { 200: RestoreResultSchema } });
  app.onStart(() => backupScheduler.start(context, config));
  app.onStop(() => backupScheduler.stop());
}
