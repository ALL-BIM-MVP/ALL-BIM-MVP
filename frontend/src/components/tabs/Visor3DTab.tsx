import { appAlert, appConfirm } from '../../context/AppDialogProvider';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom'
import {
  Upload, FileText, X, Maximize2, Minimize2, FileSearch, Box,
  Search, RefreshCw, FileDown,
  HardDrive, CloudDownload, Eye, Cpu, CheckCircle2, AlertTriangle, Loader2, Info,
  FileStack, Layers, Settings, FileSpreadsheet, Building2, FlaskConical, RotateCcw, Lock, Save, ChevronRight
} from 'lucide-react';
import IFCViewer, { IFCViewerHandle } from '../IFCViewer/IFCViewer';
import { parseIfcHeader, IfcFileInfo } from '../IFCViewer/utils/parseIfcHeader';
import { convertIfcToFragmentsClientSide } from '../IFCViewer/workers/fragmentsImportWorkerClient';
import { UploadSimple, X as XIcon } from '@phosphor-icons/react';
import PartidasTree from './Metrados/PartidasTree';
import ClassificationConfigModal from './Metrados/ClassificationConfigModal';
import VerificacionElementosModal from './Metrados/VerificacionElementosModal';
import type { EstadoElementosData } from './Metrados/verificacionElementos';
import {
  IfcFile,
  IfcStatus,
  IfcProcessingMode,
  IfcSpecialty,
  IfcDocument,
  IfcDocumentVersion,
  IfcDocumentContext,
  ClassificationOverrideInput,
  listProjectIfcFiles,
  getFileContentArrayBuffer,
  getIfcProcessStatus,
  uploadAndProcessIfcFile,
  processExistingIfcFile,
  pollIfcProcessStatus,
  listIfcSpecialties,
  listIfcDocuments,
  getClassificationConfig,
  getAvailableElementoConjuntoFields,
  exportToExcel,
  getPartidasTree,
  classificationDryRun,
  getElementMetrado,
} from '../../services/ifcfiles.service';
import type { PartidaNode, ClassificationDryRunResult, AvailableElementoConjuntoFields } from '../../services/ifcfiles.service';
import { projectService } from '../../services/project.service';
import { getMyModuleAccess } from '../../services/module.service';
import type { ModuleAccess } from '../../services/module.service';
import { BASE_URL } from '../../services/api';
import { useAuth } from '../../context/AuthContext';

interface Visor3DTabProps {
  projectId: number;
  isActive?: boolean; 
  estadoElementos?: EstadoElementosData | null;
  onVerificationConfigSaved?: () => void;
}

type PanelStatus = 'unprocessed' | 'properties_ready' | 'processing' | 'done' | 'error';

type IfcPropertyOption = { property_set: string; property_name: string };

const IfcPropertySelect: React.FC<{
  id: string;
  label: string;
  helpText: string;
  placeholder: string;
  value: string;
  options: IfcPropertyOption[];
  hasError?: boolean;
  onChange: (value: string) => void;
}> = ({ id, label, helpText, placeholder, value, options, hasError = false, onChange }) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setSearch('');
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const frameId = window.requestAnimationFrame(() => {
      menuRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [open]);

  const selectedOption = options.find((option) =>
    `${option.property_set}\u0000${option.property_name}` === value
  );
  const filteredOptions = options.filter((option) =>
    `${option.property_set} ${option.property_name}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  );
  const optionLabel = (option: IfcPropertyOption) =>
    option.property_set ? `${option.property_set} · ${option.property_name}` : option.property_name;

  const selectOption = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
    setSearch('');
  };

  return (
    <div
      ref={containerRef}
      className="block"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setOpen(false);
          setSearch('');
        }
      }}
    >
      <span className={`block text-xs font-medium ${hasError ? 'text-red-700' : 'text-slate-700'}`}>{label}</span>
      <span className={`block mt-0.5 text-[11px] ${hasError ? 'text-red-600' : 'text-slate-500'}`}>{helpText}</span>
      <button
        id={`${id}-trigger`}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-options`}
        onClick={() => setOpen((previous) => !previous)}
        className={`w-full mt-1 flex items-center justify-between gap-2 px-3 py-1.5 border rounded text-sm text-left outline-none focus:ring-2 ${
          hasError ? 'border-red-500 focus:ring-red-300' : 'border-gray-200 focus:ring-[#0056b3]'
        }`}
      >
        <span className={selectedOption ? 'truncate text-slate-800' : 'truncate text-slate-500'}>
          {selectedOption ? optionLabel(selectedOption) : placeholder}
        </span>
        <ChevronRight size={14} className={`shrink-0 text-slate-500 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {hasError && <span className="block mt-0.5 text-[11px] text-red-600">Campo obligatorio.</span>}
      {open && (
        <div ref={menuRef} id={`${id}-options`} className="mt-1 scroll-mb-2 border border-gray-200 rounded bg-white shadow-sm">
          {options.length > 5 && (
            <input
              autoFocus
              aria-label={`Buscar ${label.toLocaleLowerCase()}`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar propiedad"
              className="w-full px-3 py-1.5 border-b border-gray-100 text-xs outline-none"
            />
          )}
          <div className="max-h-60 overflow-y-auto">
            <button
              type="button"
              aria-pressed={!value}
              onClick={() => selectOption('')}
              className="w-full px-3 py-1.5 text-left text-xs text-slate-500 hover:bg-blue-50"
            >
              Sin selección
            </button>
            {filteredOptions.map((option) => {
              const optionValue = `${option.property_set}\u0000${option.property_name}`;
              return (
                <button
                  key={optionValue}
                  type="button"
                  aria-pressed={value === optionValue}
                  onClick={() => selectOption(optionValue)}
                  className={`w-full px-3 py-1.5 text-left text-xs hover:bg-blue-50 ${
                    value === optionValue ? 'bg-blue-50 text-[#0056b3] font-medium' : 'text-slate-700'
                  }`}
                >
                  {optionLabel(option)}
                </button>
              );
            })}
            {filteredOptions.length === 0 && (
              <p className="px-3 py-2 text-xs text-slate-500">No hay coincidencias.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const InfoRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <p className="text-[9px] font-semibold text-slate-400 uppercase tracking-wider">{label}</p>
    <p className="text-xs text-slate-700">{value || '—'}</p>
  </div>
);

function formatBytes(bytesStr: string): string {
  const bytes = Number(bytesStr);
  if (!Number.isFinite(bytes)) return '—';
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

const FEDERATED_SELECTION_PREFIX = 'federated-selection:';

type FederatedIfcInfo = {
  fileName: string;
  info: IfcFileInfo;
};

function getFederatedSelectionId(projectId: number): string {
  return `${FEDERATED_SELECTION_PREFIX}${projectId}`;
}

function isFederatedSelection(fileId: string | null): boolean {
  return fileId?.startsWith(FEDERATED_SELECTION_PREFIX) === true;
}

function buildFederatedSelection(projectId: number, files: IfcFile[]): IfcFile | null {
  if (files.length === 0) return null;

  const totalBytes = files.reduce((total, file) => {
    const size = Number(file.file_size);
    return Number.isFinite(size) ? total + size : total;
  }, 0);
  const latestUpload = files
    .map((file) => file.uploaded_at)
    .sort()
    .at(-1) ?? new Date().toISOString();
  const first = files[0];

  return {
    ...first,
    file_id: getFederatedSelectionId(projectId),
    name: 'Federado',
    file_size: String(totalBytes),
    uploaded_at: latestUpload,
    ifc_document_id: null,
    ifc_document_name: null,
    version_number: null,
    is_current: true,
    specialty_code: 'federado',
    specialty_name: `Incluye ${files.length} archivos IFC`,
  };
}

// Mensaje más claro para códigos de error puntuales del backend — sin
// esto, IFC_INVALID_CONTENT (subiste algo que no es un IFC de verdad)
// se mostraba con el mensaje genérico de un 500/422 cualquiera. Para
// cualquier otro código (o si no vino ninguno), se cae al mensaje que
// mandó el backend, como siempre.
function friendlyIfcErrorMessage(err: any): string {
  if (err?.code === 'IFC_INVALID_CONTENT') {
    return 'El archivo subido no es un IFC válido (no tiene el encabezado ISO-10303-21 esperado). Verificá que sea el archivo correcto.';
  }
  return err?.message || 'Error al subir/procesar el archivo.';
}

// Aplana el árbol de partidas para la vista previa del Excel — mismos
// datos que arma la hoja "Resumido" del backend (escribirResumen en
// ifc-excel-export.service.ts: ITEM/DESCRIPCIÓN/UND/TOTAL, indentado
// por profundidad), solo que acá se renderiza como tabla HTML en vez
// de escribirse a un .xlsx.
function flattenPartidaTree(nodes: PartidaNode[], depth = 0): { node: PartidaNode; depth: number }[] {
  const out: { node: PartidaNode; depth: number }[] = [];
  for (const node of nodes) {
    out.push({ node, depth });
    out.push(...flattenPartidaTree(node.children, depth + 1));
  }
  return out;
}

function formatTotal(value: number | null): string {
  if (value === null || value === undefined) return '';
  return value.toLocaleString('es-PE', { maximumFractionDigits: 2 });
}

function formatElapsed(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function ifcStatusToPanelStatus(status: IfcStatus): PanelStatus {
  if (status === 'done') return 'done';
  if (status === 'properties_ready') return 'properties_ready';
  if (status === 'processing') return 'processing';
  if (status === 'error') return 'error';
  return 'unprocessed';
}

const IfcStatusBadge: React.FC<{ status: IfcFile['ifc_status'] }> = ({ status }) => {
  if (status === 'done') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
        <CheckCircle2 size={11} /> Procesado
      </span>
    );
  }
  if (status === 'processing') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
        <Loader2 size={11} className="animate-spin" /> Procesando
      </span>
    );
  }
  if (status === 'properties_ready') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
        <CheckCircle2 size={11} /> Propiedades listas
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-50 text-red-700 border border-red-200">
        <AlertTriangle size={11} /> Error
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
      Sin procesar
    </span>
  );
};

const VersionBadge: React.FC<{ versionNumber: number | null; isCurrent: boolean | null }> = ({ versionNumber, isCurrent }) => {
  if (versionNumber === null) return null;
  return (
    <span className="inline-flex items-center gap-1">
      <span className="text-[10px] font-semibold text-slate-500">v{versionNumber}</span>
      {isCurrent === false && (
        <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">
          versión anterior
        </span>
      )}
    </span>
  );
};

const Visor3DTab: React.FC<Visor3DTabProps> = ({
  projectId,
  isActive = true,
  estadoElementos,
  onVerificationConfigSaved,
}) => {
  const { user } = useAuth();

  const [metradosAccess, setMetradosAccess] = useState<ModuleAccess | null>(null);
  useEffect(() => {
    let cancelled = false;
    getMyModuleAccess(projectId, 'metrados')
      .then((access) => { if (!cancelled) setMetradosAccess(access); })
      .catch((err) => console.error('Error al obtener permisos de Metrados:', err));
    return () => { cancelled = true; };
  }, [projectId]);
  const canUpload = metradosAccess?.permissions.upload ?? false;
  const canProcess = metradosAccess?.permissions.process ?? false;
  const canConfigure = metradosAccess?.permissions.configure ?? false;
  const canExport = metradosAccess?.permissions.export ?? false;

  // Fase 5 — exportación a Excel: en vez de descargar directo, se genera
  // (el backend ya lo guarda como archivo del proyecto de una, no hay
  // endpoint separado para "generar sin guardar") y se muestra una vista
  // previa con los mismos datos de la hoja "Resumido" del Excel (mismo
  // árbol que ya usa PartidasTree), con 3 opciones: Guardar (dejarlo
  // como está — ya está guardado), Descargar, o Cancelar (borra el
  // archivo recién creado, usando el mismo endpoint de eliminar archivo
  // que ya usa ArchivosTab — no hace falta nada nuevo del backend).
  const [exportingExcel, setExportingExcel] = useState(false);
  const [excelPreview, setExcelPreview] = useState<{
    fileId: string;
    fileName: string;
    tree: PartidaNode[];
  } | null>(null);
  const [cancelingExcelPreview, setCancelingExcelPreview] = useState(false);

  const [ifcFile, setIfcFile] = useState<File | null>(null);
  const [ifcArrayBuffer, setIfcArrayBuffer] = useState<ArrayBuffer | null>(null);
  // IFC guardados vigentes que se muestran juntos en la vista federada.
  const [federatedIfcBuffers, setFederatedIfcBuffers] = useState<ArrayBuffer[]>([]);
  const [federatedIfcFileIds, setFederatedIfcFileIds] = useState<string[]>([]);
  // Fragments como camino principal: se descarga/genera un .frag y se
  // le pasa a IFCViewer aparte de ifcArrayBuffer (ver fragmentsBuffer
  // en IFCViewer.tsx), que lo prefiere en cuanto está disponible — ver
  // loadBufferIntoViewer más abajo para las dos formas de conseguirlo
  // (ya generado en el servidor, o convertido acá mismo en el
  // navegador) y loadTokenRef para no dejar que la conversión de un
  // archivo viejo pise al que se cargó después.
  const [fragmentsArrayBuffer, setFragmentsArrayBuffer] = useState<ArrayBuffer | null>(null);
  const loadTokenRef = useRef(0);
  const [ifcLoading, setIfcLoading] = useState(false);
  const [syncingIfc, setSyncingIfc] = useState(false);
  const [ifcInfo, setIfcInfo] = useState<IfcFileInfo | null>(null);
  const [federatedIfcInfos, setFederatedIfcInfos] = useState<FederatedIfcInfo[]>([]);
  const [activePanelTab, setActivePanelTab] = useState<'resumen' | 'metrados'>('resumen');
  const [infoPopoverOpen, setInfoPopoverOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activePanel, setActivePanel] = useState<'metrados' | 'verification' | null>(null);
  const panelOpen = activePanel !== null;
  const verificationOpen = activePanel === 'verification';

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchId, setSearchId] = useState('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const viewerRef = useRef<IFCViewerHandle>(null);

  const [currentFileId, setCurrentFileId] = useState<string | null>(null);
  const [panelStatus, setPanelStatus] = useState<PanelStatus>('unprocessed');
  const [processingModeInProgress, setProcessingModeInProgress] = useState<IfcProcessingMode | null>(null);
  const [panelErrorMessage, setPanelErrorMessage] = useState<string | null>(null);

  // El visor individual usa Fragments y el federado usa el cargador
  // multi-IFC. Ambos exponen las mismas herramientas, pero no deben
  // compartir el estado interno de una sesión anterior (elemento
  // seleccionado, aislamiento, filtros, mediciones o corte). Al cambiar la
  // composición se remonta el componente completo, igual que al abrir un
  // IFC separado, y se evita que un estado antiguo deje el modelo vacío o
  // dirija una acción al archivo anterior.
  const viewerSessionKey = federatedIfcFileIds.length > 1
    ? `federated:${federatedIfcFileIds.join('|')}`
    : `single:${currentFileId ?? ifcFile?.name ?? 'local'}`;

  // Cronómetro del cartel "Procesando archivo..." — el backend no manda
  // ningún porcentaje de avance (agregarlo tocaría todo el pipeline de
  // procesamiento), así que en vez de prometer una duración que no se
  // cumple para archivos grandes, se muestra cuánto tiempo real lleva.
  const [processingElapsed, setProcessingElapsed] = useState(0);
  useEffect(() => {
    if (panelStatus !== 'processing') {
      setProcessingElapsed(0);
      return;
    }
    const startedAt = Date.now();
    const id = setInterval(() => {
      setProcessingElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [panelStatus]);

  // "Reanudar": recuerda (por proyecto, en este navegador) cuál fue el
  // último archivo que quedó cargado, y lo vuelve a cargar solo la
  // próxima vez que se entra a esta pestaña — sin esto, cada vez había
  // que ir a buscarlo de nuevo aunque fuera el mismo de siempre. Se
  // guarda recién cuando terminó bien (panelStatus 'done'), no en
  // cualquier estado intermedio.
  useEffect(() => {
    if (!currentFileId || panelStatus !== 'done') return;
    try {
      localStorage.setItem(`lastIfcFile:${projectId}`, currentFileId);
    } catch {
      // localStorage puede fallar (modo privado, cuota llena) — no es
      // crítico, simplemente no se podrá reanudar la próxima vez.
    }
  }, [currentFileId, panelStatus, projectId]);

  const [showEntryPopover, setShowEntryPopover] = useState<'center' | 'floating' | null>(null);
  const entryPopoverRef = useRef<HTMLDivElement>(null);
  const localInputRef = useRef<HTMLInputElement>(null);

  const [pendingLocalFile, setPendingLocalFile] = useState<File | null>(null);
  const [pendingLocalBuffer, setPendingLocalBuffer] = useState<ArrayBuffer | null>(null);

  const [showDocumentModal, setShowDocumentModal] = useState(false);
  const [showPropertySaveConfirmation, setShowPropertySaveConfirmation] = useState(false);
  const [fileAwaitingContext, setFileAwaitingContext] = useState<File | null>(null);
  const [documentMode, setDocumentMode] = useState<'new' | 'version'>('new');
  // "Reprocesar" (force=true) reusa este mismo modal — pero solo el
  // paso de clasificación (abajo), sin el paso de "documento nuevo vs
  // versión" (no aplica: el service ignora esos campos en un reproceso,
  // ver ProcessIfcMetradosBodySchema). Así la persona puede elegir la
  // configuración antes de reprocesar, respetando los candados del
  // proyecto (mode_locked/property_prefix_locked) igual que al subir.
  const [isReprocessFlow, setIsReprocessFlow] = useState(false);
  const [modalProcessingMode, setModalProcessingMode] = useState<IfcProcessingMode>('all');
  const [propertiesExtractedForModal, setPropertiesExtractedForModal] = useState(false);
  const [specialties, setSpecialties] = useState<IfcSpecialty[]>([]);
  const [specialtiesLoading, setSpecialtiesLoading] = useState(false);
  const [selectedSpecialtyId, setSelectedSpecialtyId] = useState<number | null>(null);
  const [newDocumentName, setNewDocumentName] = useState('');
  const [documents, setDocuments] = useState<IfcDocument[]>([]);
  const [currentDocumentVersions, setCurrentDocumentVersions] = useState<IfcDocumentVersion[]>([]);
  const [documentsLoading, setDocumentsLoading] = useState(false);
  const [documentSearch, setDocumentSearch] = useState('');
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);

  // Fase 4 — overrides de clasificación en el modal de subida
  const [projectConfig, setProjectConfig] = useState<Awaited<ReturnType<typeof getClassificationConfig>> | null>(null);
  const [availableIfcProperties, setAvailableIfcProperties] = useState<AvailableElementoConjuntoFields['ifc_properties']>([]);
  // "Usar la del proyecto (Manual)" no decía QUÉ propiedades usa eso —
  // antes había que cerrar este modal e ir a "Configuración de
  // clasificación" aparte para saberlo. En vez de mostrarlo siempre
  // (agranda el formulario para el caso común, que es 'norma'), queda
  // oculto detrás de este toggle — cero espacio de más hasta que se pide.
  const [showProjectManualDetail, setShowProjectManualDetail] = useState(false);
  // 'norma' — antes no existía esta opción: si el proyecto por defecto
  // era 'manual', no había forma de pisarlo hacia la norma técnica del
  // sistema para una subida/reproceso puntual (bug real, encontrado
  // con uso — ver ClassificationOverrideInput en ifcfiles.service.ts).
  const [overrideMode, setOverrideMode] = useState<'project' | 'norma' | 'manual'>('project');
  const [overrideManualFields, setOverrideManualFields] = useState({
    code_property_set: '',
    code_property_name: '',
    description_property_set: '',
    description_property_name: '',
    unit_property_set: '',
    unit_property_name: '',
  });
  const [overridePrefixMode, setOverridePrefixMode] = useState<'project' | 'custom'>('project');
  const [overridePrefix, setOverridePrefix] = useState('');
  const [propertyProcessingError, setPropertyProcessingError] = useState<string | null>(null);
  const [validationScope, setValidationScope] = useState<'none' | 'document' | 'process'>('none');

  const classificationPropertyOptions = [...availableIfcProperties];
  const configuredClassificationFields = [
    projectConfig?.fields?.[0]?.code_property_name
      ? { property_set: projectConfig.fields[0].code_property_set ?? '', property_name: projectConfig.fields[0].code_property_name }
      : null,
    projectConfig?.fields?.[0]?.description_property_name
      ? { property_set: projectConfig.fields[0].description_property_set ?? '', property_name: projectConfig.fields[0].description_property_name }
      : null,
    projectConfig?.fields?.[0]?.unit_property_name
      ? { property_set: projectConfig.fields[0].unit_property_set ?? '', property_name: projectConfig.fields[0].unit_property_name }
      : null,
    overrideManualFields.code_property_name
      ? { property_set: overrideManualFields.code_property_set, property_name: overrideManualFields.code_property_name }
      : null,
    overrideManualFields.description_property_name
      ? { property_set: overrideManualFields.description_property_set, property_name: overrideManualFields.description_property_name }
      : null,
    overrideManualFields.unit_property_name
      ? { property_set: overrideManualFields.unit_property_set, property_name: overrideManualFields.unit_property_name }
      : null,
  ].filter((property): property is { property_set: string; property_name: string } => property !== null);
  configuredClassificationFields.forEach((current) => {
    if (!classificationPropertyOptions.some((option) =>
      option.property_set === current.property_set && option.property_name === current.property_name
    )) {
      classificationPropertyOptions.push(current);
    }
  });

  const classificationPropertyValue = (propertySet: string, propertyName: string): string =>
    propertyName ? `${propertySet}\u0000${propertyName}` : '';

  const updateOverrideProperty = (
    propertySetKey: 'code_property_set' | 'description_property_set' | 'unit_property_set',
    propertyNameKey: 'code_property_name' | 'description_property_name' | 'unit_property_name',
    value: string,
  ) => {
    if (!value) {
      setOverrideManualFields((previous) => ({ ...previous, [propertySetKey]: '', [propertyNameKey]: '' }));
      return;
    }
    const separator = value.indexOf('\u0000');
    setOverrideManualFields((previous) => ({
      ...previous,
      [propertySetKey]: separator >= 0 ? value.slice(0, separator) : '',
      [propertyNameKey]: separator >= 0 ? value.slice(separator + 1) : value,
    }));
  };

  // Consolidación punto 5 — "Probar" (dry-run) el override manual antes
  // de confirmar la subida. Corre contra fileAwaitingContext (el File
  // local, todavía NO subido al servidor) — por eso classificationDryRun
  // lo manda como multipart, no por file_id. Se resetea cada vez que se
  // cambia algún campo del override para no mostrar un resultado viejo.
  const [dryRunRunning, setDryRunRunning] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<ClassificationDryRunResult | null>(null);
  const [dryRunError, setDryRunError] = useState<string | null>(null);

  const handleDryRun = async () => {
    if (!fileAwaitingContext || !overrideManualFields.code_property_name) return;
    setDryRunRunning(true);
    setDryRunError(null);
    setDryRunResult(null);
    try {
      const result = await classificationDryRun(projectId, fileAwaitingContext, {
        property_prefix: overridePrefixMode === 'custom' ? (overridePrefix || undefined) : (projectConfig?.property_prefix ?? undefined),
        code_property_set: overrideManualFields.code_property_set || undefined,
        code_property_name: overrideManualFields.code_property_name,
        description_property_set: overrideManualFields.description_property_set || undefined,
        description_property_name: overrideManualFields.description_property_name || undefined,
        unit_property_set: overrideManualFields.unit_property_set || undefined,
        unit_property_name: overrideManualFields.unit_property_name || undefined,
      });
      setDryRunResult(result);
    } catch (err: any) {
      setDryRunError(err.message || 'Error al probar la configuración.');
    } finally {
      setDryRunRunning(false);
    }
  };

  // Cualquier cambio en los campos manuales o el prefijo deja el último
  // resultado de "Probar" desactualizado.
  useEffect(() => {
    setDryRunResult(null);
    setDryRunError(null);
  }, [overrideManualFields, overridePrefixMode, overridePrefix]);

  // Fase 4 — modal de configuración
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [partidasRefreshKey, setPartidasRefreshKey] = useState(0);

  useEffect(() => {
    if (!showDocumentModal) return;
    let cancelled = false;
    // Reprocesar no usa el paso "documento nuevo vs versión" (ver
    // isReprocessFlow más arriba) — no hace falta gastar estos dos
    // requests en ese caso.
    if (!isReprocessFlow) {
      setSpecialtiesLoading(true);
      setDocumentsLoading(true);
      listIfcSpecialties()
        .then((list) => { if (!cancelled) setSpecialties(list); })
        .catch((err) => console.error('Error al cargar especialidades:', err))
        .finally(() => { if (!cancelled) setSpecialtiesLoading(false); });
      listIfcDocuments(projectId)
        .then((list) => { if (!cancelled) setDocuments(list); })
        .catch((err) => console.error('Error al cargar documentos IFC:', err))
        .finally(() => { if (!cancelled) setDocumentsLoading(false); });
    }
    Promise.all([
      getClassificationConfig(projectId),
      getAvailableElementoConjuntoFields(projectId),
    ])
      .then(([config, fields]) => {
        if (cancelled) return;
        setProjectConfig(config);
        setAvailableIfcProperties(fields.ifc_properties);
      })
      .catch((err) => console.error('Error al cargar config de clasificación:', err));
    return () => { cancelled = true; };
  }, [showDocumentModal, projectId, isReprocessFlow]);

  // El panel de propiedades necesita el historial del documento IFC que
  // realmente está abierto, no el OwnerHistory de un elemento aislado.
  // Se consulta también al reanudar un archivo guardado, aunque el modal
  // de subida nunca se haya abierto en esta sesión.
  useEffect(() => {
    if (!currentFileId || panelStatus === 'unprocessed') {
      setCurrentDocumentVersions([]);
      return;
    }
    let cancelled = false;
    listIfcDocuments(projectId)
      .then((list) => {
        if (cancelled) return;
        setDocuments(list);
        const currentDocument = list.find((document) =>
          document.versions.some((version) => String(version.ifc_file_id) === String(currentFileId)),
        );
        setCurrentDocumentVersions(currentDocument?.versions ?? []);
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('Error al cargar el historial de versiones IFC:', err);
          setCurrentDocumentVersions([]);
        }
      });
    return () => { cancelled = true; };
  }, [currentFileId, panelStatus, projectId]);

  const filteredDocuments = documents.filter((d) =>
    d.name.toLowerCase().includes(documentSearch.trim().toLowerCase())
  );

  const documentNameKey = (name: string) =>
    name.replace(/\.[^.]+$/, '').trim().toLowerCase();

  // Al guardar un IFC local, si ya existe un documento con el mismo nombre,
  // se propone automáticamente como destino para crear la siguiente versión.
  // El usuario todavía puede elegir otro documento desde la lista.
  useEffect(() => {
    if (
      !showDocumentModal
      || isReprocessFlow
      || documentMode !== 'version'
      || selectedDocumentId
      || !fileAwaitingContext
      || documents.length === 0
    ) return;

    const fileKey = documentNameKey(fileAwaitingContext.name);
    const matchingDocument = documents.find((document) =>
      documentNameKey(document.name) === fileKey
      || document.versions.some((version) => documentNameKey(version.name) === fileKey)
    );
    if (matchingDocument) setSelectedDocumentId(matchingDocument.ifc_document_id);
  }, [showDocumentModal, isReprocessFlow, documentMode, selectedDocumentId, fileAwaitingContext, documents]);

  const closeDocumentModal = () => {
    setShowDocumentModal(false);
    setShowPropertySaveConfirmation(false);
    setValidationScope('none');
    setFileAwaitingContext(null);
    setIsReprocessFlow(false);
    setModalProcessingMode('all');
    setPropertiesExtractedForModal(false);
    setShowProjectManualDetail(false);
    setDocumentMode('new');
    setSelectedSpecialtyId(null);
    setNewDocumentName('');
    setDocumentSearch('');
    setSelectedDocumentId(null);
    setOverrideMode('project');
    setOverrideManualFields({
      code_property_set: '',
      code_property_name: '',
      description_property_set: '',
      description_property_name: '',
      unit_property_set: '',
      unit_property_name: '',
    });
    setOverridePrefixMode('project');
    setOverridePrefix('');
    setPropertyProcessingError(null);
    setProjectConfig(null);
    setDryRunResult(null);
    setDryRunError(null);
  };

  const isDocumentContextReady =
    documentMode === 'new' ? selectedSpecialtyId !== null : selectedDocumentId !== null;
  const specialtyFieldHasError =
    validationScope !== 'none' && !isReprocessFlow && documentMode === 'new' && selectedSpecialtyId === null;
  const documentFieldHasError =
    validationScope !== 'none' && !isReprocessFlow && documentMode === 'version' && selectedDocumentId === null;
  const codeFieldHasError =
    validationScope === 'process' && overrideMode === 'manual' && !overrideManualFields.code_property_name;

  const focusModalField = (fieldId: string) => {
    const field = document.getElementById(fieldId);
    if (!(field instanceof HTMLElement)) return;
    field.scrollIntoView({ behavior: 'smooth', block: 'center' });
    field.focus({ preventScroll: true });
  };

  const focusDocumentContext = () => {
    focusModalField(documentMode === 'new' ? 'ifc-specialty-select' : 'ifc-document-search');
  };

  const [showLoadedModal, setShowLoadedModal] = useState(false);
  const [loadedTab, setLoadedTab] = useState<'procesados' | 'no_procesados' | 'federados'>('procesados');
  const [loadedFiles, setLoadedFiles] = useState<IfcFile[]>([]);
  const [loadedLoading, setLoadedLoading] = useState(false);
  const [loadedError, setLoadedError] = useState<string | null>(null);
  const [loadedSearch, setLoadedSearch] = useState('');
  const [selectedLoadedFileId, setSelectedLoadedFileId] = useState<string | null>(null);
  const [applyingSelection, setApplyingSelection] = useState(false);
  // Para seguimiento de obra, el selector del visor debe mostrar todo el
  // historial IFC desde el inicio, no solamente la versión vigente.
  const [onlyCurrentVersions, setOnlyCurrentVersions] = useState(false);

  const closeSearchOnInteract = () => {
    if (searchOpen) setSearchOpen(false);
  };

  const [panelWidth, setPanelWidth] = useState(384);
  const [isResizing, setIsResizing] = useState(false);
  const MIN_PANEL_WIDTH = 280;
  const MAX_PANEL_WIDTH = 640;
  const isResizingRef = useRef(false);
  const resizeStartXRef = useRef(0);
  const resizeStartWidthRef = useRef(384);

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    isResizingRef.current = true;
    setIsResizing(true);
    resizeStartXRef.current = e.clientX;
    resizeStartWidthRef.current = panelWidth;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };
 const handleClearSelectionInViewer = useCallback(() => {
  viewerRef.current?.clearSelection?.();
}, []);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizingRef.current) return;
      const delta = resizeStartXRef.current - e.clientX;
      const newWidth = Math.min(
        MAX_PANEL_WIDTH,
        Math.max(MIN_PANEL_WIDTH, resizeStartWidthRef.current + delta)
      );
      setPanelWidth(newWidth);
    };
    const handleMouseUp = () => {
      if (!isResizingRef.current) return;
      isResizingRef.current = false;
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  useEffect(() => {
    if (!showEntryPopover) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (entryPopoverRef.current && !entryPopoverRef.current.contains(event.target as Node)) {
        setShowEntryPopover(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showEntryPopover]);

  const loadBufferIntoViewer = (
    buffer: ArrayBuffer,
    sourceFile: File | null,
    ifcFileId?: string,
    options?: {
      federateCurrentFiles?: boolean;
      federatedBuffers?: Array<{ fileId: string; buffer: ArrayBuffer }>;
      federatedFileNames?: string[];
    },
  ) => {
    // Copia ANTES de hacer cualquier otra cosa con `buffer` — más abajo
    // se guarda el ORIGINAL para el eventual respaldo web-ifc (si
    // Fragments termina fallando del todo) y esta copia es la que se
    // transfiere a la conversión/worker, para no arriesgar que ambos
    // caminos terminen peleándose por el mismo buffer.
    const bufferForFragments = buffer.slice(0);

    setIfcInfo(parseIfcHeader(buffer));
    setFederatedIfcInfos([]);
    setIfcFile(sourceFile);

    // A propósito NO se llama setIfcArrayBuffer(buffer) acá — Fragments
    // es el camino principal ahora: mientras se resuelve (bajar el
    // .frag ya generado, o convertir en el navegador si hace falta), no
    // se muestra nada por web-ifc para después tener que tirarlo y
    // recargar todo de nuevo por Fragments (esto además fue la causa
    // real de la carrera de "efecto que corre dos veces con el mismo
    // buffer ya transferido" que arreglé antes en useModelLoader.ts).
    // ifcArrayBuffer solo se termina seteando si Fragments falla de
    // verdad (ver el catch más abajo) — ahí sí, como último recurso.
    setIfcArrayBuffer(null);
    setFederatedIfcBuffers([]);
    setFederatedIfcFileIds([]);

    // Token de esta carga puntual — si el usuario cambia de archivo
    // mientras la conversión/descarga de abajo todavía está en vuelo
    // (puede tardar bastante, sobre todo la conversión en el
    // navegador), el resultado tardío no debe pisar el archivo nuevo
    // que ya está en pantalla.
    const myToken = ++loadTokenRef.current;
    setFragmentsArrayBuffer(null);

    // La selección "Federado" del modal ya trae los archivos que forman
    // la composición. Se inyectan juntos en el visor y no se vuelve a
    // consultar la federación automática del proyecto.
    if (options?.federatedBuffers && options.federatedBuffers.length > 1) {
      const federatedBuffers = options.federatedBuffers;
      const federatedInfos = federatedBuffers.map((item, index) => ({
        fileName: options.federatedFileNames?.[index] ?? `IFC ${index + 1}`,
        info: parseIfcHeader(item.buffer),
      }));
      setIfcArrayBuffer(federatedBuffers[0].buffer);
      setFederatedIfcBuffers(federatedBuffers.map((item) => item.buffer));
      setFederatedIfcFileIds(federatedBuffers.map((item) => item.fileId));
      setFederatedIfcInfos(federatedInfos);
      setIfcInfo(federatedInfos[0]?.info ?? parseIfcHeader(federatedBuffers[0].buffer));
      setIfcLoading(false);
      return;
    }

    // Cubre TODO el tiempo de espera hasta que hay algo para mostrar —
    // antes este spinner solo tapaba la lectura del archivo local
    // (rápida), no la descarga/conversión a Fragments de acá abajo
    // (la parte que de verdad tarda); sin esto, después de elegir
    // "Solo graficar"/"Procesar" parecía que no pasaba nada.
    setIfcLoading(true);
    const stopLoadingIfCurrent = () => { if (loadTokenRef.current === myToken) setIfcLoading(false); };

    (async () => {
      // En las cargas normales desde el proyecto, conserva todos los IFC
      // vigentes de sus especialidades en una sola escena. La selección
      // explícita del modal puede desactivar esta federación para mostrar
      // únicamente el archivo que eligió el usuario.
      if (ifcFileId && options?.federateCurrentFiles !== false) {
        try {
          const currentFiles = await listProjectIfcFiles(projectId, true, true);
          if (currentFiles.length > 1) {
            const buffers = await Promise.all(
              currentFiles.map((file) => getFileContentArrayBuffer(file.file_id)),
            );
            if (loadTokenRef.current === myToken) {
              const federatedInfos = buffers.map((fileBuffer, index) => ({
                fileName: currentFiles[index]?.name ?? `IFC ${index + 1}`,
                info: parseIfcHeader(fileBuffer),
              }));
              setIfcArrayBuffer(buffers[0] ?? buffer);
              setFederatedIfcBuffers(buffers);
              setFederatedIfcFileIds(currentFiles.map((file) => file.file_id));
              setFragmentsArrayBuffer(null);
              setFederatedIfcInfos(federatedInfos);
              setIfcInfo(federatedInfos[0]?.info ?? parseIfcHeader(buffers[0] ?? buffer));
              stopLoadingIfCurrent();
            }
            return;
          }
        } catch (err) {
          console.warn('[Visor3DTab] no se pudo cargar la vista federada; se usará el archivo seleccionado:', err);
        }
      }

      // Camino rápido: si este archivo ya pasó por el backend y tiene
      // un .frag generado ahí (ifcFileId conocido), usar ESE — es
      // trabajo de conversión que ya está hecho, no tiene sentido
      // repetirlo en el navegador.
      if (ifcFileId) {
        try {
          const status = await getIfcProcessStatus(ifcFileId);
          if (status.fragments_file_id) {
            const fragBuffer = await getFileContentArrayBuffer(status.fragments_file_id);
            if (loadTokenRef.current === myToken) setFragmentsArrayBuffer(fragBuffer);
            stopLoadingIfCurrent();
            return;
          }
        } catch (err) {
          console.warn('[Fragments] no se pudo traer el .frag ya generado, se intenta convertir en el navegador:', err);
        }
      }

      // Camino de conversión en el navegador — para "Solo graficar"
      // (el archivo nunca se sube, así que nunca va a tener un
      // ifcFileId/.frag del servidor) y también como respaldo si el
      // camino rápido de arriba falló o el backend todavía no terminó
      // de generar el suyo. Corre en un Worker aparte (ver
      // fragmentsImportWorker.ts) para no trabar la UI durante los
      // ~15-25s reales que mide esta conversión en el backend.
      try {
        const fragBuffer = await convertIfcToFragmentsClientSide(bufferForFragments);
        if (loadTokenRef.current === myToken) setFragmentsArrayBuffer(fragBuffer);
      } catch (err) {
        console.warn('[Fragments] no se pudo convertir a Fragments en el navegador, se cae al camino de siempre (web-ifc):', err);
        // Último recurso — recién ACÁ se muestra algo por web-ifc, y
        // solo porque Fragments genuinamente no se pudo armar (no como
        // paso intermedio de todos los casos).
        if (loadTokenRef.current === myToken) setIfcArrayBuffer(buffer);
      } finally {
        stopLoadingIfCurrent();
      }
    })();
  };

  // Intenta reanudar el último archivo recordado para este proyecto —
  // corre una sola vez por proyecto (esta pestaña se monta una sola vez
  // y queda montada, ver el comentario en DashboardProjects.tsx). Si el
  // archivo recordado ya no existe, no es la versión vigente, o
  // cualquier otra cosa falla, simplemente no reanuda nada — se cae al
  // selector de siempre, sin mostrar ningún error (reanudar es una
  // comodidad, no algo de lo que dependa poder usar el visor).
  const resumedForProjectRef = useRef<number | null>(null);
  useEffect(() => {
    if (resumedForProjectRef.current === projectId) return;
    resumedForProjectRef.current = projectId;

    let lastId: string | null;
    try {
      lastId = localStorage.getItem(`lastIfcFile:${projectId}`);
    } catch {
      return;
    }
    if (!lastId) return;

    (async () => {
      try {
        const files = await listProjectIfcFiles(projectId, true, true);
        const match = files.find((f) => f.file_id === lastId);
        if (!match) {
          localStorage.removeItem(`lastIfcFile:${projectId}`);
          return;
        }

        const buffer = await getFileContentArrayBuffer(match.file_id);
        loadBufferIntoViewer(buffer, new File([buffer], match.name, { type: match.mime_type }), match.file_id);
        setCurrentFileId(match.file_id);
        setPanelStatus(ifcStatusToPanelStatus(match.ifc_status));
        setPanelErrorMessage(match.ifc_error_message ?? null);
      } catch {
        // ver comentario de arriba: fallar acá no es un error visible.
      }
    })();
  }, [projectId]);

  const runProcessing = useCallback(
    async ({
      file,
      existingFileId,
      documentContext,
      classificationOverride,
      force,
      processingMode = 'all',
    }: {
      file: File | null;
      existingFileId: string | null;
      documentContext?: IfcDocumentContext;
      classificationOverride?: ClassificationOverrideInput;
      force?: boolean;
      processingMode?: IfcProcessingMode;
    }): Promise<Awaited<ReturnType<typeof pollIfcProcessStatus>> | null> => {
      setPanelStatus('processing');
      setProcessingModeInProgress(processingMode);
      setPanelErrorMessage(null);
      try {
        let ifcFileId: string;
        if (existingFileId) {
          const initial = await processExistingIfcFile(
            projectId, existingFileId, force, classificationOverride, processingMode
          );
          ifcFileId = String(initial.ifc_file_id ?? existingFileId);
        } else if (file && documentContext) {
          const initial = await uploadAndProcessIfcFile(
            projectId, file, documentContext, classificationOverride, processingMode
          );
          ifcFileId = String(initial.ifc_file_id);
        } else {
          throw new Error('No hay archivo para procesar.');
        }
        setCurrentFileId(ifcFileId);

        const final = await pollIfcProcessStatus(ifcFileId);
        setPanelStatus(
          final.status === 'done' ? 'done'
            : final.status === 'properties_ready' ? 'properties_ready'
              : 'error'
        );
        if (final.status === 'error') {
          setPanelErrorMessage(final.error_message || 'Error al procesar el archivo.');
        }
        // Reprocesar (force=true) mantiene el mismo ifcFileId de
        // siempre — el key de PartidasTree (más abajo) no cambia solo,
        // así que sin esto el árbol se quedaría mostrando las partidas
        // viejas hasta salir y volver a entrar.
        if (final.status === 'done' && force) {
          setPartidasRefreshKey(prev => prev + 1);
        }
        return final;
      } catch (err: any) {
        console.error('Error al procesar el archivo IFC:', err);
        setPanelStatus('error');
        setPanelErrorMessage(friendlyIfcErrorMessage(err));
        return null;
      } finally {
        setProcessingModeInProgress(null);
      }
    },
    [projectId]
  );

  // Fase 5 — descargar archivo
  const handleDownloadFile = async (fileId: string, fileName: string) => {
    try {
      const token = localStorage.getItem('accessToken');
      const res = await fetch(`${BASE_URL}/api/files/${fileId}/content?download=true`, {
        headers: {
          Authorization: token ? `Bearer ${token}` : '',
        },
      });
      if (!res.ok) {
        throw new Error(`Error al descargar (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err: any) {
      appAlert(err.message || 'Error al descargar el archivo');
    }
  };

  // Fase 5 — generar el Excel (el backend lo guarda como archivo del
  // proyecto, igual que siempre) y mostrar una vista previa en vez de
  // descargarlo automático — la descarga queda como acción explícita
  // desde el modal de vista previa (ver excelPreview).
  const handleExportExcel = async () => {
    if (!currentFileId) return;
    setExportingExcel(true);
    try {
      const result = await exportToExcel(currentFileId);
      const tree = await getPartidasTree(currentFileId);
      setExcelPreview({ fileId: result.file_id, fileName: result.name, tree });
    } catch (err: any) {
      appAlert(err.message || 'Error al generar el Excel');
    } finally {
      setExportingExcel(false);
    }
  };

  // "Guardar": no hay nada que hacer — el backend ya lo guardó al
  // generarlo — así que solo cierra la vista previa.
  const handleSaveExcelPreview = () => {
    setExcelPreview(null);
  };

  // "Cancelar" (y también la X / click afuera): como el backend no tiene
  // un modo "generar sin guardar", cancelar significa borrar el archivo
  // que se acaba de crear — mismo endpoint que ya usa ArchivosTab para
  // eliminar cualquier archivo del proyecto.
  const handleCancelExcelPreview = async () => {
    if (!excelPreview) return;
    setCancelingExcelPreview(true);
    try {
      await projectService.deleteProjectFile(projectId, excelPreview.fileId);
      setExcelPreview(null);
    } catch (err: any) {
      appAlert(err.message || 'No se pudo cancelar/eliminar el Excel generado.');
    } finally {
      setCancelingExcelPreview(false);
    }
  };

  const openLocalPicker = () => {
    setShowEntryPopover(null);
    localInputRef.current?.click();
  };

  const handleLocalFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIfcLoading(true);
    try {
      const buffer = await file.arrayBuffer();
      setPendingLocalFile(file);
      setPendingLocalBuffer(buffer);
    } catch (err) {
      console.error('Error al leer el archivo IFC:', err);
    } finally {
      setIfcLoading(false);
    }
  };

  const handleChooseSoloGraficar = () => {
    if (!pendingLocalFile || !pendingLocalBuffer) return;
    loadBufferIntoViewer(pendingLocalBuffer, pendingLocalFile);
    setCurrentFileId(null);
    setPanelStatus('unprocessed');
    setPanelErrorMessage(null);
    setActivePanelTab('resumen');
    setPendingLocalFile(null);
    setPendingLocalBuffer(null);
  };

  const handleChooseProcesar = () => {
    if (!pendingLocalFile || !pendingLocalBuffer) return;

    loadBufferIntoViewer(pendingLocalBuffer, pendingLocalFile);
    setActivePanelTab('metrados');

    setFileAwaitingContext(pendingLocalFile);
    setPendingLocalFile(null);
    setPendingLocalBuffer(null);
    setIsReprocessFlow(false);
    setModalProcessingMode('all');
    setPropertiesExtractedForModal(false);
    setValidationScope('none');

    setShowDocumentModal(true);
  };

  // Compartido entre el flujo de subida (handleConfirmDocumentContext)
  // y el de reprocesar (handleConfirmReprocess) — las dos partes del
  // override son independientes entre sí (ver el comentario largo en
  // ifc-classification.schema.ts, backend).
  const buildClassificationOverride = (): ClassificationOverrideInput | undefined => {
    let classificationOverride: ClassificationOverrideInput | undefined;

    if (overrideMode === 'manual') {
      classificationOverride = {
        mode: 'manual',
        code_property_set: overrideManualFields.code_property_set || undefined,
        code_property_name: overrideManualFields.code_property_name,
        description_property_set: overrideManualFields.description_property_set || undefined,
        description_property_name: overrideManualFields.description_property_name || undefined,
        unit_property_set: overrideManualFields.unit_property_set || undefined,
        unit_property_name: overrideManualFields.unit_property_name || undefined,
      };
    } else if (overrideMode === 'norma') {
      // No necesita ningún campo de propiedad — el backend lo resuelve
      // solo con el mode.
      classificationOverride = { mode: 'norma' };
    }

    if (overridePrefixMode === 'custom') {
      if (!classificationOverride) classificationOverride = {};
      classificationOverride.property_prefix = overridePrefix;
    }

    return classificationOverride;
  };

  const handleConfirmDocumentContext = async () => {
    if (!fileAwaitingContext || panelStatus === 'processing') return;
    setValidationScope('process');
    if (!isDocumentContextReady) {
      focusDocumentContext();
      return;
    }
    if (overrideMode === 'manual' && !overrideManualFields.code_property_name) {
      focusModalField('ifc-property-code-trigger');
      return;
    }

    const documentContext: IfcDocumentContext =
      documentMode === 'new'
        ? { specialtyId: selectedSpecialtyId!, documentName: newDocumentName.trim() || undefined }
        : { replacesIfcDocumentId: selectedDocumentId! };

    const classificationOverride = buildClassificationOverride();
    const fileToProcess = fileAwaitingContext;
    closeDocumentModal();

    await runProcessing({
      file: fileToProcess,
      existingFileId: null,
      documentContext,
      classificationOverride,
    });
  };

  const runPropertiesExtraction = async (usesExistingFile: boolean) => {
    if (!fileAwaitingContext || panelStatus === 'processing') return;
    setPropertyProcessingError(null);
    const documentContext: IfcDocumentContext | undefined = usesExistingFile
      ? undefined
      : documentMode === 'new'
        ? { specialtyId: selectedSpecialtyId!, documentName: newDocumentName.trim() || undefined }
        : { replacesIfcDocumentId: selectedDocumentId! };

    const result = await runProcessing({
      file: usesExistingFile ? null : fileAwaitingContext,
      existingFileId: usesExistingFile ? currentFileId : null,
      documentContext,
      classificationOverride: overridePrefixMode === 'custom'
        ? { property_prefix: overridePrefix }
        : undefined,
      force: usesExistingFile,
      processingMode: 'properties',
    });
    if (result?.status !== 'properties_ready') {
      if (!usesExistingFile && result) {
        setIsReprocessFlow(true);
      }
      setPropertyProcessingError('No se pudieron procesar las propiedades del archivo.');
      return;
    }

    setPropertiesExtractedForModal(true);
    setIsReprocessFlow(true);
    setModalProcessingMode('metrados');
    try {
      const fields = await getAvailableElementoConjuntoFields(projectId);
      setAvailableIfcProperties(fields.ifc_properties);
    } catch (err: any) {
      setPropertyProcessingError(err.message || 'No se pudieron cargar las propiedades recién extraídas.');
    }
  };

  const handleProcessOnlyProperties = async () => {
    if (!fileAwaitingContext || panelStatus === 'processing') return;
    const usesExistingFile = isReprocessFlow || propertiesExtractedForModal;
    if (usesExistingFile && !currentFileId) return;
    if (!usesExistingFile && !isDocumentContextReady) {
      setValidationScope('document');
      focusDocumentContext();
      return;
    }

    if (!usesExistingFile) {
      setShowPropertySaveConfirmation(true);
      return;
    }

    await runPropertiesExtraction(true);
  };

  const handleConfirmPropertySave = async () => {
    setShowPropertySaveConfirmation(false);
    await runPropertiesExtraction(false);
  };

  // "Reprocesar" — a diferencia de handleConfirmDocumentContext, no
  // manda documentContext: el service lo ignora en un reproceso (el
  // ifc_files/ifc_documents ya existe, ver ProcessIfcMetradosBodySchema
  // en el backend), la única parte que de verdad aplica es el override
  // de clasificación.
  const handleConfirmReprocess = async () => {
    if (!currentFileId || panelStatus === 'processing') return;
    setValidationScope('process');
    if (overrideMode === 'manual' && !overrideManualFields.code_property_name) {
      focusModalField('ifc-property-code-trigger');
      return;
    }
    const classificationOverride = buildClassificationOverride();
    const processingMode = modalProcessingMode;
    closeDocumentModal();
    await runProcessing({
      file: null,
      existingFileId: currentFileId,
      force: true,
      classificationOverride,
      processingMode,
    });
  };

  const cancelPendingLocal = () => {
    setPendingLocalFile(null);
    setPendingLocalBuffer(null);
  };

  const handleProcesarDesdeMetrados = () => {
    if (panelStatus === 'properties_ready') {
      handleReprocesarMetrados();
    } else if (currentFileId) {
      runProcessing({ file: null, existingFileId: currentFileId });
    } else if (ifcFile) {
      setFileAwaitingContext(ifcFile);
      setIsReprocessFlow(false);
      setModalProcessingMode('all');
      setValidationScope('none');
      setShowDocumentModal(true);
    }
  };

  const handleGuardarArchivo = () => {
    if (panelStatus === 'processing') return;
    if (currentFileId) {
      alert('Este archivo ya está guardado en All-BIM.');
      return;
    }
    if (!ifcFile) {
      alert('Primero carga un archivo IFC para guardarlo en All-BIM.');
      return;
    }
    setDocumentMode('version');
    setSelectedDocumentId(null);
    setDocumentSearch('');
    setFileAwaitingContext(ifcFile);
    setShowDocumentModal(true);
  };

  // "Sincronizar" vuelve a procesar los IFC que ya están guardados en el
  // proyecto y recarga tanto el modelo como los metrados. No existe una
  // conexión directa con Revit desde el navegador: si la exportación cambió
  // en Revit, primero debe cargarse el nuevo IFC con "Cambiar IFC". Para un
  // IFC guardado, esta acción sí actualiza la representación procesada y la
  // tabla sin obligar al usuario a salir del visor.
  const handleSynchronize = async () => {
    if (syncingIfc || panelStatus === 'processing') return;

    const loadedSourceIds = federatedIfcFileIds.length > 1
      ? federatedIfcFileIds
      : currentFileId
        ? [currentFileId]
        : [];

    if (loadedSourceIds.length === 0) {
      alert('Este IFC todavía no está guardado en All-BIM. Selecciona la nueva exportación de Revit con “Cambiar IFC”.');
      openLocalPicker();
      return;
    }

    const confirmed = window.confirm(
      loadedSourceIds.length > 1
        ? `Se sincronizarán ${loadedSourceIds.length} exportaciones IFC y se actualizarán sus metrados. Puede tardar varios minutos. ¿Continuar?`
        : 'Se sincronizará la exportación IFC y se actualizarán sus metrados. Puede tardar varios minutos. ¿Continuar?'
    );
    if (!confirmed) return;

    setSyncingIfc(true);
    setPanelStatus('processing');
    setPanelErrorMessage(null);
    setIfcLoading(true);

    try {
      // Se procesan uno por uno para no saturar el worker del backend cuando
      // el visor está mostrando un federado con varios archivos.
      for (const fileId of loadedSourceIds) {
        await processExistingIfcFile(projectId, fileId, true);
        const final = await pollIfcProcessStatus(fileId);
        if (final.status === 'error') {
          throw new Error(final.error_message || `No se pudo sincronizar el IFC ${fileId}.`);
        }
      }

      // El backend conserva los mismos IDs al reprocesar, pero volvemos a
      // consultar la lista vigente para cargar el contenido y metadatos más
      // recientes, incluyendo todos los IFC que forman el federado.
      const currentFiles = await listProjectIfcFiles(projectId, true, true);
      const sourceFiles = currentFiles.filter((file) =>
        file.specialty_code?.toLowerCase() !== 'federado'
        && file.specialty_name?.toLowerCase() !== 'federado'
      );
      const filesToReload = sourceFiles.filter((file) => loadedSourceIds.includes(file.file_id));

      if (filesToReload.length === 0) {
        throw new Error('La sincronización terminó, pero no se encontraron los IFC actualizados para recargar.');
      }

      const buffers = await Promise.all(
        filesToReload.map((file) => getFileContentArrayBuffer(file.file_id)),
      );
      const firstFile = filesToReload[0];
      loadBufferIntoViewer(
        buffers[0],
        new File([buffers[0]], firstFile.name, { type: firstFile.mime_type }),
        firstFile.file_id,
        {
          federateCurrentFiles: false,
          federatedBuffers: buffers.length > 1
            ? filesToReload.map((file, index) => ({
                fileId: file.file_id,
                buffer: buffers[index],
              }))
            : undefined,
          federatedFileNames: filesToReload.map((file) => file.name),
        },
      );
      setCurrentFileId(firstFile.file_id);
      setPanelStatus('done');
      setPanelErrorMessage(null);
      setPartidasRefreshKey((previous) => previous + 1);
      alert(`Sincronización completada. Se actualizaron ${filesToReload.length} IFC${filesToReload.length === 1 ? '' : ' federados'} y sus metrados.`);
    } catch (err: any) {
      console.error('Error al sincronizar las exportaciones IFC:', err);
      setPanelStatus('error');
      setPanelErrorMessage(err.message || 'No se pudieron sincronizar las exportaciones IFC.');
      setIfcLoading(false);
      alert(err.message || 'No se pudieron sincronizar las exportaciones IFC.');
    } finally {
      setSyncingIfc(false);
    }
  };

  // "Reprocesar" (force=true) — el service ya lo soportaba, faltaba el
  // control en la UI. A diferencia de "Procesar archivo"/"Reintentar"
  // (que solo aplican si todavía no está en 'done'), esto vuelve a
  // correr el pipeline entero sobre un archivo ya procesado — por eso
  // abre el mismo modal de clasificación que usa la subida (en modo
  // reproceso, sin el paso de documento nuevo/versión), así se puede
  // ajustar la configuración antes de reprocesar en vez de repetir a
  // ciegas la de la última vez. El propio botón "Reprocesar" del modal
  // ya funciona como confirmación — no hace falta un window.confirm
  // encima.
  const handleReprocesar = async () => {
    if (!currentFileId) return;
    setModalProcessingMode('all');
    setPropertiesExtractedForModal(false);
    if (!ifcFile) {
      // No debería pasar (ifcFile se completa al cargar cualquier
      // archivo, ver loadBufferIntoViewer) — por las dudas, reprocesa
      // con la config del proyecto tal cual, sin mostrar el modal.
      const confirmed = await appConfirm(
        '¿Volver a procesar este archivo con la configuración del proyecto? Puede tardar varios minutos.'
      );
      if (!confirmed) return;
      runProcessing({ file: null, existingFileId: currentFileId, force: true });
      return;
    }
    setFileAwaitingContext(ifcFile);
    setIsReprocessFlow(true);
    setValidationScope('none');
    setShowDocumentModal(true);
  };

  const handleReprocesarMetrados = () => {
    if (!currentFileId) return;
    setModalProcessingMode('metrados');
    setPropertiesExtractedForModal(false);
    if (!ifcFile) {
      runProcessing({
        file: null,
        existingFileId: currentFileId,
        force: true,
        processingMode: 'metrados',
      });
      return;
    }
    setFileAwaitingContext(ifcFile);
    setIsReprocessFlow(true);
    setValidationScope('none');
    setShowDocumentModal(true);
  };

  const fetchLoadedFiles = useCallback(async () => {
    setLoadedLoading(true);
    setLoadedError(null);
    try {
      if (loadedTab === 'federados') {
        const currentFiles = await listProjectIfcFiles(projectId, true, true);
        const sourceFiles = currentFiles.filter((file) =>
          file.specialty_code?.toLowerCase() !== 'federado'
          && file.specialty_name?.toLowerCase() !== 'federado'
        );
        const federatedSelection = buildFederatedSelection(projectId, sourceFiles);
        setLoadedFiles(federatedSelection ? [federatedSelection] : []);
        return;
      }

      const processed = loadedTab === 'procesados'
        ? true
        : loadedTab === 'no_procesados'
          ? false
          : undefined;
      const files = await listProjectIfcFiles(projectId, processed, onlyCurrentVersions);
      setLoadedFiles(files);
    } catch (err: any) {
      setLoadedError(err.message || 'Error al cargar los archivos del proyecto');
    } finally {
      setLoadedLoading(false);
    }
  }, [projectId, loadedTab, onlyCurrentVersions]);

  useEffect(() => {
    if (showLoadedModal) {
      fetchLoadedFiles();
    }
  }, [showLoadedModal, fetchLoadedFiles]);

  const openLoadedModal = () => {
    setShowEntryPopover(null);
    setSelectedLoadedFileId(null);
    setLoadedSearch('');
    setLoadedTab('procesados');
    setShowLoadedModal(true);
  };

  const filteredLoadedFiles = loadedFiles.filter((f) =>
    f.name.toLowerCase().includes(loadedSearch.trim().toLowerCase())
  );

  const handleApplyLoadedSelection = async () => {
    if (!selectedLoadedFileId) return;
    const selected = loadedFiles.find((f) => f.file_id === selectedLoadedFileId);
    setApplyingSelection(true);
    try {
      if (isFederatedSelection(selectedLoadedFileId)) {
        const currentFiles = await listProjectIfcFiles(projectId, true, true);
        const sourceFiles = currentFiles.filter((file) =>
          file.specialty_code?.toLowerCase() !== 'federado'
          && file.specialty_name?.toLowerCase() !== 'federado'
        );
        if (sourceFiles.length === 0) {
          throw new Error('No hay archivos IFC procesados para crear el federado.');
        }

        const buffers = await Promise.all(
          sourceFiles.map((file) => getFileContentArrayBuffer(file.file_id)),
        );
        const firstFile = sourceFiles[0];
        loadBufferIntoViewer(
          buffers[0],
          new File([buffers[0]], firstFile.name, { type: firstFile.mime_type }),
          undefined,
          {
            federateCurrentFiles: false,
            federatedBuffers: sourceFiles.map((file, index) => ({
              fileId: file.file_id,
              buffer: buffers[index],
            })),
            federatedFileNames: sourceFiles.map((file) => file.name),
          },
        );
        setCurrentFileId(firstFile.file_id);
        setPanelStatus('done');
        setPanelErrorMessage(null);
        setActivePanelTab('resumen');
        setShowLoadedModal(false);
        return;
      }

      const buffer = await getFileContentArrayBuffer(selectedLoadedFileId);
      loadBufferIntoViewer(
        buffer,
        selected ? new File([buffer], selected.name, { type: selected.mime_type }) : null,
        selectedLoadedFileId,
        { federateCurrentFiles: false },
      );

      setCurrentFileId(selectedLoadedFileId);
      const initialStatus = ifcStatusToPanelStatus(selected?.ifc_status ?? null);
      setPanelStatus(initialStatus);
      setPanelErrorMessage(selected?.ifc_error_message ?? null);
      setActivePanelTab('resumen');
      setShowLoadedModal(false);

      if (initialStatus === 'processing') {
        try {
          const final = await pollIfcProcessStatus(selectedLoadedFileId);
          setPanelStatus(ifcStatusToPanelStatus(final.status));
          if (final.status === 'error') {
            setPanelErrorMessage(final.error_message || 'Error al procesar el archivo.');
          }
        } catch (err: any) {
          setPanelStatus('error');
          setPanelErrorMessage(err.message || 'Error al consultar el estado del procesamiento.');
        }
      }
    } catch (err: any) {
      console.error('Error al cargar el archivo seleccionado:', err);
      setLoadedError(err.message || 'No se pudo cargar el archivo seleccionado.');
    } finally {
      setApplyingSelection(false);
    }
  };

  const clearIFC = () => {
    setIfcFile(null);
    setIfcArrayBuffer(null);
    setFederatedIfcBuffers([]);
    setFederatedIfcFileIds([]);
    setFragmentsArrayBuffer(null);
    setIfcInfo(null);
    setCurrentFileId(null);
    setPanelStatus('unprocessed');
    setPanelErrorMessage(null);
    setActivePanelTab('resumen');
  };

  const handleSearchById = async () => {
    const value = searchId.trim();
    if (!value) {
      setSearchError('Ingresá un ID numérico o un GUID IFC');
      return;
    }
    setSearchError(null);
    const found = await viewerRef.current?.selectByIdOrGuid(value);
    if (!found) {
      setSearchError('No se encontró ningún elemento con ese ID o GUID');
    }
  };

  const handleSelectAllInViewer = useCallback((
    expressIds: number[],
    globalIds?: (string | null)[],
    sourceFileIds?: (string | null)[],
  ) => {
    if (expressIds.length === 0) {
      viewerRef.current?.clearIsolation();
      viewerRef.current?.clearSelection();
      return;
    }
    // El flujo de una partida debe conservar la UX del IFC individual:
    // aislar el conjunto, resaltarlo y encuadrarlo. Antes solo se aplicaba
    // la atenuación, por eso una partida como SUB ZAPATA parecía no estar
    // seleccionada en el federado.
    viewerRef.current?.selectGroupInViewer(
      expressIds,
      globalIds,
      { focus: true, showPopup: false },
      sourceFileIds,
    );
  }, []);

  const handleSelectGroupInViewer = useCallback((
    expressIds: number[],
    globalIds?: (string | null)[],
    options?: { focus?: boolean; showPopup?: boolean },
    sourceFileIds?: (string | null)[],
  ) => {
    viewerRef.current?.selectGroupInViewer(expressIds, globalIds, options, sourceFileIds);
  }, []);

  const handleSelectVerificationRowInViewer = useCallback((
    expressIds: number[],
    globalIds: (string | null)[],
    sourceFileIds: (string | null)[],
  ) => {
    viewerRef.current?.selectGroupInViewer(
      expressIds,
      globalIds,
      { focus: true, showPopup: true },
      sourceFileIds,
    );
  }, []);

  // Botón "Partida" del popup Ocultar/Aislar/Cortar (IFCViewer.tsx) —
  // búsqueda inversa por elemento: a qué partida pertenece, si
  // pertenece a alguna. focusPartida dispara el salto directo a esa
  // pantalla de detalle dentro de PartidasTree (ver ese componente);
  // onFocusPartidaHandled lo vuelve a null para que un segundo click en
  // el MISMO elemento (mismo partida_id) dispare el efecto de nuevo.
  const [focusPartida, setFocusPartida] = useState<{
    partida_id: number; code: string; description: string; unit: string | null; expressId: number; source_file_id?: string;
  } | null>(null);

  const handleViewElementInMetrados = useCallback(async (expressId: number, globalId?: string) => {
    const sourceFileIds = federatedIfcFileIds.length > 0
      ? federatedIfcFileIds
      : currentFileId ? [currentFileId] : [];
    if (sourceFileIds.length === 0) return;
    try {
      for (const sourceFileId of sourceFileIds) {
        const result = await getElementMetrado(sourceFileId, expressId, globalId);
        if (!result.partida) continue;
        setActivePanel('metrados');
        setFocusPartida({ ...result.partida, expressId, source_file_id: sourceFileId });
        return;
      }
      if (!globalId) {
        appAlert('Este elemento no está clasificado en ninguna partida.');
      } else {
        appAlert('No se encontró la partida de este elemento en los IFC cargados.');
      }
    } catch (err: any) {
      appAlert(err.message || 'No se pudo buscar la partida de este elemento.');
    }
  }, [currentFileId, federatedIfcFileIds]);

  const EntryPopover: React.FC<{ align?: 'center' | 'up' }> = ({ align = 'center' }) => (
    <div
      ref={entryPopoverRef}
      className={`absolute z-[10100] bg-white rounded shadow-2xl border border-gray-200 p-2 w-52 ${
        align === 'up' ? 'bottom-full mb-2 left-1/2 -translate-x-1/2' : 'top-full mt-2 left-1/2 -translate-x-1/2'
      }`}
    >
      <button
        onClick={openLocalPicker}
        className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors text-left"
      >
        <HardDrive size={16} className="text-[#0056b3]" />
        nuevo archivo
      </button>
      <button
        onClick={openLoadedModal}
        className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors text-left"
      >
        <CloudDownload size={16} className="text-[#0056b3]" />
        mis archivos
      </button>
    </div>
  );

  return (
    <div className="h-full">
      <input
        ref={localInputRef}
        type="file"
        accept=".ifc,.IFC"
        className="hidden"
        onChange={handleLocalFileSelected}
      />

      <div
        className={
          isFullscreen
            ? "fixed inset-0 z-[9999] bg-[#6B7280] flex flex-col overflow-hidden"
            : "w-full h-full bg-[#2D3B4E] flex flex-col overflow-hidden relative"
        }
      >
        <div className="flex-1 min-h-0 flex relative overflow-hidden @container">

          <div
            className="flex-1 flex flex-col items-center justify-center text-gray-700 relative overflow-hidden bg-[#EEEEEE]"
            onMouseDown={closeSearchOnInteract}
            onWheel={closeSearchOnInteract}
          >
            {ifcLoading ? (
              <div className="flex flex-col items-center justify-center h-full">
                <div className="text-center text-gray-700">
                  <div className="w-12 h-12 border-4 border-[#0056b3] border-t-transparent rounded-full animate-spin mx-auto"></div>
                  <p className="mt-4">Cargando archivo IFC...</p>
                </div>
              </div>
            ) : (ifcArrayBuffer || fragmentsArrayBuffer || federatedIfcBuffers.length > 0) ? (
              <IFCViewer
                key={viewerSessionKey}
                ref={viewerRef}
                fileBuffer={ifcArrayBuffer}
                fileBuffers={federatedIfcBuffers}
                fragmentsBuffer={federatedIfcBuffers.length > 1 ? null : fragmentsArrayBuffer}
                preserveIfcCoordinates={federatedIfcBuffers.length > 1}
                projectId={projectId}
                viewCubeRightOffset={panelOpen ? panelWidth : 0}
                viewerLeftOffset={40}
                viewCubeVisible={isActive}
                isActive={isActive}
                onViewElementInMetrados={handleViewElementInMetrados}
                fileName={federatedIfcFileIds.length > 1 ? 'Federado' : ifcFile?.name}
                sourceFileIds={federatedIfcFileIds}
                versionHistory={currentDocumentVersions}
                metradosOpen={activePanel === 'metrados'}
                onToggleMetrados={() => setActivePanel((current) => current === 'metrados' ? null : 'metrados')}
                onOpenVerification={() => setActivePanel((current) => current === 'verification' ? null : 'verification')}
                verificationOpen={verificationOpen}
              />
            ) : (
              <div className="relative z-10 text-center flex flex-col items-center gap-4 px-6">
                <div className="w-16 h-16 rounded bg-slate-100/70 border border-slate-300/60 flex items-center justify-center">
                  <Box size={30} className="text-slate-500" />
                </div>
                <div>
                  <h3 className="text-xl font-semibold text-slate-600">Aún no hay ningún modelo aquí</h3>
                  <p className="text-slate-500 text-sm mt-1.5 max-w-xs mx-auto">
                    Carga tu archivo IFC exportado desde Revit para empezar a explorar el modelo en 3D.
                  </p>
                </div>

                <div className="relative">
                  <button
                    onClick={() => {
                      if (panelStatus === 'processing') return;
                      setShowEntryPopover(showEntryPopover === 'center' ? null : 'center');
                    }}
                    disabled={panelStatus === 'processing'}
                    title={panelStatus === 'processing' ? 'Esperá a que termine de procesar el archivo actual' : undefined}
                    className="cursor-pointer flex items-center gap-2 px-5 py-2.5 bg-[#0056b3] text-white rounded hover:bg-[#004494] transition-colors font-medium text-sm disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Upload size={16} />
                    Cargar archivo IFC
                  </button>
                  {showEntryPopover === 'center' && <EntryPopover align="center" />}
                </div>
                <p className="text-slate-400 text-xs">Formatos soportados: .ifc, .IFC</p>
              </div>
            )}
          </div>

          <div
            className={`absolute top-0 bottom-3 right-0 flex-shrink-0 flex flex-col p-5 text-slate-700 overflow-hidden bg-[#FFFFFF] shadow-2xl border-l border-slate-400/40 rounded z-[9500] max-w-[90cqw] ${
              panelOpen ? 'translate-x-0' : 'translate-x-full'
            } ${isResizing ? '' : 'transition-transform duration-300 ease-in-out'}`}
            style={{ width: `${panelWidth}px` }}
          >
            {panelOpen && (
              <div
                onMouseDown={handleResizeStart}
                className="absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[#0056b3]/30 active:bg-[#0056b3]/50 transition-colors z-10"
                title="Arrastrar para cambiar el ancho"
              />
            )}

            {verificationOpen ? (
              <VerificacionElementosModal
                projectId={projectId}
                estadoElementos={estadoElementos}
                onClose={() => setActivePanel(null)}
                onConfigSaved={onVerificationConfigSaved}
                onSelectInViewer={handleSelectVerificationRowInViewer}
                inline
              />
            ) : (
              <>
            <div className="flex-shrink-0">
              <div className="flex items-center flex-wrap gap-2.5 mb-3">
                <h2 className="text-lg font-bold text-[#0056b3] tracking-tight flex-shrink-0">Metrados</h2>
                {panelStatus === 'done' && (
                  <div
                    className="flex items-center justify-center w-4 h-4 rounded-full bg-emerald-50 border border-emerald-200 flex-shrink-0"
                    title="Metrados listos"
                  >
                    <CheckCircle2 size={10} className="text-emerald-600" />
                  </div>
                )}
                <div className="ml-auto flex items-center gap-1.5 flex-shrink-0">
                  {/* BOTÓN REPROCESAR — vuelve a correr el pipeline sobre
                      el mismo archivo (force=true), útil si cambió la
                      configuración de clasificación después de procesarlo. */}
                  {panelStatus === 'done' && canProcess && (
                    <button
                      onClick={handleReprocesar}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 text-xs font-semibold hover:border-[#0056b3] hover:text-[#0056b3] hover:bg-blue-50 transition-colors flex-shrink-0 whitespace-nowrap"
                      title="Volver a procesar este archivo"
                    >
                      <RotateCcw size={13} />
                      Reprocesar
                    </button>
                  )}
                  {panelStatus === 'done' && canProcess && (
                    <button
                      onClick={handleReprocesarMetrados}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 text-xs font-semibold hover:border-[#0056b3] hover:text-[#0056b3] hover:bg-blue-50 transition-colors flex-shrink-0 whitespace-nowrap"
                      title="Recalcular los metrados sin volver a guardar las propiedades"
                    >
                      <RotateCcw size={13} />
                      Solo metrados
                    </button>
                  )}
                  {/* BOTÓN EXPORTAR EXCEL */}
                  {panelStatus === 'done' && canExport && (
                    <button
                      onClick={handleExportExcel}
                      disabled={exportingExcel}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0 whitespace-nowrap"
                      title="Exportar a Excel"
                    >
                      {exportingExcel ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <FileSpreadsheet size={13} />
                      )}
                      Generar Excel 
                    </button>
                  )}
                  {/* BOTÓN CONFIGURACIÓN — antes solo lo veía quien tenía
                      permiso de "configure" (quedaba escondido del resto).
                      Ahora es visible para cualquiera con acceso al módulo;
                      quien no sea admin/owner del proyecto (ni tenga rol de
                      Administrador en Metrados) igual puede abrirlo, solo
                      que el modal se abre en modo lectura (ver
                      ClassificationConfigModal readOnly). */}
                  <button
                    onClick={() => setShowConfigModal(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 text-xs font-semibold hover:border-[#0056b3] hover:text-[#0056b3] hover:bg-blue-50 transition-colors flex-shrink-0 whitespace-nowrap"
                    title={canConfigure ? 'Configuración de clasificación' : 'Ver configuración de clasificación (solo lectura)'}
                  >
                    <Settings size={13} />
                    Configuración
                    {!canConfigure && <Eye size={12} className="text-slate-400" />}
                  </button>
                </div>
              </div>

              <div className="relative flex items-center gap-2 bg-slate-100/60 border border-slate-300/60 rounded px-2 py-1.5 mb-2.5">
                <div className={`w-5 h-5 rounded flex items-center justify-center flex-shrink-0 ${ifcFile ? 'bg-blue-100' : 'bg-slate-200'}`}>
  <Building2 size={11} className={ifcFile ? 'text-blue-600' : 'text-slate-400'} />
</div>
                <div className="min-w-0 flex-1">
                  {ifcFile ? (
                    <>
                      {federatedIfcInfos.length > 1 ? (
                        <div className="space-y-0.5 min-w-0">
                          {federatedIfcInfos.map(({ fileName }, index) => (
                            <p
                              key={`${fileName}-${index}`}
                              className="text-[11px] font-semibold text-slate-700 truncate leading-tight"
                              title={fileName}
                            >
                              {fileName}
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] font-semibold text-slate-700 truncate leading-tight" title={ifcFile.name}>
                          {ifcFile.name}
                        </p>
                      )}
                      <p className="text-[9px] text-slate-500 leading-tight">
                        {federatedIfcFileIds.length > 1
                          ? `${federatedIfcFileIds.length} IFC federados · Metrados consolidados`
                          : `${(ifcFile.size / 1024 / 1024).toFixed(2)} MB · Cargado`}
                      </p>
                    </>
                  ) : (
                    <p className="text-[9px] text-slate-500 leading-tight">
                      Carga un archivo IFC exportado desde Revit para ver el visor 3D y los metadatos automáticos por disciplina.
                    </p>
                  )}
                </div>

                {ifcInfo && (
                  <button
                    onClick={() => setInfoPopoverOpen((prev) => !prev)}
                    className={`w-6 h-6 flex-shrink-0 flex items-center justify-center rounded transition-colors ${
                      infoPopoverOpen ? 'bg-[#0056b3] text-white' : 'text-slate-400 hover:bg-slate-200 hover:text-slate-600'
                    }`}
                    title="Información del archivo IFC"
                  >
                    <Info size={13} />
                  </button>
                )}

                {infoPopoverOpen && ifcInfo && (
                  <div className="absolute top-full right-0 mt-1.5 z-50 w-72 bg-white rounded shadow-2xl border border-slate-200 p-3.5">
                    <div className="flex items-center justify-between mb-2.5">
                      <p className="text-xs font-bold text-slate-700">
                        {federatedIfcInfos.length > 1 ? 'Información del federado' : 'Información del IFC'}
                      </p>
                      <button
                        onClick={() => setInfoPopoverOpen(false)}
                        className="text-slate-400 hover:text-slate-600"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <div className="space-y-3 max-h-80 overflow-y-auto">
                      {(federatedIfcInfos.length > 1
                        ? federatedIfcInfos
                        : [{ fileName: ifcFile?.name ?? 'IFC', info: ifcInfo }]
                      ).map(({ fileName, info }, index) => (
                        <div key={`${fileName}-${index}`} className="space-y-2.5 border-b border-slate-100 pb-3 last:border-b-0 last:pb-0">
                          {federatedIfcInfos.length > 1 && (
                            <p className="text-[10px] font-semibold text-[#0056b3] break-all">{fileName}</p>
                          )}
                          <InfoRow label="Proyecto" value={info.projectName} />
                          <InfoRow label="Descripción" value={info.projectDescription} />
                          <InfoRow label="Nombre largo" value={info.projectLongName} />
                          <InfoRow label="Fecha de exportación" value={info.timestamp} />
                          <InfoRow label="Autor" value={info.author} />
                          <InfoRow label="Organización" value={info.organization} />
                          <InfoRow label="Software de origen" value={info.originatingSystem} />
                          <InfoRow label="Esquema IFC" value={info.schema} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {!ifcArrayBuffer && !fragmentsArrayBuffer && federatedIfcBuffers.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center gap-2 py-8">
                  <div className="w-12 h-12 rounded-full bg-slate-100/70 flex items-center justify-center">
                    <FileSearch size={22} className="text-slate-400" />
                  </div>
                  <p className="text-sm font-medium text-slate-500">Carga un archivo para ver los metrados</p>
                </div>
              ) : panelStatus === 'properties_ready' ? (
                <div className="rounded bg-amber-50 text-amber-900 border border-amber-200 p-6 flex flex-col items-center text-center gap-3">
                  <CheckCircle2 size={22} />
                  <p className="text-sm font-bold tracking-wide">PROPIEDADES listas</p>
                  <p className="text-xs text-amber-800">
                    Las propiedades del IFC ya se guardaron. Configura código, descripción y unidad para calcular los metrados.
                  </p>
                  {canProcess ? (
                    <button
                      onClick={handleReprocesarMetrados}
                      className="px-4 py-2 bg-[#0056b3] text-white rounded text-xs font-bold hover:bg-[#004494] transition-colors"
                    >
                      Procesar solo metrados
                    </button>
                  ) : (
                    <p className="text-xs text-slate-500 italic">
                      No tenés permiso para procesar archivos en este proyecto
                    </p>
                  )}
                </div>
              ) : panelStatus === 'unprocessed' ? (
                <div className="rounded bg-slate-200 text-slate-800 p-6 flex flex-col items-center text-center gap-3">
                  <p className="text-sm font-bold tracking-wide">ARCHIVO no procesado</p>
                  {canProcess ? (
                    <button
                      onClick={handleProcesarDesdeMetrados}
                      className="px-4 py-2 bg-[#0056b3] text-white rounded text-xs font-bold hover:bg-[#004494] transition-colors"
                    >
                      Procesar archivo
                    </button>
                  ) : (
                    <p className="text-xs text-slate-500 italic">
                      No tenés permiso para procesar archivos en este proyecto
                    </p>
                  )}
                  <p className="text-xs text-slate-600 mt-2">
                    Se requiere procesar para ver metrados
                  </p>
                </div>
              ) : panelStatus === 'processing' ? (
                <div className="rounded bg-slate-200 text-slate-800 p-6 flex flex-col items-center text-center gap-3">
                  <Loader2 size={22} className="animate-spin" />
                  <p className="text-sm font-bold tracking-wide">Procesando archivo...</p>
                  <p className="text-sm font-mono tabular-nums bg-white border border-slate-300 rounded px-2 py-0.5">
                    {formatElapsed(processingElapsed)}
                  </p>
                  <p className="text-xs text-slate-600">
                    Puede tardar varios minutos en archivos grandes — no
                    hace falta cerrar ni recargar la pestaña.
                  </p>
                </div>
              ) : panelStatus === 'error' ? (
                <div className="rounded bg-slate-200 text-slate-800 p-6 flex flex-col items-center text-center gap-3">
                  <AlertTriangle size={22} />
                  <p className="text-sm font-bold tracking-wide">Error al procesar</p>
                  <p className="text-xs text-slate-600">{panelErrorMessage || 'Ocurrió un error inesperado.'}</p>
                  {canProcess && (
                    <button
                      onClick={handleProcesarDesdeMetrados}
                      className="px-4 py-2 bg-[#0056b3] text-white rounded text-xs font-bold hover:bg-[#004494] transition-colors"
                    >
                      Reintentar
                    </button>
                  )}
                </div>
              ) : (
                <div className="h-full min-h-0">
                  {currentFileId && (
                    <PartidasTree
                      key={`${federatedIfcFileIds.join('-') || currentFileId}-${partidasRefreshKey}`}
                      ifcFileId={currentFileId}
                      ifcFileIds={federatedIfcFileIds.length > 0 ? federatedIfcFileIds : [currentFileId]}
                      currentUserId={user?.id ?? undefined}
                      onSelectAllInViewer={handleSelectAllInViewer}
                      onSelectGroupInViewer={handleSelectGroupInViewer}
                      onClearSelectionInViewer={handleClearSelectionInViewer}
                      focusPartida={focusPartida}
                      onFocusPartidaHandled={() => setFocusPartida(null)}
                    />
                  )}
                </div>
              )}
            </div>

              </>
            )}
          </div>

          {/* Centrada en el área VISIBLE del visor, no en el ancho total del
              contenedor: el panel de metrados es absolute con right:0 y no
              achica el visor por flex, así que sin este cálculo la barra
              queda corrida hacia la derecha cuando el panel está abierto o
              se agranda. Mismo criterio que viewCubeRightOffset (línea de
              arriba, IFCViewer) para el ViewCube. */}
          <div
            className={`absolute bottom-6 z-[9700] flex items-center bg-white/95 backdrop-blur-md border border-gray-200 rounded shadow-xl px-0.5 py-0.5 ${
              isResizing ? '' : 'transition-[left] duration-300 ease-in-out'
            }`}
            style={{
              left: panelOpen ? `calc(50% - ${panelWidth / 2}px)` : '50%',
              transform: 'translateX(-50%)',
            }}
          >

            <div className="relative">
              <button
                onClick={() => {
                  if (panelStatus === 'processing') return;
                  setShowEntryPopover(showEntryPopover === 'floating' ? null : 'floating');
                }}
                disabled={panelStatus === 'processing'}
                title={panelStatus === 'processing' ? 'Esperá a que termine de procesar el archivo actual' : undefined}
                className="flex flex-col items-center gap-0.5 px-2 py-1 rounded text-gray-700 hover:bg-gray-100 hover:text-[#0056b3] transition-colors duration-200 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-gray-700"
              >
                <UploadSimple size={14} weight="regular" />
                <span className="text-[9px] font-medium whitespace-nowrap">
                  {ifcFile ? 'Cambiar IFC' : 'Cargar IFC'}
                </span>
              </button>
              {showEntryPopover === 'floating' && <EntryPopover align="up" />}
            </div>

            {ifcFile && (
              <button
                onClick={clearIFC}
                className="flex flex-col items-center gap-0.5 px-2 py-1 rounded text-gray-500 hover:bg-red-50 hover:text-red-600 transition-colors duration-200"
              >
                <XIcon size={14} weight="regular" />
                <span className="text-[9px] font-medium whitespace-nowrap">Limpiar</span>
              </button>
            )}

            <button
              onClick={handleGuardarArchivo}
              disabled={!ifcFile || panelStatus === 'processing'}
              title={currentFileId ? 'Este archivo ya está guardado en All-BIM' : 'Guardar archivo en All-BIM'}
              className="flex flex-col items-center gap-0.5 px-2 py-1 rounded text-gray-700 hover:bg-gray-100 hover:text-[#0056b3] transition-colors duration-200 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-gray-700"
            >
              <Save size={14} />
              <span className="text-[9px] font-medium whitespace-nowrap">Guardar archivo</span>
            </button>

            <div className="w-px h-6 bg-gray-200 mx-0.5" />

            <div className="relative">
              <button
                onClick={() => setSearchOpen((prev) => !prev)}
                disabled={!ifcArrayBuffer && !fragmentsArrayBuffer && federatedIfcBuffers.length === 0}
                className={`flex flex-col items-center gap-0.5 px-2 py-1 rounded transition-colors duration-200 ${
                  searchOpen
                    ? 'bg-[#0056b3] text-white'
                    : 'text-gray-700 hover:bg-gray-100 hover:text-[#0056b3]'
                } ${!ifcArrayBuffer && !fragmentsArrayBuffer && federatedIfcBuffers.length === 0 ? 'opacity-40 cursor-not-allowed' : ''}`}
              >
                <Search size={14} />
                <span className="text-[9px] font-medium whitespace-nowrap">Buscar ID</span>
              </button>

              {searchOpen && (
                <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 bg-white rounded shadow-2xl border border-gray-200 p-3 w-56">
                  <p className="text-[11px] font-semibold text-slate-500 mb-1.5">Buscar por ID o GUID</p>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={searchId}
                      onChange={(e) => { setSearchId(e.target.value); setSearchError(null); }}
                      onKeyDown={(e) => e.key === 'Enter' && handleSearchById()}
                      placeholder=" "
                      className="flex-1 px-2 py-1.5 text-sm border border-gray-300 rounded focus:ring-2 focus:ring-[#0056b3] outline-none"
                      autoFocus
                    />
                    <button
                      onClick={handleSearchById}
                      className="px-3 py-1.5 bg-[#0056b3] text-white text-sm rounded hover:bg-[#004494] transition-colors"
                    >
                      Ir
                    </button>
                  </div>
                  {searchError && <p className="text-[11px] text-red-500 mt-1.5">{searchError}</p>}
                </div>
              )}
            </div>

            <div className="w-px h-6 bg-gray-200 mx-0.5" />

            <button
              onClick={handleSynchronize}
              disabled={syncingIfc || panelStatus === 'processing'}
              title={syncingIfc ? 'Sincronizando exportaciones IFC' : 'Reprocesar y recargar las exportaciones IFC guardadas'}
              className="flex flex-col items-center gap-0.5 px-2 py-1 rounded text-gray-700 hover:bg-gray-100 hover:text-[#0056b3] transition-colors duration-200 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-gray-700"
            >
              {syncingIfc ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              <span className="text-[9px] font-medium whitespace-nowrap">Sincronizar</span>
            </button>

            <div className="w-px h-6 bg-gray-200 mx-0.5" />

            <button
              onClick={() => appAlert('Descarga de datos: próximamente disponible.')}
              className="flex flex-col items-center gap-0.5 px-2 py-1 rounded text-gray-700 hover:bg-gray-100 hover:text-[#0056b3] transition-colors duration-200"
              title="Descargar datos"
            >
              <FileDown size={14} />
              <span className="text-[9px] font-medium whitespace-nowrap">Descargar</span>
            </button>
          </div>
        </div>
      </div>

      {/* Modal de configuración de clasificación */}
      {showConfigModal && (
        <ClassificationConfigModal
          projectId={projectId}
          readOnly={!canConfigure}
          canManageLocks={metradosAccess?.is_owner || metradosAccess?.is_admin || false}
          onClose={() => setShowConfigModal(false)}
          onSaved={() => {
            setShowConfigModal(false);
            setPartidasRefreshKey(prev => prev + 1);
          }}
        />
      )}

      {/* Vista previa del Excel recién generado — el archivo ya quedó
          guardado en Archivos del proyecto apenas se generó (el backend
          no tiene un modo "generar sin guardar"), así que la X y el click
          afuera se comportan igual que "Cancelar": si no elegiste
          explícitamente Guardar, se borra el archivo recién creado en vez
          de dejarlo huérfano guardado sin que el usuario lo haya pedido. */}
      {excelPreview && createPortal(
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[10300] p-6"
          onClick={handleCancelExcelPreview}
        >
          <div
            className="bg-white rounded-lg w-full max-w-2xl max-h-[85vh] shadow-2xl border border-gray-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-3 flex-shrink-0">
              <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center flex-shrink-0">
                <FileSpreadsheet size={18} className="text-emerald-600" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-800 truncate">{excelPreview.fileName}</p>
                <p className="text-xs text-slate-400 mt-0.5">Vista previa · hoja "Resumido"</p>
              </div>
              <button
                onClick={handleCancelExcelPreview}
                disabled={cancelingExcelPreview}
                aria-label="Cancelar (descarta el Excel generado)"
                title="Cancelar"
                className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors flex-shrink-0 disabled:opacity-50"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-auto">
              {excelPreview.tree.length === 0 ? (
                <div className="flex flex-col items-center justify-center text-center py-16 px-4">
                  <div className="w-10 h-10 rounded-lg bg-gray-50 flex items-center justify-center mb-2">
                    <FileSpreadsheet size={16} className="text-gray-300" />
                  </div>
                  <p className="text-sm text-slate-400">No hay partidas para mostrar.</p>
                </div>
              ) : (
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10">
                    <tr className="divide-x divide-white/15 shadow-sm">
                      <th className="text-left font-semibold text-white bg-[#C00000] px-3 py-2.5 rounded-tl-lg">ITEM</th>
                      <th className="text-left font-semibold text-white bg-[#C00000] px-3 py-2.5">DESCRIPCIÓN</th>
                      <th className="text-left font-semibold text-white bg-[#C00000] px-3 py-2.5 w-16">UND</th>
                      <th className="text-right font-semibold text-white bg-[#C00000] px-3 py-2.5 w-24 rounded-tr-lg">TOTAL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {flattenPartidaTree(excelPreview.tree).map(({ node, depth }, i) => (
                      <tr
                        key={node.partida_id}
                        className={`border-b border-slate-100 last:border-0 transition-colors hover:bg-blue-50/40 ${
                          i % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'
                        }`}
                      >
                        <td className="px-3 py-1.5 text-slate-500 font-mono whitespace-nowrap">{node.code}</td>
                        <td
                          className={`px-3 py-1.5 text-slate-700 ${depth === 0 ? 'font-semibold' : ''}`}
                          style={{ paddingLeft: `${12 + depth * 16}px` }}
                        >
                          {node.description}
                        </td>
                        <td className="px-3 py-1.5 text-slate-400">{node.unit ?? '—'}</td>
                        <td className="px-3 py-1.5 text-slate-700 text-right font-medium tabular-nums">
                          {formatTotal(node.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-gray-100 flex items-center justify-end gap-2 flex-shrink-0 bg-slate-50">
              <button
                onClick={() => handleDownloadFile(excelPreview.fileId, excelPreview.fileName)}
                disabled={cancelingExcelPreview}
                className="whitespace-nowrap flex items-center gap-1.5 px-4 py-2 rounded-lg border border-gray-200 bg-white text-sm font-medium text-slate-600 hover:bg-[#0056b3] hover:text-white hover:border-[#0056b3] transition-colors disabled:opacity-50"
              >
                <FileDown size={14} />
                Descargar
              </button>
              <button
                onClick={handleSaveExcelPreview}
                disabled={cancelingExcelPreview}
                className="whitespace-nowrap flex items-center gap-1.5 px-4 py-2 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-slate-600 hover:bg-[#0056b3] hover:text-white hover:border-[#0056b3] transition-colors disabled:opacity-50"
              >
                <CheckCircle2 size={14} />
                Guardar en el proyecto
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {pendingLocalFile && createPortal(
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-[10200]">
          <div className="bg-white rounded w-[420px] shadow-2xl border border-gray-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 flex items-start gap-3">
              <div className="w-10 h-10 rounded bg-blue-50 flex items-center justify-center flex-shrink-0">
                <FileText size={18} className="text-[#0056b3]" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-800 truncate">{pendingLocalFile.name}</p>
                <p className="text-xs text-slate-500">{(pendingLocalFile.size / 1024 / 1024).toFixed(2)} MB</p>
              </div>
            </div>

            <div className="p-5">
              <p className="text-sm text-slate-600 mb-4">¿Qué querés hacer con este archivo?</p>

              <div className="space-y-2">
                <button
                  onClick={handleChooseSoloGraficar}
                  className="w-full flex items-center gap-3 p-3.5 rounded border border-gray-200 hover:border-[#0056b3] hover:bg-blue-50/40 transition-colors text-left"
                >
                  <div className="w-9 h-9 rounded bg-slate-100 flex items-center justify-center flex-shrink-0">
                    <Eye size={17} className="text-slate-500" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-800">Solo graficar</p>
                    <p className="text-xs text-slate-500">Ver el modelo en el visor 3D, sin enviarlo al servidor.</p>
                  </div>
                </button>

                {canUpload && canProcess && (
                  <button
                    onClick={handleChooseProcesar}
                    className="w-full flex items-center gap-3 p-3.5 rounded border border-gray-200 hover:border-[#0056b3] hover:bg-blue-50/40 transition-colors text-left"
                  >
                    <div className="w-9 h-9 rounded bg-blue-50 flex items-center justify-center flex-shrink-0">
                      <Cpu size={17} className="text-[#0056b3]" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-800">Procesar</p>
                      <p className="text-xs text-slate-500">Graficar y enviarlo al servidor para calcular metrados.</p>
                    </div>
                  </button>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-gray-100 bg-gray-50/70 flex justify-end">
              <button
                onClick={cancelPendingLocal}
                className="px-4 py-1.5 text-sm font-medium text-slate-500 hover:text-slate-700 transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showDocumentModal && fileAwaitingContext &&createPortal (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-[10300] p-6">
          <div className="bg-white rounded-lg w-[520px] max-h-[85vh] shadow-2xl border border-gray-200 overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-gray-100 flex items-start gap-3 flex-shrink-0">
              <div className="w-10 h-10 rounded bg-blue-50 flex items-center justify-center flex-shrink-0">
                {isReprocessFlow ? (
                  <RotateCcw size={18} className="text-[#0056b3]" />
                ) : (
                  <FileStack size={18} className="text-[#0056b3]" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-800">
                  {propertiesExtractedForModal
                    ? 'Configurar propiedades y metrados'
                    : isReprocessFlow ? 'Reprocesar archivo' : '¿Qué es este archivo?'}
                </p>
                <p className="text-xs text-slate-500 truncate">{fileAwaitingContext.name}</p>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {isReprocessFlow && (
                <p className="text-xs text-slate-500">
                  {modalProcessingMode === 'metrados'
                    ? 'Se recalcularán las partidas y los metrados sin reemplazar las propiedades guardadas.'
                    : 'Puede procesar el archivo completo o extraer solo sus propiedades. Al extraerlas, los metrados anteriores se quitarán y podrán calcularse después.'}
                </p>
              )}
              {propertiesExtractedForModal && (
                <p className="text-xs text-emerald-700">
                  Las propiedades ya están vinculadas a este archivo. Selecciona aquí código, descripción y unidad antes de calcular los metrados.
                </p>
              )}

              {/* Paso 1: Documento nuevo vs versión — no aplica al
                  reprocesar un archivo que ya existe. */}
              {!isReprocessFlow && (
              <>
              <label
                className={`block rounded border p-3.5 cursor-pointer transition-colors ${
                  documentMode === 'new' ? 'border-[#0056b3] bg-blue-50/40' : 'border-gray-200 hover:border-gray-300'
                }`}
              >
                <div className="flex items-center gap-2.5 mb-1">
                  <input
                    type="radio"
                    checked={documentMode === 'new'}
                    onChange={() => setDocumentMode('new')}
                    className="text-[#0056b3] focus:ring-[#0056b3]"
                  />
                  <span className="text-sm font-semibold text-slate-800">Archivo nuevo</span>
                </div>

                {documentMode === 'new' && (
                  <div className="mt-3 space-y-3 pl-6">
                    <div>
                      <label className={`block text-[11px] font-semibold uppercase tracking-wide mb-1 ${
                        specialtyFieldHasError ? 'text-red-700' : 'text-slate-500'
                      }`}>
                        Especialidad <span className="text-red-500">*</span>
                      </label>
                      <select
                        id="ifc-specialty-select"
                        value={selectedSpecialtyId ?? ''}
                        onChange={(e) => setSelectedSpecialtyId(e.target.value ? Number(e.target.value) : null)}
                        disabled={specialtiesLoading}
                        className={`w-full px-3 py-2 border rounded text-sm outline-none focus:ring-2 bg-white ${
                          specialtyFieldHasError
                            ? 'border-red-500 focus:ring-red-300'
                            : 'border-gray-200 focus:ring-[#0056b3]'
                        }`}
                      >
                        <option value="">{specialtiesLoading ? 'Cargando...' : 'Seleccionar especialidad'}</option>
                        {specialties.map((s) => (
                          <option key={s.ifc_specialty_id} value={s.ifc_specialty_id}>{s.name}</option>
                        ))}
                      </select>
                      {specialtyFieldHasError && (
                        <p className="mt-1 text-[11px] text-red-600">Selecciona una especialidad.</p>
                      )}
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
                        Nombre del documento (opcional)
                      </label>
                      <input
                        type="text"
                        value={newDocumentName}
                        onChange={(e) => setNewDocumentName(e.target.value)}
                        placeholder={fileAwaitingContext.name}
                        className="w-full px-3 py-2 border border-gray-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#0056b3]"
                      />
                    </div>
                  </div>
                )}
              </label>

              <label
                className={`block rounded border p-3.5 cursor-pointer transition-colors ${
                  documentMode === 'version' ? 'border-[#0056b3] bg-blue-50/40' : 'border-gray-200 hover:border-gray-300'
                }`}
              >
                <div className="flex items-center gap-2.5 mb-1">
                  <input
                    type="radio"
                    checked={documentMode === 'version'}
                    onChange={() => setDocumentMode('version')}
                    className="text-[#0056b3] focus:ring-[#0056b3]"
                  />
                  <span className="text-sm font-semibold text-slate-800">Nueva versión de un archivo existente</span>
                </div>

                {documentMode === 'version' && (
                  <div className="mt-3 pl-6 space-y-2">
                    <div className={`flex items-center border rounded px-2.5 py-1.5 gap-2 focus-within:ring-2 ${
                      documentFieldHasError
                        ? 'border-red-500 focus-within:ring-red-300'
                        : 'border-gray-200 focus-within:ring-[#0056b3]'
                    }`}>
                      <Search size={13} className="text-slate-400 flex-shrink-0" />
                      <input
                        id="ifc-document-search"
                        type="text"
                        value={documentSearch}
                        onChange={(e) => setDocumentSearch(e.target.value)}
                        placeholder="Buscar documento..."
                        className="flex-1 text-sm outline-none bg-transparent min-w-0"
                      />
                    </div>

                    <div className={`max-h-48 overflow-y-auto border rounded divide-y divide-gray-100 ${
                      documentFieldHasError ? 'border-red-500' : 'border-gray-100'
                    }`}>
                      {documentsLoading ? (
                        <p className="text-xs text-slate-400 text-center py-4">Cargando documentos...</p>
                      ) : filteredDocuments.length === 0 ? (
                        <p className="text-xs text-slate-400 text-center py-4">
                          {documentSearch.trim() ? 'Sin resultados' : 'No hay documentos IFC en este proyecto todavía'}
                        </p>
                      ) : (
                        filteredDocuments.map((doc) => {
                          const current = doc.versions.find((v) => v.is_current);
                          return (
                            <button
                              key={doc.ifc_document_id}
                              onClick={() => setSelectedDocumentId(doc.ifc_document_id)}
                              className={`w-full text-left px-3 py-2 hover:bg-gray-50 transition-colors flex items-center gap-2.5 ${
                                selectedDocumentId === doc.ifc_document_id ? 'bg-blue-50/70' : ''
                              }`}
                            >
                              <Layers size={14} className="text-slate-400 flex-shrink-0" />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-medium text-slate-700 truncate">{doc.name}</p>
                                <p className="text-[10px] text-slate-400">
                                  {doc.specialty_name ?? 'Sin especialidad'}
                                  {current && ` · v${current.version_number} vigente`}
                                </p>
                              </div>
                              {selectedDocumentId === doc.ifc_document_id && (
                                <CheckCircle2 size={15} className="text-[#0056b3] flex-shrink-0" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                    {documentFieldHasError && (
                      <p className="text-[11px] text-red-600">Selecciona el documento que recibirá la nueva versión.</p>
                    )}
                  </div>
                )}
              </label>
              </>
              )}

              {/* Fase 4 — Paso 2: Override de clasificación — mismos
                  textos de ayuda que ya tiene ClassificationConfigModal.tsx
                  (punto 5 de pendientes-sin-definir-frontend.md), copiados
                  tal cual: es la misma configuración vista desde acá. */}
              <div className={isReprocessFlow ? 'space-y-4' : 'border-t border-gray-200 pt-4 space-y-4'}>
                <div>
                  <p className="text-sm font-semibold text-slate-800">Clasificación (opcional)</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Define cómo el sistema identifica a qué partida pertenece cada elemento al subir un IFC.
                  </p>
                </div>

                {/* El prefijo se define antes de seleccionar código,
                    descripción y unidad, porque controla qué propiedades
                    se extraen y guardan para este archivo. */}
                <div className={`rounded border p-3 ${projectConfig?.property_prefix_locked ? 'bg-gray-50 opacity-60' : 'bg-white'}`}>
                  <p className="text-sm font-semibold text-slate-800 mb-2">Propiedades del IFC</p>
                  <div className="flex items-center gap-2.5 mb-2">
                    <input
                      type="radio"
                      checked={overridePrefixMode === 'project'}
                      onChange={() => setOverridePrefixMode('project')}
                      disabled={projectConfig?.property_prefix_locked}
                      className="text-[#0056b3] focus:ring-[#0056b3] disabled:opacity-50"
                    />
                    <span className="text-sm text-slate-700">
                      Usar el del proyecto ({projectConfig?.property_prefix || 'Sin prefijo'})
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <input
                      type="radio"
                      checked={overridePrefixMode === 'custom'}
                      onChange={() => setOverridePrefixMode('custom')}
                      disabled={projectConfig?.property_prefix_locked}
                      className="text-[#0056b3] focus:ring-[#0056b3] disabled:opacity-50"
                    />
                    <span className="text-sm text-slate-700">Otro, solo para este archivo</span>
                  </div>
                  {projectConfig?.property_prefix_locked && (
                    <p className="mt-2 text-xs text-slate-400 flex items-center gap-1.5">
                      <Lock size={11} className="flex-shrink-0" />
                      Bloqueado por el dueño o los administradores del proyecto.
                    </p>
                  )}
                  {overridePrefixMode === 'custom' && (
                    <div className="mt-3 pl-6">
                      <input
                        type="text"
                        value={overridePrefix}
                        onChange={(e) => setOverridePrefix(e.target.value)}
                        placeholder="p. ej. CSRT-"
                        className="w-full px-3 py-1.5 border border-gray-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#0056b3]"
                      />
                    </div>
                  )}
                  <p className="text-xs text-slate-500 mt-2">
                    Filtra las propiedades que se guardarán. Puedes extraerlas sin calcular metrados.
                  </p>
                  <button
                    type="button"
                    onClick={handleProcessOnlyProperties}
                    disabled={panelStatus === 'processing'}
                    className="mt-3 px-3 py-1.5 rounded border border-[#0056b3] text-[#0056b3] text-xs font-semibold hover:bg-blue-50 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {processingModeInProgress === 'properties' ? (
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 size={13} className="animate-spin" />
                        Procesando propiedades...
                      </span>
                    ) : isReprocessFlow || propertiesExtractedForModal ? 'Reprocesar propiedades' : 'Procesar propiedades'}
                  </button>
                  {propertiesExtractedForModal && (
                    <p className="text-xs text-emerald-700 mt-2">
                      Propiedades guardadas: {availableIfcProperties.length} opciones disponibles.
                    </p>
                  )}
                  {propertyProcessingError && (
                    <p className="text-xs text-red-600 mt-2">{propertyProcessingError}</p>
                  )}
                </div>

                {/* Override de modo */}
                <div className={`rounded border p-3 ${projectConfig?.mode_locked ? 'bg-gray-50 opacity-60' : 'bg-white'}`}>
                  <div className="flex items-center gap-2.5 mb-2">
                    <input
                      type="radio"
                      checked={overrideMode === 'project'}
                      onChange={() => setOverrideMode('project')}
                      disabled={projectConfig?.mode_locked}
                      className="text-[#0056b3] focus:ring-[#0056b3] disabled:opacity-50"
                    />
                    <span className="text-sm text-slate-700 flex items-center gap-1.5 flex-wrap">
                      Usar la del proyecto ({projectConfig?.mode === 'manual' ? 'Manual' : 'Norma técnica'})
                      {projectConfig?.mode === 'manual' && (
                        <button
                          type="button"
                          onClick={() => setShowProjectManualDetail((v) => !v)}
                          className="text-[11px] text-[#0056b3] hover:underline font-medium"
                        >
                          {showProjectManualDetail ? 'ocultar' : 'ver qué usa'}
                        </button>
                      )}
                    </span>
                  </div>
                  {/* Antes esta opción no existía — si el proyecto por
                      defecto era Manual, no había forma de procesar UN
                      archivo puntual con la norma técnica del sistema
                      (bug real, encontrado con uso). Solo se muestra
                      cuando de verdad agrega algo — si el proyecto ya
                      es Norma técnica, "Usar la del proyecto" de arriba
                      ya cubre este caso. */}
                  {projectConfig?.mode === 'manual' && (
                    <div className="flex items-center gap-2.5">
                      <input
                        type="radio"
                        checked={overrideMode === 'norma'}
                        onChange={() => setOverrideMode('norma')}
                        disabled={projectConfig?.mode_locked}
                        className="text-[#0056b3] focus:ring-[#0056b3] disabled:opacity-50"
                      />
                      <span className="text-sm text-slate-700">Norma técnica, solo para esta subida</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2.5">
                    <input
                      type="radio"
                      checked={overrideMode === 'manual'}
                      onChange={() => setOverrideMode('manual')}
                      disabled={projectConfig?.mode_locked}
                      className="text-[#0056b3] focus:ring-[#0056b3] disabled:opacity-50"
                    />
                    <span className="text-sm text-slate-700">Manual, solo para esta subida</span>
                  </div>

                  {/* "Ver qué usa" — antes, para saber qué propiedades
                      busca "la del proyecto" en modo Manual, había que
                      cerrar este modal e ir a Configuración de
                      clasificación aparte. Colapsado por defecto para
                      no agrandar el formulario en el caso común (mode
                      'norma', esto ni siquiera se renderiza). */}
                  {projectConfig?.mode === 'manual' && showProjectManualDetail && (
                    <div className="mt-2 ml-6 space-y-0.5 text-[11px] text-slate-500 bg-slate-50 border border-slate-100 rounded px-2.5 py-1.5">
                      {projectConfig.fields[0] ? (
                        <>
                          <p>
                            <span className="text-slate-400">Código:</span>{' '}
                            {[projectConfig.fields[0].code_property_set, projectConfig.fields[0].code_property_name].filter(Boolean).join(' — ')}
                          </p>
                          {projectConfig.fields[0].description_property_name && (
                            <p>
                              <span className="text-slate-400">Descripción:</span>{' '}
                              {[projectConfig.fields[0].description_property_set, projectConfig.fields[0].description_property_name].filter(Boolean).join(' — ')}
                            </p>
                          )}
                          {projectConfig.fields[0].unit_property_name && (
                            <p>
                              <span className="text-slate-400">Unidad:</span>{' '}
                              {[projectConfig.fields[0].unit_property_set, projectConfig.fields[0].unit_property_name].filter(Boolean).join(' — ')}
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="italic">Sin propiedades configuradas todavía.</p>
                      )}
                    </div>
                  )}

                  {projectConfig?.mode_locked && (
                    <p className="mt-2 text-xs text-slate-400 flex items-center gap-1.5">
                      <Lock size={11} className="flex-shrink-0" />
                      Bloqueado por el dueño o los administradores del proyecto.
                    </p>
                  )}

                  {overrideMode === 'manual' && (
                    <div className="mt-3 pl-6 space-y-3">
                      {availableIfcProperties.length === 0 && (
                        <p role="status" className="text-[11px] text-amber-700">
                          {processingModeInProgress === 'properties'
                            ? 'Extrayendo propiedades del IFC...'
                            : propertiesExtractedForModal
                              ? 'No se encontraron propiedades. Revisa el prefijo seleccionado.'
                              : 'No hay propiedades cargadas. Primero procesa las propiedades del IFC.'}
                        </p>
                      )}
                      <IfcPropertySelect
                        id="ifc-property-code"
                        label="Código de partida (obligatorio)"
                        helpText="Selecciona el código."
                        placeholder="Seleccionar propiedad del código"
                        value={classificationPropertyValue(overrideManualFields.code_property_set, overrideManualFields.code_property_name)}
                        options={classificationPropertyOptions}
                        hasError={codeFieldHasError}
                        onChange={(value) => updateOverrideProperty('code_property_set', 'code_property_name', value)}
                      />
                      <div className="hidden">
                        <input
                          type="text"
                          value={overrideManualFields.code_property_set}
                          onChange={(e) => setOverrideManualFields(prev => ({ ...prev, code_property_set: e.target.value }))}
                          placeholder="Grupo (opcional)"
                          className="w-1/3 px-3 py-1.5 border border-gray-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#0056b3]"
                        />
                        <input
                          type="text"
                          value={overrideManualFields.code_property_name}
                          onChange={(e) => setOverrideManualFields(prev => ({ ...prev, code_property_name: e.target.value }))}
                          placeholder="Propiedad de código *"
                          className="flex-1 px-3 py-1.5 border border-gray-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#0056b3]"
                        />
                      </div>
                      <IfcPropertySelect
                        id="ifc-property-description"
                        label="Descripción de partida (opcional)"
                        helpText="Selecciona la descripción."
                        placeholder="Seleccionar propiedad de descripción"
                        value={classificationPropertyValue(overrideManualFields.description_property_set, overrideManualFields.description_property_name)}
                        options={classificationPropertyOptions}
                        onChange={(value) => updateOverrideProperty('description_property_set', 'description_property_name', value)}
                      />
                      <div className="hidden">
                        <input
                          type="text"
                          value={overrideManualFields.description_property_set}
                          onChange={(e) => setOverrideManualFields(prev => ({ ...prev, description_property_set: e.target.value }))}
                          placeholder="Grupo (opcional)"
                          className="w-1/3 px-3 py-1.5 border border-gray-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#0056b3]"
                        />
                        <input
                          type="text"
                          value={overrideManualFields.description_property_name}
                          onChange={(e) => setOverrideManualFields(prev => ({ ...prev, description_property_name: e.target.value }))}
                          placeholder="Propiedad de descripción"
                          className="flex-1 px-3 py-1.5 border border-gray-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#0056b3]"
                        />
                      </div>
                      <IfcPropertySelect
                        id="ifc-property-unit"
                        label="Unidad de metrado (opcional)"
                        helpText="Selecciona la unidad."
                        placeholder="Seleccionar propiedad de unidad"
                        value={classificationPropertyValue(overrideManualFields.unit_property_set, overrideManualFields.unit_property_name)}
                        options={classificationPropertyOptions}
                        onChange={(value) => updateOverrideProperty('unit_property_set', 'unit_property_name', value)}
                      />
                      <div className="hidden">
                        <input
                          type="text"
                          value={overrideManualFields.unit_property_set}
                          onChange={(e) => setOverrideManualFields(prev => ({ ...prev, unit_property_set: e.target.value }))}
                          placeholder="Grupo (opcional)"
                          className="w-1/3 px-3 py-1.5 border border-gray-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#0056b3]"
                        />
                        <input
                          type="text"
                          value={overrideManualFields.unit_property_name}
                          onChange={(e) => setOverrideManualFields(prev => ({ ...prev, unit_property_name: e.target.value }))}
                          placeholder="Propiedad de unidad"
                          className="flex-1 px-3 py-1.5 border border-gray-200 rounded text-sm outline-none focus:ring-2 focus:ring-[#0056b3]"
                        />
                      </div>

                      {/* "Probar" (dry-run) — corre el mapeo contra ESTE
                          mismo archivo que se está por subir, sin
                          guardarlo ni comprometerse a procesarlo. */}
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={handleDryRun}
                          disabled={dryRunRunning || !overrideManualFields.code_property_name || !fileAwaitingContext}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors ${
                            dryRunRunning || !overrideManualFields.code_property_name || !fileAwaitingContext
                              ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                              : 'bg-white text-[#0056b3] border border-[#0056b3]/40 hover:bg-blue-50'
                          }`}
                        >
                          {dryRunRunning ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <FlaskConical size={13} />
                          )}
                          {dryRunRunning ? 'Probando...' : 'Probar'}
                        </button>

                        {dryRunError && (
                          <p className="mt-2 text-xs text-red-600">{dryRunError}</p>
                        )}

                        {dryRunResult && (
                          <div className="mt-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                            <p className="text-xs text-slate-700">
                              <span className="font-semibold text-slate-800">
                                {dryRunResult.elementos_con_codigo}
                              </span>{' '}
                              de <span className="font-semibold text-slate-800">{dryRunResult.elementos_totales}</span>{' '}
                              elementos encontraron código con esta configuración
                              {dryRunResult.elementos_sin_codigo > 0 && (
                                <span className="text-amber-600">
                                  {' '}
                                  ({dryRunResult.elementos_sin_codigo} sin código)
                                </span>
                              )}
                              .
                            </p>
                            {dryRunResult.ejemplos.length > 0 && (
                              <div className="space-y-1">
                                <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                                  Ejemplos
                                </p>
                                <ul className="text-[11px] text-slate-600 space-y-0.5">
                                  {dryRunResult.ejemplos.slice(0, 5).map((ej, i) => (
                                    <li key={i} className="truncate">
                                      <span className="font-mono text-slate-700">{ej.codigo}</span>
                                      {ej.descripcion ? ` — ${ej.descripcion}` : ''}
                                      {ej.unidad ? ` (${ej.unidad})` : ''}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-gray-100 bg-gray-50/70 flex justify-end gap-2 flex-shrink-0">
              <button
                onClick={closeDocumentModal}
                className="px-4 py-1.5 text-sm font-medium text-slate-500 hover:text-slate-700 transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={isReprocessFlow ? handleConfirmReprocess : handleConfirmDocumentContext}
                disabled={panelStatus === 'processing'}
                className={`px-5 py-1.5 rounded text-sm font-semibold transition-colors ${
                  panelStatus !== 'processing'
                    ? 'bg-[#0056b3] text-white hover:bg-[#004494]'
                    : 'bg-gray-200 text-gray-400 cursor-not-allowed'
                }`}
              >
                {panelStatus === 'processing' ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 size={14} className="animate-spin" />
                    {processingModeInProgress === 'properties'
                      ? 'Procesando propiedades...'
                      : processingModeInProgress === 'metrados'
                        ? 'Calculando metrados...'
                        : 'Procesando archivo...'}
                  </span>
                ) : modalProcessingMode === 'metrados'
                  ? `${propertiesExtractedForModal ? 'Procesar' : 'Reprocesar'} solo metrados`
                  : isReprocessFlow ? 'Reprocesar' : 'Continuar'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showPropertySaveConfirmation && fileAwaitingContext && createPortal(
        <div className="fixed inset-0 z-[10400] flex items-center justify-center bg-black/50 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="ifc-property-save-title"
            aria-describedby="ifc-property-save-description"
            className="w-full max-w-md overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl"
          >
            <div className="flex items-start gap-3 border-b border-gray-100 px-5 py-4">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[#0056b3]">
                <FileStack size={19} />
              </div>
              <div className="min-w-0">
                <h3 id="ifc-property-save-title" className="text-sm font-semibold text-slate-800">
                  Guardar archivo para extraer propiedades
                </h3>
                <p id="ifc-property-save-description" className="mt-1 text-xs leading-relaxed text-slate-500">
                  Para extraer las propiedades, el archivo{' '}
                  <span className="font-medium text-slate-700">“{fileAwaitingContext.name}”</span>{' '}
                  se guardará {documentMode === 'version'
                    ? 'como una nueva versión del documento seleccionado'
                    : 'en el proyecto'}.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 bg-gray-50/70 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setShowPropertySaveConfirmation(false)}
                className="rounded-lg px-4 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-gray-100"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmPropertySave}
                disabled={panelStatus === 'processing'}
                className="rounded-lg bg-[#0056b3] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#004494] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Guardar y extraer propiedades
              </button>
            </div>
          </section>
        </div>,
        document.body
      )}

      {showLoadedModal &&createPortal (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-[10200]">
          <div className="bg-white rounded w-[520px] max-h-[80vh] shadow-2xl border border-gray-200 overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between flex-shrink-0">
              <h3 className="text-sm font-bold text-slate-800">Archivos IFC del proyecto</h3>
              <button
                onClick={() => setShowLoadedModal(false)}
                className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-5 pt-4 flex-shrink-0">
              <div className="flex items-center justify-between">
                <div className="flex gap-2">
                  <button
                    onClick={() => { setLoadedTab('procesados'); setSelectedLoadedFileId(null); }}
                    className={`px-3.5 py-1.5 rounded text-xs font-semibold border transition-colors ${
                      loadedTab === 'procesados'
                        ? 'bg-[#0056b3] text-white border-[#0056b3]'
                        : 'bg-white text-slate-600 border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    Procesados
                  </button>
                  <button
                    onClick={() => { setLoadedTab('no_procesados'); setSelectedLoadedFileId(null); }}
                    className={`px-3.5 py-1.5 rounded text-xs font-semibold border transition-colors ${
                      loadedTab === 'no_procesados'
                        ? 'bg-[#0056b3] text-white border-[#0056b3]'
                        : 'bg-white text-slate-600 border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    No procesados
                  </button>
                  <button
                    onClick={() => { setLoadedTab('federados'); setSelectedLoadedFileId(null); }}
                    className={`px-3.5 py-1.5 rounded text-xs font-semibold border transition-colors ${
                      loadedTab === 'federados'
                        ? 'bg-[#0056b3] text-white border-[#0056b3]'
                        : 'bg-white text-slate-600 border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    Federados
                  </button>
                </div>

                <label className="flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={!onlyCurrentVersions}
                    onChange={(e) => setOnlyCurrentVersions(!e.target.checked)}
                    className="rounded border-gray-300 text-[#0056b3] focus:ring-[#0056b3]"
                  />
                  Ver todas las versiones
                </label>
              </div>
            </div>

            <div className="px-5 pt-3 flex-shrink-0">
              <div className="flex items-center border border-gray-200 rounded px-3 py-2 gap-2 focus-within:ring-2 focus-within:ring-[#0056b3]">
                <Search size={14} className="text-slate-400" />
                <input
                  type="text"
                  value={loadedSearch}
                  onChange={(e) => setLoadedSearch(e.target.value)}
                  placeholder="Buscar por nombre de archivo..."
                  className="flex-1 text-sm outline-none bg-transparent"
                />
                <button
                  onClick={fetchLoadedFiles}
                  title="Actualizar"
                  className="text-slate-400 hover:text-slate-600 transition-colors"
                >
                  <RefreshCw size={14} className={loadedLoading ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-2">
              {loadedLoading ? (
                <div className="text-center py-10 text-slate-400">
                  <RefreshCw size={20} className="animate-spin mx-auto mb-2" />
                  <p className="text-sm">Cargando archivos...</p>
                </div>
              ) : loadedError ? (
                <div className="text-center py-10 text-red-500">
                  <AlertTriangle size={20} className="mx-auto mb-2" />
                  <p className="text-sm">{loadedError}</p>
                </div>
              ) : filteredLoadedFiles.length === 0 ? (
                <div className="text-center py-10 text-slate-400">
                  <FileSearch size={22} className="mx-auto mb-2 opacity-50" />
                  <p className="text-sm">
                    {loadedSearch.trim() ? 'No se encontraron archivos' : 'No hay archivos en esta categoría'}
                  </p>
                </div>
              ) : (
                filteredLoadedFiles.map((file) => (
                  <button
                    key={file.file_id}
                    onClick={() => setSelectedLoadedFileId(file.file_id)}
                    className={`w-full text-left p-3 rounded border transition-colors flex items-center gap-3 ${
                      selectedLoadedFileId === file.file_id
                        ? 'border-[#0056b3] bg-blue-50/50'
                        : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <div className="w-9 h-9 rounded bg-slate-100 flex items-center justify-center flex-shrink-0">
                      <FileText size={16} className="text-slate-500" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-medium text-slate-700 truncate">{file.name}</p>
                        <VersionBadge versionNumber={file.version_number} isCurrent={file.is_current} />
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {formatBytes(file.file_size)} · {new Date(file.uploaded_at).toLocaleDateString()}
                        {file.specialty_name && ` · ${file.specialty_name}`}
                      </p>
                    </div>
                    <IfcStatusBadge status={file.ifc_status} />
                  </button>
                ))
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-gray-100 bg-gray-50/70 flex justify-end gap-2 flex-shrink-0">
              <button
                onClick={() => setShowLoadedModal(false)}
                className="px-4 py-1.5 text-sm font-medium text-slate-500 hover:text-slate-700 transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={handleApplyLoadedSelection}
                disabled={!selectedLoadedFileId || applyingSelection}
                className={`px-5 py-1.5 rounded text-sm font-semibold transition-colors flex items-center gap-2 ${
                  selectedLoadedFileId && !applyingSelection
                    ? 'bg-[#0056b3] text-white hover:bg-[#004494]'
                    : 'bg-gray-200 text-gray-400 cursor-not-allowed'
                }`}
              >
                {applyingSelection && <Loader2 size={14} className="animate-spin" />}
                Cargar
              </button>
            </div>
          </div>
        </div>,
        document.body 
      )}

    </div>
  );
};

export default Visor3DTab;
