import type { ErrorFormat } from "./app-error.js";


export const INVITATION_ERRRORS = {
    
    INVITATION_INVALID: {
        statusCode: 410,
        response: { 
            code: "AUTH_INVALID_INVITATION", 
            message: "La invitación es inválida, expiró o ya fue utilizada." 
        } 
    },
    INVITATION_EMAIL_DELIVERY_FAILED: {
        statusCode: 503,
        response: {
            code: "INVITATION_EMAIL_DELIVERY_FAILED",
            message: "No se pudo enviar la invitación. Inténtalo más tarde.",
        },
    },

} satisfies Record<string, ErrorFormat>;