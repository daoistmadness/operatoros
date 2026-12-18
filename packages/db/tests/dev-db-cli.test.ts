import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFreshDatabase,
  installS47Schema,
  installS48EmployeeSchema,
  installS49SchoolUnitSchema,
  installS50StaffMonthlyActivitySchema,
  installS51UppReportsSchema,
  installS52StudentAdminSchema,
  installS53StudentVerificationSchema,
  installS54BospReminderSchema,
  installS55InventorySchema,
  installS56StaffPtkSchema,
  installS57InventoryMasterDataSchema,
} from "../src/bootstrap";
import { schemaFingerprint } from "../src/connection";
import { devDatabaseCommand, inspectDevelopmentDatabase } from "../src/dev-db-cli";
import { CURRENT_SCHEMA_VERSION, S57_SCHEMA_FINGERPRINT } from "../src/manifest";
import { openSqliteConnection } from "../src/sqlite-client";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "operatoros-dev-db-cli-")); roots.push(root);
  const repo = join(root, "repository"), data = join(root, "data"), runtime = join(root, "runtime"); mkdirSync(repo);
  const env = { ...process.env };
  const local = Bun.spawnSync(["git", "rev-parse", "--local-env-vars"], { stdout: "pipe" });
  expect(local.exitCode).toBe(0);
  for (const name of local.stdout.toString().trim().split("\n")) delete env[name];
  for (const name of ["DATABASE_URL", "OPERATOROS_DATA_DIR", "OPERATOROS_DEV_DATA_DIR", "PROTECTED_DB_PATH"]) delete env[name];
  const initialized = Bun.spawnSync(["git", "init", "-q", repo], { env, stdout: "pipe", stderr: "pipe" }); expect(initialized.exitCode).toBe(0);
  const database = join(data, "operatoros.sqlite");
  const run = (command: string, ...options: string[]) => devDatabaseCommand([command, "--repo", repo, "--data-dir", data, ...(command === "path" ? [] : ["--expected-schema", CURRENT_SCHEMA_VERSION]), ...options], env);
  const seed = (path = database, version = CURRENT_SCHEMA_VERSION) => {
    createFreshDatabase(path);
    if (version !== CURRENT_SCHEMA_VERSION) {
      const client = openSqliteConnection(path).client;
      try {
        client.run("DELETE FROM operatoros_schema_migrations WHERE version <> ?", [CURRENT_SCHEMA_VERSION]);
        client.run("UPDATE operatoros_schema_migrations SET version=?, schema_fingerprint='synthetic-older-schema' WHERE version = ?", [version, CURRENT_SCHEMA_VERSION]);
      }
      finally { client.close(); }
    }
  };
  const session = (version = CURRENT_SCHEMA_VERSION) => {
    const directory = join(runtime, "sessions/fixture"), path = join(directory, "state/operatoros.sqlite");
    mkdirSync(directory, { recursive: true }); writeFileSync(join(directory, "ownership.json"), JSON.stringify({ application: "OperatorOS", session_id: "fixture" }));
    seed(path, version); return path;
  };
  return { root, repo, data, runtime, database, env, run, seed, session };
}

function seedSupportedS57(f: ReturnType<typeof fixture>) {
  f.run("ensure");
  rmSync(f.database);
  const db = openSqliteConnection(f.database).client;
  try {
    db.exec("PRAGMA foreign_keys = ON");
    db.transaction(() => {
      installS47Schema(db);
      installS48EmployeeSchema(db);
      installS49SchoolUnitSchema(db);
      installS50StaffMonthlyActivitySchema(db);
      installS51UppReportsSchema(db);
      installS52StudentAdminSchema(db);
      installS53StudentVerificationSchema(db);
      installS54BospReminderSchema(db);
      installS55InventorySchema(db);
      installS56StaffPtkSchema(db);
      installS57InventoryMasterDataSchema(db);
      expect(schemaFingerprint(db)).toBe(S57_SCHEMA_FINGERPRINT);
      db.run(
        "INSERT INTO operatoros_schema_migrations (version,predecessor,schema_fingerprint,protected_fingerprints,approved_by,applied_at) VALUES ('20261127_s57','20261126_s56',?,'{}','SYNTHETIC_FIXTURE','2026-11-27T00:00:00Z')",
        [S57_SCHEMA_FINGERPRINT],
      );
      db.run(
        "INSERT INTO inventory_funding_sources (code,display_name,normalized_name,is_active,sort_order) VALUES ('SYNTHETIC_KEEP','Synthetic Source','synthetic source',1,99)",
      );
    }).immediate();
  } finally {
    db.close();
  }
}

describe("development DB CLI canonical authority", () => {
  test("explicit checkout identity overrides inherited Git hook environment", () => {
    const f = fixture(), other = fixture(), prior = process.env.GIT_DIR;
    process.env.GIT_DIR = join(other.repo, ".git");
    try {
      f.run("ensure");
      const metadata = JSON.parse(readFileSync(join(f.data, "database.json"), "utf8"));
      expect(metadata.git_common_directory_hash).toBe(createHash("sha256").update(join(f.repo, ".git")).digest("hex"));
      const cleanEnv = { ...f.env, XDG_DATA_HOME: join(f.root, "xdg") };
      const path = devDatabaseCommand(["path", "--repo", f.repo], cleanEnv);
      expect(path).toContain(createHash("sha256").update(join(f.repo, ".git")).digest("hex").slice(0, 16));
      expect(existsSync(other.data)).toBe(false);
    } finally { if (prior === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = prior; }
  });
  test("path/status do not create missing data and ignore ambient DATABASE_URL", () => {
    const f = fixture(); f.env.DATABASE_URL = "sqlite:///never-open-this-path";
    expect(f.run("path")).toBe(f.database);
    const status = JSON.parse(f.run("status"));
    expect(status.compatibility).toBe("MISSING"); expect(status.path).toBe(f.database);
    expect(existsSync(f.data)).toBe(false);
  });
  test("ensure creates current schema and status accepts its canonical checksum", () => {
    const f = fixture(); expect(f.run("ensure")).toBe(f.database);
    const status = JSON.parse(f.run("status"));
    expect(status.schema_head).toBe(CURRENT_SCHEMA_VERSION); expect(status.compatibility).toBe("COMPATIBLE");
    expect(status.schema_checksum_valid).toBe(true); expect(status.administrator_configured).toBe(false);
    expect(status.manifest_consistency).toBe("CURRENT");
    const before = hash(f.database); f.run("ensure"); expect(hash(f.database)).toBe(before);
  });
  test("readiness status accepts missing/current databases and rejects older schemas without mutation", () => {
    const f = fixture();
    expect(JSON.parse(f.run("status", "--require-compatible")).compatibility).toBe("MISSING");
    f.seed();
    expect(JSON.parse(f.run("status", "--require-compatible")).compatibility).toBe("COMPATIBLE");
    rmSync(f.database);
    f.seed(f.database, "20261127_s57");
    const before = hash(f.database);
    expect(JSON.parse(f.run("status")).compatibility).toBe("NEEDS_FORWARD_MIGRATION");
    expect(() => f.run("status", "--require-compatible")).toThrow(
      "DEVELOPMENT_DATABASE_NOT_READY:NEEDS_FORWARD_MIGRATION",
    );
    expect(hash(f.database)).toBe(before);
  });
  test("explicit migration requires confirmation and backup verification, then preserves data", () => {
    const f = fixture(); seedSupportedS57(f); const before = hash(f.database);
    expect(() => f.run("migrate")).toThrow("DEVELOPMENT_DATABASE_MIGRATION_CONFIRMATION_REQUIRED");
    expect(() => f.run("migrate", "--confirm", "MIGRATE")).toThrow("DEVELOPMENT_DATABASE_BACKUP_VERIFICATION_REQUIRED");
    expect(hash(f.database)).toBe(before);

    const migrated = JSON.parse(f.run("migrate", "--confirm", "MIGRATE", "--backup-verified", "YES"));
    expect(migrated).toEqual({ result: "MIGRATED", previous_schema_head: "20261127_s57", schema_head: CURRENT_SCHEMA_VERSION, compatibility: "COMPATIBLE" });
    expect(inspectDevelopmentDatabase(f.database).schema_checksum_valid).toBe(true);
    const current = openSqliteConnection(f.database, { readonly: true }).client;
    try {
      expect(current.query("SELECT code,display_name FROM inventory_funding_sources WHERE code='SYNTHETIC_KEEP'").get()).toEqual({ code: "SYNTHETIC_KEEP", display_name: "Synthetic Source" });
      expect(current.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
      expect(current.query("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally { current.close(); }
    expect(JSON.parse(readFileSync(join(f.data, "database.json"), "utf8")).schema_expectation).toBe(CURRENT_SCHEMA_VERSION);
    expect(JSON.parse(f.run("migrate", "--confirm", "MIGRATE")).result).toBe("NOOP");
  });
  test("explicit migration refuses an open database and protected production roots", () => {
    const f = fixture(); seedSupportedS57(f); const before = hash(f.database);
    const handle = openSqliteConnection(f.database, { readonly: true }).client;
    try {
      expect(() => f.run("migrate", "--confirm", "MIGRATE", "--backup-verified", "YES")).toThrow("DEVELOPMENT_DATABASE_BUSY");
    } finally { handle.close(); }
    expect(hash(f.database)).toBe(before);

    expect(() => devDatabaseCommand([
      "migrate", "--repo", f.repo, "--data-dir", "/var/lib/operatoros/data", "--expected-schema", CURRENT_SCHEMA_VERSION,
      "--confirm", "MIGRATE", "--backup-verified", "YES",
    ], f.env)).toThrow("DEVELOPMENT_DATABASE_PROTECTED_ROOT");
    expect(hash(f.database)).toBe(before);
  });
  test("explicit migration refuses databases without managed repository metadata", () => {
    const f = fixture(); seedSupportedS57(f); const before = hash(f.database);
    rmSync(join(f.data, "database.json"));
    expect(() => f.run("migrate", "--confirm", "MIGRATE", "--backup-verified", "YES")).toThrow("DEVELOPMENT_DATABASE_METADATA_REQUIRED");
    expect(hash(f.database)).toBe(before);
    expect(existsSync(join(f.data, "database.json"))).toBe(false);
  });
  test.each(["20260724_s42", "20260725_s43"])("ensure/reset preserve and refuse %s", (version) => {
    const f = fixture(); f.seed(f.database, version); const before = hash(f.database);
    for (const command of ["ensure", "reset"]) expect(() => f.run(command, ...(command === "reset" ? ["--confirm", "RESET"] : []))).toThrow("DATA_DIR_LEGACY_DATABASE_REQUIRES_MANUAL_MIGRATION");
    expect(hash(f.database)).toBe(before); expect(readdirSync(f.data)).toEqual(["operatoros.sqlite"]);
    expect(JSON.parse(f.run("status")).compatibility).toBe("NEEDS_FORWARD_MIGRATION");
  });
  test("legacy filename is preserved without automatic migration", () => {
    const f = fixture(), path = join(f.data, "operatoros-development.db"); f.seed(path, "20260724_s42"); const before = hash(path);
    for (const command of ["ensure", "reset", "adopt", "candidates"]) expect(() => f.run(command, "--runtime", f.runtime, "--session", "fixture", "--confirm", "RESET")).toThrow("DATA_DIR_LEGACY_DATABASE_REQUIRES_MANUAL_MIGRATION");
    expect(hash(path)).toBe(before); expect(existsSync(f.database)).toBe(false); expect(readdirSync(f.data)).toEqual(["operatoros-development.db"]);
  });
  test.each(["20260724_s42", "20260725_s43"])("adopt refuses a %s source and candidates classify it incompatible", (version) => {
    const f = fixture(), source = f.session(version), before = hash(source);
    const candidates = JSON.parse(f.run("candidates", "--runtime", f.runtime)); expect(candidates[0].compatibility).toBe("incompatible");
    expect(() => f.run("adopt", "--runtime", f.runtime, "--session", "fixture")).toThrow("DATA_DIR_LEGACY_DATABASE_REQUIRES_MANUAL_MIGRATION");
    expect(hash(source)).toBe(before); expect(existsSync(f.database)).toBe(false);
  });
  test("adopt validates a current source and never overwrites a destination", () => {
    const f = fixture(), source = f.session(), before = hash(source);
    expect(JSON.parse(f.run("candidates", "--runtime", f.runtime))[0].compatibility).toBe("compatible");
    expect(f.run("adopt", "--runtime", f.runtime, "--session", "fixture")).toBe(f.database);
    expect(inspectDevelopmentDatabase(f.database).schema_checksum_valid).toBe(true); expect(hash(source)).toBe(before);
    const adopted = hash(f.database);
    expect(() => f.run("adopt", "--runtime", f.runtime, "--session", "fixture")).toThrow("PERSISTENT_DESTINATION_ALREADY_EXISTS");
    expect(hash(f.database)).toBe(adopted);
  });
  test("reset needs confirmation and refuses open handles", () => {
    const f = fixture(); f.run("ensure"); const before = hash(f.database);
    expect(() => f.run("reset")).toThrow("DEVELOPMENT_DATABASE_RESET_CONFIRMATION_REQUIRED");
    expect(hash(f.database)).toBe(before);
    const handle = openSqliteConnection(f.database, { readonly: true }).client;
    try { expect(() => f.run("reset", "--confirm", "RESET")).toThrow("DEVELOPMENT_DATABASE_BUSY"); }
    finally { handle.close(); }
    expect(hash(f.database)).toBe(before);
    expect(f.run("reset", "--confirm", "RESET")).toBe(f.database);
    expect(inspectDevelopmentDatabase(f.database).schema_checksum_valid).toBe(true);
  });
  test("corrupt schema is invalid and ensure preserves its bytes", () => {
    const f = fixture(); mkdirSync(f.data); writeFileSync(f.database, "synthetic invalid sqlite"); const before = hash(f.database);
    expect(JSON.parse(f.run("status")).compatibility).toBe("INVALID_SCHEMA_STATE");
    expect(() => f.run("ensure")).toThrow("PERSISTENT_DEVELOPMENT_DATABASE_INCOMPATIBLE"); expect(hash(f.database)).toBe(before);
    expect(() => f.run("reset")).toThrow("DEVELOPMENT_DATABASE_RESET_CONFIRMATION_REQUIRED"); expect(hash(f.database)).toBe(before);
    expect(f.run("reset", "--confirm", "RESET")).toBe(f.database); expect(inspectDevelopmentDatabase(f.database).schema_checksum_valid).toBe(true);
  });
  test("symlinked data, files, metadata, and candidate roots fail closed", () => {
    const f = fixture(); mkdirSync(f.data); const other = join(f.root, "other"); mkdirSync(other);
    symlinkSync(other, f.database);
    expect(() => f.run("ensure")).toThrow("PERSISTENT_DEVELOPMENT_DATABASE_INCOMPATIBLE"); expect(readdirSync(other)).toEqual([]);
    rmSync(f.database); symlinkSync(other, join(f.data, "database.json"));
    expect(() => f.run("ensure")).toThrow("DEVELOPMENT_DATABASE_METADATA_INVALID");
    rmSync(f.data, { recursive: true }); symlinkSync(other, f.data);
    expect(() => f.run("path")).toThrow("DEVELOPMENT_DATA_SYMLINK_REJECTED");
  });
  test("protected-looking data path is rejected before database access", () => {
    const f = fixture();
    expect(() => devDatabaseCommand(["ensure", "--repo", f.repo, "--data-dir", join(f.repo, "backend/attendance.db"), "--expected-schema", CURRENT_SCHEMA_VERSION], f.env)).toThrow("DATA_DIR_PATH_REJECTED");
    expect(readdirSync(f.repo)).toEqual([".git"]);
  });
});
