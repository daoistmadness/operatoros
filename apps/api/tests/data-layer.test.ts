import { describe, expect, it } from "bun:test";
import { openTestDatabase } from "./fixtures/database";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

function sha256FileSync(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
import { createFreshDatabase, CURRENT_SCHEMA_VERSION, inTransaction, openDatabase, REQUIRED_TABLES, S58_SCHEMA_VERSION, validateDatabase } from "@operatoros/db";


const repoRoot = new URL("../../../", import.meta.url).pathname.replace(/\/$/, "");

function disposableDatabasePath(label: string): string {
  const directory = mkdtempSync(join(tmpdir(), `operatoros-${label}-`));
  return join(directory, "operatoros.sqlite");
}

function removeDisposableDatabase(path: string): void {
  rmSync(dirname(path), { recursive: true, force: true });
}

function bootstrapDatabase(path: string): void {
  createFreshDatabase(path);
}

describe("S5.7 data layer", () => {
  it("opens and validates a fresh disposable S5.7 database", () => {
    const path = disposableDatabasePath("fresh");
    try {
      bootstrapDatabase(path);
      const handle = openDatabase(path, { readonly: true });
      expect(handle.db).toBeDefined();
      handle.close();
    } finally {
      removeDisposableDatabase(path);
    }
  }, 30000);

  it("creates every table declared by the current schema snapshot", () => {
    const path = disposableDatabasePath("fresh-parity");
    try {
      bootstrapDatabase(path);
      const client = openTestDatabase(path, { readonly: true }).client;
      const present = new Set(
        (client.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((row) => row.name),
      );
      client.close();
      const schemaSource = readFileSync(`${repoRoot}/packages/db/src/schema.ts`, "utf8");
      const declared = [...schemaSource.matchAll(/sqliteTable\("([^"]+)"/g)].map((match) => match[1] as string);
      expect(declared.length).toBeGreaterThan(0);
      const missing = declared.filter((table) => !present.has(table));
      expect(missing).toEqual([]);
    } finally {
      removeDisposableDatabase(path);
    }
  }, 30000);

  it("rejects the protected operational database before opening it", () => {
    expect(() => openDatabase("/tmp/attendance.db")).toThrow("PROTECTED_DATABASE_FORBIDDEN");
  });

  it("rolls back a failed transaction", () => {
    const client = openTestDatabase(":memory:").client;
    client.run("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
    expect(() =>
      inTransaction(client, () => {
        client.run("INSERT INTO items (name) VALUES (?)", ["kept only until failure"]);
        throw new Error("abort");
      }),
    ).toThrow("abort");
    expect(client.query("SELECT COUNT(*) AS count FROM items").get()).toEqual({ count: 0 });
    client.close();
  });

  it("fails closed on an incomplete current-schema state", () => {
    const path = disposableDatabasePath("historical-65");
    try {
      bootstrapDatabase(path);
      const client = openTestDatabase(path).client;
      const removedTables = ["staff_members", "staff_education", "staff_identifiers", "staff_contact_details", "staff_import_batches", "staff_import_rows", "staff_import_issues", "staff_job_title_mappings", "staff_jenjang_assignments", "dismissal_policies", "dismissal_policy_audits", "teacher_class_assignments", "teacher_class_assignment_audit"];
      for (const table of removedTables) {
        client.run(`DROP TABLE IF EXISTS "${table}"`);
      }
      client.close();
      const probe = openTestDatabase(path, { readonly: true }).client;
      const before = (probe.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name).sort().join(",");
      const ledgerBefore = (probe.query("SELECT version FROM operatoros_schema_migrations ORDER BY version").all() as { version: string }[]).map((r) => r.version);
      probe.close();
      expect(before.split(",").length).toBe(
        REQUIRED_TABLES.filter((table) => !removedTables.includes(table)).length + 1,
      );
      expect(ledgerBefore).toContain(S58_SCHEMA_VERSION);
      expect(ledgerBefore).toContain(CURRENT_SCHEMA_VERSION);
      let error: unknown;
      try {
        openDatabase(path);
      } catch (value) {
        error = value;
      }
      expect(String(error)).toContain("EXISTING_SCHEMA_INCOMPLETE");
      expect(String(error)).toContain("staff_members");
      expect(String(error)).toContain("dismissal_policies");
      expect(String(error)).toContain("teacher_class_assignments");
    } finally {
      removeDisposableDatabase(path);
    }
  }, 30000);

  it("rejects a disposable valid schema with any single required table removed", () => {
    expect.assertions(REQUIRED_TABLES.length);
    const template = disposableDatabasePath("template");
    try {
      bootstrapDatabase(template);
      for (const table of REQUIRED_TABLES) {
        const path = disposableDatabasePath("drop-one");
        try {
          copyFileSync(template, path);
          const client = openTestDatabase(path).client;
          client.run(`PRAGMA foreign_keys = OFF`);
          client.run(`DROP TABLE IF EXISTS "${table}"`);
          client.close();
          expect(() => openDatabase(path)).toThrow(/EXISTING_SCHEMA_INCOMPLETE|missing tables/);
        } finally {
          removeDisposableDatabase(path);
        }
      }
    } finally {
      removeDisposableDatabase(template);
    }
  }, 600000);

  it("leaves an incomplete database byte-identical after failed validation", () => {
    const path = disposableDatabasePath("nonmutation");
    try {
      bootstrapDatabase(path);
      const client = openTestDatabase(path).client;
      client.run("DROP TABLE staff_members");
      client.close();
      const before = sha256FileSync(path);
      expect(() => openDatabase(path)).toThrow("EXISTING_SCHEMA_INCOMPLETE");
      expect(sha256FileSync(path)).toBe(before);
    } finally {
      removeDisposableDatabase(path);
    }
  }, 30000);

  it("rejects an unknown physical schema with extra tables", () => {
    const path = disposableDatabasePath("extras");
    try {
      bootstrapDatabase(path);
      const client = openTestDatabase(path).client;
      client.run("CREATE TABLE unrelated_legacy_notes (id INTEGER PRIMARY KEY, note TEXT)");
      client.close();
      expect(() => openDatabase(path, { readonly: true })).toThrow("DATABASE_CHECKSUM_MISMATCH");
    } finally {
      removeDisposableDatabase(path);
    }
  }, 30000);

  it("fails closed when a required trigger is missing from an otherwise complete schema", () => {
    const path = disposableDatabasePath("missing-trigger");
    try {
      bootstrapDatabase(path);
      const client = openTestDatabase(path).client;
      client.run("DROP TRIGGER trg_student_master_change_history_no_delete");
      client.close();
      expect(() => openDatabase(path)).toThrow("DATABASE_SCHEMA_INVALID");
    } finally {
      removeDisposableDatabase(path);
    }
  }, 30000);

  it("fails closed when the migration ledger is missing entirely", () => {
    const client = openTestDatabase(":memory:").client;
    expect(() => validateDatabase(client)).toThrow();
    client.close();
  });
});
