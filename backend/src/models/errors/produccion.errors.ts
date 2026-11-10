import type { ErrorFormat } from "./app-error.js";

export const PRODUCTION_ERRORS = {
    IFC_NOT_FOUND: {
        statusCode: 404,
        response: {
            code: "PRODUCTION_IFC_NOT_FOUND",
            message: "El archivo IFC no existe o no pertenece a un proyecto.",
        },
    },
    IFC_NOT_READY: {
        statusCode: 409,
        response: {
            code: "PRODUCTION_IFC_NOT_READY",
            message: "El IFC debe estar procesado y ser la versión vigente para usar Producción.",
        },
    },
    PARAMETERS_NOT_FOUND: {
        statusCode: 422,
        response: {
            code: "PRODUCTION_PARAMETERS_NOT_FOUND",
            message: "El IFC no contiene los parámetros ALB-Partida1 y ALB-DescripcionPartida1 requeridos.",
        },
    },
    ELEMENTS_NOT_FOUND: {
        statusCode: 422,
        response: {
            code: "PRODUCTION_ELEMENTS_NOT_FOUND",
            message: "Uno o más elementos no pertenecen a este IFC o no tienen una partida válida.",
        },
    },
} satisfies Record<string, ErrorFormat>;
