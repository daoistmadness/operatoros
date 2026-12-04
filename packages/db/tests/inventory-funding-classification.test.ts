import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFreshDatabase, CURRENT_SCHEMA_FINGERPRINT, CURRENT_SCHEMA_VERSION, migrateExistingDatabase, openDatabase, S58_SCHEMA_FINGERPRINT, S58_SCHEMA_VERSION, S59_SCHEMA_VERSION, S60_SCHEMA_VERSION, schemaFingerprint } from "../src";
import { installS59InventoryFundingSources } from "../src/bootstrap";
import { openSqliteConnection } from "../src/sqlite-client";

function withS58Database(run: (path: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "operatoros-inventory-funding-s58-"));
  const path = join(root, "operatoros.sqlite");
  try {
    createFreshDatabase(path);
    const db = openSqliteConnection(path).client;
    try {
      db.exec("PRAGMA foreign_keys = ON");
      db.run("INSERT INTO school_units (id,name) VALUES (1,'Synthetic Funding Unit')");
      db.run(
        `INSERT INTO inventory_assets
          (id,asset_code,school_unit_id,current_unit_id,category,item_name,funding_source,budget_year,price)
         VALUES ('ast_funding_s58_0001','SD-IT-0007',1,1,'IT','Historical BOS asset','BOS',2024,12500000)`,
      );
      db.run("INSERT INTO inventory_asset_sequences (school_unit_id,category,last_sequence) VALUES (1,'IT',7)");
      db.run(
        `INSERT INTO operations_audit_events
          (event_id,actor_id,actor_role,capability,entity_type,entity_reference,operation,risk_level,source,success,changed_fields,metadata,schema_version)
         VALUES ('event_funding_s58_0001','synthetic-admin','admin','manage_inventory','INVENTORY_ASSET','ast_funding_s58_0001','CREATE_ASSET','LOW','API',1,'[\"asset_code\"]','{\"asset_code\":\"SD-IT-0007\"}','1')`,
      );

      db.exec("DROP TABLE inventory_label_generations");
      db.run("DELETE FROM operatoros_schema_migrations WHERE version = ?", [S60_SCHEMA_VERSION]);
      db.run("DELETE FROM inventory_funding_sources WHERE code IN ('BOSP_REGULER','BOSP_KINERJA')");
      db.run("DELETE FROM operatoros_schema_migrations WHERE version = ?", [S59_SCHEMA_VERSION]);
      expect(schemaFingerprint(db)).toBe(S58_SCHEMA_FINGERPRINT);
      expect(db.query("SELECT version FROM operatoros_schema_migrations WHERE version = ?").get(S58_SCHEMA_VERSION)).toEqual({ version: S58_SCHEMA_VERSION });
    } finally {
      db.close();
    }
    run(path);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("Inventory BOSP funding migration", () => {
  it("adds the classifications from S58 without changing historical asset identity or audit data", () => withS58Database((path) => {
    expect(migrateExistingDatabase(path)).toBe("MIGRATED");
    expect(migrateExistingDatabase(path)).toBe("NOOP");

    const handle = openDatabase(path);
    const db = handle.client;
    try {
      expect(db.query("SELECT version,predecessor FROM operatoros_schema_migrations WHERE version = ?").get(S59_SCHEMA_VERSION)).toEqual({
        version: S59_SCHEMA_VERSION,
        predecessor: S58_SCHEMA_VERSION,
      });
      expect(db.query("SELECT version,predecessor FROM operatoros_schema_migrations WHERE version = ?").get(CURRENT_SCHEMA_VERSION)).toEqual({
        version: CURRENT_SCHEMA_VERSION,
        predecessor: S59_SCHEMA_VERSION,
      });
      expect(db.query("SELECT version,schema_fingerprint FROM operatoros_schema_migrations WHERE version = ?").get(S58_SCHEMA_VERSION)).toEqual({
        version: S58_SCHEMA_VERSION,
        schema_fingerprint: S58_SCHEMA_FINGERPRINT,
      });
      expect(schemaFingerprint(db)).toBe(CURRENT_SCHEMA_FINGERPRINT);
      expect(db.query("SELECT id,asset_code,category,item_name,funding_source,budget_year,price FROM inventory_assets WHERE id='ast_funding_s58_0001'").get()).toEqual({
        id: "ast_funding_s58_0001",
        asset_code: "SD-IT-0007",
        category: "IT",
        item_name: "Historical BOS asset",
        funding_source: "BOS",
        budget_year: 2024,
        price: 12500000,
      });
      expect(db.query("SELECT school_unit_id,category,last_sequence FROM inventory_asset_sequences").get()).toEqual({ school_unit_id: 1, category: "IT", last_sequence: 7 });
      expect(db.query("SELECT event_id,entity_reference,operation,metadata FROM operations_audit_events").get()).toEqual({
        event_id: "event_funding_s58_0001",
        entity_reference: "ast_funding_s58_0001",
        operation: "CREATE_ASSET",
        metadata: "{\"asset_code\":\"SD-IT-0007\"}",
      });

      installS59InventoryFundingSources(db);
      installS59InventoryFundingSources(db);
      expect(db.query("SELECT code,display_name FROM inventory_funding_sources WHERE code IN ('BOSP_REGULER','BOSP_KINERJA') ORDER BY code").all()).toEqual([
        { code: "BOSP_KINERJA", display_name: "BOSP KINERJA" },
        { code: "BOSP_REGULER", display_name: "BOSP REGULER" },
      ]);
      expect(db.query("SELECT COUNT(*) AS count FROM inventory_funding_sources WHERE normalized_name IN ('bosp reguler','bosp kinerja')").get()).toEqual({ count: 2 });
      expect(db.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
      expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      handle.close();
    }
  }));

  it("rejects a conflicting BOSP REGULER name without changing the database", () => withS58Database((path) => {
    const source = openSqliteConnection(path).client;
    source.run("UPDATE inventory_funding_sources SET display_name='BOSP REGULER',normalized_name='bosp reguler' WHERE code='BOS'");
    source.close();

    expect(() => migrateExistingDatabase(path)).toThrow("MIGRATION_FUNDING_SOURCE_CONFLICT");

    const handle = openSqliteConnection(path).client;
    try {
      expect(handle.query("SELECT code,display_name FROM inventory_funding_sources WHERE normalized_name='bosp reguler'").all()).toEqual([
        { code: "BOS", display_name: "BOSP REGULER" },
      ]);
      expect(handle.query("SELECT version FROM operatoros_schema_migrations WHERE version = ?").get(S59_SCHEMA_VERSION)).toBeNull();
      expect(handle.query("SELECT version FROM operatoros_schema_migrations WHERE version = ?").get(S58_SCHEMA_VERSION)).toEqual({ version: S58_SCHEMA_VERSION });
      expect(schemaFingerprint(handle)).toBe(S58_SCHEMA_FINGERPRINT);
    } finally {
      handle.close();
    }
  }));
});
