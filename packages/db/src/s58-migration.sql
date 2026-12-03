CREATE TABLE inventory_prefix_sequences (
  prefix TEXT NOT NULL,
  category TEXT NOT NULL REFERENCES inventory_asset_categories(code) ON DELETE RESTRICT,
  last_sequence INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (prefix, category),
  CHECK (length(trim(prefix)) BETWEEN 1 AND 8 AND prefix NOT GLOB '*[^A-Z0-9]*'),
  CHECK (typeof(last_sequence) = 'integer' AND last_sequence >= 0)
);

CREATE TRIGGER trg_inventory_prefix_sequences_no_delete
BEFORE DELETE ON inventory_prefix_sequences
BEGIN
  SELECT RAISE(ABORT, 'Inventory asset sequences cannot be deleted');
END;

INSERT INTO inventory_prefix_sequences (prefix, category, last_sequence)
SELECT
  substr(a.asset_code, 1, instr(a.asset_code, '-' || a.category || '-') - 1) AS prefix,
  a.category,
  MAX(CAST(substr(a.asset_code, instr(a.asset_code, '-' || a.category || '-') + length(a.category) + 2) AS INTEGER)) AS last_sequence
FROM inventory_assets a
WHERE instr(a.asset_code, '-' || a.category || '-') > 1
  AND length(substr(a.asset_code, 1, instr(a.asset_code, '-' || a.category || '-') - 1)) BETWEEN 1 AND 8
  AND substr(a.asset_code, 1, instr(a.asset_code, '-' || a.category || '-') - 1) NOT GLOB '*[^A-Z0-9]*'
  AND length(substr(a.asset_code, instr(a.asset_code, '-' || a.category || '-') + length(a.category) + 2)) > 0
  AND substr(a.asset_code, instr(a.asset_code, '-' || a.category || '-') + length(a.category) + 2) NOT GLOB '*[^0-9]*'
GROUP BY prefix, a.category
ON CONFLICT(prefix, category) DO UPDATE SET
  last_sequence = MAX(inventory_prefix_sequences.last_sequence, excluded.last_sequence);

INSERT INTO inventory_prefix_sequences (prefix, category, last_sequence)
SELECT
  CASE
    WHEN upper(trim(u.name)) LIKE '%SD%' THEN 'SD'
    WHEN upper(trim(u.name)) LIKE '%SMP%' THEN 'SMP'
    WHEN upper(trim(u.name)) LIKE '%SMA%' THEN 'SMA'
    WHEN upper(trim(u.name)) LIKE '%SMK%' THEN 'SMK'
    WHEN upper(trim(u.name)) LIKE '%TK%' THEN 'TK'
    ELSE 'ASET'
  END AS prefix,
  s.category,
  MAX(s.last_sequence) AS last_sequence
FROM inventory_asset_sequences s
JOIN school_units u ON u.id = s.school_unit_id
GROUP BY prefix, s.category
ON CONFLICT(prefix, category) DO UPDATE SET
  last_sequence = MAX(inventory_prefix_sequences.last_sequence, excluded.last_sequence);

CREATE TABLE inventory_idempotency_keys (
  actor_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (actor_id, operation, idempotency_key),
  CHECK (length(trim(actor_id)) > 0),
  CHECK (length(trim(operation)) > 0),
  CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  CHECK (length(payload_sha256) = 64 AND payload_sha256 NOT GLOB '*[^0-9a-f]*'),
  CHECK (response_status BETWEEN 200 AND 299),
  CHECK (json_valid(response_json))
);
