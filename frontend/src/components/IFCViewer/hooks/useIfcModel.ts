import { useRef, useCallback, useEffect } from 'react';
import * as THREE from 'three';
import type { ModelBounds } from '../types';
import { useModelLoader } from './useModelLoader';
import { useEntitySelection } from './useEntitySelection';
import { useEntityVisibility } from './useEntityVisibility';
import { useFragmentsEntityVisibility, resolveFragmentsLocalIds } from './useFragmentsEntityVisibility';
import { useWalkMode } from './useWalkMode';
import { useMeasureTool } from './useMeasureTool';
import { useCrossTool } from './useCrossTool';
import { useViewerBackground } from './useViewerBackground';
import { useCameraControls } from './useCameraControls';
import { useSectionPlane } from './useSectionPlane';
import { useElementCutTool } from './useElementCutTool';
import { usePaintTool } from './usePaintTool';
import { useFragmentsSelection } from './useFragmentsSelection';
import { useFragmentsMeasureTool } from './useFragmentsMeasureTool';
import { useFragmentsCrossTool } from './useFragmentsCrossTool';
import type { ParamIndexEntry } from './useModelLoader';
export type { ViewPreset } from '../types';

// Mantener estable el fallback evita que useModelLoader reinicie su efecto
// cuando el visor se renderiza sin archivos federados.
const EMPTY_FILE_BUFFERS: ArrayBuffer[] = [];
const EMPTY_SOURCE_FILE_IDS: string[] = [];

const HOST_ID_PROPERTY_NAMES = new Set([
  'hostid',
  'elementid',
  'idhost',
  'idanfitrion',
  'idrevit',
  'revitid',
  'tag',
]);

const normalizeHostIdField = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[\s_-]+/g, '');

function findIndexedElementByHostId(
  entries: ParamIndexEntry[],
  input: string,
) {
  return entries.find((entry) => {
    const propertyMatch = HOST_ID_PROPERTY_NAMES.has(normalizeHostIdField(entry.paramName))
      && entry.paramValue.trim() === input;
    const nameMatch = entry.elementName.match(/(?:^|:)\s*(\d+)\s*$/)?.[1] === input;
    return propertyMatch || nameMatch;
  });
}

export function useIfcModel(
  fileBuffer: ArrayBuffer | null,
  panelOffsetPx: number = 0,
  isActive: boolean = true,
  // Fase 1 real — ver el comentario largo en useModelLoader.ts.
  fragmentsBuffer: ArrayBuffer | null = null,
  selectionOptions?: {
    enableMultiSelection?: boolean;
    onSelectionChange?: (globalIds: string[]) => void;
    fileBuffers?: ArrayBuffer[];
    sourceFileIds?: string[];
    preserveIfcCoordinates?: boolean;
  },
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<any>(null);
  const storeRef = useRef<any>(null);
  const modelBoundsRef = useRef<ModelBounds | null>(null);

  const background = useViewerBackground(rendererRef);
  const walk = useWalkMode(rendererRef, canvasRef, storeRef);
  const measure = useMeasureTool(rendererRef, canvasRef);
  const cross = useCrossTool(rendererRef, canvasRef);
  const section = useSectionPlane(rendererRef);
  const elementCut = useElementCutTool(rendererRef, canvasRef, storeRef);

  const enableMultiSelection = selectionOptions?.enableMultiSelection ?? false;
  const onSelectionChange = selectionOptions?.onSelectionChange;
  const multiSelectedEntitiesRef = useRef<Map<number, string>>(new Map());
  const selection = useEntitySelection(rendererRef, storeRef);
  const paint = usePaintTool(rendererRef, canvasRef, storeRef);
  const fragmentsMeasure = useFragmentsMeasureTool(rendererRef, storeRef, canvasRef);
  const fragmentsCross = useFragmentsCrossTool(rendererRef, storeRef, canvasRef);
  // El click directo de Fragments entrega localIds; el índice de parámetros
  // se construye un poco más abajo, por eso se comparte mediante un ref.
  const fragmentsParamIndexRef = useRef<ParamIndexEntry[]>([]);
  const expandClickedFragmentsSelection = useCallback(async (localId: number, globalId: string) => {
    const model = storeRef.current?.fragmentsModel;
    const relatedLocalIds = await expandFragmentsLocalIdsByRelations(model, [localId]);
    if (relatedLocalIds.length > 1) return relatedLocalIds;

    const expanded = expandStairSelection([localId], [globalId], fragmentsParamIndexRef.current);
    const ids = await resolveFragmentsLocalIds(
      model,
      expanded.expressIds,
      expanded.globalIds,
    );
    return ids.length > 0 ? ids : [localId];
  }, [storeRef]);
  const fragmentsSelection = useFragmentsSelection(
    rendererRef, storeRef, canvasRef,
    // fragmentsMeasureBusyRef (no fragmentsMeasureModeRef): pedido
    // explícito del usuario — apenas se completa una medición (ya no
    // está armada) un click normal tiene que poder seleccionar, sin
    // salir del modo medición para eso.
    fragmentsMeasure.fragmentsMeasureBusyRef, fragmentsCross.fragmentsCrossModeRef,
    enableMultiSelection, onSelectionChange, expandClickedFragmentsSelection,
  );

  const onFrame = useCallback((dt: number) => {
    walk.updateWalkMovement(dt);
    measure.reprojectOnFrame();
    fragmentsMeasure.reprojectFragmentsMeasureOnFrame();
    cross.reprojectOnFrame();
    fragmentsCross.reprojectFragmentsCrossOnFrame();
    elementCut.reprojectOnFrame();
    selection.reprojectPopup();
    fragmentsSelection.reprojectFragmentsPopup();
  }, [walk, measure, fragmentsMeasure, cross, fragmentsCross, elementCut, selection, fragmentsSelection]);

  const getCombinedSectionPlane = useCallback(() => {
    return elementCut.getSectionPlane() ?? section.getSectionPlane();
  }, [elementCut, section]);

  const loader = useModelLoader(
    fileBuffer,
    { canvasRef, containerRef, rendererRef, storeRef, modelBoundsRef },
    {
      onFrame,
      getClearColor: background.getClearColor,
      getSectionPlane: getCombinedSectionPlane,
      isActive,
    },
    fragmentsBuffer,
    selectionOptions?.fileBuffers ?? EMPTY_FILE_BUFFERS,
    selectionOptions?.sourceFileIds ?? EMPTY_SOURCE_FILE_IDS,
    selectionOptions?.preserveIfcCoordinates ?? false,
  );
  fragmentsParamIndexRef.current = loader.paramIndex;

  const visibility = useEntityVisibility(rendererRef, loader.typeGroups, loader.levelGroups, panelOffsetPx);
  const fragmentsVisibility = useFragmentsEntityVisibility(storeRef, loader.ready);

  const selectFragmentsByIdOrGuidAndIsolate = useCallback(async (rawInput: string): Promise<boolean> => {
    const input = rawInput.trim();
    const hostElement = /^\d+$/.test(input)
      ? findIndexedElementByHostId(loader.paramIndex, input)
      : undefined;
    const lookupValue = hostElement ? String(hostElement.expressId) : input;
    const localId = await fragmentsSelection.selectFragmentsByIdOrGuid(lookupValue);
    if (localId !== null) fragmentsVisibility.isolateFragmentsElementById(localId);
    return localId !== null;
  }, [loader.paramIndex, fragmentsSelection, fragmentsVisibility]);

  const selectByIdOrGuidWithHostId = useCallback(async (rawInput: string): Promise<boolean> => {
    const input = rawInput.trim();
    const hostElement = /^\d+$/.test(input)
      ? findIndexedElementByHostId(loader.paramIndex, input)
      : undefined;
    if (hostElement) {
      await selection.selectEntityById(hostElement.expressId);
      return true;
    }
    return selection.selectByIdOrGuid(input);
  }, [loader.paramIndex, selection.selectEntityById, selection.selectByIdOrGuid]);


  const flyToFragmentsElements = useCallback(async (ids: number[], instant = true) => {
    const model = storeRef.current?.fragmentsModel;
    if (!model || ids.length === 0) return;
    try {
      const box = await model.getMergedBox(ids);
      if (!box || box.isEmpty()) return;
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const radius = instant
        ? Math.max(size.length() * 0.75, 1.5) * 1.2
        : Math.max(size.length() * 0.5, 0.8);
      rendererRef.current?.getCamera?.()?.flyToPoint?.(
        { x: center.x, y: center.y, z: center.z }, radius, instant
      );
    } catch (err) {
      console.warn('[useIfcModel] error al volar hacia los elementos de Fragments:', err);
    }
  }, [storeRef, rendererRef]);


  const isolateFragmentsElementsByIdsAndFly = useCallback(async (expressIds: number[], globalIds?: (string | null)[]) => {
    // Una escalera puede llegar como un IfcStair padre sin malla y uno o
    // varios hijos con la geometría real. El aislamiento debe usar la misma
    // expansión que el resaltado; de lo contrario oculta los hijos y el
    // visor queda vacío al hacer clic en la fila del metrado.
    const expanded = expandStairSelection(expressIds, globalIds, loader.paramIndex);
    const model = storeRef.current?.fragmentsModel;
    const resolvedIds = await resolveFragmentsLocalIds(model, expanded.expressIds, expanded.globalIds);
    const ids = await expandFragmentsLocalIdsByRelations(model, resolvedIds);
    // Ya son localIds de Fragments; se pasan sin GUID para evitar que la
    // segunda traducción vuelva a interpretar los IDs del IFC crudo.
    return fragmentsVisibility.isolateFragmentsElementsByIds(ids);
  }, [fragmentsVisibility, loader.paramIndex]);

  const isolateElementsByIdsWithStairChildren = useCallback(async (
    expressIds: number[],
    globalIds?: (string | null)[],
    sourceFileIds?: (string | null)[],
  ) => {
    const resolvedRenderIds = await loader.resolveRenderIds(expressIds, globalIds, sourceFileIds);
    // Una lista vacía significa "quitar aislamiento". No salir antes:
    // PartidasTree usa esta ruta al abrir otra partida para garantizar que
    // el modelo federado completo siga visible.
    if (resolvedRenderIds.length === 0) return visibility.isolateElementsByIds([]);
    const expanded = expandStairSelection(resolvedRenderIds, globalIds, loader.paramIndex);
    const renderableIds = expanded.expressIds.filter((id) =>
      rendererRef.current?.hasRenderableElements?.([id])
    );
    // No ocultar el modelo completo si el backend devolvió elementos sin
    // geometría o si un GUID no pertenece a los IFC cargados.
    if (renderableIds.length === 0) return visibility.isolateElementsByIds([]);
    return visibility.isolateElementsByIds(renderableIds);
  }, [loader.paramIndex, loader.resolveRenderIds, rendererRef, visibility.isolateElementsByIds]);


  // expressIds/globalIds: mismo criterio que isolateFragmentsElementsByIds
  // en useFragmentsEntityVisibility.ts — acá también hace falta traducir
  // a localId de Fragments antes de usar getMergedBox/
  // selectFragmentsGroupByLocalIds (ambas ya piden localId de por sí,
  // el nombre de la segunda lo deja explícito).
  const selectFragmentsGroupInViewer = useCallback(async (
    expressIds: number[],
    globalIds?: (string | null)[],
    options?: { focus?: boolean; showPopup?: boolean },
  ) => {
    if (expressIds.length === 0) return;
    if (fragmentsVisibility.fragmentsSelectedTypes.size > 0) fragmentsVisibility.clearFragmentsSelectedTypes();
    if (fragmentsVisibility.fragmentsSelectedLevels.size > 0) fragmentsVisibility.clearFragmentsSelectedLevels();
    const model = storeRef.current?.fragmentsModel;
    const expanded = expandStairSelection(expressIds, globalIds, loader.paramIndex);
    const resolvedIds = await resolveFragmentsLocalIds(model, expanded.expressIds, expanded.globalIds);
    const ids = await expandFragmentsLocalIdsByRelations(model, resolvedIds);
    if (ids.length === 0) return;
    let point = { x: 0, y: 0, z: 0 };
    try {
      const box = await model?.getMergedBox(ids);
      if (box && !box.isEmpty()) {
        const center = box.getCenter(new THREE.Vector3());
        point = { x: center.x, y: center.y, z: center.z };
      }
    } catch (err) {
      console.warn('[useIfcModel] error al calcular el punto del grupo de Fragments:', err);
    }
    // En un IFC individual, seleccionar la partida debe conservar la misma
    // lectura del modelo que el flujo federado: la partida queda resaltada y
    // todos los elementos ajenos se muestran como contexto translúcido. Sin
    // este aislamiento solo se aplicaba el highlight cyan y el modelo entero
    // quedaba opaco, ocultando visualmente parte del metrado seleccionado.
    await fragmentsVisibility.isolateFragmentsElementsByIds(ids);
    await fragmentsSelection.selectFragmentsGroupByLocalIds(ids, ids[0], point, options);
    if (options?.focus !== false) await flyToFragmentsElements(ids, false);
  }, [fragmentsSelection, storeRef, flyToFragmentsElements, fragmentsVisibility, loader.paramIndex]);

  const selectGroupInViewerWithStairChildren = useCallback(async (
    expressIds: number[],
    globalIds?: (string | null)[],
    options?: { focus?: boolean; showPopup?: boolean },
    sourceFileIds?: (string | null)[],
  ) => {
    const resolvedRenderIds = await loader.resolveRenderIds(expressIds, globalIds, sourceFileIds);
    if (resolvedRenderIds.length === 0) return;
    const expanded = expandStairSelection(resolvedRenderIds, globalIds, loader.paramIndex);
    // La selección de una fila en metrados debe conservar la UX del IFC
    // individual: resaltar el grupo, atenuar el resto y habilitar los dos
    // controles de ojo del visor. La selección visual por sí sola no expone
    // ese estado al toolbar, por eso se registra también como aislamiento.
    visibility.isolateElementsByIds(expanded.expressIds);
    await selection.selectGroupInViewer(expanded.expressIds, options);
    // La vista de metrados puede montar/reaplicar el aislamiento mientras el
    // visor termina de actualizar sus atributos de visibilidad. Reaplicar la
    // selección al final de la misma operación evita que la partida quede
    // correctamente filtrada pero gris, en vez de mostrar el cian de una
    // selección directa desde la tabla.
    rendererRef.current?.setSelection?.(expanded.expressIds);
    rendererRef.current?.requestRender?.();
    // Igual que el flujo de un IFC cargado por Fragments: una fila del
    // metrado no solo resalta el elemento, también encuadra la cámara en
    // ese elemento para que el usuario pueda ubicarlo inmediatamente.
    if (options?.focus !== false) {
      rendererRef.current?.flyToElements?.(expanded.expressIds, panelOffsetPx);
    }
  }, [loader.paramIndex, loader.resolveRenderIds, panelOffsetPx, rendererRef, selection.selectGroupInViewer, visibility.isolateElementsByIds]);

  useEffect(() => {
    if (!rendererRef.current) return;
    const ids = new Set<number>();
    for (const g of loader.typeGroups) {
      const t = g.type.toUpperCase();
      if (
        t.includes('DOOR') || t.includes('WINDOW') ||
        t.includes('PUERTA') || t.includes('VENTANA')
      ) {
        g.ids.forEach((id) => ids.add(id));
      }
    }
    rendererRef.current.setWalkThroughEntities?.(ids);
  }, [loader.typeGroups]);

  const toggleWalkPause = useCallback(() => {
    const wasPaused = walk.isWalkPaused;
    walk.toggleWalkPause();
    if (wasPaused) {
      measure.clearMeasurement();
      fragmentsMeasure.clearFragmentsMeasurement();
      cross.clearCross();
      fragmentsCross.clearFragmentsCross();
      paint.clearStrokes();
      selection.clearSelection();
    }
  }, [walk, measure, fragmentsMeasure, cross, fragmentsCross, paint, selection]);

  const onPick = useCallback((
    expressId: number | null,
    point?: { x: number; y: number; z: number },
    event?: MouseEvent,
  ) => {
    if (!enableMultiSelection) {
      if (expressId !== null) selection.selectEntityById(expressId, point);
      else selection.clearSelection();
      return;
    }

    if (expressId === null) {
      multiSelectedEntitiesRef.current.clear();
      selection.clearSelection();
      onSelectionChange?.([]);
      return;
    }

    void (async () => {
      const nextSelection = event?.ctrlKey
        ? new Map(multiSelectedEntitiesRef.current)
        : new Map<number, string>();
      if (event?.ctrlKey && nextSelection.has(expressId)) {
        nextSelection.delete(expressId);
      } else {
        const store = storeRef.current as { client?: { getEntityDetails: (id: number) => Promise<{ globalId: string }> } } | null;
        const details = await store?.client?.getEntityDetails(expressId);
        if (!details?.globalId) return;
        nextSelection.set(expressId, details.globalId);
      }

      multiSelectedEntitiesRef.current = nextSelection;
      if (nextSelection.size === 0) {
        selection.clearSelection();
      } else {
        const selectedIds = [...nextSelection.keys()];
        const focusId = nextSelection.has(expressId)
          ? expressId
          : selectedIds[selectedIds.length - 1]!;
        await selection.selectEntityById(focusId, point);
        rendererRef.current?.setSelection?.(selectedIds);
      }
      onSelectionChange?.([...nextSelection.values()]);
    })().catch((error: unknown) => {
      console.error("[useIfcModel] no se pudo actualizar la selección múltiple:", error);
    });
  }, [
    enableMultiSelection,
    onSelectionChange,
    selection.selectEntityById,
    selection.clearSelection,
    rendererRef,
    storeRef,
  ]);

  const clearViewerSelection = useCallback(() => {
    multiSelectedEntitiesRef.current.clear();
    if (loader.typeGroups.length === 0 && fragmentsVisibility.fragmentsTypeGroups.length > 0) {
      void fragmentsSelection.clearFragmentsSelection();
    } else {
      selection.clearSelection();
    }
    if (enableMultiSelection) onSelectionChange?.([]);
  }, [
    enableMultiSelection,
    onSelectionChange,
    loader.typeGroups,
    fragmentsVisibility.fragmentsTypeGroups,
    fragmentsSelection.clearFragmentsSelection,
    selection.clearSelection,
  ]);


  const onZoom = useCallback(() => {
    if (elementCut.cutArmed) return;
    selection.dismissPopup();
    fragmentsSelection.dismissFragmentsPopup();
  }, [elementCut.cutArmed, selection.dismissPopup, fragmentsSelection.dismissFragmentsPopup]);

  const onZoomEnd = useCallback(() => {
    if (elementCut.cutArmed) return;
    selection.restorePopup();
    fragmentsSelection.restoreFragmentsPopup();
  }, [elementCut.cutArmed, selection.restorePopup, fragmentsSelection.restoreFragmentsPopup]);

  // El ViewCube también funciona como control de órbita. Se mantiene en el
  // mismo controlador de cámara que el canvas para conservar el foco, zoom y
  // límites polares del visor, en vez de crear una segunda cámara paralela.
  const orbitFromViewCube = useCallback((deltaX: number, deltaY: number) => {
    rendererRef.current?.getCamera?.()?.orbit(deltaX, deltaY);
  }, [rendererRef]);

  const getViewCubeRotation = useCallback(() => {
    return rendererRef.current?.getCamera?.()?.getViewCubeRotation?.() ?? null;
  }, [rendererRef]);

  useCameraControls({
    ready: loader.ready,
    canvasRef,
    rendererRef,
    storeRef,
    isWalkModeRef: walk.isWalkModeRef,
    walkStateRef: walk.walkStateRef,
    measureModeRef: measure.measureModeRef,
    onPaintMouseDown: paint.handlePaintMouseDown,
    onPaintMouseMove: paint.handlePaintMouseMove,
    onPaintMouseUp: paint.handlePaintMouseUp,
    laserModeRef: cross.crossModeRef,
    onPick,
    onZoom,
    onZoomEnd,
    onMeasureMouseDown: measure.handleMeasureMouseDown,
    onMeasureMouseMove: measure.handleMeasureMouseMove,
    onMeasureMouseUp: measure.handleMeasureMouseUp,
    onMeasureHover: measure.updateHoverPreview,
    onLaserMouseDown: cross.handleCrossMouseDown,
    onLaserMouseMove: cross.handleCrossMouseMove,
    onLaserMouseUp: cross.handleCrossMouseUp,
    onLaserHover: cross.updateCrossHover,
    onCutMouseDown: elementCut.handleCutMouseDown,
    onCutMouseMove: elementCut.handleCutMouseMove,
    onCutMouseUp: elementCut.handleCutMouseUp,
  });

  return {
    canvasRef,
    containerRef,
    orbitFromViewCube,
    getViewCubeRotation,
    ...loader,
    ...selection,
    ...fragmentsSelection,
    ...visibility,
    ...fragmentsVisibility,
    isolateElementsByIds: isolateElementsByIdsWithStairChildren,
    selectGroupInViewer: selectGroupInViewerWithStairChildren,
    selectByIdOrGuid: selectByIdOrGuidWithHostId,
    clearViewerSelection,
    // Pisa el selectFragmentsByIdOrGuid crudo de fragmentsSelection: hacia
    // afuera de este hook solo se expone la versión que también aísla.
    selectFragmentsByIdOrGuid: selectFragmentsByIdOrGuidAndIsolate,
    // Ídem: pisa el isolateFragmentsElementsByIds crudo de
    // fragmentsVisibility con la versión que también vuela la cámara.
    isolateFragmentsElementsByIds: isolateFragmentsElementsByIdsAndFly,
    selectFragmentsGroupInViewer,
    isWalkMode: walk.isWalkMode,
    toggleWalkMode: walk.toggleWalkMode,
    isWalkPaused: walk.isWalkPaused,
    toggleWalkPause,
    ...background,
    ...measure,
    ...fragmentsMeasure,
    ...cross,
    ...fragmentsCross,
    ...section,
    ...elementCut,
    ...paint,
  };
}

// Una escalera exportada por Revit puede tener un IfcStair padre sin malla y
// otro IfcStair hijo con la malla real. El metrado conserva el padre para no
// duplicar filas, pero al seleccionar hay que incluir todos los elementos
// hermanos con el mismo Tag de escalera.
function expandStairSelection(
  expressIds: number[],
  globalIds: (string | null)[] | undefined,
  entries: ParamIndexEntry[],
) {
  const sourceIds = new Set(expressIds);
  const sourceGlobalIds = new Set((globalIds ?? []).filter((id): id is string => !!id));
  const stairEntries = entries.filter((entry) =>
    (sourceIds.has(entry.expressId) || (!!entry.globalId && sourceGlobalIds.has(entry.globalId)))
    && entry.paramName.toLowerCase() === 'tag'
    // Algunos .frag no conservan _category/Name como texto en el índice;
    // una relación IsDecomposedBy identifica igualmente al padre compuesto.
    && (
      /stair|escalera/i.test(`${entry.typeName} ${entry.elementName}`)
      || (entry.decomposedExpressIds?.length ?? 0) > 0
    )
  );
  if (stairEntries.length === 0) return { expressIds, globalIds };

  const tags = new Set(stairEntries.map((entry) => entry.paramValue.trim()).filter(Boolean));
  const expandedIds = new Set(expressIds);
  const entryByExpressId = new Map<number, ParamIndexEntry[]>();
  for (const entry of entries) {
    const list = entryByExpressId.get(entry.expressId) ?? [];
    list.push(entry);
    entryByExpressId.set(entry.expressId, list);
  }

  // Revit no siempre conserva el mismo Tag en los componentes. Por ejemplo,
  // la escalera 606201 tiene hijos con Tag 607570/609805. La relación IFC
  // IsDecomposedBy es la fuente correcta para incluirlos.
  const queue = stairEntries.map((entry) => entry.expressId);
  const visited = new Set<number>();
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    visited.add(currentId);
    for (const entry of entryByExpressId.get(currentId) ?? []) {
      for (const childId of entry.decomposedExpressIds ?? []) {
        expandedIds.add(childId);
        if (!visited.has(childId)) queue.push(childId);
      }
    }
  }

  for (const entry of entries) {
    if (
      entry.paramName.toLowerCase() === 'tag'
      && tags.has(entry.paramValue.trim())
      && (
        /stair|escalera/i.test(`${entry.typeName} ${entry.elementName}`)
        || (entry.decomposedExpressIds?.length ?? 0) > 0
      )
    ) expandedIds.add(entry.expressId);
  }
  const expandedIdList = [...expandedIds];

  if (!globalIds) return { expressIds: expandedIdList, globalIds };
  const globalByExpress = new Map<number, string | null>();
  expressIds.forEach((id, index) => globalByExpress.set(id, globalIds[index] ?? null));
  for (const entry of entries) {
    if (!globalByExpress.has(entry.expressId)) globalByExpress.set(entry.expressId, entry.globalId || null);
  }
  return {
    expressIds: expandedIdList,
    globalIds: expandedIdList.map((id) => globalByExpress.get(id) ?? null),
  };
}

// La selección desde metrados puede apuntar a un IfcStair padre sin malla.
// Fragments conserva la relación en localIds, que es la fuente más confiable
// para llegar a IfcStairFlight/IfcSlab/IfcRailing con geometría.
async function expandFragmentsLocalIdsByRelations(model: any, sourceIds: number[]) {
  if (!model || sourceIds.length === 0) return [...new Set(sourceIds)];

  const expanded = new Set(sourceIds);
  const queue = [...sourceIds];
  const visited = new Set<number>();
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    visited.add(currentId);
    try {
      // Fragments expone la descomposición ya convertida a localIds mediante
      // getItemsChildren(). Esto es importante para IfcStair/IfcAssembly:
      // getItemRelations() puede estar vacío en modelos .frag generados por
      // versiones anteriores, aunque la estructura espacial sí conserve los
      // hijos que tienen la geometría.
      let childIds = model.getItemsChildren
        ? extractRelatedLocalIds(await Promise.resolve(model.getItemsChildren([currentId])))
        : [];

      const directRelations = model.getItemRelations?.(currentId) ?? {};
      childIds = [
        ...childIds,
        ...extractRelatedLocalIds(directRelations.IsDecomposedBy),
      ];

      // En algunos .frag getItemRelations no devuelve la relación, pero
      // getItemsData sí la entrega cuando se solicita explícitamente.
      if (childIds.length === 0 && model.getItemsData) {
        const [data] = await model.getItemsData([currentId], {
          attributesDefault: true,
          relations: {
            IsDecomposedBy: { attributes: true, relations: true },
            Decomposes: { attributes: true, relations: true },
          },
        });
        childIds = [
          ...extractRelatedLocalIds(data?.IsDecomposedBy),
          ...extractRelatedLocalIds(data?.Decomposes),
        ];
      }
      for (const childId of childIds) {
        if (!Number.isFinite(childId)) continue;
        expanded.add(childId);
        if (!visited.has(childId)) queue.push(childId);
      }
    } catch {
      // Algunos fragmentos no exponen relaciones para ciertos localIds;
      // conservar la selección original es el comportamiento seguro.
    }
  }
  return [...expanded];
}

function extractRelatedLocalIds(value: any): number[] {
  if (Array.isArray(value)) return [...new Set(value.flatMap(extractRelatedLocalIds))];
  if (typeof value === 'number' && Number.isFinite(value)) return [value];
  if (!value || typeof value !== 'object') return [];
  if (value.value !== undefined) return extractRelatedLocalIds(value.value);
  if (value.localId !== undefined) return extractRelatedLocalIds(value.localId);
  if (value.localID !== undefined) return extractRelatedLocalIds(value.localID);
  if (value.expressId !== undefined) return extractRelatedLocalIds(value.expressId);
  if (value.expressID !== undefined) return extractRelatedLocalIds(value.expressID);
  return [
    ...extractRelatedLocalIds(value.RelatedObjects),
    ...extractRelatedLocalIds(value.relatedObjects),
  ];
}
