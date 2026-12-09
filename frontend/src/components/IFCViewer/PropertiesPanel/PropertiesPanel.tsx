import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Search, ChevronDown, ChevronUp, ChevronRight, X as XIcon, Pin, PinOff,
  Info, Box, Layers, Tag, ListTree, Shapes, Link2, Copy, Check,
} from 'lucide-react';
import type { ParamIndexEntry } from '../hooks/useModelLoader';
import type { SelectedEntity } from '../types';
import type { IfcDocumentVersion } from '../../../services/ifcfiles.service';
import { formatTypeName } from '../CategoryFilterPanel';

interface PropertiesPanelProps {
  isOpen: boolean;
  onClose: () => void;
  paramIndex: ParamIndexEntry[];
  entity: SelectedEntity | null;
  onSelectResult: (expressId: number) => void;
  onDeselect: () => void;
  fileName?: string;
  versionHistory?: IfcDocumentVersion[];
  isPinned?: boolean;
  onTogglePinned?: () => void;
  leftOffset?: number;
}

const SECTION_ICONS: Record<string, React.ReactNode> = {
  caracteristicas: <Info size={15} />,
  material: <Box size={15} />,
  capa: <Layers size={15} />,
  clasificacion: <Tag size={15} />,
  propiedades: <ListTree size={15} />,
  tipo: <Shapes size={15} />,
  definidopor: <Link2 size={15} />,
};

const Row: React.FC<{ label: string; value: string }> = ({ label, value: rawValue }) => {
  const value = formatNumericValue(rawValue);
  return (
  <div className="grid grid-cols-[minmax(0,1fr)_minmax(90px,1.15fr)] items-start gap-3 text-[11px] leading-4 px-1.5 py-1.5 border-b border-gray-50 last:border-b-0">
    <span className="text-gray-500 min-w-0 break-words border-r border-gray-200 pr-3" title={label}>{label}</span>
    <span className="text-[#0056b3] text-right min-w-0 break-words font-medium" title={value || undefined}>{value || '—'}</span>
  </div>
  );
};

const NUMERIC_VALUE_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

const formatNumericValue = (value: string): string => {
  const trimmedValue = value.trim();
  if (!NUMERIC_VALUE_PATTERN.test(trimmedValue)) return value;

  const numericValue = Number(trimmedValue);
  return Number.isFinite(numericValue) ? numericValue.toFixed(3) : value;
};

const formatVersionDate = (value: string | null | undefined): string => {
  if (!value) return 'No disponible';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('es-PE');
};

const versionStatusLabel = (version: IfcDocumentVersion): string => {
  if (version.is_current) return 'Vigente';
  if (version.status === 'properties_ready') return 'Propiedades procesadas';
  if (version.status === 'done') return 'Archivada';
  if (version.status === 'processing') return 'Procesando';
  return 'Error';
};

const MIN_PANEL_WIDTH = 260;
const MIN_PANEL_HEIGHT = 200;
const MAX_PANEL_WIDTH = 640;
const MAX_PANEL_HEIGHT = 720;

const getHostId = (entity: SelectedEntity): string => {
  const normalize = (value: string) => value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

  const hostPropertyNames = new Set([
    'hostid',
    'idhost',
    'idanfitrion',
    'anfitrionid',
    'iddeanfitrion',
    'hostelementid',
    'idhostelement',
    'idrevit',
    'revitid',
  ]);

  for (const propertySet of entity.propertySets || []) {
    for (const property of propertySet.properties || []) {
      if (hostPropertyNames.has(normalize(property.name)) && property.value !== null && property.value !== undefined) {
        const value = String(property.value).trim();
        if (value) return value;
      }
    }
  }

  const isReinforcingElement = /REINFORCING|REBAR|TENDON/i.test(entity.type);

  // En el IFC de Revit usado por metrados, el identificador que aparece en
  // la columna DESCRIPCIÓN se exporta como Tag de la barra. Es el mismo
  // valor que aparece en el nombre antes del consecutivo `: 1`, `: 2`, etc.
  // Para las barras, este Tag es el respaldo correcto cuando el exportador
  // no crea una propiedad explícita HostId.
  if (isReinforcingElement && entity.tag?.trim()) {
    return entity.tag.trim();
  }

  // En los demás elementos, el exportador de Revit también suele colocar el
  // ElementId del anfitrión en Tag. Solo aceptamos un Tag numérico para no
  // mostrar etiquetas descriptivas que no sean IDs.
  const tagValue = entity.tag?.trim() || '';
  if (!isReinforcingElement && /^\d+$/.test(tagValue)) {
    return tagValue;
  }

  // Para los demás elementos, Revit suele exportar el ElementId del anfitrión
  // como el último segmento numérico del nombre IFC
  // (por ejemplo `Familia:Tipo:9064933`). Este respaldo no se aplica al acero:
  // en sus nombres el último número suele ser el consecutivo de la barra
  // (por ejemplo `...:1346175: 1`), no el ID del elemento anfitrión.
  if (!isReinforcingElement) {
    return entity.name.match(/(?:^|[:\s])([0-9]+)\s*$/)?.[1] || '';
  }

  return '';
};

// Botón chiquito de copiar — usado en el header para GUID/ID interno
// (punto 6 de pendientes-sin-definir-frontend.md: antes se mostraban
// crudos, sin ninguna etiqueta ni forma fácil de copiarlos).
const CopyIdButton: React.FC<{ value: string }> = ({ value }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async (e) => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        } catch {
          // El portapapeles puede fallar (permiso denegado, contexto no
          // seguro) — no es crítico, el valor sigue visible para
          // seleccionarlo a mano.
        }
      }}
      title="Copiar"
      className="text-gray-300 hover:text-[#0056b3] transition-colors flex-shrink-0"
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
    </button>
  );
};

const SectionHeader: React.FC<{
  id: string;
  label: string;
  count?: number;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
}> = ({ id, label, count, collapsed, onToggle }) => {
  const isCollapsed = collapsed.has(id);
  return (
    <button
      onClick={() => onToggle(id)}
      className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-gray-50 transition-colors border-b border-gray-100"
    >
      {isCollapsed ? <ChevronRight size={13} className="text-gray-400" /> : <ChevronDown size={13} className="text-gray-400" />}
      {SECTION_ICONS[id] && <span className="text-gray-500">{SECTION_ICONS[id]}</span>}
      <span className="text-xs font-medium text-gray-700 flex-1 text-left">{label}</span>
      {count !== undefined && <span className="text-[10px] text-gray-400">{count}</span>}
    </button>
  );
};

const PropertiesPanel: React.FC<PropertiesPanelProps> = ({
  isOpen, onClose, paramIndex, entity, onSelectResult, onDeselect, fileName, versionHistory = [],
  isPinned = false, onTogglePinned,
  leftOffset = 0,
}) => {
  const [size, setSize] = useState({ width: 320, height: 440 });
  const resizeStartRef = useRef({ x: 0, y: 0, w: 0, h: 0 });

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    resizeStartRef.current = { x: e.clientX, y: e.clientY, w: size.width, h: size.height };
    const onMove = (ev: MouseEvent) => {
      const { x, y, w, h } = resizeStartRef.current;
      setSize({
        width: Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, w + (ev.clientX - x))),
        height: Math.max(MIN_PANEL_HEIGHT, Math.min(MAX_PANEL_HEIGHT, h + (ev.clientY - y))),
      });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(
    new Set([
      'identificacion', 'datos-revit', 'cantidades', 'materiales', 'ubicacion', 'relaciones', 'geometria', 'historial', 'historial-versiones',
      'property-set-datos-de-identidad', 'property-set-datos', 'property-set-cotas',
      'property-set-restricciones', 'property-set-otros', 'property-set-construction', 'property-set-construccion',
      'property-set-phasing', 'property-set-proceso-por-fases', 'property-set-fase-de-creacion',
    ])
  );
  // Todo el bloque de detalles (búsqueda por parámetro + las 8 secciones)
  // arranca oculto detrás de este toggle — por defecto solo se ve el
  // nombre y el GUID del elemento en el header. Se resetea a cerrado
  // cada vez que cambia el elemento seleccionado.
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  useEffect(() => {
    // Las propiedades deben permanecer contraídas al seleccionar elementos.
    setDetailsExpanded(true);
  }, [entity?.expressId]);

  const toggle = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const globalResults = useMemo(() => {
    if (entity || !query.trim()) return [];
    const q = query.toLowerCase();
    const matches = paramIndex.filter(
      (p) => p.paramName.toLowerCase().includes(q) || p.paramValue.toLowerCase().includes(q)
    );
    const grouped = new Map<number, { expressId: number; elementName: string; typeName: string; matches: { paramName: string; paramValue: string }[] }>();
    for (const m of matches) {
      if (!grouped.has(m.expressId)) {
        grouped.set(m.expressId, { expressId: m.expressId, elementName: m.elementName, typeName: m.typeName, matches: [] });
      }
      grouped.get(m.expressId)!.matches.push({ paramName: m.paramName, paramValue: m.paramValue });
    }
    return Array.from(grouped.values()).slice(0, 30);
  }, [paramIndex, query, entity]);

  const elementParams = useMemo(() => {
    if (!entity) return [];

    if (entity.propertySets && entity.propertySets.length > 0) {
      const params: { category: string; paramName: string; paramValue: string }[] = [];
      for (const pset of entity.propertySets) {
        for (const prop of pset.properties || []) {
          params.push({
            category: pset.scope === 'type' ? 'Datos de Tipo' : pset.name,
            paramName: prop.name,
            paramValue: String(prop.value),
          });
        }
      }
      return params;
    }

    return paramIndex
      .filter((p) => p.expressId === entity.expressId)
      .map((p) => ({ category: p.category, paramName: p.paramName, paramValue: p.paramValue }));
  }, [entity, paramIndex]);

  const { grouped, totalMatches } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? elementParams.filter((p) => p.paramName.toLowerCase().includes(q) || p.paramValue.toLowerCase().includes(q))
      : elementParams;
    const map = new Map<string, { paramName: string; paramValue: string }[]>();
    for (const p of filtered) {
      if (!map.has(p.category)) map.set(p.category, []);
      map.get(p.category)!.push({ paramName: p.paramName, paramValue: p.paramValue });
    }
    return { grouped: map, totalMatches: filtered.length };
  }, [elementParams, query]);

  const categories = Array.from(grouped.keys());
  const hostId = entity ? getHostId(entity) : '';
  const hostCategory = entity
    ? elementParams.find((param) => /categor[ií]a\s+de\s+anfitri[oó]n|host\s+category/i.test(param.paramName))
    : undefined;
  const isReinforcingElement = Boolean(entity && /REINFORCING|REBAR|TENDON/i.test(entity.type));
  const hostIdDisplay = hostId || (isReinforcingElement && hostCategory ? 'No informado en IFC' : '');
  const paramsMatching = (pattern: RegExp) => elementParams.filter((param) =>
    pattern.test(`${param.category} ${param.paramName}`),
  );
  const revitParams = paramsMatching(/revit|host|element|familia|family|nivel|level|fase|phase|workset|opci[oó]n|design/i);
  const quantityParams = paramsMatching(/cantidad|quantity|[áa]rea|area|volumen|volume|longitud|length|ancho|width|alto|height|peso|weight|unidad|unit/i);
  const locationParams = paramsMatching(/ubicaci[oó]n|location|nivel|level|piso|storey|ambiente|room|space|elevaci[oó]n|elevation/i);
  const relationParams = paramsMatching(/relaci[oó]n|relation|host|parent|container|system|group|opening|void|fill|connection|conexi[oó]n/i);
  const geometryParams = paramsMatching(/geometr[ií]a|geometry|dimensi[oó]n|dimension|placement|posici[oó]n|position|offset|pendiente|slope/i);
  const historyParams = paramsMatching(/historial|history|versi[oó]n|version|revisi[oó]n|revision|creaci[oó]n|creation|modific|change|fase|phase|estado|state/i);
  const renderRows = (rows: { label: string; value: string }[]) => rows.length > 0
    ? rows.map((row, index) => (
      <Row
        key={`${row.label}-${index}`}
        label={row.label}
        value={row.value}
      />
    ))
    : <p className="text-[11px] text-gray-400 py-1.5">No disponible</p>;
  const propertySetGroupName = (category: string, paramName: string) => {
    const normalizedCategory = category
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    if (
      normalizedCategory === 'DATOS DE TIPO'
      || normalizedCategory.endsWith('(TYPE)')
      || normalizedCategory.endsWith('(TIPO)')
    ) return 'Datos de Tipo';

    const normalized = `${category} ${paramName}`
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    if (normalized.includes('IDENTITY') || normalized.includes('IDENTIDAD')) return 'Datos de identidad';
    if (normalized.includes('QUANTITY') || normalized.includes('COTA') || normalized.includes('DIMENSION') || normalized.includes('TAKEOFF')) return 'Cotas';
    if (normalized.includes('RESTRICTION') || normalized.includes('RESTRICCION') || normalized.includes('CONSTRAINT')) return 'Restricciones';
    if (normalized.includes('OTROS') || normalized.includes('OTHER')) return 'Otros';
    if (normalized === 'DATA' || normalized.includes(' DATOS') || normalized.includes('GENERAL') || normalized.includes('PSET_PLATECOMMON')) return 'Datos';
    return category;
  };
  const propertySetGroups = new Map<string, { paramName: string; paramValue: string }[]>();
  for (const param of elementParams) {
    const groupName = propertySetGroupName(param.category, param.paramName);
    if (!propertySetGroups.has(groupName)) propertySetGroups.set(groupName, []);
    propertySetGroups.get(groupName)!.push({ paramName: param.paramName, paramValue: param.paramValue });
  }
  const propertySetGroupOrder = ['Datos de Tipo', 'Datos de identidad', 'Datos', 'Cotas', 'Restricciones', 'Otros'];
  const orderedPropertySetGroups = Array.from(propertySetGroups.entries()).sort(([a], [b]) => {
    const aIndex = propertySetGroupOrder.indexOf(a);
    const bIndex = propertySetGroupOrder.indexOf(b);
    if (aIndex === -1 && bIndex === -1) return a.localeCompare(b);
    if (aIndex === -1) return 1;
    if (bIndex === -1) return -1;
    return aIndex - bIndex;
  });
  const propertySetSectionId = (groupName: string) => `property-set-${groupName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')}`;
  const allSectionKeys = [
    'identificacion', 'datos-revit', 'cantidades', 'materiales', 'ubicacion', 'relaciones', 'geometria', 'historial', 'historial-versiones',
    ...orderedPropertySetGroups.map(([groupName]) => propertySetSectionId(groupName)),
  ];
  const sectionKeySignature = allSectionKeys.join('|');

  useEffect(() => {
    if (!entity) return;
    setCollapsed((previous) => {
      const next = new Set(previous);
      let changed = false;
      for (const key of allSectionKeys) {
        if (!next.has(key)) {
          next.add(key);
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [entity?.expressId, entity?.loadingDetails, sectionKeySignature]);

  if (!isOpen) return null;

  const showSearchAndSections = true;

  return (
    <div
      className="bg-white border border-gray-200 rounded-xl shadow-2xl flex flex-col overflow-hidden relative"
      style={{
        width: size.width,
        maxWidth: isPinned ? `calc(100vw - ${leftOffset + 8}px)` : '90cqw',
        height: isPinned ? '100%' : undefined,
        maxHeight: isPinned ? '100%' : size.height,
      }}
    >
      <div className="flex items-start justify-between px-4 py-3 border-b border-gray-100 flex-shrink-0">
        {entity ? (
          <div className="min-w-0">
            <p className="text-lg font-bold text-[#0056b3] tracking-tight truncate">Propiedades</p>
            {/* GUID primero — es el identificador que se conoce desde
                Revit, más familiar que el ID interno del IFC. Los dos
                etiquetados y copiables (antes se mostraban crudos, uno
                al lado del otro, sin decir cuál era cuál). */}
            {entity.globalId && (
              <p className="text-[11px] text-gray-400 flex items-center gap-1 min-w-0">
                <span className="text-gray-300 flex-shrink-0">GUID:</span>
                <span className="font-mono truncate" title={entity.globalId}>{entity.globalId}</span>
                <CopyIdButton value={entity.globalId} />
              </p>
            )}
            <p className="text-[11px] text-gray-400 flex items-center gap-1 min-w-0">
              <span className="text-gray-300 flex-shrink-0">ID anfitrión:</span>
              <span className="font-mono truncate">{hostIdDisplay || '—'}</span>
              {hostId && <CopyIdButton value={hostId} />}
            </p>
          </div>
        ) : (
          <p className="text-sm font-semibold text-gray-800">Buscar en el modelo</p>
        )}
        <div className="flex items-center gap-1 flex-shrink-0 ml-2">
          {onTogglePinned && (
            <button
              type="button"
              onClick={onTogglePinned}
              className={`p-1 rounded transition-colors ${
                isPinned
                  ? 'text-[#0056b3] bg-blue-50 hover:bg-blue-100'
                  : 'text-gray-300 hover:text-[#0056b3] hover:bg-blue-50'
              }`}
              title={isPinned ? 'Desanclar panel' : 'Anclar panel en la pantalla'}
              aria-label={isPinned ? 'Desanclar panel' : 'Anclar panel en la pantalla'}
              aria-pressed={isPinned}
            >
              {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
            </button>
          )}
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700 p-1 rounded transition-colors">
            <XIcon size={16} />
          </button>
        </div>
      </div>


      {showSearchAndSections && (
        <div className="px-3 py-2.5 border-b border-gray-100 flex-shrink-0">
          <div className="flex items-center gap-2 bg-gray-50 rounded-lg px-2.5 py-1.5">
            <Search size={14} className="text-gray-400 flex-shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={entity ? 'Buscar parámetro o valor...' : 'Buscar en todo el modelo...'}
              className="bg-transparent text-xs text-gray-800 placeholder-gray-400 outline-none w-full"
              autoFocus
            />
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {!entity && (
          <>
            {!query.trim() && (
              <p className="text-xs text-gray-400 text-center py-6">Escribí para buscar en todo el modelo</p>
            )}
            {query.trim() && globalResults.length === 0 && (
              <p className="text-xs text-gray-400 text-center py-6">Sin resultados</p>
            )}
            {globalResults.map((r) => (
              <button
                key={r.expressId}
                onClick={() => onSelectResult(r.expressId)}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-50 border-b border-gray-100 transition-colors"
              >
                <p className="text-xs font-semibold text-gray-700 truncate" title={r.elementName}>{r.elementName}</p>
                <p className="text-[10px] text-gray-400">{formatTypeName(r.typeName)}</p>
                {r.matches.slice(0, 2).map((m, i) => (
                  <p key={i} className="text-[10px] text-[#0056b3] mt-0.5 truncate" title={`${m.paramName}: ${m.paramValue}`}>
                    {m.paramName}: {formatNumericValue(m.paramValue)}
                  </p>
                ))}
              </button>
            ))}
          </>
        )}

        {entity && (
          <>
            <SectionHeader id="identificacion" label="Identificación" count={6} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('identificacion') && (
              <div className="px-4 pb-2">
                {renderRows([
                  { label: 'Nombre', value: entity.name },
                  { label: 'GUID', value: entity.globalId },
                  { label: 'Descripción', value: entity.description },
                  { label: 'Clase IFC', value: entity.type },
                  { label: 'Tipo de objeto', value: entity.objectType },
                  { label: 'Tag', value: entity.tag },
                ])}
              </div>
            )}

            <SectionHeader id="datos-revit" label="Datos Revit" count={revitParams.length + (hostIdDisplay ? 1 : 0)} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('datos-revit') && (
              <div className="px-4 pb-2">
                {renderRows([
                  ...(hostIdDisplay ? [{ label: 'ID anfitrión', value: hostIdDisplay }] : []),
                  ...revitParams.map((param) => ({ label: param.paramName, value: param.paramValue })),
                ])}
              </div>
            )}

            {entity.loadingDetails ? (
              <p className="text-[11px] text-gray-400 text-center py-3">Cargando...</p>
            ) : orderedPropertySetGroups.length === 0 ? (
              <p className="text-[11px] text-gray-400 text-center py-1.5">No disponible</p>
            ) : (
              orderedPropertySetGroups.map(([groupName, rows]) => {
                const sectionId = propertySetSectionId(groupName);
                return (
                  <React.Fragment key={groupName}>
                    <SectionHeader id={sectionId} label={groupName} count={rows.length} collapsed={collapsed} onToggle={toggle} />
                    {!collapsed.has(sectionId) && (
                      <div className="px-4 pb-2">
                        {renderRows(rows.map((param) => ({ label: param.paramName, value: param.paramValue })))}
                      </div>
                    )}
                  </React.Fragment>
                );
              })
            )}

            <SectionHeader id="cantidades" label="Cantidades" count={quantityParams.length + (entity.area !== null ? 1 : 0) + (entity.volume !== null ? 1 : 0)} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('cantidades') && (
              <div className="px-4 pb-2">
                {renderRows([
                  ...(entity.area !== null ? [{ label: 'Área', value: String(entity.area) }] : []),
                  ...(entity.volume !== null ? [{ label: 'Volumen', value: String(entity.volume) }] : []),
                  ...quantityParams.map((param) => ({ label: param.paramName, value: param.paramValue })),
                ])}
              </div>
            )}

            <SectionHeader id="materiales" label="Materiales" count={entity.materials?.length || undefined} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('materiales') && (
              <div className="px-4 pb-2">
                {renderRows((entity.materials || []).map((material, index) => ({ label: `Material ${index + 1}`, value: material })))}
              </div>
            )}

            <SectionHeader id="ubicacion" label="Ubicación espacial" count={locationParams.length || undefined} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('ubicacion') && (
              <div className="px-4 pb-2">
                {renderRows(locationParams.map((param) => ({ label: param.paramName, value: param.paramValue })))}
              </div>
            )}

            <SectionHeader id="relaciones" label="Relaciones" count={relationParams.length || undefined} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('relaciones') && (
              <div className="px-4 pb-2">
                {renderRows(relationParams.map((param) => ({ label: param.paramName, value: param.paramValue })))}
              </div>
            )}

            <SectionHeader id="geometria" label="Geometría" count={geometryParams.length || undefined} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('geometria') && (
              <div className="px-4 pb-2">
                {renderRows(geometryParams.map((param) => ({ label: param.paramName, value: param.paramValue })))}
              </div>
            )}

            <SectionHeader id="historial-versiones" label="Historial de versiones" count={versionHistory.length || undefined} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('historial-versiones') && (
              <div className="px-4 pb-2">
                {versionHistory.length > 0 ? versionHistory.map((version) => (
                  <div key={version.ifc_file_id} className="border-b border-gray-100 last:border-b-0 py-1.5">
                    <p className="text-[11px] font-semibold text-gray-700 px-1.5 pb-0.5">
                      Versión {version.version_number}{version.is_current ? ' · vigente' : ''}
                    </p>
                    {renderRows([
                      { label: 'Estado', value: versionStatusLabel(version) },
                      { label: 'Fecha de exportación', value: formatVersionDate(version.uploaded_at) },
                      { label: 'Archivo', value: version.name },
                      { label: 'Exportado por', value: [version.uploader_name, version.uploader_last_name].filter(Boolean).join(' ') || 'No disponible' },
                      ...(version.processed_at ? [{ label: 'Procesado', value: formatVersionDate(version.processed_at) }] : []),
                    ])}
                  </div>
                )) : (
                  <p className="text-[11px] text-gray-400 py-1.5">No hay versiones exportadas registradas para este archivo.</p>
                )}
              </div>
            )}

            {false && (
            <>
            <SectionHeader id="historial" label="Historial del elemento" collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('historial') && (
              <div className="px-4 pb-2">
                {renderRows([
                  ...(entity.ownerHistory ? [
                    { label: 'Fecha de creación', value: entity.ownerHistory.creationDate },
                    { label: 'Usuario creador', value: entity.ownerHistory.owningUser },
                    { label: 'Aplicación creadora', value: entity.ownerHistory.owningApplication },
                    ...(entity.ownerHistory.changeAction ? [{ label: 'Acción de cambio', value: entity.ownerHistory.changeAction }] : []),
                    ...(entity.ownerHistory.lastModifiedDate ? [{ label: 'Última modificación', value: entity.ownerHistory.lastModifiedDate }] : []),
                    ...(entity.ownerHistory.lastModifyingUser ? [{ label: 'Último usuario', value: entity.ownerHistory.lastModifyingUser }] : []),
                    ...(entity.ownerHistory.lastModifyingApplication ? [{ label: 'Última aplicación', value: entity.ownerHistory.lastModifyingApplication }] : []),
                    ...(entity.ownerHistory.state ? [{ label: 'Estado', value: entity.ownerHistory.state }] : []),
                  ] : []),
                  ...historyParams.map((param) => ({ label: param.paramName, value: param.paramValue })),
                ])}
              </div>
            )}
            </>
            )}
          </>
        )}

        {false && entity && (
          <>
            <SectionHeader id="caracteristicas" label="Características" count={4} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('caracteristicas') && (
              <div className="px-4 pb-2">
                <Row label="Nombre" value={entity.name} />
                <Row label="GUID" value={entity.globalId} />
                <Row label="Descripción" value={entity.description} />
                <Row label="Tipo de objeto" value={entity.objectType} />
                <Row label="Tag" value={entity.tag} />
                <Row label="Archivo" value={fileName || ''} />
              </div>
            )}

            <SectionHeader id="historial" label="Historial de creación" collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('historial') && (
              <div className="px-4 pb-2">
                {entity.ownerHistory ? (
                  <>
                    <Row label="Fecha de creación" value={entity.ownerHistory.creationDate} />
                    <Row label="Usuario" value={entity.ownerHistory.owningUser} />
                    <Row label="Aplicación" value={entity.ownerHistory.owningApplication} />
                  </>
                ) : (
                  <p className="text-[11px] text-gray-400 py-1.5">No disponible</p>
                )}
              </div>
            )}

            <SectionHeader id="material" label="Material" count={entity.materials?.length || undefined} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('material') && (
              <div className="px-4 pb-2">
                {entity.materials && entity.materials.length > 0 ? (
                  entity.materials.map((m, i) => <Row key={i} label={`Material ${i + 1}`} value={m} />)
                ) : (
                  <p className="text-[11px] text-gray-400 py-1.5">No disponible</p>
                )}
              </div>
            )}

            <SectionHeader id="capa" label="Capa" collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('capa') && (
              <div className="px-4 pb-2"><p className="text-[11px] text-gray-400 py-1.5">No disponible</p></div>
            )}

            <SectionHeader id="clasificacion" label="Clasificación" collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('clasificacion') && (
              <div className="px-4 pb-2"><p className="text-[11px] text-gray-400 py-1.5">No disponible</p></div>
            )}

            <SectionHeader id="propiedades" label="Propiedades" count={entity.loadingDetails ? undefined : elementParams.length} collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('propiedades') && (
              <div className="pb-2">
                {entity.loadingDetails ? (
                  <p className="text-[11px] text-gray-400 text-center py-3">Cargando...</p>
                ) : categories.length === 0 ? (
                  <p className="text-[11px] text-gray-400 text-center py-3">
                    {query.trim() ? 'Sin resultados' : 'Sin parámetros indexados'}
                  </p>
                ) : (
                  categories.map((category) => (
                    <div key={category} className="px-4 pb-1.5">
                      <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">{category}</p>
                      {grouped.get(category)!.map((p, i) => <Row key={i} label={p.paramName} value={p.paramValue} />)}
                    </div>
                  ))
                )}
                <p className="text-[10px] text-gray-400 px-4 pt-1">
                  {totalMatches} de {elementParams.length} parámetros
                </p>
              </div>
            )}

            <SectionHeader id="tipo" label="Características del tipo" collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('tipo') && (
              <div className="px-4 pb-2"><p className="text-[11px] text-gray-400 py-1.5">No disponible</p></div>
            )}

            <SectionHeader id="definidopor" label="Definido por" collapsed={collapsed} onToggle={toggle} />
            {!collapsed.has('definidopor') && (
              <div className="px-4 pb-2"><p className="text-[11px] text-gray-400 py-1.5">No disponible</p></div>
            )}
          </>
        )}
      </div>

      <div
        onMouseDown={handleResizeStart}
        title="Arrastrar para agrandar"
        className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize"
        style={{ background: 'linear-gradient(135deg, transparent 50%, #cbd5e1 50%)' }}
      />
    </div>
  );
};

export default PropertiesPanel;
