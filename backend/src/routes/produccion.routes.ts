import { Router } from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import {
    listPendingProductionElementsController,
    listProductionExecutionsController,
    saveProductionExecutionsController,
} from "../controllers/produccion.controller.js";

const router = Router();

router.get("/:ifcFileId/produccion/pending", requireAuth, listPendingProductionElementsController);
router.post("/:ifcFileId/produccion/executions", requireAuth, saveProductionExecutionsController);
router.get("/:ifcFileId/produccion/executions", requireAuth, listProductionExecutionsController);

export default router;
