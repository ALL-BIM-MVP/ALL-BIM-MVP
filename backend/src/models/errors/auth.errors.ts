import type { ErrorFormat } from "./app-error.js";

export const AUTH_ERRORS = {

    LOGIN_FAILED: {
        statusCode: 401,
        response: {
            code: "AUTH_LOGIN_FAILED",
            message: "Credenciales inválidas."
        }
    },

    // Preparación para pruebas en red (docs/roadmap/consolidacion-y-hardening.md
    // no lo cubre, es infraestructura, no una fase) — sin esto, /login
    // queda abierto a fuerza bruta apenas es alcanzable desde internet.
    // Sin registro público (los usuarios se crean por invitación), el
    // límite es solo defensivo, no de abuso de cuota.
    TOO_MANY_LOGIN_ATTEMPTS: {
        statusCode: 429,
        response: {
            code: "AUTH_TOO_MANY_LOGIN_ATTEMPTS",
            message: "Demasiados intentos de inicio de sesión. Probá de nuevo en unos minutos."
        }
    },
    TOO_MANY_PASSWORD_CODE_ATTEMPTS: {
        statusCode: 429,
        response: {
            code: "AUTH_TOO_MANY_PASSWORD_CODE_ATTEMPTS",
            message: "Se realizaron demasiadas solicitudes. Inténtalo más tarde."
        }
    },

    ACCESS_TOKEN_MISSING: {
        statusCode: 401,
        response: { code: "AUTH_ACCESS_TOKEN_MISSING", message: "Access Token requerido." }
    },

    ACCESS_TOKEN_INVALID: {
        statusCode: 401,
        response: { code: "AUTH_ACCESS_TOKEN_INVALID",message: "Access Token inválido." }
    },

    ACCESS_TOKEN_EXPIRED: {
        statusCode: 401,
        response: { code: "AUTH_ACCESS_TOKEN_EXPIRED", message: "Access Token expirado." }
    },

    REFRESH_TOKEN_MISSING: {
        statusCode: 401,
        response: { code: "AUTH_REFRESH_TOKEN_MISSING", message: "Refresh Token requerido." }
    },

    REFRESH_TOKEN_INVALID: {
        statusCode: 401,
        response: { code: "AUTH_REFRESH_TOKEN_INVALID", message: "Refresh Token inválido." }
    },

    REFRESH_TOKEN_EXPIRED: {
        statusCode: 401,
        response: { code: "AUTH_REFRESH_TOKEN_EXPIRED", message: "La sesión expiró." }
    },


    IDENTITY_NOT_VERIFIED: {
        statusCode: 401,
        response: {
            code: "AUTH_IDENTITY_NOT_VERIFIED",
            message: "La identidad no pudo ser verificada."
        }
    },

    SIGNED_URL_INVALID_OR_EXPIRED: {
        statusCode: 401,
        response: {
            code: "AUTH_SIGNED_URL_INVALID_OR_EXPIRED",
            message: "El enlace venció o no es válido. Volvé a pedir el archivo."
        }
    },

    USER_INVITATION_ALREADY_EXISTS: {
        statusCode: 409,
        response: {
            code: "USER_INVITATION_ALREADY_EXISTS",
            message: "Ya existe una invitación pendiente para este usuario."
        }
    },
    USER_INVITATION_INVALID: {
        statusCode: 410,
        response: {
            code: "USER_INVITATION_INVALID",
            message: "La invitación no es válida."
        }
    },

    USER_INVITATION_EXPIRED: {
        statusCode: 410,
        response: {
            code: "USER_INVITATION_EXPIRED",
            message: "La invitación expiró."
        }
    },

    USER_INVITATION_USED: {
        statusCode: 410,
        response: {
            code: "USER_INVITATION_USED",
            message: "La invitación ya fue utilizada."
        }
    },

    PASSWORD_CURRENT_INVALID: {
        statusCode: 401,
        response: {
            code: "AUTH_PASSWORD_CURRENT_INVALID",
            message: "La contraseña actual no es correcta."
        }
    },

    PASSWORD_CODE_INVALID: {
        statusCode: 400,
        response: {
            code: "AUTH_PASSWORD_CODE_INVALID",
            message: "El código no es válido, venció o alcanzó el límite de intentos."
        }
    },

    PASSWORD_CODE_RATE_LIMITED: {
        statusCode: 429,
        response: {
            code: "AUTH_PASSWORD_CODE_RATE_LIMITED",
            message: "Espera un minuto antes de solicitar otro código."
        }
    },

    PASSWORD_CODE_DELIVERY_FAILED: {
        statusCode: 503,
        response: {
            code: "AUTH_PASSWORD_CODE_DELIVERY_FAILED",
            message: "No se pudo enviar el código. Inténtalo más tarde."
        }
    }

} satisfies Record<string, ErrorFormat>;
