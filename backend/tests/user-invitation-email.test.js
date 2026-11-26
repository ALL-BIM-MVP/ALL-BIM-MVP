import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pool from "../dist/db/database.js";

process.env.RESEND_API_KEY = "re_test_invitation_delivery";
process.env.RESEND_EMAIL = "no-reply@example.test";
process.env.DOMAIN_FRONT = "https://example.test";

const originalFetch = globalThis.fetch;
let responseStatus = 200;
let responseBody = { id: "test-invitation-email" };
globalThis.fetch = async () => new Response(JSON.stringify(responseBody), {
    status: responseStatus,
    headers: { "content-type": "application/json" },
});

const { createInvitationService } = await import("../dist/services/user-invitations.service.js");

after(async () => {
    globalThis.fetch = originalFetch;
    await pool.end();
});

test("un error de Resend elimina la invitación pendiente y devuelve un error explícito", async (t) => {
    const email = `invitation-failure-${randomUUID()}@example.test`;
    t.after(() => pool.query(`DELETE FROM user_invitations WHERE email = $1`, [email]));

    responseStatus = 422;
    responseBody = {
        name: "validation_error",
        statusCode: 422,
        message: "The from address is not verified.",
    };

    await assert.rejects(
        createInvitationService({ role_id: 4, email }),
        (error) => error?.response?.code === "INVITATION_EMAIL_DELIVERY_FAILED",
    );

    const invitations = await pool.query(
        `SELECT invitation_id FROM user_invitations WHERE email = $1`,
        [email],
    );
    assert.equal(invitations.rowCount, 0);
});

test("un envío aceptado por Resend conserva la invitación y devuelve el enlace", async (t) => {
    const email = `invitation-success-${randomUUID()}@example.test`;
    t.after(() => pool.query(`DELETE FROM user_invitations WHERE email = $1`, [email]));

    responseStatus = 200;
    responseBody = { id: "test-invitation-email" };

    const invitation = await createInvitationService({ role_id: 4, email });

    assert.match(invitation.link, /^https:\/\/example\.test\/register\?token=/);
    const invitations = await pool.query(
        `SELECT invitation_id FROM user_invitations WHERE email = $1`,
        [email],
    );
    assert.equal(invitations.rowCount, 1);
});
