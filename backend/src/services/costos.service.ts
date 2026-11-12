import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import pool from "../db/database.js";
import { AppError } from "../models/errors/app-error.js";
import { COSTS_ERRORS } from "../models/errors/costos.errors.js";
import type { DecodedToken } from "../models/auth.models.js";
import type {
    CostsConsolidationParam, CostsProjectParam, ReopenCostsConsolidationBody,
    SaveCostsBudgetBody, SaveCostsConsolidationBody, SaveCostsMetradoRulesBody,
} from "../schemas/costos.schema.js";
import { assertModulePermission } from "./project-access.service.js";
import {
    assertPathWithinUploads, EXEC_MAX_BUFFER, PROCESSING_TIMEOUT_MS,
    PYTHON_BIN, REPO_ROOT,
} from "./metrados/ifc-processing-runner.js";

const COSTS_MODULE_CODE = "costos";

interface CostsIfcElementRow {
    file_id: string;
    file_name: string;
    element_id: string | null;
    express_id: string;
    global_id: string;
    group_index: number;
    parameter_prefix: string;
    responsable: string | null;
    partida: string;
    descripcion: string;
    unidad: string | null;
    metrado: string | null;
    fecha_inicio: string | null;
    fecha_fin: string | null;
    protocolo: string | null;
    fecha_aprobacion: string | null;
}

interface CurrentCostsIfcFile {
    file_id: string;
    name: string;
    file_path: string;
    is_current: boolean;
}

interface CostsExtractorElement {
    express_id: number;
    global_id: string;
    element_id: number | null;
    group_index: number;
    parameter_prefix: string;
    responsable: string | null;
    partida: string;
    descripcion: string;
    unidad: string | null;
    metrado: number | null;
    fecha_inicio: string | null;
    fecha_fin: string | null;
    protocolo: string | null;
    fecha_aprobacion: string | null;
}

interface CostsExtractorOutput {
    elements: CostsExtractorElement[];
    property_catalog?: Array<{ property_set: string; property_names: string[] }>;
}

interface CostsMetradoRule {
    partida: string;
    property_set: string;
    property_name: string;
}

interface CostsPropertyCatalogEntry {
    propertySet: string;
    propertyNames: string[];
}

interface CostsExtractionResult {
    rows: CostsIfcElementRow[];
    propertyCatalog: CostsPropertyCatalogEntry[];
}

const execFileAsync = promisify(execFile);

const extractCostsRowsFromIfc = async (
    files: CurrentCostsIfcFile[],
    rules: CostsMetradoRule[],
): Promise<CostsExtractionResult> => {
    const rows: CostsIfcElementRow[] = [];
    const propertyNamesBySet = new Map<string, Set<string>>();

    for (const file of files) {
        const sourcePath = assertPathWithinUploads(file.file_path);
        const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "all-bim-costos-"));
        const outputPath = path.join(tempDirectory, "result.json");
        const rulesPath = path.join(tempDirectory, "rules.json");
        try {
            await fs.writeFile(rulesPath, JSON.stringify(rules), "utf8");
            await execFileAsync(
                PYTHON_BIN,
                ["-m", "processing.ifc.costos", sourcePath, "--rules", rulesPath, "--out", outputPath],
                {
                    cwd: REPO_ROOT,
                    timeout: PROCESSING_TIMEOUT_MS,
                    maxBuffer: EXEC_MAX_BUFFER,
                },
            );
            const output = JSON.parse(await fs.readFile(outputPath, "utf8")) as CostsExtractorOutput;
            for (const entry of output.property_catalog ?? []) {
                const names = propertyNamesBySet.get(entry.property_set) ?? new Set<string>();
                for (const propertyName of entry.property_names) names.add(propertyName);
                propertyNamesBySet.set(entry.property_set, names);
            }
            for (const element of output.elements ?? []) {
                rows.push({
                    file_id: file.file_id,
                    file_name: file.name,
                    element_id: element.element_id === null ? null : String(element.element_id),
                    express_id: String(element.express_id),
                    global_id: element.global_id,
                    group_index: element.group_index,
                    parameter_prefix: element.parameter_prefix,
                    responsable: element.responsable,
                    partida: element.partida,
                    descripcion: element.descripcion,
                    unidad: element.unidad,
                    metrado: element.metrado === null ? null : String(element.metrado),
                    fecha_inicio: element.fecha_inicio,
                    fecha_fin: element.fecha_fin,
                    protocolo: element.protocolo,
                    fecha_aprobacion: element.fecha_aprobacion,
                });
            }
        } finally {
            await fs.rm(tempDirectory, { recursive: true, force: true });
        }
    }

    return {
        rows,
        propertyCatalog: [...propertyNamesBySet.entries()]
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([propertySet, names]) => ({
                propertySet,
                propertyNames: [...names].sort((left, right) => left.localeCompare(right)),
            })),
    };
};

const requirePermission = (
    projectId: number,
    userId: number,
    permission: "view" | "process" | "configure",
) => assertModulePermission(projectId, userId, COSTS_MODULE_CODE, permission);

export const listCostsBudgetsService = async (
    user: DecodedToken, { projectId }: CostsProjectParam,
) => {
    await requirePermission(projectId, user.user_id, "view");
    const result = await pool.query(
        `SELECT budget_id, contract_code, version_number, rows, created_by, created_at
        FROM costs_contract_budgets
        WHERE project_id = $1
        ORDER BY contract_code, version_number DESC`,
        [projectId],
    );
    return result.rows;
};

export const saveCostsBudgetService = async (
    user: DecodedToken, { projectId }: CostsProjectParam, body: SaveCostsBudgetBody,
) => {
    await requirePermission(projectId, user.user_id, "process");
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const project = await client.query(
            "SELECT project_id FROM projects WHERE project_id = $1 FOR UPDATE",
            [projectId],
        );
        if (project.rowCount === 0) throw new AppError(COSTS_ERRORS.BUDGET_NOT_FOUND);

        const latest = await client.query<{ version_number: number }>(
            `SELECT COALESCE(MAX(version_number), 0) AS version_number
            FROM costs_contract_budgets
            WHERE project_id = $1 AND contract_code = $2`,
            [projectId, body.contract_code],
        );
        const versionNumber = Number(latest.rows[0]?.version_number ?? 0) + 1;
        const saved = await client.query(
            `INSERT INTO costs_contract_budgets
                (project_id, contract_code, version_number, rows, created_by)
            VALUES ($1, $2, $3, $4::JSONB, $5)
            RETURNING budget_id, contract_code, version_number, rows, created_by, created_at`,
            [projectId, body.contract_code, versionNumber, JSON.stringify(body.rows), user.user_id],
        );
        await client.query("COMMIT");
        return saved.rows[0];
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

export const listCostsMetradoRulesService = async (
    user: DecodedToken, { projectId }: CostsProjectParam,
) => {
    await requirePermission(projectId, user.user_id, "view");
    const result = await pool.query(
        `SELECT rule_id, partida, property_set, property_name
        FROM costs_metrado_rules
        WHERE project_id = $1
        ORDER BY partida`,
        [projectId],
    );
    return result.rows.map((row) => ({
        ruleId: Number(row.rule_id),
        partida: row.partida,
        propertySet: row.property_set,
        propertyName: row.property_name,
    }));
};

export const saveCostsMetradoRulesService = async (
    user: DecodedToken,
    { projectId }: CostsProjectParam,
    body: SaveCostsMetradoRulesBody,
) => {
    await requirePermission(projectId, user.user_id, "process");
    const normalizedRules = body.rules.map((rule) => ({
        partida: rule.partida.trim(),
        propertySet: rule.property_set.trim(),
        propertyName: rule.property_name.trim(),
    }));
    const seenPartidas = new Set<string>();
    for (const rule of normalizedRules) {
        const key = rule.partida.toUpperCase();
        if (seenPartidas.has(key)) throw new AppError(COSTS_ERRORS.DUPLICATE_METRADO_RULE);
        seenPartidas.add(key);
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query("DELETE FROM costs_metrado_rules WHERE project_id = $1", [projectId]);
        for (const rule of normalizedRules) {
            await client.query(
                `INSERT INTO costs_metrado_rules
                    (project_id, partida, property_set, property_name, created_by, updated_by)
                VALUES ($1, $2, $3, $4, $5, $5)`,
                [projectId, rule.partida, rule.propertySet, rule.propertyName, user.user_id],
            );
        }
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
    return listCostsMetradoRulesService(user, { projectId });
};

export const listCostsIfcFilesService = async (
    user: DecodedToken, { projectId }: CostsProjectParam,
) => {
    await requirePermission(projectId, user.user_id, "view");
    const result = await pool.query(
        `SELECT f.file_id, f.name, f.uploaded_at, i.ifc_document_id,
            i.version_number, i.is_current, s.code AS specialty_code, s.name AS specialty_name,
            EXISTS (
                SELECT 1
                FROM costs_consolidations c
                CROSS JOIN LATERAL jsonb_array_elements(c.payload->'currentVprRows') snapshot
                WHERE c.project_id = f.project_id AND c.status = 'closed'
                    AND CASE
                        WHEN snapshot->>'fileId' ~ '^[0-9]{1,18}$'
                        THEN (snapshot->>'fileId')::BIGINT = f.file_id
                        ELSE FALSE
                    END
            ) AS has_cost_snapshot
        FROM files f
        INNER JOIN ifc_files i ON i.ifc_file_id = f.file_id
        LEFT JOIN ifc_documents d ON d.ifc_document_id = i.ifc_document_id
        LEFT JOIN ifc_specialties s ON s.ifc_specialty_id = d.specialty_id
        WHERE f.project_id = $1 AND f.file_type = 'ifc'
            AND i.status = 'done'
            AND (i.is_current = TRUE OR EXISTS (
                SELECT 1
                FROM costs_consolidations c
                CROSS JOIN LATERAL jsonb_array_elements(c.payload->'currentVprRows') snapshot
                WHERE c.project_id = f.project_id AND c.status = 'closed'
                    AND CASE
                        WHEN snapshot->>'fileId' ~ '^[0-9]{1,18}$'
                        THEN (snapshot->>'fileId')::BIGINT = f.file_id
                        ELSE FALSE
                    END
            ))
        ORDER BY s.name NULLS LAST, f.name`,
        [projectId],
    );
    return result.rows;
};

export const getCostsIfcElementsService = async (
    user: DecodedToken, { projectId }: CostsProjectParam, fileIds: number[],
) => {
    await requirePermission(projectId, user.user_id, "view");
    if (fileIds.length === 0 || fileIds.length > 50 || new Set(fileIds).size !== fileIds.length) {
        throw new AppError(COSTS_ERRORS.IFC_NOT_AVAILABLE);
    }

    const eligible = await pool.query<CurrentCostsIfcFile>(
        `SELECT f.file_id, f.name, f.file_path, i.is_current
        FROM files f
        INNER JOIN ifc_files i ON i.ifc_file_id = f.file_id
        WHERE f.project_id = $1 AND f.file_type = 'ifc'
            AND i.status = 'done'
            AND (i.is_current = TRUE OR EXISTS (
                SELECT 1
                FROM costs_consolidations c
                CROSS JOIN LATERAL jsonb_array_elements(c.payload->'currentVprRows') snapshot
                WHERE c.project_id = f.project_id AND c.status = 'closed'
                    AND CASE
                        WHEN snapshot->>'fileId' ~ '^[0-9]{1,18}$'
                        THEN (snapshot->>'fileId')::BIGINT = f.file_id
                        ELSE FALSE
                    END
            ))
            AND f.file_id = ANY($2::BIGINT[])`,
        [projectId, fileIds],
    );
    if (eligible.rowCount !== fileIds.length) throw new AppError(COSTS_ERRORS.IFC_NOT_AVAILABLE);

    const currentFiles = eligible.rows
        .filter((row) => row.is_current);
    // El resultado de Costos actuales proviene del extractor dedicado de
    // Construcción; no se consulta el índice compartido de Metrados.
    const currentFileIds: number[] = [];
    const archivedFileIds = eligible.rows
        .filter((row) => !row.is_current)
        .map((row) => Number(row.file_id));

    const configuredRules = await pool.query<{
        partida: string;
        property_set: string;
        property_name: string;
    }>(
        `SELECT partida, property_set, property_name
        FROM costs_metrado_rules
        WHERE project_id = $1`,
        [projectId],
    );
    const metradoRules = configuredRules.rows.map((rule) => ({
        partida: rule.partida,
        property_set: rule.property_set,
        property_name: rule.property_name,
    }));

    // Se conserva esta consulta solo como referencia de compatibilidad con
    // datos ya indexados; Costos usa exclusivamente el extractor del pset
    // Construcción para los IFC actuales.
    const indexedCurrentResult = currentFileIds.length > 0
        ? await pool.query<CostsIfcElementRow>(
        `WITH property_values AS (
            SELECT epv.element_id, p.ifc_file_id, normalized.parts,
                NULLIF(BTRIM(pv.value), '') AS value
            FROM ifc_element_property_values epv
            INNER JOIN ifc_properties p ON p.property_id = epv.property_id
            INNER JOIN ifc_property_values pv
                ON pv.value_id = epv.value_id AND pv.property_id = epv.property_id
            CROSS JOIN LATERAL (
                SELECT regexp_match(
                    regexp_replace(
                        translate(UPPER(p.property_name), 'ÁÉÍÓÚÜÑ', 'AEIOUUN'),
                        '[ _]',
                        '',
                        'g'
                    ),
                    '^(.+)-(RESPONSABLE|PARTIDA|DESCRIPCIONPARTIDA|FECHAINICIO|FECHAFIN|PROTOCOLOCALIDAD|FECHAAPROBACIONDEPROTOCOLO|FECHAAPROBACIONPROTOCOLO)([1-7])$'
                ) AS parts
            ) normalized
            WHERE p.ifc_file_id = ANY($1::BIGINT[]) AND normalized.parts IS NOT NULL
        ),
        grouped AS (
            SELECT element_id, ifc_file_id, (parts)[1] AS parameter_prefix,
                (parts)[2] AS field_name, ((parts)[3])::SMALLINT AS group_index, value
            FROM property_values
        ),
        parameters AS (
            SELECT element_id, ifc_file_id, parameter_prefix, group_index,
                MAX(value) FILTER (WHERE field_name = 'RESPONSABLE') AS responsable,
                MAX(value) FILTER (WHERE field_name = 'PARTIDA') AS partida,
                MAX(value) FILTER (WHERE field_name = 'DESCRIPCIONPARTIDA') AS descripcion,
                MAX(value) FILTER (WHERE field_name = 'FECHAINICIO') AS fecha_inicio,
                MAX(value) FILTER (WHERE field_name = 'FECHAFIN') AS fecha_fin,
                MAX(value) FILTER (WHERE field_name = 'PROTOCOLOCALIDAD') AS protocolo,
                MAX(value) FILTER (
                    WHERE field_name IN ('FECHAAPROBACIONDEPROTOCOLO', 'FECHAAPROBACIONPROTOCOLO')
                ) AS fecha_aprobacion
            FROM grouped
            GROUP BY element_id, ifc_file_id, parameter_prefix, group_index
        )
        SELECT f.file_id::TEXT AS file_id, f.name AS file_name,
            CASE WHEN e.tag ~ '^[0-9]{1,18}$' THEN e.tag ELSE NULL END AS element_id,
            e.express_id::TEXT AS express_id, e.global_id,
            p.group_index, p.parameter_prefix, p.responsable, p.partida,
            COALESCE(p.descripcion, '') AS descripcion,
            CASE
                WHEN LOWER(BTRIM(mp.unit)) IN ('m', 'ml') THEN me.length
                WHEN LOWER(BTRIM(mp.unit)) IN ('m2', 'm²') THEN me.area
                WHEN LOWER(BTRIM(mp.unit)) IN ('m3', 'm³') THEN me.volume
                WHEN LOWER(BTRIM(mp.unit)) IN ('kg', 'ton', 't') THEN me.weight
                ELSE me.quantity
            END::TEXT AS metrado,
            p.fecha_inicio, p.fecha_fin, p.protocolo, p.fecha_aprobacion
        FROM parameters p
        INNER JOIN ifc_elements e ON e.element_id = p.element_id AND e.ifc_file_id = p.ifc_file_id
        INNER JOIN files f ON f.file_id = p.ifc_file_id
        LEFT JOIN metrado_elements me ON me.element_id = e.element_id
        LEFT JOIN metrado_partidas mp ON mp.partida_id = me.partida_id
        WHERE NULLIF(BTRIM(p.responsable), '') IS NOT NULL
            AND NULLIF(BTRIM(p.partida), '') IS NOT NULL
            AND NULLIF(BTRIM(e.global_id), '') IS NOT NULL
        ORDER BY p.partida, f.file_id, e.express_id, p.group_index`,
        [currentFileIds],
    )
        : { rows: [], rowCount: 0 };
    const currentExtraction = currentFiles.length > 0
        ? await extractCostsRowsFromIfc(currentFiles, metradoRules)
        : { rows: [], propertyCatalog: [] };
    const currentResult = { rows: currentExtraction.rows, rowCount: currentExtraction.rows.length };
    const archivedResult = archivedFileIds.length > 0
        ? await pool.query<CostsIfcElementRow>(
            `WITH snapshots AS (
                SELECT c.cutoff_date, item
                FROM costs_consolidations c
                CROSS JOIN LATERAL jsonb_array_elements(c.payload->'currentVprRows') item
                WHERE c.project_id = $1 AND c.status = 'closed'
                    AND CASE
                        WHEN item->>'fileId' ~ '^[0-9]{1,18}$'
                        THEN (item->>'fileId')::BIGINT = ANY($2::BIGINT[])
                        ELSE FALSE
                    END
            ),
            latest AS (
                SELECT DISTINCT ON (
                    item->>'fileId', item->>'globalId', item->>'partida', item->>'groupIndex'
                ) cutoff_date, item
                FROM snapshots
                ORDER BY item->>'fileId', item->>'globalId', item->>'partida',
                    item->>'groupIndex', cutoff_date DESC
            )
            SELECT item->>'fileId' AS file_id,
                COALESCE(item->>'fileName', 'IFC archivado') AS file_name,
                item->>'elementId' AS element_id,
                COALESCE(item->>'expressId', '0') AS express_id,
                item->>'globalId' AS global_id,
                COALESCE((item->>'groupIndex')::SMALLINT, 1) AS group_index,
                COALESCE(item->>'parameterPrefix', '') AS parameter_prefix,
                item->>'responsable' AS responsable,
                item->>'partida' AS partida,
                COALESCE(item->>'descripcion', '') AS descripcion,
                item->>'unidad' AS unidad,
                COALESCE(item->>'metrado', '0') AS metrado,
                item->>'fechaInicio' AS fecha_inicio,
                item->>'fechaFin' AS fecha_fin,
                item->>'protocolo' AS protocolo,
                item->>'fechaAprobacion' AS fecha_aprobacion
            FROM latest
            WHERE NULLIF(BTRIM(item->>'globalId'), '') IS NOT NULL
                AND NULLIF(BTRIM(item->>'partida'), '') IS NOT NULL`,
            [projectId, archivedFileIds],
        )
        : { rows: [], rowCount: 0 };
    const rows = [...currentResult.rows, ...archivedResult.rows];
        const totalRows = rows.length;

    const fileIdByGlobalId = new Map<string, Set<string>>();
    for (const row of rows) {
        const fileIdsForElement = fileIdByGlobalId.get(row.global_id) ?? new Set<string>();
        fileIdsForElement.add(row.file_id);
        fileIdByGlobalId.set(row.global_id, fileIdsForElement);
    }
    const duplicateIds = new Set(
        [...fileIdByGlobalId.entries()]
            .filter(([, duplicates]) => duplicates.size > 1)
            .map(([globalId]) => globalId),
    );
    const excludedDuplicates = [...duplicateIds].map((globalId) => ({
        globalId,
        fileIds: [...fileIdByGlobalId.get(globalId)!],
    }));
    const elements = rows
        .filter((row) => !duplicateIds.has(row.global_id))
        .map((row) => ({
            fileId: Number(row.file_id),
            fileName: row.file_name,
            elementId: row.element_id ? Number(row.element_id) : null,
            expressId: Number(row.express_id),
            globalId: row.global_id,
            groupIndex: row.group_index,
            parameterPrefix: row.parameter_prefix,
            responsable: row.responsable,
            partida: row.partida,
            descripcion: row.descripcion,
            unidad: row.unidad,
            metrado: row.metrado === null ? 0 : Number(row.metrado),
            fechaInicio: row.fecha_inicio,
            fechaFin: row.fecha_fin,
            protocolo: row.protocolo,
            fechaAprobacion: row.fecha_aprobacion,
        }));

    if (totalRows === 0) {
        throw new AppError(COSTS_ERRORS.IFC_PARAMETERS_NOT_FOUND);
    }
    return { elements, excludedDuplicates, propertyCatalog: currentExtraction.propertyCatalog };
};

export const listCostsConsolidationsService = async (
    user: DecodedToken, { projectId }: CostsProjectParam,
) => {
    await requirePermission(projectId, user.user_id, "view");
    const result = await pool.query(
        `SELECT consolidation_id, contract_code, cutoff_date, budget_id, status,
            created_by, updated_by, created_at, updated_at, closed_by, closed_at
        FROM costs_consolidations
        WHERE project_id = $1
        ORDER BY cutoff_date DESC, contract_code`,
        [projectId],
    );
    return result.rows;
};

export const getCostsConsolidationService = async (
    user: DecodedToken, { projectId, consolidationId }: CostsConsolidationParam,
) => {
    await requirePermission(projectId, user.user_id, "view");
    const result = await pool.query(
        `SELECT consolidation_id, project_id, contract_code, cutoff_date, budget_id,
            status, payload, created_by, updated_by, created_at, updated_at, closed_by, closed_at
        FROM costs_consolidations
        WHERE project_id = $1 AND consolidation_id = $2`,
        [projectId, consolidationId],
    );
    const consolidation = result.rows[0];
    if (!consolidation) throw new AppError(COSTS_ERRORS.CONSOLIDATION_NOT_FOUND);
    return consolidation;
};

export const saveCostsConsolidationService = async (
    user: DecodedToken, { projectId }: CostsProjectParam, body: SaveCostsConsolidationBody,
) => {
    await requirePermission(projectId, user.user_id, "process");
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const budget = await client.query(
            `SELECT 1 FROM costs_contract_budgets
            WHERE budget_id = $1 AND project_id = $2 AND contract_code = $3`,
            [body.budget_id, projectId, body.contract_code],
        );
        if (budget.rowCount === 0) throw new AppError(COSTS_ERRORS.INVALID_BUDGET);

        const current = await client.query<{ consolidation_id: string; status: string }>(
            `SELECT consolidation_id, status FROM costs_consolidations
            WHERE project_id = $1 AND contract_code = $2 AND cutoff_date = $3
            FOR UPDATE`,
            [projectId, body.contract_code, body.cutoff_date],
        );
        const existing = current.rows[0];
        if (existing?.status === "closed") throw new AppError(COSTS_ERRORS.CONSOLIDATION_CLOSED);

        const saved = existing
            ? await client.query(
                `UPDATE costs_consolidations
                SET budget_id = $3, payload = $4::JSONB, updated_by = $5, updated_at = NOW()
                WHERE consolidation_id = $1 AND project_id = $2
                RETURNING consolidation_id, contract_code, cutoff_date, budget_id, status,
                    payload, created_at, updated_at`,
                [existing.consolidation_id, projectId, body.budget_id, JSON.stringify(body.payload), user.user_id],
            )
            : await client.query(
                `INSERT INTO costs_consolidations
                    (project_id, contract_code, cutoff_date, budget_id, payload, created_by, updated_by)
                VALUES ($1, $2, $3, $4, $5::JSONB, $6, $6)
                RETURNING consolidation_id, contract_code, cutoff_date, budget_id, status,
                    payload, created_at, updated_at`,
                [projectId, body.contract_code, body.cutoff_date, body.budget_id, JSON.stringify(body.payload), user.user_id],
            );

        await client.query(
            `INSERT INTO costs_consolidation_events (consolidation_id, action, changed_by)
            VALUES ($1, $2, $3)`,
            [saved.rows[0]!.consolidation_id, existing ? "updated" : "created", user.user_id],
        );
        await client.query("COMMIT");
        return saved.rows[0];
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

export const closeCostsConsolidationService = async (
    user: DecodedToken, params: CostsConsolidationParam,
) => {
    await requirePermission(params.projectId, user.user_id, "process");
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query<{ consolidation_id: string; status: string }>(
            `SELECT consolidation_id, status FROM costs_consolidations
            WHERE project_id = $1 AND consolidation_id = $2 FOR UPDATE`,
            [params.projectId, params.consolidationId],
        );
        const consolidation = result.rows[0];
        if (!consolidation) throw new AppError(COSTS_ERRORS.CONSOLIDATION_NOT_FOUND);
        if (consolidation.status === "closed") throw new AppError(COSTS_ERRORS.CONSOLIDATION_CLOSED);

        await client.query(
            `UPDATE costs_consolidations
            SET status = 'closed', closed_by = $3, closed_at = NOW(),
                updated_by = $3, updated_at = NOW()
            WHERE project_id = $1 AND consolidation_id = $2`,
            [params.projectId, params.consolidationId, user.user_id],
        );
        await client.query(
            `INSERT INTO costs_consolidation_events (consolidation_id, action, changed_by)
            VALUES ($1, 'closed', $2)`,
            [params.consolidationId, user.user_id],
        );
        await client.query("COMMIT");
        return { consolidation_id: Number(params.consolidationId), status: "closed" };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

export const reopenCostsConsolidationService = async (
    user: DecodedToken,
    params: CostsConsolidationParam,
    { reason }: ReopenCostsConsolidationBody,
) => {
    await requirePermission(params.projectId, user.user_id, "configure");
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query<{ consolidation_id: string; status: string }>(
            `SELECT consolidation_id, status FROM costs_consolidations
            WHERE project_id = $1 AND consolidation_id = $2 FOR UPDATE`,
            [params.projectId, params.consolidationId],
        );
        const consolidation = result.rows[0];
        if (!consolidation) throw new AppError(COSTS_ERRORS.CONSOLIDATION_NOT_FOUND);
        if (consolidation.status !== "closed") throw new AppError(COSTS_ERRORS.CONSOLIDATION_NOT_CLOSED);

        await client.query(
            `UPDATE costs_consolidations
            SET status = 'open', closed_by = NULL, closed_at = NULL,
                updated_by = $3, updated_at = NOW()
            WHERE project_id = $1 AND consolidation_id = $2`,
            [params.projectId, params.consolidationId, user.user_id],
        );
        await client.query(
            `INSERT INTO costs_consolidation_events (consolidation_id, action, reason, changed_by)
            VALUES ($1, 'reopened', $2, $3)`,
            [params.consolidationId, reason, user.user_id],
        );
        await client.query("COMMIT");
        return { consolidation_id: Number(params.consolidationId), status: "open" };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};
