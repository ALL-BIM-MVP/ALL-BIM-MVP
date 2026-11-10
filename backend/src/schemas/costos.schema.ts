import z from "zod";

const ContractCodeSchema = z.string().trim().min(1).max(120);

export const CostsProjectParamSchema = z.object({
    projectId: z.coerce.number().int().positive(),
});

export const CostsConsolidationParamSchema = CostsProjectParamSchema.extend({
    consolidationId: z.coerce.number().int().positive(),
});

export const CostsIfcFilesQuerySchema = z.object({
    file_ids: z.string().min(1).max(1000),
});

const CostsMetradoRuleSchema = z.object({
    partida: z.string().trim().min(1).max(120),
    property_set: z.string().trim().min(1).max(255),
    property_name: z.string().trim().min(1).max(255),
}).strict();

export const SaveCostsMetradoRulesBodySchema = z.object({
    rules: z.array(CostsMetradoRuleSchema).max(500),
}).strict();

export const SaveCostsBudgetBodySchema = z.object({
    contract_code: ContractCodeSchema,
    rows: z.array(z.array(z.string().max(500)).length(8)).min(1).max(5000),
}).strict();

const CostsVprSnapshotRowSchema = z.object({
    fileId: z.number().int().positive().nullable(),
    globalId: z.string().max(64),
    partida: z.string().max(120),
}).passthrough();

const CostsConsolidationPayloadSchema = z.record(z.string(), z.unknown()).superRefine((payload, context) => {
    for (const key of ["currentVprRows", "previousVprRows"]) {
        if (!(key in payload)) continue;
        const rows = z.array(CostsVprSnapshotRowSchema).max(100_000).safeParse(payload[key]);
        if (!rows.success) {
            context.addIssue({
                code: "custom",
                path: [key],
                message: `${key} debe contener filas VPR válidas.`,
            });
        }
    }
});

export const SaveCostsConsolidationBodySchema = z.object({
    contract_code: ContractCodeSchema,
    cutoff_date: z.string().date(),
    budget_id: z.number().int().positive(),
    payload: CostsConsolidationPayloadSchema,
}).strict();

export const ReopenCostsConsolidationBodySchema = z.object({
    reason: z.string().trim().min(5).max(1000),
}).strict();

export type CostsProjectParam = z.infer<typeof CostsProjectParamSchema>;
export type CostsConsolidationParam = z.infer<typeof CostsConsolidationParamSchema>;
export type SaveCostsMetradoRulesBody = z.infer<typeof SaveCostsMetradoRulesBodySchema>;
export type SaveCostsBudgetBody = z.infer<typeof SaveCostsBudgetBodySchema>;
export type SaveCostsConsolidationBody = z.infer<typeof SaveCostsConsolidationBodySchema>;
export type ReopenCostsConsolidationBody = z.infer<typeof ReopenCostsConsolidationBodySchema>;
