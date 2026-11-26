import { test } from "node:test";
import assert from "node:assert/strict";
import { LoginSchema, RegisterSchema } from "../dist/schemas/auth.schema.js";
import {
    ConfirmPasswordChangeSchema, ConfirmPasswordResetSchema,
    RequestPasswordChangeSchema, RequestPasswordResetSchema,
} from "../dist/schemas/password.schema.js";

test("las contraseñas nuevas requieren 8 caracteres, pero login acepta cuentas existentes", () => {
    const registration = {
        name: "Test",
        token: "00000000-0000-4000-8000-000000000000",
    };

    assert.equal(RegisterSchema.safeParse({ ...registration, password: "1234567" }).success, false);
    assert.equal(RegisterSchema.safeParse({ ...registration, password: "12345678" }).success, true);
    assert.equal(LoginSchema.safeParse({ email: "test@example.com", password: "1234567" }).success, true);
});

test("los flujos de contraseña validan correo, código de seis dígitos y mínimo de 8 caracteres", () => {
    assert.equal(RequestPasswordResetSchema.safeParse({ email: "test@example.com" }).success, true);
    assert.equal(RequestPasswordChangeSchema.safeParse({ current_password: "old" }).success, true);
    assert.equal(ConfirmPasswordResetSchema.safeParse({
        email: "test@example.com", code: "012345", new_password: "12345678",
    }).success, true);
    assert.equal(ConfirmPasswordChangeSchema.safeParse({
        code: "12345x", new_password: "12345678",
    }).success, false);
    assert.equal(ConfirmPasswordChangeSchema.safeParse({
        code: "123456", new_password: "1234567",
    }).success, false);
});
