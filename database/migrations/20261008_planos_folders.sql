-- Carpetas configurables de PLANOS BIM por proyecto.
-- Ejecutar después de 20261008_planos_bim.sql en bases existentes.

CREATE TABLE planos_folders (
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    slug VARCHAR(120) NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'all_bim' CHECK (source IN ('all_bim', 'acc_autodesk')),
    parent_slug VARCHAR(120),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 100,
    PRIMARY KEY (project_id, slug),
    CONSTRAINT planos_folders_name_not_blank CHECK (length(btrim(name)) > 0),
    CONSTRAINT planos_folders_slug_not_blank CHECK (length(btrim(slug)) > 0),
    CONSTRAINT planos_folders_parent_not_self CHECK (parent_slug IS NULL OR parent_slug <> slug)
);
CREATE UNIQUE INDEX idx_planos_folders_project_name
    ON planos_folders(project_id, source, COALESCE(parent_slug, ''), lower(name));

INSERT INTO planos_folders (project_id, name, slug, is_default, sort_order)
SELECT p.project_id, defaults.name, defaults.slug, TRUE, defaults.sort_order
FROM projects p
CROSS JOIN (VALUES
    ('Fabricación', 'fabricacion', 10),
    ('Construcción', 'construccion', 20),
    ('Valorización', 'valorizacion', 30)
) AS defaults(name, slug, sort_order)
ON CONFLICT (project_id, slug) DO NOTHING;

ALTER TABLE planos_documents DROP CONSTRAINT IF EXISTS planos_documents_folder_check;
ALTER TABLE planos_documents ALTER COLUMN folder TYPE VARCHAR(120);

DO $$
DECLARE
    v_role_editor INT;
    v_permission_delete INT;
BEGIN
    SELECT mr.module_role_id INTO v_role_editor
    FROM module_roles mr
    INNER JOIN modules m ON m.module_id = mr.module_id
    WHERE m.code = 'planos' AND mr.name = 'Editor';

    SELECT module_permission_id INTO v_permission_delete
    FROM module_permissions WHERE code = 'delete';

    IF v_role_editor IS NOT NULL AND v_permission_delete IS NOT NULL THEN
        INSERT INTO module_role_permissions (module_role_id, module_permission_id)
        VALUES (v_role_editor, v_permission_delete)
        ON CONFLICT DO NOTHING;
    END IF;
END $$;
