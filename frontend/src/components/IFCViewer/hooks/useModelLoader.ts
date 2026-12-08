import { useEffect, useState, useCallback, useRef } from 'react';
import * as THREE from 'three';
import { FragmentsModels } from '@thatopen/fragments';
import type { TypeGroup, LevelGroup, ModelBounds, ViewPreset } from '../types';
import { ThreeSceneController } from '../utils/ThreeSceneController';
import { IfcWorkerClient } from '../workers/ifcWorkerClient';

export interface ParamIndexEntry {
  expressId: number;
  globalId?: string;
  decomposedExpressIds?: number[];
  elementName: string;
  typeName: string;
  category: string;
  paramName: string;
  paramValue: string;
}

export interface PendingScreenshot {
  blob: Blob;
  previewUrl: string;
}

const unwrapModelValue = (value: any): any => value && typeof value === 'object' && 'value' in value ? value.value : value;

const relatedObjectIds = (value: any): number[] => {
  if (Array.isArray(value)) return value.flatMap(relatedObjectIds);
  if (typeof value === 'number' && Number.isFinite(value)) return [value];
  if (!value || typeof value !== 'object') return [];
  if (value.value !== undefined) return relatedObjectIds(value.value);
  if (value.expressId !== undefined) return relatedObjectIds(value.expressId);
  if (value.localId !== undefined) return relatedObjectIds(value.localId);
  return [];
};

const decomposedIdsFromModelData = (data: any): number[] => {
  const relations = Array.isArray(data?.IsDecomposedBy) ? data.IsDecomposedBy : [];
  return [...new Set(relations.flatMap((relation: any) =>
    relatedObjectIds(relation?.RelatedObjects ?? relation?.relatedObjects ?? [])
  ))];
};

const modelQuantityValue = (quantity: any): any => {
  for (const field of ['LengthValue', 'AreaValue', 'VolumeValue', 'CountValue', 'WeightValue', 'TimeValue', 'NumberValue']) {
    if (quantity?.[field] !== undefined && quantity?.[field] !== null) return unwrapModelValue(quantity[field]);
  }
  return unwrapModelValue(quantity?.Value ?? '');
};

const modelPropertyRows = (pset: any): { name: string; value: string }[] => [
  ...(Array.isArray(pset?.HasProperties) ? pset.HasProperties.map((prop: any) => ({
    name: unwrapModelValue(prop?.Name) ?? '',
    value: String(unwrapModelValue(prop?.NominalValue) ?? ''),
  })) : []),
  ...(Array.isArray(pset?.Quantities) ? pset.Quantities.map((quantity: any) => ({
    name: unwrapModelValue(quantity?.Name) ?? '',
    value: String(modelQuantityValue(quantity) ?? ''),
  })) : []),
].filter((property) => property.name !== '');

interface ModelLoaderRefs {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  rendererRef: React.MutableRefObject<any>;
  storeRef: React.MutableRefObject<any>;
  modelBoundsRef: React.MutableRefObject<ModelBounds | null>;
}

interface UseModelLoaderOptions {
  onFrame?: (dt: number) => void;
  getClearColor?: () => [number, number, number, number];
  getSectionPlane?: () => any;

  isActive?: boolean;
}

export function useModelLoader(
  fileBuffer: ArrayBuffer | null,
  refs: ModelLoaderRefs,
  options: UseModelLoaderOptions = {},

  fragmentsBuffer: ArrayBuffer | null = null,
  fileBuffers: ArrayBuffer[] = [],
  sourceFileIds: string[] = [],
  preserveIfcCoordinates = false,
) {
  const { canvasRef, containerRef, rendererRef, storeRef, modelBoundsRef } = refs;
  const { onFrame, getClearColor, getSectionPlane, isActive = true } = options;

  const isActiveRef = useRef(isActive);
  useEffect(() => { isActiveRef.current = isActive; }, [isActive]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [debugInfo, setDebugInfo] = useState('Esperando archivo...');
  const [ready, setReady] = useState(false);
  const [typeGroups, setTypeGroups] = useState<TypeGroup[]>([]);
  const [levelGroups, setLevelGroups] = useState<LevelGroup[]>([]);
  const [paramIndex, setParamIndex] = useState<ParamIndexEntry[]>([]);
  const [pendingScreenshot, setPendingScreenshot] = useState<PendingScreenshot | null>(null);
  const pendingScreenshotRef = useRef<PendingScreenshot | null>(null);
  useEffect(() => { pendingScreenshotRef.current = pendingScreenshot; }, [pendingScreenshot]);

  useEffect(() => {
    let isMounted = true;
    let rafId: number | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let controller: ThreeSceneController | null = null;
    let client: IfcWorkerClient | null = null;
    let fragmentsInstance: FragmentsModels | null = null;
    let fragmentsObject: THREE.Object3D | null = null;
    const modelBuffers = fileBuffers.length > 0 ? fileBuffers : fileBuffer ? [fileBuffer] : [];
    let combinedBounds: ModelBounds | null = null;
    let allTypeGroups: TypeGroup[] = [];
    let allLevelGroups: LevelGroup[] = [];
    let renderLoopStarted = false;

    const loadModel = async () => {
      if ((modelBuffers.length === 0 && !fragmentsBuffer) || !canvasRef.current || !containerRef.current) {
        setDebugInfo('Esperando archivo IFC...');
        return;
      }


      if (fragmentsBuffer && fragmentsBuffer.byteLength === 0) {
        console.warn('[useModelLoader] fragmentsBuffer ya estaba transferido (detached) — se omite esta carga, ya se hizo antes.');
        return;
      }

      setLoading(true);
      setError(null);
      setProgress(0);
      setReady(false);
      setTypeGroups([]);
      setLevelGroups([]);
      setParamIndex([]);
      setDebugInfo('Iniciando carga...');

      try {
        const container = containerRef.current;
        const canvas = canvasRef.current;
        let rect = container.getBoundingClientRect();
        let attempts = 0;
        while ((rect.width === 0 || rect.height === 0) && attempts < 30) {
          await new Promise((r) => requestAnimationFrame(r));
          rect = container.getBoundingClientRect();
          attempts++;
        }
        if (rect.width === 0 || rect.height === 0) {
          throw new Error('El contenedor del visor tiene tamaño 0.');
        }
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        setProgress(10);

        if (fragmentsBuffer) {
          setDebugInfo('Cargando modelo (Fragments)...');
          controller = new ThreeSceneController(canvas);
          rendererRef.current = controller;

          // OJO acá: React StrictMode (dev) monta este efecto, lo
          // "desmonta" (corre el cleanup de abajo) y lo vuelve a montar,
          // TODO en la misma tanda — a propósito, para detectar efectos
          // mal limpiados. Si no chequeamos isMounted después de CADA
          // await, la instancia "vieja" (ya cancelada) sigue corriendo
          // en segundo plano y termina pisando storeRef/rendererRef de
          // la instancia nueva — eso causaba selección inconsistente
          // (a veces nada, a veces de un modelo viejo). El camino de
          // web-ifc, más abajo, ya venía con este cuidado; acá faltaba.
          const workerUrl = await FragmentsModels.getWorker();
          if (!isMounted) return;
          fragmentsInstance = new FragmentsModels(workerUrl);
          setProgress(40);

          // Segunda guarda contra el MISMO caso de arriba, para la
          // ventana angosta en la que el detach pasa DURANTE este
          // await (getWorker) — acá no hace falta arreglar `ready`:
          // si esto dispara, es porque algún OTRO pase de este efecto
          // ya está (o ya terminó) cargando este mismo buffer de
          // verdad, y ESE es el que deja `ready` en true al terminar.
          if (fragmentsBuffer.byteLength === 0) {
            console.warn('[useModelLoader] fragmentsBuffer se detacheó mientras se esperaba el worker — se omite esta carga.');
            return;
          }

          const camera = controller.getCamera().camera;
          const model = await fragmentsInstance.load(fragmentsBuffer, { modelId: 'main', camera });
          if (!isMounted || !controller) {
            await fragmentsInstance.dispose();
            return;
          }
          setProgress(80);

          model.useCamera(camera);
          fragmentsObject = model.object;
          // Guardado acá para que hooks aparte (ej. useFragmentsSelection)
          // puedan llamar model.raycast(...)/model.highlight(...) sin que
          // este archivo tenga que saber nada de selección — mismo
          // patrón que ya usa storeRef.current.client en el camino de
          // siempre.
          storeRef.current = { fragments: fragmentsInstance, fragmentsModel: model };
          // A propósito, NO pasa por controller.loadGeometry(...) — ese
          // método registra la malla en controller.meshes, que es lo
          // que usan pick/raycastSceneMagnetic/etc. para saber qué hay
          // para clickear. No registrarlo acá es justamente lo que dej
          // a las herramientas "sin encontrar nada" en este modelo,
          // sin necesidad de tocar ninguna de ellas todavía (Fase 3
          // las evalúa una por una).
          controller.addExternalObject(model.object);
          await fragmentsInstance.update(true);
          if (!isMounted || !controller) return;

          const box = new THREE.Box3().setFromObject(model.object);
          if (!box.isEmpty()) {
            const bounds: ModelBounds = {
              min: { x: box.min.x, y: box.min.y, z: box.min.z },
              max: { x: box.max.x, y: box.max.y, z: box.max.z },
            };
            modelBoundsRef.current = bounds;
            controller.setModelBounds(bounds);
            controller.fitToView();
            await fragmentsInstance.update(true);
            if (!isMounted || !controller) return;
          }

          let lastTime = performance.now();
          let fragmentsUpdateBusy = false;
          let lastFragmentsUpdateAt = 0;
          const FRAGMENTS_UPDATE_INTERVAL_MS = 150;
          const renderLoop = () => {
            if (!isMounted || !controller) return;
            if (!isActiveRef.current) {
              lastTime = performance.now();
              rafId = requestAnimationFrame(renderLoop);
              return;
            }
            const now = performance.now();
            const dt = Math.min((now - lastTime) / 1000, 0.1);
            lastTime = now;

            controller.getCamera().update(dt);
            onFrame?.(dt);
            controller.render({
              clearColor: getClearColor?.() ?? [0.9333, 0.9333, 0.9333, 1],
              sectionPlane: getSectionPlane?.(),
            });

            // Fragments necesita que se le avise para resolver streaming/LOD
            // pendiente — sin esto, moverse a una zona nueva deja elementos
            // a medio resolver (se ven atenuados) hasta el próximo update()
            // incidental (ej. al seleccionar algo).
            if (!fragmentsUpdateBusy && now - lastFragmentsUpdateAt > FRAGMENTS_UPDATE_INTERVAL_MS) {
              lastFragmentsUpdateAt = now;
              fragmentsUpdateBusy = true;
              fragmentsInstance!.update().catch(() => {}).finally(() => { fragmentsUpdateBusy = false; });
            }

            rafId = requestAnimationFrame(renderLoop);
          };
          renderLoop();

          const resizeCanvasToContainer = () => {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const newRect = container.getBoundingClientRect();
            const w = Math.max(1, Math.round(newRect.width * dpr));
            const h = Math.max(1, Math.round(newRect.height * dpr));
            if (canvas.width === w && canvas.height === h) return;
            controller?.resize(w, h);
          };
          requestAnimationFrame(() => requestAnimationFrame(resizeCanvasToContainer));
          resizeObserver = new ResizeObserver(resizeCanvasToContainer);
          resizeObserver.observe(container);

          setDebugInfo('');
          setLoading(false);
          setProgress(100);
          setReady(true);

          // Índice de parámetros para "Buscar en el modelo" — equivalente
          // Fragments de client.indexAllParams() (camino web-ifc, más abajo).
          setTimeout(async () => {
            try {
              const byCategory: Record<string, number[]> = await model.getItemsOfCategories([/.*/]);
              const allIds: number[] = [];
              for (const ids of Object.values(byCategory)) for (const id of ids) allIds.push(id);

              const index: ParamIndexEntry[] = [];
              const BATCH = 500;
              for (let i = 0; i < allIds.length; i += BATCH) {
                if (!isMounted) return;
                const batch = allIds.slice(i, i + BATCH);
                const dataList: Record<string, any>[] = await model.getItemsData(batch, {
                  attributesDefault: true,
                  relations: {
                    IsDefinedBy: { attributes: true, relations: true },
                    IsTypedBy: { attributes: true, relations: true },
                    IsDecomposedBy: { attributes: true, relations: true },
                    HasPropertySets: { attributes: true, relations: true },
                    HasProperties: { attributes: true, relations: true },
                    DefinesOccurrence: { attributes: false, relations: false },
                    ObjectTypeOf: { attributes: false, relations: false },
                  },
                } as any);
                dataList.forEach((data, j) => {
                  const expressId = batch[j];
                  // Fragments puede devolver estos atributos como valores
                  // simples o como objetos { value }. Normalizar aquí es
                  // importante para reconocer una IfcStair padre al buscar
                  // una fila de metrados.
                  const elementName = unwrapModelValue(data?.Name) ?? `#${expressId}`;
                  const typeName = unwrapModelValue(data?._category) ?? '';
                  const globalId = unwrapModelValue(data?._guid) ?? unwrapModelValue(data?.GlobalId) ?? '';
                  const relationIds = model.getItemRelations?.(expressId)?.IsDecomposedBy ?? [];
                  const decomposedExpressIds = relationIds.length > 0
                    ? [...new Set(relationIds)]
                    : decomposedIdsFromModelData(data);
                  // Indexamos los atributos base además de los Psets. Así la
                  // selección desde metrados puede resolver elementos sin
                  // propiedades propias, como escaleras contenedoras.
                  index.push({
                    expressId, globalId, decomposedExpressIds, elementName, typeName, category: 'Identificación',
                    paramName: 'Name', paramValue: String(elementName),
                  });
                  const tagValue = unwrapModelValue(data?.Tag);
                  if (tagValue !== undefined && tagValue !== null && String(tagValue).trim() !== '') {
                    index.push({
                      expressId, globalId, decomposedExpressIds, elementName, typeName, category: 'Identificación',
                      paramName: 'Tag', paramValue: String(tagValue),
                    });
                  }
                  const relatedValues = (value: any): any[] => {
                    if (Array.isArray(value)) return value;
                    return value == null ? [] : [value];
                  };

                  // IsDefinedBy contiene relaciones IFCRELDEFINESBYPROPERTIES,
                  // no los psets directamente. Leer la relación como si fuera
                  // un pset mezcla datos de tipo/categoría con el parámetro
                  // elegido (por ejemplo Beam/Column dentro de ALB-Bloque).
                  // La fuente correcta es RelatingPropertyDefinition.
                  const instancePsets = (Array.isArray(data?.IsDefinedBy) ? data.IsDefinedBy : [])
                    .flatMap((relatedObject: any) => [
                      ...relatedValues(relatedObject?.RelatingPropertyDefinition),
                      ...relatedValues(relatedObject?.HasPropertySets),
                    ]);
                  // Fragments expone IFCRELDEFINESBYTYPE bajo IsDefinedBy
                  // del elemento; IsTypedBy corresponde a la lectura directa
                  // del IFC con web-ifc. Revisamos ambos formatos para que
                  // los parámetros de tipo también entren al buscador.
                  const typePsets = (Array.isArray(data?.IsDefinedBy) ? data.IsDefinedBy : [])
                    .flatMap((relatedObject: any) => [
                      ...relatedValues(relatedObject?.HasPropertySets),
                      ...relatedValues(relatedObject?.RelatingType)
                        .flatMap((typeObject: any) => relatedValues(typeObject?.HasPropertySets)),
                    ]);
                  const legacyTypePsets = (Array.isArray(data?.IsTypedBy) ? data.IsTypedBy : [])
                    .flatMap((relation: any) => relatedValues(relation?.RelatingType ?? relation))
                    .flatMap((typeObject: any) => relatedValues(typeObject?.HasPropertySets));
                  const psets = [
                    ...instancePsets,
                    ...[...typePsets, ...legacyTypePsets]
                      .map((pset: any) => ({ ...pset, Name: { value: 'Datos de Tipo' } })),
                  ];
                  for (const pset of psets) {
                    const rows = modelPropertyRows(pset);
                    if (rows.length === 0) continue;
                    const category = pset?.Name?.value ?? 'General';
                    for (const prop of rows) {
                      index.push({
                        expressId, elementName, typeName, category,
                        paramName: prop.name,
                        paramValue: prop.value,
                      });
                    }
                  }
                });
                await new Promise((r) => setTimeout(r, 0));
              }
              if (isMounted) setParamIndex(index);
            } catch (err) {
              console.warn('[useModelLoader] error indexando parámetros (Fragments):', err);
            }
          }, 1000);

          return;
        }

        if (modelBuffers.length === 0) return; // el guard de arriba ya asegura que uno de los dos vino

        setDebugInfo('Inicializando web-ifc (worker)...');
        client = new IfcWorkerClient();
        storeRef.current = { client };
        setProgress(20);

        controller = new ThreeSceneController(canvas);
        rendererRef.current = controller;

        await new Promise<void>((resolve, reject) => {
          if (!client) { reject(new Error('No se pudo inicializar el worker de IFC.')); return; }

          void client.openModels(modelBuffers.map((buffer) => buffer.slice(0)), {
            onProgress: (percent, label) => {
              if (!isMounted) return;
              setProgress(percent);
              setDebugInfo(label);
            },

            onShellReady: ({ shellMeshes, typeGroups: groups, levelGroups: levels, expressIdToTypeEntries }) => {
              if (!isMounted || !controller) return;

              const meshes = shellMeshes.map(materializeMesh);
              if (meshes.length === 0) {
                reject(new Error('No se generó geometría. ¿El IFC tiene geometría 3D?'));
                return;
              }
              setProgress(85);

              allTypeGroups = [...allTypeGroups, ...groups];
              allLevelGroups = [...allLevelGroups, ...(levels ?? [])];
              setTypeGroups(allTypeGroups);
              setLevelGroups(allLevelGroups);

              const bounds = computeBoundsFromMeshes(meshes);
              combinedBounds = mergeModelBounds(combinedBounds, bounds);
              modelBoundsRef.current = combinedBounds;
              controller.setModelBounds(combinedBounds);

              controller.loadGeometry(meshes);
              controller.fitToView();

              if (!renderLoopStarted) {
                renderLoopStarted = true;
                let lastTime = performance.now();
                const renderLoop = () => {
                  if (!isMounted || !controller) return;

                  if (!isActiveRef.current) {
                    lastTime = performance.now();
                    rafId = requestAnimationFrame(renderLoop);
                    return;
                  }

                  const now = performance.now();
                  const dt = Math.min((now - lastTime) / 1000, 0.1);
                  lastTime = now;

                  onFrame?.(dt);
                  controller.getCamera().update(dt);

                  controller.render({
                    clearColor: getClearColor?.() ?? [0.9333, 0.9333, 0.9333, 1],
                    sectionPlane: getSectionPlane?.(),
                  });
                  rafId = requestAnimationFrame(renderLoop);
                };
                renderLoop();
              }

              const resizeCanvasToContainer = () => {
                const dpr = Math.min(window.devicePixelRatio || 1, 2);
                const newRect = container.getBoundingClientRect();
                const w = Math.max(1, Math.round(newRect.width * dpr));
                const h = Math.max(1, Math.round(newRect.height * dpr));
                if (canvas.width === w && canvas.height === h) return;
                controller?.resize(w, h);
              };
              requestAnimationFrame(() => requestAnimationFrame(resizeCanvasToContainer));
              resizeObserver = new ResizeObserver(resizeCanvasToContainer);
              resizeObserver.observe(container);

              setDebugInfo('');
              setLoading(false);
              setProgress(100);
              setReady(true);

              const clientRef = client;
              setTimeout(async () => {
                try {
                  const index = await clientRef?.indexAllParams();
                  if (isMounted && index) setParamIndex(index);
                } catch { /* indexado opcional */ }
              }, 1000);

              void expressIdToTypeEntries;
            },

            onDetailMesh: (payload) => {
              if (!isMounted || !controller) return;
              controller.loadGeometry([materializeMesh(payload)]);
            },

            onDetailDone: () => {
              resolve();
            },
          }, {
            coordinateToOrigin: !preserveIfcCoordinates,
            sourceFileIds,
          }).catch(reject);
        });
      } catch (err) {
        if (!isMounted) return;
        const msg = err instanceof Error ? err.message : 'Error desconocido';
        console.error('Error:', err);
        setError(`Error al procesar el IFC: ${msg}`);
        setDebugInfo(msg);
        setLoading(false);
      }
    };

    loadModel();

    return () => {
      isMounted = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      // El objeto de Fragments se saca de la escena ANTES de
      // controller.dispose() — ese dispose() recorre modelGroup
      // liberando geometría/material a su manera; el modelo de
      // Fragments se libera con su propio fragmentsInstance.dispose(),
      // no queremos que las dos limpiezas se pisen.
      if (fragmentsObject) controller?.removeExternalObject(fragmentsObject);
      controller?.dispose();
      client?.dispose();
      fragmentsInstance?.dispose();
      rendererRef.current = null;
      storeRef.current = null;
      if (pendingScreenshotRef.current) {
        URL.revokeObjectURL(pendingScreenshotRef.current.previewUrl);
      }
    };
  }, [fileBuffer, fragmentsBuffer, fileBuffers, sourceFileIds, preserveIfcCoordinates]);

  const handleFitToView = useCallback(() => rendererRef.current?.fitToView?.(), [rendererRef]);

  const setPresetView = useCallback((preset: ViewPreset) => {
    const controller = rendererRef.current;
    const camera = controller?.getCamera?.();
    const bounds = controller?.getModelBounds?.() ?? modelBoundsRef.current;
    if (camera && bounds) camera.setPresetView(preset, bounds);
    else controller?.fitToView?.();
  }, [rendererRef, modelBoundsRef]);

  const takeScreenshot = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const previewUrl = URL.createObjectURL(blob);
      if (pendingScreenshotRef.current) {
        URL.revokeObjectURL(pendingScreenshotRef.current.previewUrl);
      }
      setPendingScreenshot({ blob, previewUrl });
    }, 'image/png');
  }, [canvasRef]);

  const discardScreenshot = useCallback(() => {
    if (pendingScreenshotRef.current) {
      URL.revokeObjectURL(pendingScreenshotRef.current.previewUrl);
    }
    setPendingScreenshot(null);
  }, []);

  const downloadScreenshot = useCallback(() => {
    const current = pendingScreenshotRef.current;
    if (!current) return;
    const reader = new FileReader();
    reader.onload = () => {
      const link = document.createElement('a');
      link.download = `modelo-ifc-${Date.now()}.png`;
      link.href = reader.result as string;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    };
    reader.readAsDataURL(current.blob);
    URL.revokeObjectURL(current.previewUrl);
    setPendingScreenshot(null);
  }, []);

  const resolveRenderIds = useCallback(
    (
      expressIds: number[],
      globalIds?: (string | null)[],
      sourceIds?: (string | null)[],
    ) => storeRef.current?.client?.resolveElementIds(expressIds, globalIds, sourceIds) ?? Promise.resolve([]),
    [storeRef],
  );

  return {
    loading, error, progress, debugInfo, ready, typeGroups, levelGroups, paramIndex,
    resolveRenderIds,
    handleFitToView, setPresetView,
    takeScreenshot, pendingScreenshot, discardScreenshot, downloadScreenshot,
  };
}

function materializeMesh(payload: MeshPayload): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(payload.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(payload.normal, 3));
  geometry.setIndex(new THREE.BufferAttribute(payload.index, 1));
  geometry.setAttribute('expressId', new THREE.BufferAttribute(payload.expressId, 1));
  geometry.setAttribute('hidden', new THREE.BufferAttribute(new Float32Array(payload.expressId.length), 1));
  geometry.setAttribute('selected', new THREE.BufferAttribute(new Float32Array(payload.expressId.length), 1));
  
  geometry.setAttribute('ghosted', new THREE.BufferAttribute(new Float32Array(payload.expressId.length), 1));

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(payload.color.r, payload.color.g, payload.color.b),

    transparent: true,
    opacity: payload.opacity,
    side: THREE.DoubleSide,
    roughness: 0.6,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: 0.5,
    polygonOffsetUnits: 0.5,
  });
  applyPerElementShader(material);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.expressIdRanges = payload.ranges;

  return mesh;
}

function computeBoundsFromMeshes(meshes: THREE.Mesh[]): ModelBounds | null {
  const box = new THREE.Box3();
  let found = false;
  for (const mesh of meshes) {
    mesh.geometry.computeBoundingBox();
    if (mesh.geometry.boundingBox) {
      box.union(mesh.geometry.boundingBox);
      found = true;
    }
  }
  if (!found) return null;
  return {
    min: { x: box.min.x, y: box.min.y, z: box.min.z },
    max: { x: box.max.x, y: box.max.y, z: box.max.z },
  };
}

function mergeModelBounds(current: ModelBounds | null, next: ModelBounds | null): ModelBounds | null {
  if (!current) return next;
  if (!next) return current;
  return {
    min: {
      x: Math.min(current.min.x, next.min.x),
      y: Math.min(current.min.y, next.min.y),
      z: Math.min(current.min.z, next.min.z),
    },
    max: {
      x: Math.max(current.max.x, next.max.x),
      y: Math.max(current.max.y, next.max.y),
      z: Math.max(current.max.z, next.max.z),
    },
  };
}

function boostSaturation(color: THREE.Color, factor: number): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl);
  const boosted = new THREE.Color();
  boosted.setHSL(hsl.h, Math.min(1, hsl.s * factor), hsl.l);
  return boosted;
}
void boostSaturation;


// El contexto no seleccionado debe seguir visible, pero claramente separado
// del metrado activo, incluso cuando el color original del IFC es blanco.
// Usar una alfa fija evita que esos elementos parezcan sólidos por heredar
// una opacidad alta del material original.
const GHOSTED_ALPHA = 0.12;

function applyPerElementShader(material: THREE.MeshStandardMaterial) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `attribute float hidden;\nattribute float selected;\nattribute float ghosted;\nvarying float vHidden;\nvarying float vSelected;\nvarying float vGhosted;\n#include <common>`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvHidden = hidden;\nvSelected = selected;\nvGhosted = ghosted;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `varying float vHidden;\nvarying float vSelected;\nvarying float vGhosted;\n#include <common>`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>\nif (vHidden > 0.5) { discard; }\nif (vSelected > 0.5) { diffuseColor.rgb = vec3(0.0, 0.898, 1.0); }\nif (vGhosted > 0.5) { diffuseColor.rgb = vec3(0.61, 0.64, 0.69); diffuseColor.a = ${GHOSTED_ALPHA.toFixed(3)}; }`
      );
  };
  material.customProgramCacheKey = () => 'per-element-vis-sel-ghost';
}

interface MeshPayload {
  color: { r: number; g: number; b: number };
  opacity: number;
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  expressId: Float32Array;
  ranges: { expressId: number; start: number; end: number }[];
}
