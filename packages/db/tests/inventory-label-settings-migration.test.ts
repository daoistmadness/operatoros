import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFreshDatabase, CURRENT_SCHEMA_FINGERPRINT, CURRENT_SCHEMA_VERSION, migrateExistingDatabase, openDatabase, schemaFingerprint, S60_SCHEMA_VERSION, S61_SCHEMA_FINGERPRINT, S61_SCHEMA_VERSION } from "../src";
import { S60_SCHEMA_FINGERPRINT } from "../src/manifest";

describe("inventory label settings migration", () => {
  it("upgrades S60 with legacy defaults and preserves label generation history", () => {
    const root = mkdtempSync(join(tmpdir(), "operatoros-label-settings-migration-"));
    const path = join(root, "operatoros.sqlite");
    try {
      createFreshDatabase(path);
      const source = openDatabase(path, { validate: false });
      try {
        source.client.run(
          `INSERT INTO inventory_label_generations
            (id,actor_id,actor_role,generated_at,template_id,layout_version,generation_kind,
             asset_manifest_json,starting_index,page_count,monochrome,cutting_guides,offset_x_mm,
             offset_y_mm,output_bytes,output_sha256)
           VALUES ('synthetic-generation','synthetic-admin','admin','2026-12-08T00:00:00.000Z',
             '103','institutional-v1','ORIGINAL','[["synthetic-asset","SD-IT-0001"]]',
             0,1,0,0,0,0,128,?)`,
          ["a".repeat(64)],
        );
        source.client.exec("DROP TABLE inventory_label_settings");
        source.client.run("DELETE FROM operatoros_schema_migrations WHERE version = ?", [S61_SCHEMA_VERSION]);
        expect(schemaFingerprint(source.client)).toBe(S60_SCHEMA_FINGERPRINT);
        expect(source.client.query("SELECT version FROM operatoros_schema_migrations WHERE version = ?").get(S60_SCHEMA_VERSION)).toEqual({
          version: S60_SCHEMA_VERSION,
        });
      } finally {
        source.close();
      }

      expect(migrateExistingDatabase(path)).toBe("MIGRATED");
      expect(migrateExistingDatabase(path)).toBe("NOOP");
      const migrated = openDatabase(path);
      try {
        expect(schemaFingerprint(migrated.client)).toBe(S61_SCHEMA_FINGERPRINT);
        expect(CURRENT_SCHEMA_FINGERPRINT).toBe(S61_SCHEMA_FINGERPRINT);
        expect(migrated.client.query("SELECT layout_version,header_mode FROM inventory_label_settings WHERE id=1").get()).toEqual({
          layout_version: "institutional-v1",
          header_mode: "LOGO_AND_NAME",
        });
        expect(migrated.client.query("SELECT id,layout_version,asset_manifest_json FROM inventory_label_generations WHERE id='synthetic-generation'").get()).toEqual({
          id: "synthetic-generation",
          layout_version: "institutional-v1",
          asset_manifest_json: '[["synthetic-asset","SD-IT-0001"]]',
        });
        expect(migrated.client.query("SELECT version,predecessor FROM operatoros_schema_migrations WHERE version = ?").get(CURRENT_SCHEMA_VERSION)).toEqual({
          version: CURRENT_SCHEMA_VERSION,
          predecessor: S60_SCHEMA_VERSION,
        });
        expect(migrated.client.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
        expect(migrated.client.query("PRAGMA foreign_key_check").all()).toEqual([]);
      } finally {
        migrated.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("preserves S60 inventory, branding, audit, history, and managed bytes while adding only the V1 settings default", () => {
    const root = mkdtempSync(join(tmpdir(), "operatoros-label-settings-preservation-"));
    const path = join(root, "operatoros.sqlite");
    const logoBytes = readFileSync(join(import.meta.dir, "../../../apps/api/tests/fixtures/school-logo.synthetic.png"));
    const sha256 = createHash("sha256").update(logoBytes).digest("hex");
    const logoPath = join(root, "upp-reports", "sha256", sha256.slice(0, 2), sha256);
    mkdirSync(join(root, "upp-reports", "sha256", sha256.slice(0, 2)), { recursive: true, mode: 0o700 });
    writeFileSync(logoPath, logoBytes, { mode: 0o600 });

    try {
      createFreshDatabase(path);
      const source = openDatabase(path, { validate: false });
      try {
        source.client.run("INSERT INTO school_units (id,name) VALUES (11,'Synthetic Origin Unit'),(12,'Synthetic Current Unit')");
        source.client.run("INSERT INTO inventory_asset_categories (code,display_name,normalized_name) VALUES ('SYN','Synthetic category','synthetic category')");
        source.client.run("INSERT INTO inventory_funding_sources (code,display_name,normalized_name) VALUES ('SYNTH','Synthetic funding','synthetic funding')");
        source.client.run(`INSERT INTO inventory_assets
          (id,asset_code,school_unit_id,current_unit_id,category,item_name,brand,location,funding_source,budget_year,price,status)
          VALUES ('asset-active','SD-SYN-7001',11,12,'SYN','Synthetic active laboratory laptop','Synthetic Brand','Lab 1','SYNTH',2026,1250000,'ACTIVE')`);
        source.client.run(`INSERT INTO inventory_assets
          (id,asset_code,school_unit_id,current_unit_id,category,item_name,funding_source,budget_year,price,status,retired_at,retired_reason)
          VALUES ('asset-retired','SD-IT-7002',11,NULL,'IT','Synthetic retired projector','BOSP_REGULER',2024,850000,'RETIRED','2025-11-30','Synthetic end of life')`);
        source.client.run(`INSERT INTO report_branding_configs
          (id,school_name,report_header_title,report_subtitle,primary_color,secondary_color,accent_color,logo_path,logo_label,footer_text,prepared_by,is_default)
          VALUES (17,'Synthetic Institution','Synthetic Institution','Synthetic report','#1E3A8A','#0F172A','#F97316',?,'Synthetic managed logo','Synthetic footer','Synthetic operator',1)`,
        [`operatoros-logo-v1:image/png:${sha256}:${logoBytes.byteLength}`]);
        source.client.run(`INSERT INTO inventory_label_generations
          (id,actor_id,actor_role,generated_at,template_id,layout_version,generation_kind,
           asset_manifest_json,starting_index,page_count,monochrome,cutting_guides,offset_x_mm,
           offset_y_mm,output_bytes,output_sha256)
          VALUES ('synthetic-generation','synthetic-admin','admin','2026-12-08T00:00:00.000Z',
           '103','institutional-v1','ORIGINAL','[["asset-active","SD-SYN-7001"]]',
           0,1,0,0,0,0,128,?)`, ["a".repeat(64)]);
        source.client.run(`INSERT INTO operations_audit_events
          (event_id,actor_id,actor_role,capability,entity_type,entity_reference,operation,risk_level,source,success,metadata,schema_version)
          VALUES ('synthetic-audit-event','synthetic-admin','admin','manage_report_branding','REPORT_BRANDING','17',
          'SCHOOL_LOGO_UPLOAD','MEDIUM','API',1,'{}','1')`);
        source.client.exec("DROP TABLE inventory_label_settings");
        source.client.run("DELETE FROM operatoros_schema_migrations WHERE version = ?", [S61_SCHEMA_VERSION]);
        expect(schemaFingerprint(source.client)).toBe(S60_SCHEMA_FINGERPRINT);
      } finally {
        source.close();
      }

      expect(migrateExistingDatabase(path)).toBe("MIGRATED");
      expect(migrateExistingDatabase(path)).toBe("NOOP");
      const migrated = openDatabase(path);
      try {
        expect(migrated.client.query("SELECT id,asset_code,school_unit_id,current_unit_id,category,item_name,funding_source,price,budget_year,status FROM inventory_assets ORDER BY id").all()).toEqual([
          { id: "asset-active", asset_code: "SD-SYN-7001", school_unit_id: 11, current_unit_id: 12, category: "SYN", item_name: "Synthetic active laboratory laptop", funding_source: "SYNTH", price: 1250000, budget_year: 2026, status: "ACTIVE" },
          { id: "asset-retired", asset_code: "SD-IT-7002", school_unit_id: 11, current_unit_id: null, category: "IT", item_name: "Synthetic retired projector", funding_source: "BOSP_REGULER", price: 850000, budget_year: 2024, status: "RETIRED" },
        ]);
        expect(migrated.client.query("SELECT id,school_name,report_header_title,logo_path,is_default FROM report_branding_configs WHERE id=17").get()).toEqual({
          id: 17,
          school_name: "Synthetic Institution",
          report_header_title: "Synthetic Institution",
          logo_path: `operatoros-logo-v1:image/png:${sha256}:${logoBytes.byteLength}`,
          is_default: 1,
        });
        expect(migrated.client.query("SELECT id,name FROM school_units WHERE id IN (11,12) ORDER BY id").all()).toEqual([
          { id: 11, name: "Synthetic Origin Unit" },
          { id: 12, name: "Synthetic Current Unit" },
        ]);
        expect(migrated.client.query("SELECT code,display_name,normalized_name FROM inventory_asset_categories WHERE code='SYN'").get()).toEqual({
          code: "SYN", display_name: "Synthetic category", normalized_name: "synthetic category",
        });
        expect(migrated.client.query("SELECT code,display_name,normalized_name FROM inventory_funding_sources WHERE code='SYNTH'").get()).toEqual({
          code: "SYNTH", display_name: "Synthetic funding", normalized_name: "synthetic funding",
        });
        expect(createHash("sha256").update(readFileSync(logoPath)).digest("hex")).toBe(sha256);
        expect(migrated.client.query("SELECT event_id,operation,entity_reference FROM operations_audit_events WHERE event_id='synthetic-audit-event'").get()).toEqual({
          event_id: "synthetic-audit-event",
          operation: "SCHOOL_LOGO_UPLOAD",
          entity_reference: "17",
        });
        expect(migrated.client.query("SELECT id,asset_manifest_json FROM inventory_label_generations WHERE id='synthetic-generation'").get()).toEqual({
          id: "synthetic-generation",
          asset_manifest_json: '[["asset-active","SD-SYN-7001"]]',
        });
        expect(migrated.client.query("SELECT layout_version,header_mode FROM inventory_label_settings WHERE id=1").get()).toEqual({
          layout_version: "institutional-v1",
          header_mode: "LOGO_AND_NAME",
        });
        expect(migrated.client.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
        expect(migrated.client.query("PRAGMA foreign_key_check").all()).toEqual([]);
      } finally {
        migrated.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
