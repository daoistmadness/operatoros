INSERT INTO inventory_funding_sources (code, display_name, normalized_name, sort_order)
SELECT
  'BOSP_REGULER',
  'BOSP REGULER',
  'bosp reguler',
  COALESCE((SELECT MAX(sort_order) + 1 FROM inventory_funding_sources), 0)
WHERE NOT EXISTS (
  SELECT 1 FROM inventory_funding_sources
  WHERE code = 'BOSP_REGULER'
)
AND NOT EXISTS (
  SELECT 1 FROM inventory_funding_sources
  WHERE normalized_name = 'bosp reguler'
);

INSERT INTO inventory_funding_sources (code, display_name, normalized_name, sort_order)
SELECT
  'BOSP_KINERJA',
  'BOSP KINERJA',
  'bosp kinerja',
  COALESCE((SELECT MAX(sort_order) + 1 FROM inventory_funding_sources), 0)
WHERE NOT EXISTS (
  SELECT 1 FROM inventory_funding_sources
  WHERE code = 'BOSP_KINERJA'
)
AND NOT EXISTS (
  SELECT 1 FROM inventory_funding_sources
  WHERE normalized_name = 'bosp kinerja'
);
