import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlanosName } from "../dist/services/planos-naming.js";
import { PlanosFolderSchema, PlanosHighlightSchema } from "../dist/schemas/planos.schema.js";

test("extrae zona, nivel y número del nombre de plano estándar", () => {
    assert.deepEqual(
        parsePlanosName("CUS ET2 EIS ELE DRW 3A N04 2600.pdf"),
        { zone: "3A", level: "N04", drawingNumber: "2600" },
    );
});

test("acepta separadores mixtos sin diferenciar mayúsculas", () => {
    assert.deepEqual(
        parsePlanosName("cus_et2-eis.ele drw 3b n12 0042.pdf"),
        { zone: "3B", level: "N12", drawingNumber: "0042" },
    );
});

test("deja sin clasificar nombres que no respetan el estándar", () => {
    assert.deepEqual(
        parsePlanosName("Plano exterior PEX.pdf"),
        { zone: null, level: null, drawingNumber: null },
    );
});

test("solo permite las carpetas manuales disponibles", () => {
    assert.equal(PlanosFolderSchema.safeParse("fabricacion").success, true);
    assert.equal(PlanosFolderSchema.safeParse("pex").success, false);
});

test("valida que el recuadro de ubicación quede dentro del plano", () => {
    assert.equal(PlanosHighlightSchema.safeParse({ x: 0, y: 0, width: 1, height: 1 }).success, true);
    assert.equal(PlanosHighlightSchema.safeParse({ x: 0.8, y: 0, width: 0.3, height: 0.2 }).success, false);
    assert.equal(PlanosHighlightSchema.safeParse({ x: 0.1, y: 0.1, width: 0, height: 0.2 }).success, false);
});
