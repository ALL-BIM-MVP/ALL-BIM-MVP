import { api } from './api';

export interface ProductionElement {
  elementId: number;
  expressId: number;
  globalId: string;
  groupIndex: number;
  parameterPrefix: string;
  partida: string;
  descripcion: string;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  source: 'ifc' | 'web';
}

export interface ProductionExecutionInput {
  elementId: number;
  globalId: string;
  groupIndex: number;
  parameterPrefix: string;
  fechaInicio: string;
  fechaFin: string;
}

export interface ProductionExecutionsResponse {
  elements: Array<{
    elementId: number;
    globalId: string;
    groupIndex: number;
    parametros: Record<string, string | null>;
  }>;
}

export const listPendingProductionElements = (ifcFileId: string): Promise<ProductionElement[]> =>
  api.get(`/api/ifc-files/${ifcFileId}/produccion/pending`);

export const saveProductionExecutions = (
  ifcFileId: string,
  elements: ProductionExecutionInput[],
): Promise<{ saved: number }> =>
  api.post(`/api/ifc-files/${ifcFileId}/produccion/executions`, { elements });

export const listProductionExecutions = (ifcFileId: string): Promise<ProductionExecutionsResponse> =>
  api.get(`/api/ifc-files/${ifcFileId}/produccion/executions`);
