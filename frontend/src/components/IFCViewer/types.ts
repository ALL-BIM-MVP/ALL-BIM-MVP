export interface PropertySetView {
  name: string;
  properties: { name: string; value: any }[];
  scope?: 'instance' | 'type';
}

export interface SelectedEntity {
  expressId: number;
  name: string;
  globalId: string;
  description: string;
  type: string;
  propertySets: PropertySetView[];
  discipline: string;
  volume: number | null;
  area: number | null;
  objectType: string;
  tag: string;
  ownerHistory: {
    creationDate: string;
    owningUser: string;
    owningApplication: string;
    changeAction?: string;
    lastModifiedDate?: string;
    lastModifyingUser?: string;
    lastModifyingApplication?: string;
    state?: string;
  } | null;
  materials: string[];
  loadingDetails: boolean;
}

export interface TypeGroup {
  type: string;
  ids: number[];
}


export type LevelGroup = TypeGroup;

export type ViewPreset =
  | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'
  | 'top-front' | 'top-back' | 'top-left' | 'top-right'
  | 'bottom-front' | 'bottom-back' | 'bottom-left' | 'bottom-right'
  | 'front-left' | 'front-right' | 'back-left' | 'back-right'
  | 'top-front-right' | 'top-front-left' | 'top-back-right' | 'top-back-left'
  | 'bottom-front-right' | 'bottom-front-left' | 'bottom-back-right' | 'bottom-back-left';

export interface MeasurePoint {
  x: number;
  y: number;
  z: number;
  screen: { x: number; y: number } | null;
  snapped?: boolean;
  snapType?: 'vertex' | 'edge' | 'face' | 'face_center' | 'none';
}

export interface ModelBounds {
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
}
