import express, { Router } from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import {
    closeCostsConsolidationController,
    getCostsConsolidationController,
    getCostsIfcElementsController,
    listCostsBudgetsController,
    listCostsConsolidationsController,
    listCostsIfcFilesController,
    listCostsMetradoRulesController,
    reopenCostsConsolidationController,
    saveCostsBudgetController,
    saveCostsConsolidationController,
    saveCostsMetradoRulesController,
} from "../controllers/costos.controller.js";

const router = Router();
const costsJsonParser = express.json({ limit: "20mb" });

router.get("/:projectId/costos/budgets", requireAuth, listCostsBudgetsController);
router.post("/:projectId/costos/budgets", requireAuth, costsJsonParser, saveCostsBudgetController);
router.get("/:projectId/costos/ifc-files", requireAuth, listCostsIfcFilesController);
router.get("/:projectId/costos/metrado-rules", requireAuth, listCostsMetradoRulesController);
router.put("/:projectId/costos/metrado-rules", requireAuth, costsJsonParser, saveCostsMetradoRulesController);
router.get("/:projectId/costos/ifc-elements", requireAuth, getCostsIfcElementsController);
router.get("/:projectId/costos/consolidaciones", requireAuth, listCostsConsolidationsController);
router.post("/:projectId/costos/consolidaciones", requireAuth, costsJsonParser, saveCostsConsolidationController);
router.get("/:projectId/costos/consolidaciones/:consolidationId", requireAuth, getCostsConsolidationController);
router.post("/:projectId/costos/consolidaciones/:consolidationId/close", requireAuth, costsJsonParser, closeCostsConsolidationController);
router.post("/:projectId/costos/consolidaciones/:consolidationId/reopen", requireAuth, costsJsonParser, reopenCostsConsolidationController);

export default router;
