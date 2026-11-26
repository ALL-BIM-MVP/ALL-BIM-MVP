import bcrypt from "bcrypt";
import { randomInt } from "node:crypto";
import pool from "../db/database.js";
import { AppError } from "../models/errors/app-error.js";
import { AUTH_ERRORS } from "../models/errors/auth.errors.js";
import { PASSWORD_CODE_MAX_ATTEMPTS, PASSWORD_CODE_MAX_REQUESTS_PER_HOUR, PASSWORD_CODE_RESEND_COOLDOWN_SECONDS, PASSWORD_CODE_TTL_MINUTES } from "../constants/password.js";
import type { ConfirmPasswordChange, ConfirmPasswordReset } from "../schemas/password.schema.js";
import { sendPasswordVerificationCode } from "../utils/resend.js";

type PasswordCodePurpose = "password_reset" | "password_change";

const requestPasswordCode = async (
    userId: number,
    email: string,
    purpose: PasswordCodePurpose,
): Promise<boolean> => {
    await pool.query(
        `DELETE FROM password_verification_codes
         WHERE expires_at < NOW() - INTERVAL '1 day'`,
    );

    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const codeHash = await bcrypt.hash(code, 10);
    const result = await pool.query(
        `INSERT INTO password_verification_codes (
            user_id, purpose, code_hash, created_at, expires_at, attempt_count,
            request_count, request_window_started_at, consumed_at
        )
        VALUES ($1, $2, $3, NOW(), NOW() + ($6 * INTERVAL '1 minute'), 0, 1, NOW(), NULL)
        ON CONFLICT (user_id, purpose) DO UPDATE SET
            code_hash = EXCLUDED.code_hash,
            created_at = NOW(),
            expires_at = EXCLUDED.expires_at,
            attempt_count = 0,
            request_count = CASE
                WHEN password_verification_codes.request_window_started_at <= NOW() - INTERVAL '1 hour'
                    THEN 1
                ELSE password_verification_codes.request_count + 1
            END,
            request_window_started_at = CASE
                WHEN password_verification_codes.request_window_started_at <= NOW() - INTERVAL '1 hour'
                    THEN NOW()
                ELSE password_verification_codes.request_window_started_at
            END,
            consumed_at = NULL
        WHERE (
            password_verification_codes.request_window_started_at <= NOW() - INTERVAL '1 hour'
            OR password_verification_codes.request_count < $4
        )
        AND password_verification_codes.created_at <= NOW() - ($5 * INTERVAL '1 second')
        RETURNING user_id`,
        [
            userId,
            purpose,
            codeHash,
            PASSWORD_CODE_MAX_REQUESTS_PER_HOUR,
            PASSWORD_CODE_RESEND_COOLDOWN_SECONDS,
            PASSWORD_CODE_TTL_MINUTES,
        ],
    );
    if (!result.rowCount) return false;

    try {
        await sendPasswordVerificationCode(email, code, purpose);
    } catch {
        await pool.query(
            `UPDATE password_verification_codes
             SET consumed_at = NOW()
             WHERE user_id = $1 AND purpose = $2 AND code_hash = $3 AND consumed_at IS NULL`,
            [userId, purpose, codeHash],
        );
        throw new AppError(AUTH_ERRORS.PASSWORD_CODE_DELIVERY_FAILED);
    }

    return true;
};

export const requestPasswordResetCodeService = async (email: string): Promise<void> => {
    const result = await pool.query<{ user_id: number; email: string }>(
        `SELECT user_id, email
         FROM users
         WHERE LOWER(email) = LOWER($1) AND active = true AND is_deleted = false`,
        [email],
    );
    const user = result.rows[0];
    if (!user) return;

    await requestPasswordCode(user.user_id, user.email, "password_reset");
};

export const requestPasswordChangeCodeService = async (
    userId: number,
    currentPassword: string,
): Promise<void> => {
    const result = await pool.query<{ email: string; password_hash: string }>(
        `SELECT email, password_hash
         FROM users
         WHERE user_id = $1 AND active = true AND is_deleted = false`,
        [userId],
    );
    const user = result.rows[0];
    if (!user || !await bcrypt.compare(currentPassword, user.password_hash)) {
        throw new AppError(AUTH_ERRORS.PASSWORD_CURRENT_INVALID);
    }

    const sent = await requestPasswordCode(userId, user.email, "password_change");
    if (!sent) throw new AppError(AUTH_ERRORS.PASSWORD_CODE_RATE_LIMITED);
};

const updatePasswordWithCode = async (
    userId: number,
    purpose: PasswordCodePurpose,
    code: string,
    newPassword: string,
): Promise<void> => {
    const client = await pool.connect();
    let transactionFinished = false;

    try {
        await client.query("BEGIN");
        const user = await client.query(
            `SELECT user_id
             FROM users
             WHERE user_id = $1 AND active = true AND is_deleted = false
             FOR UPDATE`,
            [userId],
        );
        if (!user.rowCount) {
            await client.query("ROLLBACK");
            transactionFinished = true;
            throw new AppError(AUTH_ERRORS.PASSWORD_CODE_INVALID);
        }

        const challenge = await client.query<{ code_hash: string }>(
            `SELECT code_hash
             FROM password_verification_codes
             WHERE user_id = $1 AND purpose = $2
               AND consumed_at IS NULL AND expires_at > NOW()
               AND attempt_count < $3
             FOR UPDATE`,
            [userId, purpose, PASSWORD_CODE_MAX_ATTEMPTS],
        );
        const challengeRow = challenge.rows[0];
        if (!challengeRow) {
            await client.query("ROLLBACK");
            transactionFinished = true;
            throw new AppError(AUTH_ERRORS.PASSWORD_CODE_INVALID);
        }

        if (!await bcrypt.compare(code, challengeRow.code_hash)) {
            await client.query(
                `UPDATE password_verification_codes
                 SET attempt_count = attempt_count + 1,
                     consumed_at = CASE
                         WHEN attempt_count + 1 >= $3 THEN NOW()
                         ELSE consumed_at
                     END
                 WHERE user_id = $1 AND purpose = $2`,
                [userId, purpose, PASSWORD_CODE_MAX_ATTEMPTS],
            );
            await client.query("COMMIT");
            transactionFinished = true;
            throw new AppError(AUTH_ERRORS.PASSWORD_CODE_INVALID);
        }

        const passwordHash = await bcrypt.hash(newPassword, 10);
        await client.query(
            `UPDATE users SET password_hash = $2 WHERE user_id = $1`,
            [userId, passwordHash],
        );
        await client.query(
            `UPDATE refresh_tokens SET active = false WHERE user_id = $1 AND active = true`,
            [userId],
        );
        await client.query(
            `DELETE FROM password_verification_codes WHERE user_id = $1`,
            [userId],
        );
        await client.query("COMMIT");
        transactionFinished = true;
    } catch (error) {
        if (!transactionFinished) await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

export const confirmPasswordResetService = async ({
    email,
    code,
    new_password,
}: ConfirmPasswordReset): Promise<void> => {
    const result = await pool.query<{ user_id: number }>(
        `SELECT user_id
         FROM users
         WHERE LOWER(email) = LOWER($1) AND active = true AND is_deleted = false`,
        [email],
    );
    const user = result.rows[0];
    if (!user) throw new AppError(AUTH_ERRORS.PASSWORD_CODE_INVALID);

    await updatePasswordWithCode(user.user_id, "password_reset", code, new_password);
};

export const confirmPasswordChangeService = async (
    userId: number,
    { code, new_password }: ConfirmPasswordChange,
): Promise<void> => {
    await updatePasswordWithCode(userId, "password_change", code, new_password);
};
