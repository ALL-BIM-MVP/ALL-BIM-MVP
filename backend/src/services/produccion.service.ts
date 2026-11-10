import pool from "../db/database.js";
import type { DecodedToken } from "../models/auth.models.js";
import { AppError } from "../models/errors/app-error.js";
import { PRODUCTION_ERRORS } from "../models/errors/produccion.errors.js";
import { COMMON_ERRORS } from "../models/errors/common.errors.js";
import type {
    IfcProductionParam, SaveProductionExecutionsBody,
} from "../schemas/produccion.schema.js";
import { assertModulePermission } from "./project-access.service.js";

const PRODUCTION_MODULE_CODE = "produccion";

interface IfcProjectContext {
    project_id: number;
    ifc_document_id: string;
    status: string;
    is_current: boolean;
    uploaded_at: Date;
    uploaded_by: number;
}

interface ProductionIfcRow {
    element_id: string;
    express_id: string;
    global_id: string;
    group_index: number;
    parameter_prefix: string;
    partida: string;
    descripcion: string;
    fecha_inicio: string | null;
    fecha_fin: string | null;
}

interface ProductionElementRow extends ProductionIfcRow {
    fecha_inicio: string | null;
    fecha_fin: string | null;
    source: "ifc" | "web";
}

interface StoredExecutionRow {
    element_id: string;
    global_id: string;
    group_index: number;
    parameter_prefix: string;
    parametros: Record<string, string | null>;
}

const parameterName = (prefix: string, suffix: string, index: number): string =>
    `${prefix}-${suffix}${index}`;

const parameterValues = (
    prefix: string,
    index: number,
    start: string | null,
    end: string | null,
): Record<string, string | null> => ({
    [parameterName(prefix, "FechaInicio", index)]: start,
    [parameterName(prefix, "FechaFin", index)]: end,
});

const requireIfcAccess = async (
    user: DecodedToken,
    { ifcFileId }: IfcProductionParam,
    permission: "view" | "process",
): Promise<IfcProjectContext> => {
    const result = await pool.query<IfcProjectContext>(
        `SELECT f.project_id, i.ifc_document_id, i.status, i.is_current,
            f.uploaded_at, f.uploaded_by
        FROM ifc_files i
        INNER JOIN files f ON f.file_id = i.ifc_file_id
        WHERE i.ifc_file_id = $1`,
        [ifcFileId],
    );
    const context = result.rows[0];
    if (!context) throw new AppError(PRODUCTION_ERRORS.IFC_NOT_FOUND);

    await assertModulePermission(context.project_id, user.user_id, PRODUCTION_MODULE_CODE, permission);
    if (context.status !== "done" || !context.is_current) {
        throw new AppError(PRODUCTION_ERRORS.IFC_NOT_READY);
    }
    return context;
};

const getIfcProductionRows = async (ifcFileId: number): Promise<ProductionIfcRow[]> => {
    const result = await pool.query<ProductionIfcRow>(
        `WITH matched_properties AS (
            SELECT epv.element_id, p.property_name, pv.value,
                regexp_replace(
                    p.property_name,
                    '-(PARTIDA|DESCRIPCIONPARTIDA|FECHAINICIO|FECHAFIN)[1-7]$',
                    '',
                    'i'
                ) AS parameter_prefix,
                (parsed.parts)[2] AS field_name,
                ((parsed.parts)[3])::SMALLINT AS group_index
            FROM ifc_element_property_values epv
            INNER JOIN ifc_properties p ON p.property_id = epv.property_id
            INNER JOIN ifc_property_values pv
                ON pv.value_id = epv.value_id AND pv.property_id = epv.property_id
            CROSS JOIN LATERAL (
                SELECT regexp_match(
                    UPPER(p.property_name),
                    '^(.+)-(PARTIDA|DESCRIPCIONPARTIDA|FECHAINICIO|FECHAFIN)([1-7])$'
                ) AS parts
            ) parsed
            WHERE p.ifc_file_id = $1
                AND parsed.parts IS NOT NULL
        ),
        element_parameters AS (
            SELECT element_id, parameter_prefix, group_index,
                MAX(value) FILTER (WHERE field_name = 'PARTIDA') AS partida,
                MAX(value) FILTER (WHERE field_name = 'DESCRIPCIONPARTIDA') AS descripcion,
                MAX(value) FILTER (WHERE field_name = 'FECHAINICIO') AS fecha_inicio,
                MAX(value) FILTER (WHERE field_name = 'FECHAFIN') AS fecha_fin
            FROM matched_properties
            GROUP BY element_id, parameter_prefix, group_index
        )
        SELECT e.tag::BIGINT AS element_id, e.express_id::BIGINT AS express_id,
            e.global_id, p.group_index, p.parameter_prefix,
            p.partida, COALESCE(p.descripcion, '') AS descripcion,
            NULLIF(BTRIM(p.fecha_inicio), '') AS fecha_inicio,
            NULLIF(BTRIM(p.fecha_fin), '') AS fecha_fin
        FROM ifc_elements e
        INNER JOIN element_parameters p ON p.element_id = e.element_id
        WHERE e.ifc_file_id = $1
            AND e.tag ~ '^[0-9]{1,18}$'
            AND NULLIF(BTRIM(e.global_id), '') IS NOT NULL
            AND NULLIF(BTRIM(p.partida), '') IS NOT NULL
        ORDER BY p.partida, e.tag::BIGINT, e.global_id, p.group_index`,
        [ifcFileId],
    );

    if (result.rowCount === 0) {
        const propertyResult = await pool.query(
            `SELECT 1
            FROM ifc_properties
            WHERE ifc_file_id = $1
                AND UPPER(property_name) ~ '^.+-PARTIDA[1-7]$'
                AND UPPER(property_name) ~ '^.+-DESCRIPCIONPARTIDA[1-7]$'
            LIMIT 1`,
            [ifcFileId],
        );
        if (propertyResult.rowCount === 0) {
            throw new AppError(PRODUCTION_ERRORS.PARAMETERS_NOT_FOUND);
        }
    }

    return result.rows;
};

const syncIfcRows = async (
    user: DecodedToken,
    params: IfcProductionParam,
    context: IfcProjectContext,
    rows: ProductionIfcRow[],
): Promise<void> => {
    if (rows.length === 0) return;

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query(
            `WITH incoming AS (
                SELECT
                    (item->>'element_id')::BIGINT AS element_id,
                    item->>'global_id' AS global_id,
                    (item->>'group_index')::SMALLINT AS group_index,
                    item->>'parameter_prefix' AS parameter_prefix,
                    item->>'fecha_inicio' AS fecha_inicio,
                    item->>'fecha_fin' AS fecha_fin
                FROM JSONB_ARRAY_ELEMENTS($1::JSONB) AS request(item)
            )
            INSERT INTO production_execution_history (
                ifc_document_id, source_ifc_file_id, element_id, global_id,
                group_index, parameter_prefix, old_parametros, new_parametros,
                source, changed_by
            )
            SELECT $2, $3, current.element_id, current.global_id,
                current.group_index, incoming.parameter_prefix,
                current.parametros,
                JSONB_BUILD_OBJECT(
                    incoming.parameter_prefix || '-FechaInicio' || incoming.group_index::TEXT,
                    incoming.fecha_inicio,
                    incoming.parameter_prefix || '-FechaFin' || incoming.group_index::TEXT,
                    incoming.fecha_fin
                ),
                'ifc', $4
            FROM incoming
            INNER JOIN production_element_executions current
                ON current.ifc_document_id = $2
                AND current.global_id = incoming.global_id
                AND current.group_index = incoming.group_index
            WHERE current.updated_at < $5
                AND (
                    current.parametros->>(current.parameter_prefix || '-FechaInicio' || current.group_index::TEXT)
                        IS DISTINCT FROM incoming.fecha_inicio
                    OR current.parametros->>(current.parameter_prefix || '-FechaFin' || current.group_index::TEXT)
                        IS DISTINCT FROM incoming.fecha_fin
                )`,
            [
                JSON.stringify(rows),
                context.ifc_document_id,
                params.ifcFileId,
                context.uploaded_by || user.user_id,
                context.uploaded_at,
            ],
        );

        await client.query(
            `WITH incoming AS (
                SELECT
                    (item->>'element_id')::BIGINT AS element_id,
                    item->>'global_id' AS global_id,
                    (item->>'group_index')::SMALLINT AS group_index,
                    item->>'parameter_prefix' AS parameter_prefix,
                    item->>'fecha_inicio' AS fecha_inicio,
                    item->>'fecha_fin' AS fecha_fin
                FROM JSONB_ARRAY_ELEMENTS($1::JSONB) AS request(item)
            )
            INSERT INTO production_element_executions (
                ifc_document_id, source_ifc_file_id, element_id, global_id,
                group_index, parameter_prefix, parametros, source, updated_by, updated_at
            )
            SELECT $2, $3, incoming.element_id, incoming.global_id,
                incoming.group_index, incoming.parameter_prefix,
                JSONB_BUILD_OBJECT(
                    incoming.parameter_prefix || '-FechaInicio' || incoming.group_index::TEXT,
                    incoming.fecha_inicio,
                    incoming.parameter_prefix || '-FechaFin' || incoming.group_index::TEXT,
                    incoming.fecha_fin
                ),
                'ifc', $4, $5
            FROM incoming
            ON CONFLICT (ifc_document_id, global_id, group_index) DO UPDATE SET
                source_ifc_file_id = EXCLUDED.source_ifc_file_id,
                element_id = EXCLUDED.element_id,
                parameter_prefix = EXCLUDED.parameter_prefix,
                parametros = EXCLUDED.parametros,
                source = 'ifc',
                updated_by = EXCLUDED.updated_by,
                updated_at = EXCLUDED.updated_at
            WHERE production_element_executions.updated_at < EXCLUDED.updated_at`,
            [
                JSON.stringify(rows),
                context.ifc_document_id,
                params.ifcFileId,
                context.uploaded_by || user.user_id,
                context.uploaded_at,
            ],
        );
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        if (error instanceof AppError) throw error;
        throw error;
    } finally {
        client.release();
    }
};

const getProductionRows = async (
    user: DecodedToken,
    params: IfcProductionParam,
    permission: "view" | "process" = "view",
): Promise<ProductionElementRow[]> => {
    const context = await requireIfcAccess(user, params, permission);
    const ifcRows = await getIfcProductionRows(params.ifcFileId);
    if (permission === "process") {
        await syncIfcRows(user, params, context, ifcRows);
    }

    const result = await pool.query<ProductionElementRow>(
        `SELECT model.element_id, model.express_id, model.global_id,
            model.group_index, model.parameter_prefix, model.partida, model.descripcion,
            CASE WHEN execution.updated_at > $3
                THEN execution.parametros->>(execution.parameter_prefix || '-FechaInicio' || execution.group_index::TEXT)
                ELSE model.fecha_inicio
            END AS fecha_inicio,
            CASE WHEN execution.updated_at > $3
                THEN execution.parametros->>(execution.parameter_prefix || '-FechaFin' || execution.group_index::TEXT)
                ELSE model.fecha_fin
            END AS fecha_fin,
            CASE WHEN execution.updated_at > $3 THEN execution.source ELSE 'ifc' END AS source
        FROM JSONB_TO_RECORDSET($2::JSONB) AS model(
            element_id BIGINT, express_id BIGINT, global_id TEXT, group_index SMALLINT,
            parameter_prefix TEXT, partida TEXT, descripcion TEXT,
            fecha_inicio TEXT, fecha_fin TEXT
        )
        LEFT JOIN production_element_executions execution
            ON execution.ifc_document_id = $1
            AND execution.global_id = model.global_id
            AND execution.group_index = model.group_index
        ORDER BY model.partida, model.element_id, model.global_id, model.group_index`,
        [context.ifc_document_id, JSON.stringify(ifcRows), context.uploaded_at],
    );
    return result.rows;
};

export const listPendingProductionElementsService = async (
    user: DecodedToken,
    params: IfcProductionParam,
): Promise<{
    elementId: number;
    expressId: number;
    globalId: string;
    groupIndex: number;
    parameterPrefix: string;
    partida: string;
    descripcion: string;
    fecha_inicio: string | null;
    fecha_fin: string | null;
    source: "ifc" | "web";
}[]> => {
    const rows = await getProductionRows(user, params);
    return rows.map((row) => ({
        elementId: Number(row.element_id),
        expressId: Number(row.express_id),
        globalId: row.global_id,
        groupIndex: row.group_index,
        parameterPrefix: row.parameter_prefix,
        partida: row.partida,
        descripcion: row.descripcion,
        fecha_inicio: row.fecha_inicio,
        fecha_fin: row.fecha_fin,
        source: row.source,
    }));
};

export const saveProductionExecutionsService = async (
    user: DecodedToken,
    params: IfcProductionParam,
    { elements }: SaveProductionExecutionsBody,
): Promise<{ saved: number }> => {
    const context = await requireIfcAccess(user, params, "process");
    const ifcRows = await getIfcProductionRows(params.ifcFileId);
    await syncIfcRows(user, params, context, ifcRows);

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const validElements = await client.query(
            `WITH requested AS (
                SELECT *
                FROM UNNEST($2::BIGINT[], $3::TEXT[], $4::SMALLINT[], $5::TEXT[])
                    AS r(element_id, global_id, group_index, parameter_prefix)
            )
            SELECT requested.global_id, requested.group_index
            FROM requested
            INNER JOIN ifc_elements e
                ON e.ifc_file_id = $1
                AND e.global_id = requested.global_id
                AND e.tag ~ '^[0-9]+$'
                AND e.tag::NUMERIC = requested.element_id
            WHERE EXISTS (
                SELECT 1
                FROM ifc_element_property_values epv
                INNER JOIN ifc_properties p ON p.property_id = epv.property_id
                INNER JOIN ifc_property_values pv
                    ON pv.value_id = epv.value_id AND pv.property_id = epv.property_id
                WHERE epv.element_id = e.element_id
                    AND UPPER(p.property_name) = UPPER(
                        requested.parameter_prefix || '-Partida' || requested.group_index::TEXT
                    )
                    AND NULLIF(BTRIM(pv.value), '') IS NOT NULL
            )`,
            [
                params.ifcFileId,
                elements.map((element) => element.elementId),
                elements.map((element) => element.globalId),
                elements.map((element) => element.groupIndex),
                elements.map((element) => element.parameterPrefix),
            ],
        );

        if (validElements.rowCount !== elements.length) {
            throw new AppError(PRODUCTION_ERRORS.ELEMENTS_NOT_FOUND);
        }

        await client.query(
            `WITH incoming AS (
                SELECT
                    (item->>'elementId')::BIGINT AS element_id,
                    item->>'globalId' AS global_id,
                    (item->>'groupIndex')::SMALLINT AS group_index,
                    item->>'parameterPrefix' AS parameter_prefix,
                    item->>'fechaInicio' AS fecha_inicio,
                    item->>'fechaFin' AS fecha_fin
                FROM JSONB_ARRAY_ELEMENTS($1::JSONB) AS request(item)
            )
            INSERT INTO production_execution_history (
                ifc_document_id, source_ifc_file_id, element_id, global_id,
                group_index, parameter_prefix, old_parametros, new_parametros,
                source, changed_by
            )
            SELECT $2, $3, incoming.element_id, incoming.global_id,
                incoming.group_index, incoming.parameter_prefix,
                execution.parametros,
                JSONB_BUILD_OBJECT(
                    incoming.parameter_prefix || '-FechaInicio' || incoming.group_index::TEXT,
                    incoming.fecha_inicio,
                    incoming.parameter_prefix || '-FechaFin' || incoming.group_index::TEXT,
                    incoming.fecha_fin
                ),
                'web', $4
            FROM incoming
            INNER JOIN production_element_executions execution
                ON execution.ifc_document_id = $2
                AND execution.global_id = incoming.global_id
                AND execution.group_index = incoming.group_index
            WHERE (
                execution.parametros->>(execution.parameter_prefix || '-FechaInicio' || execution.group_index::TEXT)
                    IS DISTINCT FROM incoming.fecha_inicio
                OR execution.parametros->>(execution.parameter_prefix || '-FechaFin' || execution.group_index::TEXT)
                    IS DISTINCT FROM incoming.fecha_fin
            )`,
            [JSON.stringify(elements), context.ifc_document_id, params.ifcFileId, user.user_id],
        );

        const saved = await client.query(
            `WITH incoming AS (
                SELECT
                    (item->>'elementId')::BIGINT AS element_id,
                    item->>'globalId' AS global_id,
                    (item->>'groupIndex')::SMALLINT AS group_index,
                    item->>'parameterPrefix' AS parameter_prefix,
                    item->>'fechaInicio' AS fecha_inicio,
                    item->>'fechaFin' AS fecha_fin
                FROM JSONB_ARRAY_ELEMENTS($1::JSONB) AS request(item)
            )
            INSERT INTO production_element_executions (
                ifc_document_id, source_ifc_file_id, element_id, global_id,
                group_index, parameter_prefix, parametros, source, updated_by, updated_at
            )
            SELECT $2, $3, incoming.element_id, incoming.global_id,
                incoming.group_index, incoming.parameter_prefix,
                JSONB_BUILD_OBJECT(
                    incoming.parameter_prefix || '-FechaInicio' || incoming.group_index::TEXT,
                    incoming.fecha_inicio,
                    incoming.parameter_prefix || '-FechaFin' || incoming.group_index::TEXT,
                    incoming.fecha_fin
                ),
                'web', $4, NOW()
            FROM incoming
            ON CONFLICT (ifc_document_id, global_id, group_index) DO UPDATE SET
                source_ifc_file_id = EXCLUDED.source_ifc_file_id,
                element_id = EXCLUDED.element_id,
                parameter_prefix = EXCLUDED.parameter_prefix,
                parametros = EXCLUDED.parametros,
                source = 'web',
                updated_by = EXCLUDED.updated_by,
                updated_at = NOW()
            RETURNING global_id`,
            [JSON.stringify(elements), context.ifc_document_id, params.ifcFileId, user.user_id],
        );

        await client.query("COMMIT");
        return { saved: saved.rowCount ?? 0 };
    } catch (error) {
        await client.query("ROLLBACK");
        if (error instanceof AppError) throw error;
        if (typeof error === "object" && error !== null && "code" in error
            && (error as { code: string }).code === "23514") {
            throw new AppError(COMMON_ERRORS.INVALID_REQUEST_DATA);
        }
        throw error;
    } finally {
        client.release();
    }
};

export const listProductionExecutionsService = async (
    user: DecodedToken,
    params: IfcProductionParam,
): Promise<{ elements: { elementId: number; globalId: string; groupIndex: number; parametros: Record<string, string | null> }[] }> => {
    const rows = await getProductionRows(user, params);
    return {
        elements: rows
            .filter((row) => row.fecha_inicio !== null && row.fecha_fin !== null)
            .map((row) => ({
                elementId: Number(row.element_id),
                globalId: row.global_id,
                groupIndex: row.group_index,
                parametros: parameterValues(
                    row.parameter_prefix,
                    row.group_index,
                    row.fecha_inicio,
                    row.fecha_fin,
                ),
            })),
    };
};
