import z from "zod";

const isValidCalendarDate = (value: string): boolean => {
    if (!/^\d{8}$/.test(value)) return false;

    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(4, 6));
    const day = Number(value.slice(6, 8));
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);

    return year > 0
        && date.getUTCFullYear() === year
        && date.getUTCMonth() === month - 1
        && date.getUTCDate() === day;
};

const ProductionDateSchema = z.string()
    .regex(/^\d{8}$/, "La fecha debe tener el formato AAAAMMDD.")
    .refine(isValidCalendarDate, "La fecha no existe en el calendario.");

const ProductionPrefixSchema = z.string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[A-Za-z0-9_-]+$/, "El prefijo del parámetro no es válido.");

export const IfcProductionParamSchema = z.object({
    ifcFileId: z.coerce.number().int().positive(),
});

export type IfcProductionParam = z.infer<typeof IfcProductionParamSchema>;

const ProductionExecutionSchema = z.object({
    elementId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    globalId: z.string().trim().min(1).max(64),
    groupIndex: z.number().int().min(1).max(7),
    parameterPrefix: ProductionPrefixSchema,
    fechaInicio: ProductionDateSchema,
    fechaFin: ProductionDateSchema,
}).strict().refine(
    ({ fechaInicio, fechaFin }) => fechaInicio <= fechaFin,
    { message: "La fecha de inicio debe ser igual o anterior a la fecha fin." }
);

export const SaveProductionExecutionsBodySchema = z.object({
    elements: z.array(ProductionExecutionSchema).min(1).max(5000),
}).strict().superRefine(({ elements }, context) => {
    const elementGroups = new Set<string>();
    elements.forEach((element, index) => {
        const key = `${element.globalId}:${element.groupIndex}`;
        if (elementGroups.has(key)) {
            context.addIssue({
                code: "custom",
                path: ["elements", index, "groupIndex"],
                message: "La combinación de GlobalId y grupo de partida no puede repetirse.",
            });
        }
        elementGroups.add(key);
    });
});

export type SaveProductionExecutionsBody = z.infer<typeof SaveProductionExecutionsBodySchema>;
