BEGIN;

UPDATE modules
SET is_active = TRUE, name = 'COSTOS BIM'
WHERE code = 'costos';

DO $$
DECLARE
    v_module_id INT;
    v_role_admin INT;
    v_role_editor INT;
    v_role_viewer INT;
BEGIN
    SELECT module_id INTO v_module_id FROM modules WHERE code = 'costos';

    INSERT INTO module_roles (module_id, name, description)
    VALUES (v_module_id, 'Administrador', 'Acceso completo, incluida la reapertura de cierres.')
    ON CONFLICT (module_id, name) DO UPDATE
        SET description = EXCLUDED.description
    RETURNING module_role_id INTO v_role_admin;

    INSERT INTO module_roles (module_id, name, description)
    VALUES (v_module_id, 'Editor', 'Puede crear presupuestos y consolidaciones, y cerrar periodos.')
    ON CONFLICT (module_id, name) DO UPDATE
        SET description = EXCLUDED.description
    RETURNING module_role_id INTO v_role_editor;

    INSERT INTO module_roles (module_id, name, description)
    VALUES (v_module_id, 'Visualizador', 'Solo puede consultar presupuestos y consolidaciones.')
    ON CONFLICT (module_id, name) DO UPDATE
        SET description = EXCLUDED.description
    RETURNING module_role_id INTO v_role_viewer;

    INSERT INTO module_role_permissions (module_role_id, module_permission_id)
    SELECT v_role_admin, module_permission_id FROM module_permissions
    ON CONFLICT DO NOTHING;

    INSERT INTO module_role_permissions (module_role_id, module_permission_id)
    SELECT v_role_editor, module_permission_id FROM module_permissions
    WHERE code IN ('view', 'process', 'export')
    ON CONFLICT DO NOTHING;

    INSERT INTO module_role_permissions (module_role_id, module_permission_id)
    SELECT v_role_viewer, module_permission_id FROM module_permissions
    WHERE code = 'view'
    ON CONFLICT DO NOTHING;
END $$;

CREATE TABLE costs_contract_budgets (
    budget_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    contract_code VARCHAR(120) NOT NULL CHECK (BTRIM(contract_code) <> ''),
    version_number INT NOT NULL CHECK (version_number > 0),
    rows JSONB NOT NULL CHECK (jsonb_typeof(rows) = 'array'),
    created_by INT NOT NULL REFERENCES users(user_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, contract_code, version_number)
);
CREATE INDEX idx_costs_contract_budgets_project
    ON costs_contract_budgets (project_id, contract_code, version_number DESC);

CREATE TABLE costs_consolidations (
    consolidation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    contract_code VARCHAR(120) NOT NULL CHECK (BTRIM(contract_code) <> ''),
    cutoff_date DATE NOT NULL,
    budget_id BIGINT NOT NULL REFERENCES costs_contract_budgets(budget_id) ON DELETE RESTRICT,
    status VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_by INT NOT NULL REFERENCES users(user_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_by INT REFERENCES users(user_id),
    closed_at TIMESTAMPTZ,
    UNIQUE (project_id, contract_code, cutoff_date),
    CHECK ((status = 'closed') = (closed_at IS NOT NULL AND closed_by IS NOT NULL))
);
CREATE INDEX idx_costs_consolidations_project_period
    ON costs_consolidations (project_id, contract_code, cutoff_date DESC);

CREATE TABLE costs_consolidation_events (
    event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    consolidation_id BIGINT NOT NULL REFERENCES costs_consolidations(consolidation_id) ON DELETE CASCADE,
    action VARCHAR(12) NOT NULL CHECK (action IN ('created', 'updated', 'closed', 'reopened')),
    reason TEXT,
    changed_by INT NOT NULL REFERENCES users(user_id),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_costs_consolidation_events_history
    ON costs_consolidation_events (consolidation_id, changed_at DESC);

COMMIT;
