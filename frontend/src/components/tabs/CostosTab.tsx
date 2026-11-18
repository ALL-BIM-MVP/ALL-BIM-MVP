import { appConfirm, appPrompt } from '../../context/AppDialogProvider';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, Check, CircleHelp, Database, FileSpreadsheet, Loader2,
  LockKeyhole, Plus, Save, Settings2, Trash2, UnlockKeyhole, Upload, X,
} from 'lucide-react';
import IFCViewer, { IFCViewerHandle } from '../IFCViewer/IFCViewer';
import { getFileContentArrayBuffer } from '../../services/ifcfiles.service';
import { getMyModuleAccess } from '../../services/module.service';
import {
  closeCostsConsolidation, getCostsConsolidation, getCostsIfcElements, listCostsBudgets,
  listCostsConsolidations, listCostsIfcFiles, listCostsMetradoRules, reopenCostsConsolidation,
  saveCostsBudget, saveCostsConsolidation, saveCostsMetradoRules,
} from '../../services/costos.service';
import type {
  CostsBudget, CostsConsolidation, CostsIfcElement, CostsIfcFile, CostsMetradoRule,
  CostsPropertyCatalogEntry,
} from '../../services/costos.service';

interface CostosTabProps {
  projectId: number;
}

interface VprRow {
  fileId: number | null;
  fileName: string;
  globalId: string;
  elementId: number | null;
  expressId: number | null;
  groupIndex: number | null;
  partida: string;
  responsable: string | null;
  descripcion: string;
  unidad: string | null;
  metrado: number;
  fechaInicio: string | null;
  fechaFin: string | null;
  protocolo: string | null;
  fechaAprobacion: string | null;
}

interface ManualMetrics {
  currentEarned: string;
  currentApproved: string;
  previousEarned: string;
  previousApproved: string;
}

interface CostTableRow {
  rowIndex: number;
  raw: string[];
  code: string;
  description: string;
  unit: string;
  budgetQuantity: number;
  unitPrice: number;
  partial: number;
  applies: string;
  budgetedCurrent: number;
  earnedCurrent: number;
  approvedCurrent: number;
  earnedValue: number;
  approvedValue: number;
  gap: number;
  previousEarnedValue: number;
  previousApprovedValue: number;
  priorBudgeted: number | null;
  priorEarned: number | null;
  priorApproved: number | null;
  modelPriorBudgeted: number | null;
  modelPriorEarned: number | null;
  modelPriorApproved: number | null;
  approvedPriorQuantity: number | null;
  approvedPriorValue: number | null;
}

type SourceMode = 'ifc' | 'paste' | 'previous';
type MetricKey = 'I' | 'J' | 'K' | 'L' | 'M' | 'O' | 'P' | 'Q' | 'R' | 'S' | 'T' | 'U' | 'V' | 'W';

const SUSTENTO_OPTIONS = [
  'TITULO', 'BIM', 'NO BIM', 'SUMINISTRO', 'SUMINISTRO/BIM', 'COMISIONAMIENTO', 'NO DEFINIDO',
];

const COSTS_IFC_SPECIALTY_FILTERS = [
  { code: 'all', label: 'Todos' },
  { code: 'arquitectura', label: 'Arquitectura' },
  { code: 'estructuras', label: 'Estructuras' },
  { code: 'federado', label: 'Federado' },
] as const;

const TABLE_COLUMNS = [
  'A · CODIGO BIM DE PARTIDA',
  'B · ITEMIZADO',
  'C · DESCRIPCIÓN DE LAS ACTIVIDADES',
  'D · UND',
  'E · METRADO',
  'F · PRECIO UNITARIO',
  'G · PARCIAL',
  'H · APLICA SUSTENTO BIM',
  'I · METRADOS PRESUPUESTADO',
  'J · METRADOS VALOR GANADO ACUMULADO',
  'K · METRADOS VALORIZADO ACUMULADO',
  'L · VALOR GANADO [VGA]',
  'M · VALOR VALORIZADO [VAL]',
  'N · COMENTARIO/SUSTENTO',
  'O · BRECHA ACTUAL [VGA-VAL]',
  'P · VALOR GANADO SEMANA ACTUAL',
  'Q · VALOR VALORIZADO SEMANA ACTUAL',
  'R · METRADOS PRESUPUESTADO [Valor pegado]',
  'S · METRADOS VALOR GANADO ACUMULADO [Valor pegado]',
  'T · METRADOS VALORIZADO ACUMULADO [Valor pegado]',
  'U · METRADOS PRESUPUESTADO [SANT]',
  'V · METRADOS VALOR GANADO ACUMULADO [SANT]',
  'W · METRADOS VALORIZADO ACUMULADO [SANT]',
  'X · METRADOS VALORIZADO ACUMULADO [VANT]',
  'Y · PARCIAL VALORIZADO ACUMULADO [VANT]',
];

const TABLE_COLUMN_GROUPS = [
  { label: 'PRESUPUESTO CONTRACTUAL', span: 8, className: 'bg-slate-200 text-slate-800', columnClassName: 'bg-slate-50 text-slate-900', separatorColor: '#94a3b8' },
  { label: 'METRADOS ACTUALES DE MODELO', span: 3, className: 'bg-blue-200 text-blue-900', columnClassName: 'bg-blue-50 text-blue-950', separatorColor: '#93c5fd' },
  { label: 'VALORES ACUMULADOS ACTUALES', span: 2, className: 'bg-teal-200 text-teal-900', columnClassName: 'bg-teal-50 text-teal-950', separatorColor: '#99f6e4' },
  { label: 'COMENTARIO / SUSTENTO', span: 1, className: 'bg-slate-200 text-slate-800', columnClassName: 'bg-slate-50 text-slate-900', separatorColor: '#94a3b8' },
  { label: 'COMPROBACIONES', span: 3, className: 'bg-amber-200 text-amber-900', columnClassName: 'bg-amber-50 text-amber-950', separatorColor: '#fcd34d' },
  { label: 'METRADOS SEMANA ANTERIOR DE CONSOLIDADO', span: 3, className: 'bg-violet-200 text-violet-900', columnClassName: 'bg-violet-50 text-violet-950', separatorColor: '#c4b5fd' },
  { label: 'METRADOS SEMANA ANTERIOR DE MODELO', span: 3, className: 'bg-cyan-200 text-cyan-900', columnClassName: 'bg-cyan-50 text-cyan-950', separatorColor: '#a5f3fc' },
  { label: 'METRADOS DE VALORIZACIÓN ANTERIOR APROBADA POR COSTOS', span: 2, className: 'bg-rose-200 text-rose-900', columnClassName: 'bg-rose-50 text-rose-950', separatorColor: '#fda4af' },
];

const TABLE_COLUMN_HEADER_STYLES = TABLE_COLUMN_GROUPS.flatMap((group) =>
  Array.from({ length: group.span }, (_, index) => ({
    className: group.columnClassName,
    isGroupEnd: index === group.span - 1,
    separatorColor: group.separatorColor,
  }))
);

const parseLocalizedNumber = (value: string | null | undefined): number | null => {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return null;

  const accountingNegative = /^\(.*\)$/.test(trimmed);
  const numeric = trimmed
    .replace(/[−–]/g, '-')
    .replace(/[^\d,.-]/g, '');
  if (!/\d/.test(numeric)) return null;

  const lastComma = numeric.lastIndexOf(',');
  const lastDot = numeric.lastIndexOf('.');
  let decimalSeparator: ',' | '.' | null = null;
  if (lastComma >= 0 && lastDot >= 0) {
    decimalSeparator = lastComma > lastDot ? ',' : '.';
  } else {
    const separator = lastComma >= 0 ? ',' : lastDot >= 0 ? '.' : null;
    if (separator) {
      const pieces = numeric.split(separator);
      const trailingDigits = pieces[pieces.length - 1]?.length ?? 0;
      const looksLikeThousands = trailingDigits === 3
        && pieces[0] !== undefined
        && pieces[0].replace(/\D/g, '').length <= 3;
      const repeatedThousands = pieces.length > 2
        && pieces.slice(1).every((piece) => piece.length === 3);
      const isThousandsGrouped = pieces.length > 2
        ? repeatedThousands
        : looksLikeThousands;
      if (!isThousandsGrouped) decimalSeparator = separator;
    }
  }

  const separatorIndex = decimalSeparator ? numeric.lastIndexOf(decimalSeparator) : -1;
  const integerPart = (separatorIndex >= 0 ? numeric.slice(0, separatorIndex) : numeric)
    .replace(/[,.]/g, '');
  const fractionalPart = separatorIndex >= 0
    ? numeric.slice(separatorIndex + 1).replace(/[,.]/g, '')
    : '';
  const sign = accountingNegative || numeric.trimStart().startsWith('-') ? '-' : '';
  const parsed = Number(`${sign}${integerPart || '0'}${fractionalPart ? `.${fractionalPart}` : ''}`);
  return Number.isFinite(parsed) ? parsed : null;
};

const toNumber = (value: string | null | undefined): number =>
  parseLocalizedNumber(value) ?? 0;

const isTitleRow = (applies: string): boolean =>
  applies.trim().toUpperCase() === 'TITULO';

const parseBudgetPartial = (raw: string[], budgetQuantity: number, unitPrice: number): number => {
  const pastedPartial = parseLocalizedNumber(raw[6]);
  return pastedPartial ?? budgetQuantity * unitPrice;
};

const dateValue = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? '').trim();
  if (!trimmed || trimmed === '0') return null;
  const compact = trimmed.replaceAll('-', '').replaceAll('/', '');
  return /^\d{8}$/.test(compact) && compact !== '00000000' ? compact : null;
};

const normalizePartida = (value: string): string => value.trim().toUpperCase();

const isPartidaCode = (value: string): boolean => {
  const trimmed = value.trim();
  return /^[A-Z]{1,12}\d{0,8}(?:[-.]\d+)+$/i.test(trimmed)
    || /^\d{1,4}(?:\.\d{1,4}){2,}$/.test(trimmed);
};

const samePartida = (left: string, right: string): boolean =>
  normalizePartida(left) === normalizePartida(right);

const countBudgetPartidaMatches = (rows: VprRow[], budgetRows: string[][]): number => {
  const budgetCodes = new Set(budgetRows.map((row) => normalizePartida(row[0] ?? '')));
  return new Set(rows
    .map((row) => normalizePartida(row.partida))
    .filter((code) => budgetCodes.has(code))).size;
};

const parseVprPaste = (text: string): VprRow[] => text
  .split(/\r?\n/)
  .filter((line) => line.trim().length > 0)
  .map((line) => {
    const columns = line.split('\t').map((column) => column.trim());
    const partidaIndex = columns.findIndex(isPartidaCode);
    if (partidaIndex < 0) return null;

    const elementIdIndex = partidaIndex - 1;
    const globalIdIndex = partidaIndex - 2;
    const fileNameIndex = partidaIndex - 3;
    const metradoIndex = partidaIndex + 5;
    const elementId = columns[elementIdIndex] ? toNumber(columns[elementIdIndex]) || null : null;
    const globalIdCandidate = columns[globalIdIndex] ?? '';
    const globalId = /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(globalIdCandidate)
      ? globalIdCandidate
      : '';

    return {
      fileId: null,
      fileName: fileNameIndex >= 0 ? columns[fileNameIndex] ?? '' : '',
      globalId,
      elementId,
      expressId: elementId,
      groupIndex: null,
      partida: columns[partidaIndex]!,
      responsable: null,
      descripcion: columns[partidaIndex + 1] ?? '',
      unidad: null,
      metrado: toNumber(columns[metradoIndex]),
      fechaInicio: dateValue(columns[partidaIndex + 6]),
      fechaFin: dateValue(columns[partidaIndex + 7]),
      protocolo: columns[partidaIndex + 8] ?? null,
      fechaAprobacion: dateValue(columns[partidaIndex + 9]),
    };
  })
  .filter((row): row is VprRow => row !== null);

const mapIfcRow = (row: CostsIfcElement): VprRow => ({
  fileId: row.fileId,
  fileName: row.fileName,
  globalId: row.globalId,
  elementId: row.elementId,
  expressId: row.expressId,
  groupIndex: row.groupIndex,
  partida: row.partida.trim(),
  responsable: row.responsable,
  descripcion: row.descripcion,
  unidad: row.unidad,
  metrado: row.metrado,
  fechaInicio: dateValue(row.fechaInicio),
  fechaFin: dateValue(row.fechaFin),
  protocolo: row.protocolo,
  fechaAprobacion: dateValue(row.fechaAprobacion),
});

interface MetradoRulesModalProps {
  rules: CostsMetradoRule[];
  partidas: string[];
  propertyCatalog: CostsPropertyCatalogEntry[];
  saving: boolean;
  writable: boolean;
  onChange: (rules: CostsMetradoRule[]) => void;
  onClose: () => void;
  onApply: () => void;
}

const MetradoRulesModal: React.FC<MetradoRulesModalProps> = ({
  rules, partidas, propertyCatalog, saving, writable, onChange, onClose, onApply,
}) => {
  const updateRule = (index: number, patch: Partial<CostsMetradoRule>) => {
    onChange(rules.map((rule, ruleIndex) => ruleIndex === index ? { ...rule, ...patch } : rule));
  };

  const addRule = () => onChange([...rules, { partida: '', propertySet: '', propertyName: '' }]);
  const removeRule = (index: number) => onChange(rules.filter((_, ruleIndex) => ruleIndex !== index));

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 pt-16" role="dialog" aria-modal="true" aria-label="Configuración para metrados">
      <div className="w-full max-w-4xl overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b bg-slate-100 px-5 py-3">
          <div>
            <h2 className="text-base font-semibold text-slate-800">Configuración para metrados</h2>
            <p className="mt-0.5 text-xs text-slate-500">La partida se identifica en Construcción y el valor se obtiene del PropertySet seleccionado.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-200" aria-label="Cerrar configuración"><X size={19} /></button>
        </div>

        <div className="max-h-[65vh] overflow-auto p-4">
          {propertyCatalog.length === 0 && (
            <div className="mb-3 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              Selecciona al menos un IFC vigente para cargar los PropertySet y parámetros disponibles.
            </div>
          )}
          <div className="grid grid-cols-[minmax(14rem,1.2fr)_minmax(12rem,1fr)_minmax(12rem,1fr)_auto] gap-2 border-b pb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>Partida de Construcción</span>
            <span>PropertySet del metrado</span>
            <span>Parámetro del metrado</span>
            <span aria-hidden="true" />
          </div>
          <div className="space-y-2 pt-2">
            {rules.map((rule, index) => {
              const selectedSet = propertyCatalog.find((entry) => entry.propertySet === rule.propertySet);
              const propertyNames = selectedSet?.propertyNames ?? [];
              return (
                <div key={`${rule.ruleId ?? 'new'}-${index}`} className="grid grid-cols-[minmax(14rem,1.2fr)_minmax(12rem,1fr)_minmax(12rem,1fr)_auto] items-center gap-2 rounded border border-slate-200 bg-slate-50 p-2">
                  <select
                    value={rule.partida}
                    onChange={(event) => updateRule(index, { partida: event.target.value })}
                    className="rounded border bg-white px-2 py-2 text-sm"
                    aria-label={`Partida de la regla ${index + 1}`}
                  >
                    <option value="">Selecciona partida</option>
                    {partidas.map((partida) => <option key={partida} value={partida}>{partida}</option>)}
                  </select>
                  <select
                    value={rule.propertySet}
                    onChange={(event) => updateRule(index, { propertySet: event.target.value, propertyName: '' })}
                    className="rounded border bg-white px-2 py-2 text-sm"
                    aria-label={`PropertySet de la regla ${index + 1}`}
                  >
                    <option value="">Selecciona PropertySet</option>
                    {propertyCatalog.map((entry) => <option key={entry.propertySet} value={entry.propertySet}>{entry.propertySet}</option>)}
                  </select>
                  <select
                    value={rule.propertyName}
                    onChange={(event) => updateRule(index, { propertyName: event.target.value })}
                    className="rounded border bg-white px-2 py-2 text-sm"
                    aria-label={`Parámetro de la regla ${index + 1}`}
                    disabled={!rule.propertySet}
                  >
                    <option value="">Selecciona parámetro</option>
                    {propertyNames.map((propertyName) => <option key={propertyName} value={propertyName}>{propertyName}</option>)}
                  </select>
                  <button type="button" onClick={() => removeRule(index)} className="rounded p-2 text-slate-500 hover:bg-red-50 hover:text-red-700" aria-label={`Eliminar regla ${index + 1}`}><Trash2 size={17} /></button>
                </div>
              );
            })}
            {rules.length === 0 && <p className="py-8 text-center text-sm text-slate-500">No hay reglas configuradas. Usa “Agregar regla” para comenzar.</p>}
          </div>
          <button type="button" onClick={addRule} disabled={!writable} className="mt-3 inline-flex items-center gap-1 rounded border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-40"><Plus size={16} /> Agregar regla</button>
        </div>

        <div className="flex items-center justify-between border-t bg-slate-50 px-5 py-3">
          <span className="text-xs text-slate-500">La unidad se toma de CSRT-Unidad1..7 según el grupo de la partida.</span>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded border px-4 py-2 text-sm text-slate-700 hover:bg-white">Cancelar</button>
            <button type="button" onClick={onApply} disabled={!writable || saving} className="inline-flex items-center gap-2 rounded bg-[#0056b3] px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-40">
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Aplicar cambios
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const isNonBim = (applies: string): boolean =>
  ['NO BIM', 'SUMINISTRO'].includes(applies.trim().toUpperCase());

const CostosTab: React.FC<CostosTabProps> = ({ projectId }) => {
  const viewerRef = useRef<IFCViewerHandle>(null);
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const [files, setFiles] = useState<CostsIfcFile[]>([]);
  const [budgets, setBudgets] = useState<CostsBudget[]>([]);
  const [metradoRules, setMetradoRules] = useState<CostsMetradoRule[]>([]);
  const [propertyCatalog, setPropertyCatalog] = useState<CostsPropertyCatalogEntry[]>([]);
  const [consolidations, setConsolidations] = useState<CostsConsolidation[]>([]);
  const [selectedFileIds, setSelectedFileIds] = useState<number[]>([]);
  const [ifcSpecialtyFilter, setIfcSpecialtyFilter] = useState<string>('all');
  const [previousFileIds, setPreviousFileIds] = useState<number[]>([]);
  const [viewerFileId, setViewerFileId] = useState<number | null>(null);
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [fileBuffers, setFileBuffers] = useState<ArrayBuffer[]>([]);
  const [viewerComposition, setViewerComposition] = useState<'single' | 'federated' | 'all'>('single');
  const [viewerReady, setViewerReady] = useState(false);
  const [budgetId, setBudgetId] = useState<number | null>(null);
  const [budgetRows, setBudgetRows] = useState<string[][]>([]);
  const [budgetPaste, setBudgetPaste] = useState('');
  const [contractCode, setContractCode] = useState('');
  const [cutoffDate, setCutoffDate] = useState('');
  const [currentMode, setCurrentMode] = useState<SourceMode>('ifc');
  const [previousMode, setPreviousMode] = useState<SourceMode>('previous');
  const [currentPasteDraft, setCurrentPasteDraft] = useState('');
  const [currentPaste, setCurrentPaste] = useState('');
  const [previousPasteDraft, setPreviousPasteDraft] = useState('');
  const [previousPaste, setPreviousPaste] = useState('');
  const [approvedPaste, setApprovedPaste] = useState('');
  const [currentIfcRows, setCurrentIfcRows] = useState<VprRow[]>([]);
  const [previousIfcRows, setPreviousIfcRows] = useState<VprRow[]>([]);
  const [loadedCurrentRows, setLoadedCurrentRows] = useState<VprRow[] | null>(null);
  const [loadedPreviousRows, setLoadedPreviousRows] = useState<VprRow[] | null>(null);
  const [excludedDuplicates, setExcludedDuplicates] = useState<Array<{ globalId: string; fileIds: string[] }>>([]);
  const [previousExcludedDuplicates, setPreviousExcludedDuplicates] = useState<Array<{ globalId: string; fileIds: string[] }>>([]);
  const [manualMetrics, setManualMetrics] = useState<Record<string, ManualMetrics>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [classificationOverrides, setClassificationOverrides] = useState<Record<string, string>>({});
  const [previousConsolidation, setPreviousConsolidation] = useState<CostsConsolidation | null>(null);
  const [activeConsolidation, setActiveConsolidation] = useState<CostsConsolidation | null>(null);
  const [selectedCells, setSelectedCells] = useState<Array<{ code: string; metric: MetricKey }>>([]);
  const [selectedPartida, setSelectedPartida] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingModel, setLoadingModel] = useState(false);
  const [loadingIfcData, setLoadingIfcData] = useState(false);
  const [savingBudget, setSavingBudget] = useState(false);
  const [savingConsolidation, setSavingConsolidation] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [canReopen, setCanReopen] = useState(false);
  const [showBudgetImport, setShowBudgetImport] = useState(false);
  const [showDataImport, setShowDataImport] = useState(false);
  const [showMetradoConfig, setShowMetradoConfig] = useState(false);
  const [savingMetradoRules, setSavingMetradoRules] = useState(false);
  const [metradoConfigVersion, setMetradoConfigVersion] = useState(0);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success' | 'info'; message: string } | null>(null);

  const currentIfcFilesForCosts = useMemo(
    () => files.filter((file) => file.is_current && (
      ifcSpecialtyFilter === 'all' || file.specialty_code === ifcSpecialtyFilter
    )),
    [files, ifcSpecialtyFilter],
  );

  const federatedIfcCount = useMemo(
    () => files.filter((file) => file.is_current && file.specialty_code === 'federado').length,
    [files],
  );

  const federatedIfcIds = useMemo(
    () => files
      .filter((file) => file.is_current && file.specialty_code === 'federado')
      .map((file) => Number(file.file_id)),
    [files],
  );

  const selectFederatedIfc = useCallback(() => {
    setIfcSpecialtyFilter('federado');
    setViewerComposition('federated');
    setSelectedFileIds(federatedIfcIds);
    setViewerFileId(federatedIfcIds[0] ?? null);
  }, [federatedIfcIds]);

  const viewerFiles = useMemo(() => {
    if (viewerComposition === 'all') {
      return files.filter((file) => file.is_current && selectedFileIds.includes(Number(file.file_id)));
    }
    if (viewerComposition === 'federated' || ifcSpecialtyFilter === 'federado') {
      return files.filter((file) => file.is_current
        && file.specialty_code === 'federado'
        && selectedFileIds.includes(Number(file.file_id)));
    }
    const selected = files.find((file) => Number(file.file_id) === viewerFileId);
    return selected ? [selected] : [];
  }, [files, ifcSpecialtyFilter, selectedFileIds, viewerComposition, viewerFileId]);

  const refreshRecords = useCallback(async () => {
    const [availableFiles, availableBudgets, savedMetradoRules, savedConsolidations, access] = await Promise.all([
      listCostsIfcFiles(projectId),
      listCostsBudgets(projectId),
      listCostsMetradoRules(projectId),
      listCostsConsolidations(projectId),
      getMyModuleAccess(projectId, 'costos'),
    ]);
    setFiles(availableFiles);
    setBudgets(availableBudgets);
    setMetradoRules(savedMetradoRules);
    setConsolidations(savedConsolidations);
    setCanEdit(access.permissions.process);
    setCanReopen(access.permissions.process);
    const currentFiles = availableFiles.filter((file) => file.is_current);
    setSelectedFileIds((current) => current.length > 0
      ? current.filter((id) => currentFiles.some((file) => Number(file.file_id) === id))
      : currentFiles.map((file) => Number(file.file_id)));
    setViewerFileId((current) => current ?? (currentFiles[0] ? Number(currentFiles[0].file_id) : null));
  }, [projectId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void refreshRecords()
      .catch((error: unknown) => {
        if (active) setFeedback({
          type: 'error',
          message: error instanceof Error ? error.message : 'No se pudo iniciar Costos BIM.',
        });
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refreshRecords]);

  useEffect(() => {
    if (viewerFiles.length === 0) {
      setFileBuffer(null);
      setFileBuffers([]);
      setViewerReady(false);
      return;
    }
    let active = true;
    setLoadingModel(true);
    setViewerReady(false);
    setFileBuffer(null);
    setFileBuffers([]);
    Promise.all(viewerFiles.map((file) => getFileContentArrayBuffer(String(file.file_id))))
      .then((buffers) => {
        if (!active) return;
        setFileBuffer(buffers[0] ?? null);
        setFileBuffers(buffers);
      })
      .catch((error: unknown) => {
        if (active) setFeedback({
          type: 'error',
          message: error instanceof Error ? error.message : 'No se pudo abrir el IFC seleccionado.',
        });
      })
      .finally(() => { if (active) setLoadingModel(false); });
    return () => { active = false; };
  }, [viewerFiles]);

  useEffect(() => {
    if (selectedFileIds.length === 0) {
      setCurrentIfcRows([]);
      setPropertyCatalog([]);
      setExcludedDuplicates([]);
      if (currentMode === 'ifc') setCurrentMode('paste');
      return;
    }
    let active = true;
    setLoadingIfcData(true);
    getCostsIfcElements(projectId, selectedFileIds)
      .then((response) => {
        if (!active) return;
        setCurrentIfcRows(response.elements.map(mapIfcRow));
        setPropertyCatalog(response.propertyCatalog);
        setExcludedDuplicates(response.excludedDuplicates);
      })
      .catch((error: unknown) => {
        if (active) setFeedback({
          type: 'error',
          message: error instanceof Error ? error.message : 'No se pudieron leer los metrados IFC.',
        });
      })
      .finally(() => { if (active) setLoadingIfcData(false); });
    return () => { active = false; };
  }, [projectId, selectedFileIds, currentMode, metradoConfigVersion]);

  useEffect(() => {
    if (previousMode !== 'ifc' || previousFileIds.length === 0) {
      setPreviousIfcRows([]);
      setPreviousExcludedDuplicates([]);
      return;
    }
    let active = true;
    setLoadingIfcData(true);
    getCostsIfcElements(projectId, previousFileIds)
      .then((response) => {
        if (!active) return;
        setPreviousIfcRows(response.elements.map(mapIfcRow));
        setPreviousExcludedDuplicates(response.excludedDuplicates);
      })
      .catch((error: unknown) => {
        if (active) setFeedback({
          type: 'error',
          message: error instanceof Error ? error.message : 'No se pudo cargar el snapshot del IFC archivado.',
        });
      })
      .finally(() => { if (active) setLoadingIfcData(false); });
    return () => { active = false; };
  }, [projectId, previousMode, previousFileIds]);

  const activeBudgetRows = useMemo(() => budgetRows.map((raw, rowIndex) => {
    const rowKey = `${rowIndex}:${raw[0] ?? ''}`;
    return {
      rowIndex,
      raw,
      code: (raw[0] ?? '').trim(),
      description: raw[2] ?? '',
      unit: raw[3] ?? '',
      budgetQuantity: toNumber(raw[4]),
      unitPrice: toNumber(raw[5]),
      applies: classificationOverrides[rowKey] ?? (raw[7] ?? '').trim(),
    };
  }), [budgetRows, classificationOverrides]);

  const sourceCurrentRows = useMemo(() => {
    const source = activeConsolidation && loadedCurrentRows
      ? loadedCurrentRows
      : currentMode === 'ifc' ? currentIfcRows : parseVprPaste(currentPaste);
    const projectCode = contractCode.split('-')[0]?.trim().toUpperCase() ?? '';
    return source.filter((row) => {
      if (!projectCode || !normalizePartida(row.partida).startsWith(projectCode)) return !projectCode;
      return currentMode !== 'ifc' || !row.responsable
        || normalizePartida(row.responsable) === normalizePartida(contractCode);
    });
  }, [activeConsolidation, loadedCurrentRows, currentMode, currentIfcRows, currentPaste, contractCode]);

  useEffect(() => {
    if (contractCode.trim()) return;
    const contracts = [...new Set(currentIfcRows
      .map((row) => row.responsable?.trim() ?? '')
      .filter(Boolean))];
    if (contracts.length === 1) setContractCode(contracts[0]!);
  }, [currentIfcRows, contractCode]);

  const previousCurrentRows = useMemo(() => {
    if (activeConsolidation && loadedPreviousRows) return loadedPreviousRows;
    const previousSource = previousMode === 'paste'
      ? parseVprPaste(previousPaste)
      : previousMode === 'ifc'
        ? previousIfcRows
        : Array.isArray(previousConsolidation?.payload?.currentVprRows)
          ? previousConsolidation.payload.currentVprRows as VprRow[]
          : [];
    const contractPrefix = contractCode.split('-')[0]?.trim().toUpperCase() ?? '';
    return previousSource.filter((row) => {
      if (!contractPrefix || !normalizePartida(row.partida).startsWith(contractPrefix)) return !contractPrefix;
      return !row.responsable
        || normalizePartida(row.responsable) === normalizePartida(contractCode);
    });
  }, [activeConsolidation, loadedPreviousRows, previousMode, previousPaste, previousIfcRows, previousConsolidation, contractCode]);

  const approvedPriorValues = useMemo(() => {
    const lines = approvedPaste.split(/\r?\n/);
    while (lines.length > 0 && lines[lines.length - 1]!.trim().length === 0) lines.pop();
    return lines.map((line) => line.split('\t').slice(0, 2).map(toNumber));
  }, [approvedPaste]);

  const modelAggregate = (records: VprRow[], code: string) => {
    const partRows = records.filter((row) => samePartida(row.partida, code));
    return {
      total: partRows.reduce((sum, row) => sum + row.metrado, 0),
      earned: partRows.filter((row) => row.fechaFin !== null).reduce((sum, row) => sum + row.metrado, 0),
      approved: partRows.filter((row) => row.fechaAprobacion !== null).reduce((sum, row) => sum + row.metrado, 0),
    };
  };

  const tableRows = useMemo<CostTableRow[]>(() => activeBudgetRows.map((budgetRow, rowIndex) => {
    const { raw, code, applies, budgetQuantity, unitPrice } = budgetRow;
    const rowKey = `${rowIndex}:${code}`;
    const manual = manualMetrics[rowKey];
    const currentModel = modelAggregate(sourceCurrentRows, code);
    const previousModel = modelAggregate(previousCurrentRows, code);
    const nonBim = isNonBim(applies);
    const earnedCurrent = nonBim ? toNumber(manual?.currentEarned) : currentModel.earned;
    const approvedCurrent = nonBim ? toNumber(manual?.currentApproved) : currentModel.approved;
    const earnedValue = unitPrice * Math.min(budgetQuantity, earnedCurrent);
    const approvedValue = unitPrice * Math.min(budgetQuantity, approvedCurrent);
    const previousForLine = previousConsolidation?.payload?.rows;
    const priorRow = Array.isArray(previousForLine)
      ? (previousForLine as CostTableRow[]).find((row) => row.code === code)
      : undefined;
    const priorModelEarnedQuantity = nonBim ? toNumber(manual?.previousEarned) : previousModel.earned;
    const priorModelApprovedQuantity = nonBim ? toNumber(manual?.previousApproved) : previousModel.approved;
    const approvedPrior = approvedPriorValues[rowIndex];
    const priorEarnedQuantity = priorRow?.earnedCurrent ?? 0;
    const priorApprovedQuantity = priorRow?.approvedCurrent ?? 0;
    const hasPreviousModel = previousCurrentRows.length > 0;

    return {
      rowIndex,
      raw,
      code,
      description: budgetRow.description,
      unit: budgetRow.unit,
      budgetQuantity,
      unitPrice,
      partial: isTitleRow(applies) ? 0 : parseBudgetPartial(raw, budgetQuantity, unitPrice),
      applies,
      budgetedCurrent: nonBim ? budgetQuantity : currentModel.total,
      earnedCurrent,
      approvedCurrent,
      earnedValue,
      approvedValue,
      gap: earnedValue - approvedValue,
      previousEarnedValue: priorEarnedQuantity > budgetQuantity
        ? 0
        : earnedValue - priorEarnedQuantity * unitPrice,
      previousApprovedValue: priorApprovedQuantity > budgetQuantity
        ? 0
        : approvedValue - priorApprovedQuantity * unitPrice,
      priorBudgeted: priorRow ? priorRow.budgetedCurrent : null,
      priorEarned: priorRow ? priorRow.earnedCurrent : null,
      priorApproved: priorRow ? priorRow.approvedCurrent : null,
      modelPriorBudgeted: hasPreviousModel ? (nonBim ? budgetQuantity : previousModel.total) : null,
      modelPriorEarned: hasPreviousModel ? priorModelEarnedQuantity : null,
      modelPriorApproved: hasPreviousModel ? priorModelApprovedQuantity : null,
      approvedPriorQuantity: approvedPrior ? approvedPrior[0] ?? null : null,
      approvedPriorValue: approvedPrior ? approvedPrior[1] ?? null : null,
    };
  }), [
    activeBudgetRows, manualMetrics, sourceCurrentRows, previousCurrentRows,
    previousConsolidation, approvedPriorValues,
  ]);

  const currentSavedConsolidation = useMemo(() => consolidations.find((item) =>
    item.contract_code === contractCode && item.cutoff_date.slice(0, 10) === cutoffDate
  ) ?? null, [consolidations, contractCode, cutoffDate]);
  const isLocked = activeConsolidation?.status === 'closed'
    || currentSavedConsolidation?.status === 'closed';

  useEffect(() => {
    const prior = consolidations
      .filter((item) => item.contract_code === contractCode
        && item.status === 'closed'
        && item.cutoff_date.slice(0, 10) < cutoffDate)
      .sort((left, right) => right.cutoff_date.localeCompare(left.cutoff_date))[0];
    if (!prior) {
      setPreviousConsolidation(null);
      return;
    }
    let active = true;
    getCostsConsolidation(projectId, prior.consolidation_id)
      .then((result) => { if (active) setPreviousConsolidation(result); })
      .catch((error: unknown) => {
        if (active) setFeedback({
          type: 'error',
          message: error instanceof Error ? error.message : 'No se pudo cargar el cierre anterior.',
        });
      });
    return () => { active = false; };
  }, [projectId, consolidations, contractCode, cutoffDate]);

  useEffect(() => {
    if (selectedCells.length === 0) return;
    const cell = selectedCells[selectedCells.length - 1]!;
    setSelectedPartida(cell.code);
    rowRefs.current.get(cell.code)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selectedCells]);

  const recordsForCell = useCallback((metric: MetricKey, code: string): VprRow[] => {
    const budgetRow = activeBudgetRows.find((row) => samePartida(row.code, code));
    if (!budgetRow || isNonBim(budgetRow.applies) || isTitleRow(budgetRow.applies)) return [];

    const records = ['R', 'S', 'T', 'U', 'V', 'W'].includes(metric)
      ? previousCurrentRows
      : sourceCurrentRows;
    if (metric === 'O') {
      return records.filter((row) => samePartida(row.partida, code)
        && row.fechaFin !== null && row.fechaAprobacion === null);
    }
    if (metric === 'P' && previousConsolidation) {
      const priorDate = previousConsolidation.cutoff_date.slice(0, 10).replaceAll('-', '');
      return records.filter((row) => samePartida(row.partida, code)
        && row.fechaFin !== null && row.fechaFin > priorDate);
    }
    if (metric === 'Q' && previousConsolidation) {
      const priorDate = previousConsolidation.cutoff_date.slice(0, 10).replaceAll('-', '');
      return records.filter((row) => samePartida(row.partida, code)
        && row.fechaAprobacion !== null && row.fechaAprobacion > priorDate);
    }
    if (metric === 'J' || metric === 'L' || metric === 'P' || metric === 'V' || metric === 'S') {
      return records.filter((row) => samePartida(row.partida, code) && row.fechaFin !== null);
    }
    if (metric === 'K' || metric === 'M' || metric === 'Q' || metric === 'W' || metric === 'T') {
      return records.filter((row) => samePartida(row.partida, code) && row.fechaAprobacion !== null);
    }
    return records.filter((row) => samePartida(row.partida, code));
  }, [activeBudgetRows, previousCurrentRows, previousConsolidation, sourceCurrentRows]);

  const selectedDetails = useMemo(() => {
    const unique = new Map<string, VprRow>();
    for (const cell of selectedCells) {
      for (const row of recordsForCell(cell.metric, cell.code)) {
        unique.set(`${row.fileId ?? 'paste'}:${row.globalId}:${row.partida}`, row);
      }
    }
    return [...unique.values()];
  }, [selectedCells, recordsForCell]);

  const viewerModelFileIds = useMemo(
    () => new Set(viewerFiles.map((file) => Number(file.file_id))),
    [viewerFiles],
  );

  // En modo federado el visor contiene varios IFC, no solamente el archivo
  // indicado por viewerFileId (ese id se conserva para el modelo individual
  // y para localizar la partida en el selector). Cuando la tabla proviene de
  // un VPR pegado, sus filas no traen GlobalId; en ese caso vinculamos por la
  // partida contra las filas IFC cargadas para poder localizarla igualmente.
  const selectedModelRows = useMemo(() => {
    const unique = new Map<string, VprRow>();
    for (const detail of selectedDetails) {
      const exactRows = detail.fileId !== null && detail.globalId
        ? currentIfcRows.filter((row) => row.fileId === detail.fileId && row.globalId === detail.globalId)
        : currentIfcRows.filter((row) => samePartida(row.partida, detail.partida));
      for (const row of exactRows) {
        if (row.fileId !== null && viewerModelFileIds.has(row.fileId)) {
          unique.set(`${row.fileId}:${row.globalId}:${row.groupIndex ?? ''}`, row);
        }
      }
    }
    return [...unique.values()];
  }, [currentIfcRows, selectedDetails, viewerModelFileIds]);

  const visibleSelectedCount = selectedModelRows.length;

  const handleViewerReady = useCallback((ready: boolean) => setViewerReady(ready), []);

  useEffect(() => {
    if (!fileBuffer || !viewerReady || viewerFileId === null) return;
    if (selectedDetails.length === 0) {
      viewerRef.current?.clearSelection();
      return;
    }
    const visible = selectedModelRows.filter((row): row is VprRow => Boolean(row.expressId));
    if (visible.length === 0) {
      viewerRef.current?.clearSelection();
      return;
    }
    viewerRef.current?.selectGroupInViewer(
      visible.map((row) => row.expressId!),
      visible.map((row) => row.globalId || null),
      { focus: false, showPopup: false },
    );
  }, [fileBuffer, selectedDetails, selectedModelRows, viewerReady]);

  const selectMetricCell = (code: string, metric: MetricKey, event: React.MouseEvent) => {
    if (['X', 'Y'].includes(metric) || !code) return;
    setSelectedCells((current) => {
      const key = `${code}:${metric}`;
      if (event.ctrlKey || event.metaKey) {
        return current.some((cell) => `${cell.code}:${cell.metric}` === key)
          ? current.filter((cell) => `${cell.code}:${cell.metric}` !== key)
          : [...current, { code, metric }];
      }
      return [{ code, metric }];
    });
    const match = recordsForCell(metric, code).find((row) => row.globalId);
    const currentModelMatch = match
      ? currentIfcRows.find((row) => row.globalId === match.globalId)
      : undefined;
    if (currentModelMatch?.fileId && currentModelMatch.fileId !== viewerFileId) {
      setViewerFileId(currentModelMatch.fileId);
    }
  };

  const handleIfcSelection = useCallback((globalIds: string[]) => {
    if (globalIds.length === 0) return;
    if (globalIds.every((globalId) => selectedDetails.some((row) => row.globalId === globalId))) return;
    const selected = sourceCurrentRows.find((row) => row.globalId === globalIds[0]);
    if (!selected) return;
    setSelectedPartida(selected.partida);
    setSelectedCells((current) => current.length === 1
      && current[0]?.code === selected.partida
      && current[0]?.metric === 'I'
      ? current
      : [{ code: selected.partida, metric: 'I' }]);
    rowRefs.current.get(selected.partida)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selectedDetails, sourceCurrentRows]);

  const applyBudgetPaste = () => {
    const rows = budgetPaste.split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => line.split('\t').slice(0, 8).map((value) => value.trim()));
    if (rows.length === 0 || rows.some((row) => row.length !== 8)) {
      setFeedback({ type: 'error', message: 'Pega las filas A–H del presupuesto, sin encabezados y con 8 columnas.' });
      return;
    }
    const invalidFinancialRow = rows.findIndex((row) =>
      !isTitleRow(row[7] ?? '')
      && [5, 6].some((column) => {
        const value = row[column];
        return Boolean(value) && parseLocalizedNumber(value) === null;
      })
    );
    if (invalidFinancialRow >= 0) {
      setFeedback({
        type: 'error',
        message: `No se pudo leer el precio unitario o parcial de la fila ${invalidFinancialRow + 1}. Verifica las columnas F y G.`,
      });
      return;
    }
    setBudgetRows(rows);
    setBudgetId(null);
    setShowBudgetImport(false);
    setFeedback({ type: 'success', message: `Se cargaron ${rows.length} filas del presupuesto. Guarda la versión para conservarla.` });
  };

  const applyCurrentVprPaste = () => {
    const rows = parseVprPaste(currentPasteDraft);
    if (rows.length === 0) {
      setFeedback({ type: 'error', message: 'No se reconocieron filas del VPR. Pega las columnas desde Partida hasta las fechas, o el rango completo de A–M.' });
      return;
    }
    const matchingPartidas = countBudgetPartidaMatches(rows, budgetRows);
    if (budgetRows.length > 0 && matchingPartidas === 0) {
      setFeedback({ type: 'error', message: `Se reconocieron ${rows.length} filas, pero ninguna Partida coincide con el presupuesto cargado. Revisa que hayas pegado las columnas correctas y que el contrato sea el mismo.` });
      return;
    }
    setActiveConsolidation(null);
    setLoadedCurrentRows(null);
    setCurrentPaste(currentPasteDraft);
    setFeedback({
      type: 'success',
      message: `VPR actual cargado: ${rows.length} filas reconocidas${budgetRows.length > 0 ? `; ${matchingPartidas} partidas coinciden con el presupuesto` : '; carga el presupuesto para verificar las partidas'}.`,
    });
  };

  const applyPreviousVprPaste = () => {
    const rows = parseVprPaste(previousPasteDraft);
    if (rows.length === 0) {
      setFeedback({ type: 'error', message: 'No se reconocieron filas del VPR_SAnt. Pega las columnas desde Partida hasta las fechas, o el rango completo de A–M.' });
      return;
    }
    const matchingPartidas = countBudgetPartidaMatches(rows, budgetRows);
    if (budgetRows.length > 0 && matchingPartidas === 0) {
      setFeedback({ type: 'error', message: `Se reconocieron ${rows.length} filas, pero ninguna Partida del VPR_SAnt coincide con el presupuesto cargado. Revisa el archivo o contrato anterior.` });
      return;
    }
    setActiveConsolidation(null);
    setLoadedPreviousRows(null);
    setPreviousPaste(previousPasteDraft);
    setFeedback({
      type: 'success',
      message: `VPR_SAnt cargado: ${rows.length} filas reconocidas${budgetRows.length > 0 ? `; ${matchingPartidas} partidas coinciden con el presupuesto` : '; carga el presupuesto para verificar las partidas'}.`,
    });
  };

  const saveBudgetVersion = async () => {
    if (!contractCode.trim() || budgetRows.length === 0) {
      setFeedback({ type: 'error', message: 'Indica el contrato y carga el presupuesto antes de guardar.' });
      return;
    }
    setSavingBudget(true);
    try {
      const saved = await saveCostsBudget(projectId, contractCode.trim(), budgetRows);
      setBudgetId(saved.budget_id);
      setBudgets((current) => [saved, ...current]);
      setFeedback({ type: 'success', message: `Presupuesto guardado como versión ${saved.version_number}.` });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No se pudo guardar el presupuesto.' });
    } finally {
      setSavingBudget(false);
    }
  };

  const availableMetradoPartidas = useMemo(
    () => [...new Set(currentIfcRows.map((row) => row.partida.trim()).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right)),
    [currentIfcRows],
  );

  const applyMetradoRules = async () => {
    const incomplete = metradoRules.find((rule) => !rule.partida || !rule.propertySet || !rule.propertyName);
    if (incomplete) {
      setFeedback({ type: 'error', message: 'Completa la partida, el PropertySet y el parámetro en cada regla.' });
      return;
    }
    const seen = new Set<string>();
    if (metradoRules.some((rule) => {
      const key = rule.partida.trim().toUpperCase();
      if (seen.has(key)) return true;
      seen.add(key);
      return false;
    })) {
      setFeedback({ type: 'error', message: 'Solo puede existir una regla de metrado por partida.' });
      return;
    }
    setSavingMetradoRules(true);
    try {
      const saved = await saveCostsMetradoRules(projectId, metradoRules);
      setMetradoRules(saved);
      setShowMetradoConfig(false);
      setMetradoConfigVersion((version) => version + 1);
      setFeedback({ type: 'success', message: 'Configuración de metrados aplicada y guardada.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No se pudo guardar la configuración de metrados.' });
    } finally {
      setSavingMetradoRules(false);
    }
  };

  const loadBudget = (selectedId: number) => {
    const budget = budgets.find((item) => item.budget_id === selectedId);
    if (!budget) return;
    setBudgetId(budget.budget_id);
    setContractCode(budget.contract_code);
    setBudgetRows(budget.rows);
    setClassificationOverrides({});
    setActiveConsolidation(null);
  };

  const loadSavedConsolidation = async (consolidationId: number) => {
    try {
      const saved = await getCostsConsolidation(projectId, consolidationId);
      const payload = saved.payload ?? {};
      setActiveConsolidation(saved);
      setBudgetId(saved.budget_id);
      setContractCode(saved.contract_code);
      setCutoffDate(saved.cutoff_date.slice(0, 10));
      if (Array.isArray(payload.currentVprRows)) setCurrentPaste('');
      if (Array.isArray(payload.currentVprRows)) setCurrentIfcRows(payload.currentVprRows as VprRow[]);
      if (Array.isArray(payload.currentVprRows)) setLoadedCurrentRows(payload.currentVprRows as VprRow[]);
      if (Array.isArray(payload.previousVprRows)) setLoadedPreviousRows(payload.previousVprRows as VprRow[]);
      if (payload.manualMetrics && typeof payload.manualMetrics === 'object' && !Array.isArray(payload.manualMetrics)) {
        setManualMetrics(payload.manualMetrics as Record<string, ManualMetrics>);
      }
      if (payload.comments && typeof payload.comments === 'object' && !Array.isArray(payload.comments)) {
        setComments(payload.comments as Record<string, string>);
      }
      if (payload.classificationOverrides && typeof payload.classificationOverrides === 'object' && !Array.isArray(payload.classificationOverrides)) {
        setClassificationOverrides(payload.classificationOverrides as Record<string, string>);
      }
      if (typeof payload.approvedPaste === 'string') setApprovedPaste(payload.approvedPaste);
      else if (Array.isArray(payload.approvedPaste)) setApprovedPaste(payload.approvedPaste.join('\n'));
      if (Array.isArray(payload.currentVprRows)) setCurrentMode('ifc');
      if (Array.isArray(payload.excludedDuplicates)) {
        setExcludedDuplicates(payload.excludedDuplicates as Array<{ globalId: string; fileIds: string[] }>);
      }
      const budget = budgets.find((item) => item.budget_id === saved.budget_id);
      if (budget) setBudgetRows(budget.rows);
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No se pudo abrir la consolidación.' });
    }
  };

  const savePeriod = async () => {
    if (!contractCode.trim() || !cutoffDate || !budgetId) {
      setFeedback({ type: 'error', message: 'Selecciona contrato, fecha de corte y una versión de presupuesto.' });
      return;
    }
    setSavingConsolidation(true);
    try {
      const consolidation = await saveCostsConsolidation(projectId, {
        contract_code: contractCode.trim(),
        cutoff_date: cutoffDate,
        budget_id: budgetId,
        payload: {
          currentVprRows: sourceCurrentRows,
          previousVprRows: previousCurrentRows,
          excludedDuplicates,
          approvedPaste,
          manualMetrics,
          comments,
          classificationOverrides,
          rows: tableRows,
        },
      });
      setActiveConsolidation(consolidation);
      setLoadedCurrentRows(sourceCurrentRows);
      setLoadedPreviousRows(previousCurrentRows);
      await refreshRecords();
      setFeedback({ type: 'success', message: 'Consolidación guardada. El cierre aún está abierto.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No se pudo guardar la consolidación.' });
    } finally {
      setSavingConsolidation(false);
    }
  };

  const closePeriod = async () => {
    const current = activeConsolidation ?? currentSavedConsolidation;
    if (!current) {
      setFeedback({ type: 'error', message: 'Guarda la consolidación antes de cerrar el periodo.' });
      return;
    }
    if (!await appConfirm('Al cerrar, el periodo quedará protegido contra cambios. ¿Deseas continuar?')) return;
    try {
      await closeCostsConsolidation(projectId, current.consolidation_id);
      await refreshRecords();
      await loadSavedConsolidation(current.consolidation_id);
      setFeedback({ type: 'success', message: 'Periodo cerrado y protegido.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No se pudo cerrar el periodo.' });
    }
  };

  const reopenPeriod = async () => {
    const current = activeConsolidation ?? currentSavedConsolidation;
    if (!current) return;
    const reason = await appPrompt('Indica por qué necesitas reabrir este periodo cerrado:');
    if (!reason?.trim()) return;
    try {
      await reopenCostsConsolidation(projectId, current.consolidation_id, reason.trim());
      await refreshRecords();
      await loadSavedConsolidation(current.consolidation_id);
      setFeedback({ type: 'success', message: 'Periodo reabierto. El motivo quedó registrado en la auditoría.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No se pudo reabrir el periodo.' });
    }
  };

  const onModelRowClick = useCallback((globalIds: string[]) => {
    if (globalIds.length > 0) handleIfcSelection(globalIds);
  }, [handleIfcSelection]);

  const displayCell = (value: number | null, decimals = 3) =>
    value === null ? '—' : value.toLocaleString('es-PE', { maximumFractionDigits: decimals });

  const totals = useMemo(() => tableRows
    .filter((row) => !isTitleRow(row.applies))
    .reduce((sum, row) => ({
      budget: sum.budget + row.partial,
      earned: sum.earned + row.earnedValue,
      approved: sum.approved + row.approvedValue,
      gap: sum.gap + row.gap,
    }), { budget: 0, earned: 0, approved: 0, gap: 0 }), [tableRows]);

  if (loading) {
    return <div className="flex h-full items-center justify-center gap-3 text-gray-600"><Loader2 className="animate-spin" /> Cargando Costos BIM…</div>;
  }

  const contractsFromIfc = [...new Set(currentIfcRows
    .map((row) => row.responsable ?? '')
    .filter(Boolean))];
  const selectedCellClass = (code: string, metric: MetricKey) =>
    selectedCells.some((cell) => cell.code === code && cell.metric === metric)
      ? 'bg-cyan-100 ring-1 ring-inset ring-cyan-500'
      : '';
  const writable = canEdit && !isLocked;

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50 text-slate-800">
      <div className="flex flex-wrap items-center gap-3 border-b bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center gap-2 font-bold text-[#0056b3]">
          <FileSpreadsheet size={20} /> COSTOS BIM
        </div>
        <input
          list="cost-contracts"
          value={contractCode}
          onChange={(event) => { setContractCode(event.target.value); setActiveConsolidation(null); setLoadedCurrentRows(null); setLoadedPreviousRows(null); }}
          placeholder="Contrato (ej. C421-00_ASA)"
          className="min-w-52 rounded border px-3 py-2 text-sm"
          disabled={isLocked}
          aria-label="Contrato"
        />
        <datalist id="cost-contracts">
          {[...new Set([...budgets.map((item) => item.contract_code), ...contractsFromIfc])].map((code) => <option key={code} value={code} />)}
        </datalist>
        <select
          value={budgetId ?? ''}
          onChange={(event) => loadBudget(Number(event.target.value))}
          className="max-w-64 rounded border bg-white px-3 py-2 text-sm"
          aria-label="Versión de presupuesto"
        >
          <option value="">Selecciona presupuesto</option>
          {budgets.filter((item) => item.contract_code === contractCode)
            .map((budget) => <option key={budget.budget_id} value={budget.budget_id}>Versión {budget.version_number}</option>)}
        </select>
        <label className="flex items-center gap-2 text-xs font-medium text-gray-600">
          Corte
          <input type="date" value={cutoffDate}           onChange={(event) => { setCutoffDate(event.target.value); setActiveConsolidation(null); setLoadedCurrentRows(null); setLoadedPreviousRows(null); }} className="rounded border px-2 py-2 text-sm" />
        </label>
        <select
          value={currentSavedConsolidation?.consolidation_id ?? ''}
          onChange={(event) => { if (event.target.value) void loadSavedConsolidation(Number(event.target.value)); }}
          className="max-w-60 rounded border bg-white px-3 py-2 text-sm"
          aria-label="Historial de consolidaciones"
        >
          <option value="">Abrir consolidación guardada</option>
          {consolidations.filter((item) => item.contract_code === contractCode)
            .map((item) => <option key={item.consolidation_id} value={item.consolidation_id}>{item.cutoff_date.slice(0, 10)} · {item.status === 'closed' ? 'Cerrado' : 'Abierto'}</option>)}
        </select>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => setShowBudgetImport((show) => !show)} disabled={!writable} className="inline-flex items-center gap-2 rounded border px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-40">
            <Upload size={16} /> Presupuesto A–H
          </button>
          <button onClick={() => setShowDataImport((show) => !show)} disabled={!writable} className="inline-flex items-center gap-2 rounded border px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-40">
            <Database size={16} /> Fuentes VPR
          </button>
          <button onClick={() => setShowMetradoConfig(true)} disabled={!writable} className="inline-flex items-center gap-2 rounded border px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-40">
            <Settings2 size={16} /> Configurar metrado
          </button>
          <button onClick={() => void savePeriod()} disabled={!writable || savingConsolidation || !budgetId} className="inline-flex items-center gap-2 rounded bg-[#0056b3] px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-40">
            {savingConsolidation ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Guardar
          </button>
          {isLocked ? (
            canReopen && <button onClick={() => void reopenPeriod()} className="inline-flex items-center gap-2 rounded border border-amber-300 px-3 py-2 text-sm text-amber-800 hover:bg-amber-50"><UnlockKeyhole size={16} /> Reabrir</button>
          ) : (
            <button onClick={() => void closePeriod()} disabled={!canEdit} className="inline-flex items-center gap-2 rounded border border-red-200 px-3 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-40"><LockKeyhole size={16} /> Cerrar</button>
          )}
        </div>
      </div>

      {feedback && (
        <div className={`flex items-center gap-2 border-b px-4 py-2 text-sm ${
          feedback.type === 'error' ? 'border-red-200 bg-red-50 text-red-800'
            : feedback.type === 'success' ? 'border-green-200 bg-green-50 text-green-800'
              : 'border-blue-200 bg-blue-50 text-blue-800'
        }`}>
          {feedback.type === 'error' ? <AlertCircle size={16} /> : <Check size={16} />}
          {feedback.message}
          <button className="ml-auto text-current opacity-70 hover:opacity-100" onClick={() => setFeedback(null)} aria-label="Cerrar aviso">×</button>
        </div>
      )}

      {showBudgetImport && (
        <div className="grid gap-3 border-b bg-white p-4 lg:grid-cols-[minmax(0,1fr)_auto]">
          <div>
            <label className="mb-1 block text-sm font-semibold">Pega las filas A–H desde el presupuesto (sin encabezados)</label>
            <textarea value={budgetPaste} onChange={(event) => setBudgetPaste(event.target.value)} rows={4} className="w-full rounded border p-2 font-mono text-xs" placeholder="Código BIM, itemizado, descripción, unidad, metrado, precio unitario, parcial, aplica sustento…" />
            <p className="mt-1 text-xs text-gray-500">Se conserva el orden A–H, se recalcula Parcial como Metrado × Precio unitario y puedes crear versiones nuevas sin alterar cierres anteriores.</p>
          </div>
          <div className="flex items-end gap-2">
            <button onClick={applyBudgetPaste} disabled={!writable} className="rounded border px-3 py-2 text-sm disabled:opacity-40">Cargar filas</button>
            <button onClick={() => void saveBudgetVersion()} disabled={!writable || savingBudget || budgetRows.length === 0} className="rounded bg-green-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40">
              {savingBudget ? 'Guardando…' : 'Guardar versión'}
            </button>
          </div>
        </div>
      )}

      {showDataImport && (
        <div className="grid gap-4 border-b bg-white p-4 xl:grid-cols-3">
          <div className="space-y-2">
            <h3 className="font-semibold">VPR actual</h3>
            <div className="flex gap-2 text-xs">
              <button onClick={() => { setCurrentMode('ifc'); setActiveConsolidation(null); setLoadedCurrentRows(null); }} className={`rounded px-2 py-1 ${currentMode === 'ifc' ? 'bg-blue-100 text-blue-800' : 'border'}`}>IFC(s) vigente(s)</button>
              <button onClick={() => { setCurrentMode('paste'); setActiveConsolidation(null); setLoadedCurrentRows(null); }} className={`rounded px-2 py-1 ${currentMode === 'paste' ? 'bg-blue-100 text-blue-800' : 'border'}`}>Pegar VPR</button>
            </div>
            {currentMode === 'ifc' ? (
              <>
              <div className="mb-2 flex flex-wrap items-center gap-1">
                {COSTS_IFC_SPECIALTY_FILTERS.map((specialty) => (
                  <button
                    key={specialty.code}
                    type="button"
                    onClick={() => {
                      if (specialty.code === 'federado') {
                        selectFederatedIfc();
                        return;
                      }
                      setIfcSpecialtyFilter(specialty.code);
                      setViewerComposition('single');
                    }}
                    className={`rounded-full border px-2 py-1 text-[11px] font-semibold transition-colors ${
                      ifcSpecialtyFilter === specialty.code
                        ? specialty.code === 'federado' ? 'border-slate-500 bg-slate-200 text-slate-800' : 'border-blue-300 bg-blue-100 text-blue-800'
                        : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
                    }`}
                  >
                    {specialty.label}{specialty.code === 'federado' && ` (${federatedIfcCount})`}
                  </button>
                ))}
              </div>
              <div className="max-h-32 space-y-1 overflow-auto rounded border p-2 text-xs">
                {currentIfcFilesForCosts.map((file) => {
                  const fileId = Number(file.file_id);
                  return <label key={file.file_id} className="flex items-center gap-2">
                    <input type="checkbox" checked={selectedFileIds.includes(fileId)} onChange={(event) => {
                      setActiveConsolidation(null);
                      setLoadedCurrentRows(null);
                      setSelectedFileIds((current) => event.target.checked
                        ? current.length < 50 ? [...current, fileId] : current
                        : current.filter((id) => id !== fileId));
                    }} />
                    {file.specialty_name ? `${file.specialty_name} · ` : ''}{file.name}
                  </label>;
                })}
                {currentIfcFilesForCosts.length === 0 && (
                  <p className="py-2 text-gray-500">
                    {ifcSpecialtyFilter === 'federado'
                      ? 'Todavía no hay archivos IFC Federado almacenados en este proyecto.'
                      : 'No hay archivos IFC vigentes para este filtro.'}
                  </p>
                )}
              </div>
              {ifcSpecialtyFilter === 'federado' && federatedIfcCount > 1 && (
                <p className="mt-1 text-[11px] text-slate-500">Puedes seleccionar varios IFC Federado para calcularlos juntos.</p>
              )}
              </>
            ) : (
              <div className="space-y-2">
                <textarea value={currentPasteDraft} onChange={(event) => setCurrentPasteDraft(event.target.value)} rows={4} className="w-full rounded border p-2 font-mono text-xs" placeholder="Pega filas VPR A–T sin encabezados" />
                <button onClick={applyCurrentVprPaste} disabled={!writable || !currentPasteDraft.trim()} className="rounded border px-3 py-2 text-sm disabled:opacity-40">Cargar filas</button>
              </div>
            )}
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold">VPR_SAnt (modelo anterior)</h3>
            <div className="flex gap-2 text-xs">
              <button onClick={() => { setPreviousMode('previous'); setActiveConsolidation(null); setLoadedPreviousRows(null); }} className={`rounded px-2 py-1 ${previousMode === 'previous' ? 'bg-blue-100 text-blue-800' : 'border'}`}>Consolidado cerrado anterior</button>
              <button onClick={() => { setPreviousMode('ifc'); setActiveConsolidation(null); setLoadedPreviousRows(null); }} className={`rounded px-2 py-1 ${previousMode === 'ifc' ? 'bg-blue-100 text-blue-800' : 'border'}`}>IFC archivado</button>
              <button onClick={() => { setPreviousMode('paste'); setActiveConsolidation(null); setLoadedPreviousRows(null); }} className={`rounded px-2 py-1 ${previousMode === 'paste' ? 'bg-blue-100 text-blue-800' : 'border'}`}>Pegar VPR_SAnt</button>
            </div>
            {previousMode === 'ifc' ? (
              <div className="max-h-32 space-y-1 overflow-auto rounded border p-2 text-xs">
                {files.filter((file) => !file.is_current && file.has_cost_snapshot).map((file) => {
                  const fileId = Number(file.file_id);
                  return <label key={file.file_id} className="flex items-center gap-2">
                    <input type="checkbox" checked={previousFileIds.includes(fileId)} onChange={(event) => {
                      setActiveConsolidation(null);
                      setLoadedPreviousRows(null);
                      setPreviousFileIds((current) => event.target.checked
                        ? current.length < 50 ? [...current, fileId] : current
                        : current.filter((id) => id !== fileId));
                    }} />
                    {file.specialty_name ? `${file.specialty_name} · ` : ''}{file.name} · v{file.version_number}
                  </label>;
                })}
                {!files.some((file) => !file.is_current && file.has_cost_snapshot) && (
                  <p className="text-amber-800">Aún no hay snapshots cerrados de IFC archivados. Cierra un consolidado para conservar sus datos; mientras tanto puedes pegar VPR_SAnt.</p>
                )}
              </div>
            ) : previousMode === 'paste' ? (
              <div className="space-y-2">
                <textarea value={previousPasteDraft} onChange={(event) => setPreviousPasteDraft(event.target.value)} rows={4} className="w-full rounded border p-2 font-mono text-xs" placeholder="Pega filas VPR_SAnt A–Q sin encabezados" />
                <button onClick={applyPreviousVprPaste} disabled={!writable || !previousPasteDraft.trim()} className="rounded border px-3 py-2 text-sm disabled:opacity-40">Cargar filas</button>
              </div>
            ) : (
              <p className="rounded border bg-slate-50 p-3 text-xs text-gray-600">
                {previousConsolidation
                  ? `Se usarán los elementos guardados en el cierre anterior (${previousConsolidation.cutoff_date.slice(0, 10)}).`
                  : 'No hay un cierre anterior. En el primer periodo U–W quedarán vacías.'}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold">X–Y · Valorización aprobada por Costos</h3>
            <textarea value={approvedPaste} onChange={(event) => setApprovedPaste(event.target.value)} rows={4} className="w-full rounded border p-2 font-mono text-xs" placeholder="Pega dos columnas (metrados y parcial), alineadas con las filas del presupuesto" />
          </div>
        </div>
      )}

      {isLocked && <div className="flex items-center gap-2 bg-amber-50 px-4 py-2 text-sm text-amber-900"><LockKeyhole size={16} /> Cierre protegido: para modificarlo, un Administrador debe reabrir el periodo y registrar el motivo.</div>}

      <div
        className="grid min-h-0 flex-1 grid-cols-1 xl:grid-cols-2"
      >
        <div className="flex min-h-0 flex-col">
          <div className="flex items-center gap-2 border-b bg-white px-3 py-2 text-xs text-gray-600">
            <CircleHelp size={15} />
            Haz clic en I–W para localizar los elementos; Ctrl+clic acumula celdas. Seleccionar en 3D localiza su partida.
            {loadingIfcData && <span className="ml-auto inline-flex items-center gap-1"><Loader2 size={14} className="animate-spin" /> Leyendo IFC(s)</span>}
            {!loadingIfcData && excludedDuplicates.length + previousExcludedDuplicates.length > 0 && <span className="ml-auto text-amber-700">{excludedDuplicates.length + previousExcludedDuplicates.length} GlobalId duplicados excluidos</span>}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <style>{`
              .costos-table tbody td:nth-child(8) { border-right: 3px solid #cbd5e1; }
              .costos-table tbody td:nth-child(11) { border-right: 3px solid #bfdbfe; }
              .costos-table tbody td:nth-child(13) { border-right: 3px solid #99f6e4; }
              .costos-table tbody td:nth-child(14) { border-right: 3px solid #cbd5e1; }
              .costos-table tbody td:nth-child(17) { border-right: 3px solid #fde68a; }
              .costos-table tbody td:nth-child(20) { border-right: 3px solid #ddd6fe; }
              .costos-table tbody td:nth-child(23) { border-right: 3px solid #a5f3fc; }
              .costos-table tbody td:nth-child(25) { border-right: 3px solid #fecdd3; }
            `}</style>
            <table className="costos-table min-w-[3000px] border-collapse text-xs">
              <thead className="sticky top-0 z-20 text-slate-700">
                <tr>
                  {TABLE_COLUMN_GROUPS.map((group) => (
                    <th
                      key={group.label}
                      colSpan={group.span}
                      className={`min-w-40 whitespace-normal border-2 border-white px-3 py-2 text-center text-[11px] font-bold ${group.className}`}
                    >
                      {group.label}
                    </th>
                  ))}
                </tr>
                <tr>
                  {TABLE_COLUMNS.map((column, index) => {
                    const headerStyle = TABLE_COLUMN_HEADER_STYLES[index]!;
                    return (
                      <th
                        key={column}
                        style={headerStyle.isGroupEnd ? { borderRight: `3px solid ${headerStyle.separatorColor}` } : undefined}
                        className={`min-w-32 max-w-56 whitespace-normal border border-slate-300 px-2 py-2 text-left align-top font-bold leading-4 ${headerStyle.className}`}
                      >
                        {column}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {tableRows.map((row) => {
                  const rowKey = `${row.rowIndex}:${row.code}`;
                  const isTitle = isTitleRow(row.applies);
                  const rowClass = isTitle ? 'bg-slate-200 font-bold text-slate-700' : 'bg-white hover:bg-blue-50';
                  const clickable = (metric: MetricKey, value: number | null, unit = '') => {
                    const overrunQuantity = metric === 'J'
                      ? row.earnedCurrent - row.budgetQuantity
                      : metric === 'K'
                        ? row.approvedCurrent - row.budgetQuantity
                        : 0;
                    const overrun = overrunQuantity > 0;
                    const hover = overrun
                      ? `Exceso: ${displayCell(overrunQuantity)} ${row.unit}; importe: ${displayCell(overrunQuantity * row.unitPrice, 2)}`
                      : 'Clic para localizar; Ctrl+clic acumula selecciones';
                    return <td
                      key={metric}
                      onClick={(event) => selectMetricCell(row.code, metric, event)}
                      className={`cursor-pointer whitespace-nowrap border px-2 py-1.5 text-right hover:bg-cyan-50 ${selectedCellClass(row.code, metric)} ${overrun ? 'bg-red-100 text-red-800' : ''}`}
                      title={hover}
                    >{isTitle ? '' : value === null ? '—' : `${displayCell(value)}${unit}`}</td>
                  };
                  return (
                    <tr
                      key={rowKey}
                      ref={(element) => { if (element && row.code) rowRefs.current.set(row.code, element); }}
                      onClick={() => { if (row.code) setSelectedPartida(row.code); }}
                      className={`${rowClass} ${selectedPartida === row.code ? 'outline outline-1 outline-cyan-500' : ''}`}
                    >
                      <td className="whitespace-nowrap border px-2 py-1.5">{row.raw[0]}</td>
                      <td className="whitespace-nowrap border px-2 py-1.5">{row.raw[1]}</td>
                      <td className="min-w-64 border px-2 py-1.5">{row.description}</td>
                      <td className="border px-2 py-1.5">{row.unit}</td>
                      <td className="border px-2 py-1.5 text-right">{isTitle ? '' : displayCell(row.budgetQuantity)}</td>
                      <td className="border px-2 py-1.5 text-right">{isTitle ? '' : displayCell(row.unitPrice, 4)}</td>
                      <td className="border px-2 py-1.5 text-right">{isTitle ? '' : displayCell(row.partial, 2)}</td>
                      <td className="min-w-40 border px-1 py-1">
                        <select
                          value={row.applies}
                          disabled={!writable || isTitle}
                          onChange={(event) => setClassificationOverrides((current) => ({ ...current, [rowKey]: event.target.value }))}
                          className={`w-full rounded px-1 py-1 ${isTitle ? 'bg-slate-200 font-bold' : 'bg-white'}`}
                        >
                          <option value="">Selecciona…</option>
                          {SUSTENTO_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                        </select>
                      </td>
                      {clickable('I', row.budgetedCurrent)}
                      {isNonBim(row.applies) && writable
                        ? <td onClick={(event) => selectMetricCell(row.code, 'J', event)} title={row.earnedCurrent > row.budgetQuantity ? `Exceso: ${displayCell(row.earnedCurrent - row.budgetQuantity)} ${row.unit}; importe: ${displayCell((row.earnedCurrent - row.budgetQuantity) * row.unitPrice, 2)}` : ''} className={`border px-1 py-1 ${selectedCellClass(row.code, 'J')} ${row.earnedCurrent > row.budgetQuantity ? 'bg-red-100 text-red-800' : ''}`}><input aria-label="Metrado ganado acumulado manual" className="w-24 rounded border px-1 py-1 text-right" value={manualMetrics[rowKey]?.currentEarned ?? ''} onChange={(event) => setManualMetrics((current) => ({ ...current, [rowKey]: { currentEarned: event.target.value, currentApproved: current[rowKey]?.currentApproved ?? '', previousEarned: current[rowKey]?.previousEarned ?? '', previousApproved: current[rowKey]?.previousApproved ?? '' } }))} /></td>
                        : clickable('J', row.earnedCurrent)}
                      {isNonBim(row.applies) && writable
                        ? <td onClick={(event) => selectMetricCell(row.code, 'K', event)} title={row.approvedCurrent > row.budgetQuantity ? `Exceso: ${displayCell(row.approvedCurrent - row.budgetQuantity)} ${row.unit}; importe: ${displayCell((row.approvedCurrent - row.budgetQuantity) * row.unitPrice, 2)}` : ''} className={`border px-1 py-1 ${selectedCellClass(row.code, 'K')} ${row.approvedCurrent > row.budgetQuantity ? 'bg-red-100 text-red-800' : ''}`}><input aria-label="Metrado valorizado acumulado manual" className="w-24 rounded border px-1 py-1 text-right" value={manualMetrics[rowKey]?.currentApproved ?? ''} onChange={(event) => setManualMetrics((current) => ({ ...current, [rowKey]: { currentEarned: current[rowKey]?.currentEarned ?? '', currentApproved: event.target.value, previousEarned: current[rowKey]?.previousEarned ?? '', previousApproved: current[rowKey]?.previousApproved ?? '' } }))} /></td>
                        : clickable('K', row.approvedCurrent)}
                      {clickable('L', row.earnedValue)}
                      {clickable('M', row.approvedValue)}
                      <td className="min-w-56 border px-1 py-1">
                        <input
                          aria-label={`Comentario o sustento para ${row.code}`}
                          disabled={!writable}
                          value={comments[rowKey] ?? ''}
                          onChange={(event) => setComments((current) => ({ ...current, [rowKey]: event.target.value }))}
                          className="w-full rounded border px-1 py-1 disabled:border-transparent disabled:bg-transparent"
                        />
                      </td>
                      {clickable('O', row.gap)}
                      {clickable('P', row.previousEarnedValue)}
                      {clickable('Q', row.previousApprovedValue)}
                      {clickable('R', row.priorBudgeted)}
                      {clickable('S', row.priorEarned)}
                      {clickable('T', row.priorApproved)}
                      {clickable('U', row.modelPriorBudgeted)}
                      {isNonBim(row.applies) && writable && previousCurrentRows.length > 0
                        ? <td onClick={(event) => selectMetricCell(row.code, 'V', event)} className="border px-1 py-1"><input aria-label="Metrado ganado anterior manual" className="w-24 rounded border px-1 py-1 text-right" value={manualMetrics[rowKey]?.previousEarned ?? ''} onChange={(event) => setManualMetrics((current) => ({ ...current, [rowKey]: { currentEarned: current[rowKey]?.currentEarned ?? '', currentApproved: current[rowKey]?.currentApproved ?? '', previousEarned: event.target.value, previousApproved: current[rowKey]?.previousApproved ?? '' } }))} /></td>
                        : clickable('V', row.modelPriorEarned)}
                      {isNonBim(row.applies) && writable && previousCurrentRows.length > 0
                        ? <td onClick={(event) => selectMetricCell(row.code, 'W', event)} className="border px-1 py-1"><input aria-label="Metrado valorizado anterior manual" className="w-24 rounded border px-1 py-1 text-right" value={manualMetrics[rowKey]?.previousApproved ?? ''} onChange={(event) => setManualMetrics((current) => ({ ...current, [rowKey]: { currentEarned: current[rowKey]?.currentEarned ?? '', currentApproved: current[rowKey]?.currentApproved ?? '', previousEarned: current[rowKey]?.previousEarned ?? '', previousApproved: event.target.value } }))} /></td>
                        : clickable('W', row.modelPriorApproved)}
                      <td className="border px-2 py-1.5 text-right">{isTitle ? '' : displayCell(row.approvedPriorQuantity)}</td>
                      <td className="border px-2 py-1.5 text-right">{isTitle ? '' : displayCell(row.approvedPriorValue, 2)}</td>
                    </tr>
                  );
                })}
                {tableRows.length === 0 && (
                  <tr><td colSpan={25} className="border bg-white p-10 text-center text-sm text-gray-500">Pega o selecciona un presupuesto para mostrar la hoja consolidada.</td></tr>
                )}
              </tbody>
              {tableRows.length > 0 && <tfoot className="sticky bottom-0 z-10 bg-slate-100 font-bold">
                <tr>
                  <td colSpan={6} className="border px-2 py-2 text-right">TOTALES</td>
                  <td className="border px-2 py-2 text-right">{displayCell(totals.budget, 2)}</td>
                  <td colSpan={4} className="border" />
                  <td className="border px-2 py-2 text-right">{displayCell(totals.earned, 2)}</td>
                  <td className="border px-2 py-2 text-right">{displayCell(totals.approved, 2)}</td>
                  <td className="border" />
                  <td className={`border px-2 py-2 text-right ${totals.gap < 0 ? 'bg-red-100 text-red-800' : ''}`}>{displayCell(totals.gap, 2)}</td>
                  <td colSpan={10} className="border" />
                </tr>
              </tfoot>}
            </table>
          </div>
          <div className="flex items-center gap-3 border-t bg-white px-3 py-2 text-xs text-gray-600">
            <span>Presupuesto: {displayCell(totals.budget, 2)}</span>
            <span>Ganado acumulado: {displayCell(totals.earned, 2)}</span>
            <span>Valorizado acumulado: {displayCell(totals.approved, 2)}</span>
            <span className={totals.gap < 0 ? 'font-semibold text-red-700' : ''}>Brecha: {displayCell(totals.gap, 2)}</span>
            {budgetId && <span className="ml-auto text-green-700">Presupuesto v{budgets.find((budget) => budget.budget_id === budgetId)?.version_number ?? '—'}</span>}
          </div>
        </div>

        <aside
          className="relative flex min-h-0 min-w-0 w-full flex-col border-l bg-white"
        >
          <div className="flex items-center gap-2 border-b px-3 py-2">
            <span className="font-semibold">Visor 3D</span>
            {selectedCells.length > 0 && (
              <>
                <span className="text-xs text-gray-500" aria-live="polite">
                  {selectedPartida ? `${selectedPartida} · ` : ''}{visibleSelectedCount} elemento(s) resaltado(s)
                </span>
                <button
                  onClick={() => { setSelectedCells([]); setSelectedPartida(null); viewerRef.current?.clearSelection(); }}
                  className="text-xs text-blue-700 hover:underline"
                >
                Limpiar
                </button>
              </>
            )}
            {false ? (
              <span className="ml-auto rounded border border-slate-300 bg-slate-100 px-2 py-1 text-xs text-slate-700">
                Federado · {viewerFiles.length} IFC{viewerFiles.length === 1 ? '' : 's'} juntos
              </span>
            ) : (
            <select
              value={viewerComposition === 'all' ? 'all' : viewerComposition === 'federated' ? 'federated' : viewerFileId ?? ''}
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'all' || value === 'federated') {
                  if (value === 'federated') {
                    selectFederatedIfc();
                    return;
                  }
                  setViewerComposition(value);
                  const composedFiles = files.filter((file) => file.is_current
                    && selectedFileIds.includes(Number(file.file_id))
                    && (value === 'all' || file.specialty_code === 'federado'));
                  setViewerFileId(composedFiles[0] ? Number(composedFiles[0].file_id) : null);
                } else {
                  setViewerComposition('single');
                  setViewerFileId(value ? Number(value) : null);
                }
              }}
              className="ml-auto max-w-56 rounded border px-2 py-1 text-xs"
              aria-label="Modelo visible en 3D"
            >
              <option value="">Sin modelo</option>
              <option value="all">Todos los IFC seleccionados ({selectedFileIds.length})</option>
              {federatedIfcCount > 0 && <option value="federated">Federado - todos ({federatedIfcCount})</option>}
              {files.filter((file) => selectedFileIds.includes(Number(file.file_id))).map((file) =>
                <option key={file.file_id} value={file.file_id}>{file.specialty_name ? `${file.specialty_name} · ` : ''}{file.name}</option>
              )}
            </select>
            )}
          </div>
          <div className="relative min-h-[250px] min-w-0 w-full flex-1 overflow-hidden bg-slate-900">
            {viewerFiles.length > 0 && <IFCViewer
              ref={viewerRef}
              fileBuffer={fileBuffer}
              fileBuffers={fileBuffers}
              preserveIfcCoordinates={viewerComposition !== 'single'}
              projectId={projectId}
              fileName={viewerFiles.map((file) => file.name).join(', ')}
              isActive
              enableMultiSelection
              onSelectionChange={onModelRowClick}
              onReadyChange={handleViewerReady}
            /> }
            {loadingModel && <div className="absolute inset-0 flex items-center justify-center bg-slate-900/80 text-white"><Loader2 className="mr-2 animate-spin" /> Cargando modelo…</div>}
            {viewerFileId === null && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-gray-300">Selecciona un IFC vigente en la sección Fuentes VPR para abrir el visor 3D.</div>}
          </div>
        </aside>
      </div>
      {showMetradoConfig && (
        <MetradoRulesModal
          rules={metradoRules}
          partidas={availableMetradoPartidas}
          propertyCatalog={propertyCatalog}
          saving={savingMetradoRules}
          writable={writable}
          onChange={setMetradoRules}
          onClose={() => setShowMetradoConfig(false)}
          onApply={() => void applyMetradoRules()}
        />
      )}
    </div>
  );
};

export default CostosTab;
