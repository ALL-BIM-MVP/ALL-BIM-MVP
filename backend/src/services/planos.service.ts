import fs from "node:fs/promises";
import path from "node:path";
import pool from "../db/database.js";
import { AppError } from "../models/errors/app-error.js";
import { FILE_ERRORS } from "../models/errors/files.errors.js";
import { PLANOS_ERRORS } from "../models/errors/planos.errors.js";
import type { DecodedToken } from "../models/auth.models.js";
import type {
    CreatePlanosFolderBody, ImportPlanosBody, PlanosFileParam, PlanosFolderParam,
    PlanosHighlight, PlanosProjectParam, RenamePlanosFolderBody,
} from "../schemas/planos.schema.js";
import { assertModulePermission } from "./project-access.service.js";
import { computeChecksum } from "./files.service.js";
import { parsePlanosName } from "./planos-naming.js";

const PLANOS_MODULE_CODE = "planos";

interface PlanosFile {
    file_id: string;
    project_id: number;
    name: string;
    file_size: string;
    uploaded_at: string;
    folder: ImportPlanosBody["folder"];
    folder_name: string;
    folder_source: "all_bim" | "acc_autodesk";
    zone: string | null;
    level: string | null;
    drawing_number: string | null;
    highlight: PlanosHighlight | null;
    uploaded_by: number;
}

interface PlanosFolder {
    id: string;
    name: string;
    slug: string;
    source: "all_bim" | "acc_autodesk";
    parent_slug: string | null;
    is_default: boolean;
    plan_count: number;
}

const DEFAULT_PLANOS_FOLDERS = [
    { name: "Fabricación", slug: "fabricacion", sortOrder: 10 },
    { name: "Construcción", slug: "construccion", sortOrder: 20 },
    { name: "Valorización", slug: "valorizacion", sortOrder: 30 },
] as const;

const slugifyFolderName = (name: string): string => {
    const slug = name
        .trim()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return slug || `carpeta-${Date.now()}`;
};

const ensureDefaultPlanosFolders = async (projectId: number): Promise<void> => {
    for (const folder of DEFAULT_PLANOS_FOLDERS) {
        await pool.query(
            `INSERT INTO planos_folders (project_id, name, slug, source, parent_slug, is_default, sort_order)
             VALUES ($1, $2, $3, 'all_bim', NULL, TRUE, $4)
             ON CONFLICT (project_id, slug) DO NOTHING`,
            [projectId, folder.name, folder.slug, folder.sortOrder],
        );
    }
};

const getUniqueFolderSlug = async (
    projectId: number,
    name: string,
    currentSlug?: string,
): Promise<string> => {
    const base = slugifyFolderName(name);
    let candidate = base;
    let suffix = 2;
    while (true) {
        const result = await pool.query(
            `SELECT 1 FROM planos_folders
             WHERE project_id = $1 AND slug = $2 AND ($3::TEXT IS NULL OR slug <> $3)`,
            [projectId, candidate, currentSlug ?? null],
        );
        if (!result.rowCount) return candidate;
        candidate = `${base}-${suffix}`;
        suffix += 1;
    }
};

export const listPlanosFoldersService = async (
    user: DecodedToken, { projectId }: PlanosProjectParam,
): Promise<PlanosFolder[]> => {
    await assertModulePermission(projectId, user.user_id, PLANOS_MODULE_CODE, "view");
    await ensureDefaultPlanosFolders(projectId);
    const result = await pool.query<PlanosFolder>(
        `SELECT f.slug AS id, f.name, f.slug, f.source, f.parent_slug, f.is_default,
            COUNT(d.file_id)::INT AS plan_count
        FROM planos_folders f
        LEFT JOIN planos_documents d
            ON d.project_id = f.project_id AND d.folder = f.slug
        WHERE f.project_id = $1
        GROUP BY f.project_id, f.slug, f.name, f.is_default, f.sort_order
        ORDER BY f.sort_order, f.name`,
        [projectId],
    );
    return result.rows;
};

export const createPlanosFolderService = async (
    user: DecodedToken,
    { projectId }: PlanosProjectParam,
    { name, source, parentId }: CreatePlanosFolderBody,
): Promise<PlanosFolder> => {
    await assertModulePermission(projectId, user.user_id, PLANOS_MODULE_CODE, "upload");
    await ensureDefaultPlanosFolders(projectId);
    const trimmedName = name.trim();
    const parentSlug = parentId ?? null;
    if (parentSlug) {
        const parent = await pool.query<{ source: "all_bim" | "acc_autodesk" }>(
            `SELECT source FROM planos_folders WHERE project_id = $1 AND slug = $2`,
            [projectId, parentSlug],
        );
        if (!parent.rowCount) throw new AppError(PLANOS_ERRORS.FOLDER_PARENT_NOT_FOUND);
        if (parent.rows[0]!.source !== source) throw new AppError(PLANOS_ERRORS.FOLDER_SOURCE_MISMATCH);
    }
    const slug = await getUniqueFolderSlug(projectId, trimmedName);
    const duplicate = await pool.query(
        `SELECT 1 FROM planos_folders
         WHERE project_id = $1 AND source = $2
           AND COALESCE(parent_slug, '') = COALESCE($3, '')
           AND lower(name) = lower($4)`,
        [projectId, source, parentSlug, trimmedName],
    );
    if (duplicate.rowCount) throw new AppError(PLANOS_ERRORS.FOLDER_ALREADY_EXISTS);
    const result = await pool.query<PlanosFolder>(
        `INSERT INTO planos_folders (project_id, name, slug, source, parent_slug, is_default, sort_order)
         VALUES ($1, $2, $3, $4, $5, FALSE,
            COALESCE((SELECT MAX(sort_order) + 10 FROM planos_folders WHERE project_id = $1), 100))
         RETURNING slug AS id, name, slug, source, parent_slug, is_default, 0::INT AS plan_count`,
        [projectId, trimmedName, slug, source, parentSlug],
    );
    return result.rows[0]!;
};

export const renamePlanosFolderService = async (
    user: DecodedToken,
    { projectId, folderId }: PlanosFolderParam,
    { name }: RenamePlanosFolderBody,
): Promise<PlanosFolder> => {
    await assertModulePermission(projectId, user.user_id, PLANOS_MODULE_CODE, "upload");
    const trimmedName = name.trim();
    const folder = await pool.query<{ slug: string; source: "all_bim" | "acc_autodesk"; parent_slug: string | null }>(
        `SELECT slug, source, parent_slug FROM planos_folders WHERE project_id = $1 AND slug = $2`,
        [projectId, folderId],
    );
    const current = folder.rows[0];
    if (!current) throw new AppError(PLANOS_ERRORS.FOLDER_NOT_FOUND);
    const duplicate = await pool.query(
        `SELECT 1 FROM planos_folders
         WHERE project_id = $1 AND source = $2
           AND COALESCE(parent_slug, '') = COALESCE($3, '')
           AND lower(name) = lower($4) AND slug <> $5`,
        [projectId, current.source, current.parent_slug, trimmedName, folderId],
    );
    if (duplicate.rowCount) throw new AppError(PLANOS_ERRORS.FOLDER_ALREADY_EXISTS);
    const newSlug = await getUniqueFolderSlug(projectId, trimmedName, folderId);
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query(
            `UPDATE planos_documents SET folder = $3 WHERE project_id = $1 AND folder = $2`,
            [projectId, folderId, newSlug],
        );
        await client.query(
            `UPDATE planos_folders SET parent_slug = $3 WHERE project_id = $1 AND parent_slug = $2`,
            [projectId, folderId, newSlug],
        );
        const updated = await client.query<PlanosFolder>(
            `UPDATE planos_folders
             SET name = $3, slug = $4
             WHERE project_id = $1 AND slug = $2
             RETURNING slug AS id, name, slug, source, parent_slug, is_default,
                 (SELECT COUNT(*)::INT FROM planos_documents d WHERE d.project_id = $1 AND d.folder = $4) AS plan_count`,
            [projectId, folderId, trimmedName, newSlug],
        );
        await client.query("COMMIT");
        if (!updated.rows[0]) throw new AppError(PLANOS_ERRORS.FOLDER_NOT_FOUND);
        return updated.rows[0];
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

export const deletePlanosFolderService = async (
    user: DecodedToken,
    { projectId, folderId }: PlanosFolderParam,
): Promise<void> => {
    await assertModulePermission(projectId, user.user_id, PLANOS_MODULE_CODE, "delete");
    const count = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::TEXT AS count FROM planos_documents WHERE project_id = $1 AND folder = $2`,
        [projectId, folderId],
    );
    const children = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::TEXT AS count FROM planos_folders WHERE project_id = $1 AND parent_slug = $2`,
        [projectId, folderId],
    );
    if (Number(count.rows[0]?.count ?? 0) > 0 || Number(children.rows[0]?.count ?? 0) > 0) {
        throw new AppError(PLANOS_ERRORS.FOLDER_NOT_EMPTY);
    }
    const deleted = await pool.query(
        `DELETE FROM planos_folders WHERE project_id = $1 AND slug = $2 RETURNING slug`,
        [projectId, folderId],
    );
    if (!deleted.rowCount) throw new AppError(PLANOS_ERRORS.FOLDER_NOT_FOUND);
};

const isPdfFile = async (file: Express.Multer.File): Promise<boolean> => {
    if (path.extname(file.originalname).toLowerCase() !== ".pdf") return false;
    const handle = await fs.open(file.path, "r");
    try {
        const header = Buffer.alloc(5);
        const { bytesRead } = await handle.read(header, 0, header.length, 0);
        return bytesRead === header.length && header.toString("ascii") === "%PDF-";
    } finally {
        await handle.close();
    }
};

export const listPlanosFilesService = async (
    user: DecodedToken, { projectId }: PlanosProjectParam,
): Promise<PlanosFile[]> => {
    await assertModulePermission(projectId, user.user_id, PLANOS_MODULE_CODE, "view");
    await ensureDefaultPlanosFolders(projectId);
    const result = await pool.query<PlanosFile>(
        `SELECT d.file_id, d.project_id, f.name, f.file_size::TEXT, f.uploaded_at,
            d.folder, pf.name AS folder_name, pf.source AS folder_source, d.zone, d.level, d.drawing_number,
            d.highlight, f.uploaded_by
        FROM planos_documents d
        INNER JOIN files f ON f.file_id = d.file_id
        INNER JOIN planos_folders pf ON pf.project_id = d.project_id AND pf.slug = d.folder
        WHERE d.project_id = $1
        ORDER BY f.name`,
        [projectId],
    );
    return result.rows;
};

export const importPlanosFileService = async (
    user: DecodedToken,
    { projectId }: PlanosProjectParam,
    { folder }: ImportPlanosBody,
    file: Express.Multer.File,
): Promise<PlanosFile> => {
    try {
        await assertModulePermission(projectId, user.user_id, PLANOS_MODULE_CODE, "upload");
        await ensureDefaultPlanosFolders(projectId);
        if (!await isPdfFile(file)) throw new AppError(PLANOS_ERRORS.INVALID_PDF);

        const checksum = await computeChecksum(file.path);
        const metadata = parsePlanosName(file.originalname);
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            const folderResult = await client.query(
                `SELECT 1 FROM planos_folders WHERE project_id = $1 AND slug = $2`,
                [projectId, folder],
            );
            if (!folderResult.rowCount) throw new AppError(PLANOS_ERRORS.INVALID_FOLDER);
            const inserted = await client.query<{ file_id: string }>(
                `INSERT INTO files (
                    project_id, module_id, file_type, name, file_path, file_size,
                    checksum, mime_type, uploaded_by
                )
                SELECT $1, module_id, 'pdf', $2, $3, $4, $5, 'application/pdf', $6
                FROM modules WHERE code = $7
                RETURNING file_id`,
                [projectId, file.originalname, file.path, file.size, checksum, user.user_id, PLANOS_MODULE_CODE],
            );
            const fileId = inserted.rows[0]?.file_id;
            if (!fileId) throw new AppError(FILE_ERRORS.FILE_UPLOAD_FAILED);

            await client.query(
                `INSERT INTO planos_documents (
                    file_id, project_id, folder, zone, level, drawing_number
                ) VALUES ($1, $2, $3, $4, $5, $6)`,
                [fileId, projectId, folder, metadata.zone, metadata.level, metadata.drawingNumber],
            );
            const saved = await client.query<PlanosFile>(
                `SELECT d.file_id, d.project_id, f.name, f.file_size::TEXT, f.uploaded_at,
                    d.folder, pf.name AS folder_name, pf.source AS folder_source, d.zone, d.level, d.drawing_number,
                    d.highlight, f.uploaded_by
                FROM planos_documents d
                INNER JOIN files f ON f.file_id = d.file_id
                INNER JOIN planos_folders pf ON pf.project_id = d.project_id AND pf.slug = d.folder
                WHERE d.file_id = $1`,
                [fileId],
            );
            const plan = saved.rows[0];
            if (!plan) throw new AppError(FILE_ERRORS.FILE_UPLOAD_FAILED);
            await client.query("COMMIT");
            return plan;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        await fs.rm(file.path, { force: true });
        throw error;
    }
};

export const savePlanosHighlightService = async (
    user: DecodedToken,
    { projectId, fileId }: PlanosFileParam,
    highlight: PlanosHighlight | null,
): Promise<{ file_id: string; highlight: PlanosHighlight | null }> => {
    await assertModulePermission(projectId, user.user_id, PLANOS_MODULE_CODE, "process");
    const result = await pool.query<{ file_id: string; highlight: PlanosHighlight | null }>(
        `UPDATE planos_documents d
        SET highlight = $3::JSONB
        FROM files f
        WHERE d.file_id = $1 AND d.project_id = $2
            AND f.file_id = d.file_id AND f.file_type = 'pdf'
        RETURNING d.file_id, d.highlight`,
        [fileId, projectId, highlight === null ? null : JSON.stringify(highlight)],
    );
    const saved = result.rows[0];
    if (!saved) throw new AppError(PLANOS_ERRORS.FILE_NOT_FOUND);
    return saved;
};
