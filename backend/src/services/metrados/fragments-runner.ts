import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { IfcImporter } from "@thatopen/fragments";
import { IFCTYPEOBJECT, IFCTYPEPRODUCT } from "web-ifc";
import pool from "../../db/database.js";
import { UPLOADS_DIR } from "../../middlewares/upload.midleware.js";
import { computeChecksum } from "../files.service.js";
import { acquireSlot, releaseSlot } from "./ifc-processing-runner.js";
import { logger } from "../../utils/logger.js";
import { METRADOS_MODULE_CODE } from "../../constants/modules.js";

// ------------------------------------------------------------------
// Fase 2 de la migración del visor a ThatOpen (ver
// docs/roadmap/migracion-visor-thatopen-backend.md, B1) — genera un
// archivo .frag (formato Fragments) a partir de un IFC ya procesado,
// y lo guarda como una fila más de `files`, con
// `generated_from_ifc_file_id` apuntando al IFC de origen — MISMO
// patrón exacto que ya usa la exportación a Excel
// (ifc-excel-export.service.ts:413-417), no un mecanismo nuevo.
//
// Se llama fire-and-forget desde runIfcProcessing (B2), DESPUÉS de
// que insertarResultado ya dejó ifc_files.status='done' — si esto
// falla, el metrado/clasificación ya quedó bien guardado igual: esto
// es puramente una optimización del visor, nunca debe tumbar ni
// ensuciar el resultado del procesamiento real (por eso nunca lanza
// hacia arriba, solo loguea).
// ------------------------------------------------------------------

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// backend/dist/services/metrados -> backend/dist/services -> backend/dist -> backend -> node_modules/web-ifc
// (web-ifc ya está en backend/package.json, y trae los .wasm consigo —
// @thatopen/fragments lo usa como peer dependency por debajo,
// confirmado en el spike que resuelve limpio con esta misma forma de
// apuntar el path).
const WEB_IFC_WASM_DIR = path.resolve(__dirname, "..", "..", "..", "node_modules", "web-ifc") + "/";

interface FileOwnerRow {
    project_id: number;
    uploaded_by: number;
}

/**
 * Convierte el IFC ya procesado (ifcFilePath) a Fragments y lo
 * persiste como un `files` nuevo, encadenado al IFC de origen. No
 * lanza hacia arriba — cualquier error se loguea y la función vuelve
 * silenciosa (ver comentario de arriba).
 */
export const generateFragmentsForIfcFile = async (
    ifcFileId: number, ifcFilePath: string
): Promise<void> => {
    try {
        // El reproceso (force=true) reusa el MISMO ifc_file_id, mismos
        // bytes en disco — la conversión es una función determinística
        // del contenido del IFC, nunca de la clasificación, así que
        // regenerar en cada reproceso sería gastar CPU real sin ningún
        // cambio real de resultado. Si ya existe un .frag para este
        // ifc_file_id, no se toca — solo una versión NUEVA de verdad
        // (Fase 3, otro ifc_file_id) dispara una conversión nueva.
        const { rows: existingRows } = await pool.query<{ file_id: string; file_path: string }>(
            `SELECT file_id, file_path
             FROM files
             WHERE generated_from_ifc_file_id = $1 AND file_type = 'fragments'
             ORDER BY file_id DESC
             LIMIT 1`,
            [ifcFileId]
        );
        const existingFragment = existingRows[0];

        const { rows } = await pool.query<FileOwnerRow>(
            `SELECT project_id, uploaded_by FROM files WHERE file_id = $1`,
            [ifcFileId]
        );
        const owner = rows[0];
        if (!owner) {
            logger.error({ ifcFileId }, "no se encontró la fila de files, se omite la generación de Fragments");
            return;
        }

        // Reusa el mismo semáforo que ya limita cuántos subprocesos de
        // Python corren a la vez — esta conversión también usa CPU real
        // (15-25s medidos), no debería sumarse sin límite aparte.
        await acquireSlot();
        try {
            const bytes = await fs.readFile(ifcFilePath);

            const importer = new IfcImporter();
            importer.wasm = { path: WEB_IFC_WASM_DIR, absolute: true };
            // En IFC2X3 las armaduras exportadas por Revit suelen usar la
            // entidad genérica IfcTypeProduct (no IfcReinforcingBarType).
            // Fragments no la incluye en su catálogo de tipos por defecto,
            // por lo que sin esto se conserva la relación pero se pierde el
            // objeto y todos sus PropertySets de tipo.
            importer.classes.abstract.add(IFCTYPEPRODUCT);
            importer.classes.abstract.add(IFCTYPEOBJECT);
            // Conserva relaciones menos comunes, incluida la cadena
            // IfcRelDefinesByType -> IfcReinforcingBarType -> HasPropertySets.
            importer.addAllRelations();

            const fragBytes = await importer.process({ bytes: new Uint8Array(bytes), raw: false });

            const dir = path.join(UPLOADS_DIR, String(owner.project_id));
            fsSync.mkdirSync(dir, { recursive: true });
            const fileName = existingFragment
                ? path.basename(existingFragment.file_path)
                : `${randomUUID()}-fragments.frag`;
            const filePath = existingFragment?.file_path ?? path.join(dir, fileName);
            await fs.writeFile(filePath, fragBytes);

            const checksum = await computeChecksum(filePath);
            const stat = await fs.stat(filePath);

            if (existingFragment) {
                await pool.query(
                    `UPDATE files
                     SET name = $1, file_path = $2, file_size = $3, checksum = $4,
                         mime_type = $5
                     WHERE file_id = $6`,
                    [fileName, filePath, stat.size, checksum, "application/octet-stream", existingFragment.file_id]
                );
            } else {
                await pool.query(
                    `INSERT INTO
                        files(project_id, file_type, name, file_path, file_size, checksum, mime_type, uploaded_by, generated_from_ifc_file_id, module_id)
                    VALUES
                        ($1, 'fragments', $2, $3, $4, $5, $6, $7, $8, (SELECT module_id FROM modules WHERE code = $9))`,
                    [
                        owner.project_id, fileName, filePath, stat.size, checksum,
                        "application/octet-stream",
                        owner.uploaded_by, ifcFileId, METRADOS_MODULE_CODE,
                    ]
                );
            }
        } finally {
            releaseSlot();
        }
    } catch (error) {
        logger.error({ ifcFileId, err: error }, "fallo generando Fragments");
    }
};
