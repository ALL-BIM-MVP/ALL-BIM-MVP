import * as THREE from 'three';
import * as WebIFC from 'web-ifc';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getIfcTypeName } from '../utils/ifcTypeNames';

let api: WebIFC.IfcAPI | null = null;
let modelID = -1;
const entityCache = new Map<number, any>();
type ModelContext = {
  modelID: number;
  sourceFileId?: string;
  renderIdByExpressId: Map<number, number>;
  expressIdByRenderId: Map<number, number>;
  renderIdByGlobalId: Map<string, number>;
  decomposedByExpressId: Map<number, number[]>;
};

// Cada IFC tiene su propia numeración ExpressID. En una vista federada no se
// pueden usar esos IDs directamente porque dos archivos pueden tener el mismo
// número. El visor usa renderIds únicos y este índice traduce de vuelta al IFC
// de origen cuando pide propiedades o selección.
const modelContexts: ModelContext[] = [];
let nextRenderId = 1;
// Los IFC georreferenciados pueden tener coordenadas muy grandes. Se conserva
// la distancia relativa entre modelos, pero se resta un único origen común
// antes de pasar los vértices a Float32/WebGL para evitar artefactos de precisión.
let sharedRenderOrigin: THREE.Vector3 | null = null;
let useSharedRenderOrigin = false;

const DETAIL_TYPE_KEYWORDS = ['REINFORC', 'REBAR', 'TENDON', 'FASTENER', 'DISCRETEACCESSORY', 'ANCHOR', 'MECHANICALFASTENER'];
const DETAIL_COUNT_THRESHOLD = 40;
const DETAIL_CHUNK_SIZE = 300;

function isDetailType(typeName: string): boolean {
  const upper = typeName.toUpperCase();
  return DETAIL_TYPE_KEYWORDS.some((kw) => upper.includes(kw));
}

function boostSaturation(color: THREE.Color, factor: number): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl);
  const boosted = new THREE.Color();
  boosted.setHSL(hsl.h, Math.min(1, hsl.s * factor), hsl.l);
  return boosted;
}

type ColorGroup = { color: THREE.Color; opacity: number; geometries: THREE.BufferGeometry[] };

function decodeFlatMeshIntoColorGroups(flatMesh: any, target: Map<string, ColorGroup>, context: ModelContext) {
  const expressId = flatMesh.expressID;
  const renderId = context.renderIdByExpressId.get(expressId);
  if (renderId === undefined) return;
  const placedGeometries = flatMesh.geometries;
  for (let i = 0; i < placedGeometries.size(); i++) {
    try {
      const placed = placedGeometries.get(i);
      const ifcGeom = api!.GetGeometry(context.modelID, placed.geometryExpressID);
      const vertexData = api!.GetVertexArray(ifcGeom.GetVertexData(), ifcGeom.GetVertexDataSize());
      const rawIndexData = api!.GetIndexArray(ifcGeom.GetIndexData(), ifcGeom.GetIndexDataSize());
      const indexData = new Uint32Array(rawIndexData);
      if (!vertexData?.length || !indexData?.length) continue;

      const vertCount = vertexData.length / 6;
      const positions = new Float32Array(vertCount * 3);
      const normals = new Float32Array(vertCount * 3);
      const geometry = new THREE.BufferGeometry();
      const matrix = new THREE.Matrix4().fromArray(placed.flatTransformation);
      if (useSharedRenderOrigin) {
        // Aplicamos la transformación y restamos el origen antes de convertir
        // a Float32. Hacerlo después ya pierde precisión en coordenadas grandes.
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
        const vertex = new THREE.Vector3();
        const normal = new THREE.Vector3();
        for (let v = 0, p = 0; v < vertexData.length; v += 6, p += 3) {
          vertex.set(vertexData[v], vertexData[v + 1], vertexData[v + 2]).applyMatrix4(matrix);
          if (!sharedRenderOrigin) sharedRenderOrigin = vertex.clone();
          positions[p] = vertex.x - sharedRenderOrigin.x;
          positions[p + 1] = vertex.y - sharedRenderOrigin.y;
          positions[p + 2] = vertex.z - sharedRenderOrigin.z;

          normal.set(vertexData[v + 3], vertexData[v + 4], vertexData[v + 5])
            .applyMatrix3(normalMatrix)
            .normalize();
          normals[p] = normal.x;
          normals[p + 1] = normal.y;
          normals[p + 2] = normal.z;
        }
      } else {
        for (let v = 0, p = 0; v < vertexData.length; v += 6, p += 3) {
          positions[p] = vertexData[v]; positions[p + 1] = vertexData[v + 1]; positions[p + 2] = vertexData[v + 2];
          normals[p] = vertexData[v + 3]; normals[p + 1] = vertexData[v + 4]; normals[p + 2] = vertexData[v + 5];
        }
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        geometry.setIndex(new THREE.BufferAttribute(indexData, 1));
        geometry.applyMatrix4(matrix);
      }
      if (useSharedRenderOrigin) {
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        geometry.setIndex(new THREE.BufferAttribute(indexData, 1));
      }
      geometry.setAttribute('expressId', new THREE.BufferAttribute(new Float32Array(vertCount).fill(renderId), 1));

      const c = placed.color;
      const key = `${Math.round(c.x * 255)}_${Math.round(c.y * 255)}_${Math.round(c.z * 255)}_${Math.round(c.w * 100)}`;
      if (!target.has(key)) target.set(key, { color: new THREE.Color(c.x, c.y, c.z), opacity: c.w, geometries: [] });
      target.get(key)!.geometries.push(geometry);
    } catch (err) {
      console.warn(`[worker] Geometría inválida en expressId ${expressId}:`, err);
    }
  }
}

function buildGeometryPayload({ color, opacity, geometries }: ColorGroup) {
  if (geometries.length === 0) return null;

  let merged = mergeGeometries(geometries, false);
  geometries.forEach((g) => g.dispose());
  if (!merged) return null;
  merged = mergeVertices(merged, 1e-4);
  merged.computeVertexNormals();

  const expressIdAttr = merged.getAttribute('expressId') as THREE.BufferAttribute;
  const ranges: { expressId: number; start: number; end: number }[] = [];
  let rangeStart = 0;
  let currentId = expressIdAttr.getX(0);
  for (let i = 1; i <= expressIdAttr.count; i++) {
    const val = i < expressIdAttr.count ? expressIdAttr.getX(i) : NaN;
    if (val !== currentId) {
      ranges.push({ expressId: currentId, start: rangeStart, end: i });
      rangeStart = i;
      currentId = val;
    }
  }

  const boosted = boostSaturation(color, 1.3);
  const position = (merged.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const normal = (merged.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
  const index = merged.getIndex()!.array as Uint32Array | Uint16Array;
  const expressId = (merged.getAttribute('expressId') as THREE.BufferAttribute).array as Float32Array;

  return {
    color: { r: boosted.r, g: boosted.g, b: boosted.b },
    opacity,
    position, normal, index: new Uint32Array(index), expressId,
    ranges,
  };
}

function classifyElements(context: ModelContext) {
  const byType = new Map<string, number[]>();
  const expressIdToType = new Map<number, string>();

  api!.StreamAllMeshes(context.modelID, (flatMesh: any) => {
    const expressId = flatMesh.expressID;
    let renderId = context.renderIdByExpressId.get(expressId);
    if (renderId === undefined) {
      renderId = nextRenderId++;
      context.renderIdByExpressId.set(expressId, renderId);
      context.expressIdByRenderId.set(renderId, expressId);
      try {
        const globalId = api!.GetLine(context.modelID, expressId)?.GlobalId?.value;
        if (globalId) context.renderIdByGlobalId.set(String(globalId), renderId);
      } catch { /* GUID opcional */ }
    }
    let typeName = 'UNKNOWN';
    try {
      const typeCode = api!.GetLineType(context.modelID, expressId);
      typeName = getIfcTypeName(api!, typeCode);
    } catch { /* UNKNOWN */ }
    if (!byType.has(typeName)) byType.set(typeName, []);
    byType.get(typeName)!.push(renderId);
    expressIdToType.set(renderId, typeName);
  });

  const isDetailElement = (typeName: string): boolean =>
    isDetailType(typeName) || (byType.get(typeName)?.length ?? 0) > DETAIL_COUNT_THRESHOLD;

  const shellIds: number[] = [];
  const detailIds: number[] = [];
  expressIdToType.forEach((typeName, expressId) => {
    (isDetailElement(typeName) ? detailIds : shellIds).push(expressId);
  });

  const typeGroups = Array.from(byType.entries())
    .map(([type, ids]) => ({ type, ids }))
    .sort((a, b) => b.ids.length - a.ids.length);

  return { shellIds, detailIds, typeGroups, expressIdToType };
}

function refId(ref: any): number | null {
  const id = ref?.value ?? ref;
  return typeof id === 'number' ? id : null;
}


async function classifyLevels(context: ModelContext, renderIdToType: Map<number, string>): Promise<{ type: string; ids: number[] }[]> {
  const byLevel = new Map<string, number[]>();
  const assigned = new Set<number>();

  try {
    // 1) Nombre de cada piso del modelo.
    const storeyNameById = new Map<number, string>();
    for (const storeyId of api!.GetLineIDsWithType(context.modelID, WebIFC.IFCBUILDINGSTOREY)) {
      let name = `Nivel #${storeyId}`;
      try {
        const line = api!.GetLine(context.modelID, storeyId);
        name = line?.Name?.value || name;
      } catch { /* nombre por defecto */ }
      storeyNameById.set(storeyId, name);
    }

    // 2) A qué piso pertenece cada IfcSpace (piso -> espacios, vía
    //    IfcRelAggregates) — para resolver el salto del punto 3.
    const storeyOfSpace = new Map<number, number>();
    if (storeyNameById.size > 0) {
      for (const relId of api!.GetLineIDsWithType(context.modelID, WebIFC.IFCRELAGGREGATES)) {
        try {
          const rel = api!.GetLine(context.modelID, relId);
          const relatingId = refId(rel?.RelatingObject);
          if (relatingId === null || !storeyNameById.has(relatingId)) continue;
          for (const relatedRef of rel?.RelatedObjects || []) {
            const relatedId = refId(relatedRef);
            if (relatedId !== null) storeyOfSpace.set(relatedId, relatingId);
          }
        } catch { /* sigue */ }
      }
    }

    // 3) La relación que realmente importa: qué elementos están
    //    contenidos en cada estructura espacial.
    for (const relId of api!.GetLineIDsWithType(context.modelID, WebIFC.IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
      try {
        const rel = api!.GetLine(context.modelID, relId);
        const structureId = refId(rel?.RelatingStructure);
        if (structureId === null) continue;

        const storeyId = storeyNameById.has(structureId) ? structureId : storeyOfSpace.get(structureId);
        if (storeyId === undefined || storeyId === null) continue;
        const name = storeyNameById.get(storeyId)!;

        for (const relatedRef of rel?.RelatedElements || []) {
          const id = refId(relatedRef);
          const renderId = id === null ? undefined : context.renderIdByExpressId.get(id);
          if (renderId === undefined || !renderIdToType.has(renderId)) continue;
          byLevel.set(name, (byLevel.get(name) ?? []).concat(renderId));
          assigned.add(renderId);
        }
      } catch { /* sigue */ }
    }
  } catch (err) {
    console.warn('[worker] No se pudo leer la estructura espacial (niveles):', err);
  }

  
  const unassigned: number[] = [];
  renderIdToType.forEach((_type, id) => {
    if (!assigned.has(id)) unassigned.push(id);
  });
  if (unassigned.length > 0) {
    byLevel.set('Sin nivel', (byLevel.get('Sin nivel') ?? []).concat(unassigned));
  }

  return Array.from(byLevel.entries()).map(([type, ids]) => ({ type, ids }));
}

function post(msg: any, transfer: Transferable[] = []) {
  (self as any).postMessage(msg, transfer);
}

function collectTransfers(payload: any): Transferable[] {
  return [payload.position.buffer, payload.normal.buffer, payload.index.buffer, payload.expressId.buffer];
}

function collectDecomposedExpressIds(context: ModelContext) {
  const childrenByParent = new Map<number, Set<number>>();
  const relationTypes = [
    (WebIFC as any).IFCRELAGGREGATES,
    (WebIFC as any).IFCRELNESTS,
  ].filter((type): type is number => typeof type === 'number');

  for (const relationType of relationTypes) {
    for (const relationId of api!.GetLineIDsWithType(context.modelID, relationType)) {
      try {
        const relation = api!.GetLine(context.modelID, relationId);
        const parentId = refId(relation?.RelatingObject);
        if (parentId === null) continue;
        const related = [
          ...(relation?.RelatedObjects ?? []),
          ...(relation?.RelatedElements ?? []),
        ];
        const children = childrenByParent.get(parentId) ?? new Set<number>();
        for (const childRef of related) {
          const childId = refId(childRef);
          if (childId !== null) children.add(childId);
        }
        if (children.size > 0) childrenByParent.set(parentId, children);
      } catch {
        // Algunas versiones de IFC omiten relaciones opcionales.
      }
    }
  }

  return new Map(
    [...childrenByParent.entries()].map(([parentId, children]) => [parentId, [...children]]),
  );
}

async function resetModels() {
  entityCache.clear();
  for (const context of modelContexts) {
    try { api?.CloseModel(context.modelID); } catch { /* continúa */ }
  }
  modelContexts.length = 0;
  nextRenderId = 1;
  modelID = -1;
}

async function ensureApi() {
  if (api) return;
  api = new WebIFC.IfcAPI();
  api.SetWasmPath('/wasm/', true);
  await api.Init(undefined, true);
}

async function handleOpenModelBuffer(
  buffer: ArrayBuffer,
  reqId: string,
  coordinateToOrigin = true,
  sourceFileId?: string,
) {
  await ensureApi();

  modelID = api!.OpenModel(new Uint8Array(buffer), { COORDINATE_TO_ORIGIN: coordinateToOrigin, CIRCLE_SEGMENTS: 6 });
  const context: ModelContext = {
    modelID,
    sourceFileId,
    renderIdByExpressId: new Map(),
    expressIdByRenderId: new Map(),
    renderIdByGlobalId: new Map(),
    decomposedByExpressId: new Map(),
  };
  modelContexts.push(context);
  post({ type: 'progress', reqId, percent: 45, label: 'Generando geometría (estructura principal)...' });

  const { shellIds, detailIds, typeGroups, expressIdToType } = classifyElements(context);
  context.decomposedByExpressId = collectDecomposedExpressIds(context);
  const levelGroups = await classifyLevels(context, expressIdToType);

  const supportsTargetedStream = typeof (api as any).StreamMeshes === 'function';
  const shellColorGroups = new Map<string, ColorGroup>();
  if (supportsTargetedStream && shellIds.length > 0) {
    const shellExpressIds = shellIds
      .map((renderId) => context.expressIdByRenderId.get(renderId))
      .filter((id): id is number => id !== undefined);
    (api as any).StreamMeshes(modelID, shellExpressIds, (fm: any) => decodeFlatMeshIntoColorGroups(fm, shellColorGroups, context));
  } else {
    api!.StreamAllMeshes(modelID, (fm: any) => decodeFlatMeshIntoColorGroups(fm, shellColorGroups, context));
  }

  const shellPayloads: any[] = [];
  shellColorGroups.forEach((group) => {
    const payload = buildGeometryPayload(group);
    if (payload) shellPayloads.push(payload);
  });

  const allTransfers: Transferable[] = [];
  shellPayloads.forEach((p) => allTransfers.push(...collectTransfers(p)));

  post({
    type: 'shellReady', reqId,
    shellMeshes: shellPayloads,
    typeGroups,
    levelGroups,
    expressIdToTypeEntries: Array.from(expressIdToType.entries()),
  }, allTransfers);

  if (supportsTargetedStream && detailIds.length > 0) {
    for (let i = 0; i < detailIds.length; i += DETAIL_CHUNK_SIZE) {
      const chunk = detailIds.slice(i, i + DETAIL_CHUNK_SIZE);
      const chunkGroups = new Map<string, ColorGroup>();
      const chunkExpressIds = chunk
        .map((renderId) => context.expressIdByRenderId.get(renderId))
        .filter((id): id is number => id !== undefined);
      (api as any).StreamMeshes(modelID, chunkExpressIds, (fm: any) => decodeFlatMeshIntoColorGroups(fm, chunkGroups, context));
      chunkGroups.forEach((group) => {
        const payload = buildGeometryPayload(group);
        if (payload) post({ type: 'detailMesh', reqId, mesh: payload }, collectTransfers(payload));
      });
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  post({ type: 'detailDone', reqId });
}

async function handleOpenModels(
  buffers: ArrayBuffer[],
  reqId: string,
  coordinateToOrigin = true,
  sourceFileIds: string[] = [],
) {
  await resetModels();
  await ensureApi();
  sharedRenderOrigin = null;
  useSharedRenderOrigin = !coordinateToOrigin;
  for (const [index, buffer] of buffers.entries()) {
    await handleOpenModelBuffer(buffer, reqId, coordinateToOrigin, sourceFileIds[index]);
  }
}

function contextForRenderId(renderId: number): ModelContext | undefined {
  return modelContexts.find((context) => context.expressIdByRenderId.has(renderId));
}

function resolveRenderIds(
  expressIds: number[],
  globalIds?: (string | null)[],
  sourceFileIds?: (string | null)[],
): number[] {
  const resolved: number[] = [];
  const seen = new Set<number>();
  const globals = globalIds ?? [];
  expressIds.forEach((expressId, index) => {
    const globalId = globals[index];
    const sourceFileId = sourceFileIds?.[index] ?? undefined;
    let renderId: number | undefined;
    const sourceContexts = sourceFileId
      ? modelContexts.filter((context) => context.sourceFileId === sourceFileId)
      : [];
    // Si el backend conserva una referencia antigua al archivo, no dejar la
    // selección vacía: el GUID sigue siendo una clave válida y, como último
    // respaldo, el express_id puede resolverse en los contextos cargados.
    const contexts = sourceContexts.length > 0 ? sourceContexts : modelContexts;
    if (globalId) {
      for (const context of contexts) {
        renderId = context.renderIdByGlobalId.get(globalId);
        if (renderId !== undefined) break;
      }
    }
    const rawIdsByContext = new Map<ModelContext, number[]>();
    for (const context of contexts) {
      const rawIds = [expressId];
      const queue = [expressId];
      const visited = new Set<number>();
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (visited.has(current)) continue;
        visited.add(current);
        for (const child of context.decomposedByExpressId.get(current) ?? []) {
          if (!rawIds.includes(child)) rawIds.push(child);
          if (!visited.has(child)) queue.push(child);
        }
      }
      rawIdsByContext.set(context, rawIds);
    }

    // Un IfcStair padre puede no tener geometría ni renderId propio. En ese
    // caso resolvemos sus hijos descompuestos para que el federado seleccione
    // exactamente la misma escalera visible que el IFC individual.
    for (const context of contexts) {
      for (const rawId of rawIdsByContext.get(context) ?? []) {
        const candidate = context.renderIdByExpressId.get(rawId);
        if (candidate !== undefined && !seen.has(candidate)) {
          seen.add(candidate);
          resolved.push(candidate);
        }
      }
    }
  });
  return resolved;
}

async function handleIndexAllParameters(reqId: string) {
  const paramIndex: any[] = [];

  let count = 0;
  for (const context of modelContexts) {
    const sourceModelID = context.modelID;
    const relIds = api!.GetLineIDsWithType(sourceModelID, WebIFC.IFCRELDEFINESBYPROPERTIES);
    const elementToPsets = new Map<number, any[]>();

    for (const relId of relIds) {
      try {
        const rel = api!.GetLine(sourceModelID, relId);
        const relatedObjects = rel.RelatedObjects || [];
        const psetRef = rel.RelatingPropertyDefinition;
        const psetId = psetRef?.value ?? psetRef;
        if (typeof psetId !== 'number') continue;
        const psetLine = api!.GetLine(sourceModelID, psetId);

        for (const objRef of relatedObjects) {
          const expressId = objRef?.value ?? objRef;
          if (typeof expressId !== 'number') continue;
          if (!elementToPsets.has(expressId)) elementToPsets.set(expressId, []);
          elementToPsets.get(expressId)!.push(psetLine);
        }
      } catch { /* sigue */ }
    }

    for (const [expressId, psets] of elementToPsets) {
      try {
        const renderId = context.renderIdByExpressId.get(expressId);
        if (renderId === undefined) continue;
        const line = api!.GetLine(sourceModelID, expressId);
        const elementName = line.Name?.value || `#${expressId}`;
        const typeCode = api!.GetLineType(sourceModelID, expressId);
        const typeName = getIfcTypeName(api!, typeCode);
        const globalId = line.GlobalId?.value || '';

        // También indexamos Name/Tag. Los elementos sin Psets (por ejemplo un
        // IfcStair padre) deben seguir siendo seleccionables desde metrados.
        paramIndex.push({
          expressId: renderId, globalId, elementName, typeName,
          category: 'Identificación', paramName: 'Name', paramValue: String(elementName),
        });
        const tagValue = line.Tag?.value;
        if (tagValue !== undefined && tagValue !== null && String(tagValue).trim() !== '') {
          paramIndex.push({
            expressId: renderId, globalId, elementName, typeName,
            category: 'Identificación', paramName: 'Tag', paramValue: String(tagValue),
          });
        }

        for (const pset of psets) {
          const category = pset.Name?.value ?? 'General';
          for (const propRef of pset.HasProperties || []) {
            try {
              let propLine: any = propRef;
              if (propRef?.Name === undefined && propRef?.NominalValue === undefined) {
                const propId = typeof propRef === 'number' ? propRef : propRef?.value;
                if (typeof propId === 'number') propLine = api!.GetLine(sourceModelID, propId);
                else continue;
              }
              const paramName = propLine.Name?.value ?? 'Propiedad';
              const rawValue = propLine.NominalValue?.value ?? propLine.NominalValue ?? '';
              paramIndex.push({ expressId: renderId, globalId, elementName, typeName, category, paramName, paramValue: String(rawValue) });
            } catch { /* sigue */ }
          }
        }
      } catch { /* sigue */ }

      count++;
      if (count % 50 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }

  post({ type: 'paramIndexReady', reqId, paramIndex });
}

async function handleGetEntityDetails(renderId: number, reqId: string) {
  if (entityCache.has(renderId)) {
    post({ type: 'entityDetails', reqId, expressId: renderId, result: entityCache.get(renderId) });
    return;
  }

  try {
    const context = contextForRenderId(renderId);
    if (!context) throw new Error(`No se encontró el elemento interno ${renderId}.`);
    const expressId = context.expressIdByRenderId.get(renderId);
    if (expressId === undefined) throw new Error(`No se encontró el ExpressID para ${renderId}.`);
    const sourceModelID = context.modelID;
    const line = api!.GetLine(sourceModelID, expressId, true);
    let typeName = '';
    try {
      const typeCode = api!.GetLineType(sourceModelID, expressId);
      typeName = getIfcTypeName(api!, typeCode);
    } catch { /* vacío */ }

    let propertySets: any[] = [];
    try {
      const psetLines = (await api!.properties?.getPropertySets?.(sourceModelID, expressId, true)) ?? [];
      const typePsetLines: any[] = [];
      const typeAttributeProperties: { name: string; value: any }[] = [];
      const typeAttributeNames = new Set<string>();
      const refId = (ref: any): number | null => {
        const value = typeof ref === 'number' ? ref : ref?.value ?? ref;
        return typeof value === 'number' ? value : null;
      };

      // Los parámetros de tipo no están en IsDefinedBy del elemento. Se
      // encuentran en IfcRelDefinesByType -> RelatingType -> HasPropertySets.
      for (const relationRef of line.IsTypedBy || []) {
        try {
          const relationId = refId(relationRef);
          const relationLine = relationId ? api!.GetLine(sourceModelID, relationId, true) : relationRef;
          const typeId = refId(relationLine?.RelatingType);
          const typeLine = typeId ? api!.GetLine(sourceModelID, typeId, true) : relationLine?.RelatingType;
          const typeGuid = typeLine?.GlobalId?.value ?? typeLine?.GlobalId;
          if (typeGuid && !typeAttributeNames.has('Tipo IfcGUID')) {
            typeAttributeProperties.push({ name: 'Tipo IfcGUID', value: typeGuid });
            typeAttributeNames.add('Tipo IfcGUID');
          }
          for (const [name, rawValue] of Object.entries(typeLine ?? {})) {
            if (['GlobalId', 'OwnerHistory', 'HasPropertySets', 'ObjectTypeOf', 'type'].includes(name) || typeAttributeNames.has(name)) continue;
            const value = (rawValue && typeof rawValue === 'object' && 'value' in rawValue)
              ? (rawValue as any).value
              : rawValue;
            if (value === null || value === undefined || typeof value === 'object') continue;
            typeAttributeProperties.push({ name, value });
            typeAttributeNames.add(name);
          }
          for (const psetRef of typeLine?.HasPropertySets || []) {
            const psetId = refId(psetRef);
            if (psetId) typePsetLines.push(api!.GetLine(sourceModelID, psetId, true));
          }
        } catch { /* algunos IFC no exponen el tipo completo */ }
      }

      const toPropertySetView = (pset: any, scope: 'instance' | 'type') => {
        const properties = (pset.HasProperties || []).map((propRef: any) => {
          try {
            let propLine: any = propRef;
            if (propRef?.Name === undefined && propRef?.NominalValue === undefined) {
              const propId = refId(propRef);
              if (propId) propLine = api!.GetLine(sourceModelID, propId);
            }
            return { name: propLine.Name?.value ?? 'Propiedad', value: propLine.NominalValue?.value ?? propLine.NominalValue ?? '' };
          } catch { return { name: 'Propiedad', value: '(no disponible)' }; }
        });
        const quantities = (pset.Quantities || []).map((quantityRef: any) => {
          try {
            let quantityLine: any = quantityRef;
            if (quantityRef?.Name === undefined) {
              const quantityId = refId(quantityRef);
              if (quantityId) quantityLine = api!.GetLine(sourceModelID, quantityId, true);
            }
            const valueField = ['LengthValue', 'AreaValue', 'VolumeValue', 'CountValue', 'WeightValue', 'TimeValue', 'NumberValue']
              .find((field) => quantityLine?.[field] !== undefined && quantityLine?.[field] !== null);
            const rawValue = valueField ? quantityLine[valueField] : quantityLine?.Value;
            return { name: quantityLine.Name?.value ?? 'Cantidad', value: rawValue?.value ?? rawValue ?? '' };
          } catch { return { name: 'Cantidad', value: '(no disponible)' }; }
        });
        return {
          name: pset.Name?.value ?? 'PropertySet',
          scope,
          properties: [...properties, ...quantities],
        };
      };

      propertySets = [
        ...psetLines.map((pset: any) => toPropertySetView(pset, 'instance')),
        ...(typeAttributeProperties.length > 0 ? [{ name: 'Datos de Tipo', scope: 'type', properties: typeAttributeProperties }] : []),
        ...typePsetLines.map((pset: any) => toPropertySetView(pset, 'type')),
      ];
    } catch { /* vacío */ }

    let ownerHistory: any = null;
    try {
      const ownerHistoryRef = line.OwnerHistory;
      const ownerHistoryId = ownerHistoryRef?.value ?? ownerHistoryRef;
      if (typeof ownerHistoryId === 'number') {
        const ohLine = api!.GetLine(sourceModelID, ownerHistoryId, true);
        const creationTimestamp = ohLine.CreationDate?.value;
        const creationDate = creationTimestamp ? new Date(creationTimestamp * 1000).toLocaleDateString() : '';
        let owningUser = '';
        try {
          const userRef = ohLine.OwningUser?.value ?? ohLine.OwningUser;
          if (typeof userRef === 'number') {
              const userLine = api!.GetLine(sourceModelID, userRef, true);
            const personRef = userLine.ThePerson?.value ?? userLine.ThePerson;
            if (typeof personRef === 'number') {
              const personLine = api!.GetLine(sourceModelID, personRef, true);
              owningUser = [personLine.GivenName?.value, personLine.FamilyName?.value].filter(Boolean).join(' ');
            }
          }
        } catch { /* vacío */ }
        let owningApplication = '';
        try {
          const appRef = ohLine.OwningApplication?.value ?? ohLine.OwningApplication;
          if (typeof appRef === 'number') {
            const appLine = api!.GetLine(sourceModelID, appRef, true);
            owningApplication = appLine.ApplicationFullName?.value ?? '';
          }
        } catch { /* vacío */ }
        const lastModifiedTimestamp = ohLine.LastModifiedDate?.value;
        const lastModifiedDate = lastModifiedTimestamp ? new Date(lastModifiedTimestamp * 1000).toLocaleDateString() : '';
        let lastModifyingUser = '';
        try {
          const userRef = ohLine.LastModifyingUser?.value ?? ohLine.LastModifyingUser;
          if (typeof userRef === 'number') {
              const userLine = api!.GetLine(sourceModelID, userRef, true);
            const personRef = userLine.ThePerson?.value ?? userLine.ThePerson;
            if (typeof personRef === 'number') {
              const personLine = api!.GetLine(sourceModelID, personRef, true);
              lastModifyingUser = [personLine.GivenName?.value, personLine.FamilyName?.value].filter(Boolean).join(' ');
            }
          }
        } catch { /* vacío */ }
        let lastModifyingApplication = '';
        try {
          const appRef = ohLine.LastModifyingApplication?.value ?? ohLine.LastModifyingApplication;
          if (typeof appRef === 'number') {
            const appLine = api!.GetLine(sourceModelID, appRef, true);
            lastModifyingApplication = appLine.ApplicationFullName?.value ?? '';
          }
        } catch { /* vacío */ }
        ownerHistory = {
          creationDate,
          owningUser,
          owningApplication,
          changeAction: ohLine.ChangeAction?.value ?? '',
          lastModifiedDate,
          lastModifyingUser,
          lastModifyingApplication,
          state: ohLine.State?.value ?? '',
        };
      }
    } catch { /* vacío */ }

    let materials: string[] = [];
    try {
      const matResult = await api!.properties?.getMaterialsProperties?.(sourceModelID, expressId, true);
      materials = (matResult ?? []).map((m: any) => m.Name?.value ?? m.Material?.Name?.value).filter(Boolean);
    } catch { /* vacío */ }

    const result = {
      name: line.Name?.value || `#${expressId}`,
      globalId: line.GlobalId?.value || '',
      description: line.Description?.value || '',
      objectType: line.ObjectType?.value || '',
      tag: line.Tag?.value || '',
      type: typeName,
      propertySets,
      ownerHistory,
      materials,
    };

    entityCache.set(renderId, result);
    post({ type: 'entityDetails', reqId, expressId: renderId, result });
  } catch (err) {
    post({ type: 'entityDetailsError', reqId, error: String(err) });
  }
}

function handleBuildGuidMap(reqId: string) {
  const map = new Map<string, number>();
  for (const context of modelContexts) {
    context.renderIdByGlobalId.forEach((renderId, guid) => map.set(guid, renderId));
  }
  post({ type: 'guidMapReady', reqId, map });
}

function handleCheckLineExists(expressId: number, reqId: string) {
  const exists = resolveRenderIds([expressId]).length > 0;
  post({ type: 'lineExistsResult', reqId, exists });
}

function handleResolveElementIds(
  expressIds: number[],
  globalIds: (string | null)[] | undefined,
  sourceFileIds: (string | null)[] | undefined,
  reqId: string,
) {
  post({
    type: 'resolvedElementIds',
    reqId,
    renderIds: resolveRenderIds(expressIds, globalIds, sourceFileIds),
  });
}

self.onmessage = async (e: MessageEvent) => {
  const { cmd, reqId } = e.data;
  try {
                 if (cmd === 'openModel') {
                   await resetModels();
                   api = null;
                   sharedRenderOrigin = null;
                   useSharedRenderOrigin = false;
                   await handleOpenModelBuffer(e.data.buffer, reqId);
                 }
                 else if (cmd === 'openModels') await handleOpenModels(
                   e.data.buffers,
                   reqId,
                   e.data.coordinateToOrigin,
                   e.data.sourceFileIds,
                 );
    else if (cmd === 'getEntityDetails') await handleGetEntityDetails(e.data.expressId, reqId);
    else if (cmd === 'indexAllParams') await handleIndexAllParameters(reqId);
    else if (cmd === 'buildGuidMap') handleBuildGuidMap(reqId);
    else if (cmd === 'checkLineExists') handleCheckLineExists(e.data.expressId, reqId);
                 else if (cmd === 'resolveElementIds') handleResolveElementIds(
                   e.data.expressIds,
                   e.data.globalIds,
                   e.data.sourceFileIds,
                   reqId,
                 );
  } catch (err) {
    post({ type: 'fatalError', reqId, error: String(err) });
  }
};
