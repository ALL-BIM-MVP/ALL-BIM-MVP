import type { Request, Response } from "express";
import { AppError } from "../models/errors/app-error.js";
import { AUTH_ERRORS } from "../models/errors/auth.errors.js";
import { COMMON_ERRORS } from "../models/errors/common.errors.js";
import { IfcProductionParamSchema, SaveProductionExecutionsBodySchema } from "../schemas/produccion.schema.js";
import {
    listPendingProductionElementsService, listProductionExecutionsService, saveProductionExecutionsService,
} from "../services/produccion.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const listPendingProductionElementsController = asyncHandler(
    async (req: Request, res: Response): Promise<void> => {
        if (!req.user) throw new AppError(AUTH_ERRORS.IDENTITY_NOT_VERIFIED);
        const params = IfcProductionParamSchema.safeParse(req.params);
        if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
        res.status(200).json(await listPendingProductionElementsService(req.user, params.data));
    },
);

export const saveProductionExecutionsController = asyncHandler(
    async (req: Request, res: Response): Promise<void> => {
        if (!req.user) throw new AppError(AUTH_ERRORS.IDENTITY_NOT_VERIFIED);
        const params = IfcProductionParamSchema.safeParse(req.params);
        if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
        const body = SaveProductionExecutionsBodySchema.safeParse(req.body);
        if (!body.success) throw new AppError(COMMON_ERRORS.INVALID_REQUEST_DATA);
        res.status(200).json(await saveProductionExecutionsService(req.user, params.data, body.data));
    },
);

export const listProductionExecutionsController = asyncHandler(
    async (req: Request, res: Response): Promise<void> => {
        if (!req.user) throw new AppError(AUTH_ERRORS.IDENTITY_NOT_VERIFIED);
        const params = IfcProductionParamSchema.safeParse(req.params);
        if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
        res.status(200).json(await listProductionExecutionsService(req.user, params.data));
    },
);
