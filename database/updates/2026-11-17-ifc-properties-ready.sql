-- Habilita el estado intermedio de extracción de propiedades en bases ya creadas.
BEGIN;

ALTER TABLE ifc_files
    DROP CONSTRAINT IF EXISTS ifc_files_status_check;

ALTER TABLE ifc_files
    ADD CONSTRAINT ifc_files_status_check
    CHECK (status IN ('processing', 'properties_ready', 'done', 'error'));

COMMIT;
