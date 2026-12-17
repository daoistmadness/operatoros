import { createHash, randomUUID } from "node:crypto";
import { constants, chmodSync, closeSync, copyFileSync, existsSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { assertOrdinarySchemaObjects, ensureOperatorOSDataDirectory, ensureOperatorOSDataFile, operatorOSDataDirectoryMode, operatorOSDataFileMode, type SqliteClient } from "@operatoros/db";
import { syncDirectory, syncFile } from "./durable-files";
import { parseManagedSchoolLogo } from "./report-branding-logo";
import type { BackupAttachment, BackupAttachmentSource } from "../security/backup-payload";

const HASH = /^[a-f0-9]{64}$/;
const CHUNK_BYTES = 64 * 1024;

export type FileMetadata = { sha256: string; sizeBytes: number };

export function reportFilePath(dataDir: string, sha256: string): string {
  if (!HASH.test(sha256)) throw new Error("UPP_REPORT_FILE_HASH_INVALID");
  return join(dataDir, "upp-reports", "sha256", sha256.slice(0, 2), sha256);
}

function ensurePersistentDirectory(path: string): void {
  mkdirSync(path, { recursive: true, mode: operatorOSDataDirectoryMode() });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("UPP_REPORT_STORAGE_INVALID");
  ensureOperatorOSDataDirectory(path);
}

function digestFile(path: string): FileMetadata {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("UPP_REPORT_FILE_INVALID");
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(CHUNK_BYTES);
    let position = 0;
    while (position < stat.size) {
      const length = Math.min(buffer.length, stat.size - position);
      const count = readSync(fd, buffer, 0, length, position);
      if (count !== length) throw new Error("UPP_REPORT_FILE_CHANGED");
      hash.update(buffer.subarray(0, count));
      position += count;
    }
    return { sha256: hash.digest("hex"), sizeBytes: stat.size };
  } finally { closeSync(fd); }
}

function assertFile(path: string, expected: FileMetadata): void {
  const actual = digestFile(path);
  if (actual.sha256 !== expected.sha256 || actual.sizeBytes !== expected.sizeBytes) throw new Error("UPP_REPORT_FILE_INTEGRITY_FAILED");
}

function existingFileMatches(path: string, expected: FileMetadata): boolean {
  try {
    if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) throw new Error("UPP_REPORT_FILE_INVALID");
    assertFile(path, expected);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export function storeReportFile(dataDir: string, bytes: Uint8Array): FileMetadata {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const metadata = { sha256, sizeBytes: bytes.byteLength };
  const target = reportFilePath(dataDir, sha256);
  ensurePersistentDirectory(join(dataDir, "upp-reports"));
  ensurePersistentDirectory(join(dataDir, "upp-reports", "sha256"));
  ensurePersistentDirectory(join(dataDir, "upp-reports", "sha256", sha256.slice(0, 2)));
  if (existingFileMatches(target, metadata)) return metadata;
  const temporary = join(join(dataDir, "upp-reports", "sha256", sha256.slice(0, 2)), `.upload-${randomUUID()}`);
  try {
    const fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
    try {
      const value = Buffer.from(bytes);
      let offset = 0;
      while (offset < value.length) {
        const written = writeSync(fd, value, offset, value.length - offset);
        if (written === 0) throw new Error("UPP_REPORT_FILE_WRITE_FAILED");
        offset += written;
      }
    } finally { closeSync(fd); }
    syncFile(temporary);
    chmodSync(temporary, operatorOSDataFileMode());
    ensureOperatorOSDataFile(temporary);
    try { linkSync(temporary, target); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !existingFileMatches(target, metadata)) throw error;
    }
    syncDirectory(join(dataDir, "upp-reports", "sha256", sha256.slice(0, 2)));
  } finally { rmSync(temporary, { force: true }); }
  return metadata;
}

function tableExists(database: SqliteClient, name: string): boolean {
  return Boolean(database.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

export function referencedReportFiles(database: SqliteClient): FileMetadata[] {
  assertOrdinarySchemaObjects(database);
  const parts: string[] = [];
  if (tableExists(database, "upp_report_versions")) parts.push("SELECT file_sha256 AS sha256, file_size_bytes AS sizeBytes FROM upp_report_versions");
  if (tableExists(database, "upp_report_submission_evidence")) parts.push("SELECT file_sha256 AS sha256, file_size_bytes AS sizeBytes FROM upp_report_submission_evidence");
  if (tableExists(database, "student_iom_documents")) parts.push("SELECT file_sha256 AS sha256, file_size_bytes AS sizeBytes FROM student_iom_documents");
  if (tableExists(database, "staff_ptk_documents")) parts.push("SELECT file_sha256 AS sha256, file_size_bytes AS sizeBytes FROM staff_ptk_documents");
  const rows = parts.length ? database.query(parts.join(" UNION ")).all() as FileMetadata[] : [];
  const entries = new Map<string, number>();
  for (const row of rows) {
    if (!HASH.test(row.sha256) || !Number.isSafeInteger(row.sizeBytes) || row.sizeBytes <= 0 || entries.has(row.sha256) && entries.get(row.sha256) !== row.sizeBytes) {
      throw new Error("UPP_REPORT_ATTACHMENT_METADATA_INVALID");
    }
    entries.set(row.sha256, row.sizeBytes);
  }
  if (tableExists(database, "report_branding_configs")) {
    const logos = database.query("SELECT logo_path FROM report_branding_configs WHERE logo_path IS NOT NULL").all() as Array<{ logo_path: string }>;
    for (const { logo_path } of logos) {
      let logo: ReturnType<typeof parseManagedSchoolLogo>;
      try { logo = parseManagedSchoolLogo(logo_path); }
      catch { throw new Error("UPP_REPORT_ATTACHMENT_METADATA_INVALID"); }
      if (!logo) continue;
      const existingSize = entries.get(logo.sha256);
      if (existingSize !== undefined && existingSize !== logo.sizeBytes) throw new Error("UPP_REPORT_ATTACHMENT_METADATA_INVALID");
      entries.set(logo.sha256, logo.sizeBytes);
    }
  }
  return [...entries].map(([sha256, sizeBytes]) => ({ sha256, sizeBytes })).sort((a, b) => a.sha256.localeCompare(b.sha256));
}

export function backupAttachmentSources(database: SqliteClient, dataDir: string): BackupAttachmentSource[] {
  return referencedReportFiles(database).map((entry) => {
    const path = reportFilePath(dataDir, entry.sha256);
    assertFile(path, entry);
    return { ...entry, path };
  });
}

export function backupAttachmentsMatch(database: SqliteClient, files: BackupAttachment[]): boolean {
  const expected = referencedReportFiles(database);
  return expected.length === files.length && expected.every((entry, index) => entry.sha256 === files[index]?.sha256 && entry.sizeBytes === files[index]?.sizeBytes);
}

export function removeUnreferencedReportFiles(database: SqliteClient, dataDir: string, candidates: FileMetadata[]): void {
  const referenced = new Set(referencedReportFiles(database).map((entry) => entry.sha256));
  for (const candidate of candidates) {
    if (referenced.has(candidate.sha256)) continue;
    const path = reportFilePath(dataDir, candidate.sha256);
    try {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("UPP_REPORT_FILE_INVALID");
      assertFile(path, candidate);
      unlinkSync(path);
      syncDirectory(dirname(path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
}

export function cleanupInterruptedReportFileStorage(database: SqliteClient, dataDir: string): void {
  const root = join(dataDir, "upp-reports", "sha256");
  const rootStat = lstatSync(root, { throwIfNoEntry: false });
  if (!rootStat) return;
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error("UPP_REPORT_STORAGE_INVALID");

  const referenced = new Set(referencedReportFiles(database).map((file) => file.sha256));
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!/^[a-f0-9]{2}$/.test(entry.name) || !entry.isDirectory()) continue;
    const directory = join(root, entry.name);
    const directoryStat = lstatSync(directory);
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) throw new Error("UPP_REPORT_STORAGE_INVALID");

    let changed = false;
    for (const file of readdirSync(directory, { withFileTypes: true })) {
      if (!file.isFile()) continue;
      const path = join(directory, file.name);
      if (file.name.startsWith(".upload-")) {
        unlinkSync(path);
        changed = true;
        continue;
      }
      if (!/^[a-f0-9]{64}$/.test(file.name) || file.name.slice(0, 2) !== entry.name || referenced.has(file.name)) continue;
      unlinkSync(path);
      changed = true;
    }
    if (changed) syncDirectory(directory);
  }
}

export function installBackupAttachments(dataDir: string, attachments: BackupAttachment[]): void {
  for (const attachment of attachments) {
    assertFile(attachment.path, attachment);
    const target = reportFilePath(dataDir, attachment.sha256);
    const directory = join(dataDir, "upp-reports", "sha256", attachment.sha256.slice(0, 2));
    ensurePersistentDirectory(join(dataDir, "upp-reports"));
    ensurePersistentDirectory(join(dataDir, "upp-reports", "sha256"));
    ensurePersistentDirectory(directory);
    if (existingFileMatches(target, attachment)) continue;
    const temporary = join(directory, `.restore-${randomUUID()}`);
    try {
      copyFileSync(attachment.path, temporary, constants.COPYFILE_EXCL);
      chmodSync(temporary, operatorOSDataFileMode());
      ensureOperatorOSDataFile(temporary);
      syncFile(temporary);
      assertFile(temporary, attachment);
      try { linkSync(temporary, target); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !existingFileMatches(target, attachment)) throw error;
      }
      syncDirectory(directory);
    } finally { rmSync(temporary, { force: true }); }
  }
}

export function storedReportFile(dataDir: string, expected: FileMetadata): string {
  const path = reportFilePath(dataDir, expected.sha256);
  if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) throw new Error("UPP_REPORT_FILE_NOT_FOUND");
  assertFile(path, expected);
  return path;
}

export function readStoredReportFile(dataDir: string, expected: FileMetadata): Uint8Array {
  const path = reportFilePath(dataDir, expected.sha256);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size !== expected.sizeBytes) throw new Error("UPP_REPORT_FILE_INVALID");
    const bytes = readFileSync(fd);
    if (bytes.byteLength !== expected.sizeBytes || createHash("sha256").update(bytes).digest("hex") !== expected.sha256) {
      throw new Error("UPP_REPORT_FILE_INTEGRITY_FAILED");
    }
    return new Uint8Array(bytes);
  } finally { closeSync(fd); }
}
