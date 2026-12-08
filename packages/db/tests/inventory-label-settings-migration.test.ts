import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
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
             '103','institutional-v1','ORIGINAL','[{"id":"synthetic-asset","asset_code":"SD-IT-0001"}]',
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
          asset_manifest_json: '[{"id":"synthetic-asset","asset_code":"SD-IT-0001"}]',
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
});
