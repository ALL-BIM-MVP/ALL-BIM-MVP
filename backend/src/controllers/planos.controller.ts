import fs from "node:fs/promises";
import type { Request, Response } from "express";
import { AppError } from "../models/errors/app-error.js";
import { AUTH_ERRORS } from "../models/errors/auth.errors.js";
import { COMMON_ERRORS } from "../models/errors/common.errors.js";
import { FILE_ERRORS } from "../models/errors/files.errors.js";
import { PLANOS_ERRORS } from "../models/errors/planos.errors.js";
import {
    CreatePlanosFolderBodySchema, ImportPlanosBodySchema, PlanosFileParamSchema,
    PlanosFolderParamSchema, PlanosProjectParamSchema, RenamePlanosFolderBodySchema,
    SavePlanosHighlightBodySchema,
} from "../schemas/planos.schema.js";
import {
    createPlanosFolderService, deletePlanosFolderService, importPlanosFileService,
    listPlanosFilesService, listPlanosFoldersService, renamePlanosFolderService,
    savePlanosHighlightService,
} from "../services/planos.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const requireUser = (req: Request) => {
    if (!req.user) throw new AppError(AUTH_ERRORS.IDENTITY_NOT_VERIFIED);
    return req.user;
};

export const listPlanosFoldersController = asyncHandler(async (req: Request, res: Response) => {
    const params = PlanosProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    res.status(200).json(await listPlanosFoldersService(requireUser(req), params.data));
});

export const createPlanosFolderController = asyncHandler(async (req: Request, res: Response) => {
    const params = PlanosProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    const body = CreatePlanosFolderBodySchema.safeParse(req.body);
    if (!body.success) throw new AppError(PLANOS_ERRORS.INVALID_FOLDER_NAME);
    res.status(201).json(await createPlanosFolderService(requireUser(req), params.data, body.data));
});

export const deletePlanosFolderController = asyncHandler(async (req: Request, res: Response) => {
    const params = PlanosFolderParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(PLANOS_ERRORS.FOLDER_NOT_FOUND);
    await deletePlanosFolderService(requireUser(req), params.data);
    res.status(204).send();
});

export const renamePlanosFolderController = asyncHandler(async (req: Request, res: Response) => {
    const params = PlanosFolderParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(PLANOS_ERRORS.FOLDER_NOT_FOUND);
    const body = RenamePlanosFolderBodySchema.safeParse(req.body);
    if (!body.success) throw new AppError(PLANOS_ERRORS.INVALID_FOLDER_NAME);
    res.status(200).json(await renamePlanosFolderService(requireUser(req), params.data, body.data));
});

export const listPlanosFilesController = asyncHandler(async (req: Request, res: Response) => {
    const params = PlanosProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    res.status(200).json(await listPlanosFilesService(requireUser(req), params.data));
});

export const importPlanosFileController = asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw new AppError(FILE_ERRORS.FILE_NOT_PROVIDED);
    const params = PlanosProjectParamSchema.safeParse(req.params);
    if (!params.success) {
        await fs.rm(req.file.path, { force: true });
        throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    }
    const body = ImportPlanosBodySchema.safeParse(req.body);
    if (!body.success) {
        await fs.rm(req.file.path, { force: true });
        throw new AppError(PLANOS_ERRORS.INVALID_FOLDER);
    }
    res.status(201).json(await importPlanosFileService(requireUser(req), params.data, body.data, req.file));
});

export const savePlanosHighlightController = asyncHandler(async (req: Request, res: Response) => {
    const params = PlanosFileParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    const body = SavePlanosHighlightBodySchema.safeParse(req.body);
    if (!body.success) throw new AppError(COMMON_ERRORS.INVALID_REQUEST_DATA);
    res.status(200).json(await savePlanosHighlightService(requireUser(req), params.data, body.data.highlight));
});
