import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFreshDatabase, CURRENT_SCHEMA_FINGERPRINT, migrateExistingDatabase, openDatabase, schemaFingerprint, S60_SCHEMA_VERSION, S61_SCHEMA_VERSION } from "../src";
import type { SqliteClient } from "../src/sqlite-client";

type SchemaSetup = (path: string) => void;

function prepareFreshS60(path: string): void {
  createFreshDatabase(path);
}

function prepareS59Upgrade(path: string): void {
  createFreshDatabase(path);
  const source = openDatabase(path, { validate: false });
  try {
    source.client.exec("DROP TABLE inventory_label_generations");
    source.client.exec("DROP TABLE inventory_label_settings");
    source.client.run("DELETE FROM operatoros_schema_migrations WHERE version = ?", [S60_SCHEMA_VERSION]);
    source.client.run("DELETE FROM operatoros_schema_migrations WHERE version = ?", [S61_SCHEMA_VERSION]);
  } finally {
    source.close();
  }
  expect(migrateExistingDatabase(path)).toBe("MIGRATED");
}

function withDatabase(setup: SchemaSetup, run: (client: SqliteClient) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "operatoros-label-history-constraint-"));
  const path = join(directory, "operatoros.sqlite");
  try {
    setup(path);
    const database = openDatabase(path);
    try {
      run(database.client);
    } finally {
      database.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function insertGeneration(
  client: SqliteClient,
  input: {
    id: string;
    generationKind: "ORIGINAL" | "REPLACEMENT";
    replacementOfId: string | null;
    replacementReason: string | null;
  },
): void {
  client.run(
    `INSERT INTO inventory_label_generations
      (id, actor_id, actor_role, generated_at, template_id, layout_version, generation_kind,
       replacement_of_id, replacement_reason, asset_manifest_json, starting_index, page_count,
       monochrome, cutting_guides, offset_x_mm, offset_y_mm, output_bytes, output_sha256)
     VALUES (?, 'synthetic-admin', 'admin', '2026-12-04T00:00:00.000Z', '103', 'v1', ?, ?, ?,
       '[{"id":"synthetic-asset","asset_code":"SD-IT-0011"}]', 0, 1, 0, 0, 0, 0, 128, ?)`,
    [input.id, input.generationKind, input.replacementOfId, input.replacementReason, "a".repeat(64)],
  );
}

describe("Inventory label history replacement constraint", () => {
  const schemaSetups: Array<{ name: string; prepare: SchemaSetup }> = [
    { name: "fresh S60", prepare: prepareFreshS60 },
    { name: "S59 upgraded to S60", prepare: prepareS59Upgrade },
  ];

  for (const schemaSetup of schemaSetups) {
    it(`${schemaSetup.name} accepts original and replacement records with valid fields`, () => {
      withDatabase(schemaSetup.prepare, (client) => {
        insertGeneration(client, {
          id: "synthetic-original",
          generationKind: "ORIGINAL",
          replacementOfId: null,
          replacementReason: null,
        });
        insertGeneration(client, {
          id: "synthetic-replacement",
          generationKind: "REPLACEMENT",
          replacementOfId: "synthetic-original",
          replacementReason: "Synthetic label damage",
        });

        expect(client.query("SELECT generation_kind,replacement_of_id FROM inventory_label_generations ORDER BY sequence").all()).toEqual([
          { generation_kind: "ORIGINAL", replacement_of_id: null },
          { generation_kind: "REPLACEMENT", replacement_of_id: "synthetic-original" },
        ]);
      });
    });

    it(`${schemaSetup.name} rejects a replacement record without a source ID`, () => {
      withDatabase(schemaSetup.prepare, (client) => {
        expect(() => insertGeneration(client, {
          id: "synthetic-null-source-replacement",
          generationKind: "REPLACEMENT",
          replacementOfId: null,
          replacementReason: "Synthetic label damage",
        })).toThrow();

        expect(client.query("SELECT COUNT(*) AS count FROM inventory_label_generations").get()).toEqual({ count: 0 });
      });
    });
  }

  it("keeps fresh and upgraded label-history schema fingerprints in parity", () => {
    let freshFingerprint = "";
    let upgradedFingerprint = "";
    withDatabase(prepareFreshS60, (client) => {
      freshFingerprint = schemaFingerprint(client);
    });
    withDatabase(prepareS59Upgrade, (client) => {
      upgradedFingerprint = schemaFingerprint(client);
    });

    expect(freshFingerprint).toBe(CURRENT_SCHEMA_FINGERPRINT);
    expect(upgradedFingerprint).toBe(CURRENT_SCHEMA_FINGERPRINT);
    expect(upgradedFingerprint).toBe(freshFingerprint);
  });
});
