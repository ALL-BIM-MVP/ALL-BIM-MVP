BEGIN;

CREATE TABLE IF NOT EXISTS costs_metrado_rules (
    rule_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    partida VARCHAR(120) NOT NULL CHECK (BTRIM(partida) <> ''),
    property_set VARCHAR(255) NOT NULL CHECK (BTRIM(property_set) <> ''),
    property_name VARCHAR(255) NOT NULL CHECK (BTRIM(property_name) <> ''),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_by INT NOT NULL REFERENCES users(user_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, partida)
);
CREATE INDEX IF NOT EXISTS idx_costs_metrado_rules_project
    ON costs_metrado_rules (project_id, partida);

COMMIT;
