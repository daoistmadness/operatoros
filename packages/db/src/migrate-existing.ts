import { chmodSync, closeSync, existsSync, fsyncSync, mkdtempSync, openSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { assertDatabasePath, assertMigrationLedgerShape, assertOrdinarySchemaObjects, schemaFingerprint, validateDatabase } from "./connection";
import { installS47Schema, installS47Triggers, installS48EmployeeSchema, installS49SchoolUnitSchema, installS49SchoolUnitTriggers, installS50StaffMonthlyActivitySchema, installS51UppReportsSchema, installS52StudentAdminSchema, installS53StudentVerificationSchema, installS54BospReminderSchema, installS55InventorySchema, installS56StaffPtkSchema, installS57InventoryMasterDataSchema, installS58InventoryFoundationSchema, installS59InventoryFundingSources, installS60InventoryLabelHistory, installS61InventoryLabelSettings } from "./bootstrap";
import { legacySchemaFingerprint } from "./legacy-fingerprint";
import { CURRENT_SCHEMA_FINGERPRINT, CURRENT_SCHEMA_VERSION, SCHEMA_MIGRATIONS, S46_SOURCE_VARIANTS, S47_SCHEMA_FINGERPRINT, S48_SCHEMA_FINGERPRINT, S49_SCHEMA_FINGERPRINT, S50_SCHEMA_FINGERPRINT, S51_SCHEMA_FINGERPRINT, S52_SCHEMA_FINGERPRINT, S53_SCHEMA_FINGERPRINT, S54_SCHEMA_FINGERPRINT, S55_SCHEMA_FINGERPRINT, S56_SCHEMA_FINGERPRINT, S57_SCHEMA_FINGERPRINT, S58_SCHEMA_FINGERPRINT, S58_SCHEMA_VERSION, S59_SCHEMA_FINGERPRINT, S59_SCHEMA_VERSION, S60_SCHEMA_FINGERPRINT, S60_SCHEMA_VERSION, S61_SCHEMA_FINGERPRINT, S61_SCHEMA_VERSION } from "./manifest";
import { openSqliteConnection, type SqliteClient } from "./sqlite-client";

const SOURCE_VERSION = "20260901_s46";
const S47_VERSION = "20260929_s47";
type SourceVariant = keyof typeof S46_SOURCE_VARIANTS;
type Ledger = { version: string; schema_fingerprint: string };
type Named = { name: string };
type LegacyTotal = { id: number; class_name: string; month: number; year: number; sakit: number; izin: number; alfa: number; note: string | null; entered_at: string | null; updated_at: string | null };

function identifier(value: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) throw new Error("UNSUPPORTED_SCHEMA_OBJECT");
  return `"${value}"`;
}

function date(value: unknown): string {
  const text = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) !== text) {
    throw new Error("MIGRATION_PREFLIGHT_FAILED: invalid attendance date");
  }
  return text;
}

function sourceVariant(client: SqliteClient): SourceVariant | "S47" | "S48" | "S49" | "S50" | "S51" | "S52" | "S53" | "S54" | "S55" | "S56" | "S57" | "S58" | "S59" | "S60" | "CURRENT" {
  assertOrdinarySchemaObjects(client);

  const integrity = client.query("PRAGMA integrity_check").get() as { integrity_check: string };
  if (integrity.integrity_check !== "ok" || client.query("PRAGMA foreign_key_check").all().length) throw new Error("DATABASE_INTEGRITY_FAILED");
  const hasLedger = client.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='operatoros_schema_migrations'").get();
  if (!hasLedger) throw new Error("UNSUPPORTED_SCHEMA: migration ledger missing");
  assertMigrationLedgerShape(client);
  const rows = client.query("SELECT version, schema_fingerprint FROM operatoros_schema_migrations").all() as Ledger[];
  if (!rows.length || rows.some((row) => !SCHEMA_MIGRATIONS.includes(row.version as (typeof SCHEMA_MIGRATIONS)[number]))) {
    throw new Error("UNSUPPORTED_SCHEMA: unknown migration metadata");
  }
  const current = rows.find((row) => row.version === CURRENT_SCHEMA_VERSION);
  if (current) {
    validateDatabase(client);
    return "CURRENT";
  }
  const s60 = rows.find((row) => row.version === S60_SCHEMA_VERSION);
  if (s60) {
    if (s60.schema_fingerprint !== S60_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S60_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S60";
  }
  const s59 = rows.find((row) => row.version === S59_SCHEMA_VERSION);
  if (s59) {
    if (s59.schema_fingerprint !== S59_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S59_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S59";
  }
  const s58 = rows.find((row) => row.version === S58_SCHEMA_VERSION);
  if (s58) {
    if (s58.schema_fingerprint !== S58_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S58_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S58";
  }
  const s57 = rows.find((row) => row.version === "20261127_s57");
  if (s57) {
    if (s57.schema_fingerprint !== S57_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S57_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S57";
  }
  const s56 = rows.find((row) => row.version === "20261126_s56");
  if (s56) {
    if (s56.schema_fingerprint !== S56_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S56_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S56";
  }
  const s55 = rows.find((row) => row.version === "20261125_s55");
  if (s55) {
    if (s55.schema_fingerprint !== S55_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S55_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S55";
  }
  const s54 = rows.find((row) => row.version === "20261027_s54");
  if (s54) {
    if (s54.schema_fingerprint !== S54_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S54_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S54";
  }
  const s53 = rows.find((row) => row.version === "20261027_s53");
  if (s53) {
    if (s53.schema_fingerprint !== S53_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S53_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S53";
  }
  const s52 = rows.find((row) => row.version === "20261027_s52");
  if (s52) {
    if (s52.schema_fingerprint !== S52_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S52_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S52";
  }
  const s51 = rows.find((row) => row.version === "20261027_s51");
  if (s51) {
    if (s51.schema_fingerprint !== S51_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S51_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S51";
  }
  const s50 = rows.find((row) => row.version === "20261027_s50");
  if (s50) {
    if (s50.schema_fingerprint !== S50_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S50_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S50";
  }
  const s49 = rows.find((row) => row.version === "20261027_s49");
  if (s49) {
    if (s49.schema_fingerprint !== S49_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S49_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S49";
  }
  const s48 = rows.find((row) => row.version === "20261002_s48");
  if (s48) {
    if (s48.schema_fingerprint !== S48_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S48_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S48";
  }
  const s47 = rows.find((row) => row.version === S47_VERSION);
  if (s47) {
    if (s47.schema_fingerprint !== S47_SCHEMA_FINGERPRINT || schemaFingerprint(client) !== S47_SCHEMA_FINGERPRINT) {
      throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
    }
    return "S47";
  }
  if (!rows.some((row) => row.version === SOURCE_VERSION) || rows.some((row) => SCHEMA_MIGRATIONS.indexOf(row.version as (typeof SCHEMA_MIGRATIONS)[number]) > SCHEMA_MIGRATIONS.indexOf(SOURCE_VERSION))) {
    throw new Error(`UNSUPPORTED_SCHEMA: ${SOURCE_VERSION} required`);
  }
  const source = rows.find((row) => row.version === SOURCE_VERSION)!;
  if (source.schema_fingerprint !== legacySchemaFingerprint(client)) throw new Error("DATABASE_MIGRATION_CHECKSUM_MISMATCH");
  const variant = Object.entries(S46_SOURCE_VARIANTS).find(([, fingerprint]) => fingerprint === source.schema_fingerprint)?.[0] as SourceVariant | undefined;
  if (!variant) throw new Error("UNAPPROVED_SOURCE_SCHEMA");
  return variant;
}

export function validateMigrationSource(client: SqliteClient): void {
  sourceVariant(client);
}

function copyData(target: SqliteClient): void {
  const oldTables = target.query("SELECT name FROM previous.sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'").all() as Named[];
  const currentTables = new Set((target.query("SELECT name FROM main.sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'").all() as Named[]).map((row) => row.name));
  for (const { name } of oldTables) {
    if (!currentTables.has(name)) throw new Error(`UNSUPPORTED_SCHEMA: extra table ${name}`);
    const table = identifier(name);
    const oldColumns = (target.query(`PRAGMA previous.table_info(${table})`).all() as Named[]).map((row) => row.name);
    const newColumns = (target.query(`PRAGMA main.table_info(${table})`).all() as Named[]).map((row) => row.name);
    if (oldColumns.join("|") !== newColumns.join("|")) throw new Error(`UNSUPPORTED_SCHEMA: columns differ for ${name}`);
    const columns = oldColumns.map(identifier).join(", ");
    target.run(`INSERT INTO main.${table} (${columns}) SELECT ${columns} FROM previous.${table}`);
    const previousCount = (target.query(`SELECT COUNT(*) AS count FROM previous.${table}`).get() as { count: number }).count;
    const currentCount = (target.query(`SELECT COUNT(*) AS count FROM main.${table}`).get() as { count: number }).count;
    if (previousCount !== currentCount) throw new Error(`MIGRATION_VALIDATION_FAILED: row count changed for ${name}`);
  }
}

function backfill(target: SqliteClient): void {
  const attendance = target.query("SELECT trim(s.jenjang) AS label, a.date AS date FROM attendance a LEFT JOIN students s ON s.id = a.student_id ORDER BY a.date, a.id").all() as { label: string | null; date: string }[];
  const earliest = new Map<string, string>();
  for (const row of attendance) {
    if (!row.label) throw new Error("MIGRATION_PREFLIGHT_FAILED: attendance jenjang missing");
    const day = date(row.date);
    if (!earliest.has(row.label) || day < earliest.get(row.label)!) earliest.set(row.label, day);
  }
  for (const [label, effectiveFrom] of [...earliest].sort(([a], [b]) => a.localeCompare(b))) {
    const jenjangs = target.query("SELECT id FROM jenjangs WHERE trim(name) = ? ORDER BY id").all(label) as { id: number }[];
    const cutoffs = target.query("SELECT cutoff_time FROM jenjang_config WHERE trim(jenjang) = ? ORDER BY id").all(label) as { cutoff_time: string }[];
    if (jenjangs.length !== 1 || cutoffs.length !== 1 || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(cutoffs[0]!.cutoff_time)) {
      throw new Error("MIGRATION_PREFLIGHT_FAILED: attendance jenjang requires one configured cutoff");
    }
    target.run("INSERT INTO jenjang_lateness_policy (jenjang_id,effective_from,cutoff_time,source,created_by,created_at,reason) VALUES (?, ?, ?, 'BACKFILL_ASSUMED', 'S47_TS_MIGRATION', ?, 'Explicit migration backfill from configured cutoff')", [jenjangs[0]!.id, effectiveFrom, cutoffs[0]!.cutoff_time, new Date().toISOString()]);
  }

  const totals = target.query("SELECT id, trim(class_name) AS class_name, month, year, sakit, izin, alfa, note, entered_at, updated_at FROM absence_reason_class_entries ORDER BY year, month, updated_at, id").all() as LegacyTotal[];
  const scopes = new Map<string, { id: number; revision: number }>();
  for (const total of totals) {
    if (!total.class_name || !Number.isInteger(total.year) || total.year < 1000 || total.year > 9999 || !Number.isInteger(total.month) || total.month < 1 || total.month > 12 ||
      [total.sakit, total.izin, total.alfa].some((value) => !Number.isInteger(value) || value < 0)) {
      throw new Error("MIGRATION_PREFLIGHT_FAILED: invalid legacy attendance totals");
    }
    const month = `${total.year}-${String(total.month).padStart(2, "0")}`;
    const first = `${month}-01`;
    const last = `${month}-${new Date(Date.UTC(total.year, total.month, 0)).getUTCDate()}`;
    const matches = target.query("SELECT c.id, c.academic_year_id FROM academic_classes c JOIN academic_years y ON y.id=c.academic_year_id WHERE trim(c.class_name)=? AND y.start_date<=? AND y.end_date>=? ORDER BY c.id").all(total.class_name, last, first) as { id: number; academic_year_id: number }[];
    if (matches.length !== 1) throw new Error("MIGRATION_PREFLIGHT_FAILED: legacy class-month mapping ambiguous");
    const match = matches[0]!;
    const key = `${match.academic_year_id}|${match.id}|${month}`;
    let scope = scopes.get(key);
    if (!scope) {
      const result = target.run("INSERT INTO attendance_ledger_class_months (academic_year_id,class_id,month) VALUES (?,?,?)", [match.academic_year_id, match.id, month]);
      scope = { id: Number(result.lastInsertRowid), revision: 0 };
      scopes.set(key, scope);
    }
    scope.revision++;
    const timestamp = total.updated_at || total.entered_at || new Date().toISOString();
    target.run("INSERT INTO attendance_ledger_revisions (class_month_id,revision_no,entry_mode,state,sakit,izin,alfa,created_by,created_at,change_reason,submitted_by,submitted_at,legacy_saved,legacy_source_entry_id,note) VALUES (?, ?, 'TOTALS_ONLY', 'SUBMITTED', ?, ?, ?, 'S47_TS_MIGRATION', ?, 'Migrated saved class-month row; original submitter is unknown.', 'S47_TS_MIGRATION', ?, 1, ?, ?)", [scope.id, scope.revision, total.sakit, total.izin, total.alfa, timestamp, timestamp, total.id, total.note]);
  }
}

function installS59FundingSourcesMigration(
  client: SqliteClient,
  s58?: { predecessor: string; protectedFingerprints?: string; approvedBy?: string },
): void {
  if (schemaFingerprint(client) !== S58_SCHEMA_FINGERPRINT) throw new Error("MIGRATION_SCHEMA_MISMATCH");
  if (s58) {
    client.run(
      "INSERT INTO operatoros_schema_migrations (version,predecessor,schema_fingerprint,protected_fingerprints,approved_by,applied_at) VALUES (?, ?, ?, ?, ?, ?)",
      [S58_SCHEMA_VERSION, s58.predecessor, S58_SCHEMA_FINGERPRINT, s58.protectedFingerprints ?? "{}", s58.approvedBy ?? "S58_TS_MIGRATION", new Date().toISOString()],
    );
  } else if (!client.query("SELECT 1 FROM operatoros_schema_migrations WHERE version = ?").get(S58_SCHEMA_VERSION)) {
    throw new Error("DATABASE_MIGRATION_REQUIRED");
  }

  installS59InventoryFundingSources(client);
  if (schemaFingerprint(client) !== S58_SCHEMA_FINGERPRINT) throw new Error("MIGRATION_SCHEMA_MISMATCH");
  client.run(
    "INSERT INTO operatoros_schema_migrations (version,predecessor,schema_fingerprint,protected_fingerprints,approved_by,applied_at) VALUES (?, ?, ?, '{}', 'S59_TS_MIGRATION', ?)",
    [S59_SCHEMA_VERSION, S58_SCHEMA_VERSION, S58_SCHEMA_FINGERPRINT, new Date().toISOString()],
  );
}

function installS60LabelHistoryMigration(client: SqliteClient): void {
  const s59 = client.query("SELECT 1 FROM operatoros_schema_migrations WHERE version = ?").get(S59_SCHEMA_VERSION);
  if (!s59 || schemaFingerprint(client) !== S59_SCHEMA_FINGERPRINT) throw new Error("MIGRATION_SCHEMA_MISMATCH");
  installS60InventoryLabelHistory(client);
  if (schemaFingerprint(client) !== S60_SCHEMA_FINGERPRINT) throw new Error("MIGRATION_SCHEMA_MISMATCH");
  client.run(
    "INSERT INTO operatoros_schema_migrations (version,predecessor,schema_fingerprint,protected_fingerprints,approved_by,applied_at) VALUES (?, ?, ?, '{}', 'S60_TS_MIGRATION', ?)",
    [S60_SCHEMA_VERSION, S59_SCHEMA_VERSION, S60_SCHEMA_FINGERPRINT, new Date().toISOString()],
  );
}

function installS61InventoryLabelSettingsMigration(client: SqliteClient): void {
  const s60 = client.query("SELECT 1 FROM operatoros_schema_migrations WHERE version = ?").get(S60_SCHEMA_VERSION);
  if (!s60 || schemaFingerprint(client) !== S60_SCHEMA_FINGERPRINT) throw new Error("MIGRATION_SCHEMA_MISMATCH");
  installS61InventoryLabelSettings(client);
  if (schemaFingerprint(client) !== S61_SCHEMA_FINGERPRINT) throw new Error("MIGRATION_SCHEMA_MISMATCH");
  client.run(
    "INSERT INTO operatoros_schema_migrations (version,predecessor,schema_fingerprint,protected_fingerprints,approved_by,applied_at) VALUES (?, ?, ?, '{}', 'S61_TS_MIGRATION', ?)",
    [S61_SCHEMA_VERSION, S60_SCHEMA_VERSION, S61_SCHEMA_FINGERPRINT, new Date().toISOString()],
  );
}

export function migrateExistingDatabase(path: string): "MIGRATED" | "NOOP" {
  assertDatabasePath(path);
  if (!existsSync(path)) throw new Error("DATABASE_PATH_MISSING");
  if (existsSync(`${path}-wal`) || existsSync(`${path}-shm`)) throw new Error("DATABASE_SIDECAR_PRESENT");
  const source = openSqliteConnection(path, { fileMustExist: true }).client;
  let temporary: string | undefined;
  try {
    source.exec("PRAGMA foreign_keys = ON");
    source.exec("BEGIN EXCLUSIVE");
    const variant = sourceVariant(source);
    if (variant === "CURRENT") { source.exec("ROLLBACK"); return "NOOP"; }
    if (variant === "S60") {
      installS61InventoryLabelSettingsMigration(source);
      validateDatabase(source);
      source.exec("COMMIT");
      return "MIGRATED";
    }
    if (variant === "S55") {
      installS56StaffPtkSchema(source);
      source.run("INSERT INTO operatoros_schema_migrations (version,predecessor,schema_fingerprint,protected_fingerprints,approved_by,applied_at) VALUES ('20261126_s56', ?, ?, '{}', 'S56_TS_MIGRATION', ?)", ["20261125_s55", S56_SCHEMA_FINGERPRINT, new Date().toISOString()]);
      installS57InventoryMasterDataSchema(source);
      source.run("INSERT INTO operatoros_schema_migrations (version,predecessor,schema_fingerprint,protected_fingerprints,approved_by,applied_at) VALUES ('20261127_s57', ?, ?, '{}', 'S57_TS_MIGRATION', ?)", ["20261126_s56", S57_SCHEMA_FINGERPRINT, new Date().toISOString()]);
      installS58InventoryFoundationSchema(source);
      installS59FundingSourcesMigration(source, { predecessor: "20261127_s57" });
      installS60LabelHistoryMigration(source);
      installS61InventoryLabelSettingsMigration(source);
      validateDatabase(source);
      source.exec("COMMIT");
      return "MIGRATED";
    }
    if (variant === "S56") {
      installS57InventoryMasterDataSchema(source);
      source.run("INSERT INTO operatoros_schema_migrations (version,predecessor,schema_fingerprint,protected_fingerprints,approved_by,applied_at) VALUES ('20261127_s57', ?, ?, '{}', 'S57_TS_MIGRATION', ?)", ["20261126_s56", S57_SCHEMA_FINGERPRINT, new Date().toISOString()]);
      installS58InventoryFoundationSchema(source);
      installS59FundingSourcesMigration(source, { predecessor: "20261127_s57" });
      installS60LabelHistoryMigration(source);
      installS61InventoryLabelSettingsMigration(source);
      validateDatabase(source);
      source.exec("COMMIT");
      return "MIGRATED";
    }
    if (variant === "S57") {
      installS58InventoryFoundationSchema(source);
      installS59FundingSourcesMigration(source, { predecessor: "20261127_s57" });
      installS60LabelHistoryMigration(source);
      installS61InventoryLabelSettingsMigration(source);
      validateDatabase(source);
      source.exec("COMMIT");
      return "MIGRATED";
    }
    if (variant === "S58") {
      installS59FundingSourcesMigration(source);
      installS60LabelHistoryMigration(source);
      installS61InventoryLabelSettingsMigration(source);
      validateDatabase(source);
      source.exec("COMMIT");
      return "MIGRATED";
    }
    if (variant === "S59") {
      installS60LabelHistoryMigration(source);
      installS61InventoryLabelSettingsMigration(source);
      validateDatabase(source);
      source.exec("COMMIT");
      return "MIGRATED";
    }
    temporary = mkdtempSync(join(dirname(path), ".operatoros-s54-"));
    chmodSync(temporary, 0o700);
    const snapshot = join(temporary, "source.sqlite");
    const targetPath = join(temporary, "target.sqlite");
    writeFileSync(snapshot, source.serialize(), { mode: 0o600 });
    const target = openSqliteConnection(targetPath).client;
    try {
      target.exec("PRAGMA foreign_keys = OFF");
      target.run("ATTACH DATABASE ? AS previous", [snapshot]);
      target.transaction(() => {
        installS47Schema(target, false);
        if (variant === "S52" || variant === "S53" || variant === "S54") {
          installS48EmployeeSchema(target);
          installS49SchoolUnitSchema(target, false);
          installS50StaffMonthlyActivitySchema(target);
          installS51UppReportsSchema(target);
          installS52StudentAdminSchema(target);
          if (variant === "S53" || variant === "S54") installS53StudentVerificationSchema(target);
          if (variant === "S54") {
            installS54BospReminderSchema(target);
            target.run("DELETE FROM bosp_annual_reminder_settings");
          }
        }
        if (variant === "S51") {
          installS48EmployeeSchema(target);
          installS49SchoolUnitSchema(target, false);
          installS50StaffMonthlyActivitySchema(target);
          installS51UppReportsSchema(target);
        }
        if (variant === "S50") {
          installS48EmployeeSchema(target);
          installS49SchoolUnitSchema(target, false);
          installS50StaffMonthlyActivitySchema(target);
        }
        if (variant === "S48" || variant === "S49") installS48EmployeeSchema(target);
        if (variant === "S49") installS49SchoolUnitSchema(target, false);
        copyData(target);
        if (variant !== "S48" && variant !== "S49" && variant !== "S50" && variant !== "S51" && variant !== "S52" && variant !== "S53" && variant !== "S54") installS48EmployeeSchema(target);
        if (variant !== "S49" && variant !== "S50" && variant !== "S51" && variant !== "S52" && variant !== "S53" && variant !== "S54") installS49SchoolUnitSchema(target);
        if (variant === "S49" || variant === "S50" || variant === "S51" || variant === "S52" || variant === "S53" || variant === "S54") installS49SchoolUnitTriggers(target);
        if (variant !== "S50" && variant !== "S51" && variant !== "S52" && variant !== "S53" && variant !== "S54") installS50StaffMonthlyActivitySchema(target);
        installS47Triggers(target);
        if (variant !== "S47" && variant !== "S48" && variant !== "S49" && variant !== "S50" && variant !== "S51" && variant !== "S52" && variant !== "S53" && variant !== "S54") backfill(target);
        if (variant !== "S51" && variant !== "S52" && variant !== "S53" && variant !== "S54") installS51UppReportsSchema(target);
        if (variant !== "S52" && variant !== "S53" && variant !== "S54") installS52StudentAdminSchema(target);
        if (variant !== "S53" && variant !== "S54") installS53StudentVerificationSchema(target);
        if (variant !== "S54") installS54BospReminderSchema(target);
        installS55InventorySchema(target);
        installS56StaffPtkSchema(target);
        installS57InventoryMasterDataSchema(target);
        installS58InventoryFoundationSchema(target);
        if (schemaFingerprint(target) !== S58_SCHEMA_FINGERPRINT) throw new Error("MIGRATION_SCHEMA_MISMATCH");
        const counts = Object.fromEntries(["students", "student_masters", "student_device_identities", "attendance", "student_enrollments", "staff_members", "staff_employment_history"].map((table) =>
          [table, (target.query(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count]));
        const predecessor = variant === "S54" ? "20261027_s54" : variant === "S53" ? "20261027_s53" : variant === "S52" ? "20261027_s52" : variant === "S51" ? "20261027_s51" : variant === "S50" ? "20261027_s50" : variant === "S49" ? "20261027_s49" : variant === "S48" ? "20261002_s48" : variant === "S47" ? S47_VERSION : SOURCE_VERSION;
        installS59FundingSourcesMigration(target, {
          predecessor,
          protectedFingerprints: JSON.stringify({ source_variant: variant, protected_counts: counts }),
          approvedBy: "S56_TS_MIGRATION",
        });
        installS60LabelHistoryMigration(target);
        installS61InventoryLabelSettingsMigration(target);
        validateDatabase(target);
      }).immediate();
      target.run("DETACH DATABASE previous");
    } finally { target.close(); }
    const verified = openSqliteConnection(targetPath, { readonly: true, fileMustExist: true }).client;
    try { validateDatabase(verified); } finally { verified.close(); }
    chmodSync(targetPath, statSync(path).mode & 0o777);
    const file = openSync(targetPath, "r");
    try { fsyncSync(file); } finally { closeSync(file); }
    source.exec("ROLLBACK");
    source.close();
    if (existsSync(`${path}-wal`) || existsSync(`${path}-shm`)) throw new Error("DATABASE_SIDECAR_PRESENT");
    renameSync(targetPath, path);
    return "MIGRATED";
  } finally {
    try { source.close(); } catch { /* already closed */ }
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}
