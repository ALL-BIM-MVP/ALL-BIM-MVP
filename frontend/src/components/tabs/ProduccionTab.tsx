import { appConfirm } from '../../context/AppDialogProvider';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, CheckCircle2, ChevronDown, Download, FileText, Loader2, RefreshCw,
  Search, Trash2, Upload, X,
} from 'lucide-react';
import IFCViewer, { IFCViewerHandle } from '../IFCViewer/IFCViewer';
import {
  getFileContentArrayBuffer, IfcFile, listProjectIfcFiles,
} from '../../services/ifcfiles.service';
import {
  listPendingProductionElements, ProductionElement, ProductionExecutionInput,
  saveProductionExecutions,
} from '../../services/produccion.service';
import { getMyModuleAccess } from '../../services/module.service';

interface ProduccionTabProps {
  projectId: number;
}

interface ProductionDraft extends ProductionElement {
  startDate: string;
  endDate: string;
  originalStartDate: string;
  originalEndDate: string;
}

const rowKey = (row: Pick<ProductionElement, 'globalId' | 'groupIndex'>): string =>
  `${row.globalId}:${row.groupIndex}`;

const compactDateToInput = (value: string | null): string => {
  if (!value) return '';
  const compact = value.replaceAll('-', '').trim();
  if (!/^\d{8}$/.test(compact)) return '';
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
};

const inputDateToCompact = (value: string): string => value.replaceAll('-', '');

const hasValidDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const ProduccionTab: React.FC<ProduccionTabProps> = ({ projectId }) => {
  const viewerRef = useRef<IFCViewerHandle>(null);
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const [files, setFiles] = useState<IfcFile[]>([]);
  const [selectedFile, setSelectedFile] = useState<IfcFile | null>(null);
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [rows, setRows] = useState<ProductionDraft[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(true);
  const [loadingModel, setLoadingModel] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showFilePicker, setShowFilePicker] = useState(false);
  const [showPartidaFilter, setShowPartidaFilter] = useState(false);
  const [canRegister, setCanRegister] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [partidaIndex, setPartidaIndex] = useState<number | null>(null);
  const [selectedGlobalIds, setSelectedGlobalIds] = useState<string[]>([]);
  const [expandedPartidas, setExpandedPartidas] = useState<Set<string>>(new Set());
  const [bulkStartDate, setBulkStartDate] = useState('');
  const [bulkEndDate, setBulkEndDate] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const dirtyRows = useMemo(() => rows.filter((row) =>
    row.startDate !== row.originalStartDate || row.endDate !== row.originalEndDate
  ), [rows]);
  const hasUnsavedChanges = dirtyRows.length > 0;
  const hasUnsavedChangesRef = useRef(hasUnsavedChanges);
  hasUnsavedChangesRef.current = hasUnsavedChanges;

  const loadProductionRows = useCallback(async (file: IfcFile) => {
    setLoadingRows(true);
    setFeedback(null);
    try {
      const elements = await listPendingProductionElements(file.file_id);
      setRows(elements.map((element) => {
        const startDate = compactDateToInput(element.fecha_inicio);
        const endDate = compactDateToInput(element.fecha_fin);
        return {
          ...element,
          startDate,
          endDate,
          originalStartDate: startDate,
          originalEndDate: endDate,
        };
      }));
      setExpandedPartidas(new Set());
      setSelectedGlobalIds([]);
      setPartidaIndex(null);
    } catch (error) {
      setRows([]);
      setFeedback({
        type: 'error',
        message: error instanceof Error ? error.message : 'No se pudieron cargar los elementos de Producción.',
      });
    } finally {
      setLoadingRows(false);
    }
  }, []);

  const loadIfcFile = useCallback(async (file: IfcFile) => {
    if (hasUnsavedChangesRef.current
      && !await appConfirm('Hay fechas modificadas sin guardar. ¿Quieres descartarlas y cambiar de IFC?')) {
      return;
    }
    setLoadingModel(true);
    setFeedback(null);
    setShowFilePicker(false);
    setSelectedGlobalIds([]);
    setPartidaIndex(null);
    viewerRef.current?.clearSelection();
    viewerRef.current?.clearIsolation();
    try {
      const buffer = await getFileContentArrayBuffer(file.file_id);
      setSelectedFile(file);
      setFileBuffer(buffer);
      await loadProductionRows(file);
    } catch (error) {
      setFeedback({
        type: 'error',
        message: error instanceof Error ? error.message : 'No se pudo cargar el modelo IFC.',
      });
    } finally {
      setLoadingModel(false);
    }
  }, [loadProductionRows]);

  useEffect(() => {
    let mounted = true;
    const initialize = async () => {
      setLoadingFiles(true);
      try {
        const [availableFiles, access] = await Promise.all([
          listProjectIfcFiles(projectId, true, true),
          getMyModuleAccess(projectId, 'produccion'),
        ]);
        if (!mounted) return;
        const orderedFiles = [...availableFiles].sort((left, right) =>
          new Date(right.uploaded_at).getTime() - new Date(left.uploaded_at).getTime()
        );
        setFiles(orderedFiles);
        setCanRegister(access.permissions.process);
        if (orderedFiles.length > 0) await loadIfcFile(orderedFiles[0]!);
      } catch (error) {
        if (mounted) {
          setFeedback({
            type: 'error',
            message: error instanceof Error ? error.message : 'No se pudo iniciar el módulo de Producción.',
          });
        }
      } finally {
        if (mounted) setLoadingFiles(false);
      }
    };
    void initialize();
    return () => { mounted = false; };
  }, [projectId, loadIfcFile]);

  const rowsForPartida = useMemo(() => (
    partidaIndex === null ? rows : rows.filter((row) => row.groupIndex === partidaIndex)
  ), [rows, partidaIndex]);

  const searchedRows = useMemo(() => {
    const term = searchText.trim().toLowerCase();
    if (!term) return rowsForPartida;
    return rowsForPartida.filter((row) =>
      String(row.elementId).includes(term)
      || row.globalId.toLowerCase().includes(term)
      || row.partida.toLowerCase().includes(term)
      || row.descripcion.toLowerCase().includes(term)
    );
  }, [rowsForPartida, searchText]);

  const visibleRows = useMemo(() => (
    selectedGlobalIds.length === 0
      ? searchedRows
      : searchedRows.filter((row) => selectedGlobalIds.includes(row.globalId))
  ), [searchedRows, selectedGlobalIds]);

  const groupedRows = useMemo(() => {
    const groups = new Map<string, ProductionDraft[]>();
    for (const row of visibleRows) {
      const group = groups.get(row.partida) ?? [];
      group.push(row);
      groups.set(row.partida, group);
    }
    return [...groups.entries()];
  }, [visibleRows]);

  const availablePartidaIndexes = useMemo(() => (
    [...new Set(rows.map((row) => row.groupIndex))].sort((left, right) => left - right)
  ), [rows]);
  const isolationSignature = useMemo(() => (
    rowsForPartida.map((row) => `${row.expressId}:${row.globalId}`).join('|')
  ), [rowsForPartida]);

  useEffect(() => {
    if (partidaIndex === null) {
      viewerRef.current?.clearIsolation();
      return;
    }
    const modelRows = rowsForPartida;
    viewerRef.current?.isolateElementsByIds(
      modelRows.map((row) => row.expressId),
      modelRows.map((row) => row.globalId),
    );
  }, [partidaIndex, isolationSignature, fileBuffer]);

  useEffect(() => {
    if (selectedGlobalIds.length === 0) return;
    const selectedRows = rowsForPartida.filter((row) => selectedGlobalIds.includes(row.globalId));
    if (selectedRows.length === 0) return;
    setExpandedPartidas((current) => {
      const next = new Set(current);
      selectedRows.forEach((row) => next.add(row.partida));
      return next;
    });
    const focusedGlobalId = selectedGlobalIds[selectedGlobalIds.length - 1];
    const focusedRow = selectedRows.find((row) => row.globalId === focusedGlobalId) ?? selectedRows[0];
    if (focusedRow) {
      requestAnimationFrame(() => {
        rowRefs.current.get(rowKey(focusedRow))?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    }
  }, [selectedGlobalIds, rowsForPartida]);

  const onViewerSelectionChange = useCallback((globalIds: string[]) => {
    setSelectedGlobalIds(globalIds);
  }, []);

  const clearSelection = () => {
    setSelectedGlobalIds([]);
    viewerRef.current?.clearSelection();
  };

  const changePartidaFilter = (index: number | null) => {
    setPartidaIndex(index);
    setShowPartidaFilter(false);
    setSelectedGlobalIds([]);
    setBulkStartDate('');
    setBulkEndDate('');
    viewerRef.current?.clearSelection();
  };

  const updateDate = (
    row: ProductionDraft,
    key: 'startDate' | 'endDate',
    value: string,
  ) => {
    const keyToUpdate = rowKey(row);
    setRows((current) => current.map((candidate) =>
      rowKey(candidate) === keyToUpdate ? { ...candidate, [key]: value } : candidate
    ));
  };

  const applyDatesToSelected = () => {
    if (partidaIndex === null) {
      setFeedback({ type: 'error', message: 'Primero filtra una sola Partida (por ejemplo, Partida1).' });
      return;
    }
    if (selectedGlobalIds.length === 0) {
      setFeedback({ type: 'error', message: 'Selecciona uno o más elementos en el visor 3D con Ctrl+clic.' });
      return;
    }
    if (!hasValidDate(bulkStartDate) || !hasValidDate(bulkEndDate)
      || inputDateToCompact(bulkStartDate) > inputDateToCompact(bulkEndDate)) {
      setFeedback({
        type: 'error',
        message: 'Ingresa fechas reales; la Fecha Inicio debe ser igual o anterior a la Fecha Fin.',
      });
      return;
    }
    const selectedIds = new Set(selectedGlobalIds);
    const targetCount = rows.filter((row) =>
      row.groupIndex === partidaIndex && selectedIds.has(row.globalId)
    ).length;
    setRows((current) => current.map((row) =>
      row.groupIndex === partidaIndex && selectedIds.has(row.globalId)
        ? { ...row, startDate: bulkStartDate, endDate: bulkEndDate }
        : row
    ));
    setFeedback({
      type: 'success',
      message: `Fechas aplicadas a ${targetCount} fila(s) seleccionada(s) de Partida${partidaIndex}. Pulsa Descargar para guardar.`,
    });
  };

  const selectElement = async (row: ProductionDraft) => {
    setSelectedGlobalIds([row.globalId]);
    setExpandedPartidas((current) => new Set(current).add(row.partida));
    const found = await viewerRef.current?.selectByIdOrGuid(row.globalId);
    if (!found) {
      setFeedback({ type: 'error', message: 'No se encontró el elemento seleccionado dentro del visor IFC.' });
    }
  };

  const searchElement = () => {
    const term = searchText.trim().toLowerCase();
    if (!term) {
      setFeedback({ type: 'error', message: 'Escribe un Element ID o GlobalId en el buscador.' });
      return;
    }
    const match = rowsForPartida.find((row) =>
      String(row.elementId) === term || row.globalId.toLowerCase() === term
    );
    if (!match) {
      setFeedback({ type: 'error', message: 'No se encontró ese elemento en la partida filtrada.' });
      return;
    }
    void selectElement(match);
  };

  const synchronize = async () => {
    if (!selectedFile) return;
    if (hasUnsavedChanges
      && !await appConfirm('Sincronizar recargará las fechas del IFC y del historial, descartando cambios sin guardar. ¿Continuar?')) {
      return;
    }
    await loadProductionRows(selectedFile);
  };

  const saveCompleteRows = async () => {
    if (!selectedFile) {
      setFeedback({ type: 'error', message: 'Primero carga un archivo IFC procesado.' });
      return;
    }
    const completeRows = dirtyRows.filter((row) => row.startDate && row.endDate);
    if (completeRows.length === 0) {
      setFeedback({ type: 'error', message: 'Modifica las fechas de al menos una fila y completa ambas fechas.' });
      return;
    }

    const invalidRow = completeRows.find((row) =>
      !hasValidDate(row.startDate)
      || !hasValidDate(row.endDate)
      || inputDateToCompact(row.startDate) > inputDateToCompact(row.endDate)
    );
    if (invalidRow) {
      setFeedback({
        type: 'error',
        message: `Revisa las fechas del elemento ${invalidRow.elementId}, Partida${invalidRow.groupIndex}: deben ser fechas reales y la fecha de inicio igual o anterior a la fecha fin.`,
      });
      return;
    }

    const elements: ProductionExecutionInput[] = completeRows.map((row) => ({
      elementId: row.elementId,
      globalId: row.globalId,
      groupIndex: row.groupIndex,
      parameterPrefix: row.parameterPrefix,
      fechaInicio: inputDateToCompact(row.startDate),
      fechaFin: inputDateToCompact(row.endDate),
    }));

    setSaving(true);
    setFeedback(null);
    try {
      const result = await saveProductionExecutions(selectedFile.file_id, elements);
      const savedKeys = new Set(completeRows.map(rowKey));
      setRows((current) => current.map((row) => savedKeys.has(rowKey(row))
        ? { ...row, originalStartDate: row.startDate, originalEndDate: row.endDate, source: 'web' }
        : row
      ));
      setFeedback({
        type: 'success',
        message: `Se guardaron ${result.saved} fila(s) en PostgreSQL y en el historial de cambios.`,
      });
    } catch (error) {
      setFeedback({
        type: 'error',
        message: error instanceof Error ? error.message : 'No se pudieron guardar las fechas.',
      });
    } finally {
      setSaving(false);
    }
  };

  const clearIfc = async () => {
    if (hasUnsavedChanges
      && !await appConfirm('Hay fechas modificadas sin guardar. ¿Quieres limpiar el modelo y descartar esos cambios?')) {
      return;
    }
    setSelectedFile(null);
    setFileBuffer(null);
    setRows([]);
    setSearchText('');
    setSelectedGlobalIds([]);
    setPartidaIndex(null);
    setExpandedPartidas(new Set());
    setFeedback(null);
    viewerRef.current?.clearSelection();
    viewerRef.current?.clearIsolation();
  };

  return (
    <div className="h-full min-h-0 flex flex-col bg-white">
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_minmax(400px,1fr)]">
        <section className="relative min-h-[45vh] overflow-hidden bg-[#EEEEEE]">
          {fileBuffer ? (
            <IFCViewer
              ref={viewerRef}
              fileBuffer={fileBuffer}
              projectId={projectId}
              fileName={selectedFile?.name}
              enableMultiSelection
              onSelectionChange={onViewerSelectionChange}
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
              {loadingModel ? (
                <Loader2 size={34} className="animate-spin text-[#0056b3]" />
              ) : (
                <FileText size={38} className="text-slate-400" />
              )}
              <p className="text-sm text-slate-600">
                {loadingModel
                  ? 'Cargando modelo IFC...'
                  : 'Selecciona un IFC procesado para ver el modelo 3D y sus elementos.'}
              </p>
              {!loadingModel && (
                <button
                  onClick={() => setShowFilePicker(true)}
                  className="rounded bg-[#0056b3] px-4 py-2 text-sm font-semibold text-white hover:bg-[#004494]"
                >
                  Cargar IFC
                </button>
              )}
            </div>
          )}
          {partidaIndex !== null && (
            <div className="absolute bottom-3 left-3 rounded bg-white/90 px-3 py-2 text-xs font-medium text-slate-700 shadow">
              Vista aislada: Partida{partidaIndex}
            </div>
          )}
        </section>

        <section className="flex min-h-[45vh] min-w-0 flex-col border-l border-slate-200 bg-white">
          <header className="border-b border-slate-200 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-lg font-bold text-[#0056b3]">Producción</h1>
              <span className="text-xs text-slate-500">
                {rows.length} fila(s) · {selectedGlobalIds.length} elemento(s) seleccionado(s)
              </span>
            </div>
            <button
              onClick={() => setShowFilePicker(true)}
              className="mt-2 flex w-full items-center gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:border-blue-300"
            >
              <FileText size={15} className="shrink-0 text-[#0056b3]" />
              <span className="min-w-0 flex-1 truncate text-xs text-slate-700">
                {selectedFile?.name ?? 'Selecciona un IFC procesado'}
              </span>
              <ChevronDown size={14} className="shrink-0 text-slate-400" />
            </button>
          </header>

          {feedback && (
            <div className={`mx-3 mt-3 flex items-start gap-2 rounded border px-3 py-2 text-xs ${
              feedback.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            }`}>
              {feedback.type === 'error'
                ? <AlertCircle size={14} className="mt-0.5 shrink-0" />
                : <CheckCircle2 size={14} className="mt-0.5 shrink-0" />}
              <span>{feedback.message}</span>
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex items-center gap-2 border-b border-slate-100 p-2">
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded border border-slate-200 px-2 py-1.5">
                <Search size={14} className="shrink-0 text-slate-400" />
                <input
                  value={searchText}
                  onChange={(event) => setSearchText(event.target.value)}
                  placeholder="Buscar ID, GUID o partida"
                  className="min-w-0 flex-1 text-xs outline-none"
                />
              </div>
              <span className="shrink-0 text-[10px] text-slate-400">Fechas reales</span>
            </div>

            <div className="flex flex-wrap items-end gap-2 border-b border-slate-100 bg-slate-50 p-2">
              <label className="flex min-w-[125px] flex-1 flex-col gap-1 text-[10px] font-medium text-slate-600">
                Fecha Inicio para seleccionados
                <input
                  type="date"
                  value={bulkStartDate}
                  onChange={(event) => setBulkStartDate(event.target.value)}
                  disabled={!canRegister || partidaIndex === null || selectedGlobalIds.length === 0 || saving}
                  className="rounded border border-slate-200 bg-white px-2 py-1.5 text-xs disabled:bg-slate-100"
                />
              </label>
              <label className="flex min-w-[125px] flex-1 flex-col gap-1 text-[10px] font-medium text-slate-600">
                Fecha Fin para seleccionados
                <input
                  type="date"
                  value={bulkEndDate}
                  onChange={(event) => setBulkEndDate(event.target.value)}
                  disabled={!canRegister || partidaIndex === null || selectedGlobalIds.length === 0 || saving}
                  className="rounded border border-slate-200 bg-white px-2 py-1.5 text-xs disabled:bg-slate-100"
                />
              </label>
              <button
                onClick={applyDatesToSelected}
                disabled={!canRegister || partidaIndex === null || selectedGlobalIds.length === 0 || saving}
                className="rounded bg-blue-700 px-3 py-2 text-[10px] font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-40"
                title="Aplica las fechas solo a los elementos seleccionados y al grupo Partida filtrado."
              >
                Aplicar a seleccionados
              </button>
              {selectedGlobalIds.length > 0 && (
                <button
                  onClick={clearSelection}
                  className="rounded border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-100"
                  title="Mostrar nuevamente todos los elementos de la tabla"
                  aria-label="Limpiar selección"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              {loadingRows ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 size={20} className="animate-spin text-[#0056b3]" />
                  Cargando elementos...
                </div>
              ) : !selectedFile ? (
                <div className="p-6 text-center text-sm text-slate-500">Carga un IFC para consultar sus elementos.</div>
              ) : rows.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  {feedback?.type === 'error'
                    ? 'No se pudo completar la consulta; revisa el mensaje anterior.'
                    : 'Este IFC no tiene elementos con parámetros de partida 1–7.'}
                </div>
              ) : visibleRows.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  No hay elementos para los filtros actuales.
                </div>
              ) : (
                <table className="w-full min-w-[620px] border-collapse text-left text-[11px]">
                  <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700">
                    <tr>
                      <th className="relative border-b border-r border-slate-200 px-2 py-2">
                        <button
                          onClick={() => setShowPartidaFilter((visible) => !visible)}
                          className="flex w-full items-center justify-between gap-1 font-semibold"
                          aria-expanded={showPartidaFilter}
                        >
                          <span>Partida</span>
                          <ChevronDown size={13} />
                        </button>
                        {showPartidaFilter && (
                          <div className="absolute left-0 top-full z-30 min-w-[150px] rounded border border-slate-200 bg-white p-1 shadow-lg">
                            <button
                              onClick={() => changePartidaFilter(null)}
                              className={`block w-full rounded px-2 py-1.5 text-left ${partidaIndex === null ? 'bg-blue-50 text-blue-800' : 'hover:bg-slate-50'}`}
                            >
                              Todas las partidas
                            </button>
                            {availablePartidaIndexes.map((index) => (
                              <button
                                key={index}
                                onClick={() => changePartidaFilter(index)}
                                className={`block w-full rounded px-2 py-1.5 text-left ${partidaIndex === index ? 'bg-blue-50 text-blue-800' : 'hover:bg-slate-50'}`}
                              >
                                Partida{index}
                              </button>
                            ))}
                          </div>
                        )}
                      </th>
                      <th className="border-b border-r border-slate-200 px-2 py-2">Descripción de partida</th>
                      <th className="border-b border-r border-slate-200 px-2 py-2">Fecha Fin</th>
                      <th className="border-b border-slate-200 px-2 py-2">Fecha Inicio</th>
                    </tr>
                  </thead>
                  {groupedRows.map(([partida, group]) => {
                    const expanded = expandedPartidas.has(partida);
                    const partidaDescription = group.find((row) => row.descripcion.trim())?.descripcion.trim()
                      || 'Sin descripción de partida';
                    return (
                      <tbody key={partida}>
                        <tr
                          onClick={() => setExpandedPartidas((current) => {
                            const next = new Set(current);
                            if (next.has(partida)) next.delete(partida);
                            else next.add(partida);
                            return next;
                          })}
                          className="cursor-pointer bg-blue-50 hover:bg-blue-100"
                        >
                          <td colSpan={4} className="border-b border-blue-100 px-2 py-1.5 font-semibold text-blue-800">
                            <span className="inline-flex items-center gap-1">
                              <ChevronDown className={`transition-transform ${expanded ? '' : '-rotate-90'}`} size={13} />
                              {partida} · {partidaDescription}
                            </span>
                          </td>
                        </tr>
                        {expanded && group.map((row) => {
                          const selected = selectedGlobalIds.includes(row.globalId);
                          const editable = canRegister && !saving;
                          return (
                            <tr
                              key={rowKey(row)}
                              ref={(element) => {
                                if (element) rowRefs.current.set(rowKey(row), element);
                                else rowRefs.current.delete(rowKey(row));
                              }}
                              onClick={() => void selectElement(row)}
                              className={`cursor-pointer ${selected ? 'bg-amber-100 ring-1 ring-inset ring-amber-400' : 'hover:bg-slate-50'}`}
                              title={`Element ID: ${row.elementId} · GlobalId: ${row.globalId} · ${row.parameterPrefix}-Partida${row.groupIndex}`}
                            >
                              <td className="border-b border-r border-slate-100 px-2 py-2 font-medium text-slate-700">
                                {row.partida}
                                <span className="mt-0.5 block text-[9px] text-slate-400">Partida{row.groupIndex}</span>
                              </td>
                              <td className="border-b border-r border-slate-100 px-2 py-2 text-slate-600">
                                {row.descripcion}
                                <span className="mt-0.5 block text-[9px] text-slate-400">ID {row.elementId} · {row.source === 'web' ? 'Web' : 'IFC'}</span>
                              </td>
                              <td className="border-b border-r border-slate-100 px-1 py-1">
                                <input
                                  type="date"
                                  value={row.endDate}
                                  disabled={!editable}
                                  onClick={(event) => event.stopPropagation()}
                                  onChange={(event) => updateDate(row, 'endDate', event.target.value)}
                                  className="w-full min-w-[112px] rounded border border-slate-200 px-1 py-1 text-[10px] disabled:bg-slate-50"
                                  aria-label={`${row.parameterPrefix}-FechaFin${row.groupIndex} del elemento ${row.elementId}`}
                                />
                              </td>
                              <td className="border-b border-slate-100 px-1 py-1">
                                <input
                                  type="date"
                                  value={row.startDate}
                                  disabled={!editable}
                                  onClick={(event) => event.stopPropagation()}
                                  onChange={(event) => updateDate(row, 'startDate', event.target.value)}
                                  className="w-full min-w-[112px] rounded border border-slate-200 px-1 py-1 text-[10px] disabled:bg-slate-50"
                                  aria-label={`${row.parameterPrefix}-FechaInicio${row.groupIndex} del elemento ${row.elementId}`}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    );
                  })}
                </table>
              )}
            </div>

            <footer className="flex flex-wrap items-center justify-center gap-1 border-t border-slate-200 bg-white px-2 py-2">
              <button
                onClick={() => setShowFilePicker(true)}
                className="flex flex-col items-center gap-0.5 rounded px-2 py-1 text-slate-700 hover:bg-slate-100"
              >
                <Upload size={14} />
                <span className="text-[9px]">{selectedFile ? 'Cambiar IFC' : 'Cargar IFC'}</span>
              </button>
              <button
                onClick={clearIfc}
                disabled={!selectedFile}
                className="flex flex-col items-center gap-0.5 rounded px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                <Trash2 size={14} />
                <span className="text-[9px]">Limpiar</span>
              </button>
              <button
                onClick={searchElement}
                disabled={!selectedFile}
                className="flex flex-col items-center gap-0.5 rounded px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                <Search size={14} />
                <span className="text-[9px]">Buscar ID</span>
              </button>
              <button
                onClick={() => void synchronize()}
                disabled={!selectedFile || loadingRows || saving}
                className="flex flex-col items-center gap-0.5 rounded px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                <RefreshCw size={14} className={loadingRows ? 'animate-spin' : ''} />
                <span className="text-[9px]">Sincronizar</span>
              </button>
              <button
                onClick={() => void saveCompleteRows()}
                disabled={!selectedFile || !canRegister || saving || dirtyRows.length === 0}
                title={!canRegister
                  ? 'Tu rol no tiene permiso para registrar fechas de ejecución.'
                  : 'Guarda en PostgreSQL solo las filas modificadas con ambas fechas completas.'}
                className="flex flex-col items-center gap-0.5 rounded px-2 py-1 font-semibold text-[#0056b3] hover:bg-blue-50 disabled:opacity-40"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                <span className="text-[9px]">{saving ? 'Guardando' : 'Descargar'}</span>
              </button>
            </footer>
          </div>
        </section>
      </div>

      {showFilePicker && (
        <div className="fixed inset-0 z-[11000] flex items-center justify-center bg-black/40 p-4">
          <div className="flex max-h-[80vh] w-full max-w-xl flex-col rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h2 className="font-semibold text-slate-800">Seleccionar IFC procesado</h2>
              <button onClick={() => setShowFilePicker(false)} className="text-slate-400 hover:text-slate-700" aria-label="Cerrar">
                ×
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {loadingFiles ? (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
                  <Loader2 size={18} className="animate-spin" /> Cargando IFC...
                </div>
              ) : files.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">No hay IFC procesados y vigentes disponibles en este proyecto.</p>
              ) : (
                <div className="space-y-2">
                  {files.map((file) => (
                    <button
                      key={file.file_id}
                      onClick={() => void loadIfcFile(file)}
                      disabled={loadingModel}
                      className={`w-full rounded-lg border p-3 text-left transition-colors hover:border-blue-400 hover:bg-blue-50 disabled:opacity-50 ${
                        selectedFile?.file_id === file.file_id ? 'border-blue-500 bg-blue-50' : 'border-slate-200'
                      }`}
                    >
                      <span className="block truncate text-sm font-medium text-slate-800">{file.name}</span>
                      <span className="mt-1 block text-xs text-slate-500">
                        {file.specialty_name ?? 'IFC'}{file.version_number ? ` · versión ${file.version_number}` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {files.length > 0 && (
              <div className="border-t border-slate-200 px-5 py-3 text-right">
                <button
                  onClick={() => setShowFilePicker(false)}
                  className="rounded px-4 py-2 text-sm text-slate-600 hover:bg-slate-100"
                >
                  Cancelar
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default ProduccionTab;
