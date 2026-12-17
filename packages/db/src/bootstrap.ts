import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { assertDatabasePath, schemaFingerprint, validateDatabase } from "./connection";
import { CURRENT_SCHEMA_FINGERPRINT, CURRENT_SCHEMA_VERSION, S58_SCHEMA_FINGERPRINT, S58_SCHEMA_VERSION, S59_SCHEMA_VERSION, S60_SCHEMA_FINGERPRINT, S60_SCHEMA_VERSION, S61_SCHEMA_VERSION } from "./manifest";
import { openSqliteConnection, type SqliteClient } from "./sqlite-client";
import { ensureOperatorOSDataDirectory, ensureOperatorOSDataFile, operatorOSDataDirectoryMode, operatorOSDataFileMode } from "./data-dir";

const schemaSql = readFileSync(new URL("./s47-schema.sql", import.meta.url), "utf8");
const employeeSql = readFileSync(new URL("./s48-migration.sql", import.meta.url), "utf8");
const schoolUnitsSql = readFileSync(new URL("./s49-migration.sql", import.meta.url), "utf8");
const staffMonthlyActivitySql = readFileSync(new URL("./s50-migration.sql", import.meta.url), "utf8");
const uppReportsSql = readFileSync(new URL("./s51-migration.sql", import.meta.url), "utf8");
const studentAdminSql = readFileSync(new URL("./s52-migration.sql", import.meta.url), "utf8");
const studentVerificationSql = readFileSync(new URL("./s53-migration.sql", import.meta.url), "utf8");
const bospReminderSql = readFileSync(new URL("./s54-migration.sql", import.meta.url), "utf8");
const inventorySql = readFileSync(new URL("./s55-migration.sql", import.meta.url), "utf8");
const staffPtkSql = readFileSync(new URL("./s56-migration.sql", import.meta.url), "utf8");
const inventoryMasterDataSql = readFileSync(new URL("./s57-migration.sql", import.meta.url), "utf8");
const inventoryFoundationSql = readFileSync(new URL("./s58-migration.sql", import.meta.url), "utf8");
const inventoryFundingSourcesSql = readFileSync(new URL("./s59-migration.sql", import.meta.url), "utf8");
const inventoryLabelHistorySql = readFileSync(new URL("./s60-migration.sql", import.meta.url), "utf8");
const inventoryLabelSettingsSql = readFileSync(new URL("./s61-migration.sql", import.meta.url), "utf8");

export function installS56StaffPtkSchema(client: SqliteClient): void {
  client.exec(staffPtkSql);
}

export function installS57InventoryMasterDataSchema(client: SqliteClient): void {
  client.exec(inventoryMasterDataSql);
}

export function installS58InventoryFoundationSchema(client: SqliteClient): void {
  client.exec(inventoryFoundationSql);
}

export function installS59InventoryFundingSources(client: SqliteClient): void {
  for (const [code, normalizedName] of [
    ["BOSP_REGULER", "bosp reguler"],
    ["BOSP_KINERJA", "bosp kinerja"],
  ] as const) {
    const sourceWithCode = client.query(
      "SELECT display_name, normalized_name FROM inventory_funding_sources WHERE code = ?",
    ).get(code) as { display_name: string; normalized_name: string } | undefined;
    if (sourceWithCode && (
      sourceWithCode.normalized_name !== normalizedName ||
      sourceWithCode.display_name.trim().toLowerCase() !== normalizedName
    )) {
      throw new Error("MIGRATION_FUNDING_SOURCE_CONFLICT");
    }

    const conflictingSource = client.query(
      "SELECT code, display_name, normalized_name, is_active FROM inventory_funding_sources WHERE normalized_name = ? AND code <> ?",
    ).get(normalizedName, code) as { code: string; display_name: string; normalized_name: string; is_active: number } | undefined;
    if (conflictingSource && (
      conflictingSource.normalized_name !== normalizedName ||
      conflictingSource.display_name.trim().toLowerCase() !== normalizedName ||
      conflictingSource.is_active !== 1
    )) {
      throw new Error("MIGRATION_FUNDING_SOURCE_CONFLICT");
    }
  }
  client.exec(inventoryFundingSourcesSql);
}

export function installS60InventoryLabelHistory(client: SqliteClient): void {
  client.exec(inventoryLabelHistorySql);
}

export function installS61InventoryLabelSettings(client: SqliteClient): void {
  client.exec(inventoryLabelSettingsSql);
}

const triggerStart = schemaSql.indexOf("CREATE TRIGGER ");
const schoolUnitTriggerStart = schoolUnitsSql.indexOf("CREATE TRIGGER ");
if (triggerStart < 0) throw new Error("BOOTSTRAP_TRIGGERS_MISSING");
if (schoolUnitTriggerStart < 0) throw new Error("SCHOOL_UNIT_TRIGGERS_MISSING");

export function installS47Schema(client: SqliteClient, triggers = true): void {
  client.exec(triggers ? schemaSql : schemaSql.slice(0, triggerStart));
}

export function installS47Triggers(client: SqliteClient): void {
  client.exec(schemaSql.slice(triggerStart));
}

export function installS48EmployeeSchema(client: SqliteClient): void {
  client.exec(employeeSql);
}

export function installS49SchoolUnitSchema(client: SqliteClient, triggers = true): void {
  client.exec(triggers ? schoolUnitsSql : schoolUnitsSql.slice(0, schoolUnitTriggerStart));
}

export function installS49SchoolUnitTriggers(client: SqliteClient): void {
  client.exec(schoolUnitsSql.slice(schoolUnitTriggerStart));
}

export function installS50StaffMonthlyActivitySchema(client: SqliteClient): void {
  client.exec(staffMonthlyActivitySql);
}

export function installS51UppReportsSchema(client: SqliteClient): void {
  client.exec(uppReportsSql);
}

export function installS52StudentAdminSchema(client: SqliteClient): void {
  client.exec(studentAdminSql);
}

export function installS53StudentVerificationSchema(client: SqliteClient): void {
  client.exec(studentVerificationSql);
}

export function installS54BospReminderSchema(client: SqliteClient): void {
  client.exec(bospReminderSql);
}

export function installS55InventorySchema(client: SqliteClient): void {
  client.exec(inventorySql);
}

export function createFreshDatabase(path: string): void {
  assertDatabasePath(path);
  if (existsSync(path)) throw new Error("DATABASE_ALREADY_EXISTS");
  mkdirSync(dirname(path), { recursive: true, mode: operatorOSDataDirectoryMode() });
  ensureOperatorOSDataDirectory(dirname(path));
  let client: SqliteClient | undefined;
  let reserved = false;
  try {
    closeSync(openSync(path, "wx", operatorOSDataFileMode()));
    reserved = true;
    ensureOperatorOSDataFile(path);
    client = openSqliteConnection(path, { fileMustExist: true }).client;
    client.exec("PRAGMA foreign_keys = ON");
    client.transaction(() => {
      installS47Schema(client!);
      installS48EmployeeSchema(client!);
      installS49SchoolUnitSchema(client!);
      installS50StaffMonthlyActivitySchema(client!);
      installS51UppReportsSchema(client!);
      installS52StudentAdminSchema(client!);
      installS53StudentVerificationSchema(client!);
      installS54BospReminderSchema(client!);
      installS55InventorySchema(client!);
      installS56StaffPtkSchema(client!);
      installS57InventoryMasterDataSchema(client!);
      installS58InventoryFoundationSchema(client!);
      if (schemaFingerprint(client!) !== S58_SCHEMA_FINGERPRINT) throw new Error("BOOTSTRAP_SCHEMA_MISMATCH");
      client!.run(
        "INSERT INTO operatoros_schema_migrations " +
        "(version, predecessor, schema_fingerprint, protected_fingerprints, approved_by, applied_at) " +
        "VALUES (?, NULL, ?, '{}', 'TS_FRESH_BOOTSTRAP', ?)",
        [S58_SCHEMA_VERSION, S58_SCHEMA_FINGERPRINT, new Date().toISOString()],
      );
      installS59InventoryFundingSources(client!);
      client!.run(
        "INSERT INTO operatoros_schema_migrations " +
        "(version, predecessor, schema_fingerprint, protected_fingerprints, approved_by, applied_at) " +
        "VALUES (?, ?, ?, '{}', 'TS_FRESH_BOOTSTRAP', ?)",
        [S59_SCHEMA_VERSION, S58_SCHEMA_VERSION, S58_SCHEMA_FINGERPRINT, new Date().toISOString()],
      );
      installS60InventoryLabelHistory(client!);
      if (schemaFingerprint(client!) !== S60_SCHEMA_FINGERPRINT) throw new Error("BOOTSTRAP_SCHEMA_MISMATCH");
      client!.run(
        "INSERT INTO operatoros_schema_migrations " +
        "(version, predecessor, schema_fingerprint, protected_fingerprints, approved_by, applied_at) " +
        "VALUES (?, ?, ?, '{}', 'TS_FRESH_BOOTSTRAP', ?)",
        [S60_SCHEMA_VERSION, S59_SCHEMA_VERSION, S60_SCHEMA_FINGERPRINT, new Date().toISOString()],
      );
      installS61InventoryLabelSettings(client!);
      if (schemaFingerprint(client!) !== CURRENT_SCHEMA_FINGERPRINT) throw new Error("BOOTSTRAP_SCHEMA_MISMATCH");
      client!.run(
        "INSERT INTO operatoros_schema_migrations " +
        "(version, predecessor, schema_fingerprint, protected_fingerprints, approved_by, applied_at) " +
        "VALUES (?, ?, ?, '{}', 'TS_FRESH_BOOTSTRAP', ?)",
        [S61_SCHEMA_VERSION, S60_SCHEMA_VERSION, CURRENT_SCHEMA_FINGERPRINT, new Date().toISOString()],
      );
      validateDatabase(client!);
    }).immediate();
  } catch (error) {
    client?.close();
    if (reserved) rmSync(path, { force: true });
    throw error;
  }
  client.close();
}
