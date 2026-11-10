import { Router } from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { uploadSingleFile } from "../middlewares/upload.midleware.js";
import {
    createPlanosFolderController, deletePlanosFolderController, importPlanosFileController,
    listPlanosFilesController, listPlanosFoldersController, renamePlanosFolderController,
    savePlanosHighlightController,
} from "../controllers/planos.controller.js";

const router = Router();

router.get("/:projectId/planos/folders", requireAuth, listPlanosFoldersController);
router.post("/:projectId/planos/folders", requireAuth, createPlanosFolderController);
router.delete("/:projectId/planos/folders/:folderId", requireAuth, deletePlanosFolderController);
router.patch("/:projectId/planos/folders/:folderId", requireAuth, renamePlanosFolderController);
router.get("/:projectId/planos/files", requireAuth, listPlanosFilesController);
router.post("/:projectId/planos/files", requireAuth, uploadSingleFile, importPlanosFileController);
router.patch("/:projectId/planos/files/:fileId/highlight", requireAuth, savePlanosHighlightController);

export default router;
