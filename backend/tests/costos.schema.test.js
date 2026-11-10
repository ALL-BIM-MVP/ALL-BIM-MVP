import { test } from "node:test";
import assert from "node:assert/strict";
import {
    CostsIfcFilesQuerySchema, SaveCostsBudgetBodySchema,
    SaveCostsConsolidationBodySchema, ReopenCostsConsolidationBodySchema,
} from "../dist/schemas/costos.schema.js";

test("acepta filas de presupuesto A-H sin encabezados", () => {
    const result = SaveCostsBudgetBodySchema.safeParse({
        contract_code: "C421-00_ASA",
        rows: [["C421-0001", "1", "Trabajo", "m2", "10", "25.50", "", "BIM"]],
    });
    assert.equal(result.success, true);
});

test("rechaza presupuesto que no trae exactamente ocho columnas por fila", () => {
    const result = SaveCostsBudgetBodySchema.safeParse({
        contract_code: "C421-00_ASA",
        rows: [["C421-0001", "1", "Trabajo", "m2", "10", "25.50", "BIM"]],
    });
    assert.equal(result.success, false);
});

test("valida la fecha de corte y el identificador del presupuesto", () => {
    const valid = SaveCostsConsolidationBodySchema.safeParse({
        contract_code: "C421-00_ASA",
        cutoff_date: "2026-07-22",
        budget_id: 10,
        payload: { rows: [] },
    });
    const invalid = SaveCostsConsolidationBodySchema.safeParse({
        contract_code: "C421-00_ASA",
        cutoff_date: "2026-02-30",
        budget_id: 10,
        payload: {},
    });
    assert.equal(valid.success, true);
    assert.equal(invalid.success, false);
});

test("limita el query de IFC a una lista explícita", () => {
    assert.equal(CostsIfcFilesQuerySchema.safeParse({ file_ids: "12,13" }).success, true);
    assert.equal(CostsIfcFilesQuerySchema.safeParse({ file_ids: "" }).success, false);
});

test("exige motivo para reabrir un cierre", () => {
    assert.equal(ReopenCostsConsolidationBodySchema.safeParse({ reason: "Corrección de protocolo" }).success, true);
    assert.equal(ReopenCostsConsolidationBodySchema.safeParse({ reason: "no" }).success, false);
});
