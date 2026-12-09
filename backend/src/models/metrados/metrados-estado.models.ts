// metrados-estado.models.ts
//
// "Muestra de estado de cantidad de elementos" — prototipo de consulta
// dinámica (no persiste nada, se recalcula en cada request) para
// detectar dos problemas de calidad de datos a nivel de PROYECTO
// (todos los archivos IFC procesados del proyecto, no uno solo):
//
//   1) "elemento conjunto" repetido — la clave armada con los campos
//      configurados (ver elemento-conjunto.models.ts) vuelve a
//      aparecer más de una vez.
//   2) "elemento conjunto" incompleto — a alguno de los campos
//      configurados le falta un valor para ese elemento.
//
// La respuesta conserva todas las filas agrupadas para que la interfaz pueda
// mostrar los valores evaluados. `resultados` mantiene únicamente las filas
// con problemas para los consumidores que necesitan ese subconjunto.
//
// La CLAVE en sí (qué campos la componen) es dinámica desde
// 2026-08-23 — antes eran 4 campos fijos hardcodeados acá mismo
// (archivo+guid+tag+código). Se corrigió porque ese criterio fijo no
// alcanza para todos los casos reales (ver
// docs/roadmap/consolidacion-y-hardening.md, punto 1) — ahora sale de
// elemento_conjunto_config_fields (elemento-conjunto.service.ts),
// configurable por proyecto, con los mismos 4 campos como default.

import { etiquetaCampoElementoConjunto, type ElementoConjuntoFieldRow } from "./elemento-conjunto.models.js";

// Un valor por cada campo configurado, en el MISMO ORDEN que
// `fields` — construirEstadoElementos empareja por posición (índice),
// no por nombre, así que el llamador tiene que armar este array
// respetando el orden de `fields` tal cual vino de la config.
export interface ElementoConjuntoRow {
    element_id: string;
    ifc_file_id: number;
    express_id: number;
    global_id: string | null;
    values: (string | null)[];
    coherencia?: ElementoConjuntoCoherencia;
}

export interface ElementoConjuntoElementRef {
    element_id: string;
    ifc_file_id: number;
    express_id: number;
    global_id: string | null;
}

export type ElementoConjuntoCoherenciaEstado = "coherente" | "incompleto" | "inconsistente" | "no_aplica";

export interface ElementoConjuntoCoherencia {
    estado: ElementoConjuntoCoherenciaEstado;
    detalle: string[];
}

export interface ElementoConjuntoProblema {
    elemento_conjunto: string;
    // Referencias necesarias para vincular una fila con el visor 3D.
    elementos: ElementoConjuntoElementRef[];
    // null si este "elemento conjunto" no se repitió (apareció 1 sola
    // vez) — solo lleva un entero > 1 cuando sí hay repetidos.
    repetidos: number | null;
    // Cantidad de elementos que comparten los campos de la fórmula de
    // recuento (ID elemento + ID de partida escogida). El GUID identifica
    // cada elemento y por eso no participa en este conteo.
    recuento: number;
    // Etiquetas de qué campos vinieron vacíos para este elemento (ver
    // etiquetaCampoElementoConjunto) — ausente por completo (no la
    // clave, no un array vacío) si no falta ninguno.
    faltantes?: string[];
    coherencia?: ElementoConjuntoCoherencia;
}

export interface EstadoElementosResult {
    project_id: number;
    // Qué campos formaron la clave para este cálculo — eco de la
    // config usada, en el mismo orden, para que el frontend pueda
    // etiquetar sin tener que pedir la config aparte.
    campos_clave: string[];
    // Cuántas filas de metrado_elements se evaluaron en total (across
    // todos los archivos IFC procesados del proyecto).
    total_elementos_evaluados: number;
    // Cuántos "elemento conjunto" DISTINTOS salieron de esas filas —
    // si total_elementos_evaluados > elementos_conjunto_unicos, hay
    // repetidos por definición.
    elementos_conjunto_unicos: number;
    // Cuántos de esos distintos tienen algún problema (repetido,
    // incompleto o incoherente).
    con_problemas: number;
    // Fórmulas visibles que explican qué campos se usan para cada control.
    recuento_formula: string[];
    coherencia_formula: string[];
    // Todas las claves únicas evaluadas, incluidas las que no tienen
    // observaciones, para que la tabla pueda mostrar sus valores.
    filas: ElementoConjuntoProblema[];
    // Subconjunto compatible con el reporte histórico: solo filas con
    // repetidos, faltantes o incoherencias.
    resultados: ElementoConjuntoProblema[];
}

type CoherenciaRole = "fecha_inicio" | "fecha_fin" | "protocolo" | "fecha_aprobacion";

const normalizarNombrePropiedad = (name: string): string =>
    name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const roleOfProperty = (name: string): CoherenciaRole | null => {
    const normalized = normalizarNombrePropiedad(name).replace(/\d+$/, "");
    if (normalized.endsWith("FECHAAPROBACIONDEPROTOCOLO") || normalized.endsWith("FECHAAPROBACIONPROTOCOLO")) return "fecha_aprobacion";
    if (normalized.endsWith("PROTOCOLOCALIDAD")) return "protocolo";
    if (normalized.endsWith("FECHAINICIO")) return "fecha_inicio";
    if (normalized.endsWith("FECHAFIN")) return "fecha_fin";
    return null;
};

const displayPropertyName = (name: string): string =>
    name.replace(/-/g, "_").replace(/\d+$/, "");

const esCampoPartida = (field: ElementoConjuntoFieldRow): boolean =>
    field.field_type === "property"
    && roleOfProperty(field.property_name ?? "") === null
    && /(?:^|[-_])PARTIDA\d*$/i.test(field.property_name?.trim() ?? "");

export const construirFormulasEstadoElementos = (fields: ElementoConjuntoFieldRow[]): {
    recuento_formula: string[];
    coherencia_formula: string[];
} => {
    const recuento_formula: string[] = [];
    if (fields.some((field) => field.field_type === "builtin" && field.builtin_field === "tag")) {
        recuento_formula.push("ID_elemento");
    }
    for (const field of fields) {
        if (esCampoPartida(field)) {
            recuento_formula.push("ID_Partida(Escogida)");
        }
    }

    const coherencia_formula = fields
        .filter((field) => field.field_type === "property" && roleOfProperty(field.property_name ?? "") !== null)
        .map((field) => `${displayPropertyName(field.property_name!)}(Escogido)`);

    return { recuento_formula, coherencia_formula };
};

const fechaComparable = (value: string): string | null => {
    const raw = value.trim();
    let digits: string;
    if (/^\d{8}$/.test(raw)) digits = raw;
    else if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(raw)) digits = raw.replace(/[-/]/g, "");
    else if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(raw)) {
        const [day, month, year] = raw.split(/[-/]/);
        digits = `${year}${month}${day}`;
    } else return null;

    const year = Number(digits.slice(0, 4));
    const month = Number(digits.slice(4, 6));
    const day = Number(digits.slice(6, 8));
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return digits;
};

const valueAtRole = (fields: ElementoConjuntoFieldRow[], values: (string | null)[], role: CoherenciaRole): string | null => {
    const index = fields.findIndex((field) => field.field_type === "property" && roleOfProperty(field.property_name ?? "") === role);
    return index >= 0 ? values[index] ?? null : null;
};

export const evaluarCoherenciaElementos = (
    fields: ElementoConjuntoFieldRow[], values: (string | null)[]
): ElementoConjuntoCoherencia => {
    const hasCoherenceField = fields.some((field) => field.field_type === "property" && roleOfProperty(field.property_name ?? "") !== null);
    if (!hasCoherenceField) return { estado: "no_aplica", detalle: ["No se configuraron parámetros de coherencia"] };

    const detalle: string[] = [];
    let estado: ElementoConjuntoCoherenciaEstado = "coherente";
    const startRaw = valueAtRole(fields, values, "fecha_inicio");
    const endRaw = valueAtRole(fields, values, "fecha_fin");
    const approvalRaw = valueAtRole(fields, values, "fecha_aprobacion");
    const protocolRaw = valueAtRole(fields, values, "protocolo");
    const start = startRaw ? fechaComparable(startRaw) : null;
    const end = endRaw ? fechaComparable(endRaw) : null;
    const approval = approvalRaw ? fechaComparable(approvalRaw) : null;

    if (fields.some((field) => field.field_type === "property" && roleOfProperty(field.property_name ?? "") === "fecha_inicio")) {
        if (!startRaw?.trim()) { estado = "incompleto"; detalle.push("Falta fecha de inicio ejecutada"); }
        else if (!start) { estado = "inconsistente"; detalle.push("Fecha de inicio con formato inválido"); }
    }
    if (fields.some((field) => field.field_type === "property" && roleOfProperty(field.property_name ?? "") === "fecha_fin")) {
        if (!endRaw?.trim()) { estado = "incompleto"; detalle.push("Falta fecha fin ejecutada"); }
        else if (!end) { estado = "inconsistente"; detalle.push("Fecha fin con formato inválido"); }
    }
    if (start && end && start > end) {
        estado = "inconsistente";
        detalle.push("La fecha de inicio es posterior a la fecha fin");
    }

    const protocolConsidered = !!protocolRaw?.trim()
        && !["NO", "N", "FALSE", "0", "NO APLICA", "NA", "N/A"].includes(protocolRaw.trim().toUpperCase());
    if (!protocolConsidered) {
        detalle.push("No se consideró protocolo para este elemento");
    } else if (!approvalRaw?.trim()) {
        estado = "incompleto";
        detalle.push("Se consideró protocolo, pero falta fecha de aprobación");
    } else if (!approval) {
        estado = "inconsistente";
        detalle.push("Fecha de aprobación de protocolo con formato inválido");
    } else if ((start && approval < start) || (end && approval < end)) {
        estado = "inconsistente";
        detalle.push("La aprobación del protocolo es anterior a las fechas ejecutadas");
    }

    return { estado, detalle };
};

// La clave visible del elemento termina en la propiedad de partida elegida.
// Los parámetros de fechas/protocolo que vienen después se usan para evaluar
// coherencia, pero no deben formar parte del identificador mostrado ni separar
// los grupos de elementos.
const indicesCamposClave = (fields: ElementoConjuntoFieldRow[]): number[] => {
    const partidaIndex = fields.findIndex(esCampoPartida);
    const end = partidaIndex >= 0 ? partidaIndex : fields.length - 1;
    return end >= 0 ? fields.slice(0, end + 1).map((_, index) => index) : [];
};

const CAMPOS_FALTANTES = (
    row: ElementoConjuntoRow,
    fields: ElementoConjuntoFieldRow[],
    keyIndices: number[]
): string[] => {
    const faltan: string[] = [];
    keyIndices.forEach((index) => {
        if (!row.values[index]) faltan.push(etiquetaCampoElementoConjunto(fields[index]!));
    });
    return faltan;
};

// "elemento conjunto" = valores unidos con guion, en el orden de
// `fields`. Un componente faltante queda como string vacío (no la
// palabra "null" — eso sería indistinguible de un valor real que
// literalmente dijera "null") — así el hueco se ve a simple vista
// como un "--" en la cadena resultante.
const construirElementoConjunto = (row: ElementoConjuntoRow, keyIndices?: number[]): string => {
    const indices = keyIndices ?? row.values.map((_, index) => index);
    return indices.map((index) => row.values[index] ?? "").join("-");
};

const construirClaveRecuento = (row: ElementoConjuntoRow, fields: ElementoConjuntoFieldRow[]): string => {
    const recuentoValues = fields.flatMap((field, index) => {
        const include = field.field_type === "builtin"
            ? field.builtin_field === "tag"
            : esCampoPartida(field);
        return include ? [row.values[index] ?? ""] : [];
    });
    return recuentoValues.length > 0
        ? recuentoValues.join("\u001f")
        : construirElementoConjunto(row, indicesCamposClave(fields));
};

export const construirEstadoElementos = (
    projectId: number, fields: ElementoConjuntoFieldRow[], rows: ElementoConjuntoRow[]
): EstadoElementosResult => {
    const formulas = construirFormulasEstadoElementos(fields);
    const keyIndices = indicesCamposClave(fields);
    const recuentoPorClave = new Map<string, number>();
    for (const row of rows) {
        const key = construirClaveRecuento(row, fields);
        recuentoPorClave.set(key, (recuentoPorClave.get(key) ?? 0) + 1);
    }
    // Agrupa por la cadena ya armada — dos filas con los mismos
    // valores en los campos configurados dan la MISMA cadena, así que
    // agrupar por string ya agrupa por la tupla completa a la vez. Se
    // guarda una fila representativa por grupo (todas las del grupo
    // son idénticas en estos campos, así que cualquiera sirve para
    // calcular faltantes).
    const grupos = new Map<string, { count: number; row: ElementoConjuntoRow; rows: ElementoConjuntoRow[]; coherencia?: ElementoConjuntoCoherencia }>();
    for (const row of rows) {
        const clave = construirElementoConjunto(row, keyIndices);
        const existente = grupos.get(clave);
        if (existente) {
            existente.count += 1;
            existente.rows.push(row);
            if (row.coherencia && row.coherencia.estado !== "coherente" && row.coherencia.estado !== "no_aplica") {
                existente.coherencia = row.coherencia;
            }
        } else {
            const nuevoGrupo: { count: number; row: ElementoConjuntoRow; rows: ElementoConjuntoRow[]; coherencia?: ElementoConjuntoCoherencia } = { count: 1, row, rows: [row] };
            if (row.coherencia) nuevoGrupo.coherencia = row.coherencia;
            grupos.set(clave, nuevoGrupo);
        }
    }

    const filas: ElementoConjuntoProblema[] = [];
    const resultados: ElementoConjuntoProblema[] = [];
    for (const [elementoConjunto, { count, row, rows: groupRows, coherencia }] of grupos) {
        const faltantes = CAMPOS_FALTANTES(row, fields, keyIndices);
        const tieneProblemaCoherencia = coherencia?.estado === "incompleto" || coherencia?.estado === "inconsistente";
        const recuento = recuentoPorClave.get(construirClaveRecuento(row, fields)) ?? count;

        const entrada: ElementoConjuntoProblema = {
            elemento_conjunto: elementoConjunto,
            elementos: [...new Map(groupRows.map((groupRow) => [
                `${groupRow.ifc_file_id}:${groupRow.express_id}`,
                {
                    element_id: groupRow.element_id,
                    ifc_file_id: groupRow.ifc_file_id,
                    express_id: groupRow.express_id,
                    global_id: groupRow.global_id,
                },
            ])).values()],
            repetidos: count > 1 ? count : null,
            recuento,
        };
        if (faltantes.length > 0) entrada.faltantes = faltantes;
        if (coherencia) entrada.coherencia = coherencia;
        filas.push(entrada);
        if (recuento > 1 || faltantes.length > 0 || tieneProblemaCoherencia) {
            resultados.push(entrada);
        }
    }

    return {
        project_id: projectId,
        campos_clave: keyIndices.map((index) => etiquetaCampoElementoConjunto(fields[index]!)),
        total_elementos_evaluados: rows.length,
        elementos_conjunto_unicos: grupos.size,
        con_problemas: resultados.length,
        ...formulas,
        filas,
        resultados,
    };
};
