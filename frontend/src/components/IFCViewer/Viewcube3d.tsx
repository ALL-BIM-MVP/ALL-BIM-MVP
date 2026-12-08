import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ViewPreset } from './hooks/useIfcModel';

interface ViewCube3DProps {
  onSelect: (preset: ViewPreset) => void;
  onOrbit?: (deltaX: number, deltaY: number) => void;
  getCameraRotation?: () => { x: number; y: number } | null;
  // Posición en pantalla donde debe aparecer el cubo (ya que al usar portal,
  // ya no se posiciona relativo al visor con "absolute top-3 right-3").
  anchorRef?: React.RefObject<HTMLElement | null>;
  rightOffset?: number;
  
  visible?: boolean;
}

// El ViewCube de Revit mantiene seis caras cuadradas y simétricas. El bisel
// se representa con un panel interior, no recortando las esquinas de la cara:
// así la silueta sigue siendo un cubo perfecto en cualquier orientación.
const SIZE = 52;
const HALF = SIZE / 2;
const PANEL_INSET = 4;
const WIDGET_SIZE = 110;

type FaceDir = 'front' | 'back' | 'right' | 'left' | 'top' | 'bottom';

interface FaceDef {
  preset: ViewPreset;
  label: string;
  transform: string;
  dir: FaceDir;
}

const FACES: FaceDef[] = [
  // Etiquetas observadas en la interfaz española de Revit/ViewCube.
  { preset: 'front', label: 'FRONTAL', transform: `rotateY(0deg) translateZ(${HALF}px)`, dir: 'front' },
  { preset: 'back', label: 'ATRÁS', transform: `rotateY(180deg) translateZ(${HALF}px)`, dir: 'back' },
  { preset: 'right', label: 'DERECHA', transform: `rotateY(90deg) translateZ(${HALF}px)`, dir: 'right' },
  { preset: 'left', label: 'IZQUIERDA', transform: `rotateY(-90deg) translateZ(${HALF}px)`, dir: 'left' },
  { preset: 'top', label: 'SUPERIOR', transform: `rotateX(90deg) translateZ(${HALF}px)`, dir: 'top' },
  { preset: 'bottom', label: 'INFERIOR', transform: `rotateX(-90deg) translateZ(${HALF}px)`, dir: 'bottom' },
];

type ZonePosition = 'top' | 'right' | 'bottom' | 'left';
type CornerPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

interface EdgeZone {
  preset: ViewPreset;
  position: ZonePosition;
}

interface CornerZone {
  preset: ViewPreset;
  position: CornerPosition;
}

interface CornerTarget {
  preset: ViewPreset;
  sx: 1 | -1;
  sy: 1 | -1;
  sz: 1 | -1;
}

// Objetivos transparentes colocados en los vértices reales del cubo. Las
// zonas dentro de cada cara sirven para hover, pero estos objetivos tienen
// prioridad para que el clic sobre el punto de unión de tres caras seleccione
// exactamente esa esquina.
const CORNER_TARGETS: CornerTarget[] = [
  { preset: 'top-front-right', sx: 1, sy: -1, sz: 1 },
  { preset: 'top-front-left', sx: -1, sy: -1, sz: 1 },
  { preset: 'top-back-right', sx: 1, sy: -1, sz: -1 },
  { preset: 'top-back-left', sx: -1, sy: -1, sz: -1 },
  { preset: 'bottom-front-right', sx: 1, sy: 1, sz: 1 },
  { preset: 'bottom-front-left', sx: -1, sy: 1, sz: 1 },
  { preset: 'bottom-back-right', sx: 1, sy: 1, sz: -1 },
  { preset: 'bottom-back-left', sx: -1, sy: 1, sz: -1 },
];

const CORNER_MARKER_SIZE = 8;
const CORNER_MARKER_HALF = CORNER_MARKER_SIZE / 2;

const getCornerMarkerTransforms = (corner: CornerTarget) => [
  corner.sx > 0
    ? `rotateY(90deg) translateZ(${CORNER_MARKER_HALF}px)`
    : `rotateY(-90deg) translateZ(${CORNER_MARKER_HALF}px)`,
  corner.sy < 0
    ? `rotateX(90deg) translateZ(${CORNER_MARKER_HALF}px)`
    : `rotateX(-90deg) translateZ(${CORNER_MARKER_HALF}px)`,
  corner.sz > 0
    ? `rotateY(0deg) translateZ(${CORNER_MARKER_HALF}px)`
    : `rotateY(180deg) translateZ(${CORNER_MARKER_HALF}px)`,
];

// Cada cara tiene cuatro zonas de arista. Son deliberadamente más anchas que
// el píxel geométrico del borde para que se puedan seleccionar como en Revit,
// incluso con un cubo pequeño o una pantalla táctil.
const EDGE_ZONES: Record<FaceDir, EdgeZone[]> = {
  front: [
    { preset: 'top-front', position: 'top' },
    { preset: 'front-right', position: 'right' },
    { preset: 'bottom-front', position: 'bottom' },
    { preset: 'front-left', position: 'left' },
  ],
  back: [
    { preset: 'top-back', position: 'top' },
    { preset: 'back-left', position: 'right' },
    { preset: 'bottom-back', position: 'bottom' },
    { preset: 'back-right', position: 'left' },
  ],
  right: [
    { preset: 'top-right', position: 'top' },
    { preset: 'front-right', position: 'right' },
    { preset: 'bottom-right', position: 'bottom' },
    { preset: 'back-right', position: 'left' },
  ],
  left: [
    { preset: 'top-left', position: 'top' },
    { preset: 'back-left', position: 'right' },
    { preset: 'bottom-left', position: 'bottom' },
    { preset: 'front-left', position: 'left' },
  ],
  top: [
    { preset: 'top-back', position: 'top' },
    { preset: 'top-right', position: 'right' },
    { preset: 'top-front', position: 'bottom' },
    { preset: 'top-left', position: 'left' },
  ],
  bottom: [
    { preset: 'bottom-back', position: 'top' },
    { preset: 'bottom-right', position: 'right' },
    { preset: 'bottom-front', position: 'bottom' },
    { preset: 'bottom-left', position: 'left' },
  ],
};

const CORNER_ZONES: Record<FaceDir, CornerZone[]> = {
  front: [
    { preset: 'top-front-left', position: 'top-left' },
    { preset: 'top-front-right', position: 'top-right' },
    { preset: 'bottom-front-left', position: 'bottom-left' },
    { preset: 'bottom-front-right', position: 'bottom-right' },
  ],
  back: [
    { preset: 'top-back-right', position: 'top-left' },
    { preset: 'top-back-left', position: 'top-right' },
    { preset: 'bottom-back-right', position: 'bottom-left' },
    { preset: 'bottom-back-left', position: 'bottom-right' },
  ],
  right: [
    { preset: 'top-back-right', position: 'top-left' },
    { preset: 'top-front-right', position: 'top-right' },
    { preset: 'bottom-back-right', position: 'bottom-left' },
    { preset: 'bottom-front-right', position: 'bottom-right' },
  ],
  left: [
    { preset: 'top-front-left', position: 'top-left' },
    { preset: 'top-back-left', position: 'top-right' },
    { preset: 'bottom-front-left', position: 'bottom-left' },
    { preset: 'bottom-back-left', position: 'bottom-right' },
  ],
  top: [
    { preset: 'top-back-left', position: 'top-left' },
    { preset: 'top-back-right', position: 'top-right' },
    { preset: 'top-front-left', position: 'bottom-left' },
    { preset: 'top-front-right', position: 'bottom-right' },
  ],
  bottom: [
    { preset: 'bottom-back-left', position: 'top-left' },
    { preset: 'bottom-back-right', position: 'top-right' },
    { preset: 'bottom-front-left', position: 'bottom-left' },
    { preset: 'bottom-front-right', position: 'bottom-right' },
  ],
};

const EDGE_ZONE_STYLES: Record<ZonePosition, React.CSSProperties> = {
  top: { top: 0, left: '17%', width: '66%', height: '30%' },
  right: { top: '17%', right: 0, width: '30%', height: '66%' },
  bottom: { bottom: 0, left: '17%', width: '66%', height: '30%' },
  left: { top: '17%', left: 0, width: '30%', height: '66%' },
};

// El área de clic es amplia, pero el indicador visible es una franja estrecha
// como la de Revit. Así se puede acertar la arista sin tapar la etiqueta.
const EDGE_MARKER_STYLES: Record<ZonePosition, React.CSSProperties> = {
  top: { top: '30%', left: '8%', width: '84%', height: '40%' },
  right: { top: '8%', right: '30%', width: '40%', height: '84%' },
  bottom: { bottom: '30%', left: '8%', width: '84%', height: '40%' },
  left: { top: '8%', left: '30%', width: '40%', height: '84%' },
};

const CORNER_ZONE_STYLES: Record<CornerPosition, React.CSSProperties> = {
  'top-left': { top: 0, left: 0 },
  'top-right': { top: 0, right: 0 },
  'bottom-left': { bottom: 0, left: 0 },
  'bottom-right': { bottom: 0, right: 0 },
};

const DEFAULT_ROTATION = { x: -30, y: -45 };

const VIEW_TARGETS: Record<ViewPreset, { x: number; y: number }> = {
  front: { x: -22, y: 0 },
  back: { x: -22, y: 180 },
  right: { x: -22, y: 90 },
  left: { x: -22, y: -90 },
  top: { x: -90, y: 0 },
  bottom: { x: 90, y: 0 },
  'top-front': { x: -45, y: 0 },
  'top-back': { x: -45, y: 180 },
  'top-right': { x: -45, y: 90 },
  'top-left': { x: -45, y: -90 },
  'bottom-front': { x: 45, y: 0 },
  'bottom-back': { x: 45, y: 180 },
  'bottom-right': { x: 45, y: 90 },
  'bottom-left': { x: 45, y: -90 },
  'front-right': { x: 0, y: 45 },
  'front-left': { x: 0, y: -45 },
  'back-right': { x: 0, y: 135 },
  'back-left': { x: 0, y: -135 },
  'top-front-right': { x: -35, y: 45 },
  'top-front-left': { x: -35, y: -45 },
  'top-back-right': { x: -35, y: 135 },
  'top-back-left': { x: -35, y: -135 },
  'bottom-front-right': { x: 35, y: 45 },
  'bottom-front-left': { x: 35, y: -45 },
  'bottom-back-right': { x: 35, y: 135 },
  'bottom-back-left': { x: 35, y: -135 },
};

// Margen desde el borde derecho del visor hasta el cubo. Subir este
// número mueve el cubo hacia la IZQUIERDA (más lejos del borde);
// bajarlo lo mueve hacia la DERECHA (más cerca del borde).
const RIGHT_MARGIN = 8;

// Margen desde el borde SUPERIOR del visor hasta el cubo. Bajar este
// número mueve el cubo hacia ARRIBA (más cerca del borde); subirlo lo
// mueve hacia ABAJO (más lejos del borde).
const TOP_MARGIN = -4;

const FACE_BEVEL_BACKGROUNDS: Partial<Record<ViewPreset, string>> = {
  front: 'linear-gradient(145deg, #ffffff 0%, #f4f7f9 52%, #e1e8ed 100%)',
  back: 'linear-gradient(145deg, #f5f8fa 0%, #e9eef2 54%, #d5dfe5 100%)',
  right: 'linear-gradient(145deg, #f2f6f8 0%, #e5ebef 52%, #d0dbe2 100%)',
  left: 'linear-gradient(145deg, #ffffff 0%, #f4f7f9 54%, #e0e8ed 100%)',
  top: 'linear-gradient(145deg, #ffffff 0%, #f7fafb 52%, #e6edf1 100%)',
  bottom: 'linear-gradient(145deg, #e9eef2 0%, #d7e0e6 52%, #c0ccd4 100%)',
};

const FACE_BACKGROUNDS: Partial<Record<ViewPreset, string>> = {
  front: 'linear-gradient(145deg, #fbfdfe 0%, #eef3f6 100%)',
  back: 'linear-gradient(145deg, #f2f6f8 0%, #e4ebef 100%)',
  right: 'linear-gradient(145deg, #eff4f7 0%, #dce5eb 100%)',
  left: 'linear-gradient(145deg, #fcfeff 0%, #edf3f6 100%)',
  top: 'linear-gradient(145deg, #ffffff 0%, #f1f5f7 100%)',
  bottom: 'linear-gradient(145deg, #e0e8ed 0%, #ccd7de 100%)',
};

const ViewCube3D: React.FC<ViewCube3DProps> = ({
  onSelect,
  onOrbit,
  getCameraRotation,
  anchorRef,
  rightOffset = 0,
  visible = true,
}) => {
  const [rotation, setRotation] = useState(DEFAULT_ROTATION);
  const [hoveredFace, setHoveredFace] = useState<ViewPreset | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<ViewPreset | null>(null);
  const [hoveredCorner, setHoveredCorner] = useState<ViewPreset | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [screenPos, setScreenPos] = useState<{ top: number; left: number } | null>(null);

  const draggingRef = useRef(false);
  const movedRef = useRef(false);
  const lastPosRef = useRef({ x: 0, y: 0 });

  // Calcula la posición en pantalla del widget, siguiendo la esquina superior
  // derecha del contenedor ancla (o de la ventana, si no hay anchorRef).
  // rightOffset corre el cubo hacia la izquierda para no quedar tapado por
  // un panel superpuesto — se recalcula cada vez que cambia (panel se abre,
  // cierra, o se arrastra su ancho), así el cubo lo sigue en vivo.
  useEffect(() => {
    const updatePosition = () => {
      if (anchorRef?.current) {
        const rect = anchorRef.current.getBoundingClientRect();
        setScreenPos({ top: rect.top + TOP_MARGIN, left: rect.right - WIDGET_SIZE - RIGHT_MARGIN - rightOffset });
      } else {
        setScreenPos({ top: TOP_MARGIN, left: window.innerWidth - WIDGET_SIZE - RIGHT_MARGIN - rightOffset });
      }
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [anchorRef, rightOffset]);

  // El cubo refleja la cámara real, incluidos los presets animados y la
  // órbita hecha sobre el canvas. Se usa un RAF ligero para no acoplar el
  // render del visor IFC al estado React del resto de la pantalla.
  useEffect(() => {
    if (!getCameraRotation) return;
    let rafId = 0;
    let lastRotation = DEFAULT_ROTATION;

    const syncRotation = () => {
      const nextRotation = getCameraRotation();
      if (
        nextRotation &&
        (Math.abs(nextRotation.x - lastRotation.x) > 0.05 ||
          Math.abs(nextRotation.y - lastRotation.y) > 0.05)
      ) {
        lastRotation = nextRotation;
        setRotation(nextRotation);
      }
      rafId = requestAnimationFrame(syncRotation);
    };

    syncRotation();
    return () => cancelAnimationFrame(rafId);
  }, [getCameraRotation]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setHoveredCorner(null);
    draggingRef.current = true;
    movedRef.current = false;
    lastPosRef.current = { x: e.clientX, y: e.clientY };
    setIsDragging(true);
  }, []);

  useEffect(() => {
    const handleWindowMouseMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const dx = e.clientX - lastPosRef.current.x;
      const dy = e.clientY - lastPosRef.current.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) movedRef.current = true;
      lastPosRef.current = { x: e.clientX, y: e.clientY };

      setRotation(prev => ({
        x: Math.max(-90, Math.min(90, prev.x - dy * 1.2)),
        y: prev.y + dx * 1.2,
      }));
      onOrbit?.(dx, dy);
    };

    const handleWindowMouseUp = () => {
      draggingRef.current = false;
      setIsDragging(false);
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [onOrbit]);

  const handleFaceClick = useCallback(
    (preset: ViewPreset) => {
      if (movedRef.current) return;
      // El marcador azul es solo una ayuda de hover. Después de ejecutar
      // la vista no debe quedar una esquina fijada visualmente.
      setHoveredFace(null);
      setHoveredEdge(null);
      setHoveredCorner(null);
      onSelect(preset);
      setRotation(VIEW_TARGETS[preset]);
    },
    [onSelect]
  );

  if (!screenPos) return null;

  const cubeContent = (
    <div
      className="fixed select-none"
      style={{
        top: screenPos.top,
        left: screenPos.left,
        width: WIDGET_SIZE,
        height: WIDGET_SIZE,
        perspective: '520px',
        zIndex: 9999, // por encima de todo, ya que vive en document.body
        pointerEvents: visible ? 'auto' : 'none',
        display: visible ? 'block' : 'none',
      }}
      title="Arrastrá para rotar la vista · Click en una cara para encuadrar"
    >
      <div
        onMouseDown={handleMouseDown}
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: isDragging ? 'grabbing' : 'grab',
          filter: 'drop-shadow(0 4px 5px rgba(56, 71, 83, 0.18))',
        }}
      >
        <div
          style={{
            width: SIZE,
            height: SIZE,
            position: 'relative',
            transformStyle: 'preserve-3d',
            transform: `rotateX(${rotation.x}deg) rotateY(${rotation.y}deg)`,
            transition: isDragging ? 'none' : 'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {FACES.map((face) => {
            const isHovered = hoveredFace === face.preset;
            const edgeZones = EDGE_ZONES[face.dir];
            const cornerZones = CORNER_ZONES[face.dir];
            return (
              <div
                key={face.preset}
                style={{
                  position: 'absolute',
                  width: SIZE,
                  height: SIZE,
                  left: 0,
                  top: 0,
                  transform: face.transform,
                  background: isHovered
                    ? 'linear-gradient(145deg, #f9fdff 0%, #c9e1f1 48%, #9ebdd3 100%)'
                    : FACE_BEVEL_BACKGROUNDS[face.preset],
                  boxSizing: 'border-box',
                  // La cara exterior define la silueta; no dibujamos una línea
                  // interna para que cada plano se vea limpio como en Revit.
                  border: '1px solid rgba(82, 99, 112, 0.26)',
                  borderRadius: 2,
                  boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.72), inset 0 -2px 3px rgba(75, 91, 104, 0.12), 0 1px 3px rgba(52,66,78,0.14)',
                  cursor: 'pointer',
                  transition: 'background 0.15s ease',
                  backfaceVisibility: 'hidden',
                }}
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={`Vista ${face.label}`}
                  onMouseEnter={() => setHoveredFace(face.preset)}
                  onMouseLeave={() => setHoveredFace(null)}
                  onClick={() => handleFaceClick(face.preset)}
                  style={{
                    position: 'absolute',
                    left: PANEL_INSET,
                    top: PANEL_INSET,
                    width: SIZE - PANEL_INSET * 2,
                    height: SIZE - PANEL_INSET * 2,
                    boxSizing: 'border-box',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: 'none',
                    borderRadius: 0,
                    boxShadow: 'none',
                    background: isHovered
                      ? 'linear-gradient(145deg, #e8f5ff 0%, #c6e0f0 100%)'
                      : FACE_BACKGROUNDS[face.preset],
                    fontFamily: 'Arial, Helvetica, sans-serif',
                    fontSize: face.label.length > 8 ? 5.6 : face.label.length > 6 ? 6.1 : 6.8,
                    fontWeight: 400,
                    letterSpacing: '0.02em',
                    color: isHovered ? '#3f6076' : '#697782',
                    textShadow: '0 1px 0 rgba(255,255,255,0.98)',
                    pointerEvents: 'auto',
                    cursor: 'pointer',
                  }}
                >
                  {face.label}
                </div>
                {edgeZones.map((edge) => {
                  const isEdgeHovered = hoveredEdge === edge.preset;
                  return (
                    <div
                      key={`${face.preset}-${edge.position}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Vista de arista ${edge.preset}`}
                      title="Vista de arista"
                      onMouseEnter={() => setHoveredEdge(edge.preset)}
                      onMouseLeave={() => setHoveredEdge(null)}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleFaceClick(edge.preset);
                      }}
                      style={{
                        position: 'absolute',
                        zIndex: 3,
                        ...EDGE_ZONE_STYLES[edge.position],
                        background: 'transparent',
                        border: '1px solid transparent',
                        cursor: 'pointer',
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          ...EDGE_MARKER_STYLES[edge.position],
                          background: isEdgeHovered
                            ? 'linear-gradient(180deg, #70c2f4 0%, #2384cf 100%)'
                            : 'none',
                          border: isEdgeHovered ? '1px solid rgba(22, 112, 192, 0.92)' : '1px solid transparent',
                          boxShadow: isEdgeHovered ? 'inset 0 0 0 1px rgba(255,255,255,0.58), 0 1px 2px rgba(24, 93, 150, 0.22)' : 'none',
                          borderRadius: 1,
                          clipPath: 'polygon(7% 0%, 93% 0%, 100% 50%, 93% 100%, 7% 100%, 0% 50%)',
                          pointerEvents: 'none',
                        }}
                      />
                    </div>
                  );
                })}
                {cornerZones.map((corner) => {
                  return (
                    <div
                      key={`${face.preset}-${corner.position}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Vista de esquina ${corner.preset}`}
                      title="Vista de esquina"
                      onMouseEnter={() => setHoveredCorner(corner.preset)}
                      onMouseLeave={() => setHoveredCorner(null)}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleFaceClick(corner.preset);
                      }}
                      style={{
                        position: 'absolute',
                        zIndex: 4,
                        width: '30%',
                        height: '30%',
                        ...CORNER_ZONE_STYLES[corner.position],
                        background: 'transparent',
                        border: '1px solid transparent',
                        cursor: 'pointer',
                      }}
                    />
                  );
                })}
              </div>
            );
          })}
          {CORNER_TARGETS.map((corner) => {
            const isCornerHovered = hoveredCorner === corner.preset;
            const markerTransforms = getCornerMarkerTransforms(corner);
            return (
              <React.Fragment key={`target-${corner.preset}`}>
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={`Vista de esquina ${corner.preset}`}
                  title="Vista de esquina"
                  onMouseEnter={() => setHoveredCorner(corner.preset)}
                  onMouseLeave={() => setHoveredCorner(null)}
                  onClick={() => handleFaceClick(corner.preset)}
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    width: 16,
                    height: 16,
                    transformStyle: 'preserve-3d',
                    transform: `translate3d(${corner.sx * HALF}px, ${corner.sy * HALF}px, ${corner.sz * HALF}px) translate(-50%, -50%)`,
                    background: 'transparent',
                    cursor: 'pointer',
                    pointerEvents: 'auto',
                    zIndex: 20,
                  }}
                />
                {isCornerHovered && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      left: '50%',
                      top: '50%',
                      width: CORNER_MARKER_SIZE,
                      height: CORNER_MARKER_SIZE,
                      transformStyle: 'preserve-3d',
                      transform: `translate3d(${corner.sx * HALF}px, ${corner.sy * HALF}px, ${corner.sz * HALF}px) translate(-50%, -50%)`,
                      pointerEvents: 'none',
                      zIndex: 21,
                    }}
                  >
                    {markerTransforms.map((markerTransform, index) => (
                      <span
                        key={`${corner.preset}-marker-${index}`}
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: 0,
                          width: CORNER_MARKER_SIZE,
                          height: CORNER_MARKER_SIZE,
                          transform: markerTransform,
                          background: index === 1
                            ? 'linear-gradient(145deg, #b8e5ff 0%, #4aa9e5 100%)'
                            : 'linear-gradient(145deg, #9bdcff 0%, #2c94d5 100%)',
                          border: '1px solid rgba(22, 112, 192, 0.95)',
                          boxSizing: 'border-box',
                          borderRadius: 1,
                          boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.56)',
                          backfaceVisibility: 'hidden',
                        }}
                      />
                    ))}
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );

  return createPortal(cubeContent, document.body);
};

export default ViewCube3D;
