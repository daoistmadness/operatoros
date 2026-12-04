CREATE TABLE inventory_label_generations (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  template_id TEXT NOT NULL,
  layout_version TEXT NOT NULL,
  generation_kind TEXT NOT NULL,
  replacement_of_id TEXT,
  replacement_reason TEXT,
  asset_manifest_json TEXT NOT NULL,
  starting_index INTEGER NOT NULL,
  page_count INTEGER NOT NULL,
  monochrome INTEGER NOT NULL,
  cutting_guides INTEGER NOT NULL,
  offset_x_mm REAL NOT NULL,
  offset_y_mm REAL NOT NULL,
  output_bytes INTEGER NOT NULL,
  output_sha256 TEXT NOT NULL,
  physical_print_confirmed_at TEXT,
  physical_print_confirmed_by TEXT,
  CONSTRAINT ck_inventory_label_generation_actor CHECK (length(trim(actor_id)) BETWEEN 1 AND 255),
  CONSTRAINT ck_inventory_label_generation_role CHECK (length(trim(actor_role)) BETWEEN 1 AND 64),
  CONSTRAINT ck_inventory_label_generation_template CHECK (length(trim(template_id)) BETWEEN 1 AND 64),
  CONSTRAINT ck_inventory_label_generation_layout CHECK (length(trim(layout_version)) BETWEEN 1 AND 64),
  CONSTRAINT ck_inventory_label_generation_kind CHECK (generation_kind IN ('ORIGINAL', 'REPLACEMENT')),
  CONSTRAINT ck_inventory_label_generation_replacement CHECK (
    (generation_kind = 'ORIGINAL' AND replacement_of_id IS NULL AND replacement_reason IS NULL) OR
    (generation_kind = 'REPLACEMENT' AND replacement_of_id IS NOT NULL AND length(trim(replacement_of_id)) BETWEEN 1 AND 64 AND replacement_reason IS NOT NULL AND length(trim(replacement_reason)) BETWEEN 1 AND 240)
  ),
  CONSTRAINT ck_inventory_label_generation_manifest CHECK (
    json_valid(asset_manifest_json) AND json_type(asset_manifest_json) = 'array' AND
    json_array_length(asset_manifest_json) BETWEEN 1 AND 300 AND length(asset_manifest_json) <= 32768
  ),
  CONSTRAINT ck_inventory_label_generation_start CHECK (typeof(starting_index) = 'integer' AND starting_index BETWEEN 0 AND 38),
  CONSTRAINT ck_inventory_label_generation_pages CHECK (typeof(page_count) = 'integer' AND page_count BETWEEN 1 AND 300),
  CONSTRAINT ck_inventory_label_generation_flags CHECK (monochrome IN (0, 1) AND cutting_guides IN (0, 1)),
  CONSTRAINT ck_inventory_label_generation_offsets CHECK (offset_x_mm BETWEEN -25 AND 25 AND offset_y_mm BETWEEN -25 AND 25),
  CONSTRAINT ck_inventory_label_generation_output CHECK (typeof(output_bytes) = 'integer' AND output_bytes BETWEEN 1 AND 10485760),
  CONSTRAINT ck_inventory_label_generation_sha CHECK (length(output_sha256) = 64 AND output_sha256 NOT GLOB '*[^0-9a-f]*'),
  CONSTRAINT ck_inventory_label_generation_print_confirmation CHECK (
    (physical_print_confirmed_at IS NULL AND physical_print_confirmed_by IS NULL) OR
    (physical_print_confirmed_at IS NOT NULL AND physical_print_confirmed_by IS NOT NULL AND length(trim(physical_print_confirmed_by)) > 0)
  )
);

CREATE INDEX idx_inventory_label_generations_actor ON inventory_label_generations(actor_id, generated_at);
