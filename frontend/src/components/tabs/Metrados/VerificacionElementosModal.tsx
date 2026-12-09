import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, X, Settings, ShieldCheck } from 'lucide-react';
import { getMyModuleAccess } from '../../../services/module.service';
import type { EstadoElementosData } from './verificacionElementos';
import { getRecuentoHeader, useVerificacionElementos } from './verificacionElementos';
import ElementoConjuntoConfigModal from './ElementoConjuntoConfigModal';

interface VerificacionElementosModalProps {
  projectId: number;
  estadoElementos?: EstadoElementosData | null;
  onClose: () => void;
  onConfigSaved?: () => void;
  onSelectInViewer?: (
    expressIds: number[],
    globalIds: (string | null)[],
    sourceFileIds: (string | null)[],
  ) => void;
  inline?: boolean;
}

const VerificacionElementosModal: React.FC<VerificacionElementosModalProps> = ({
  projectId,
  estadoElementos,
  onClose,
  onConfigSaved,
  onSelectInViewer,
  inline = false,
}) => {
  const verificacion = useVerificacionElementos(estadoElementos);
  const [expanded, setExpanded] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [canConfigure, setCanConfigure] = useState(false);
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);

  const handleRowSelect = (row: NonNullable<typeof verificacion>['filas'][number]) => {
    setSelectedRowKey(row.elemento_conjunto);
    const elements = row.elementos ?? [];
    if (elements.length === 0) return;
    onSelectInViewer?.(
      elements.map((element) => element.express_id),
      elements.map((element) => element.global_id),
      elements.map((element) => String(element.ifc_file_id)),
    );
  };

  useEffect(() => {
    let cancelled = false;
    getMyModuleAccess(projectId, 'metrados')
      .then((access) => {
        if (!cancelled) setCanConfigure(access.permissions.configure ?? false);
      })
      .catch(() => {
        if (!cancelled) setCanConfigure(false);
      });
    return () => { cancelled = true; };
  }, [projectId]);

  if (typeof document === 'undefined') return null;

  const content = (
    <div className={inline ? 'flex h-full w-full flex-col overflow-hidden bg-white' : 'fixed inset-0 z-[10200] flex items-start justify-center bg-slate-900/40 p-4 pt-16 backdrop-blur-[1px]'}>
      <div className={inline ? 'flex h-full w-full flex-col overflow-hidden bg-white' : 'flex max-h-[calc(100vh-5rem)] w-[min(1120px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl'}>
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[#0056b3]">
              <ShieldCheck size={17} />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-slate-800">Verificación de elementos</h2>
              <p className="text-[11px] text-slate-500">Revisión de repetidos y datos faltantes del proyecto</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setShowConfig(true)}
              title={canConfigure ? 'Configurar qué campos forman la clave' : 'Ver cómo está armada la clave'}
              className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-[#0056b3]"
            >
              <Settings size={13} />
              Configuración
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar verificación de elementos"
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-200 hover:text-slate-700"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {!verificacion ? (
          <div className="flex min-h-40 items-center justify-center px-6 py-10 text-center text-sm text-slate-500">
            Todavía no hay datos de verificación disponibles para este proyecto.
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col p-4">
            <div className="mb-3 grid flex-shrink-0 grid-cols-2 gap-2 md:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Recuento de repetidos</p>
                <p className="mt-1 text-xl font-bold text-slate-800">{verificacion.repetidos}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Recuento de observación</p>
                <p className="mt-1 text-xl font-bold text-slate-800">{verificacion.observacion}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Recuento de variaciones</p>
                <p className="mt-1 text-xl font-bold text-slate-400">—</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Recuento de nuevos elementos</p>
                <p className="mt-1 text-xl font-bold text-slate-400">—</p>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-slate-200">
              {onSelectInViewer && verificacion.filas.length > 0 && (
                <p className="border-b border-slate-200 bg-blue-50/60 px-3 py-1.5 text-[10px] text-[#0056b3]">
                  Haz clic en una fila para localizar sus elementos en el modelo 3D.
                </p>
              )}
              <table className="w-full min-w-[760px] table-fixed text-[11px]">
                <colgroup>
                  <col className="w-[27%]" />
                  <col className="w-[13%]" />
                  <col className="w-[23%]" />
                  <col className="w-[20%]" />
                  <col className="w-[17%]" />
                </colgroup>
                <thead className="text-slate-700">
                  <tr>
                    <th className="sticky top-0 z-20 border-r border-slate-200 bg-slate-100 px-2 py-2 text-left font-semibold">Modelo_{verificacion.campos_clave.join('_')}</th>
                    <th className="sticky top-0 z-20 border-r border-slate-200 bg-slate-100 px-2 py-2 text-center font-semibold">
                      <span className="block break-words text-[9px] font-bold text-slate-900">
                        {getRecuentoHeader(verificacion.campos_clave, verificacion.recuentoFormula)}
                      </span>
                    </th>
                    <th className="sticky top-0 z-20 border-r border-slate-200 bg-slate-100 px-2 py-2 text-center font-semibold">
                      <span className="block">Coherencia de datos en parámetros de seguimiento de obra y valorización</span>
                      <span className="mt-1 block break-words text-[9px] font-normal text-slate-500">
                        {verificacion.coherenciaFormula.length ? verificacion.coherenciaFormula.join('_') : 'Sin parámetros seleccionados'}
                      </span>
                    </th>
                    <th className="sticky top-0 z-20 border-r border-slate-200 bg-slate-100 px-2 py-2 text-center font-semibold">Variación semanal</th>
                    <th className="sticky top-0 z-20 bg-slate-100 px-2 py-2 text-left font-semibold">Comentario / Sustento</th>
                  </tr>
                </thead>
                <tbody>
                  {verificacion.filas.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="border-t border-slate-200 px-4 py-10 text-center text-xs text-slate-500">
                        No hay elementos evaluados para mostrar. Verifica que el archivo IFC haya terminado de procesarse.
                      </td>
                    </tr>
                  ) : (expanded ? verificacion.filas : verificacion.filas.slice(0, 5)).map((row, index) => (
                    <tr
                      key={`${row.elemento_conjunto}-${index}`}
                      onClick={() => handleRowSelect(row)}
                      title={onSelectInViewer ? 'Localizar en el modelo 3D' : undefined}
                      className={`cursor-pointer border-t border-slate-200 transition-colors ${
                        selectedRowKey === row.elemento_conjunto ? 'bg-blue-100/70' : 'bg-white hover:bg-blue-50/40'
                      }`}
                    >
                      <td className="border-r border-slate-200 px-2 py-2 text-slate-700">
                        <span className="break-words">{row.elemento_conjunto}</span>
                        {!!row.faltantes?.length && (
                          <span className="ml-1 inline-flex rounded border border-amber-200 bg-amber-50 px-1 py-0.5 text-[9px] font-semibold text-amber-700">
                            Falta: {row.faltantes.join(', ')}
                          </span>
                        )}
                      </td>
                      <td className="border-r border-slate-200 px-2 py-2 text-center text-slate-700">
                        <span className="block text-[11px] font-semibold text-slate-700">{row.recuento ?? row.repetidos ?? 1}</span>
                      </td>
                      <td className="border-r border-slate-200 px-2 py-2 text-left text-slate-700">
                        {row.coherencia && (
                          <>
                            <span className={`mt-1 inline-flex rounded border px-1 py-0.5 text-[9px] font-semibold ${
                              row.coherencia.estado === 'inconsistente'
                                ? 'border-red-200 bg-red-50 text-red-700'
                                : row.coherencia.estado === 'incompleto'
                                  ? 'border-amber-200 bg-amber-50 text-amber-700'
                                  : row.coherencia.estado === 'no_aplica'
                                    ? 'border-slate-200 bg-slate-50 text-slate-500'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            }`}>
                              {row.coherencia.estado === 'coherente' ? 'Ok' : row.coherencia.estado === 'no_aplica' ? 'No considerado' : row.coherencia.detalle[0] || 'Revisar'}
                            </span>
                            <span className="mt-1 block text-[10px] text-slate-500">
                              {row.coherencia.detalle.join(' · ')}
                            </span>
                          </>
                        )}
                      </td>
                      <td className="border-r border-slate-200 px-2 py-2 text-center text-slate-400">—</td>
                      <td className="px-2 py-2 text-slate-400">—</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {verificacion.filas.length > 5 && (
                <button
                  type="button"
                  onClick={() => setExpanded((value) => !value)}
                  className="flex w-full items-center justify-center gap-1 border-t border-slate-200 bg-slate-50 py-2 text-[11px] font-semibold text-[#0056b3] hover:bg-blue-50"
                >
                  {expanded ? <>Ver menos <ChevronUp size={13} /></> : <>Ver {verificacion.filas.length - 5} más <ChevronDown size={13} /></>}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {showConfig && (
        <ElementoConjuntoConfigModal
          projectId={projectId}
          readOnly={!canConfigure}
          onClose={() => setShowConfig(false)}
          onSaved={() => {
            setShowConfig(false);
            onConfigSaved?.();
          }}
        />
      )}
    </div>
  );

  return inline ? content : createPortal(content, document.body);
};

export default VerificacionElementosModal;
