CREATE TABLE inventory_label_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  layout_version TEXT NOT NULL DEFAULT 'institutional-v1'
    CHECK (layout_version IN ('institutional-v1', 'institutional-v2')),
  header_mode TEXT NOT NULL DEFAULT 'LOGO_AND_NAME'
    CHECK (header_mode IN ('LOGO_ONLY', 'LOGO_AND_NAME', 'NAME_ONLY')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO inventory_label_settings (id, layout_version, header_mode, updated_at)
VALUES (1, 'institutional-v1', 'LOGO_AND_NAME', CURRENT_TIMESTAMP);
