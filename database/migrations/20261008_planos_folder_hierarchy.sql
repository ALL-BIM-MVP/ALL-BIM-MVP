-- Jerarquía y origen de carpetas del módulo PLANOS BIM.
ALTER TABLE planos_folders
    ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'all_bim',
    ADD COLUMN IF NOT EXISTS parent_slug VARCHAR(120);

ALTER TABLE planos_folders
    DROP CONSTRAINT IF EXISTS planos_folders_source_check,
    DROP CONSTRAINT IF EXISTS planos_folders_parent_not_self;

ALTER TABLE planos_folders
    ADD CONSTRAINT planos_folders_source_check CHECK (source IN ('all_bim', 'acc_autodesk')),
    ADD CONSTRAINT planos_folders_parent_not_self CHECK (parent_slug IS NULL OR parent_slug <> slug);

DROP INDEX IF EXISTS idx_planos_folders_project_name;
CREATE UNIQUE INDEX idx_planos_folders_project_name
    ON planos_folders(project_id, source, COALESCE(parent_slug, ''), lower(name));
