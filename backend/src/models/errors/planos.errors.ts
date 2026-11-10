import type { ErrorFormat } from "./app-error.js";

export const PLANOS_ERRORS = {
    INVALID_PDF: {
        statusCode: 400,
        response: { code: "PLANOS_INVALID_PDF", message: "Importa un archivo PDF válido." },
    },
    INVALID_FOLDER: {
        statusCode: 400,
        response: { code: "PLANOS_INVALID_FOLDER", message: "Selecciona una carpeta válida para el plano." },
    },
    INVALID_FOLDER_NAME: {
        statusCode: 422,
        response: { code: "PLANOS_INVALID_FOLDER_NAME", message: "El nombre de la carpeta debe tener entre 1 y 100 caracteres." },
    },
    FOLDER_ALREADY_EXISTS: {
        statusCode: 409,
        response: { code: "PLANOS_FOLDER_ALREADY_EXISTS", message: "Ya existe una carpeta con ese nombre en este proyecto." },
    },
    FOLDER_NOT_FOUND: {
        statusCode: 404,
        response: { code: "PLANOS_FOLDER_NOT_FOUND", message: "No se encontró la carpeta en este proyecto." },
    },
    FOLDER_NOT_EMPTY: {
        statusCode: 409,
        response: { code: "PLANOS_FOLDER_NOT_EMPTY", message: "No puedes eliminar una carpeta que todavía contiene planos." },
    },
    FOLDER_PARENT_NOT_FOUND: {
        statusCode: 404,
        response: { code: "PLANOS_FOLDER_PARENT_NOT_FOUND", message: "La carpeta padre no existe en este origen." },
    },
    FOLDER_SOURCE_MISMATCH: {
        statusCode: 422,
        response: { code: "PLANOS_FOLDER_SOURCE_MISMATCH", message: "La carpeta padre debe pertenecer al mismo origen." },
    },
    FILE_NOT_FOUND: {
        statusCode: 404,
        response: { code: "PLANOS_FILE_NOT_FOUND", message: "No se encontró el plano en este proyecto." },
    },
    INVALID_HIGHLIGHT: {
        statusCode: 422,
        response: { code: "PLANOS_INVALID_HIGHLIGHT", message: "La zona marcada debe estar dentro de los límites del plano." },
    },
} satisfies Record<string, ErrorFormat>;
