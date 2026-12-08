// src/components/tabs/PartidasTree.tsx
import React, { useEffect, useState, useCallback } from 'react';

import { ChevronRight, ChevronDown, ChevronLeft, Loader2, AlertTriangle, Folder, FolderOpen, Ruler, SlidersHorizontal, Save, Trash2, Info, Focus } from 'lucide-react';

import {
  PartidaNode,
  getPartidasTree,
  getPartidaElements,
} from '../../../services/ifcfiles.service';
import { useTemplates } from '../../../hooks/useTemplates';
import {
  templateColumnsToPartidaRequest,
  toTemplateSetsInput,
  replaceTemplateColumns,
  deleteTemplate,
} from '../../../services/templates.service';
import type { PartidaDetail, PartidaGroup } from '../../../services/ifcfiles.service';
import type { TemplateFull, TemplateSet } from '../../../services/templates.service';
import TemplateSelector from './Templates/TemplateSelector';
import TemplateEditor from './Templates/TemplateEditor';
import MetradosTable from './Templates/MetradosTable';

interface PartidasTreeProps {
  ifcFileId: string;
  ifcFileIds?: string[];
  currentUserId?: number;
  onSelectAllInViewer?: (
    expressIds: number[],
    globalIds?: (string | null)[],
    sourceFileIds?: (string | null)[],
  ) => void;
  onSelectGroupInViewer?: (
    expressIds: number[],
    globalIds?: (string | null)[],
    options?: { focus?: boolean; showPopup?: boolean },
    sourceFileIds?: (string | null)[],
  ) => void;
  onClearSelectionInViewer?: () => void;
 
  focusPartida?: { partida_id: number; code: string; description: string; unit: string | null; expressId: number; source_file_id?: string } | null;
  onFocusPartidaHandled?: () => void;
}

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toLocaleString('es-PE', { maximumFractionDigits: 4 });
}

function sumNullable(values: Array<number | null | undefined>): number | null {
  const present = values.filter((value): value is number => value !== null && value !== undefined && Number.isFinite(value));
  return present.length > 0 ? present.reduce((sum, value) => sum + value, 0) : null;
}

function sourceRefsForNode(node: PartidaNode, fallbackFileId: string) {
  return node.source_partidas && node.source_partidas.length > 0
    ? node.source_partidas
    : [{ source_file_id: node.source_file_id ?? fallbackFileId, partida_id: node.partida_id }];
}

function mergePartidaDetails(details: PartidaDetail[]): PartidaDetail {
  const groupsByKey = new Map<string, PartidaGroup>();
  const resolvedByKey = new Map<string, PartidaDetail['resolved_properties'][number]>();

  for (const detail of details) {
    for (const property of detail.resolved_properties ?? []) {
      resolvedByKey.set(property.key, property);
    }
    for (const group of detail.groups ?? []) {
      const key = `${group.level_name}\u0000${group.space_name}\u0000${group.tag}`;
      const existing = groupsByKey.get(key);
      if (!existing) {
        groupsByKey.set(key, { ...group, elements: [...group.elements] });
        continue;
      }
      existing.element_count += group.element_count;
      existing.length += group.length;
      existing.run_length += group.run_length;
      existing.width += group.width;
      existing.height += group.height;
      existing.quantity += group.quantity;
      existing.area += group.area;
      existing.volume += group.volume;
      existing.weight += group.weight;
      existing.sub_total += group.sub_total;
      existing.elements = [...existing.elements, ...group.elements];
      existing.properties = { ...existing.properties, ...group.properties };
    }
  }

  return {
    partida_id: details[0]?.partida_id ?? 0,
    unit: details[0]?.unit ?? '',
    total: sumNullable(details.map((detail) => detail.total)) ?? 0,
    resolved_properties: [...resolvedByKey.values()],
    groups: [...groupsByKey.values()],
  };
}

async function loadMergedPartidaDetails(
  node: PartidaNode,
  fallbackFileId: string,
  options?: Parameters<typeof getPartidaElements>[2],
): Promise<PartidaDetail> {
  const sources = sourceRefsForNode(node, fallbackFileId);
  const results = await Promise.allSettled(
    sources.map((source) =>
      getPartidaElements(source.source_file_id, source.partida_id, options)
    )
  );
  const details = results
    .map((result, index) => {
      if (result.status !== 'fulfilled') return null;
      const sourceFileId = sources[index]?.source_file_id;
      return {
        ...result.value,
        groups: result.value.groups.map((group) => ({
          ...group,
          elements: group.elements.map((element) => ({ ...element, source_file_id: sourceFileId })),
        })),
      };
    })
    .filter((detail): detail is PartidaDetail => detail !== null);
  if (details.length === 0) {
    const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    throw rejected?.reason ?? new Error('No se pudo cargar el detalle de la partida.');
  }
  return mergePartidaDetails(details);
}

function mergePartidaTrees(trees: PartidaNode[][]): PartidaNode[] {
  let nextUiId = -1;

  const mergeLevel = (nodes: PartidaNode[]): PartidaNode[] => {
    const buckets = new Map<string, PartidaNode[]>();
    for (const node of nodes) {
      const key = node.code?.trim() || `${node.description}\u0000${node.unit ?? ''}`;
      const bucket = buckets.get(key) ?? [];
      bucket.push(node);
      buckets.set(key, bucket);
    }

    return [...buckets.values()]
      .sort((a, b) => (a[0].sort_order ?? 0) - (b[0].sort_order ?? 0))
      .map((bucket) => {
        const first = bucket[0];
        const sourcePartidas = bucket.flatMap((node) => sourceRefsForNode(node, node.source_file_id ?? ''))
          .filter((ref, index, refs) => refs.findIndex((candidate) =>
            candidate.source_file_id === ref.source_file_id && candidate.partida_id === ref.partida_id
          ) === index);
        return {
          ...first,
          partida_id: nextUiId--,
          source_partidas: sourcePartidas,
          element_count: bucket.reduce((sum, node) => sum + (node.element_count ?? 0), 0),
          total: sumNullable(bucket.map((node) => node.total)),
          children: mergeLevel(bucket.flatMap((node) => node.children ?? [])),
        };
      });
  };

  return mergeLevel(trees.flat());
}

function findPartidaByCode(nodes: PartidaNode[] | null, code: string): PartidaNode | null {
  if (!nodes) return null;
  for (const node of nodes) {
    if (node.code === code) return node;
    const child = findPartidaByCode(node.children ?? [], code);
    if (child) return child;
  }
  return null;
}

// Pantalla de detalle: reemplaza el árbol al hacer click en una partida hoja.
const PartidaDetailScreen: React.FC<{
  ifcFileId: string;
  node: PartidaNode;
  currentUserId: number;
  onBack: () => void;

  onSelectGroupInViewer?: (
    expressIds: number[],
    globalIds?: (string | null)[],
    options?: { focus?: boolean; showPopup?: boolean },
    sourceFileIds?: (string | null)[],
  ) => void;
  onSelectAllInViewer?: (
    expressIds: number[],
    globalIds?: (string | null)[],
    sourceFileIds?: (string | null)[],
  ) => void;
  onClearSelectionInViewer?: () => void;
 
  focusExpressId?: number | null;
}> = ({ ifcFileId, node, currentUserId, onBack, onSelectGroupInViewer, onSelectAllInViewer, onClearSelectionInViewer, focusExpressId }) => {
  const [detail, setDetail] = useState<PartidaDetail | null>(null);

  const [partidaIsolated, setPartidaIsolated] = useState(true);
  
  const [selectedGroupIndex, setSelectedGroupIndex] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'edit' | 'create'>('edit');
  const [quickSaving, setQuickSaving] = useState(false);
  const [previewSets, setPreviewSets] = useState<TemplateSet[] | null>(null);

  const {
    templates,
    activeTemplate,
    loadingActive,
    selectTemplate,
    refreshList,
    setActiveTemplateLocal,
  } = useTemplates();

  const effectiveSets = previewSets ?? activeTemplate?.sets ?? [];
  const displayTemplate: TemplateFull | null = activeTemplate
    ? { ...activeTemplate, sets: effectiveSets }
    : null;

  const isOwn =
    !!activeTemplate && !activeTemplate.is_system && activeTemplate.created_by === currentUserId;

  const handleQuickSave = useCallback(async () => {
    if (!isOwn || !activeTemplate) return;
    setQuickSaving(true);
    try {
      const updated = await replaceTemplateColumns(
        activeTemplate.template_id,
        toTemplateSetsInput(effectiveSets)
      );
      await refreshList();
      setActiveTemplateLocal(updated);
      setPreviewSets(null);
    } catch (err: any) {
      alert(err.message || 'No se pudo guardar la plantilla.');
    } finally {
      setQuickSaving(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwn, activeTemplate, effectiveSets]);

  const handleQuickDelete = useCallback(async () => {
    if (!isOwn || !activeTemplate) return;
    if (!window.confirm(`¿Borrar la plantilla "${activeTemplate.name}"? No se puede deshacer.`)) return;
    setQuickSaving(true);
    try {
      await deleteTemplate(activeTemplate.template_id);
      setPreviewSets(null);
      const list = await refreshList();
      const fallback = list.find((t) => t.is_default) ?? list[0];
      if (fallback) await selectTemplate(fallback.template_id);
    } catch (err: any) {
      alert(err.message || 'No se pudo borrar la plantilla.');
    } finally {
      setQuickSaving(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwn, activeTemplate]);

  const handleReorderColumn = useCallback(
    (setIndex: number, fromColIndex: number, toColIndex: number) => {
      const orderedSets = [...effectiveSets].sort((a, b) => a.sort_order - b.sort_order);
      const target = orderedSets[setIndex];
      if (!target) return;

      const visible = [...target.columns]
        .filter((c) => c.is_visible)
        .sort((a, b) => a.column_order - b.column_order);
      if (fromColIndex < 0 || fromColIndex >= visible.length) return;
      if (toColIndex < 0 || toColIndex >= visible.length) return;

      const [moved] = visible.splice(fromColIndex, 1);
      visible.splice(toColIndex, 0, moved);

      const hidden = target.columns.filter((c) => !c.is_visible);
      const reordered = [...visible.map((c, i) => ({ ...c, column_order: i + 1 })), ...hidden];

      const newSets = orderedSets.map((s, i) => (i === setIndex ? { ...s, columns: reordered } : s));
      setPreviewSets(newSets);
    },
    [effectiveSets]
  );

  
  useEffect(() => {
    setPartidaIsolated(true);
    setSelectedGroupIndex(null);
  }, [node.partida_id]);


  const handleToggleIsolatePartida = useCallback(() => {
    if (!detail || !onSelectAllInViewer) return;
    if (partidaIsolated) {
      onSelectAllInViewer([]);
      setPartidaIsolated(false);
    } else {
      const expressIds = detail.groups.flatMap((g) => g.elements.map((el) => Number(el.express_id)));
      const globalIds = detail.groups.flatMap((g) => g.elements.map((el) => el.global_id));
      const sourceFileIds = detail.groups.flatMap((g) => g.elements.map((el) => el.source_file_id ?? null));
      onSelectAllInViewer(expressIds, globalIds, sourceFileIds);
      setPartidaIsolated(true);
    }
    onClearSelectionInViewer?.();
    setSelectedGroupIndex(null);
  }, [detail, partidaIsolated, onSelectAllInViewer, onClearSelectionInViewer]);


  const handleToggleSelectGroup = useCallback(
    (group: PartidaGroup, index: number) => {
      if (selectedGroupIndex === index) {
        // La selección de una fila también aísla el grupo en el visor. Al
        // deseleccionarla hay que quitar ese aislamiento, igual que en el
        // flujo de un IFC individual.
        onSelectAllInViewer?.([]);
        onClearSelectionInViewer?.();
        setSelectedGroupIndex(null);
      } else if (onSelectGroupInViewer) {
        // Seleccionar una fila debe afectar únicamente a ese grupo. Antes
        // se aislaba toda la partida antes de resaltar la fila, por lo que
        // una escalera compartía la vista con los demás elementos. El grupo
        // de la fila ya se expande internamente a sus hijos en el visor.
        const expressIds = group.elements.map((el) => Number(el.express_id));
        const globalIds = group.elements.map((el) => el.global_id);
        const sourceFileIds = group.elements.map((el) => el.source_file_id ?? null);
        onSelectGroupInViewer(expressIds, globalIds, { focus: true, showPopup: true }, sourceFileIds);
        setSelectedGroupIndex(index);
      }
    },
    [detail, selectedGroupIndex, onSelectGroupInViewer, onSelectAllInViewer, onClearSelectionInViewer]
  );

  useEffect(() => {
    if (!detail || focusExpressId == null) return;
    const index = detail.groups.findIndex((g) =>
      g.elements.some((el) => Number(el.express_id) === focusExpressId)
    );
    if (index === -1) return;
    setSelectedGroupIndex(index);
    document.getElementById(`metrado-row-${index}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [detail, focusExpressId]);

  // La pantalla de detalle puede montarse antes de que termine la consulta de
  // elementos. Reaplicar aquí evita que el primer aislamiento se pierda en
  // una vista federada mientras el panel todavía está cargando.
  useEffect(() => {
    if (!detail || !partidaIsolated || (!onSelectGroupInViewer && !onSelectAllInViewer)) return;
    const expressIds = detail.groups.flatMap((g) => g.elements.map((el) => Number(el.express_id)));
    const globalIds = detail.groups.flatMap((g) => g.elements.map((el) => el.global_id));
    const sourceFileIds = detail.groups.flatMap((g) => g.elements.map((el) => el.source_file_id ?? null));
    if (expressIds.length === 0) return;
    if (onSelectGroupInViewer) {
      onSelectGroupInViewer(expressIds, globalIds, { focus: true, showPopup: false }, sourceFileIds);
    } else {
      onSelectAllInViewer?.(expressIds, globalIds, sourceFileIds);
    }
  }, [detail, partidaIsolated, onSelectAllInViewer, onSelectGroupInViewer]);

  const loadDetail = useCallback(
    (sets: TemplateSet[]) => {
      setLoading(true);
      setError(null);

      const columns = templateColumnsToPartidaRequest(sets);
      const options = { columns: columns.length > 0 ? columns : undefined };
      loadMergedPartidaDetails(node, ifcFileId, options)
        .then((details) => setDetail(details))
        .catch((err: any) => setError(err.message || 'Error al cargar el detalle de la partida.'))
        .finally(() => setLoading(false));
    },
    [ifcFileId, node]
  );

  const propertyColumnsSignature = JSON.stringify(templateColumnsToPartidaRequest(effectiveSets));

  useEffect(() => {
    if (loadingActive) return;
    if (!activeTemplate) return;
    loadDetail(effectiveSets);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node, activeTemplate?.template_id, loadingActive, propertyColumnsSignature]);

  return (
    <div className="flex flex-col h-full relative">
      <div className="flex items-center justify-between gap-2 mb-2 flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            onClick={onBack}
            className="w-6 h-6 flex items-center justify-center rounded text-gray-500 hover:bg-gray-100 hover:text-gray-700 transition-colors flex-shrink-0"
            title="Volver al árbol"
          >
            <ChevronLeft size={16} />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <p className="text-xs font-bold text-black truncate leading-tight min-w-0">
                {node.code} · {node.description}
              </p>
              <span
                title="Partida: ítem de medición de obra — agrupa los elementos del modelo que comparten este código, con su metrado total."
                className="flex-shrink-0"
              >
                <Info size={12} className="text-gray-400 cursor-help" />
              </span>
            </div>
            {detail && (
              <p className="text-[9px] text-gray-500 leading-tight truncate">
                {sourceRefsForNode(node, ifcFileId).length} IFC · {detail.groups.length} grupo(s) · total {formatNumber(detail.total)} {node.unit}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0 mr-3">
          {onSelectAllInViewer && (
            <button
              onClick={handleToggleIsolatePartida}
              disabled={!detail}
              title={
                partidaIsolated
                  ? 'Mostrar todo el modelo de nuevo (quitar aislamiento de esta partida)'
                  : 'Aislar toda la partida en el visor 3D'
              }
              className={`w-6 h-6 flex items-center justify-center rounded border transition-colors flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${
                partidaIsolated
                  ? 'bg-[#0056b3] border-[#0056b3] text-white'
                  : 'border-gray-300 bg-white text-gray-500 hover:bg-gray-50 hover:text-gray-700'
              }`}
            >
              <Focus size={13} />
            </button>
          )}
          <TemplateSelector
            templates={templates}
            activeTemplateId={activeTemplate?.template_id ?? null}
            loading={loadingActive}
            onSelect={(id) => {
              setPreviewSets(null);
              selectTemplate(id);
            }}
          />
          <span title="Plantilla: define qué columnas se muestran acá (propiedades del IFC, además de las columnas fijas).">
            <Info size={12} className="text-gray-400 cursor-help" />
          </span>
          <button
            onClick={() => {
              setEditorMode('create');
              setEditorOpen(true);
            }}
            title="Nueva plantilla (copia de la activa, totalmente editable)"
            className="text-[10px] font-semibold px-2 py-1 rounded border border-gray-300 bg-white text-gray-600 hover:bg-gray-50 transition-colors flex-shrink-0 whitespace-nowrap"
          >
            Plantilla nueva
          </button>
          <button
            onClick={() => {
              setEditorMode('edit');
              setEditorOpen(true);
            }}
            title="Mostrar/ocultar u agregar columnas de vista"
            className="w-6 h-6 flex items-center justify-center rounded border border-gray-300 bg-white text-gray-400 hover:text-gray-600 hover:bg-gray-50 transition-colors flex-shrink-0"
          >
            <SlidersHorizontal size={12} />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex-1 min-h-0 py-10 text-center text-gray-400">
          <Loader2 size={20} className="animate-spin mx-auto mb-2" />
          <p className="text-sm">Cargando detalle...</p>
        </div>
      ) : error ? (
        <div className="flex-1 min-h-0 py-10 text-center text-red-500">
          <AlertTriangle size={20} className="mx-auto mb-2" />
          <p className="text-sm">{error}</p>
        </div>
      ) : !detail || detail.groups.length === 0 ? (
        <div className="flex-1 min-h-0 py-10 text-center text-gray-400">
          <p className="text-sm">Sin elementos en esta partida.</p>
        </div>
      ) : displayTemplate ? (
        <MetradosTable
          template={displayTemplate}
          detail={detail}
          code={node.code}
          description={node.description}
          unit={node.unit}
          onReorderColumn={handleReorderColumn}
          onToggleGroupSelect={handleToggleSelectGroup}
          selectedGroupIndex={selectedGroupIndex}
        />
      ) : (
        <div className="flex-1 min-h-0 py-10 text-center text-gray-400">
          <AlertTriangle size={20} className="mx-auto mb-2 text-amber-500" />
          <p className="text-sm">No se pudo cargar ninguna plantilla de columnas.</p>
          <p className="text-xs mt-1">Revisá la pestaña Network (F12) el request a /api/templates.</p>
        </div>
      )}

      {isOwn && !loading && (
        <div className="absolute bottom-3 right-3 z-20 flex items-center gap-2 bg-white border-r border-b border-gray-200 rounded-full shadow-xl px-2 py-2">
          <button
            onClick={handleQuickSave}
            disabled={quickSaving}
            title="Guardar plantilla"
            className="w-9 h-9 flex items-center justify-center rounded-full bg-[#0056b3] text-white hover:bg-[#004494] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-md"
          >
            {quickSaving ? <Loader2 size={17} className="animate-spin" /> : <Save size={17} />}
          </button>
          <button
            onClick={handleQuickDelete}
            disabled={quickSaving}
            title="Borrar plantilla"
            className="w-9 h-9 flex items-center justify-center rounded-full bg-red-500 text-white hover:bg-red-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-md"
          >
            <Trash2 size={17} />
          </button>
        </div>
      )}

      {editorOpen && (
        <TemplateEditor
          source={activeTemplate}
          currentUserId={currentUserId}
          ifcFileId={ifcFileId}
          forceEditable={editorMode === 'create'}
          onChange={setPreviewSets}
          onSaved={async (saved) => {
            await refreshList();
            setActiveTemplateLocal(saved);
            setPreviewSets(null);
            setEditorOpen(false);
          }}
          onDeleted={async () => {
            await refreshList();
            setPreviewSets(null);
            setEditorOpen(false);
          }}
          onClose={() => {
            setEditorOpen(false);
          }}
        />
      )}
    </div>
  );
};

const PartidaTableRow: React.FC<{
  node: PartidaNode;
  depth: number;
  onSelectLeaf: (node: PartidaNode) => void;
  expandedIds: Set<number>;
  onToggleExpand: (partidaId: number) => void;
  lastSelectedPartidaId: number | null;
}> = ({ node, depth, onSelectLeaf, expandedIds, onToggleExpand, lastSelectedPartidaId }) => {
  const isLeaf = node.unit !== null;
  const hasChildren = node.children && node.children.length > 0;
  const expanded = expandedIds.has(node.partida_id);
  const isLastSelected = isLeaf && lastSelectedPartidaId === node.partida_id;

  const handleClick = () => {
    if (isLeaf) {
      onSelectLeaf(node);
    } else if (hasChildren) {
      onToggleExpand(node.partida_id);
    }
  };

  return (
    <>
      <tr className={
        isLastSelected
          ? 'bg-blue-50 hover:bg-blue-50 ring-1 ring-inset ring-[#0056b3]/30'
          : isLeaf ? 'bg-white hover:bg-gray-50' : 'bg-gray-100/70 hover:bg-gray-200/60'
      }>
        <td className="px-2.5 py-2 align-top border-r border-b border-gray-200" style={{ paddingLeft: 12 + depth * 18 }}>
          <button
            onClick={handleClick}
            title={isLeaf ? 'Ver tabla de metrados; mantener visible el modelo 3D' : undefined}
            className="inline-flex items-center gap-2 text-left cursor-pointer"
          >
            <span className="w-3.5 flex-shrink-0 text-gray-400">
              {!isLeaf && hasChildren ? (
                expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />
              ) : null}
            </span>
            {isLeaf ? (
              <Ruler size={14} className="text-[#0056b3] flex-shrink-0" />
            ) : expanded ? (
              <FolderOpen size={14} className="text-amber-500 flex-shrink-0" />
            ) : (
              <Folder size={14} className="text-amber-400 flex-shrink-0" />
            )}
            <span className="text-[11px] font-mono text-gray-500">{node.code}</span>
          </button>
        </td>
        <td className={`px-2.5 py-2 align-top border-r border-b border-gray-200 text-xs ${isLeaf ? 'text-black' : 'text-black font-bold'}`}>
          {node.description}
        </td>
        <td className="px-2.5 py-2 align-top border-r border-b border-gray-200 text-xs text-gray-600">
          {node.unit ?? '—'}
        </td>
        <td className="px-2.5 py-2 align-top border-r border-b border-gray-200 text-xs text-gray-600 text-right">
          {formatNumber(node.element_count)}
        </td>
        <td className="px-2.5 py-2 align-top border-r border-b border-gray-200 text-xs font-semibold text-gray-800 text-right">
          {formatNumber(node.total)}
        </td>
      </tr>

      {expanded && hasChildren && (
        <>
          {node.children.map((child) => (
            <PartidaTableRow
              key={child.partida_id}
              node={child}
              depth={depth + 1}
              onSelectLeaf={onSelectLeaf}
              expandedIds={expandedIds}
              onToggleExpand={onToggleExpand}
              lastSelectedPartidaId={lastSelectedPartidaId}
            />
          ))}
        </>
      )}
    </>
  );
};

// Componente principal: alterna entre árbol y pantalla de detalle.
const PartidasTree: React.FC<PartidasTreeProps> = ({
  ifcFileId,
  ifcFileIds,
  currentUserId = -1,
  onSelectAllInViewer,
  onSelectGroupInViewer,
  onClearSelectionInViewer,
  focusPartida,
  onFocusPartidaHandled,
}) => {
  const sourceFileIds = ifcFileIds && ifcFileIds.length > 0 ? ifcFileIds : [ifcFileId];
  const sourceFileIdsKey = sourceFileIds.join('|');
  const [tree, setTree] = useState<PartidaNode[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<PartidaNode | null>(null);


  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const toggleExpand = useCallback((partidaId: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(partidaId)) next.delete(partidaId);
      else next.add(partidaId);
      return next;
    });
  }, []);

  const [lastSelectedPartidaId, setLastSelectedPartidaId] = useState<number | null>(null);


  const [focusExpressId, setFocusExpressId] = useState<number | null>(null);

 
  useEffect(() => {
    if (!focusPartida) return;
    if (loading) return;
    const mergedNode = findPartidaByCode(tree, focusPartida.code);
    setSelectedNode(mergedNode ?? {
        partida_id: focusPartida.partida_id,
        parent_id: null,
        code: focusPartida.code,
        description: focusPartida.description,
        unit: focusPartida.unit,
        source_file_id: focusPartida.source_file_id,
        sort_order: 0,
        element_count: 0,
        total: null,
        children: [],
      });
    setLastSelectedPartidaId(focusPartida.partida_id);
    setFocusExpressId(focusPartida.expressId);
    onFocusPartidaHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPartida, loading, tree]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all(sourceFileIds.map(async (sourceFileId) => {
      const data = await getPartidasTree(sourceFileId);
      const annotate = (nodes: PartidaNode[]): PartidaNode[] => nodes.map((node) => ({
        ...node,
        source_file_id: sourceFileId,
        children: annotate(node.children ?? []),
      }));
      return annotate(data);
    }))
      .then((trees) => {
        if (!cancelled) {
          const data = mergePartidaTrees(trees);
          setTree(data);
          setExpandedIds(new Set(data.map((n) => n.partida_id)));
        }
      })
      .catch((err: any) => {
        if (!cancelled) setError(err.message || 'Error al cargar las partidas.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sourceFileIdsKey]);

  const isolatePartidaInViewer = useCallback(
    async (node: PartidaNode) => {
      if (!onSelectGroupInViewer && !onSelectAllInViewer) return;
      onClearSelectionInViewer?.();
      setIsolatingPartidaId(node.partida_id);
      try {
        const detail = await loadMergedPartidaDetails(node, ifcFileId);
        const expressIds = detail.groups.flatMap((g) => g.elements.map((el) => Number(el.express_id)));
        const globalIds = detail.groups.flatMap((g) => g.elements.map((el) => el.global_id));
        const sourceFileIds = detail.groups.flatMap((g) => g.elements.map((el) => el.source_file_id ?? null));
        // Abrir una partida desde el resumen debe usar exactamente la misma
        // selección coloreada que una fila del detalle. El aislamiento se
        // conserva, pero la partida también queda resaltada en cian.
        if (onSelectGroupInViewer) {
          onSelectGroupInViewer(expressIds, globalIds, { focus: true, showPopup: false }, sourceFileIds);
        } else {
          onSelectAllInViewer?.(expressIds, globalIds, sourceFileIds);
        }
        setPartidaIsolated(expressIds.length > 0);
      } catch (err: any) {
        setPartidaIsolated(false);
        alert(err.message || 'No se pudieron cargar los elementos de esta partida.');
      } finally {
        setIsolatingPartidaId(null);
      }
    },
    [ifcFileId, onClearSelectionInViewer, onSelectAllInViewer, onSelectGroupInViewer]
  );

  const handleSelectLeaf = useCallback(
    (node: PartidaNode) => {
      setSelectedNode(node);
      setLastSelectedPartidaId(node.partida_id);
      setFocusExpressId(null); // entrando por el árbol, ningún elemento puntual que señalar
      // Mantener el comportamiento esperado: abrir la partida también
      // filtra sus elementos en el visor. El hook del visor valida que la
      // lista resuelta tenga geometría antes de ocultar el resto.
      void isolatePartidaInViewer(node);
    },
    [isolatePartidaInViewer]
  );

  const handleBack = useCallback(() => {
    setSelectedNode(null);
  }, []);

  if (selectedNode) {
    return (
      <PartidaDetailScreen
        ifcFileId={selectedNode.source_file_id ?? ifcFileId}
        node={selectedNode}
        currentUserId={currentUserId}
        onBack={handleBack}
        onSelectGroupInViewer={onSelectGroupInViewer}
        onSelectAllInViewer={onSelectAllInViewer}
        onClearSelectionInViewer={onClearSelectionInViewer}
        focusExpressId={focusExpressId}
      />
    );
  }

  if (loading) {
    return (
      <div className="py-10 text-center text-gray-400">
        <Loader2 size={20} className="animate-spin mx-auto mb-2" />
        <p className="text-sm">Cargando partidas...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-10 text-center text-red-500">
        <AlertTriangle size={20} className="mx-auto mb-2" />
        <p className="text-sm">{error}</p>
      </div>
    );
  }

  if (!tree || tree.length === 0) {
    return (
      <div className="py-10 text-center text-gray-400">
        <p className="text-sm">No se encontraron partidas para este archivo.</p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="flex-1 min-h-0 overflow-auto rounded border border-gray-300">
        <table className="w-full text-[11px] border-separate border-spacing-0 min-w-[600px]">
          <thead>
            <tr className="bg-gray-100">
              <th className="sticky top-0 z-20 px-2.5 py-2 text-left font-semibold text-black bg-gray-100 border-r border-b border-gray-300">Código</th>
              <th className="sticky top-0 z-20 px-2.5 py-2 text-left font-semibold text-black bg-gray-100 border-r border-b border-gray-300">Descripción</th>
              <th className="sticky top-0 z-20 px-2.5 py-2 text-left font-semibold text-black bg-gray-100 border-r border-b border-gray-300">Unidad</th>
              <th className="sticky top-0 z-20 px-2.5 py-2 text-right font-semibold text-black bg-gray-100 border-r border-b border-gray-300">Cant.</th>
              <th className="sticky top-0 z-20 px-2.5 py-2 text-right font-semibold text-black bg-gray-100 border-r border-b border-gray-300">Total</th>
            </tr>
          </thead>
          <tbody>
            {tree.map((node) => (
              <PartidaTableRow
                key={node.partida_id}
                node={node}
                depth={0}
                onSelectLeaf={handleSelectLeaf}
                expandedIds={expandedIds}
                onToggleExpand={toggleExpand}
                lastSelectedPartidaId={lastSelectedPartidaId}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default React.memo(PartidasTree);
