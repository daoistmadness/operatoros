export {
  assertDatabasePath,
  assertMigrationLedgerShape,
  assertOrdinarySchemaObjects,
  inTransaction,
  openDatabase,
  validateDatabase,
  REQUIRED_TABLES,
  schemaFingerprint,
} from "./connection";
export type { AppDatabase, DatabaseHandle } from "./connection";
export type { SqliteBinding, SqliteClient, SqliteRunResult, SqliteStatement, SqliteStatementBinding } from "./sqlite-client";
export { createFreshDatabase } from "./bootstrap";
export { migrateExistingDatabase, validateMigrationSource } from "./migrate-existing";
export {
  assertDatabaseMigrationSafe,
  configureOperatorOSFileCreation,
  ensureOperatorOSDirectories,
  ensureOperatorOSDataDirectory,
  ensureOperatorOSDataFile,
  operatorOSDataDirectoryMode,
  operatorOSDataFileMode,
  resolveDataDir,
  resolveOperatorOSPaths,
  DataDirectoryError,
  LEGACY_DATA_DIR_ENV,
  LEGACY_DATABASE_FILENAME,
  OPERATOROS_SHARED_DATA_DIRECTORY_MODE,
  OPERATOROS_SHARED_DATA_FILE_MODE,
  OPERATOROS_SHARED_DATA_GID,
  OPERATOROS_DATA_DIR_ENV,
  OPERATOROS_DATABASE_FILENAME,
} from "./data-dir";
export type { OperatorOSPaths, ResolveDataDirOptions } from "./data-dir";
export {
  CURRENT_SCHEMA_FINGERPRINT,
  CURRENT_SCHEMA_VERSION,
  S58_SCHEMA_FINGERPRINT,
  S58_SCHEMA_VERSION,
  S59_SCHEMA_VERSION,
  S60_SCHEMA_VERSION,
  S61_SCHEMA_FINGERPRINT,
  S61_SCHEMA_VERSION,
  S48_SCHEMA_FINGERPRINT,
  S49_SCHEMA_FINGERPRINT,
  S50_SCHEMA_FINGERPRINT,
  S52_SCHEMA_FINGERPRINT,
  S53_SCHEMA_FINGERPRINT,
  S56_SCHEMA_FINGERPRINT,
  SCHEMA_MIGRATIONS,
  compareSchemaVersions,
  PROTECTED_DATABASE_BASENAME,
  REQUIRED_TRIGGERS,
} from "./manifest";
