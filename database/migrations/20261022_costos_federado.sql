-- Especialidad Federado disponible para los modelos IFC usados por Costos BIM.
INSERT INTO ifc_specialties (code, name, is_active)
VALUES ('federado', 'Federado', TRUE)
ON CONFLICT (code) DO UPDATE
SET name = EXCLUDED.name,
    is_active = TRUE;
