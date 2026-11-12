import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";

const { default: pool } = await import("../dist/db/database.js");
const { reopenCostsConsolidationService } = await import("../dist/services/costos.service.js");

const asUser = (userId) => ({ user_id: userId, role_id: 4, email: "test@example.test" });
const codeOf = (expected) => (error) => error?.response?.code === expected;

test("reabrir requiere configure: Editor es rechazado y Administrador puede", async () => {
    const originalQuery = pool.query;
    const originalConnect = pool.connect;
    let activeUserId;
    let transactionQueries = [];

    pool.query = async (sql, params = []) => {
        if (sql.includes("SELECT module_id, is_active FROM modules")) {
            return { rows: [{ module_id: 1, is_active: true }], rowCount: 1 };
        }
        if (sql.includes("(p.owner_id = $2) AS is_owner")) {
            activeUserId = params[1];
            return { rows: [{ is_owner: false, project_member_id: 7, is_admin: false }], rowCount: 1 };
        }
        if (sql.includes("SELECT mr.module_role_id, mr.name, mp.code")) {
            const permission = activeUserId === 10 ? "process" : "configure";
            return { rows: [{ module_role_id: 2, name: "test", code: permission }], rowCount: 1 };
        }
        if (sql.includes("SELECT code FROM module_permissions")) {
            return { rows: ["view", "process", "configure"].map((code) => ({ code })), rowCount: 3 };
        }
        throw new Error(`Consulta no esperada en prueba: ${sql}`);
    };

    pool.connect = async () => ({
        query: async (sql) => {
            transactionQueries.push(sql);
            if (sql.includes("SELECT consolidation_id, status FROM costs_consolidations")) {
                return { rows: [{ consolidation_id: "5", status: "closed" }], rowCount: 1 };
            }
            return { rows: [], rowCount: 1 };
        },
        release: () => {},
    });

    try {
        const params = { projectId: 1, consolidationId: 5 };
        await assert.rejects(
            reopenCostsConsolidationService(asUser(10), params, { reason: "Corrección de prueba" }),
            codeOf("INSUFFICIENT_PERMISSIONS"),
        );
        assert.equal(transactionQueries.length, 0, "la solicitud denegada no inicia una transacción");

        const reopened = await reopenCostsConsolidationService(
            asUser(11), params, { reason: "Corrección de prueba" },
        );
        assert.equal(reopened.status, "open");
        assert.ok(transactionQueries.some((sql) => sql.includes("INSERT INTO costs_consolidation_events")));
    } finally {
        pool.query = originalQuery;
        pool.connect = originalConnect;
        await pool.end();
    }
});
