import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import pool from "../../db/database.js";
import { UPLOADS_DIR } from "../../middlewares/upload.midleware.js";
import type { IfcClassificationSnapshot } from "../../models/metrados/ifc-classification.models.js";
import type { IfcProcessingMode } from "../../models/metrados/ifc-files.models.js";
import { generateFragmentsForIfcFile } from "./fragments-runner.js";
import { logger } from "../../utils/logger.js";

// ------------------------------------------------------------------
// El "worker" real: invoca el pipeline de Python como subprocess,
// lee el JSON normalizado que produce, y lo inserta en la BD dentro
// de una transacción. Nada de esto se espera desde el request HTTP —
// se llama fire-and-forget, el estado final queda escrito en
// ifc_files (status/error_message), que es lo único que el cliente
// puede consultar (GET /api/ifc-files/:id).
// ------------------------------------------------------------------

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// backend/dist/services/metrados -> backend/dist/services -> backend/dist -> backend -> raíz del repo.
// Exportadas junto con PYTHON_BIN/PROCESSING_TIMEOUT_MS/EXEC_MAX_BUFFER
// — el dry-run de clasificación (ifc-metrados.service.ts, consolidación
// punto 5) invoca el MISMO intérprete/CLI de Python, no tiene sentido
// que mantenga su propia copia de estas constantes.
export const REPO_ROOT = path.resolve(__dirname, "..", "..", "..", "..");

export const PYTHON_BIN = process.env.PROCESSING_PYTHON
    || path.join(REPO_ROOT, "processing", ".venv", "bin", "python");

// Vive en processing/ifc/data/ (dato de negocio real, SÍ trackeado en
// git — mismo criterio que database/system-data.sql: "parte del
// producto en sí", no un dato de prueba) — NO en proceso-metrados-base/
// (esa carpeta es scaffolding de desarrollo que en algún momento se
// borra por completo, ver .gitignore; un dato del que depende el
// modo 'norma' para funcionar no puede vivir ahí).
const NORMA_JSON_PATH = process.env.NORMA_JSON_PATH
    || path.join(REPO_ROOT, "processing", "ifc", "data", "norma_completa.json");

export const PROCESSING_TIMEOUT_MS = Number(process.env.PROCESSING_TIMEOUT_MS) || 10 * 60 * 1000; // 10 min
const MAX_CONCURRENT_IFC_JOBS = Number(process.env.MAX_CONCURRENT_IFC_JOBS) || 2;
const MAX_ERROR_MESSAGE_LENGTH = 500;
export const EXEC_MAX_BUFFER = 50 * 1024 * 1024; // stdout/stderr del subprocess, NO el JSON (ese va a --out)

// Guarda rápida en memoria — no reemplaza el lock de BD (ver
// ifc-metrados.service.ts), es defensa extra barata contra lanzar dos
// veces el mismo ifc_file_id desde este mismo proceso Node.
export const jobsInFlight = new Set<number>();

// Semáforo simple (contador + cola FIFO) para no lanzar más de
// MAX_CONCURRENT_IFC_JOBS subprocesses de Python a la vez — sin cola de
// mensajería, pero sin dejar que N requests saturen CPU/RAM tampoco.
let runningJobs = 0;
const pendingQueue: Array<() => void> = [];

// Exportadas: el dry-run de clasificación (ifc-metrados.service.ts,
// consolidación punto 5) también lanza un subprocess de Python — pesa
// menos (sin geometría) pero igual conviene que comparta el mismo
// límite de concurrencia, no uno aparte.
export const acquireSlot = (): Promise<void> => {
    if (runningJobs < MAX_CONCURRENT_IFC_JOBS) {
        runningJobs++;
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        pendingQueue.push(() => {
            runningJobs++;
            resolve();
        });
    });
};

export const releaseSlot = (): void => {
    runningJobs--;
    const next = pendingQueue.shift();
    if (next) next();
};

export const truncateError = (message: string): string => {
    const cleaned = message.trim() || "Error desconocido procesando el IFC.";
    return cleaned.length > MAX_ERROR_MESSAGE_LENGTH
        ? `${cleaned.slice(0, MAX_ERROR_MESSAGE_LENGTH)}…`
        : cleaned;
};

// Exportada: el dry-run de clasificación (ifc-metrados.service.ts,
// consolidación punto 5) también recibe un filePath que puede venir
// de files.file_path (relativo, ver comentario de UPLOADS_DIR) cuando
// prueba contra un archivo ya subido — necesita la MISMA resolución
// (y el mismo chequeo de seguridad) antes de pasarlo a execFile con un
// cwd distinto al de este proceso Node.
export const assertPathWithinUploads = (filePath: string): string => {
    const resolved = path.resolve(filePath);
    const uploadsResolved = path.resolve(UPLOADS_DIR);
    if (resolved !== uploadsResolved && !resolved.startsWith(uploadsResolved + path.sep)) {
        throw new Error("Ruta de archivo fuera del directorio de subidas — se rechaza por seguridad.");
    }
    return resolved;
};

const markError = async (ifcFileId: number, rawMessage: string): Promise<void> => {
    await pool.query(
        `UPDATE ifc_files SET status = 'error', error_message = $2 WHERE ifc_file_id = $1`,
        [ifcFileId, truncateError(rawMessage)]
    );
};

// ------------------------------------------------------------------
// Contrato del JSON que produce processing/ifc/cli.py — ver
// processing/ifc/normalize.py para la fuente de verdad.
// ------------------------------------------------------------------
interface PipelineElement {
    express_id: number;
    global_id: string | null;
    tag: string | null;
    ifc_type: string | null;
    name: string | null;
    level_name: string | null;
    space_name: string | null;
}

interface PipelinePropertyDefinition {
    property_set: string;
    property_name: string;
}

interface PipelinePropertyValue {
    property_set: string;
    property_name: string;
    value: string;
}

interface PipelinePropertyRelation {
    express_id: number;
    property_set: string;
    property_name: string;
    value: string;
}

interface PipelinePartida {
    code: string;
    parent_code: string | null;
    description: string;
    unit: string | null;
    sort_order: number;
}

interface PipelineMetradoElement {
    partida_code: string;
    express_id: number;
    // length/width/height = dimensiones brutas de la caja envolvente.
    // run_length = metrado "Longitud" (prioridad revit>geométrico) —
    // NO es lo mismo que length, ver comentario en database/schema.sql.
    length: number | null;
    run_length: number | null;
    width: number | null;
    height: number | null;
    // Solo para elementos de perfil circular (tubos) — null para todo
    // lo demás, ver comentario en database/schema.sql.
    diameter: number | null;
    quantity: number | null;
    area: number | null;
    volume: number | null;
    weight: number | null;
    // De cuál de los 5 valores de arriba salió el metrado real de esta
    // partida, según su unidad — ver docs/roadmap/consolidacion-y-hardening.md
    // punto 6 y classify.resolver_origen_metrado() (Python).
    origen_metrado: string | null;
}

interface PipelineResult {
    schema_version: string | null;
    elements: PipelineElement[];
    properties: {
        definitions: PipelinePropertyDefinition[];
        values: PipelinePropertyValue[];
        relations: PipelinePropertyRelation[];
    };
    partidas: PipelinePartida[];
    metrado_elements: PipelineMetradoElement[];
}

// "quantity" (campo builtin "Und." — ver builtin_field_catalog en
// database/system-data.sql) es EL metrado de una partida 'und', no una
// "cantidad de elementos" — eso es element_count (calculado más abajo,
// nada que ver con esta tabla). Se deja explícito en vez de confiar en
// el fallback ?? "quantity" de más abajo, justamente porque antes esa
// ambigüedad ("¿'quantity' es el metrado o el conteo?") ya causó que
// el catálogo etiquetara este campo como "Cant." por error.
const UNIT_TO_METRADO_KEY: Partial<Record<string, keyof PipelineMetradoElement>> = {
    m: "run_length", // el metrado de una partida 'm' es la Longitud, no la dimensión bruta "length"
    m2: "area",
    m3: "volume",
    kg: "weight",
    und: "quantity",
};

interface PartidaTotal {
    elementCount: number;
    total: number;
}

// Solo para partidas HOJA (unit != null) — las carpetas/categorías no
// llevan fila en metrado_partida_totals, no hay rollup hacia arriba acá
// (ver comentario en database/schema.sql). total = suma directa de los
// metrado_elements de esa partida, según la columna que corresponde a
// su unidad (m->run_length, m2->area, m3->volume, kg->weight,
// und->quantity). Nada de "sub_total": ese concepto es de agrupar
// elementos por tag en la vista de detalle, no de esta tabla.
const calcularTotalesPorPartida = (
    partidas: PipelinePartida[],
    metradoElements: PipelineMetradoElement[],
    codeToPartidaId: Map<string, number>
): Map<number, PartidaTotal> => {
    const porCode = new Map(partidas.map((p) => [p.code, p]));

    const acumulado = new Map<string, PartidaTotal>();
    for (const p of partidas) {
        if (p.unit) acumulado.set(p.code, { elementCount: 0, total: 0 });
    }
    for (const me of metradoElements) {
        const partida = porCode.get(me.partida_code);
        const acc = acumulado.get(me.partida_code);
        if (!partida || !acc) continue; // partida sin unit (carpeta) -> no se acumula
        const key = partida.unit ? UNIT_TO_METRADO_KEY[partida.unit] ?? "quantity" : "quantity";
        const valor = me[key];
        if (typeof valor === "number") {
            // En 'und', quantity ya es el metrado unitario. En las demás
            // unidades es la cantidad IFC que debe aplicarse al metrado.
            const factorCantidad = partida.unit === "und" ? 1 : (me.quantity ?? 1);
            acc.total += valor * factorCantidad;
        }
        acc.elementCount += 1;
    }

    const resultado = new Map<number, PartidaTotal>();
    for (const [code, acc] of acumulado) {
        const partidaId = codeToPartidaId.get(code);
        if (partidaId === undefined) continue;
        resultado.set(partidaId, acc);
    }
    return resultado;
};

// ------------------------------------------------------------------
// Inserción transaccional del resultado — borra lo derivado de un
// procesamiento anterior (si lo había, ej. force=true o reintento) e
// inserta lo nuevo dentro de la MISMA transacción: si algo falla, el
// ROLLBACK deja los datos viejos intactos, nunca queda "ni lo viejo ni
// lo nuevo".
// ------------------------------------------------------------------
// INSERT en lote vía UNNEST — reemplaza el patrón "un INSERT por fila"
// para las 3 tablas donde el volumen real importa (confirmado con
// datos reales del cliente: ifc_element_property_values sola era
// 385,728 INSERTs individuales, ~96.5s de los ~110s totales de esta
// función — ver punto 2 del roadmap). Se batchea en CHUNK_SIZE en vez
// de un solo UNNEST gigante para acotar memoria/tamaño de query, no
// por ningún límite real de Postgres (los arrays de un solo UNNEST no
// tienen el límite de 65535 placeholders que sí tendría un VALUES
// multi-fila armado a mano). ifc_properties/ifc_property_values/
// metrado_partidas/metrado_partida_totals NO se tocan a propósito acá
// — ya son rápidas (<1s combinadas, medido) y metrado_partidas encima
// tiene dependencia jerárquica (parent_id) que complicaría el batching
// sin necesidad real.
const CHUNK_SIZE = 5000;

const chunk = <T>(arr: readonly T[], size: number): T[][] => {
    const chunks: T[][] = [];
    for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
    return chunks;
};

const promoverVersionVigente = async (client: import("pg").PoolClient, ifcFileId: number): Promise<void> => {
    const { rows: selfRows } = await client.query<{ ifc_document_id: string }>(
        `SELECT ifc_document_id FROM ifc_files WHERE ifc_file_id = $1 FOR UPDATE`,
        [ifcFileId]
    );
    const ifcDocumentId = selfRows[0]!.ifc_document_id;
    const { rows: currentRows } = await client.query<{ ifc_file_id: string }>(
        `SELECT ifc_file_id FROM ifc_files WHERE ifc_document_id = $1 AND is_current = true FOR UPDATE`,
        [ifcDocumentId]
    );
    const oldCurrentId = currentRows[0] ? Number(currentRows[0].ifc_file_id) : null;

    if (oldCurrentId !== null && oldCurrentId !== ifcFileId) {
        await client.query(`DELETE FROM ifc_elements WHERE ifc_file_id = $1`, [oldCurrentId]);
        await client.query(`DELETE FROM ifc_properties WHERE ifc_file_id = $1`, [oldCurrentId]);
        await client.query(`DELETE FROM metrado_partidas WHERE ifc_file_id = $1`, [oldCurrentId]);
        await client.query(`UPDATE ifc_files SET is_current = false WHERE ifc_file_id = $1`, [oldCurrentId]);
    }
};

const insertarElementos = async (
    client: import("pg").PoolClient,
    ifcFileId: number,
    elements: PipelineElement[],
    actualizarExistentes = false
): Promise<Map<number, number>> => {
    const expressIdToElementId = new Map<number, number>();
    for (const batch of chunk(elements, CHUNK_SIZE)) {
        const sql = actualizarExistentes
            ? `INSERT INTO ifc_elements (ifc_file_id, express_id, global_id, tag, ifc_type, name, level_name, space_name)
                SELECT $1, u.express_id, u.global_id, u.tag, u.ifc_type, u.name, u.level_name, u.space_name
                FROM UNNEST($2::bigint[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])
                    AS u(express_id, global_id, tag, ifc_type, name, level_name, space_name)
                ON CONFLICT (ifc_file_id, express_id) DO UPDATE SET
                    global_id = EXCLUDED.global_id, tag = EXCLUDED.tag, ifc_type = EXCLUDED.ifc_type,
                    name = EXCLUDED.name, level_name = EXCLUDED.level_name, space_name = EXCLUDED.space_name
                RETURNING express_id, element_id`
            : `INSERT INTO ifc_elements (ifc_file_id, express_id, global_id, tag, ifc_type, name, level_name, space_name)
                SELECT $1, u.express_id, u.global_id, u.tag, u.ifc_type, u.name, u.level_name, u.space_name
                FROM UNNEST($2::bigint[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])
                    AS u(express_id, global_id, tag, ifc_type, name, level_name, space_name)
                RETURNING express_id, element_id`;
        const { rows } = await client.query<{ express_id: string; element_id: string }>(
            sql,
            [
                ifcFileId,
                batch.map((el) => el.express_id),
                batch.map((el) => el.global_id),
                batch.map((el) => el.tag),
                batch.map((el) => el.ifc_type),
                batch.map((el) => el.name),
                batch.map((el) => el.level_name),
                batch.map((el) => el.space_name),
            ]
        );
        for (const row of rows) expressIdToElementId.set(Number(row.express_id), Number(row.element_id));
    }
    return expressIdToElementId;
};

const insertarPropiedades = async (
    client: import("pg").PoolClient,
    ifcFileId: number,
    properties: PipelineResult["properties"],
    expressIdToElementId: Map<number, number>
): Promise<void> => {
    const propKeyToId = new Map<string, number>();
    for (const def of properties.definitions) {
        const { rows } = await client.query<{ property_id: string }>(
            `INSERT INTO ifc_properties (ifc_file_id, property_set, property_name)
            VALUES ($1,$2,$3)
            RETURNING property_id`,
            [ifcFileId, def.property_set, def.property_name]
        );
        propKeyToId.set(`${def.property_set} ${def.property_name}`, Number(rows[0]!.property_id));
    }

    const valueKeyToId = new Map<string, number>();
    for (const val of properties.values) {
        const propertyId = propKeyToId.get(`${val.property_set} ${val.property_name}`);
        if (propertyId === undefined) continue;
        const { rows } = await client.query<{ value_id: string }>(
            `INSERT INTO ifc_property_values (property_id, value)
            VALUES ($1,$2)
            RETURNING value_id`,
            [propertyId, val.value]
        );
        valueKeyToId.set(`${propertyId} ${val.value}`, Number(rows[0]!.value_id));
    }

    const relations: { elementId: number; propertyId: number; valueId: number }[] = [];
    for (const rel of properties.relations) {
        const elementId = expressIdToElementId.get(rel.express_id);
        const propertyId = propKeyToId.get(`${rel.property_set} ${rel.property_name}`);
        if (elementId === undefined || propertyId === undefined) continue;
        const valueId = valueKeyToId.get(`${propertyId} ${rel.value}`);
        if (valueId !== undefined) relations.push({ elementId, propertyId, valueId });
    }
    for (const batch of chunk(relations, CHUNK_SIZE)) {
        await client.query(
            `INSERT INTO ifc_element_property_values (element_id, property_id, value_id)
            SELECT * FROM UNNEST($1::bigint[], $2::bigint[], $3::bigint[])
            ON CONFLICT DO NOTHING`,
            [
                batch.map((rel) => rel.elementId),
                batch.map((rel) => rel.propertyId),
                batch.map((rel) => rel.valueId),
            ]
        );
    }
};

const insertarPartidasYMetrados = async (
    client: import("pg").PoolClient,
    ifcFileId: number,
    resultado: PipelineResult,
    expressIdToElementId: Map<number, number>
): Promise<void> => {
    const codeToPartidaId = new Map<string, number>();
    const partidasPorProfundidad = [...resultado.partidas].sort(
        (a, b) => a.code.split(".").length - b.code.split(".").length
    );
    for (const partida of partidasPorProfundidad) {
        const parentId = partida.parent_code ? codeToPartidaId.get(partida.parent_code) ?? null : null;
        const { rows } = await client.query<{ partida_id: string }>(
            `INSERT INTO metrado_partidas (ifc_file_id, parent_id, code, description, unit, sort_order)
            VALUES ($1,$2,$3,$4,$5,$6)
            RETURNING partida_id`,
            [ifcFileId, parentId, partida.code, partida.description, partida.unit, partida.sort_order]
        );
        codeToPartidaId.set(partida.code, Number(rows[0]!.partida_id));
    }

    const metradoElements = resultado.metrado_elements.flatMap((element) => {
        const partidaId = codeToPartidaId.get(element.partida_code);
        const elementId = expressIdToElementId.get(element.express_id);
        return partidaId === undefined || elementId === undefined
            ? []
            : [{ partidaId, elementId, metrado: element }];
    });
    for (const batch of chunk(metradoElements, CHUNK_SIZE)) {
        await client.query(
            `INSERT INTO metrado_elements
                (partida_id, element_id, length, run_length, width, height, diameter, quantity, area, volume, weight, origen_metrado)
            SELECT * FROM UNNEST(
                $1::bigint[], $2::bigint[], $3::numeric[], $4::numeric[], $5::numeric[], $6::numeric[],
                $7::numeric[], $8::numeric[], $9::numeric[], $10::numeric[], $11::numeric[], $12::varchar[]
            )`,
            [
                batch.map((row) => row.partidaId),
                batch.map((row) => row.elementId),
                batch.map((row) => row.metrado.length),
                batch.map((row) => row.metrado.run_length),
                batch.map((row) => row.metrado.width),
                batch.map((row) => row.metrado.height),
                batch.map((row) => row.metrado.diameter),
                batch.map((row) => row.metrado.quantity),
                batch.map((row) => row.metrado.area),
                batch.map((row) => row.metrado.volume),
                batch.map((row) => row.metrado.weight),
                batch.map((row) => row.metrado.origen_metrado),
            ]
        );
    }

    const totals = calcularTotalesPorPartida(resultado.partidas, resultado.metrado_elements, codeToPartidaId);
    for (const [partidaId, total] of totals) {
        await client.query(
            `INSERT INTO metrado_partida_totals (partida_id, element_count, total)
            VALUES ($1,$2,$3)`,
            [partidaId, total.elementCount, total.total]
        );
    }
};

const insertarResultado = async (
    ifcFileId: number, resultado: PipelineResult, classificationSnapshot: IfcClassificationSnapshot
): Promise<void> => {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await promoverVersionVigente(client, ifcFileId);
        await client.query(`DELETE FROM ifc_elements WHERE ifc_file_id = $1`, [ifcFileId]);
        await client.query(`DELETE FROM ifc_properties WHERE ifc_file_id = $1`, [ifcFileId]);
        await client.query(`DELETE FROM metrado_partidas WHERE ifc_file_id = $1`, [ifcFileId]);

        const elementMap = await insertarElementos(client, ifcFileId, resultado.elements);
        await insertarPropiedades(client, ifcFileId, resultado.properties, elementMap);
        await insertarPartidasYMetrados(client, ifcFileId, resultado, elementMap);

        await client.query(
            `UPDATE ifc_files
                SET status = 'done', schema_version = $2, processed_at = NOW(), error_message = NULL, is_current = true,
                    classification_config_used = $3
            WHERE ifc_file_id = $1`,
            [ifcFileId, resultado.schema_version, JSON.stringify(classificationSnapshot)]
        );

        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

const insertarSoloPropiedades = async (
    ifcFileId: number, resultado: PipelineResult, classificationSnapshot: IfcClassificationSnapshot
): Promise<void> => {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await promoverVersionVigente(client, ifcFileId);
        await client.query(`DELETE FROM ifc_elements WHERE ifc_file_id = $1`, [ifcFileId]);
        await client.query(`DELETE FROM ifc_properties WHERE ifc_file_id = $1`, [ifcFileId]);
        await client.query(`DELETE FROM metrado_partidas WHERE ifc_file_id = $1`, [ifcFileId]);

        const elementMap = await insertarElementos(client, ifcFileId, resultado.elements);
        await insertarPropiedades(client, ifcFileId, resultado.properties, elementMap);
        await client.query(
            `UPDATE ifc_files
                SET status = 'properties_ready', schema_version = $2, processed_at = NOW(), error_message = NULL,
                    is_current = true, classification_config_used = $3
            WHERE ifc_file_id = $1`,
            [ifcFileId, resultado.schema_version, JSON.stringify(classificationSnapshot)]
        );
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

const insertarSoloMetrados = async (
    ifcFileId: number, resultado: PipelineResult, classificationSnapshot: IfcClassificationSnapshot
): Promise<void> => {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await promoverVersionVigente(client, ifcFileId);
        await client.query(`DELETE FROM metrado_partidas WHERE ifc_file_id = $1`, [ifcFileId]);

        const elementMap = await insertarElementos(client, ifcFileId, resultado.elements, true);
        await insertarPartidasYMetrados(client, ifcFileId, resultado, elementMap);
        await client.query(
            `UPDATE ifc_files
                SET status = 'done', schema_version = $2, processed_at = NOW(), error_message = NULL,
                    is_current = true, classification_config_used = $3
            WHERE ifc_file_id = $1`,
            [ifcFileId, resultado.schema_version, JSON.stringify(classificationSnapshot)]
        );
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

/**
 * Dispara el procesamiento de un IFC ya guardado. Se llama
 * fire-and-forget desde ifc-metrados.service.ts — nunca se espera
 * desde el request HTTP. Todo error se resuelve escribiendo
 * status='error' en ifc_files, no hay a quién devolvérselo por HTTP.
 */
export const runIfcProcessing = async (
    ifcFileId: number,
    filePath: string,
    classificationSnapshot: IfcClassificationSnapshot,
    processingMode: IfcProcessingMode = "all"
): Promise<void> => {
    if (jobsInFlight.has(ifcFileId)) return; // ya está corriendo — no duplicar
    jobsInFlight.add(ifcFileId);

    let resolvedPath: string;
    try {
        resolvedPath = assertPathWithinUploads(filePath);
    } catch (error) {
        jobsInFlight.delete(ifcFileId);
        await markError(ifcFileId, (error as Error).message);
        return;
    }

    await acquireSlot();
    try {
        const tmpOutPath = path.join(os.tmpdir(), `ifc-metrados-${ifcFileId}-${crypto.randomUUID()}.json`);
        // Fase 4 — mode y property_prefix se resuelven siempre (incluso
        // "todo por defecto" es un snapshot válido, ver
        // ifc-classification.service.ts), así que este archivo temporal
        // se escribe siempre — cli.py decide con esos dos campos si hay
        // algo distinto de 'norma'/sin-prefijo que aplicar. Se limpia en
        // el finally de abajo igual que tmpOutPath.
        const tmpConfigPath = path.join(os.tmpdir(), `ifc-classification-${ifcFileId}-${crypto.randomUUID()}.json`);

        try {
            await fs.writeFile(tmpConfigPath, JSON.stringify(classificationSnapshot), "utf-8");

            const args = [
                "-m", "processing.ifc.cli",
                resolvedPath,
                "--out", tmpOutPath,
                "--classification-config", tmpConfigPath,
            ];
            if (processingMode === "properties") {
                args.push("--properties-only");
            } else {
                args.push("--norma", NORMA_JSON_PATH);
                if (processingMode === "metrados") args.push("--metrados-only");
            }

            await execFileAsync(PYTHON_BIN, args, {
                cwd: REPO_ROOT,
                timeout: PROCESSING_TIMEOUT_MS,
                maxBuffer: EXEC_MAX_BUFFER,
            });
        } catch (error) {
            const err = error as { killed?: boolean; stderr?: string; message: string };
            const detalle = err.killed
                ? `Tiempo de espera agotado procesando el IFC (${PROCESSING_TIMEOUT_MS}ms).`
                : (err.stderr || err.message);
            logger.error({ ifcFileId, err }, "fallo en subprocess Python");
            await markError(ifcFileId, detalle);
            return;
        } finally {
            await fs.rm(tmpConfigPath, { force: true });
        }

        let resultado: PipelineResult;
        try {
            const raw = await fs.readFile(tmpOutPath, "utf-8");
            resultado = JSON.parse(raw) as PipelineResult;
        } catch (error) {
            logger.error({ ifcFileId, err: error }, "no se pudo leer/parsear el resultado del pipeline");
            await markError(ifcFileId, "El procesamiento no devolvió un resultado válido.");
            return;
        } finally {
            await fs.rm(tmpOutPath, { force: true });
        }

        try {
            if (processingMode === "properties") {
                await insertarSoloPropiedades(ifcFileId, resultado, classificationSnapshot);
            } else if (processingMode === "metrados") {
                await insertarSoloMetrados(ifcFileId, resultado, classificationSnapshot);
            } else {
                await insertarResultado(ifcFileId, resultado, classificationSnapshot);
            }
            // Fase 2 de la migración del visor a ThatOpen (ver
            // docs/roadmap/migracion-visor-thatopen-backend.md, B2) —
            // fire-and-forget A PROPÓSITO, igual que el resto del
            // pipeline: el metrado/clasificación ya quedó guardado bien
            // arriba, esto es puramente una optimización del visor que
            // nunca debe demorar ni condicionar la respuesta de este
            // procesamiento. generateFragmentsForIfcFile nunca lanza
            // hacia arriba (loguea sus propios errores) y es idempotente
            // (no repite conversión en un reproceso del mismo archivo).
            void generateFragmentsForIfcFile(ifcFileId, resolvedPath);
        } catch (error) {
            logger.error({ ifcFileId, err: error }, "fallo insertando el resultado del pipeline");
            await markError(ifcFileId, (error as Error).message ?? String(error));
        }
    } finally {
        releaseSlot();
        jobsInFlight.delete(ifcFileId);
    }
};

/**
 * Se llama una vez al arrancar el server (index.ts, antes de
 * app.listen): cualquier fila que diga 'processing' en ese momento es
 * necesariamente huérfana (ningún proceso Node vivo la está corriendo
 * todavía tras el reinicio) — se marca 'error' y queda reintentable
 * con el próximo POST.
 */
export const recoverStaleProcessingRows = async (): Promise<void> => {
    const result = await pool.query(
        `UPDATE ifc_files SET status = 'error', error_message = $1 WHERE status = 'processing'`,
        ["Procesamiento interrumpido por reinicio del servidor."]
    );
    if (result.rowCount && result.rowCount > 0) {
        logger.warn({ rowCount: result.rowCount }, "filas en 'processing' marcadas como 'error' tras reinicio del servidor");
    }
};
