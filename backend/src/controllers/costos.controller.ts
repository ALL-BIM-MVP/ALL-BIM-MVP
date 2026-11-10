import type { Request, Response } from "express";
import { AppError } from "../models/errors/app-error.js";
import { AUTH_ERRORS } from "../models/errors/auth.errors.js";
import { COMMON_ERRORS } from "../models/errors/common.errors.js";
import {
    CostsConsolidationParamSchema, CostsIfcFilesQuerySchema, CostsProjectParamSchema,
    ReopenCostsConsolidationBodySchema, SaveCostsBudgetBodySchema, SaveCostsConsolidationBodySchema,
    SaveCostsMetradoRulesBodySchema,
} from "../schemas/costos.schema.js";
import {
    closeCostsConsolidationService, getCostsConsolidationService, getCostsIfcElementsService,
    listCostsBudgetsService, listCostsConsolidationsService, listCostsIfcFilesService,
    listCostsMetradoRulesService, reopenCostsConsolidationService, saveCostsBudgetService,
    saveCostsConsolidationService, saveCostsMetradoRulesService,
} from "../services/costos.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const requireUser = (req: Request) => {
    if (!req.user) throw new AppError(AUTH_ERRORS.IDENTITY_NOT_VERIFIED);
    return req.user;
};

export const listCostsBudgetsController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    res.status(200).json(await listCostsBudgetsService(requireUser(req), params.data));
});

export const saveCostsBudgetController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    const body = SaveCostsBudgetBodySchema.safeParse(req.body);
    if (!body.success) throw new AppError(COMMON_ERRORS.INVALID_REQUEST_DATA);
    res.status(201).json(await saveCostsBudgetService(requireUser(req), params.data, body.data));
});

export const listCostsIfcFilesController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    res.status(200).json(await listCostsIfcFilesService(requireUser(req), params.data));
});

export const listCostsMetradoRulesController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    res.status(200).json(await listCostsMetradoRulesService(requireUser(req), params.data));
});

export const saveCostsMetradoRulesController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    const body = SaveCostsMetradoRulesBodySchema.safeParse(req.body);
    if (!body.success) throw new AppError(COMMON_ERRORS.INVALID_REQUEST_DATA);
    res.status(200).json(await saveCostsMetradoRulesService(requireUser(req), params.data, body.data));
});

export const getCostsIfcElementsController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    const query = CostsIfcFilesQuerySchema.safeParse(req.query);
    if (!query.success) throw new AppError(COMMON_ERRORS.INVALID_REQUEST_DATA);
    const fileIds = query.data.file_ids.split(",").map(Number);
    if (fileIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
        throw new AppError(COMMON_ERRORS.INVALID_REQUEST_DATA);
    }
    res.status(200).json(await getCostsIfcElementsService(requireUser(req), params.data, fileIds));
});

export const listCostsConsolidationsController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    res.status(200).json(await listCostsConsolidationsService(requireUser(req), params.data));
});

export const getCostsConsolidationController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsConsolidationParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    res.status(200).json(await getCostsConsolidationService(requireUser(req), params.data));
});

export const saveCostsConsolidationController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsProjectParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    const body = SaveCostsConsolidationBodySchema.safeParse(req.body);
    if (!body.success) throw new AppError(COMMON_ERRORS.INVALID_REQUEST_DATA);
    res.status(200).json(await saveCostsConsolidationService(requireUser(req), params.data, body.data));
});

export const closeCostsConsolidationController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsConsolidationParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    res.status(200).json(await closeCostsConsolidationService(requireUser(req), params.data));
});

export const reopenCostsConsolidationController = asyncHandler(async (req: Request, res: Response) => {
    const params = CostsConsolidationParamSchema.safeParse(req.params);
    if (!params.success) throw new AppError(COMMON_ERRORS.INVALID_ID_PARAM);
    const body = ReopenCostsConsolidationBodySchema.safeParse(req.body);
    if (!body.success) throw new AppError(COMMON_ERRORS.INVALID_REQUEST_DATA);
    res.status(200).json(await reopenCostsConsolidationService(requireUser(req), params.data, body.data));
});
