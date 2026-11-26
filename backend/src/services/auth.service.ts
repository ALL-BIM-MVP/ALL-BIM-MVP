import crypto from 'crypto';
import bcrypt from 'bcrypt';
import pool from "../db/database.js";
import type { Tokens, AuthPayload, ValidateResponse, AuthResponse, InvitationResponse } from '../models/auth.models.js';
import { verifyRefreshToken } from '../utils/jwt.js';
import type { InvitationRequest, LoginRequest, RegisterRequest } from '../schemas/auth.schema.js';
import { sendInvitation } from '../utils/resend.js';
import type { UserLayout } from '../models/users.models.js';
import { toProfilePictureUrl } from '../models/users.models.js';
import { createSession } from './session.service.js';
import { AUTH_ERRORS } from '../models/errors/auth.errors.js';
import { USER_ERRORS } from '../models/errors/user.errors.js';
import { AppError } from '../models/errors/app-error.js';

export const loginService = async ({email, password} : LoginRequest) : Promise<AuthResponse> => {
    const client = await pool.connect();
    let transactionFinished = false;
    try {
        await client.query("BEGIN");
        const result = await client.query(
            `SELECT * FROM users WHERE email = $1 FOR UPDATE`,
            [email],
        );

        const user = result.rows[0];
        if (!user) {
            await client.query("ROLLBACK");
            transactionFinished = true;
            throw new AppError(AUTH_ERRORS.LOGIN_FAILED);
        }

        const isValid: boolean = await bcrypt.compare(password, user.password_hash);
        if (!isValid) {
            await client.query("ROLLBACK");
            transactionFinished = true;
            throw new AppError(AUTH_ERRORS.LOGIN_FAILED);
        }

        // Se revisan DESPUÉS de validar la contraseña a propósito — así no
        // se le confirma a un atacante que el email existe/está
        // desactivado/eliminado antes de probar si conoce la contraseña.
        if (user.is_deleted) {
            await client.query("ROLLBACK");
            transactionFinished = true;
            throw new AppError(USER_ERRORS.USER_DELETED);
        }
        if (!user.active) {
            await client.query("ROLLBACK");
            transactionFinished = true;
            throw new AppError(USER_ERRORS.USER_INACTIVE);
        }

        const payload: AuthPayload = {
            role_id: user.role_id,
            user_id: user.user_id,
            email: user.email,
        };
        const tokens = await createSession(payload, client);
        await client.query("COMMIT");
        transactionFinished = true;

        return {
            ...tokens,
            rol_id: user.role_id,
            user: {
                id: user.user_id,
                name: user.name,
                last_name: user.last_name,
                correo: user.email,
                // Evita el round-trip a GET /users/me justo después de
                // loguearse (Fase 1, ver docs/roadmap-modulos-y-permisos.md).
                profile_picture_url: toProfilePictureUrl(user.profile_picture_path),
            },
        };
    } catch (error) {
        if (!transactionFinished) await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

export const refreshSessionService = async (refreshToken: string) : Promise<Tokens> => {
    const decoded = verifyRefreshToken(refreshToken);
    if (!decoded) {
        throw new AppError(AUTH_ERRORS.REFRESH_TOKEN_INVALID);
    }
    
    const tokenHash = crypto.createHash("sha256").update(refreshToken).digest("hex");
    const client = await pool.connect();
    let transactionFinished = false;
    try {
        await client.query("BEGIN");
        const userQuery = await client.query<AuthPayload & { active: boolean; is_deleted: boolean }>(
            `SELECT user_id, role_id, email, active, is_deleted
             FROM users
             WHERE user_id = $1
             FOR UPDATE`,
            [decoded.user_id],
        );
        const user = userQuery.rows[0];
        if (!user) throw new AppError(AUTH_ERRORS.REFRESH_TOKEN_INVALID);

        const tokenQuery = await client.query<{ refresh_token_id: number; active: boolean; expires_at: Date }>(
            `SELECT refresh_token_id, active, expires_at
             FROM refresh_tokens
             WHERE token_hash = $1 AND user_id = $2
             LIMIT 1
             FOR UPDATE`,
            [tokenHash, decoded.user_id],
        );
        const dbToken = tokenQuery.rows[0];
        if (!dbToken || !dbToken.active) throw new AppError(AUTH_ERRORS.REFRESH_TOKEN_INVALID);
        if (new Date(dbToken.expires_at) < new Date()) throw new AppError(AUTH_ERRORS.REFRESH_TOKEN_EXPIRED);
        if (!user.active || user.is_deleted) throw new AppError(AUTH_ERRORS.IDENTITY_NOT_VERIFIED);

        await client.query(
            `UPDATE refresh_tokens SET active = false WHERE refresh_token_id = $1`,
            [dbToken.refresh_token_id],
        );
        const payload: AuthPayload = {
            user_id: user.user_id,
            role_id: user.role_id,
            email: user.email,
        };
        const tokens = await createSession(payload, client);
        await client.query("COMMIT");
        transactionFinished = true;
        return tokens;
    } catch (error) {
        if (!transactionFinished) await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

export const logoutService = async (refreshToken: string): Promise<void> => {
    const tokenHash = crypto.createHash("sha256").update(refreshToken).digest("hex");

    await pool.query(
        `UPDATE refresh_tokens 
            SET active = false WHERE token_hash = $1`,
        [tokenHash]
    );
};

