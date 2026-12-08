export const MODEL_DISCIPLINE_LABELS = [
  'Arquitectura',
  'Estructuras',
  'Mecánicas',
  'Sanitarias',
  'Comunicaciones',
  'Eléctricas',
  'Equipamiento',
  'Federado',
] as const;

export function getDisciplineFromType(typeName: string): string {
  const type = typeName.toUpperCase();
  if (type.includes('BEAM') || type.includes('COLUMN') || type.includes('SLAB') || type.includes('FOOTING') || type.includes('PILE') || type.includes('REBAR') || type.includes('STRUCTURAL') || type.includes('RAMP')) return 'Estructuras';
  if (type.includes('PIPE') || type.includes('SANITARY') || type.includes('FLOWSEGMENT') || type.includes('VALVE') || type.includes('FLOWTERMINAL')) return 'Sanitarias';
  if (type.includes('CABLE') || type.includes('ELECTRIC') || type.includes('OUTLET') || type.includes('LIGHT') || type.includes('SWITCHING')) return 'Eléctricas';
  if (type.includes('DUCT') || type.includes('AIRTERMINAL') || type.includes('FAN') || type.includes('CHILLER') || type.includes('BOILER')) return 'Mecánicas';
  if (type.includes('FURNISHING') || type.includes('EQUIPMENT') || type.includes('MEDICAL') || type.includes('SYSTEMFURNITURE')) return 'Equipamiento';
  if (type.includes('WALL') || type.includes('DOOR') || type.includes('WINDOW') || type.includes('ROOF') || type.includes('STAIR') || type.includes('RAILING') || type.includes('COVERING') || type.includes('CURTAIN')) return 'Arquitectura';
  return 'General';
}

/** Unknown IFC categories are kept under Federado until their type is mapped. */
export function getModelDisciplineFromType(typeName: string): typeof MODEL_DISCIPLINE_LABELS[number] {
  const discipline = getDisciplineFromType(typeName);
  return discipline === 'General' ? 'Federado' : discipline as typeof MODEL_DISCIPLINE_LABELS[number];
}
