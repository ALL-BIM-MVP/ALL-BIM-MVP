import { test } from "node:test";
import assert from "node:assert/strict";
import { SaveProductionExecutionsBodySchema } from "../dist/schemas/produccion.schema.js";

const validBody = {
    elements: [{
        elementId: 1530303,
        globalId: "3yg22vFvb6yvTZCSSqyYpG",
        groupIndex: 1,
        parameterPrefix: "ALB",
        fechaInicio: "20260512",
        fechaFin: "20260626",
    }],
};

test("acepta fechas reales en AAAAMMDD y ordenadas", () => {
    assert.equal(SaveProductionExecutionsBodySchema.safeParse(validBody).success, true);
});

test("rechaza fechas que no existen en el calendario", () => {
    const result = SaveProductionExecutionsBodySchema.safeParse({
        elements: [{
            ...validBody.elements[0],
            fechaInicio: "20260230",
            fechaFin: "20260301",
        }],
    });
    assert.equal(result.success, false);
});

test("rechaza una fecha fin anterior a la fecha inicio", () => {
    const result = SaveProductionExecutionsBodySchema.safeParse({
        elements: [{
            ...validBody.elements[0],
            fechaInicio: "20260626",
            fechaFin: "20260512",
        }],
    });
    assert.equal(result.success, false);
});

test("permite varios grupos del mismo elemento y rechaza el grupo duplicado", () => {
    const anotherGroup = {
        ...validBody.elements[0],
        groupIndex: 2,
        parameterPrefix: "CSRT",
        fechaInicio: "20260512",
        fechaFin: "20260626",
    };
    assert.equal(
        SaveProductionExecutionsBodySchema.safeParse({ elements: [...validBody.elements, anotherGroup] }).success,
        true,
    );
    const result = SaveProductionExecutionsBodySchema.safeParse({
        elements: [...validBody.elements, ...validBody.elements],
    });
    assert.equal(result.success, false);
});

test("acepta prefijo variable y grupo de partida hasta 7", () => {
    const result = SaveProductionExecutionsBodySchema.safeParse({
        elements: [{
            ...validBody.elements[0],
            groupIndex: 7,
            parameterPrefix: "CSRT",
        }],
    });
    assert.equal(result.success, true);
});
