import React from 'react';
import { BookOpen, Construction } from 'lucide-react';

interface EstandarBimTabProps {
  projectId: number;
}

/**
 * Pantalla inicial del módulo Estándar BIM.
 * Las funciones de configuración y validación se incorporarán en una siguiente etapa.
 */
const EstandarBimTab: React.FC<EstandarBimTabProps> = ({ projectId }) => {
  return (
    <main className="h-full overflow-auto bg-slate-50">
      <div className="mx-auto max-w-7xl px-8 py-8">
        <div className="mb-8 flex items-start gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-200">
            <BookOpen size={26} />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-700">Gestión BIM</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">Estándar BIM</h1>
            <p className="mt-1 text-sm text-slate-500">Módulo del proyecto #{projectId}</p>
          </div>
        </div>

        <section className="rounded-2xl border border-slate-200 bg-white p-10 shadow-sm">
          <div className="mx-auto flex max-w-xl flex-col items-center text-center">
            <Construction size={42} className="text-sky-600" />
            <h2 className="mt-4 text-lg font-semibold text-slate-800">Estándar BIM</h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              Este módulo ya está disponible en el proyecto. Sus herramientas de configuración,
              validación y seguimiento se habilitarán progresivamente.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
};

export default EstandarBimTab;
