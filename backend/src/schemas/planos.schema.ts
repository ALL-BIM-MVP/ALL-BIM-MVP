import z from "zod";

export const PlanosProjectParamSchema = z.object({
    projectId: z.coerce.number().int().positive(),
});

export const PlanosFileParamSchema = PlanosProjectParamSchema.extend({
    fileId: z.coerce.number().int().positive(),
});

export const PlanosFolderParamSchema = PlanosProjectParamSchema.extend({
    folderId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
});

export const PlanosFolderSchema = z.string().trim().min(1).max(100);
export const PlanosFolderSourceSchema = z.enum(["all_bim", "acc_autodesk"]);

export const ImportPlanosBodySchema = z.object({
    folder: PlanosFolderSchema,
}).strict();

export const CreatePlanosFolderBodySchema = z.object({
    name: PlanosFolderSchema,
    source: PlanosFolderSourceSchema.default("all_bim"),
    parentId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).nullable().optional(),
}).strict();

export const RenamePlanosFolderBodySchema = z.object({
    name: PlanosFolderSchema,
}).strict();

export const PlanosHighlightSchema = z.object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().gt(0).max(1),
    height: z.number().gt(0).max(1),
}).strict().refine((rect) => rect.x + rect.width <= 1 && rect.y + rect.height <= 1);

export const SavePlanosHighlightBodySchema = z.object({
    highlight: PlanosHighlightSchema.nullable(),
}).strict();

export type PlanosProjectParam = z.infer<typeof PlanosProjectParamSchema>;
export type PlanosFileParam = z.infer<typeof PlanosFileParamSchema>;
export type PlanosFolderParam = z.infer<typeof PlanosFolderParamSchema>;
export type ImportPlanosBody = z.infer<typeof ImportPlanosBodySchema>;
export type CreatePlanosFolderBody = z.infer<typeof CreatePlanosFolderBodySchema>;
export type RenamePlanosFolderBody = z.infer<typeof RenamePlanosFolderBodySchema>;
export type PlanosHighlight = z.infer<typeof PlanosHighlightSchema>;
export type SavePlanosHighlightBody = z.infer<typeof SavePlanosHighlightBodySchema>;
