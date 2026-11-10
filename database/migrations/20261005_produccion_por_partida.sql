BEGIN;

ALTER TABLE production_element_executions
    RENAME TO production_element_executions_legacy;

CREATE TABLE production_element_executions (
    ifc_document_id BIGINT NOT NULL REFERENCES ifc_documents(ifc_document_id) ON DELETE CASCADE,
    source_ifc_file_id BIGINT REFERENCES ifc_files(ifc_file_id) ON DELETE SET NULL,
    element_id BIGINT NOT NULL,
    global_id VARCHAR(64) NOT NULL,
    group_index SMALLINT NOT NULL CHECK (group_index BETWEEN 1 AND 7),
    parameter_prefix VARCHAR(80) NOT NULL CHECK (BTRIM(parameter_prefix) <> ''),
    parametros JSONB NOT NULL,
    source VARCHAR(10) NOT NULL CHECK (source IN ('web', 'ifc')),
    updated_by INT REFERENCES users(user_id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (ifc_document_id, global_id, group_index),
    CHECK (jsonb_typeof(parametros) = 'object'),
    CHECK (
        parametros ? (parameter_prefix || '-FechaInicio' || group_index::TEXT)
        AND parametros ? (parameter_prefix || '-FechaFin' || group_index::TEXT)
    ),
    CHECK (
        jsonb_typeof(parametros->(parameter_prefix || '-FechaInicio' || group_index::TEXT)) = 'null'
        OR (
            jsonb_typeof(parametros->(parameter_prefix || '-FechaInicio' || group_index::TEXT)) = 'string'
            AND parametros->>(parameter_prefix || '-FechaInicio' || group_index::TEXT) ~ '^[0-9]{8}$'
        )
    ),
    CHECK (
        jsonb_typeof(parametros->(parameter_prefix || '-FechaFin' || group_index::TEXT)) = 'null'
        OR (
            jsonb_typeof(parametros->(parameter_prefix || '-FechaFin' || group_index::TEXT)) = 'string'
            AND parametros->>(parameter_prefix || '-FechaFin' || group_index::TEXT) ~ '^[0-9]{8}$'
        )
    ),
    CHECK (
        parametros->>(parameter_prefix || '-FechaInicio' || group_index::TEXT) IS NULL
        OR parametros->>(parameter_prefix || '-FechaFin' || group_index::TEXT) IS NULL
        OR parametros->>(parameter_prefix || '-FechaInicio' || group_index::TEXT)
            <= parametros->>(parameter_prefix || '-FechaFin' || group_index::TEXT)
    )
);

INSERT INTO production_element_executions (
    ifc_document_id,
    source_ifc_file_id,
    element_id,
    global_id,
    group_index,
    parameter_prefix,
    parametros,
    source,
    updated_by,
    updated_at
)
SELECT
    i.ifc_document_id,
    legacy.ifc_file_id,
    legacy.element_id,
    legacy.global_id,
    1,
    'ALB',
    jsonb_build_object(
        'ALB-FechaInicio1', legacy.parametros->'ALB-FechaInicio',
        'ALB-FechaFin1', legacy.parametros->'ALB-FechaFin'
    ),
    'web',
    legacy.updated_by,
    legacy.updated_at
FROM production_element_executions_legacy legacy
INNER JOIN ifc_files i ON i.ifc_file_id = legacy.ifc_file_id;

DROP TABLE production_element_executions_legacy;

CREATE INDEX idx_production_element_executions_element_id
    ON production_element_executions (ifc_document_id, element_id);

CREATE TABLE production_execution_history (
    history_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ifc_document_id BIGINT NOT NULL REFERENCES ifc_documents(ifc_document_id) ON DELETE CASCADE,
    source_ifc_file_id BIGINT REFERENCES ifc_files(ifc_file_id) ON DELETE SET NULL,
    element_id BIGINT NOT NULL,
    global_id VARCHAR(64) NOT NULL,
    group_index SMALLINT NOT NULL CHECK (group_index BETWEEN 1 AND 7),
    parameter_prefix VARCHAR(80) NOT NULL,
    old_parametros JSONB NOT NULL,
    new_parametros JSONB NOT NULL,
    source VARCHAR(10) NOT NULL CHECK (source IN ('web', 'ifc')),
    changed_by INT REFERENCES users(user_id) ON DELETE SET NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_production_execution_history_element
    ON production_execution_history (ifc_document_id, global_id, group_index, changed_at DESC);

COMMIT;
