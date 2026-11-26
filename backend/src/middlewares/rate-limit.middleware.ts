import rateLimit from "express-rate-limit";
import { AUTH_ERRORS } from "../models/errors/auth.errors.js";

// /auth/login limita solo intentos fallidos. Los endpoints de códigos
// limitan por IP; además, cada código tiene límites por usuario en el
// servicio. /refresh requiere un refresh_token válido.
export const loginRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (_req, res) => {
        res.status(AUTH_ERRORS.TOO_MANY_LOGIN_ATTEMPTS.statusCode).json(AUTH_ERRORS.TOO_MANY_LOGIN_ATTEMPTS.response);
    },
});

export const passwordRecoveryRequestRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
        res.status(AUTH_ERRORS.TOO_MANY_PASSWORD_CODE_ATTEMPTS.statusCode)
            .json(AUTH_ERRORS.TOO_MANY_PASSWORD_CODE_ATTEMPTS.response);
    },
});

export const passwordRecoveryConfirmRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
        res.status(AUTH_ERRORS.TOO_MANY_PASSWORD_CODE_ATTEMPTS.statusCode)
            .json(AUTH_ERRORS.TOO_MANY_PASSWORD_CODE_ATTEMPTS.response);
    },
});
