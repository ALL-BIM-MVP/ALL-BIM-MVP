import { api, BASE_URL } from './api';
import { Project, NewProjectData, ProjectScope, ProjectFile, AlmacenSummary, ModuleCode } from '../types/project.types';

export type PlanosFolder = string;

export interface PlanosFolderInfo {
  id: string;
  name: string;
  slug: string;
  source: 'all_bim' | 'acc_autodesk';
  parent_slug: string | null;
  is_default: boolean;
  plan_count: number;
}

export interface PlanosHighlight {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlanosDocument {
  file_id: string;
  project_id: number;
  name: string;
  file_size: string;
  uploaded_at: string;
  folder: PlanosFolder;
  folder_name: string;
  folder_source: 'all_bim' | 'acc_autodesk';
  zone: string | null;
  level: string | null;
  drawing_number: string | null;
  highlight: PlanosHighlight | null;
  uploaded_by: number;
}

export const projectService = {
  async getProjects(scope: ProjectScope = 'mine'): Promise<Project[]> {
    const response = await api.get(`/api/projects?scope=${scope}`);
    return response;
  },

  async createProject(projectData: NewProjectData): Promise<Project> {
    const newProject = {
      name: projectData.name,
      // "" (fecha vacía en el <input type="date">) no es lo mismo que
      // "sin fecha" para el backend — z.coerce.date() rechaza el
      // string vacío como fecha inválida, a diferencia de los demás
      // campos (texto plano, "" ahí sí es válido) — por eso solo las
      // fechas daban error al dejarlas en blanco, aunque ninguna de
      // las dos sea obligatoria.
      start_date: projectData.startDate || null,
      end_date: projectData.endDate || null,
      location: projectData.location,
      description: projectData.description,
      client: projectData.client ?? null,
      contractor: projectData.contractor ?? null,
    };

    const response = await api.post('/api/projects', newProject);
    return response;
  },

  async getProjectById(id: number): Promise<Project> {
    const response = await api.get(`/api/projects/${id}`);
    return response;
  },

  async deleteProject(id: number): Promise<void> {
    await api.delete(`/api/projects/${id}`);
  },

  // Conteos de Almacén del proyecto — hay que vaciarlo antes de poder eliminarlo.
  async getAlmacenSummary(projectId: number): Promise<AlmacenSummary> {
    return api.get(`/api/projects/${projectId}/almacen/summary`);
  },

  // Borra todo el contenido de Almacén del proyecto. Irreversible.
  async emptyAlmacenContent(projectId: number): Promise<Omit<AlmacenSummary, 'is_empty'>> {
    return api.delete(`/api/projects/${projectId}/almacen/content`);
  },

  async uploadIFC(projectId: number, file: File): Promise<Project> {
    const formData = new FormData();
    formData.append('ifcFile', file);
    const response = await api.postFormData(`/api/projects/${projectId}/ifc`, formData);
    return response;
  },

  async updateProject(id: number, data: Partial<NewProjectData>): Promise<Project> {
    const payload: Record<string, any> = {};
    if (data.name !== undefined) payload.name = data.name;
    if (data.startDate !== undefined) payload.start_date = data.startDate || null;
    if (data.endDate !== undefined) payload.end_date = data.endDate || null;
    if (data.location !== undefined) payload.location = data.location;
    if (data.description !== undefined) payload.description = data.description;
    if (data.client !== undefined) payload.client = data.client;
    if (data.contractor !== undefined) payload.contractor = data.contractor;

    const response = await api.patch(`/api/projects/${id}`, payload);
    return response;
  },

  async setCoverImage(projectId: number, file: File): Promise<Project['cover_image']> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.putFormData(`/api/projects/${projectId}/image`, formData);
    return response;
  },

  async deleteCoverImage(projectId: number): Promise<Project['cover_image']> {
    const response = await api.delete(`/api/projects/${projectId}/image`);
    return response;
  },

  // Fase 3: onlyCurrent=true reduce los IFC de la lista a solo la
  // versión vigente de cada documento (sin el param, se sigue viendo
  // TODO el historial — comportamiento de siempre, no rompe nada).
  async getProjectFiles(projectId: number, onlyCurrent?: boolean, moduleCode?: ModuleCode): Promise<ProjectFile[]> {
    const params = new URLSearchParams();
    if (onlyCurrent) params.set('only_current', 'true');
    if (moduleCode) params.set('module_code', moduleCode);
    const qs = params.toString();
    const response = await api.get(`/api/projects/${projectId}/files${qs ? `?${qs}` : ''}`);
    return response;
  },

  async deleteProjectFile(projectId: number, fileId: string | number): Promise<void> {
    await api.delete(`/api/projects/${projectId}/files/${fileId}`);
  },

  // module_code es obligatorio para el backend: dice a qué módulo pertenece este archivo.
  async uploadFile(projectId: number, file: File, moduleCode: ModuleCode): Promise<ProjectFile> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('module_code', moduleCode);
    const response = await api.postFormData(`/api/projects/${projectId}/files`, formData);
    return response;
  },

  async downloadFile(fileId: string | number, fileName: string): Promise<void> {
    const blob = await api.getBlob(`/api/files/${fileId}/content`);
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  },

  getThumbnailSrc(file: ProjectFile & { thumbnail_url?: string | null }): string | null {
    if (!file.thumbnail_url) return null;
    const path = file.thumbnail_url.startsWith('/api')
      ? file.thumbnail_url
      : `/api${file.thumbnail_url}`;
    return `${BASE_URL}${path}`;
  },

  async getFileContentBlob(fileId: string | number): Promise<Blob> {
    return api.getBlob(`/api/files/${fileId}/content`);
  },

  async getPlanosDocuments(projectId: number): Promise<PlanosDocument[]> {
    return api.get(`/api/projects/${projectId}/planos/files`);
  },

  async getPlanosFolders(projectId: number): Promise<PlanosFolderInfo[]> {
    return api.get(`/api/projects/${projectId}/planos/folders`);
  },

  async createPlanosFolder(
    projectId: number,
    name: string,
    source: 'all_bim' | 'acc_autodesk' = 'all_bim',
    parentId: string | null = null,
  ): Promise<PlanosFolderInfo> {
    return api.post(`/api/projects/${projectId}/planos/folders`, { name, source, parentId });
  },

  async deletePlanosFolder(projectId: number, folderId: string): Promise<void> {
    await api.delete(`/api/projects/${projectId}/planos/folders/${encodeURIComponent(folderId)}`);
  },

  async renamePlanosFolder(projectId: number, folderId: string, name: string): Promise<PlanosFolderInfo> {
    return api.patch(`/api/projects/${projectId}/planos/folders/${encodeURIComponent(folderId)}`, { name });
  },

  async uploadPlanosDocument(projectId: number, file: File, folder: PlanosFolder): Promise<PlanosDocument> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('folder', folder);
    return api.postFormData(`/api/projects/${projectId}/planos/files`, formData);
  },

  async savePlanosHighlight(
    projectId: number,
    fileId: string,
    highlight: PlanosHighlight | null,
  ): Promise<{ file_id: string; highlight: PlanosHighlight | null }> {
    return api.patch(`/api/projects/${projectId}/planos/files/${fileId}/highlight`, { highlight });
  },
};
