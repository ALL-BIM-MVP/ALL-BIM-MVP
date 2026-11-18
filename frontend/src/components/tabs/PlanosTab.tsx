import { appConfirm } from '../../context/AppDialogProvider';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, ArrowLeft, Check, ChevronDown, ChevronRight, Clock3, Cloud, Download, ExternalLink,
  FileText, Folder, FolderPlus, Grid2X2, Home, Layers, Link2, List, LoaderCircle, MapPin, Minus,
  Monitor, Pencil, Plus, RefreshCw, Search, Settings, Trash2, Unlink, Upload, X,
} from 'lucide-react';
import {
  PlanosDocument, PlanosFolder, PlanosFolderInfo, PlanosHighlight, projectService,
} from '../../services/project.service';

const FOLDERS: { id: PlanosFolder; label: string; color: string }[] = [
  { id: 'fabricacion', label: 'Fabricación', color: 'bg-amber-100 text-amber-800' },
  { id: 'construccion', label: 'Construcción', color: 'bg-sky-100 text-sky-800' },
  { id: 'valorizacion', label: 'Valorización', color: 'bg-emerald-100 text-emerald-800' },
];

const SECTORS = [
  { id: '5A', path: 'M86 34 H225 V86 H86 Z', labelX: 155, labelY: 60 },
  { id: '6C', path: 'M238 34 H264 V144 H238 Z', labelX: 251, labelY: 61 },
  { id: '6A', path: 'M276 34 H406 V86 H276 Z', labelX: 341, labelY: 60 },
  { id: '7X', path: 'M430 34 H500 V105 H430 Z', labelX: 465, labelY: 73 },
  { id: '5B', path: 'M70 111 H225 V160 H70 V151 H59 V135 H70 Z', labelX: 148, labelY: 140 },
  { id: '6B', path: 'M276 106 H320 V120 H334 V106 H364 V120 H421 V160 H276 Z', labelX: 349, labelY: 143 },
  { id: '3A', path: 'M145 184 H226 V280 H145 V251 H135 V205 H145 Z', labelX: 183, labelY: 235 },
  { id: '3B', path: 'M236 174 H264 V280 H236 Z', labelX: 250, labelY: 235 },
  { id: '4X', path: 'M280 184 H410 V205 H424 V265 H410 V280 H280 V251 H270 V210 H280 Z', labelX: 348, labelY: 235 },
  { id: '1X', path: 'M150 300 H226 V390 H215 V405 H170 V396 H150 V371 H135 V351 H150 V335 H135 V320 H150 Z', labelX: 185, labelY: 355 },
  { id: '2A', path: 'M245 300 H430 V350 H245 Z', labelX: 337, labelY: 329 },
  { id: '2B', path: 'M245 365 H420 V410 H245 V401 H235 V380 H245 Z', labelX: 330, labelY: 392 },
];

type PlanosFolderSource = 'all_bim' | 'acc_autodesk';
type PlanosFolderNode = PlanosFolderInfo & { children: PlanosFolderNode[] };

const buildFolderTree = (folders: PlanosFolderInfo[], source: PlanosFolderSource): PlanosFolderNode[] => {
  const nodes = new Map<string, PlanosFolderNode>();
  folders.filter((folder) => folder.source === source).forEach((folder) => {
    nodes.set(folder.id, { ...folder, children: [] });
  });
  const roots: PlanosFolderNode[] = [];
  nodes.forEach((node) => {
    const parent = node.parent_slug ? nodes.get(node.parent_slug) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  });
  const sortNodes = (items: PlanosFolderNode[]) => {
    items.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    items.forEach((item) => sortNodes(item.children));
  };
  sortNodes(roots);
  return roots;
};

type PlanosView = 'ubicacion' | 'biblioteca' | 'conectados';

type LocalEntryHandle = {
  kind: 'file' | 'directory';
  name: string;
  entries?: () => AsyncIterableIterator<[string, LocalEntryHandle]>;
  getFile?: () => Promise<File>;
};

type LocalDirectoryPicker = (options?: { mode?: 'read' | 'readwrite' }) => Promise<LocalEntryHandle>;

type DriveEntry = {
  name: string;
  handle: LocalEntryHandle;
};

type LocalPlan = {
  id: string;
  name: string;
  handle: LocalEntryHandle;
  folderId: string;
  folderPath: string;
  providerId: LocalProviderId;
};

type LocalFolderNode = {
  id: string;
  name: string;
  path: string;
  handle: LocalEntryHandle;
  children: LocalFolderNode[];
  files: LocalPlan[];
};

type LocalProviderId = 'google_drive_desktop' | 'onedrive_desktop' | 'acc_desktop' | 'computer';
type LocalConnectionState = {
  directory: LocalEntryHandle | null;
  path: LocalEntryHandle[];
  entries: DriveEntry[];
  loading: boolean;
  error: string;
  pdfUrl: string;
  pdfName: string;
  tree: LocalFolderNode | null;
};

const emptyLocalConnection = (): LocalConnectionState => ({
  directory: null,
  path: [],
  entries: [],
  loading: false,
  error: '',
  pdfUrl: '',
  pdfName: '',
  tree: null,
});

const localProviderLabel = (providerId: LocalProviderId): string => ({
  google_drive_desktop: 'Drive de escritorio',
  onedrive_desktop: 'OneDrive de escritorio',
  acc_desktop: 'ACC de escritorio',
  computer: 'Mi computadora',
}[providerId]);

const getErrorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

const formatSize = (bytes: string): string => {
  const size = Number(bytes);
  if (!Number.isFinite(size) || size < 0) return 'Tamaño no disponible';
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

const formatDate = (date: string): string =>
  new Intl.DateTimeFormat('es', { dateStyle: 'medium' }).format(new Date(date));

const PlanosTab: React.FC<{ projectId: number }> = ({ projectId }) => {
  const [documents, setDocuments] = useState<PlanosDocument[]>([]);
  const [folders, setFolders] = useState<PlanosFolderInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState<PlanosView>('ubicacion');
  const [folderFilter, setFolderFilter] = useState<PlanosFolder | 'todas'>('todas');
  const [search, setSearch] = useState('');
  const [libraryView, setLibraryView] = useState<'grid' | 'list'>('grid');
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(() => new Set());
  const [downloading, setDownloading] = useState(false);
  const [selectedZone, setSelectedZone] = useState<string | null>(null);
  const [selectedLevel, setSelectedLevel] = useState('');
  const [uploadFolder, setUploadFolder] = useState<PlanosFolder>('fabricacion');
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState('');
  const [folderMessage, setFolderMessage] = useState('');
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderSource, setNewFolderSource] = useState<'all_bim' | 'acc_autodesk'>('all_bim');
  const [newFolderParent, setNewFolderParent] = useState<string | null>(null);
  const [savingFolder, setSavingFolder] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState('');
  const [renamingFolder, setRenamingFolder] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [localConnections, setLocalConnections] = useState<Record<LocalProviderId, LocalConnectionState>>(() => ({
    google_drive_desktop: emptyLocalConnection(),
    onedrive_desktop: emptyLocalConnection(),
    acc_desktop: emptyLocalConnection(),
    computer: emptyLocalConnection(),
  }));
  const [activeLocalProvider, setActiveLocalProvider] = useState<LocalProviderId>('google_drive_desktop');
  const [activeDocument, setActiveDocument] = useState<PlanosDocument | null>(null);
  const [activeLocalPlan, setActiveLocalPlan] = useState<LocalPlan | null>(null);
  const [pdfUrl, setPdfUrl] = useState('');
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [drawing, setDrawing] = useState(false);
  const [draftHighlight, setDraftHighlight] = useState<PlanosHighlight | null>(null);
  const [savedHighlight, setSavedHighlight] = useState<PlanosHighlight | null>(null);
  const [savingHighlight, setSavingHighlight] = useState(false);
  const [highlightError, setHighlightError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const pdfSurfaceRef = useRef<HTMLDivElement>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const [mapScale, setMapScale] = useState(1);

  const refreshDocuments = async () => {
    setLoading(true);
    setError('');
    try {
      const [loadedFolders, loadedDocuments] = await Promise.all([
        projectService.getPlanosFolders(projectId),
        projectService.getPlanosDocuments(projectId),
      ]);
      setFolders(loadedFolders);
      setDocuments(loadedDocuments);
      setUploadFolder((current) => current || loadedFolders[0]?.id || '');
    } catch (loadError) {
      setError(getErrorMessage(loadError, 'No se pudo cargar la biblioteca de planos.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshDocuments();
  }, [projectId]);

  useEffect(() => {
    if (!activeDocument) {
      setPdfUrl('');
      return;
    }
    let objectUrl = '';
    let cancelled = false;
    setLoadingPdf(true);
    setPdfError('');
    void projectService.getFileContentBlob(activeDocument.file_id)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPdfUrl(objectUrl);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setPdfError(getErrorMessage(loadError, 'No se pudo abrir el PDF.'));
      })
      .finally(() => {
        if (!cancelled) setLoadingPdf(false);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activeDocument]);

  useEffect(() => {
    if (!activeDocument) return;
    setSavedHighlight(activeDocument.highlight);
    setDraftHighlight(activeDocument.highlight);
    setDrawing(false);
    setHighlightError('');
  }, [activeDocument]);

  useEffect(() => {
    if (!activeDocument) return;
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActiveDocument(null);
    };
    window.addEventListener('keydown', closeWithEscape);
    return () => window.removeEventListener('keydown', closeWithEscape);
  }, [activeDocument]);

  const levels = useMemo(
    () => Array.from(new Set(documents.map((document) => document.level).filter((level): level is string => Boolean(level))))
      .sort((a, b) => a.localeCompare(b, 'es', { numeric: true })),
    [documents],
  );

  useEffect(() => {
    if (!selectedLevel && levels.length > 0) setSelectedLevel(levels.includes('N04') ? 'N04' : levels[0]!);
    else if (selectedLevel && levels.length > 0 && !levels.includes(selectedLevel)) setSelectedLevel(levels[0]!);
  }, [levels, selectedLevel]);

  const visibleDocuments = useMemo(() => documents.filter((document) => {
    const matchesFolder = folderFilter === 'todas' || document.folder === folderFilter;
    const normalizedSearch = search.trim().toLocaleLowerCase();
    const matchesSearch = !normalizedSearch
      || `${document.name} ${document.zone ?? ''} ${document.level ?? ''} ${document.drawing_number ?? ''}`
        .toLocaleLowerCase().includes(normalizedSearch);
    return matchesFolder && matchesSearch;
  }), [documents, folderFilter, search]);

  const folderTrees = useMemo(() => ({
    all_bim: buildFolderTree(folders, 'all_bim'),
    acc_autodesk: buildFolderTree(folders, 'acc_autodesk'),
  }), [folders]);

  const externalPlans = useMemo(() => {
    const result: LocalPlan[] = [];
    const visit = (node: LocalFolderNode | null) => {
      if (!node) return;
      result.push(...node.files);
      node.children.forEach(visit);
    };
    Object.values(localConnections).forEach((connection) => visit(connection.tree));
    return result;
  }, [localConnections]);

  const visibleExternalPlans = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase();
    return externalPlans.filter((plan) => {
      const matchesFolder = folderFilter === 'todas' || plan.folderId === folderFilter;
      const matchesSearch = !normalizedSearch || `${plan.name} ${plan.folderPath}`.toLocaleLowerCase().includes(normalizedSearch);
      return matchesFolder && matchesSearch;
    });
  }, [externalPlans, folderFilter, search]);

  const locationDocuments = useMemo(() => documents.filter((document) =>
    selectedZone !== null
    && document.zone === selectedZone
    && document.level === selectedLevel
    && (folderFilter === 'todas' || document.folder === folderFilter)),
  [documents, selectedZone, selectedLevel, folderFilter]);

  const handleUpload = async (files: FileList | null) => {
    if (!files?.length || !uploadFolder) return;
    setUploading(true);
    setUploadMessage('');
    const failures: string[] = [];
    let uploadedCount = 0;
    for (const file of Array.from(files)) {
      try {
        const uploaded = await projectService.uploadPlanosDocument(projectId, file, uploadFolder);
        setDocuments((current) => [...current, uploaded].sort((a, b) => a.name.localeCompare(b.name)));
        uploadedCount += 1;
      } catch (uploadError) {
        failures.push(`${file.name}: ${getErrorMessage(uploadError, 'no se pudo importar')}`);
      }
    }
    setUploading(false);
    if (failures.length) {
      setUploadMessage(`${uploadedCount} importado(s). Errores: ${failures.join(' | ')}`);
    } else {
      setUploadMessage(`${uploadedCount} plano(s) importado(s) en ${folderLabel(uploadFolder)}.`);
    }
    if (inputRef.current) inputRef.current.value = '';
  };

  const scanLocalTree = async (providerId: LocalProviderId, directory: LocalEntryHandle, folderPath = ''): Promise<LocalFolderNode> => {
    const children: LocalFolderNode[] = [];
    const files: LocalPlan[] = [];
    if (directory.entries) {
      for await (const [name, handle] of directory.entries()) {
        const nextPath = folderPath ? `${folderPath}/${name}` : name;
        if (handle.kind === 'directory') {
          children.push(await scanLocalTree(providerId, handle, nextPath));
        } else if (handle.getFile && name.toLocaleLowerCase().endsWith('.pdf')) {
          files.push({
            id: `local:${providerId}:${nextPath}`,
            name,
            handle,
            folderId: `local-folder:${providerId}:${folderPath}`,
            folderPath,
            providerId,
          });
        }
      }
    }
    children.sort((left, right) => left.name.localeCompare(right.name, 'es'));
    files.sort((left, right) => left.name.localeCompare(right.name, 'es'));
    return { id: `local-folder:${providerId}:${folderPath}`, name: directory.name, path: folderPath, handle: directory, children, files };
  };

  const loadLocalDirectory = async (providerId: LocalProviderId, directory: LocalEntryHandle) => {
    if (!directory.entries) return;
    setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], loading: true, error: '' } }));
    try {
      const entries: DriveEntry[] = [];
      for await (const [name, handle] of directory.entries()) {
        if (handle.kind === 'directory' || (handle.kind === 'file' && name.toLocaleLowerCase().endsWith('.pdf'))) {
          entries.push({ name, handle });
        }
      }
      entries.sort((left, right) => {
        if (left.handle.kind !== right.handle.kind) return left.handle.kind === 'directory' ? -1 : 1;
        return left.name.localeCompare(right.name, 'es');
      });
      setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], entries } }));
    } catch (loadError) {
      setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], error: getErrorMessage(loadError, 'No se pudo leer la carpeta seleccionada.') } }));
    } finally {
      setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], loading: false } }));
    }
  };

  const connectLocalProvider = async (providerId: LocalProviderId) => {
    const picker = (window as Window & { showDirectoryPicker?: LocalDirectoryPicker }).showDirectoryPicker;
    if (!picker) {
      setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], error: 'Esta práctica requiere Google Chrome o Microsoft Edge actualizado.' } }));
      return;
    }
    try {
      const directory = await picker({ mode: 'read' });
      setActiveLocalProvider(providerId);
      setLocalConnections((current) => ({ ...current, [providerId]: { ...emptyLocalConnection(), directory, path: [directory], loading: true } }));
      await loadLocalDirectory(providerId, directory);
      const tree = await scanLocalTree(providerId, directory);
      setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], tree, loading: false } }));
    } catch (connectError) {
      if (connectError instanceof DOMException && connectError.name === 'AbortError') return;
      setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], error: getErrorMessage(connectError, 'No se pudo conectar la carpeta seleccionada.') } }));
    }
  };

  const disconnectLocalProvider = (providerId: LocalProviderId) => {
    const currentUrl = localConnections[providerId].pdfUrl;
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    setLocalConnections((current) => ({ ...current, [providerId]: emptyLocalConnection() }));
  };

  const openLocalFolder = async (providerId: LocalProviderId, entry: DriveEntry) => {
    const connection = localConnections[providerId];
    setActiveLocalProvider(providerId);
    setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], path: [...connection.path, entry.handle] } }));
    await loadLocalDirectory(providerId, entry.handle);
  };

  const openLocalPdf = async (providerId: LocalProviderId, entry: DriveEntry) => {
    if (!entry.handle.getFile) return;
    try {
      const file = await entry.handle.getFile();
      setActiveLocalProvider(providerId);
      const currentUrl = localConnections[providerId].pdfUrl;
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], pdfUrl: URL.createObjectURL(file), pdfName: entry.name } }));
    } catch (openError) {
      setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], error: getErrorMessage(openError, 'No se pudo abrir el PDF.') } }));
    }
  };

  const refreshLocalProvider = async (providerId: LocalProviderId) => {
    const connection = localConnections[providerId];
    const currentDirectory = connection.path[connection.path.length - 1];
    const rootDirectory = connection.path[0];
    if (!currentDirectory || !rootDirectory) return;
    await loadLocalDirectory(providerId, currentDirectory);
    try {
      const tree = await scanLocalTree(providerId, rootDirectory);
      setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], tree, error: '' } }));
    } catch (refreshError) {
      setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], error: getErrorMessage(refreshError, 'No se pudo actualizar la carpeta conectada.') } }));
    }
  };

  const toggleFileSelection = (fileId: string) => {
    setSelectedFileIds((current) => {
      const next = new Set(current);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
  };

  const handleDownload = async () => {
    const selected = visibleDocuments.filter((plan) => selectedFileIds.has(plan.file_id));
    const selectedExternal = visibleExternalPlans.filter((plan) => selectedFileIds.has(plan.id));
    const plansToDownload = selected.length ? selected : visibleDocuments;
    const externalToDownload = selectedExternal.length ? selectedExternal : visibleExternalPlans;
    if (!plansToDownload.length && !externalToDownload.length) {
      setUploadMessage('No hay planos disponibles para descargar en esta carpeta.');
      return;
    }
    setDownloading(true);
    setUploadMessage('Preparando descarga...');
    let downloaded = 0;
    for (const plan of plansToDownload) {
      try {
        const blob = await projectService.getFileContentBlob(plan.file_id);
        const url = URL.createObjectURL(blob);
        const anchor = window.document.createElement('a');
        anchor.href = url;
        anchor.download = plan.name;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        downloaded += 1;
      } catch {
        // Continúa con los demás planos si uno no está disponible.
      }
    }
    for (const plan of externalToDownload) {
      try {
        if (!plan.handle.getFile) continue;
        const file = await plan.handle.getFile();
        const url = URL.createObjectURL(file);
        const anchor = window.document.createElement('a');
        anchor.href = url;
        anchor.download = plan.name;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        downloaded += 1;
      } catch {
        // Continúa con los demás planos si uno no está disponible.
      }
    }
    setDownloading(false);
    setUploadMessage(`${downloaded} plano(s) enviado(s) a descarga.`);
  };

  const handleCreateFolder = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    setSavingFolder(true);
    setFolderMessage('');
    try {
      const created = await projectService.createPlanosFolder(projectId, name, newFolderSource, newFolderParent);
      setFolders((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
      setFolderFilter(created.id);
      setUploadFolder(created.id);
      setNewFolderName('');
      setNewFolderParent(null);
      setShowCreateFolder(false);
      setFolderMessage(`Carpeta "${created.name}" creada.`);
    } catch (createError) {
      setFolderMessage(getErrorMessage(createError, 'No se pudo crear la carpeta.'));
    } finally {
      setSavingFolder(false);
    }
  };

  const handleRenameFolder = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingFolderId || !editingFolderName.trim()) return;
    const previousId = editingFolderId;
    setRenamingFolder(true);
    setFolderMessage('');
    try {
      const renamed = await projectService.renamePlanosFolder(projectId, previousId, editingFolderName.trim());
      setFolders((current) => current.map((folder) => {
        if (folder.id === previousId) return renamed;
        return folder.parent_slug === previousId ? { ...folder, parent_slug: renamed.id } : folder;
      }));
      setDocuments((current) => current.map((document) =>
        document.folder === previousId ? { ...document, folder: renamed.id, folder_name: renamed.name } : document));
      if (folderFilter === previousId) setFolderFilter(renamed.id);
      if (uploadFolder === previousId) setUploadFolder(renamed.id);
      setEditingFolderId(null);
      setEditingFolderName('');
      setFolderMessage(`Carpeta renombrada a "${renamed.name}".`);
    } catch (renameError) {
      setFolderMessage(getErrorMessage(renameError, 'No se pudo cambiar el nombre de la carpeta.'));
    } finally {
      setRenamingFolder(false);
    }
  };

  const handleDeleteFolder = async () => {
    if (folderFilter === 'todas') return;
    const folder = folders.find((item) => item.id === folderFilter);
    if (!folder || !await appConfirm(`¿Eliminar la carpeta "${folder.name}"?`)) return;
    setFolderMessage('');
    try {
      await projectService.deletePlanosFolder(projectId, folder.id);
      const remaining = folders.filter((item) => item.id !== folder.id);
      setFolders(remaining);
      setFolderFilter('todas');
      setUploadFolder(remaining[0]?.id ?? '');
      setFolderMessage(`Carpeta "${folder.name}" eliminada.`);
    } catch (deleteError) {
      setFolderMessage(getErrorMessage(deleteError, 'No se pudo eliminar la carpeta.'));
    }
  };

  const openDocument = (document: PlanosDocument) => setActiveDocument(document);

  const relativePoint = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = pdfSurfaceRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
    return {
      x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
      y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
    };
  };

  const startHighlight = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drawing) return;
    const point = relativePoint(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerStartRef.current = point;
    setDraftHighlight({ x: point.x, y: point.y, width: 0, height: 0 });
  };

  const moveHighlight = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    const point = relativePoint(event);
    if (!drawing || !start || !point) return;
    setDraftHighlight({
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: Math.abs(point.x - start.x),
      height: Math.abs(point.y - start.y),
    });
  };

  const finishHighlight = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerStartRef.current) return;
    moveHighlight(event);
    pointerStartRef.current = null;
    setDrawing(false);
  };

  const persistHighlight = async (highlight: PlanosHighlight | null) => {
    if (!activeDocument) return;
    setSavingHighlight(true);
    setHighlightError('');
    try {
      const result = await projectService.savePlanosHighlight(projectId, activeDocument.file_id, highlight);
      setSavedHighlight(result.highlight);
      setDraftHighlight(result.highlight);
      setDocuments((current) => current.map((document) =>
        document.file_id === result.file_id ? { ...document, highlight: result.highlight } : document));
      setActiveDocument((current) => current && current.file_id === result.file_id
        ? { ...current, highlight: result.highlight } : current);
    } catch (saveError) {
      setHighlightError(getErrorMessage(saveError, 'No se pudo guardar la ubicación.'));
    } finally {
      setSavingHighlight(false);
    }
  };

  const folderLabel = (folder: PlanosFolder) => folders.find((item) => item.id === folder)?.name ?? folder;
  const hasVisiblePlans = visibleDocuments.length > 0 || visibleExternalPlans.length > 0;

  return (
    <div className="h-full min-h-0 overflow-hidden bg-slate-50 text-slate-800">
      <div className="flex h-full min-h-0">
        <aside className="z-20 flex w-14 shrink-0 flex-col items-center border-r border-slate-200 bg-white py-3 shadow-sm">
          <button
            type="button"
            aria-label="Inicio"
            title="Inicio"
            onClick={() => window.history.back()}
            className="grid h-10 w-10 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-50 hover:text-slate-700"
          >
            <Home size={21} />
          </button>
          <div className="my-3 h-px w-8 bg-slate-200" />
          <button
            type="button"
            aria-label="Ubicación de los planos"
            title="Ubicación de los planos"
            onClick={() => setView('ubicacion')}
            className={`grid h-10 w-10 place-items-center rounded-lg transition ${view === 'ubicacion' ? 'bg-cyan-50 text-cyan-700' : 'text-slate-400 hover:bg-slate-50 hover:text-slate-700'}`}
          >
            <MapPin size={21} />
          </button>
          <button
            type="button"
            aria-label="Biblioteca de planos"
            title="Biblioteca de planos"
            onClick={() => setView('biblioteca')}
            className={`mt-2 grid h-10 w-10 place-items-center rounded-lg transition ${view === 'biblioteca' ? 'bg-cyan-50 text-cyan-700' : 'text-slate-400 hover:bg-slate-50 hover:text-slate-700'}`}
          >
            <Folder size={21} />
          </button>
          <button
            type="button"
            aria-label="Planos conectados"
            title="Planos conectados"
            onClick={() => setView('conectados')}
            className={`mt-2 grid h-10 w-10 place-items-center rounded-lg transition ${view === 'conectados' ? 'bg-cyan-50 text-cyan-700' : 'text-slate-400 hover:bg-slate-50 hover:text-slate-700'}`}
          >
            <Link2 size={21} />
          </button>
        </aside>
        <main className="min-w-0 flex-1 overflow-auto">
      <div className="mx-auto max-w-[1600px] px-5 py-6 lg:px-8">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-1 flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.14em] text-blue-700">
              <Layers size={17} /> Gestión documental BIM
            </div>
            <h1 className="text-2xl font-bold text-slate-900">
              {view === 'ubicacion' ? 'Ubicación de los planos' : view === 'biblioteca' ? 'Biblioteca de planos' : 'Planos conectados'}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">
              Ubica los planos por sector y nivel, y organiza los PDF del proyecto por etapa.
            </p>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            className="hidden"
            onChange={(event) => void handleUpload(event.target.files)}
          />
        </div>

        {uploadMessage && (
          <div className="mb-4 rounded-lg border border-blue-100 bg-white px-4 py-3 text-sm text-slate-700" role="status">
            {uploadMessage}
          </div>
        )}
        {error && (
          <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
            <AlertCircle size={18} className="mt-0.5 shrink-0" /> {error}
            <button className="ml-auto font-semibold underline" onClick={() => void refreshDocuments()}>Reintentar</button>
          </div>
        )}

        {view === 'ubicacion' && (
          <div className="grid gap-5 xl:grid-cols-[minmax(480px,1.15fr)_minmax(370px,0.85fr)]">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-bold text-slate-900">Plano clave por sectores</h2>
                  <p className="mt-1 text-xs text-slate-500">Selecciona un nivel y luego un sector para consultar sus planos.</p>
                </div>
                <label className="flex items-center gap-2 text-sm font-medium text-slate-600">
                  Nivel
                  <select
                    value={selectedLevel}
                    onChange={(event) => setSelectedLevel(event.target.value)}
                    disabled={!levels.length}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {!levels.length && <option value="">Sin niveles clasificados</option>}
                    {levels.map((level) => <option key={level} value={level}>{level}</option>)}
                  </select>
                </label>
              </div>
              <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-white p-3">
                <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,#ffffff_0%,#f8fafc_100%)]" />
                <div className="absolute bottom-4 left-4 z-10 flex flex-col overflow-hidden rounded-md border border-slate-200 bg-white shadow-sm">
                  <button
                    type="button"
                    aria-label="Acercar plano clave"
                    onClick={() => setMapScale((scale) => Math.min(1.25, Number((scale + 0.1).toFixed(2))))}
                    className="grid h-8 w-8 place-items-center border-b border-slate-200 text-slate-600 hover:bg-slate-50"
                  >
                    <Plus size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label="Alejar plano clave"
                    onClick={() => setMapScale((scale) => Math.max(0.85, Number((scale - 0.1).toFixed(2))))}
                    className="grid h-8 w-8 place-items-center text-slate-600 hover:bg-slate-50"
                  >
                    <Minus size={16} />
                  </button>
                </div>
                <svg
                  viewBox="0 0 520 445"
                  role="img"
                  aria-label="Plano clave clicable por sectores"
                  className="relative mx-auto block max-h-[520px] w-full transition-transform duration-200"
                  style={{ transform: `scale(${mapScale})`, transformOrigin: 'center' }}
                >
                  {SECTORS.map((sector) => {
                    const count = documents.filter((document) =>
                      document.zone === sector.id
                      && document.level === selectedLevel
                      && (folderFilter === 'todas' || document.folder === folderFilter)).length;
                    const selected = selectedZone === sector.id;
                    return (
                      <g
                        key={sector.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`Sector ${sector.id}: ${count} planos en ${selectedLevel || 'nivel sin seleccionar'}`}
                        aria-pressed={selected}
                        onClick={() => setSelectedZone(sector.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelectedZone(sector.id);
                          }
                        }}
                        className="cursor-pointer outline-none"
                      >
                        <path
                          d={sector.path}
                          fill={selected ? '#a5f3fc' : count ? '#f1f5f9' : '#fff'}
                          stroke={selected ? '#0891b2' : '#94a3b8'}
                          strokeWidth={selected ? 2.5 : 1.5}
                          className="transition-colors hover:fill-cyan-50 focus:stroke-cyan-700"
                        />
                        <text x={sector.labelX} y={sector.labelY} textAnchor="middle" className="pointer-events-none fill-slate-700 text-[15px] font-bold">{sector.id}</text>
                      </g>
                    );
                  })}
                </svg>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm border border-slate-300 bg-slate-100" /> Disponible</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm border border-cyan-600 bg-cyan-200" /> Seleccionado</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm border border-slate-300 bg-white" /> Sin planos</span>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-bold text-slate-900">
                    {selectedZone ? `Planos · Sector ${selectedZone}` : 'Selecciona un sector'}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">Nivel {selectedLevel || '—'} · {locationDocuments.length} documento(s)</p>
                </div>
                <select
                  aria-label="Filtrar por carpeta"
                  value={folderFilter}
                  onChange={(event) => {
                    const folder = event.target.value as PlanosFolder | 'todas';
                    setFolderFilter(folder);
                    if (folder !== 'todas') setUploadFolder(folder);
                  }}
                  className="max-w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="todas">Todas las carpetas</option>
                  {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
                </select>
              </div>
              {!selectedZone ? (
                <div className="flex min-h-64 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
                  <MapPin size={30} className="mb-2 text-blue-500" />
                  <p className="font-semibold text-slate-700">Elige un bloque del plano clave</p>
                  <p className="mt-1 max-w-xs text-sm text-slate-500">Los PDF se filtrarán automáticamente por zona y nivel según su nomenclatura.</p>
                </div>
              ) : locationDocuments.length ? (
                <div className="max-h-[490px] space-y-3 overflow-auto pr-1">
                  {locationDocuments.map((document) => (
                    <PlanCard key={document.file_id} document={document} folderLabel={folderLabel} onOpen={openDocument} />
                  ))}
                </div>
              ) : (
                <div className="flex min-h-64 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
                  <FileText size={30} className="mb-2 text-slate-400" />
                  <p className="font-semibold text-slate-700">No hay planos para este sector y nivel</p>
                  <p className="mt-1 text-sm text-slate-500">Revisa la carpeta seleccionada o importa un PDF con nomenclatura BIM válida.</p>
                  <button onClick={() => setView('biblioteca')} className="mt-3 text-sm font-semibold text-blue-700 hover:underline">Abrir biblioteca</button>
                </div>
              )}
            </section>
          </div>
        )}

        {view === 'biblioteca' && (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex min-h-[640px]">
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="border-b border-slate-200 px-5 py-4">
                  <label className="relative block max-w-md">
                    <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Buscar planos..."
                      className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                    />
                  </label>
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                {loading ? <LoadingState /> : hasVisiblePlans ? (
                  libraryView === 'grid' ? (
                    <div className="grid gap-x-5 gap-y-7 p-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                      {visibleDocuments.map((plan) => (
                        <PlanCard
                          key={plan.file_id}
                          document={plan}
                          folderLabel={folderLabel}
                          onOpen={openDocument}
                          selected={selectedFileIds.has(plan.file_id)}
                          onToggleSelection={toggleFileSelection}
                        />
                      ))}
                      {visibleExternalPlans.map((plan) => (
                        <ExternalPlanCard
                          key={plan.id}
                          plan={plan}
                          selected={selectedFileIds.has(plan.id)}
                          onToggleSelection={toggleFileSelection}
                          onOpen={setActiveLocalPlan}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-2 p-5">
                      {visibleDocuments.map((plan) => (
                        <PlanListRow
                          key={plan.file_id}
                          document={plan}
                          folderLabel={folderLabel}
                          onOpen={openDocument}
                          selected={selectedFileIds.has(plan.file_id)}
                          onToggleSelection={toggleFileSelection}
                        />
                      ))}
                      {visibleExternalPlans.map((plan) => (
                        <ExternalPlanListRow
                          key={plan.id}
                          plan={plan}
                          selected={selectedFileIds.has(plan.id)}
                          onToggleSelection={toggleFileSelection}
                          onOpen={setActiveLocalPlan}
                        />
                      ))}
                    </div>
                  )
                ) : (
                  <div className="m-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-12 text-center">
                    <Folder size={30} className="mx-auto mb-2 text-slate-400" />
                    <p className="font-semibold text-slate-700">No hay planos para mostrar</p>
                    <p className="mt-1 text-sm text-slate-500">Importa un PDF o modifica la búsqueda.</p>
                  </div>
                )}
                </div>
                <div
                  className="mt-auto flex shrink-0 items-center justify-end gap-5 border-t border-slate-200 bg-slate-50 px-5 py-3 text-slate-500"
                  onClick={(event) => {
                    const button = (event.target as HTMLElement).closest('button');
                    const icon = button?.querySelector('svg');
                    if (icon?.classList.contains('lucide-download') && !downloading) void handleDownload();
                    if (icon?.classList.contains('lucide-grid-2x2')) setLibraryView('grid');
                  }}
                >
                  <button type="button" title="Descargar selección" aria-label="Descargar selección" className="hover:text-blue-700"><Download size={21} /></button>
                  <button type="button" title={`Importar PDF en ${folderLabel(uploadFolder)}`} aria-label={`Importar PDF en ${folderLabel(uploadFolder)}`} disabled={uploading || !uploadFolder} onClick={() => inputRef.current?.click()} className="hover:text-blue-700 disabled:opacity-50"><Upload size={21} /></button>
                  <button type="button" title="Vista de lista" aria-label="Vista de lista" onClick={() => setLibraryView('list')} className={libraryView === 'list' ? 'text-blue-700' : 'hover:text-blue-700'}><List size={22} /></button>
                  <button type="button" title="Vista de cuadrícula" aria-label="Vista de cuadrícula" className="text-blue-600"><Grid2X2 size={21} /></button>
                </div>
              </div>

              <aside className="hidden w-72 shrink-0 flex-col border-l border-slate-200 bg-white xl:flex">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-600">
                  <span>Carpetas ALL-BIM</span>
                  <button type="button" aria-label="Cerrar panel de carpetas" className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
                </div>
                <div className="flex-1 overflow-auto p-2 text-sm text-slate-600">
                  <button type="button" onClick={() => setFolderFilter('todas')} className={`flex w-full items-center gap-2 rounded px-3 py-2 text-left ${folderFilter === 'todas' ? 'bg-sky-100 text-slate-800' : 'hover:bg-slate-50'}`}>
                    <Folder size={16} className="text-slate-400" /> Todos los planos
                  </button>
                  <div className="mt-3 border-t border-slate-200 pt-2">
                    <div className="px-3 py-2 text-xs font-semibold text-blue-700">Carpetas ALL-BIM</div>
                    {folderTrees.all_bim.length ? (
                      <FolderTree
                        nodes={folderTrees.all_bim}
                        selectedId={folderFilter === 'todas' ? null : folderFilter}
                        expandedFolders={expandedFolders}
                        onToggle={(folderId) => setExpandedFolders((current) => ({ ...current, [folderId]: !current[folderId] }))}
                        onSelect={(folder) => {
                          setFolderFilter(folder.id);
                          setUploadFolder(folder.id);
                        }}
                        tone="all_bim"
                      />
                    ) : <p className="px-3 py-2 text-xs text-slate-400">Sin carpetas.</p>}
                  </div>
                  <div className="mt-3 border-t border-slate-300 pt-2">
                    <div className="px-3 py-2 text-xs font-semibold text-slate-600">Carpetas ACC-AUTODESK</div>
                    {folderTrees.acc_autodesk.length ? (
                      <FolderTree
                        nodes={folderTrees.acc_autodesk}
                        selectedId={folderFilter === 'todas' ? null : folderFilter}
                        expandedFolders={expandedFolders}
                        onToggle={(folderId) => setExpandedFolders((current) => ({ ...current, [folderId]: !current[folderId] }))}
                        onSelect={(folder) => {
                          setFolderFilter(folder.id);
                          setUploadFolder(folder.id);
                        }}
                        tone="acc_autodesk"
                      />
                    ) : <p className="px-3 py-2 text-xs text-slate-400">Sin carpetas ACC-AUTODESK.</p>}
                  </div>
                  <ExternalFolderSections
                    connections={localConnections}
                    selectedId={folderFilter}
                    expandedFolders={expandedFolders}
                    onToggle={(folderId) => setExpandedFolders((current) => ({ ...current, [folderId]: !current[folderId] }))}
                    onSelect={(providerId, folderId) => {
                      setActiveLocalProvider(providerId);
                      setFolderFilter(folderId);
                    }}
                  />
                  {['Carpetas Drive Web', 'Carpetas OneDrive', 'Carpetas ACC Web'].map((label) => (
                    <div key={label} className="mt-2 border-t border-slate-200 px-3 py-3 text-xs font-medium text-slate-500"><div>{label}</div><div className="mt-1 text-[11px] font-normal text-slate-400">Sin conexión</div></div>
                  ))}
                </div>
                <div className="mt-auto border-t border-slate-200 bg-slate-50 p-3">
                  {folderMessage && <p className="mb-2 text-xs text-slate-600">{folderMessage}</p>}
                  {editingFolderId && (
                    <form onSubmit={(event) => void handleRenameFolder(event)} className="mb-3 space-y-2">
                      <input
                        autoFocus
                        value={editingFolderName}
                        onChange={(event) => setEditingFolderName(event.target.value)}
                        placeholder="Nuevo nombre"
                        maxLength={100}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs outline-none focus:border-blue-500"
                      />
                      <div className="flex gap-2">
                        <button type="submit" disabled={renamingFolder || !editingFolderName.trim()} className="rounded bg-blue-700 px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Renombrar</button>
                        <button type="button" onClick={() => setEditingFolderId(null)} className="rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-600">Cancelar</button>
                      </div>
                    </form>
                  )}
                  {showCreateFolder && (
                    <form onSubmit={(event) => void handleCreateFolder(event)} className="mb-3 space-y-2">
                      <input
                        autoFocus
                        value={newFolderName}
                        onChange={(event) => setNewFolderName(event.target.value)}
                        placeholder="Nombre de carpeta"
                        maxLength={100}
                        className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs outline-none focus:border-blue-500"
                      />
                      <select
                        value={newFolderSource}
                        onChange={(event) => {
                          const source = event.target.value as 'all_bim' | 'acc_autodesk';
                          setNewFolderSource(source);
                          setNewFolderParent(null);
                        }}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      >
                        <option value="all_bim">Origen: ALL-BIM</option>
                        <option value="acc_autodesk">Origen: ACC-AUTODESK</option>
                      </select>
                      <select
                        value={newFolderParent ?? ''}
                        onChange={(event) => setNewFolderParent(event.target.value || null)}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      >
                        <option value="">Carpeta raíz</option>
                        {folders.filter((folder) => folder.source === newFolderSource).map((folder) => (
                          <option key={folder.id} value={folder.id}>{folder.name}</option>
                        ))}
                      </select>
                      <button type="submit" disabled={savingFolder || !newFolderName.trim()} className="rounded bg-blue-700 px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Guardar carpeta</button>
                    </form>
                  )}
                  <div className="flex items-center justify-end gap-4 text-slate-500">
                    <button
                      type="button"
                      title="Crear carpeta o subcarpeta"
                      aria-label="Crear carpeta o subcarpeta"
                      onClick={() => {
                        const selected = folders.find((folder) => folder.id === folderFilter);
                        setNewFolderSource(selected?.source ?? 'all_bim');
                        setNewFolderParent(selected?.id ?? null);
                        setShowCreateFolder((current) => !current);
                      }}
                      className="hover:text-blue-700"
                    ><FolderPlus size={24} /></button>
                    <button
                      type="button"
                      title="Renombrar carpeta seleccionada"
                      aria-label="Renombrar carpeta seleccionada"
                      disabled={folderFilter === 'todas'}
                      onClick={() => {
                        const selected = folders.find((folder) => folder.id === folderFilter);
                        if (!selected) return;
                        setEditingFolderId(selected.id);
                        setEditingFolderName(selected.name);
                      }}
                      className="text-slate-400 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-30"
                    ><Pencil size={20} /></button>
                    <button type="button" title="Eliminar carpeta seleccionada" aria-label="Eliminar carpeta seleccionada" disabled={folderFilter === 'todas'} onClick={() => void handleDeleteFolder()} className="text-slate-400 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-30"><Trash2 size={21} /></button>
                  </div>
                </div>
              </aside>
            </div>
          </section>
        )}

        {view === 'conectados' && (
          <section className="space-y-5">
            <ConnectedPlansViewV2
              connections={localConnections}
              activeProvider={activeLocalProvider}
              onSelectProvider={setActiveLocalProvider}
              onConnect={(providerId) => void connectLocalProvider(providerId)}
              onDisconnect={disconnectLocalProvider}
              onRefresh={(providerId) => void refreshLocalProvider(providerId)}
              onBack={async (providerId) => {
                const connection = localConnections[providerId];
                if (connection.path.length < 2) return;
                const nextPath = connection.path.slice(0, -1);
                const parent = nextPath[nextPath.length - 1];
                setLocalConnections((current) => ({ ...current, [providerId]: { ...current[providerId], path: nextPath } }));
                if (parent) await loadLocalDirectory(providerId, parent);
              }}
              onOpenFolder={(providerId, entry) => void openLocalFolder(providerId, entry)}
              onOpenPdf={(providerId, entry) => void openLocalPdf(providerId, entry)}
            />
            <Layers size={34} className="hidden" />
            <h2 className="hidden font-bold text-slate-800">Planos conectados</h2>
            <p className="hidden mx-auto mt-2 max-w-lg text-sm text-slate-500">
              Esta sección queda como referencia visual. La conexión con proveedores externos no se configura en esta etapa.
            </p>
            <span className="hidden mt-4 inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Proximamente</span>
          </section>
        )}
      </div>

      {activeDocument && (
        <div className="fixed inset-0 z-[10450] flex flex-col bg-slate-950/70 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={`Plano ${activeDocument.name}`}>
          <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <header className="relative z-20 flex flex-nowrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-6">
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold text-slate-900">{activeDocument.name}</div>
                <div className="mt-1 text-xs text-slate-500">
                  {activeDocument.zone && activeDocument.level ? `${activeDocument.zone} · ${activeDocument.level}` : 'No clasificado'}
                  {' · '}{folderLabel(activeDocument.folder)}
                </div>
              </div>
              <div className="min-w-0 max-w-[60%] shrink-0 flex-nowrap items-center gap-2 overflow-x-auto flex">
                <button
                  onClick={() => {
                    setDrawing(true);
                    setDraftHighlight(null);
                    setHighlightError('');
                  }}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold ${drawing ? 'bg-blue-800 text-white' : 'bg-blue-50 text-blue-800 hover:bg-blue-100'}`}
                >
                  {drawing ? 'Dibuja el recuadro...' : 'Marcar ubicación'}
                </button>
                <button
                  disabled={savingHighlight || !draftHighlight || draftHighlight.width < 0.005 || draftHighlight.height < 0.005}
                  onClick={() => void persistHighlight(draftHighlight)}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingHighlight ? <LoaderCircle size={16} className="animate-spin" /> : <Check size={16} />} Guardar
                </button>
                <button
                  disabled={savingHighlight || !savedHighlight}
                  onClick={() => void persistHighlight(null)}
                  className="shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                >
                  Quitar marca
                </button>
                <button onClick={() => setActiveDocument(null)} aria-label="Cerrar visor" className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                  <X size={20} />
                </button>
              </div>
            </header>
            {highlightError && <p role="alert" className="border-b border-red-200 bg-red-50 px-5 py-2 text-sm text-red-800">{highlightError}</p>}
            <div className="relative min-h-0 flex-1 bg-slate-200">
              {loadingPdf && <div className="absolute inset-0 z-10 grid place-items-center bg-slate-100"><LoadingState label="Cargando PDF..." /></div>}
              {pdfError && <div role="alert" className="absolute inset-0 z-20 grid place-items-center p-6 text-center text-sm text-red-800">{pdfError}</div>}
              {pdfUrl && (
                <div ref={pdfSurfaceRef} className="absolute inset-0">
                  <iframe
                    src={pdfUrl}
                    title={activeDocument.name}
                    className={`h-full w-full border-0 ${drawing ? 'pointer-events-none' : ''}`}
                  />
                  <div
                    className={`absolute inset-0 ${drawing ? 'cursor-crosshair' : 'pointer-events-none'}`}
                    onPointerDown={startHighlight}
                    onPointerMove={moveHighlight}
                    onPointerUp={finishHighlight}
                  />
                  {(draftHighlight || savedHighlight) && (
                    <div
                      className={`pointer-events-none absolute border-2 ${drawing ? 'border-dashed border-blue-700 bg-blue-300/30' : 'border-cyan-500 bg-cyan-300/25'}`}
                      style={{
                        left: `${((draftHighlight ?? savedHighlight)!.x * 100)}%`,
                        top: `${((draftHighlight ?? savedHighlight)!.y * 100)}%`,
                        width: `${((draftHighlight ?? savedHighlight)!.width * 100)}%`,
                        height: `${((draftHighlight ?? savedHighlight)!.height * 100)}%`,
                      }}
                    />
                  )}
                  {drawing && <div className="pointer-events-none absolute inset-x-0 top-0 z-10 bg-slate-800/80 px-4 py-2 text-center text-sm font-medium text-white">Arrastra sobre el plano para marcar su ubicación</div>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
        {activeLocalPlan && <LocalPlanViewer plan={activeLocalPlan} onClose={() => setActiveLocalPlan(null)} />}
        </main>
      </div>
    </div>
  );
};

type ConnectedPlansViewProps = {
  driveDirectory: LocalEntryHandle | null;
  drivePath: LocalEntryHandle[];
  driveEntries: DriveEntry[];
  driveLoading: boolean;
  driveError: string;
  drivePdfUrl: string;
  drivePdfName: string;
  onConnect: () => Promise<void>;
  onDisconnect: () => void;
  onRefresh: () => void;
  onBack: () => Promise<void>;
  onOpenFolder: (entry: DriveEntry) => void;
  onOpenPdf: (entry: DriveEntry) => void;
};

const ConnectedPlansView: React.FC<ConnectedPlansViewProps> = ({
  driveDirectory,
  drivePath,
  driveEntries,
  driveLoading,
  driveError,
  drivePdfUrl,
  drivePdfName,
  onConnect,
  onDisconnect,
  onRefresh,
  onBack,
  onOpenFolder,
  onOpenPdf,
}) => {
  const currentDirectory = drivePath[drivePath.length - 1];
  return (
    <>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-5 flex items-center gap-2">
          <Link2 size={23} className="text-blue-700" />
          <div>
            <h2 className="text-xl font-bold text-slate-900">Planos conectados</h2>
            <p className="mt-1 text-sm text-slate-500">Visualiza documentos externos sin importarlos ni copiarlos al proyecto.</p>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <ConnectedProviderCard icon={<Cloud size={27} className="text-blue-700" />} title="Autodesk Construction Cloud" status="Próximamente" description="Conexión web pendiente de configuración." />
          <ConnectedProviderCard icon={<Cloud size={27} className="text-emerald-600" />} title="Google Drive web" status="Próximamente" description="Conexión web pendiente de configuración." />
          <ConnectedProviderCard
            icon={<Monitor size={27} className="text-blue-700" />}
            title="Google Drive de escritorio"
            status={driveDirectory ? 'Conectado' : 'Sin conectar'}
            connected={Boolean(driveDirectory)}
            description={driveDirectory ? `Carpeta vinculada: ${driveDirectory.name}` : 'Selecciona una carpeta local sincronizada para visualizar sus PDF.'}
            action={(
              <div className="flex gap-2">
                <button type="button" onClick={() => void onConnect()} className="flex-1 rounded-md border border-blue-200 px-2 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-50"><Settings size={14} className="mr-1 inline" /> {driveDirectory ? 'Cambiar carpeta' : 'Configurar'}</button>
                {driveDirectory && <button type="button" onClick={onDisconnect} aria-label="Desconectar Google Drive de escritorio" title="Desconectar" className="rounded-md border border-red-200 px-2 text-red-600 hover:bg-red-50"><Unlink size={15} /></button>}
              </div>
            )}
          />
          <ConnectedProviderCard icon={<Cloud size={27} className="text-sky-600" />} title="OneDrive" status="Próximamente" description="Conexión web pendiente de configuración." />
          <ConnectedProviderCard icon={<Monitor size={27} className="text-slate-600" />} title="Mi computadora" status="Próximamente" description="Visualización de carpetas locales pendiente." />
        </div>
        <p className="mt-4 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-900">La conexión de Google Drive de escritorio es solo de lectura y se actualiza únicamente cuando abres una carpeta o presionas Actualizar.</p>
      </section>

      {driveDirectory && currentDirectory && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div className="flex min-w-0 items-center gap-3">
              <Folder size={21} className="shrink-0 text-slate-500" />
              <div className="min-w-0"><h3 className="truncate font-bold text-slate-900">{currentDirectory.name}</h3><p className="text-xs text-slate-500">Explorador de solo lectura · {driveEntries.length} elemento(s)</p></div>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" disabled={drivePath.length < 2 || driveLoading} onClick={() => void onBack()} className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 disabled:opacity-40">Atrás</button>
              <button type="button" disabled={driveLoading} onClick={onRefresh} className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-40"><RefreshCw size={14} className={driveLoading ? 'animate-spin' : ''} /> Actualizar</button>
            </div>
          </header>
          {driveError && <p role="alert" className="border-b border-red-200 bg-red-50 px-5 py-3 text-sm text-red-800">{driveError}</p>}
          {driveLoading ? <LoadingState label="Leyendo carpeta local..." /> : (
            <div className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]">
              <div className="grid content-start gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {driveEntries.map((entry) => (
                  <button key={`${entry.handle.kind}-${entry.name}`} type="button" onClick={() => entry.handle.kind === 'directory' ? onOpenFolder(entry) : onOpenPdf(entry)} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-left hover:border-blue-300 hover:bg-slate-50">
                    {entry.handle.kind === 'directory' ? <Folder size={21} className="shrink-0 text-slate-500" /> : <FileText size={21} className="shrink-0 text-red-500" />}
                    <span className="min-w-0 flex-1 truncate text-sm text-slate-700" title={entry.name}>{entry.name}</span>
                    {entry.handle.kind === 'file' && <ExternalLink size={14} className="shrink-0 text-slate-400" />}
                  </button>
                ))}
                {!driveEntries.length && <p className="col-span-full rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No hay carpetas ni PDF en esta ubicación.</p>}
              </div>
              <div className="min-h-[360px] overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                {drivePdfUrl ? <iframe src={`${drivePdfUrl}#page=1&view=FitH&toolbar=0&navpanes=0`} title={drivePdfName} className="h-full min-h-[360px] w-full border-0 bg-white" /> : <div className="grid h-full min-h-[360px] place-items-center p-6 text-center text-sm text-slate-500"><div><FileText size={34} className="mx-auto mb-2 text-slate-400" /><p>Selecciona un PDF para visualizarlo aquí.</p></div></div>}
              </div>
            </div>
          )}
        </section>
      )}
    </>
  );
};

const ConnectedProviderCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  status: string;
  description: string;
  connected?: boolean;
  action?: React.ReactNode;
}> = ({ icon, title, status, description, connected = false, action }) => (
  <article className="flex min-h-[190px] flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="flex items-start gap-3"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-slate-50">{icon}</div><div className="min-w-0"><h3 className="text-sm font-bold text-slate-800">{title}</h3><span className={`mt-1 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${connected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}><span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-slate-400'}`} /> {status}</span></div></div>
    <p className="mt-4 flex-1 text-xs leading-5 text-slate-500">{description}</p>
    {action ?? <button type="button" disabled className="w-full rounded-md border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-400">Próximamente</button>}
  </article>
);

const ConnectedPlansViewV2: React.FC<{
  connections: Record<LocalProviderId, LocalConnectionState>;
  activeProvider: LocalProviderId;
  onSelectProvider: (providerId: LocalProviderId) => void;
  onConnect: (providerId: LocalProviderId) => void;
  onDisconnect: (providerId: LocalProviderId) => void;
  onRefresh: (providerId: LocalProviderId) => void;
  onBack: (providerId: LocalProviderId) => void;
  onOpenFolder: (providerId: LocalProviderId, entry: DriveEntry) => void;
  onOpenPdf: (providerId: LocalProviderId, entry: DriveEntry) => void;
}> = ({ connections, activeProvider, onSelectProvider, onConnect, onDisconnect, onRefresh, onBack, onOpenFolder, onOpenPdf }) => {
  const active = connections[activeProvider];
  const localCards: Array<{ id: LocalProviderId; title: string; icon: React.ReactNode; description: string }> = [
    { id: 'google_drive_desktop', title: 'Google Drive de escritorio', icon: <Monitor size={27} className="text-blue-700" />, description: 'Carpeta sincronizada de Google Drive.' },
    { id: 'onedrive_desktop', title: 'OneDrive de escritorio', icon: <Cloud size={27} className="text-sky-600" />, description: 'Carpeta sincronizada de OneDrive.' },
    { id: 'acc_desktop', title: 'ACC de escritorio', icon: <Cloud size={27} className="text-blue-700" />, description: 'Carpeta de Autodesk Desktop Connector.' },
    { id: 'computer', title: 'Mi computadora', icon: <Monitor size={27} className="text-slate-600" />, description: 'Cualquier carpeta local con PDF.' },
  ];
  const currentDirectory = active.path[active.path.length - 1];
  return (
    <>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-5 flex items-center gap-2"><Link2 size={23} className="text-blue-700" /><div><h2 className="text-xl font-bold text-slate-900">Planos conectados</h2><p className="mt-1 text-sm text-slate-500">Visualiza documentos externos sin importarlos ni copiarlos al proyecto.</p></div></div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {localCards.map((card) => {
            const connection = connections[card.id];
            return <ConnectedProviderCard key={card.id} icon={card.icon} title={card.title} status={connection.directory ? 'Conectado' : 'Sin conexión'} connected={Boolean(connection.directory)} description={connection.directory ? `Carpeta vinculada: ${connection.directory.name}` : card.description} action={<div className="flex gap-2"><button type="button" onClick={() => { onSelectProvider(card.id); onConnect(card.id); }} className="flex-1 rounded-md border border-blue-200 px-2 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-50"><Settings size={14} className="mr-1 inline" /> {connection.directory ? 'Cambiar carpeta' : 'Conectar'}</button>{connection.directory && <button type="button" onClick={() => onDisconnect(card.id)} aria-label={`Desconectar ${card.title}`} title="Desconectar" className="rounded-md border border-red-200 px-2 text-red-600 hover:bg-red-50"><Unlink size={15} /></button>}</div>} />;
          })}
          <ConnectedProviderCard icon={<Cloud size={27} className="text-emerald-600" />} title="Google Drive web" status="Sin conexión" description="Requiere autorización web de Google." />
          <ConnectedProviderCard icon={<Cloud size={27} className="text-sky-600" />} title="OneDrive web" status="Sin conexión" description="Requiere autorización web de Microsoft." />
          <ConnectedProviderCard icon={<Cloud size={27} className="text-blue-700" />} title="ACC web" status="Sin conexión" description="Requiere autorización web de Autodesk." />
        </div>
        <p className="mt-4 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-900">Las conexiones de escritorio son de solo lectura: permiten navegar, visualizar y descargar PDF, sin copiarlos al proyecto.</p>
      </section>
      {active.directory && currentDirectory && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4"><div className="flex min-w-0 items-center gap-3"><Folder size={21} className="shrink-0 text-slate-500" /><div className="min-w-0"><h3 className="truncate font-bold text-slate-900">{currentDirectory.name}</h3><p className="text-xs text-slate-500">Explorador de solo lectura · {active.entries.length} elemento(s)</p></div></div><div className="flex items-center gap-2"><button type="button" disabled={active.path.length < 2 || active.loading} onClick={() => onBack(activeProvider)} className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 disabled:opacity-40">Atrás</button><button type="button" disabled={active.loading} onClick={() => onRefresh(activeProvider)} className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-40"><RefreshCw size={14} className={active.loading ? 'animate-spin' : ''} /> Actualizar</button></div></header>
          {active.error && <p role="alert" className="border-b border-red-200 bg-red-50 px-5 py-3 text-sm text-red-800">{active.error}</p>}
          {active.loading ? <LoadingState label="Leyendo carpeta local..." /> : <div className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]"><div className="grid content-start gap-2 sm:grid-cols-2 xl:grid-cols-3">{active.entries.map((entry) => <button key={`${entry.handle.kind}-${entry.name}`} type="button" onClick={() => entry.handle.kind === 'directory' ? onOpenFolder(activeProvider, entry) : onOpenPdf(activeProvider, entry)} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-left hover:border-blue-300 hover:bg-slate-50">{entry.handle.kind === 'directory' ? <Folder size={21} className="shrink-0 text-slate-500" /> : <FileText size={21} className="shrink-0 text-red-500" />}<span className="min-w-0 flex-1 truncate text-sm text-slate-700" title={entry.name}>{entry.name}</span>{entry.handle.kind === 'file' && <ExternalLink size={14} className="shrink-0 text-slate-400" />}</button>)}{!active.entries.length && <p className="col-span-full rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No hay carpetas ni PDF en esta ubicación.</p>}</div><div className="min-h-[360px] overflow-hidden rounded-lg border border-slate-200 bg-slate-100">{active.pdfUrl ? <iframe src={`${active.pdfUrl}#page=1&view=FitH`} title={active.pdfName} className="h-full min-h-[360px] w-full border-0 bg-white" /> : <div className="grid h-full min-h-[360px] place-items-center p-6 text-center text-sm text-slate-500"><div><FileText size={34} className="mx-auto mb-2 text-slate-400" /><p>Selecciona un PDF para visualizarlo aquí.</p></div></div>}</div></div>}
        </section>
      )}
    </>
  );
};

const ExternalFolderSections: React.FC<{
  connections: Record<LocalProviderId, LocalConnectionState>;
  selectedId: string;
  expandedFolders: Record<string, boolean>;
  onToggle: (folderId: string) => void;
  onSelect: (providerId: LocalProviderId, folderId: string) => void;
}> = ({ connections, selectedId, expandedFolders, onToggle, onSelect }) => {
  const providers: Array<{ id: LocalProviderId; label: string }> = [
    { id: 'google_drive_desktop', label: 'Carpetas Drive Escritorio' },
    { id: 'onedrive_desktop', label: 'Carpetas OneDrive Escritorio' },
    { id: 'acc_desktop', label: 'Carpetas ACC de Escritorio' },
    { id: 'computer', label: 'Carpetas Mi Computadora' },
  ];
  return <>{providers.map((provider) => { const connection = connections[provider.id]; return <div key={provider.id} className="mt-2 border-t border-slate-200 px-3 py-3 text-xs font-medium text-slate-600"><div className="mb-2">{provider.label}</div>{connection.tree ? <LocalFolderTree node={connection.tree} selectedId={selectedId} expandedFolders={expandedFolders} onToggle={onToggle} onSelect={(folderId) => onSelect(provider.id, folderId)} /> : <span className="text-slate-400">Sin conexión</span>}</div>; })}</>;
};

const LocalFolderTree: React.FC<{
  node: LocalFolderNode;
  selectedId: string;
  expandedFolders: Record<string, boolean>;
  onToggle: (folderId: string) => void;
  onSelect: (folderId: string) => void;
}> = ({ node, selectedId, expandedFolders, onToggle, onSelect }) => {
  const hasChildren = node.children.length > 0;
  const expanded = expandedFolders[node.id] ?? true;
  return <div className="border-l border-slate-300 pl-2"><div className={`flex items-center rounded px-1 ${selectedId === node.id ? 'bg-slate-200 text-slate-800' : 'hover:bg-slate-50'}`}><button type="button" disabled={!hasChildren} onClick={() => onToggle(node.id)} className="grid h-7 w-5 place-items-center text-slate-400 disabled:opacity-0">{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button><button type="button" onClick={() => onSelect(node.id)} className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left"><Folder size={16} className="text-slate-500" /><span className="min-w-0 flex-1 truncate" title={node.name}>{node.name}</span><span className="text-xs text-slate-400">{countLocalPlans(node)}</span></button></div>{hasChildren && expanded && <div className="ml-4">{node.children.map((child) => <LocalFolderTree key={child.id} node={child} selectedId={selectedId} expandedFolders={expandedFolders} onToggle={onToggle} onSelect={onSelect} />)}</div>}</div>;
};

const countLocalPlans = (node: LocalFolderNode): number => node.files.length + node.children.reduce((total, child) => total + countLocalPlans(child), 0);

const FolderTree: React.FC<{
  nodes: PlanosFolderNode[];
  selectedId: string | null;
  expandedFolders: Record<string, boolean>;
  onToggle: (folderId: string) => void;
  onSelect: (folder: PlanosFolderInfo) => void;
  tone: PlanosFolderSource;
}> = ({ nodes, selectedId, expandedFolders, onToggle, onSelect, tone }) => (
  <div className="border-l border-slate-300 pl-2">
    {nodes.map((folder) => {
      const hasChildren = folder.children.length > 0;
      const expanded = expandedFolders[folder.id] ?? true;
      const selectedClass = tone === 'acc_autodesk'
        ? 'bg-slate-200 text-slate-800'
        : 'bg-sky-100 text-slate-800';
      return (
        <div key={folder.id}>
          <div className={`mb-1 flex items-center rounded px-1 ${selectedId === folder.id ? selectedClass : 'hover:bg-slate-50'}`}>
            <button
              type="button"
              aria-label={expanded ? `Contraer ${folder.name}` : `Expandir ${folder.name}`}
              disabled={!hasChildren}
              onClick={() => onToggle(folder.id)}
              className="grid h-7 w-5 place-items-center text-slate-400 disabled:opacity-0"
            >
              {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            <button
              type="button"
              onClick={() => onSelect(folder)}
              className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left text-sm"
            >
              <Folder size={16} className={tone === 'acc_autodesk' ? 'text-slate-500' : 'text-slate-400'} />
              <span className="min-w-0 flex-1 truncate" title={folder.name}>{folder.name}</span>
              <span className="text-xs text-slate-400">{folder.plan_count}</span>
            </button>
          </div>
          {hasChildren && expanded && (
            <div className="ml-4">
              <FolderTree
                nodes={folder.children}
                selectedId={selectedId}
                expandedFolders={expandedFolders}
                onToggle={onToggle}
                onSelect={onSelect}
                tone={tone}
              />
            </div>
          )}
        </div>
      );
    })}
  </div>
);

type PlanCardProps = {
  document: PlanosDocument;
  folderLabel: (folder: PlanosFolder) => string;
  onOpen: (document: PlanosDocument) => void;
  selected?: boolean;
  onToggleSelection?: (fileId: string) => void;
};

const PlanListRow: React.FC<PlanCardProps> = ({ document, folderLabel, onOpen, selected, onToggleSelection }) => (
  <article
    role="button"
    tabIndex={0}
    aria-label={`Abrir plano ${document.name}`}
    onClick={() => onOpen(document)}
    onKeyDown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onOpen(document);
      }
    }}
    className="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-200 bg-white p-2 text-left transition hover:border-blue-200 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-200"
  >
    {onToggleSelection && (
      <input
        type="checkbox"
        checked={Boolean(selected)}
        aria-label={`Seleccionar ${document.name}`}
        onClick={(event) => event.stopPropagation()}
        onChange={() => onToggleSelection(document.file_id)}
        className="ml-1 h-4 w-4 accent-blue-700"
      />
    )}
    <div className="h-16 w-24 shrink-0 overflow-hidden rounded bg-slate-100">
      <PlanPdfPreview fileId={document.file_id} name={document.name} />
    </div>
    <div className="min-w-0 flex-1">
      <div className="truncate text-sm font-semibold text-blue-600" title={document.name}>{document.name}</div>
      <div className="mt-1 truncate text-[11px] uppercase text-slate-500">{document.zone && document.level ? `PLANO DE ${document.zone} · ${document.level}` : 'PLANO SIN CLASIFICAR'}</div>
      <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
        <span className={`rounded px-1.5 py-0.5 font-semibold ${document.folder_source === 'acc_autodesk' ? 'bg-slate-200 text-slate-700' : 'bg-sky-100 text-sky-800'}`}>{folderLabel(document.folder)}</span>
        <span>{formatSize(document.file_size)}</span>
        <span>{formatDate(document.uploaded_at)}</span>
      </div>
    </div>
    <FileText size={18} className="mr-2 shrink-0 text-slate-400" />
  </article>
);

const ExternalPlanCard: React.FC<{
  plan: LocalPlan;
  selected: boolean;
  onToggleSelection: (fileId: string) => void;
  onOpen: (plan: LocalPlan) => void;
}> = ({ plan, selected, onToggleSelection, onOpen }) => (
  <article role="button" tabIndex={0} onClick={() => onOpen(plan)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(plan); } }} className="group relative min-w-0 cursor-pointer rounded-lg border border-slate-200 bg-white text-left transition hover:border-slate-400 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-300">
    <input type="checkbox" checked={selected} aria-label={`Seleccionar ${plan.name}`} onClick={(event) => event.stopPropagation()} onChange={() => onToggleSelection(plan.id)} className="absolute left-2 top-2 z-10 h-4 w-4 accent-slate-600" />
    <LocalPdfPreview plan={plan} />
    <div className="min-w-0 px-1 pt-2"><div className="truncate text-sm font-semibold text-slate-700" title={plan.name}>{plan.name}</div><div className="mt-1 truncate text-[11px] uppercase text-slate-500">{plan.folderPath || 'Carpeta raíz'}</div><div className="mt-1"><span className="rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">{localProviderLabel(plan.providerId)}</span></div></div>
  </article>
);

const ExternalPlanListRow: React.FC<{
  plan: LocalPlan;
  selected: boolean;
  onToggleSelection: (fileId: string) => void;
  onOpen: (plan: LocalPlan) => void;
}> = ({ plan, selected, onToggleSelection, onOpen }) => (
  <article role="button" tabIndex={0} onClick={() => onOpen(plan)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(plan); } }} className="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-200 bg-white p-2 text-left transition hover:border-slate-400 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-300">
    <input type="checkbox" checked={selected} aria-label={`Seleccionar ${plan.name}`} onClick={(event) => event.stopPropagation()} onChange={() => onToggleSelection(plan.id)} className="ml-1 h-4 w-4 accent-slate-600" />
    <div className="h-16 w-24 shrink-0 overflow-hidden rounded bg-slate-100"><LocalPdfPreview plan={plan} /></div>
    <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold text-slate-700">{plan.name}</div><div className="mt-1 truncate text-[11px] text-slate-500">{plan.folderPath || 'Carpeta raíz'}</div><span className="mt-1 inline-block rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">{localProviderLabel(plan.providerId)}</span></div>
  </article>
);

const LocalPdfPreview: React.FC<{ plan: LocalPlan }> = ({ plan }) => {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let objectUrl = '';
    setSrc('');
    if (!plan.handle.getFile) return undefined;
    void plan.handle.getFile().then((file) => {
      objectUrl = URL.createObjectURL(file);
      setSrc(objectUrl);
    });
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [plan]);
  return <div className="relative aspect-[1.45] overflow-hidden rounded-md bg-slate-100 shadow-inner">{src ? <iframe src={`${src}#page=1&view=FitH&toolbar=0&navpanes=0`} title={plan.name} tabIndex={-1} className="pointer-events-none absolute left-0 top-0 h-[180%] w-full origin-top scale-[1.01] border-0 bg-white" /> : <div className="absolute inset-0 grid place-items-center text-slate-400"><LoaderCircle size={25} className="animate-spin" /></div>}<div className="pointer-events-none absolute inset-0 border border-slate-200/80" /></div>;
};

const LocalPlanViewer: React.FC<{ plan: LocalPlan; onClose: () => void }> = ({ plan, onClose }) => {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let objectUrl = '';
    if (!plan.handle.getFile) return undefined;
    void plan.handle.getFile().then((file) => { objectUrl = URL.createObjectURL(file); setSrc(objectUrl); });
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [plan]);
  return <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/70 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={`Plano ${plan.name}`}><div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"><header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3"><div className="min-w-0"><div className="truncate font-semibold text-slate-900">{plan.name}</div><div className="text-xs text-slate-500">{localProviderLabel(plan.providerId)} · {plan.folderPath || 'Carpeta raíz'}</div></div><button type="button" onClick={onClose} aria-label="Cerrar visor" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={20} /></button></header><div className="min-h-0 flex-1 bg-slate-200">{src ? <iframe src={`${src}#page=1&view=FitH`} title={plan.name} className="h-full w-full border-0 bg-white" /> : <LoadingState label="Cargando PDF..." />}</div></div></div>;
};

const PlanCard: React.FC<PlanCardProps> = ({ document, folderLabel, onOpen, selected, onToggleSelection }) => {
  const categoryStyle = document.folder_source === 'acc_autodesk'
    ? 'bg-slate-200 text-slate-700'
    : FOLDERS.find((folder) => folder.id === document.folder)?.color ?? 'bg-blue-100 text-blue-800';
  return (
    <article
      role="button"
      tabIndex={0}
      aria-label={`Abrir plano ${document.name}`}
      onClick={() => onOpen(document)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(document);
        }
      }}
      className="group relative min-w-0 cursor-pointer rounded-lg border border-transparent bg-white text-left transition hover:border-blue-200 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-200"
    >
      {onToggleSelection && (
        <input
          type="checkbox"
          checked={Boolean(selected)}
          aria-label={`Seleccionar ${document.name}`}
          onClick={(event) => event.stopPropagation()}
          onChange={() => onToggleSelection(document.file_id)}
          className="absolute left-2 top-2 z-10 h-4 w-4 accent-blue-700"
        />
      )}
      <PlanPdfPreview fileId={document.file_id} name={document.name} />
      <div className="min-w-0 px-1 pt-2">
        <div className="truncate text-sm font-semibold text-blue-600 group-hover:text-blue-800" title={document.name}>{document.name}</div>
        <div className="mt-1 truncate text-[11px] uppercase text-slate-500">{document.zone && document.level ? `PLANO DE ${document.zone} · ${document.level}` : 'PLANO SIN CLASIFICAR'}</div>
        <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
          <span className={`rounded px-1.5 py-0.5 font-semibold ${categoryStyle}`}>{folderLabel(document.folder)}</span>
          <span className="inline-flex items-center gap-1"><Clock3 size={12} /> {formatDate(document.uploaded_at)}</span>
          {document.highlight && <MapPin size={13} className="text-cyan-600" aria-label="Ubicación marcada" />}
        </div>
      </div>
    </article>
  );
};

const PlanPdfPreview: React.FC<{ fileId: string; name: string }> = ({ fileId, name }) => {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl = '';
    setSrc('');
    setFailed(false);
    void projectService.getFileContentBlob(fileId)
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => setFailed(true));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fileId]);

  return (
    <div className="relative aspect-[1.45] overflow-hidden rounded-md bg-slate-100 shadow-inner">
      {src && !failed ? (
        <iframe
          src={`${src}#page=1&view=FitH&toolbar=0&navpanes=0&scrollbar=0`}
          title={`Vista previa de ${name}`}
          tabIndex={-1}
          className="pointer-events-none absolute left-0 top-0 h-[180%] w-full origin-top scale-[1.01] border-0 bg-white"
        />
      ) : (
        <div className="absolute inset-0 grid place-items-center text-slate-400">
          {failed ? <FileText size={34} /> : <LoaderCircle size={25} className="animate-spin" />}
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 border border-slate-200/80" />
    </div>
  );
};

const LoadingState: React.FC<{ label?: string }> = ({ label = 'Cargando planos...' }) => (
  <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
    <LoaderCircle size={18} className="animate-spin" /> {label}
  </div>
);

export default PlanosTab;
