UPDATE modules SET is_active = TRUE WHERE code = 'planos';

CREATE TABLE planos_documents (
    file_id BIGINT PRIMARY KEY REFERENCES files(file_id) ON DELETE CASCADE,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    folder VARCHAR(20) NOT NULL CHECK (folder IN ('fabricacion','construccion','valorizacion')),
    zone VARCHAR(8),
    level VARCHAR(8),
    drawing_number VARCHAR(20),
    highlight JSONB CHECK (
        highlight IS NULL OR (
            jsonb_typeof(highlight) = 'object'
            AND jsonb_typeof(highlight->'x') = 'number'
            AND jsonb_typeof(highlight->'y') = 'number'
            AND jsonb_typeof(highlight->'width') = 'number'
            AND jsonb_typeof(highlight->'height') = 'number'
            AND (highlight->>'x')::NUMERIC >= 0
            AND (highlight->>'y')::NUMERIC >= 0
            AND (highlight->>'width')::NUMERIC > 0
            AND (highlight->>'height')::NUMERIC > 0
            AND (highlight->>'x')::NUMERIC + (highlight->>'width')::NUMERIC <= 1
            AND (highlight->>'y')::NUMERIC + (highlight->>'height')::NUMERIC <= 1
        )
    )
);
CREATE INDEX idx_planos_documents_project_filter
    ON planos_documents(project_id, zone, level, folder);

DO $$
DECLARE
    v_module_id INT;
    v_role_admin INT;
    v_role_editor INT;
    v_role_viewer INT;
BEGIN
    SELECT module_id INTO v_module_id FROM modules WHERE code = 'planos';

    INSERT INTO module_roles (module_id, name, description) VALUES
        (v_module_id, 'Administrador', 'Acceso completo a la biblioteca y a la ubicación de los planos.')
        RETURNING module_role_id INTO v_role_admin;
    INSERT INTO module_roles (module_id, name, description) VALUES
        (v_module_id, 'Editor', 'Puede consultar, importar y marcar planos.')
        RETURNING module_role_id INTO v_role_editor;
    INSERT INTO module_roles (module_id, name, description) VALUES
        (v_module_id, 'Visualizador', 'Solo puede consultar los planos.')
        RETURNING module_role_id INTO v_role_viewer;

    INSERT INTO module_role_permissions (module_role_id, module_permission_id)
    SELECT v_role_admin, module_permission_id FROM module_permissions;

    INSERT INTO module_role_permissions (module_role_id, module_permission_id)
    SELECT v_role_editor, module_permission_id FROM module_permissions
        WHERE code IN ('view', 'upload', 'process');

    INSERT INTO module_role_permissions (module_role_id, module_permission_id)
    SELECT v_role_viewer, module_permission_id FROM module_permissions
        WHERE code = 'view';
END $$;
