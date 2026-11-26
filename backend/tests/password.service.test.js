import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import pool from "../dist/db/database.js";
import { hashToken } from "../dist/utils/hashing.js";

process.env.RESEND_API_KEY ||= "re_test_password_flow";
process.env.RESEND_EMAIL ||= "no-reply@example.test";
process.env.JWT_SECRET ||= "test-password-jwt-secret";
process.env.JWT_REFRESH_SECRET ||= "test-password-refresh-secret";

const sentCodes = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (_url, options) => {
    const message = JSON.parse(options.body);
    const code = message.html.match(/font-size: 32px[^>]*>(\d{6})<\/p>/)?.[1];
    if (!code) throw new Error("El correo de prueba no incluyó un código de seis dígitos.");
    sentCodes.push({ email: message.to, code });
    return new Response(JSON.stringify({ id: `test-${randomUUID()}` }), {
        status: 200,
        headers: { "content-type": "application/json" },
    });
};

const {
    confirmPasswordChangeService,
    confirmPasswordResetService,
    requestPasswordChangeCodeService,
    requestPasswordResetCodeService,
} = await import("../dist/services/password.service.js");
const { loginService, refreshSessionService } = await import("../dist/services/auth.service.js");
const { createSession } = await import("../dist/services/session.service.js");

const createUser = async (t) => {
    const email = `password-test-${randomUUID()}@example.test`;
    const passwordHash = await bcrypt.hash("CurrentPass123", 10);
    const result = await pool.query(
        `INSERT INTO users (name, email, password_hash, role_id)
         VALUES ('[test] contraseña', $1, $2, 4)
         RETURNING user_id`,
        [email, passwordHash],
    );
    const userId = result.rows[0].user_id;
    t.after(() => pool.query(`DELETE FROM users WHERE user_id = $1`, [userId]));
    return { userId, email };
};

const wrongCodeFor = (code) => code === "000000" ? "000001" : "000000";

const isPasswordCodeError = (error) =>
    error?.response?.code === "AUTH_PASSWORD_CODE_INVALID";

after(async () => {
    globalThis.fetch = originalFetch;
    await pool.end();
});

test("recuperación cambia la contraseña, consume el código y revoca sesiones", async (t) => {
    sentCodes.length = 0;
    const { userId, email } = await createUser(t);
    const refreshTokenHash = hashToken(randomUUID());
    await pool.query(
        `INSERT INTO refresh_tokens (token_hash, created_at, expires_at, user_id)
         VALUES ($1, NOW(), NOW() + INTERVAL '1 day', $2)`,
        [refreshTokenHash, userId],
    );

    await requestPasswordResetCodeService(email);
    const code = sentCodes.at(-1)?.code;
    assert.match(code, /^\d{6}$/);

    await confirmPasswordResetService({ email, code, new_password: "NewPassword123" });

    const user = await pool.query(
        `SELECT password_hash FROM users WHERE user_id = $1`,
        [userId],
    );
    assert.equal(await bcrypt.compare("NewPassword123", user.rows[0].password_hash), true);

    const session = await pool.query(
        `SELECT active FROM refresh_tokens WHERE token_hash = $1`,
        [refreshTokenHash],
    );
    assert.equal(session.rows[0].active, false);

    await assert.rejects(
        confirmPasswordResetService({ email, code, new_password: "AnotherPassword123" }),
        isPasswordCodeError,
    );
});

test("login y refresh concurrentes no dejan sesiones activas después de recuperar la contraseña", async (t) => {
    sentCodes.length = 0;
    const { userId, email } = await createUser(t);
    const session = await createSession({ user_id: userId, role_id: 4, email });

    await requestPasswordResetCodeService(email);
    const code = sentCodes.at(-1)?.code;

    const results = await Promise.allSettled([
        confirmPasswordResetService({ email, code, new_password: "ResetPassword123" }),
        loginService({ email, password: "CurrentPass123" }),
        refreshSessionService(session.refresh_token),
    ]);
    assert.equal(results[0].status, "fulfilled");

    const activeSessions = await pool.query(
        `SELECT COUNT(*)::INT AS count
         FROM refresh_tokens
         WHERE user_id = $1 AND active = true`,
        [userId],
    );
    assert.equal(activeSessions.rows[0].count, 0);
});

test("el código vence a los diez minutos y un correo desconocido no recibe correo", async (t) => {
    sentCodes.length = 0;
    const { userId, email } = await createUser(t);

    await requestPasswordResetCodeService(email);
    const code = sentCodes.at(-1)?.code;
    const expiry = await pool.query(
        `SELECT EXTRACT(EPOCH FROM (expires_at - created_at))::INT AS ttl_seconds
         FROM password_verification_codes
         WHERE user_id = $1 AND purpose = 'password_reset'`,
        [userId],
    );
    assert.equal(expiry.rows[0].ttl_seconds, 600);

    await pool.query(
        `UPDATE password_verification_codes
         SET created_at = NOW() - INTERVAL '11 minutes',
             expires_at = NOW() - INTERVAL '1 minute'
         WHERE user_id = $1 AND purpose = 'password_reset'`,
        [userId],
    );
    await assert.rejects(
        confirmPasswordResetService({ email, code, new_password: "NewPassword123" }),
        isPasswordCodeError,
    );

    await requestPasswordResetCodeService(`unknown-${randomUUID()}@example.test`);
    assert.equal(sentCodes.length, 1);
});

test("el tercer código incorrecto consume el desafío y reenviar invalida el anterior", async (t) => {
    sentCodes.length = 0;
    const { email } = await createUser(t);

    await requestPasswordResetCodeService(email);
    const firstCode = sentCodes.at(-1)?.code;
    const wrongCode = wrongCodeFor(firstCode);

    for (let attempt = 0; attempt < 3; attempt += 1) {
        await assert.rejects(
            confirmPasswordResetService({ email, code: wrongCode, new_password: "NewPassword123" }),
            isPasswordCodeError,
        );
    }

    await assert.rejects(
        confirmPasswordResetService({ email, code: firstCode, new_password: "NewPassword123" }),
        isPasswordCodeError,
    );

    await pool.query(
        `UPDATE password_verification_codes
         SET created_at = NOW() - INTERVAL '61 seconds'
         WHERE user_id = (SELECT user_id FROM users WHERE email = $1)
           AND purpose = 'password_reset'`,
        [email],
    );
    await requestPasswordResetCodeService(email);
    const replacementCode = sentCodes.at(-1)?.code;
    assert.notEqual(replacementCode, firstCode);

    await assert.rejects(
        confirmPasswordResetService({ email, code: firstCode, new_password: "NewPassword123" }),
        isPasswordCodeError,
    );
    await confirmPasswordResetService({ email, code: replacementCode, new_password: "NewPassword123" });
});

test("cambio autenticado exige contraseña actual y luego código de correo", async (t) => {
    sentCodes.length = 0;
    const { userId, email } = await createUser(t);

    await assert.rejects(
        requestPasswordChangeCodeService(userId, "WrongCurrentPass"),
        (error) => error?.response?.code === "AUTH_PASSWORD_CURRENT_INVALID",
    );
    assert.equal(sentCodes.length, 0);

    await requestPasswordChangeCodeService(userId, "CurrentPass123");
    const code = sentCodes.at(-1)?.code;
    await assert.rejects(
        confirmPasswordResetService({ email, code, new_password: "ChangedPassword123" }),
        isPasswordCodeError,
    );
    await confirmPasswordChangeService(userId, { code, new_password: "ChangedPassword123" });

    const user = await pool.query(
        `SELECT password_hash FROM users WHERE user_id = $1`,
        [userId],
    );
    assert.equal(await bcrypt.compare("ChangedPassword123", user.rows[0].password_hash), true);
});

test("el límite de solicitudes impide reenviar más de cinco códigos por hora", async (t) => {
    sentCodes.length = 0;
    const { email } = await createUser(t);

    for (let request = 0; request < 5; request += 1) {
        if (request > 0) {
            await pool.query(
                `UPDATE password_verification_codes
                 SET created_at = NOW() - INTERVAL '61 seconds'
                 WHERE user_id = (SELECT user_id FROM users WHERE email = $1)
                   AND purpose = 'password_reset'`,
                [email],
            );
        }
        await requestPasswordResetCodeService(email);
    }
    assert.equal(sentCodes.length, 5);

    await pool.query(
        `UPDATE password_verification_codes
         SET created_at = NOW() - INTERVAL '61 seconds'
         WHERE user_id = (SELECT user_id FROM users WHERE email = $1)
           AND purpose = 'password_reset'`,
        [email],
    );
    await requestPasswordResetCodeService(email);
    assert.equal(sentCodes.length, 5);
});
