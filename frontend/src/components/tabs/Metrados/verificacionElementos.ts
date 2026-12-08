import { useMemo } from 'react';
import type { ElementoConjuntoProblema, EstadoElementosResult } from '../../../services/ifcfiles.service';

export type EstadoElementosData = Pick<EstadoElementosResult, 'campos_clave' | 'filas' | 'resultados' | 'recuento_formula' | 'coherencia_formula'>;

export interface VerificacionElementosData {
  campos_clave: string[];
  recuentoFormula: string[];
  coherenciaFormula: string[];
  filas: ElementoConjuntoProblema[];
  repetidos: number;
  observacion: number;
}

export const getRecuentoHeader = (camposClave: string[], formula: string[]): string => {
  const hasIdElemento = camposClave.some((campo) => campo === 'ID elemento');
  const hasGuid = camposClave.some((campo) => campo === 'GUID');
  const partida = camposClave
    .map((campo) => campo.split('::').pop()?.trim() ?? campo.trim())
    .find((campo) => /^ALB[-_]PARTIDA\d*$/i.test(campo));

  const campos = [
    ...(hasIdElemento ? ['ID_elemento'] : []),
    ...(hasGuid ? ['GUID'] : []),
    ...(partida ? [partida] : []),
  ];

  if (campos.length > 0) return `Recuento de ${campos.join('_')}`;
  return `Recuento de ${formula.length ? formula.join('_') : 'Sin fórmula seleccionada'}`;
};

export function useVerificacionElementos(
  data: EstadoElementosData | null | undefined,
): VerificacionElementosData | null {
  return useMemo(() => {
    if (!data) return null;

    const filas = data.filas ?? data.resultados;

    return {
      campos_clave: data.campos_clave,
      recuentoFormula: data.recuento_formula,
      coherenciaFormula: data.coherencia_formula,
      filas,
      repetidos: filas.filter((row) => row.recuento > 1 || (row.repetidos ?? 0) > 1).length,
      observacion: filas.filter((row) =>
        row.recuento > 1
        || (row.faltantes?.length ?? 0) > 0
        || row.coherencia?.estado === 'incompleto'
        || row.coherencia?.estado === 'inconsistente'
      ).length,
    };
  }, [data]);
}
