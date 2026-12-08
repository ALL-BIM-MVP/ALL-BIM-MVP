
import { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import type { SelectedEntity } from '../types';

interface ScreenPos { x: number; y: number; }

interface GroupSelectionOptions {
  showPopup?: boolean;
}

const HIGHLIGHT_MATERIAL = {
  color: new THREE.Color(0x00e5ff),
  renderedFaces: 1, // RenderedFaces.TWO — ambas caras, para que no "desaparezca" en superficies finas
  opacity: 1,
  transparent: false,
} as const;

const unwrapIfcValue = (value: any): any => value && typeof value === 'object' && 'value' in value ? value.value : value;

const asArray = (value: any): any[] => Array.isArray(value) ? value : value ? [value] : [];

const quantityValue = (quantity: any): any => {
  for (const field of ['LengthValue', 'AreaValue', 'VolumeValue', 'CountValue', 'WeightValue', 'TimeValue', 'NumberValue']) {
    if (quantity?.[field] !== undefined && quantity?.[field] !== null) {
      return unwrapIfcValue(quantity[field]);
    }
  }
  return unwrapIfcValue(quantity?.Value ?? '');
};

const propertyRows = (pset: any): { name: string; value: any }[] => [
  ...asArray(pset?.HasProperties).map((prop) => ({
    name: unwrapIfcValue(prop?.Name) ?? '',
    value: unwrapIfcValue(prop?.NominalValue ?? ''),
  })),
  ...asArray(pset?.Quantities).map((quantity) => ({
    name: unwrapIfcValue(quantity?.Name) ?? '',
    value: quantityValue(quantity),
  })),
].filter((property) => property.name !== '');

const propertySetViews = (propertySets: any[], scope: 'instance' | 'type') =>
  propertySets
    .filter((pset: any) => asArray(pset?.HasProperties).length > 0 || asArray(pset?.Quantities).length > 0)
    .map((pset: any) => ({
      name: unwrapIfcValue(pset?.Name) ?? 'Sin nombre',
      scope,
      properties: propertyRows(pset),
    }));

const isStructuralRebar = (data: Record<string, any>): boolean => {
  const category = String(unwrapIfcValue(data?._category) ?? '').toUpperCase();
  return category.includes('REINFORCINGBAR') || category.includes('STRUCTURALREBAR');
};

const typeObjectsFromData = (data: Record<string, any>): any[] => {
  const result: any[] = [];
  const seen = new Set<any>();
  const addTypeObject = (candidate: any) => {
    if (!candidate || typeof candidate !== 'object' || seen.has(candidate)) return;
    const category = String(unwrapIfcValue(candidate?._category) ?? '').toUpperCase();
    const looksLikeType = Boolean(
      category.endsWith('TYPE') ||
      category.includes('TYPEOBJECT') ||
      category.includes('TYPEPRODUCT') ||
      (candidate?.HasPropertySets && (candidate?.ApplicableOccurrence || candidate?.PredefinedType)),
    );
    if (looksLikeType) {
      seen.add(candidate);
      result.push(candidate);
    }
  };
  // Fragments normaliza IFCRELDEFINESBYTYPE con la relación inversa
  // `IsDefinedBy` del elemento. En la lectura directa con web-ifc la
  // misma relación aparece como `IsTypedBy`, por eso no debemos depender
  // únicamente de este último nombre.
  for (const relatedObject of asArray(data?.IsDefinedBy)) {
    addTypeObject(relatedObject);
    for (const typeObject of asArray(relatedObject?.RelatingType)) addTypeObject(typeObject);
  }
  for (const relatedObject of asArray(data?.ObjectTypeOf)) {
    addTypeObject(relatedObject);
    for (const typeObject of asArray(relatedObject?.RelatingType)) addTypeObject(typeObject);
  }
  // Compatibilidad con versiones/lecturas que sí entregan IsTypedBy.
  for (const relation of asArray(data?.IsTypedBy)) {
    addTypeObject(relation);
    for (const typeObject of asArray(relation?.RelatingType ?? relation)) addTypeObject(typeObject);
  }

  // No recorrer el grafo completo: las relaciones inversas pueden saltar a
  // tipos de otros elementos del modelo. Para el caso IFC2X3 de armaduras,
  // la asociación adicional se resuelve por ID de tipo/Tag más abajo.
  return result;
};

const typePropertySets = (data: Record<string, any>): any[] =>
  typeObjectsFromData(data).flatMap((typeObject) => asArray(typeObject?.HasPropertySets));

const typeAttributeViews = (data: Record<string, any>) => {
  const ignored = new Set([
    '_category', '_localId', '_guid', 'OwnerHistory', 'HasPropertySets',
    'ObjectTypeOf', 'IsDefinedBy', 'IsTypedBy', 'RepresentationMaps',
  ]);
  const properties: { name: string; value: any }[] = [];
  const seen = new Set<string>();

  for (const typeObject of typeObjectsFromData(data)) {
    const typeGuid = unwrapIfcValue(typeObject?._guid);
    if (typeGuid && !seen.has('Tipo IfcGUID')) {
      properties.push({ name: 'Tipo IfcGUID', value: typeGuid });
      seen.add('Tipo IfcGUID');
    }
    for (const [name, rawValue] of Object.entries(typeObject ?? {})) {
      if (ignored.has(name) || seen.has(name)) continue;
      const value = unwrapIfcValue(rawValue);
      if (value === null || value === undefined || typeof value === 'object') continue;
      properties.push({ name, value });
      seen.add(name);
    }
  }

  return properties.length > 0
    ? [{ name: 'Datos de Tipo', scope: 'type' as const, properties }]
    : [];
};

const reinforcingBarTypeViews = (data: Record<string, any>) => {
  if (!isStructuralRebar(data) || typeObjectsFromData(data).length > 0) return [];

  const properties: { name: string; value: any }[] = [];
  const seen = new Set<string>();
  const add = (name: any, value: any) => {
    const normalizedName = String(unwrapIfcValue(name) ?? '').trim();
    const normalizedValue = unwrapIfcValue(value);
    if (!normalizedName || normalizedValue === null || normalizedValue === undefined || normalizedValue === '' || seen.has(normalizedName)) return;
    properties.push({ name: normalizedName, value: normalizedValue });
    seen.add(normalizedName);
  };

  // En muchos IFC de Revit no se exporta IfcReinforcingBarType. En ese caso
  // ObjectType y Familia/Familia y tipo son la información de tipo disponible
  // en la propia ocurrencia de la barra.
  add('Tipo de objeto', data?.ObjectType);
  add('Nombre', data?.Name);
  add('Descripción', data?.Description);

  const sourceProperties = propertySetViews(asArray(data?.IsDefinedBy), 'instance')
    .flatMap((pset) => pset.properties);
  const family = sourceProperties.find((property) => /^(familia|family)$/i.test(property.name.trim()));
  const familyAndType = sourceProperties.find((property) => /^(familia y tipo|family and type)$/i.test(property.name.trim()));
  add('Nombre de familia', family?.value);
  add('Nombre de tipo', familyAndType?.value ?? data?.ObjectType);

  for (const property of sourceProperties) {
    const normalizedName = property.name.trim();
    if (/^(familia|family|familia y tipo|family and type|tipo|type|nombre de tipo|type name)$/i.test(normalizedName)
      || /^(cobie\.type|exportar tipo a ifc|tipo ifcguid|subproyecto|nombre de familia|family name)/i.test(normalizedName)) {
      add(normalizedName, property.value);
    }
  }

  return properties.length > 0
    ? [{ name: 'Datos de Tipo', scope: 'type' as const, properties }]
    : [];
};

// La relación de una ocurrencia con su tipo puede venir como una cadena de
// relaciones (elemento -> IfcRelDefinesByType -> IfcReinforcingBarType ->
// HasPropertySets). Pedir solo algunas relaciones deja el tipo como una
// referencia incompleta en ciertos IFC, especialmente en armaduras.
const selectionItemDataConfig = {
  attributesDefault: true,
  relations: {
    IsDefinedBy: { attributes: true, relations: true },
    IsTypedBy: { attributes: true, relations: true },
    RelatingType: { attributes: true, relations: true },
    HasPropertySets: { attributes: true, relations: true },
    HasProperties: { attributes: true, relations: true },
    ObjectTypeOf: { attributes: false, relations: false },
    DefinesOccurrence: { attributes: false, relations: false },
    OwnerHistory: { attributes: true, relations: false },
  },
} as const;

const typeProductCatalogCache = new WeakMap<object, Promise<any[]>>();

const findTypeProductByTag = (
  value: any,
  targetTag: string,
  visited = new Set<object>(),
): any | null => {
  if (!value || typeof value !== 'object') return null;
  if (visited.has(value)) return null;
  visited.add(value);

  if (!Array.isArray(value)) {
    const category = String(unwrapIfcValue(value?._category) ?? '').toUpperCase();
    const tag = String(unwrapIfcValue(value?.Tag) ?? '').trim();
    if (tag === targetTag && /TYPEPRODUCT|TYPEOBJECT|TYPE$/i.test(category)) return value;
  }

  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    const match = findTypeProductByTag(child, targetTag, visited);
    if (match) return match;
  }
  return null;
};

const getTypeProductCatalog = async (model: any): Promise<any[]> => {
  const modelKey = model as object;
  const cached = typeProductCatalogCache.get(modelKey);
  if (cached) return cached;

  const pending = (async () => {
    // Algunos .frag exponen IfcTypeProduct con una clave de categoría que no
    // coincide literalmente con /TYPEPRODUCT$/. Consultamos el índice de
    // categorías y filtramos sus nombres, sin traer datos de ocurrencias.
    const byCategory = await model.getItemsOfCategories([/.*/]);
    const typeIds = Object.entries(byCategory ?? {})
      .filter(([category]) => /TYPEPRODUCT|TYPEOBJECT|TYPE$/i.test(category))
      .flatMap(([, ids]) => asArray(ids));
    return typeIds.length > 0
      ? model.getItemsData(typeIds, selectionItemDataConfig)
      : [];
  })();
  typeProductCatalogCache.set(modelKey, pending);
  return pending;
};

const getSelectionItemData = async (model: any, localId: number): Promise<Record<string, any>> => {
  const [data] = await model.getItemsData([localId], selectionItemDataConfig);
  const itemData = data ?? {};
  const category = String(unwrapIfcValue(itemData?._category) ?? '').toUpperCase();
  if (!isStructuralRebar(itemData)) return itemData;

  const typeId = propertySetViews(asArray(itemData?.IsDefinedBy), 'instance')
    .flatMap((pset) => pset.properties)
    .find((property) => /^ID DE TIPO$/i.test(property.name.trim()))?.value;
  if (typeId === undefined || typeId === null || typeId === '') return itemData;

  try {
    const normalizedTypeId = String(unwrapIfcValue(typeId)).trim();
    // La relación fiable en este IFC es ID de tipo (ocurrencia) = Tag
    // (IfcTypeProduct). Nunca asociar por nombre: puede devolver el tipo de
    // otro elemento, como una columna.
    const typeData = findTypeProductByTag(itemData, normalizedTypeId)
      ?? (await getTypeProductCatalog(model)).find((candidate) =>
        String(unwrapIfcValue(candidate?.Tag) ?? '').trim() === normalizedTypeId,
      );
    if (typeData) {
      return {
        ...itemData,
        IsTypedBy: [...asArray(itemData.IsTypedBy), { RelatingType: [typeData] }],
      };
    }
  } catch {
    // El catálogo de tipos es un respaldo para IFC2X3; la instancia sigue
    // mostrándose aunque el tipo no esté indexado en el fragmento.
  }
  return itemData;
};

const formatIfcHistoryDate = (value: any): string => {
  const timestamp = Number(unwrapIfcValue(value));
  return Number.isFinite(timestamp) && timestamp > 0 ? new Date(timestamp * 1000).toLocaleDateString() : String(unwrapIfcValue(value) ?? '');
};

const readIfcPerson = (value: any): string => {
  const person = unwrapIfcValue(value);
  if (!person || typeof person !== 'object') return String(person ?? '');
  return [person.GivenName, person.FamilyName, person.Name]
    .map(unwrapIfcValue)
    .filter(Boolean)
    .join(' ');
};

const readIfcApplication = (value: any): string => {
  const application = unwrapIfcValue(value);
  if (!application || typeof application !== 'object') return String(application ?? '');
  return String(unwrapIfcValue(application.ApplicationFullName ?? application.ApplicationIdentifier ?? application.Name) ?? '');
};

function itemDataOwnerHistory(data: Record<string, any>): SelectedEntity['ownerHistory'] {
  const history = unwrapIfcValue(data?.OwnerHistory);
  if (!history || typeof history !== 'object') return null;
  return {
    creationDate: formatIfcHistoryDate(history.CreationDate),
    owningUser: readIfcPerson(history.OwningUser),
    owningApplication: readIfcApplication(history.OwningApplication),
    changeAction: String(unwrapIfcValue(history.ChangeAction) ?? ''),
    lastModifiedDate: formatIfcHistoryDate(history.LastModifiedDate),
    lastModifyingUser: readIfcPerson(history.LastModifyingUser),
    lastModifyingApplication: readIfcApplication(history.LastModifyingApplication),
    state: String(unwrapIfcValue(history.State) ?? ''),
  };
}

function itemDataToSelectedEntity(localId: number, data: Record<string, any>): SelectedEntity {
  const isDefinedBy = asArray(data?.IsDefinedBy);
  const propertySets = [
    ...propertySetViews(isDefinedBy, 'instance'),
    ...typeAttributeViews(data),
    ...reinforcingBarTypeViews(data),
    ...propertySetViews(typePropertySets(data), 'type'),
  ];

  return {
    expressId: localId, // reutiliza el campo para que PropertiesPanel muestre el #id sin cambios
    name: data?.Name?.value ?? `#${localId}`,
    globalId: data?._guid?.value ?? '',
    description: data?.Description?.value ?? '',
    type: data?._category?.value ?? '',
    propertySets,
    discipline: 'General',
    volume: null,
    area: null,
    objectType: data?.ObjectType?.value ?? '',
    tag: data?.Tag?.value ?? '',
    ownerHistory: itemDataOwnerHistory(data),
    materials: [],
    loadingDetails: false,
  };
}

export function useFragmentsSelection(
  rendererRef: React.RefObject<any>,
  storeRef: React.RefObject<any>,
  canvasRef: React.RefObject<HTMLCanvasElement | null>,

  suppressedRef?: React.RefObject<boolean>,
  suppressedRef2?: React.RefObject<boolean>,
  enableMultiSelection = false,
  onSelectionChange?: (globalIds: string[]) => void,
  expandSelection?: (localId: number, globalId: string) => Promise<number[]>,
) {

  const selectedLocalIdsRef = useRef<number[]>([]);
  const globalIdByLocalIdRef = useRef<Map<number, string>>(new Map());
  const [selectedEntity, setSelectedEntity] = useState<SelectedEntity | null>(null);

  const [popupVisible, setPopupVisible] = useState(false);
  const [popupScreenPos, setPopupScreenPos] = useState<ScreenPos | null>(null);
  const selectedPointRef = useRef<{ x: number; y: number; z: number } | null>(null);
  const popupVisibleRef = useRef(false);
  useEffect(() => { popupVisibleRef.current = popupVisible; }, [popupVisible]);

  const busyRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let downX = 0, downY = 0;
    const onMouseDown = (e: MouseEvent) => { downX = e.clientX; downY = e.clientY; };

    const onClick = async (e: MouseEvent) => {
      if (suppressedRef?.current || suppressedRef2?.current) return; // otra herramienta (medición, cruz) está usando este click
      const model = storeRef.current?.fragmentsModel;
      const camera = rendererRef.current?.getCamera?.()?.camera;
      if (!model || !camera) return; // no hay modelo de Fragments cargado, no hace nada
      if (Math.hypot(e.clientX - downX, e.clientY - downY) >= 4) return; // arrastre de cámara, no click
      if (busyRef.current) return; // ya hay una selección resolviéndose, este click se ignora


      const mouse = new THREE.Vector2(e.clientX, e.clientY);

      busyRef.current = true;
      try {
        const result = await model.raycast({ camera, mouse, dom: canvas });

        let clickedEntity: SelectedEntity | null = null;
        let clickedIds = result ? [result.localId] : [];
        if (result) {
          const clickedData = await getSelectionItemData(model, result.localId);
          clickedEntity = itemDataToSelectedEntity(result.localId, clickedData);
          if (expandSelection) {
            clickedIds = await expandSelection(result.localId, clickedEntity.globalId);
          }
        }

        // Centra la órbita en el elemento completo, no en el centro general
        // del modelo. El vuelo conserva la orientación actual y solo cambia
        // el objetivo y la distancia para que el elemento quede enfocado.
        if (result) {
          try {
            const box = await model.getMergedBox(clickedIds);
            if (box && !box.isEmpty()) {
              const center = box.getCenter(new THREE.Vector3());
              // Reubica únicamente el objetivo de órbita y conserva la
              // distancia actual de la cámara: seleccionar no hace zoom.
              rendererRef.current?.getCamera?.()?.setOrbitTargetSmooth?.(
                center.x, center.y, center.z
              );
            }
          } catch (error) {
            console.warn('[useFragmentsSelection] no se pudo centrar la órbita:', error);
          }
        }

        if (!enableMultiSelection) {
          if (selectedLocalIdsRef.current.length > 0) {
            await model.resetHighlight(selectedLocalIdsRef.current);
          }

          if (result) {
            await model.highlight(clickedIds, HIGHLIGHT_MATERIAL);
            selectedLocalIdsRef.current = clickedIds;

            setSelectedEntity(clickedEntity);
            selectedPointRef.current = { x: result.point.x, y: result.point.y, z: result.point.z };
            setPopupVisible(true);
          } else {
            selectedLocalIdsRef.current = [];
            setSelectedEntity(null);
            selectedPointRef.current = null;
            setPopupVisible(false);
            setPopupScreenPos(null);
          }
        } else if (!result) {
          if (selectedLocalIdsRef.current.length > 0) {
            await model.resetHighlight(selectedLocalIdsRef.current);
          }
          selectedLocalIdsRef.current = [];
          globalIdByLocalIdRef.current.clear();
          setSelectedEntity(null);
          selectedPointRef.current = null;
          setPopupVisible(false);
          setPopupScreenPos(null);
          onSelectionChange?.([]);
        } else {
          const selected = e.ctrlKey
            ? new Set(selectedLocalIdsRef.current)
            : new Set<number>();
          const allClickedSelected = clickedIds.every((id) => selected.has(id));
          if (e.ctrlKey && allClickedSelected) {
            clickedIds.forEach((id) => {
              selected.delete(id);
              globalIdByLocalIdRef.current.delete(id);
            });
          } else {
            clickedIds.forEach((id) => selected.add(id));
            if (clickedEntity) globalIdByLocalIdRef.current.set(result.localId, clickedEntity.globalId);
          }

          if (selectedLocalIdsRef.current.length > 0) {
            await model.resetHighlight(selectedLocalIdsRef.current);
          }
          selectedLocalIdsRef.current = [...selected];
          if (selectedLocalIdsRef.current.length > 0) {
            await model.highlight(selectedLocalIdsRef.current, HIGHLIGHT_MATERIAL);
            const focusedId = selected.has(result.localId)
              ? result.localId
              : selectedLocalIdsRef.current[selectedLocalIdsRef.current.length - 1]!;
            if (focusedId !== result.localId) {
              const focusedData = await getSelectionItemData(model, focusedId);
              setSelectedEntity(itemDataToSelectedEntity(focusedId, focusedData));
            } else {
              setSelectedEntity(clickedEntity);
            }
            selectedPointRef.current = { x: result.point.x, y: result.point.y, z: result.point.z };
            setPopupVisible(true);
          } else {
            setSelectedEntity(null);
            selectedPointRef.current = null;
            setPopupVisible(false);
            setPopupScreenPos(null);
          }
          onSelectionChange?.(
            selectedLocalIdsRef.current
              .map((localId) => globalIdByLocalIdRef.current.get(localId) ?? "")
              .filter(Boolean),
          );
        }
        await storeRef.current?.fragments?.update(true);
      } catch (err) {
        console.warn('[useFragmentsSelection] error al seleccionar:', err);
      } finally {
        busyRef.current = false;
      }
    };

    canvas.addEventListener('mousedown', onMouseDown);
    canvas.addEventListener('click', onClick);
    return () => {
      canvas.removeEventListener('mousedown', onMouseDown);
      canvas.removeEventListener('click', onClick);
    };
  }, [rendererRef, storeRef, canvasRef, suppressedRef, suppressedRef2, enableMultiSelection, onSelectionChange, expandSelection]);

  // Resalta un GRUPO de ids a la vez (todos con el mismo
  // HIGHLIGHT_MATERIAL) y muestra en el popup las propiedades de
  // `primaryId` (uno de ellos, normalmente el primero). Hace falta esto
  // en vez de resaltar solo uno cuando el "elemento" clickeado en
  // realidad representa VARIOS elementos reales de IFC agrupados (ej.
  // una partida de acero: una fila de la tabla agrupa muchas barras de
  // refuerzo individuales) — resaltar solo la primera dejaba "el resto
  // adentro" sin marcar, pareciendo una selección incompleta.
  //
  // Para el botón "cerrar"/"deseleccionar" del PropertiesPanel — mismo
  // criterio que clearSelection() de useEntitySelection.ts, pero contra
  // el modelo de Fragments.
  const selectFragmentsGroupByLocalIds = useCallback(async (
    ids: number[],
    primaryId: number,
    worldPoint: { x: number; y: number; z: number },
    options?: GroupSelectionOptions,
  ) => {
    const model = storeRef.current?.fragmentsModel;
    if (!model || ids.length === 0) return;

    if (selectedLocalIdsRef.current.length > 0) {
      await model.resetHighlight(selectedLocalIdsRef.current);
    }
    await model.highlight(ids, HIGHLIGHT_MATERIAL);
    selectedLocalIdsRef.current = ids;

    if (options?.showPopup === false) {
      setSelectedEntity(null);
      selectedPointRef.current = null;
      setPopupVisible(false);
      setPopupScreenPos(null);
    } else {
      const data = await getSelectionItemData(model, primaryId);
      setSelectedEntity(itemDataToSelectedEntity(primaryId, data));
      selectedPointRef.current = worldPoint;
      setPopupVisible(true);
    }
    await storeRef.current?.fragments?.update(true);
  }, [storeRef]);

  // Caso puntual de arriba (un solo id) — reusado por el click normal
  // (arriba) y por "Buscar ID/GUID" (ver selectFragmentsByIdOrGuid más
  // abajo), donde el punto de mundo para el popup no sale de un
  // raycast sino del centro de la caja del elemento (getMergedBox),
  // porque no hubo ningún click real.
  const selectFragmentsEntityByLocalId = useCallback((
    localId: number,
    worldPoint: { x: number; y: number; z: number }
  ) => selectFragmentsGroupByLocalIds([localId], localId, worldPoint), [selectFragmentsGroupByLocalIds]);

  const getSelectedFragmentsLocalIds = useCallback(() => [...selectedLocalIdsRef.current], []);

  // "Buscar ID/GUID" para el camino Fragments — mismo alcance que
  // selectByIdOrGuid en useEntitySelection.ts: un número se interpreta
  // directo como localId (activeEntity.expressId reutiliza ese campo
  // para Fragments — ver el comentario en itemDataToSelectedEntity),
  // cualquier otra cosa se busca como GUID vía
  // model.getLocalIdsByGuids(...) — no hace falta armar un mapa propio
  // como el camino viejo (buildGuidMap), Fragments ya trae esa
  // resolución directa. También vuela la cámara hasta el elemento
  // (getMergedBox -> centro), cosa que el click normal no necesita
  // porque ya estás mirando para ese lado.
  //
  // Devuelve el localId (no un simple boolean) para que quien llama
  // (useIfcModel.ts) pueda además aislarlo (atenuar todo lo demás) —
  // necesario porque, a diferencia de un click normal, acá la cámara
  // puede terminar mirando el elemento buscado a través de otra
  // geometría que lo tape (paredes de otro ambiente, por ejemplo).
  const selectFragmentsByIdOrGuid = useCallback(async (rawInput: string): Promise<number | null> => {
    const input = rawInput.trim();
    if (!input) return null;
    const model = storeRef.current?.fragmentsModel;
    if (!model) return null;

    let localId: number | null = null;
    if (/^\d+$/.test(input)) {
      localId = parseInt(input, 10);
    } else {
      const [found] = await model.getLocalIdsByGuids([input]);
      localId = found ?? null;
    }
    if (localId === null) return null;

    try {
      const box = await model.getMergedBox([localId]);
      if (!box || box.isEmpty()) return null; // localId no existe en este modelo

      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const radius = Math.max(size.length() * 0.75, 1.5);
      // Vuelo animado (instant=false, el default) — pedido explícito del
      // usuario: nada de saltos directos acá, mismo criterio que el
      // click en un elemento puntual dentro de una partida (ver
      // selectFragmentsGroupInViewer en useIfcModel.ts). Aislar TODA la
      // partida de una sola vez sigue siendo un salto directo — eso no
      // cambió, es el criterio que ya traía la vieja flyToElements.
      rendererRef.current?.getCamera?.()?.flyToPoint?.(
        { x: center.x, y: center.y, z: center.z }, radius
      );

      await selectFragmentsEntityByLocalId(localId, { x: center.x, y: center.y, z: center.z });
      return localId;
    } catch (err) {
      console.warn('[useFragmentsSelection] error al buscar por ID/GUID:', err);
      return null;
    }
  }, [storeRef, rendererRef, selectFragmentsEntityByLocalId]);

  const clearFragmentsSelection = useCallback(async () => {
    const model = storeRef.current?.fragmentsModel;
    if (model && selectedLocalIdsRef.current.length > 0) {
      try {
        await model.resetHighlight(selectedLocalIdsRef.current);
        await storeRef.current?.fragments?.update(true);
      } catch (err) {
        console.warn('[useFragmentsSelection] error al deseleccionar:', err);
      }
    }
    selectedLocalIdsRef.current = [];
    globalIdByLocalIdRef.current.clear();
    setSelectedEntity(null);
    selectedPointRef.current = null;
    setPopupVisible(false);
    setPopupScreenPos(null);
  }, [storeRef]);

  const dismissPopup = useCallback(() => {
    setPopupVisible(false);
  }, []);

  // Igual que restorePopup en useEntitySelection.ts — vuelve a mostrar
  // el popup después de un dismissPopup (ver onZoom/onZoomEnd en
  // useIfcModel.ts, que esconden el popup mientras se mueve la cámara y
  // lo reaparecen al soltar), solo si sigue habiendo un punto
  // seleccionado (si mientras tanto se deseleccionó, no hay nada que
  // restaurar).
  const restorePopup = useCallback(() => {
    if (selectedPointRef.current) setPopupVisible(true);
  }, []);

  // Igual que reprojectPopup en useEntitySelection.ts — se llama desde
  // onFrame para que el popup siga al punto seleccionado mientras se
  // mueve la cámara.
  const reprojectFragmentsPopup = useCallback(() => {
    if (!popupVisibleRef.current || !selectedPointRef.current) return;
    const renderer = rendererRef.current;
    const camera = renderer?.getCamera?.();
    const canvas = canvasRef.current;
    if (!camera || !camera.projectToScreen || !canvas) return;

    const screen = camera.projectToScreen(selectedPointRef.current, canvas.width, canvas.height);
    if (screen) {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      setPopupScreenPos({ x: screen.x / scaleX, y: screen.y / scaleY });
    }
  }, [rendererRef, canvasRef]);

  return {
    fragmentsSelectedEntity: selectedEntity,
    clearFragmentsSelection,
    selectFragmentsByIdOrGuid,
    // Exportados además del uso interno (click normal, Buscar ID/GUID)
    // — selectFragmentsGroupInViewer en useIfcModel.ts usa la versión
    // de grupo para resaltar TODOS los ids de un grupo de partida a la
    // vez (no solo el primero), mismo criterio que selectGroupInViewer
    // en useEntitySelection.ts (setSelection con la lista completa).
    selectFragmentsEntityByLocalId,
    selectFragmentsGroupByLocalIds,
    getSelectedFragmentsLocalIds,
    fragmentsPopupVisible: popupVisible,
    fragmentsPopupScreenPos: popupScreenPos,
    dismissFragmentsPopup: dismissPopup,
    restoreFragmentsPopup: restorePopup,
    reprojectFragmentsPopup,
  };
}
