import { test } from "node:test";
import assert from "node:assert/strict";
import { serializeRequestForLog, serializeResponseForLog } from "../dist/utils/logger.js";

test("los logs de requests omiten query strings y cabeceras sensibles", () => {
    const request = {
        method: "GET",
        url: "/api/files/42/content?token=secret",
        headers: { authorization: "Bearer secret", cookie: "session=secret" },
    };

    assert.deepEqual(serializeRequestForLog(request), {
        method: "GET",
        url: "/api/files/42/content",
    });
    assert.deepEqual(serializeResponseForLog({
        statusCode: 200,
        headers: { "set-cookie": "session=secret" },
    }), { statusCode: 200 });
});
