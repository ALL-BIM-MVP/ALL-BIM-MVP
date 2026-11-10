import { api } from './api';

// La extracción de metrados abre y revisa cada IFC seleccionado. Costos BIM
// puede trabajar con varios IFC Federado y necesita más tiempo que una
// consulta normal de la API.
const COSTS_IFC_ELEMENTS_TIMEOUT_MS = 5 * 60_000;

export type CostsBudgetRow = string[];

export interface CostsBudget {
  budget_id: number;
  contract_code: string;
  version_number: number;
  rows: CostsBudgetRow[];
  created_by: number;
  created_at: string;
}

export interface CostsIfcElement {
  fileId: number;
  fileName: string;
  elementId: number | null;
  expressId: number;
  globalId: string;
  groupIndex: number;
  parameterPrefix: string;
  responsable: string | null;
  partida: string;
  descripcion: string;
  unidad: string | null;
  metrado: number;
  fechaInicio: string | null;
  fechaFin: string | null;
  protocolo: string | null;
  fechaAprobacion: string | null;
}

export interface CostsIfcDuplicate {
  globalId: string;
  fileIds: string[];
}

export interface CostsMetradoRule {
  ruleId?: number;
  partida: string;
  propertySet: string;
  propertyName: string;
}

export interface CostsPropertyCatalogEntry {
  propertySet: string;
  propertyNames: string[];
}

export interface CostsIfcFile {
  file_id: string;
  name: string;
  uploaded_at: string;
  ifc_document_id: string;
  version_number: number;
  is_current: boolean;
  specialty_code: string | null;
  specialty_name: string | null;
  has_cost_snapshot: boolean;
}

export interface CostsConsolidation {
  consolidation_id: number;
  contract_code: string;
  cutoff_date: string;
  budget_id: number;
  status: 'open' | 'closed';
  payload?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

export const listCostsBudgets = (projectId: number): Promise<CostsBudget[]> =>
  api.get(`/api/projects/${projectId}/costos/budgets`);

export const saveCostsBudget = (
  projectId: number,
  contractCode: string,
  rows: CostsBudgetRow[],
): Promise<CostsBudget> =>
  api.post(`/api/projects/${projectId}/costos/budgets`, {
    contract_code: contractCode,
    rows,
  });

export const listCostsIfcFiles = (projectId: number): Promise<CostsIfcFile[]> =>
  api.get(`/api/projects/${projectId}/costos/ifc-files`);

export const listCostsMetradoRules = (projectId: number): Promise<CostsMetradoRule[]> =>
  api.get(`/api/projects/${projectId}/costos/metrado-rules`);

export const saveCostsMetradoRules = (
  projectId: number,
  rules: CostsMetradoRule[],
): Promise<CostsMetradoRule[]> =>
  api.put(`/api/projects/${projectId}/costos/metrado-rules`, {
    rules: rules.map(({ partida, propertySet, propertyName }) => ({
      partida,
      property_set: propertySet,
      property_name: propertyName,
    })),
  });

export const getCostsIfcElements = (
  projectId: number,
  fileIds: number[],
): Promise<{
  elements: CostsIfcElement[];
  excludedDuplicates: CostsIfcDuplicate[];
  propertyCatalog: CostsPropertyCatalogEntry[];
}> =>
  api.get(
    `/api/projects/${projectId}/costos/ifc-elements?file_ids=${fileIds.join(',')}`,
    COSTS_IFC_ELEMENTS_TIMEOUT_MS,
  );

export const listCostsConsolidations = (projectId: number): Promise<CostsConsolidation[]> =>
  api.get(`/api/projects/${projectId}/costos/consolidaciones`);

export const getCostsConsolidation = (
  projectId: number,
  consolidationId: number,
): Promise<CostsConsolidation> =>
  api.get(`/api/projects/${projectId}/costos/consolidaciones/${consolidationId}`);

export const saveCostsConsolidation = (
  projectId: number,
  input: {
    contract_code: string;
    cutoff_date: string;
    budget_id: number;
    payload: Record<string, unknown>;
  },
): Promise<CostsConsolidation> =>
  api.post(`/api/projects/${projectId}/costos/consolidaciones`, input);

export const closeCostsConsolidation = (
  projectId: number,
  consolidationId: number,
): Promise<{ consolidation_id: number; status: 'closed' }> =>
  api.post(`/api/projects/${projectId}/costos/consolidaciones/${consolidationId}/close`, {});

export const reopenCostsConsolidation = (
  projectId: number,
  consolidationId: number,
  reason: string,
): Promise<{ consolidation_id: number; status: 'open' }> =>
  api.post(`/api/projects/${projectId}/costos/consolidaciones/${consolidationId}/reopen`, { reason });
