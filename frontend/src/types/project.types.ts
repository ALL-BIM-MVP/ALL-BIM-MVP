// src/types/project.types.ts

export type ProjectScope = 'mine' | 'owner' | 'member';

export interface CoverImage {
  name: string;
  mime_type: string;
  url: string;
}

export type ModuleCode = 'metrados' | 'almacen' | 'produccion' | 'costos' | 'planos' | 'estandar';


export interface ProjectSpecialtySummary {
  specialty_code: string;
  specialty_name: string;
  count: number;
}

export interface ProjectFilesSummary {
  file_type: string;
  count: number;
}

export interface Project {
  project_id: number;
  name: string;
  location: string;
  description: string;
  start_date: string;
  end_date: string;
  estado: string;
  hasIFC: boolean;
  scope: ProjectScope;
  created_at?: string;
  owner?: {
    user_id: number;
    user_name: string;
    user_last_name: string | null;
  };
  client: string | null;
  contractor: string | null;
  cover_image: CoverImage;
  specialties_summary?: ProjectSpecialtySummary[];
  files_summary?: ProjectFilesSummary[];
}

export interface ProjectFileUploader {
  user_id: number;
  user_name: string;
  user_last_name: string | null;
  user_email: string;
}

export interface ProjectFile {
  file_id: string;
  project_id: number;
  file_type: string;
  name: string;
  file_size: string;
  checksum: string;
  mime_type: string;
  uploaded_at: string;
  uploaded_by: ProjectFileUploader;
  processed?: boolean;
  ifc_document_id?: string | null;
  ifc_document_name?: string | null;
  version_number?: number | null;
  is_current?: boolean | null;
  specialty_code?: string | null;
  specialty_name?: string | null;
  module_code?: ModuleCode;
}

export interface IFCFile {
  id: number;
  name: string;
  size: number;
  uploadDate: string;
}

export interface NewProjectData {
  name: string;
  location: string;
  startDate: string;
  endDate: string;
  description: string;
  client?: string | null;
  contractor?: string | null;
}

export type TabType = 'inicio' | 'archivos' | 'colaboradores' | 'visor3d' | 'modulos' | 'almacen' | 'produccion' | 'costos' | 'planos' | 'estandar';

// Conteos de contenido de Almacén de un proyecto (para vaciarlo antes de eliminarlo).
export interface AlmacenSummary {
  warehouses: number;
  racks: number;
  bins: number;
  products: number;
  goods_receipts: number;
  goods_issues: number;
  inventory_movements: number;
  is_empty: boolean;
}
