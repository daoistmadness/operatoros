import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { syncDirectory, syncFile } from "./domains/durable-files";
import { fileURLToPath } from "node:url";
import { promptHidden } from "./cli/prompt-hidden";
import { assertOrdinarySchemaObjects, compareSchemaVersions, CURRENT_SCHEMA_VERSION, ensureOperatorOSDataDirectory, ensureOperatorOSDataFile, migrateExistingDatabase, openDatabase, operatorOSDataDirectoryMode, operatorOSDataFileMode, PROTECTED_DATABASE_BASENAME, resolveOperatorOSPaths, validateDatabase, validateMigrationSource, type SqliteClient } from "@operatoros/db";
import { loadConfig, type BackendConfig } from "./config";
import { isFirstAdminSetupRequired, restoreAdministratorCredentialMatches, restoreIdentityEligible, type RestoreAdministratorCredential } from "./auth/admin-state";
import { backupSha256, decryptBackupFileSync, encryptBackupFileSync, hashBackupFileSync, isEncryptedBackupFile } from "./security/backup-crypto";
import { appendRestoreAudit, restoreAuditReason, type RestoreAuditEvent, type RestoreAuditOutcome } from "./domains/restore-audit";
import { BACKUP_RETENTION_LIMIT, evictBeyondRetention } from "./domains/safety";
import { nodeRestoreFileSystem, performRestoreSwap, type RestoreFileSystem } from "./domains/restore-transaction";
import { BACKUP_OPERATION_LOCK_FILENAME } from "./domains/backup-operation-lock";
import { cleanupInterruptedBackupScratch, hasPendingRestoreRollback } from "./domains/backup-scratch";
import { backupAttachmentSources, backupAttachmentsMatch, installBackupAttachments, referencedReportFiles } from "./domains/upp-report-files";
import { extractBackupPayload, isBackupPayload, writeBackupPayload, type BackupAttachment } from "./security/backup-payload";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../");
const backupName = /^backup_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z(?:_\d+)?\.sqlite3$/;

export function isBackupCliEntrypoint(argvPath: string | undefined, moduleUrl: string): boolean {
  return Boolean(argvPath && ["backup-cli.ts", "backup-cli.mjs"].includes(basename(argvPath)) && fileURLToPath(moduleUrl) === resolve(argvPath));
}

function config() {
  if (!process.env.OPERATOROS_DATA_DIR?.trim()) throw new Error("OPERATOROS_DATA_DIR is required for explicit backup operations.");
  const paths = resolveOperatorOSPaths({ env: process.env, repositoryRoot: root });
  const cookieFile = join(paths.dataDir, "auth-cookie-secret");
  const cookieSecret = process.env.AUTH_COOKIE_SECRET ?? (existsSync(cookieFile) ? readFileSync(cookieFile, "utf8").trim() : undefined);
  const value = loadConfig({ ...process.env, AUTH_COOKIE_SECRET: cookieSecret, OPERATOROS_REPOSITORY_ROOT: root });
  if (!value.databasePath || !isAbsolute(value.databasePath)) throw new Error("DATABASE_URL must use an absolute SQLite path.");
  if (basename(value.databasePath) === PROTECTED_DATABASE_BASENAME) throw new Error("Protected database access is forbidden.");
  return value;
}

function exists(path: string): boolean { try { statSync(path); return true; } catch { return false; } }

function assertNoOpenHandles(paths: string[]): void {
  const result = spawnSync("lsof", ["-nP", "--", ...paths], { encoding: "utf8" });
  if (result.error || result.status === null) throw new Error("DATABASE_OPEN_HANDLE_CHECK_FAILED");
  if (result.status === 0) throw new Error("DATABASE_OPEN_HANDLE");
  if (result.status !== 1) throw new Error("DATABASE_OPEN_HANDLE_CHECK_FAILED");
}

function openOfflineSnapshot(path: string): SqliteClient {
  if (["-wal", "-shm", "-journal"].some((suffix) => existsSync(`${path}${suffix}`))) throw new Error("DATABASE_SIDECAR_PRESENT");
  assertNoOpenHandles([path]);
  const client = openDatabase(path, { readonly: true, validate: false }).client;
  const close = client.close.bind(client);
  let closed = false;
  client.close = () => {
    if (closed) return;
    closed = true;
    close();
    clearOrphanedEmptyWal(path);
  };
  return client;
}

function clearOrphanedEmptyWal(path: string): void {
  const wal = `${path}-wal`;
  const shm = `${path}-shm`;
  const journal = `${path}-journal`;
  const sidecars = [wal, shm, journal].filter(existsSync);
  if (!sidecars.length) return;
  assertNoOpenHandles([path, ...sidecars]);
  if (existsSync(journal) || !existsSync(wal) || !existsSync(shm) || statSync(wal).size !== 0) throw new Error("DATABASE_SIDECAR_PRESENT");
  rmSync(wal);
  rmSync(shm);
}

type VerifiedArtifact = { schemaVersion: string; createdAt: string; databasePath: string; attachments: BackupAttachment[] };

function verifiedArtifact(selected: string, value: ReturnType<typeof config>, plaintextPath: string): VerifiedArtifact {
  if (!value.backupEncryption || !value.backupDir || !value.databasePath) throw new Error("Encrypted backup configuration is required.");
  const path = resolve(isAbsolute(selected) ? selected : join(value.backupDir, selected));
  if (dirname(path) !== resolve(value.backupDir) || !backupName.test(basename(path)) ||
    !existsSync(path) || !lstatSync(path).isFile()) throw new Error("Backup must be an encrypted artifact in the canonical backup directory.");
  const manifestPath = `${path}.meta.json`;
  if (!existsSync(manifestPath) || !lstatSync(manifestPath).isFile() || lstatSync(manifestPath).isSymbolicLink()) throw new Error("BACKUP_MANIFEST_INVALID");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  try {
    const verification = decryptBackupFileSync(path, plaintextPath, value.backupEncryption);
    if (manifest.encrypted !== true || manifest.algorithm !== "aes-256-gcm" ||
      manifest.format_version !== verification.envelope.version || manifest.key_id !== verification.envelope.keyId || manifest.algorithm !== verification.envelope.algorithm ||
      manifest.filename !== basename(path) || manifest.source_db_path !== basename(value.databasePath) ||
      typeof manifest.created_at !== "string" || !Number.isFinite(Date.parse(manifest.created_at)) ||
      !["manual", "scheduled", "pre_restore_auto"].includes(manifest.trigger) ||
      typeof manifest.schema_version !== "string" || !manifest.schema_version ||
      manifest.sha256 !== verification.encryptedSha256 || manifest.backup_file_size_bytes !== verification.encryptedSize ||
      (manifest.payload_format_version === 1 ? manifest.payload_file_size_bytes : manifest.sqlite_file_size_bytes) !== verification.plaintextSize ||
      manifest.payload_format_version != null && manifest.payload_format_version !== 1 ||
      manifest.plaintext_sha256 !== verification.plaintextSha256) {
      throw new Error("BACKUP_VERIFICATION_FAILED");
    }
    let databasePath = plaintextPath;
    let attachments: BackupAttachment[] = [];
    if (manifest.payload_format_version === 1) {
      if (!isBackupPayload(plaintextPath)) throw new Error("BACKUP_PAYLOAD_INVALID");
      const payload = extractBackupPayload(plaintextPath, `${plaintextPath}.contents`);
      databasePath = payload.databasePath;
      attachments = payload.attachments;
      if (statSync(databasePath).size !== manifest.sqlite_file_size_bytes || attachments.length !== manifest.report_attachment_count) throw new Error("BACKUP_PAYLOAD_INVALID");
    } else if (isBackupPayload(plaintextPath)) throw new Error("BACKUP_PAYLOAD_METADATA_INVALID");
    const snapshot = openDatabase(databasePath, { readonly: true, validate: false });
    try {
      assertOrdinarySchemaObjects(snapshot.client);
      validateMigrationSource(snapshot.client);
      const actualSchemaVersion = snapshotSchemaVersion(snapshot.client);
      if (actualSchemaVersion !== manifest.schema_version) throw new Error("BACKUP_VERIFICATION_FAILED");
      if (!backupAttachmentsMatch(snapshot.client, attachments)) throw new Error("BACKUP_ATTACHMENTS_INVALID");
    }
    finally { snapshot.close(); }
    return { schemaVersion: manifest.schema_version, createdAt: manifest.created_at, databasePath, attachments };
  } catch (error) {
    rmSync(plaintextPath, { force: true });
    throw error;
  }
}

function restoreDisposable(selected: string, targetDir: string): void {
  if (!process.env.OPERATOROS_DATA_DIR || !isAbsolute(targetDir)) throw new Error("Explicit source and disposable data directories are required.");
  const value = config();
  const target = resolveOperatorOSPaths({ repositoryRoot: root, env: { OPERATOROS_DATA_DIR: targetDir } });
  if (!value.dataPaths || !target.dataDir.startsWith(`${tmpdir()}${sep}`) ||
    !existsSync(target.dataDir) || !lstatSync(target.dataDir).isDirectory() ||
    lstatSync(target.dataDir).isSymbolicLink() || readdirSync(target.dataDir).length > 0) {
    throw new Error("DISPOSABLE_RESTORE_TARGET_INVALID");
  }
  const targetRoot = realpathSync(target.dataDir);
  const sourceRoot = realpathSync(value.dataPaths.dataDir);
  const temporaryRoot = realpathSync(tmpdir());
  if (!targetRoot.startsWith(`${temporaryRoot}${sep}`) || targetRoot === sourceRoot ||
    targetRoot.startsWith(`${sourceRoot}${sep}`) || sourceRoot.startsWith(`${targetRoot}${sep}`)) {
    throw new Error("DISPOSABLE_RESTORE_TARGET_INVALID");
  }
  chmodSync(target.dataDir, 0o700);
  let created = false;
  const scratch = mkdtempSync(join(tmpdir(), "operatoros-disposable-restore-"));
  chmodSync(scratch, 0o700);
  try {
    const verified = verifiedArtifact(selected, value, join(scratch, "artifact"));
    const { schemaVersion } = verified;
    copyFileSync(verified.databasePath, target.databasePath);
    created = true;
    const database = openOfflineSnapshot(target.databasePath);
    try {
      if (schemaVersion === CURRENT_SCHEMA_VERSION) validateDatabase(database);
      else validateMigrationSource(database);
      if (snapshotSchemaVersion(database) !== schemaVersion) throw new Error("BACKUP_VERIFICATION_FAILED");
    } finally { database.close(); }
    if (verified.attachments.length) installBackupAttachments(target.dataDir, verified.attachments);
    syncFile(target.databasePath);
    syncDirectory(target.dataDir);
  } catch (error) {
    if (created) {
      for (const suffix of ["", "-wal", "-shm"]) rmSync(`${target.databasePath}${suffix}`, { force: true });
      rmSync(join(target.dataDir, "upp-reports"), { recursive: true, force: true });
      try { syncDirectory(target.dataDir); } catch { /* disposable files are not an active recovery source */ }
    }
    throw error;
  } finally { rmSync(scratch, { recursive: true, force: true }); }
  console.log(`RESTORED_DISPOSABLE ${target.dataDir}`);
}

function migrateVerifiedExisting(selected: string, targetDir: string): void {
  if (process.env.OPERATOROS_MIGRATION_LOCKED !== "1") throw new Error("MIGRATION_LOCK_REQUIRED");
  if (!process.env.OPERATOROS_DATA_DIR || !isAbsolute(targetDir)) throw new Error("Explicit development data directory is required.");
  const value = config();
  if (!value.dataPaths || value.dataPaths.dataDir !== resolve(targetDir) || !value.databasePath) throw new Error("MIGRATION_TARGET_MISMATCH");
  const path = value.databasePath;
  const verifyDirectory = mkdtempSync(join(tmpdir(), "operatoros-cli-verify-"));
  chmodSync(verifyDirectory, 0o700);
  const plaintextPath = join(verifyDirectory, "snapshot.sqlite");
  try {
    const verified = verifiedArtifact(selected, value, plaintextPath);
    const { schemaVersion, createdAt } = verified;
    const age = Date.now() - Date.parse(createdAt);
    if (!Number.isFinite(age) || age < 0 || age > 60 * 60 * 1000) throw new Error("FRESH_BACKUP_REQUIRED");
    clearOrphanedEmptyWal(path);
    const database = openOfflineSnapshot(path);
    let current: Uint8Array;
    try {
      if (snapshotSchemaVersion(database) !== schemaVersion) throw new Error("BACKUP_VERIFICATION_FAILED");
      current = database.serialize();
    } finally { database.close(); }
    if (backupSha256(current) !== hashBackupFileSync(verified.databasePath)) throw new Error("BACKUP_SOURCE_MISMATCH");
    console.log(`${migrateExistingDatabase(path)} ${CURRENT_SCHEMA_VERSION}`);
  } finally { rmSync(verifyDirectory, { recursive: true, force: true }); }
}

function nextFilename(directory: string): string {
  const stamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-");
  const base = `backup_${stamp}.sqlite3`;
  for (let index = 0; ; index++) { const value = index ? base.replace(".sqlite3", `_${index}.sqlite3`) : base; if (!exists(join(directory, value)) && !exists(join(directory, `${value}.meta.json`))) return value; }
}

function snapshotSchemaVersion(database: SqliteClient): string {
  const versions = (database.query("SELECT version FROM operatoros_schema_migrations").all() as { version: string }[]).map((value) => String(value.version));
  return versions.reduce((latest, version) => {
    const order = compareSchemaVersions(version, latest);
    return order === 1 || order === undefined && version > latest ? version : latest;
  }, versions[0] ?? CURRENT_SCHEMA_VERSION);
}

function validateRestoreSnapshot(path: string, credential?: RestoreAdministratorCredential, expectedSchemaVersion?: string): string | null {
  const database = openDatabase(path, { readonly: true });
  try {
    if (expectedSchemaVersion && snapshotSchemaVersion(database.client) !== expectedSchemaVersion) throw new Error("BACKUP_VERIFICATION_FAILED");
    if ((database.client.query("PRAGMA quick_check").get() as { quick_check?: string } | null)?.quick_check !== "ok") throw new Error("RESTORE_QUICK_CHECK_FAILED");
    if (!restoreIdentityEligible(database.client)) throw new Error("RESTORE_ADMINISTRATOR_REQUIRED");
    const firstAdminSetupRequired = isFirstAdminSetupRequired(database.client);
    if (!firstAdminSetupRequired && !restoreAdministratorCredentialMatches(database.client, credential?.username, credential?.password)) throw new Error("RESTORE_ADMIN_CREDENTIAL_REQUIRED");
    return firstAdminSetupRequired ? null : credential?.username ?? null;
  } finally { database.close(); }
}

function revokeRestoredSessions(path: string): void {
  const database = openDatabase(path);
  try {
    database.client.run("UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP WHERE revoked_at IS NULL");
    if (database.client.query("SELECT 1 FROM sessions WHERE revoked_at IS NULL LIMIT 1").get()) throw new Error("RESTORE_SESSION_REVOCATION_FAILED");
  } finally { database.close(); }
}

function assertRestoredSessionsRevoked(database: SqliteClient): void {
  if (database.query("SELECT 1 FROM sessions WHERE revoked_at IS NULL LIMIT 1").get()) throw new Error("RESTORE_SESSION_REVOCATION_FAILED");
}

function audit(root: string, event: string, values: Record<string, unknown> = {}): void {
  mkdirSync(root, { recursive: true, mode: operatorOSDataDirectoryMode() });
  ensureOperatorOSDataDirectory(root);
  const path = `${root}/backup_operations_audit.jsonl`;
  appendFileSync(path, `${JSON.stringify({ timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"), event, tool: "backup-cli", ...values })}\n`, { mode: operatorOSDataFileMode() });
  ensureOperatorOSDataFile(path);
}

function recordRestoreEvent(root: string, event: RestoreAuditEvent, outcome: RestoreAuditOutcome, filename: string, actor: string | null, operationId: string, safety: { filename: string } | null, reason: string | null): void {
  try { appendRestoreAudit(root, { event, outcome, target_filename: filename, authenticated_username: actor, operation_id: operationId, pre_restore_snapshot_filename: safety?.filename ?? null, reason }); }
  catch { console.error(`WARN: CLI ${event} could not be written to recovery history.`); }
}

function recordRestoreFailure(root: string, filename: string, actor: string | null, operationId: string, safety: { filename: string } | null, rollbackOutcome: string | undefined, restoreStarted: boolean, error: unknown): void {
  const reason = restoreAuditReason(error);
  try { audit(root, "restore_failed", { filename, operation_id: operationId, reason, ...(rollbackOutcome ? { rollback_outcome: rollbackOutcome } : {}) }); }
  catch { console.error("WARN: CLI restore failure could not be written to the operations audit."); }
  const event = !restoreStarted ? "restore_denied" : rollbackOutcome === "rolled_back" ? "restore_rolled_back" : "restore_failed";
  const outcome = event === "restore_denied" ? "DENIED" : event === "restore_rolled_back" ? "ROLLED_BACK" : "FAILED";
  recordRestoreEvent(root, event, outcome, filename, actor, operationId, safety, reason);
}

function recordRestoreCliRefusal(root: string, selected: string | undefined, reason: string): void {
  const filename = backupName.test(basename(selected ?? "")) ? basename(selected!) : "unknown";
  const operationId = randomUUID();
  recordRestoreEvent(root, "restore_requested", "REQUESTED", filename, null, operationId, null, null);
  recordRestoreFailure(root, filename, null, operationId, null, undefined, false, new Error(reason));
}

/** Single encrypted-artifact pipeline shared by `backup` and by the pre-restore safety snapshot. `pre_restore_auto` marks snapshots taken automatically before a CLI restore. */
function publishBackup(value: ReturnType<typeof config>, trigger: "manual" | "pre_restore_auto", preserve?: string): { filename: string; path: string } {
  if (!value.backupEncryption) throw new Error("BACKUP_ENCRYPTION_KEY is required. Plaintext backups are disabled.");
  const databasePath = value.databasePath;
  const backupDir = value.backupDir;
  if (!databasePath || !backupDir) throw new Error("Canonical SQLite paths are unavailable.");
  if (!exists(databasePath)) throw new Error("SQLite database file not found.");
  const startedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const started = Date.now();
  mkdirSync(backupDir, { recursive: true, mode: operatorOSDataDirectoryMode() });
  ensureOperatorOSDataDirectory(backupDir);
  syncDirectory(dirname(backupDir));
  const directory = mkdtempSync(join(backupDir, ".operatoros-backup-cli-")); chmodSync(directory, 0o700);
  const name = nextFilename(backupDir);
  try {
    clearOrphanedEmptyWal(databasePath);
    const database = openOfflineSnapshot(databasePath);
    let plaintext: Uint8Array;
    let schemaVersion: string;
    let attachments: ReturnType<typeof backupAttachmentSources> = [];
    try {
      const currentSchema = snapshotSchemaVersion(database);
      if (currentSchema === CURRENT_SCHEMA_VERSION) validateDatabase(database);
      else validateMigrationSource(database);
      if ((database.query("PRAGMA quick_check").get() as { quick_check?: string } | null)?.quick_check !== "ok") throw new Error("BACKUP_QUICK_CHECK_FAILED");
      schemaVersion = snapshotSchemaVersion(database);
      plaintext = database.serialize();
      const references = referencedReportFiles(database);
      if (references.length) {
        if (!value.dataPaths) throw new Error("UPP_REPORT_STORAGE_UNAVAILABLE");
        attachments = backupAttachmentSources(database, value.dataPaths.dataDir);
      }
    } finally { database.close(); }
    const artifact = join(directory, name); const manifest = join(directory, `${name}.meta.json`);
    const snapshot = join(directory, "snapshot.sqlite");
    writeFileSync(snapshot, plaintext, { mode: 0o600 });
    const payload = attachments.length ? join(directory, "full-backup.payload") : snapshot;
    const payloadInfo = attachments.length ? writeBackupPayload(snapshot, attachments, payload) : null;
    const encrypted = encryptBackupFileSync(payload, artifact, value.backupEncryption);
    const metadata = { filename: name, created_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"), trigger, schema_version: schemaVersion, sqlite_file_size_bytes: payloadInfo?.databaseSizeBytes ?? encrypted.plaintextSize, ...(payloadInfo ? { payload_format_version: 1, payload_file_size_bytes: payloadInfo.payloadSizeBytes, report_attachment_count: payloadInfo.attachments.length } : {}), backup_file_size_bytes: encrypted.encryptedSize, sha256: encrypted.encryptedSha256, plaintext_sha256: encrypted.plaintextSha256, encrypted: true, format_version: 1, algorithm: "aes-256-gcm", key_id: value.backupEncryption.activeKeyId, source_db_path: basename(databasePath), backup_tool_version: "1.0" };
    writeFileSync(manifest, `${JSON.stringify(metadata, null, 2)}\n`, { mode: operatorOSDataFileMode() });
    chmodSync(artifact, operatorOSDataFileMode());
    chmodSync(manifest, operatorOSDataFileMode());
    syncFile(artifact); syncFile(manifest);
    renameSync(artifact, join(backupDir, name)); renameSync(manifest, join(backupDir, `${name}.meta.json`));
    syncDirectory(directory);
    syncDirectory(backupDir);
    let removedBackups: string[] = [];
    try { removedBackups = evictBeyondRetention(backupDir, name, preserve); }
    catch (error) { try { audit(backupDir, "backup_retention_failed", { error: error instanceof Error ? error.constructor.name : "Error", retention_limit: BACKUP_RETENTION_LIMIT }); } catch { /* retention must not fail the published backup */ } }
    try { syncDirectory(backupDir); }
    catch (error) { try { audit(backupDir, "backup_retention_failed", { error: error instanceof Error ? error.constructor.name : "Error", retention_limit: BACKUP_RETENTION_LIMIT }); } catch { /* retention must not fail the published backup */ } }
    try { audit(backupDir, "backup_succeeded", { filename: name, trigger, started_at: startedAt, completed_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"), duration_seconds: (Date.now() - started) / 1000, size_bytes: encrypted.encryptedSize, checksum: metadata.sha256, integrity_verified: true, removed_backups: removedBackups }); } catch { console.error("WARN: backup completed but the operations audit line could not be written."); }
    return { filename: name, path: join(backupDir, name) };
  } catch (error) {
    try { audit(backupDir, "backup_failed", { error: error instanceof Error ? error.constructor.name : "Error", failure_code: typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : error instanceof Error ? error.constructor.name : "Error", trigger, started_at: startedAt, completed_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"), duration_seconds: (Date.now() - started) / 1000 }); } catch { /* audit failure must not mask the backup error */ }
    throw error;
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

function backup(): void {
  const published = publishBackup(config(), "manual");
  console.log(`Encrypted backup completed: ${published.path}`);
}

export function restore(selected: string, value: BackendConfig = config(), fileSystem: RestoreFileSystem = nodeRestoreFileSystem, credential?: RestoreAdministratorCredential): void {
  const databasePath = value.databasePath;
  const backupDir = value.backupDir;
  const operationId = randomUUID();
  let actor: string | null = null;
  const requestedFilename = backupName.test(basename(selected)) ? basename(selected) : "unknown";
  if (backupDir) recordRestoreEvent(backupDir, "restore_requested", "REQUESTED", requestedFilename, actor, operationId, null, null);
  let label = "unknown";
  let directory: string | null = null;
  let safety: { filename: string; path: string } | null = null;
  let rollbackOutcome: string | undefined;
  let restoreStarted = false;
  let completed = false;
  try {
    if (!value.backupEncryption) throw new Error("BACKUP_ENCRYPTION_KEY is required for backup restore.");
    if (!databasePath || !backupDir) throw new Error("Canonical SQLite paths are unavailable.");
    if (credential && (!credential.username || credential.username.trim() !== credential.username || credential.username.length > 255)) throw new Error("RESTORE_ADMIN_CREDENTIAL_REQUIRED");
    if (hasPendingRestoreRollback(databasePath)) throw new Error("RESTORE_RECOVERY_PENDING: inspect the existing rollback database before retrying.");
    const path = resolve(isAbsolute(selected) ? selected : join(backupDir, selected));
    if (resolve(dirname(path)) !== resolve(backupDir)) throw new Error("Backup must be selected from the canonical backup directory.");
    if (!backupName.test(basename(path)) || !exists(path) || lstatSync(path).isSymbolicLink() || !lstatSync(path).isFile()) throw new Error("Invalid encrypted backup file.");
    label = basename(path);
    directory = mkdtempSync(join(dirname(databasePath), ".operatoros-restore-cli-")); chmodSync(directory, 0o700);
    const target = join(directory, `${randomUUID()}.candidate`);
    const verified = isEncryptedBackupFile(path) ? verifiedArtifact(label, value, join(directory, "backup.payload")) : null;
    if (!verified) {
      if (!value.backupEncryption.allowLegacyPlaintext) throw new Error("Legacy plaintext backups require explicit operator opt-in.");
      copyFileSync(path, target);
      chmodSync(target, 0o600);
    } else { copyFileSync(verified.databasePath, target); chmodSync(target, 0o600); }
    actor = validateRestoreSnapshot(target, credential, verified?.schemaVersion);
    revokeRestoredSessions(target);
    chmodSync(target, operatorOSDataFileMode());
    safety = exists(databasePath) ? publishBackup(value, "pre_restore_auto", label) : null;
    if (verified?.attachments.length) {
      if (!value.dataPaths) throw new Error("UPP_REPORT_STORAGE_UNAVAILABLE");
      installBackupAttachments(value.dataPaths.dataDir, verified.attachments);
    }
    restoreStarted = true;
    recordRestoreEvent(backupDir, "restore_started", "STARTED", label, actor, operationId, safety, null);
    if (safety) {
      let opened: ReturnType<typeof openDatabase> | null = null;
      const close = () => { opened?.close(); opened = null; };
      const swap = performRestoreSwap({
        active: databasePath,
        candidate: target,
        rollback: `${databasePath}.${randomUUID()}.rollback`,
        fileSystem,
        close,
        reopen: () => { opened = openDatabase(databasePath, { readonly: true }); },
        afterSwap: () => {
          if ((opened?.client.query("PRAGMA quick_check").get() as { quick_check?: string } | null)?.quick_check !== "ok") throw new Error("RESTORE_QUICK_CHECK_FAILED");
          if (!opened || !restoreIdentityEligible(opened.client)) throw new Error("RESTORE_ADMINISTRATOR_REQUIRED");
          if (verified?.schemaVersion && snapshotSchemaVersion(opened.client) !== verified.schemaVersion) throw new Error("BACKUP_VERIFICATION_FAILED");
          if (!isFirstAdminSetupRequired(opened.client) && !restoreAdministratorCredentialMatches(opened.client, credential?.username, credential?.password)) throw new Error("RESTORE_ADMIN_CREDENTIAL_REQUIRED");
          assertRestoredSessionsRevoked(opened.client);
          close();
        },
      });
      rollbackOutcome = swap.outcome;
      if (swap.outcome !== "committed") {
        close();
        const reason = swap.error instanceof Error ? ` ${swap.error.message}` : "";
        throw new Error(swap.outcome === "recovery_required"
          ? `RESTORE_RECOVERY_REQUIRED: automatic rollback could not be verified; preserve the remaining database files for operator recovery.${reason}`
          : `RESTORE_ROLLED_BACK: active database was preserved.${reason}`);
      }
    } else {
      fileSystem.syncFile(target);
      linkSync(target, databasePath);
      try {
        fileSystem.syncDirectory(dirname(databasePath));
        validateRestoreSnapshot(databasePath, credential, verified?.schemaVersion);
        const restored = openDatabase(databasePath, { readonly: true });
        try { assertRestoredSessionsRevoked(restored.client); } finally { restored.close(); }
      }
      catch (error) {
        try { fileSystem.remove(databasePath); fileSystem.syncDirectory(dirname(databasePath)); }
        catch { throw new Error("RESTORE_RECOVERY_REQUIRED: no prior database existed and the failed candidate could not be durably removed."); }
        throw error;
      }
    }
    completed = true;
    console.log(`Pre-restore safety snapshot: ${safety ? safety.path : "none (no active database to preserve)"}`);
    console.log(`SQLite restore completed: ${databasePath}`);
    try { audit(backupDir, "restore_completed", { filename: label, operation_id: operationId, safety_backup_filename: safety ? safety.filename : null }); }
    catch { console.error("WARN: restore completed but the operations audit line could not be written."); }
    try { appendRestoreAudit(backupDir, { event: "restore_completed", outcome: "COMPLETED", target_filename: label, authenticated_username: actor, operation_id: operationId, pre_restore_snapshot_filename: safety ? safety.filename : null, reason: null }); }
    catch { console.error("WARN: restore completed but the recovery-history line could not be written."); }
  } catch (error) {
    if (!completed && backupDir) recordRestoreFailure(backupDir, label, actor, operationId, safety, rollbackOutcome, restoreStarted, error);
    throw error;
  } finally { if (directory) rmSync(directory, { recursive: true, force: true }); }
}

export async function runBackupCli(args: string[]): Promise<void> {
  const [action, selected, targetDir] = args;
  try {
    if (["backup", "restore", "restore-disposable", "migrate-existing"].includes(action ?? "")) {
      const value = config();
      if (!value.databasePath || !value.backupDir) throw new Error("Canonical SQLite paths are unavailable.");
      try { cleanupInterruptedBackupScratch(value.databasePath, value.backupDir); }
      catch (error) {
        if (action === "restore" && value.backupDir) recordRestoreCliRefusal(value.backupDir, selected, "RESTORE_STALE_CANDIDATE_CLEANUP_FAILED");
        if (action === "backup" && value.backupDir) {
          const at = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
          try { audit(value.backupDir, "backup_failed", { failure_code: "BACKUP_CLI_RESTORE_CANDIDATE_CLEANUP_FAILED", trigger: "manual", started_at: at, completed_at: at }); }
          catch { /* cleanup failure must not mask the original error */ }
        }
        throw error;
      }
    }
    if (action === "backup") backup();
    else if (action === "restore" && selected) {
      const usernameIndex = args.indexOf("--admin-user");
      const username = usernameIndex >= 0 ? args[usernameIndex + 1] : undefined;
      const validUsername = Boolean(username && username.trim() === username && username.length <= 255);
      const password = validUsername ? await promptHidden(`Password for backup administrator '${username}': `) : "";
      restore(selected, config(), nodeRestoreFileSystem, usernameIndex >= 0 ? { username: username ?? "", password } : undefined);
    }
    else if (action === "restore-disposable" && selected && targetDir) restoreDisposable(selected, targetDir);
    else if (action === "migrate-existing" && selected && targetDir) migrateVerifiedExisting(selected, targetDir);
    else throw new Error("Usage: backup-cli.ts backup | restore <backup-file> [--admin-user <username>] | restore-disposable <backup-file> <empty-data-dir> | migrate-existing <backup-file> <data-dir>");
  } catch (error) { console.error(error instanceof Error ? error.message : "Backup operation failed."); process.exit(1); }
}

if (isBackupCliEntrypoint(process.argv[1], import.meta.url)) {
  const args = process.argv.slice(2);
  const [action, selected] = args;
  if (["backup", "restore", "restore-disposable", "migrate-existing"].includes(args[0] ?? "")) {
    let value: ReturnType<typeof config> | undefined;
    try {
      value = config();
      if (!value.dataPaths) throw new Error("Canonical data paths are unavailable.");
      const lockPath = join(value.dataPaths.dataDir, BACKUP_OPERATION_LOCK_FILENAME);
      const lockStat = lstatSync(lockPath, { throwIfNoEntry: false });
      if (lockStat && !lockStat.isFile()) throw new Error("BACKUP_CLI_LOCK_INVALID");
      writeFileSync(lockPath, "", { flag: "a", mode: operatorOSDataFileMode() });
      ensureOperatorOSDataFile(lockPath);
      const runner = join(dirname(fileURLToPath(import.meta.url)), "backup-cli-runner.ts");
      const result = spawnSync("flock", [
        "--nonblock", "--exclusive", "--conflict-exit-code", "75", lockPath,
        process.execPath, runner, ...args,
      ], { encoding: "utf8", stdio: ["inherit", "pipe", "pipe"] });
      if (result.status === 75) {
        if (action === "restore") recordRestoreCliRefusal(value.backupDir!, selected, "RESTORE_CLI_OPERATION_BUSY");
        else if (action === "backup") {
          const at = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
          try { audit(value.backupDir!, "backup_failed", { failure_code: "BACKUP_CLI_OPERATION_BUSY", trigger: "manual", started_at: at, completed_at: at }); }
          catch { /* a busy CLI operation must not proceed without the lock */ }
        }
        console.error("Another backup or restore operation is already active for this data root.");
        process.exit(1);
      }
      if (result.error || result.status === null) {
        if (action === "restore") recordRestoreCliRefusal(value.backupDir!, selected, "RESTORE_CLI_LOCK_UNAVAILABLE");
        else if (action === "backup") {
          const at = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
          try { audit(value.backupDir!, "backup_failed", { failure_code: "BACKUP_CLI_LOCK_UNAVAILABLE", trigger: "manual", started_at: at, completed_at: at }); }
          catch { /* lock failure must fail closed */ }
        }
        console.error("BACKUP_CLI_LOCK_UNAVAILABLE: flock is required for backup operations.");
        process.exit(1);
      }
      if (result.stdout.length) process.stdout.write(result.stdout);
      if (result.stderr.length) process.stderr.write(result.stderr);
      process.exit(result.status ?? 1);
    } catch (error) {
      const lockFailure = error instanceof Error && error.message === "BACKUP_CLI_LOCK_INVALID" ? "INVALID" : "UNAVAILABLE";
      if (value && action === "restore") recordRestoreCliRefusal(value.backupDir!, selected, `RESTORE_CLI_LOCK_${lockFailure}`);
      if (value && action === "backup") {
        const at = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
        try { audit(value.backupDir!, "backup_failed", { failure_code: `BACKUP_CLI_LOCK_${lockFailure}`, trigger: "manual", started_at: at, completed_at: at }); }
        catch { /* lock failure must fail closed */ }
      }
      console.error(error instanceof Error ? error.message : "Backup operation failed.");
      process.exit(1);
    }
  }
  void runBackupCli(args);
}
