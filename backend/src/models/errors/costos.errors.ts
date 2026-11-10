import type { ErrorFormat } from "./app-error.js";

export const COSTS_ERRORS = {
    BUDGET_NOT_FOUND: {
        statusCode: 404,
        response: { code: "COSTS_BUDGET_NOT_FOUND", message: "No se encontró el presupuesto del contrato." },
    },
    CONSOLIDATION_NOT_FOUND: {
        statusCode: 404,
        response: { code: "COSTS_CONSOLIDATION_NOT_FOUND", message: "No se encontró la consolidación." },
    },
    CONSOLIDATION_CLOSED: {
        statusCode: 409,
        response: { code: "COSTS_CONSOLIDATION_CLOSED", message: "El periodo está cerrado. Debe reabrirse antes de modificarlo." },
    },
    CONSOLIDATION_NOT_CLOSED: {
        statusCode: 409,
        response: { code: "COSTS_CONSOLIDATION_NOT_CLOSED", message: "Solo se puede reabrir un periodo cerrado." },
    },
    IFC_NOT_AVAILABLE: {
        statusCode: 422,
        response: { code: "COSTS_IFC_NOT_AVAILABLE", message: "Uno o más IFC no están procesados y vigentes en este proyecto." },
    },
    IFC_PARAMETERS_NOT_FOUND: {
        statusCode: 422,
        response: { code: "COSTS_IFC_PARAMETERS_NOT_FOUND", message: "Los IFC seleccionados no contienen grupos ResponsableN/PartidaN válidos." },
    },
    INVALID_BUDGET: {
        statusCode: 422,
        response: { code: "COSTS_INVALID_BUDGET", message: "El presupuesto indicado no corresponde al contrato y proyecto seleccionados." },
    },
    DUPLICATE_METRADO_RULE: {
        statusCode: 422,
        response: { code: "COSTS_DUPLICATE_METRADO_RULE", message: "Solo puede existir una regla de metrado por partida." },
    },
} satisfies Record<string, ErrorFormat>;
