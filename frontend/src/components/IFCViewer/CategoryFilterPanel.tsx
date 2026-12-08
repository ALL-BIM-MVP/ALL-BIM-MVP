import React, { useMemo, useState } from 'react';
import { X as XIcon, Layers, Building2, Settings2, Check } from 'lucide-react';

export interface GroupingOption {
  key: string;
  label: string;
}

export interface FilterGroup {
  value: string;
  label: string;
  ids: number[];
}

interface CategoryFilterPanelProps {
  isOpen: boolean;
  onClose: () => void;
  groupingKey: string;
  groupingOptions: GroupingOption[];
  onGroupingChange: (key: string) => void;
  groups: FilterGroup[];
  selectedValues: Set<string>;
  onToggleValue: (value: string) => void;
  onClearSelection: () => void;
}


export function formatTypeName(type: string): string {
  const stripped = type.replace(/^IFC/i, '');
  const spaced = stripped.replace(/([a-z])([A-Z])/g, '$1 $2');
  return spaced
    .toLowerCase()
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}


function sortLevelLabel(a: string, b: string): number {
  if (a === 'Sin nivel') 
    return 1;
  if (b === 'Sin nivel') 
    return -1;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

const CategoryFilterPanel: React.FC<CategoryFilterPanelProps> = ({
  isOpen,
  onClose,
  groupingKey,
  groupingOptions,
  onGroupingChange,
  groups,
  selectedValues,
  onToggleValue,
  onClearSelection,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const activeOption = groupingOptions.find((option) => option.key === groupingKey)
    ?? groupingOptions[0];
  const isLevel = groupingKey === 'level';
  const isCategory = groupingKey === 'category';
  const sortedGroups = useMemo(
    () => [...groups].sort((a, b) => {
      if (isLevel) return sortLevelLabel(a.label, b.label);
      return a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });
    }),
    [groups, isLevel]
  );

  if (!isOpen) return null;

  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-2xl w-[min(14rem,90cqw)] max-h-[440px] flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 flex-shrink-0">
        <div className="flex items-center gap-2">
          {isLevel ? <Building2 size={15} className="text-gray-500" /> : <Layers size={15} className="text-gray-500" />}
          <p className="text-sm font-semibold text-gray-800">{activeOption?.label ?? 'Agrupación'}</p>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setSettingsOpen((open) => !open)}
            className={`w-7 h-7 flex items-center justify-center rounded-lg transition-colors ${
              settingsOpen ? 'bg-blue-50 text-[#0056b3]' : 'text-gray-400 hover:bg-gray-100 hover:text-gray-700'
            }`}
            title="Configurar agrupación"
            aria-label="Configurar agrupación"
            aria-expanded={settingsOpen}
          >
            <Settings2 size={15} />
          </button>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700" aria-label="Cerrar filtros">
            <XIcon size={16} />
          </button>
        </div>
      </div>

      {settingsOpen && (
        <div className="px-3 py-2.5 border-b border-gray-100 flex-shrink-0 bg-gray-50/70">
          <p className="px-1 mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-400">
            Agrupar por
          </p>
          <div className="max-h-44 overflow-y-auto space-y-0.5">
            {groupingOptions.map((option) => {
              const selected = option.key === groupingKey;
              return (
                <button
                  key={option.key}
                  onClick={() => {
                    onGroupingChange(option.key);
                    setSettingsOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-[11px] transition-colors ${
                    selected ? 'bg-blue-50 text-[#0056b3] font-semibold' : 'text-gray-600 hover:bg-white'
                  }`}
                >
                  <span className="truncate">{option.label}</span>
                  {selected && <Check size={13} className="flex-shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="px-4 py-2 border-b border-gray-100 flex-shrink-0">
        <button
          onClick={onClearSelection}
          disabled={selectedValues.size === 0}
          className={`flex items-center gap-1.5 pl-2.5 pr-2 py-1 rounded-full text-[11px] font-medium transition-colors ${
            selectedValues.size > 0
              ? 'bg-blue-50 text-[#0056b3] hover:bg-blue-100 cursor-pointer'
              : 'bg-transparent text-gray-300 cursor-default'
          }`}
        >
          <span>Filtro activo{selectedValues.size > 0 ? ` (${selectedValues.size})` : ''}</span>
          {selectedValues.size > 0 && <XIcon size={12} />}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {sortedGroups.length === 0 && (
          <p className="text-xs text-gray-400 text-center py-6">
            {isCategory ? 'Sin categorías' : isLevel ? 'Sin niveles detectados' : 'Sin valores detectados'}
          </p>
        )}
        {sortedGroups.map((g) => (
          <label
            key={g.value}
            className="flex items-center gap-2.5 px-4 py-2 border-b border-gray-50 hover:bg-gray-50 cursor-pointer select-none"
          >
            <input
              type="checkbox"
              checked={selectedValues.has(g.value)}
              onChange={() => onToggleValue(g.value)}
              className="w-4 h-4 flex-shrink-0 rounded border-gray-300 text-[#0056b3] accent-[#0056b3]"
            />
            <span className="text-xs text-gray-700 truncate">{g.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
};

export default CategoryFilterPanel;
