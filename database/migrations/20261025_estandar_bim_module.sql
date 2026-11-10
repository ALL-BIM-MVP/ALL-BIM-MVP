-- Registra el módulo base Estándar BIM.
-- Es idempotente para poder ejecutarse tanto en una instalación nueva como existente.
INSERT INTO modules (code, name, is_active)
VALUES ('estandar', 'ESTÁNDAR BIM', TRUE)
ON CONFLICT (code) DO UPDATE
SET name = EXCLUDED.name,
    is_active = TRUE;
