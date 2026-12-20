import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Maximize2, Minus, Plus, Compass } from 'lucide-react';
import { PROJECT_META, SURVEY_POINTS } from '../cad/data';
import { localToWorld } from '../cad/geometry';
import { findOsnapPoint, segmentToSvgPath, type SnapResult } from '../cad/tools/autocad';
import { computeVrdPipeHydraulics } from '../cad/tools/covadis';
import type {
  ActiveToolId,
  BlockSymbolType,
  CadEntity,
  CadLayer,
  CadPoint,
  CadProject,
  CadVrdNode,
  HatchPatternId,
  LayerLineStyle,
  Vec2,
} from '../cad/model';
import type {
  ComputedPlan,
  DimensionAnnotation,
  InteriorParams,
  LocalVertex,
  Point2D,
  ViewMode,
} from '../cad/types';

export interface AiHighlight {
  addedIds: string[];
  updatedIds: string[];
  deletedIds: string[];
}

interface CadCanvasProps {
  plan: ComputedPlan;
  viewMode: ViewMode;
  interior: InteriorParams;
  selectedVertexId: string | null;
  onSelectVertex: (id: string | null) => void;
  svgRef: React.RefObject<SVGSVGElement | null>;
  project?: CadProject;
  activeTool?: ActiveToolId;
  showProjectOverlay?: boolean;
  draftPolyline?: Vec2[];
  onCanvasClickPoint?: (pt: Vec2, hitEntityId?: string) => void;
  aiHighlight?: AiHighlight | null;
}

function lineDashArray(style: LayerLineStyle, invScale: number): string | undefined {
  if (style === 'dashed') return `${6 * invScale} ${4 * invScale}`;
  if (style === 'dotted') return `${1.5 * invScale} ${3 * invScale}`;
  if (style === 'dashdot') return `${8 * invScale} ${3 * invScale} ${1.5 * invScale} ${3 * invScale}`;
  return undefined;
}

function hatchToPattern(hatch: HatchPatternId): string | null {
  if (hatch === 'none') return null;
  return `url(#hatch-${hatch})`;
}

interface Viewport {
  cx: number;
  cy: number;
  zoom: number; // px per meter
}

// Local rendering origin subtracted inside SVG coordinates in lambert/context modes
// to avoid 32-bit float precision loss in Chromium when viewBox spans ~20m at x≈429730.
const REF_X = 429730;
const REF_Y = 509253;

function getDefaultViewport(viewMode: ViewMode, plan: ComputedPlan, w: number, h: number): Viewport {
  const safeW = Math.max(w, 320);
  const safeH = Math.max(h, 300);

  if (viewMode === 'local') {
    const minX = -2.2;
    const maxX = 14.3;
    const minY = -2.0;
    const maxY = 10.9;
    const zoom = Math.min((safeW * 0.9) / (maxX - minX), (safeH * 0.88) / (maxY - minY));
    return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, zoom };
  }

  if (viewMode === 'lambert') {
    const xs = plan.parcel.cornersLocal.map((c) => c.x - REF_X);
    const ys = plan.parcel.cornersLocal.map((c) => c.y - REF_Y);
    const minX = Math.min(...xs) - 2.6;
    const maxX = Math.max(...xs) + 2.6;
    const minY = Math.min(...ys) - 2.4;
    const maxY = Math.max(...ys) + 2.4;
    const zoom = Math.min((safeW * 0.9) / (maxX - minX), (safeH * 0.88) / (maxY - minY));
    return { cx: (minX + maxX) / 2, cy: -(minY + maxY) / 2, zoom };
  }

  // Survey context view: include all ST stations
  const xs = SURVEY_POINTS.map((p) => p.x - REF_X);
  const ys = SURVEY_POINTS.map((p) => p.y - REF_Y);
  const minX = Math.min(...xs) - 18;
  const maxX = Math.max(...xs) + 22;
  const minY = Math.min(...ys) - 18;
  const maxY = Math.max(...ys) + 18;
  const zoom = Math.min((safeW * 0.9) / (maxX - minX), (safeH * 0.88) / (maxY - minY));
  return { cx: (minX + maxX) / 2, cy: -(minY + maxY) / 2, zoom };
}

export function CadCanvas({
  plan,
  viewMode,
  interior,
  selectedVertexId,
  onSelectVertex,
  svgRef,
  project,
  activeTool = 'select',
  showProjectOverlay = true,
  draftPolyline = [],
  onCanvasClickPoint,
  aiHighlight = null,
}: CadCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 960, height: 640 });
  const [viewport, setViewport] = useState<Viewport>(() =>
    getDefaultViewport(viewMode, plan, 960, 640)
  );
  const [hoverPos, setHoverPos] = useState<{ u: number; v: number; x: number; y: number } | null>(null);
  const [snapInfo, setSnapInfo] = useState<SnapResult | null>(null);
  const hasUserMovedRef = useRef(false);
  const dragRef = useRef<{
    active: boolean;
    sx: number;
    sy: number;
    cx: number;
    cy: number;
    moved: boolean;
  }>({
    active: false,
    sx: 0,
    sy: 0,
    cx: 0,
    cy: 0,
    moved: false,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setSize({ width, height });
          if (!hasUserMovedRef.current) {
            setViewport(getDefaultViewport(viewMode, plan, width, height));
          }
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode, plan]);

  // Re-center whenever viewMode or anchor changes
  useEffect(() => {
    hasUserMovedRef.current = false;
    setViewport(getDefaultViewport(viewMode, plan, size.width, size.height));
  }, [viewMode, plan.parcel.anchorId]);

  const toCanvas = useCallback(
    (localPt: Point2D): Point2D => {
      if (viewMode === 'local') {
        return { x: localPt.x, y: localPt.y };
      }
      const w = localToWorld(localPt.x, localPt.y, plan.parcel);
      return { x: w.x - REF_X, y: -(w.y - REF_Y) }; // flip Y so North is UP on screen
    },
    [viewMode, plan.parcel]
  );

  const worldToCanvas = useCallback(
    (wx: number, wy: number): Point2D => {
      if (viewMode === 'local') {
        const dx = wx - plan.parcel.origin.x;
        const dy = wy - plan.parcel.origin.y;
        return {
          x: dx * plan.parcel.basisU.x + dy * plan.parcel.basisU.y,
          y: dx * plan.parcel.basisV.x + dy * plan.parcel.basisV.y,
        };
      }
      return { x: wx - REF_X, y: -(wy - REF_Y) };
    },
    [viewMode, plan.parcel]
  );

  const viewBox = useMemo(() => {
    const wMeters = size.width / viewport.zoom;
    const hMeters = size.height / viewport.zoom;
    return `${viewport.cx - wMeters / 2} ${viewport.cy - hMeters / 2} ${wMeters} ${hMeters}`;
  }, [size, viewport]);

  const invScale = 1 / viewport.zoom; // 1 CSS pixel in meters

  const handleReset = () => {
    hasUserMovedRef.current = false;
    setViewport(getDefaultViewport(viewMode, plan, size.width, size.height));
  };

  const handleZoom = (factor: number) => {
    hasUserMovedRef.current = true;
    setViewport((prev) => ({
      ...prev,
      zoom: Math.max(2, Math.min(260, prev.zoom * factor)),
    }));
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    handleZoom(factor);
  };

  const pointerToLocal = (e: React.PointerEvent<SVGSVGElement>): { u: number; v: number; x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const mx = viewport.cx + (px - size.width / 2) / viewport.zoom;
    const my = viewport.cy + (py - size.height / 2) / viewport.zoom;

    if (viewMode === 'local') {
      const w = localToWorld(mx, my, plan.parcel);
      return { u: mx, v: my, x: w.x, y: w.y };
    }
    const wx = mx + REF_X;
    const wy = -my + REF_Y;
    const dx = wx - plan.parcel.origin.x;
    const dy = wy - plan.parcel.origin.y;
    return {
      u: dx * plan.parcel.basisU.x + dy * plan.parcel.basisU.y,
      v: dx * plan.parcel.basisV.x + dy * plan.parcel.basisV.y,
      x: wx,
      y: wy,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement).closest('[data-vertex-node="true"]')) return;
    dragRef.current = {
      active: true,
      sx: e.clientX,
      sy: e.clientY,
      cx: viewport.cx,
      cy: viewport.cy,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pos = pointerToLocal(e);
    setHoverPos(pos);

    if (project && project.settings.osnapEnabled && viewMode !== 'context') {
      const tolM = Math.max(0.18, 14 / viewport.zoom);
      const refPt = draftPolyline.length > 0 ? draftPolyline[draftPolyline.length - 1] : undefined;
      const snap = findOsnapPoint(
        { x: pos.u, y: pos.v },
        project.entities,
        project.settings.osnapModes,
        tolM,
        refPt
      );
      setSnapInfo(snap);
    } else if (snapInfo) {
      setSnapInfo(null);
    }

    if (dragRef.current.active) {
      const travel = Math.hypot(e.clientX - dragRef.current.sx, e.clientY - dragRef.current.sy);
      if (travel > 4) {
        dragRef.current.moved = true;
        hasUserMovedRef.current = true;
        const dx = (e.clientX - dragRef.current.sx) / viewport.zoom;
        const dy = (e.clientY - dragRef.current.sy) / viewport.zoom;
        setViewport((prev) => ({
          ...prev,
          cx: dragRef.current.cx - dx,
          cy: dragRef.current.cy - dy,
        }));
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const wasClick = dragRef.current.active && !dragRef.current.moved;
    dragRef.current.active = false;
    if (wasClick && onCanvasClickPoint && viewMode !== 'context') {
      const pos = pointerToLocal(e);
      const rawPt: Vec2 = { x: pos.u, y: pos.v };
      const pt =
        project?.settings.osnapEnabled && snapInfo && (activeTool === 'polyline' || activeTool === 'block')
          ? snapInfo.point
          : rawPt;
      const hitEl = (e.target as Element).closest('[data-entity-id]');
      const hitEntityId = hitEl?.getAttribute('data-entity-id') ?? undefined;
      onCanvasClickPoint(pt, hitEntityId);
    }
  };

  const toPolyString = (pts: Point2D[]) =>
    pts
      .map((p) => {
        const c = toCanvas(p);
        return `${c.x.toFixed(4)},${c.y.toFixed(4)}`;
      })
      .join(' ');

  const parcelPtsStr = plan.parcel.cornersLocal
    .map((c) => {
      const p = toCanvas({ x: c.u, y: c.v });
      return `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
    })
    .join(' ');

  // Compute grid spacing depending on zoom/viewMode
  const gridStep = viewMode === 'context' ? 20 : 1;
  const vbLeft = viewport.cx - size.width / (2 * viewport.zoom);
  const vbRight = viewport.cx + size.width / (2 * viewport.zoom);
  const vbTop = viewport.cy - size.height / (2 * viewport.zoom);
  const vbBottom = viewport.cy + size.height / (2 * viewport.zoom);

  const gridLinesX: number[] = [];
  for (let gx = Math.floor(vbLeft / gridStep) * gridStep; gx <= vbRight; gx += gridStep) {
    gridLinesX.push(gx);
  }
  const gridLinesY: number[] = [];
  for (let gy = Math.floor(vbTop / gridStep) * gridStep; gy <= vbBottom; gy += gridStep) {
    gridLinesY.push(gy);
  }

  const selectedVertex: LocalVertex | undefined = plan.vertices.find(
    (v) => v.id === selectedVertexId
  );

  // Helper to render crisp architectural dimension lines
  const renderDimension = (dim: DimensionAnnotation) => {
    const a = toCanvas(dim.p1);
    const b = toCanvas(dim.p2);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.05) return null;

    // Unit tangent and normal
    const tx = dx / len;
    const ty = dy / len;
    const nx = -ty;
    const ny = tx;

    const off = dim.offset;
    const d1 = { x: a.x + nx * off, y: a.y + ny * off };
    const d2 = { x: b.x + nx * off, y: b.y + ny * off };
    const mid = { x: (d1.x + d2.x) / 2, y: (d1.y + d2.y) / 2 };

    let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angleDeg > 90 || angleDeg < -90) angleDeg += 180;

    const tick = 5.5 * invScale;
    const extOver = 5 * invScale;
    const color = dim.color ?? '#1E293B';
    const fontSize = (dim.group === 'parcel' ? 12 : 10.5) * invScale;
    const padX = 4 * invScale;
    const approxW = Math.max(22 * invScale, dim.text.length * fontSize * 0.56 + padX * 2);
    const pillH = fontSize * 1.38;

    return (
      <g key={dim.id} className="pointer-events-none select-none">
        {/* Extension lines */}
        <line
          x1={a.x}
          y1={a.y}
          x2={d1.x + nx * Math.sign(off) * extOver}
          y2={d1.y + ny * Math.sign(off) * extOver}
          stroke={color}
          strokeOpacity={0.38}
          strokeWidth={0.85 * invScale}
        />
        <line
          x1={b.x}
          y1={b.y}
          x2={d2.x + nx * Math.sign(off) * extOver}
          y2={d2.y + ny * Math.sign(off) * extOver}
          stroke={color}
          strokeOpacity={0.38}
          strokeWidth={0.85 * invScale}
        />
        {/* Dimension line */}
        <line
          x1={d1.x}
          y1={d1.y}
          x2={d2.x}
          y2={d2.y}
          stroke={color}
          strokeWidth={1.05 * invScale}
        />
        {/* Architectural 45° tick marks */}
        <line
          x1={d1.x - (tx + nx) * tick * 0.55}
          y1={d1.y - (ty + ny) * tick * 0.55}
          x2={d1.x + (tx + nx) * tick * 0.55}
          y2={d1.y + (ty + ny) * tick * 0.55}
          stroke={color}
          strokeWidth={1.5 * invScale}
        />
        <line
          x1={d2.x - (tx + nx) * tick * 0.55}
          y1={d2.y - (ty + ny) * tick * 0.55}
          x2={d2.x + (tx + nx) * tick * 0.55}
          y2={d2.y + (ty + ny) * tick * 0.55}
          stroke={color}
          strokeWidth={1.5 * invScale}
        />
        {/* Text label with crisp background mask */}
        <g transform={`translate(${mid.x}, ${mid.y}) rotate(${angleDeg})`}>
          <rect
            x={-approxW / 2}
            y={-pillH / 2}
            width={approxW}
            height={pillH}
            fill="#FFFFFF"
            fillOpacity={0.94}
            rx={2 * invScale}
          />
          <text
            x={0}
            y={0}
            textAnchor="middle"
            dominantBaseline="central"
            fill={color}
            fontSize={fontSize}
            fontFamily="IBM Plex Mono, monospace"
            fontWeight={dim.group === 'parcel' ? 600 : 500}
            direction="ltr"
          >
            {dim.text}
          </text>
        </g>
      </g>
    );
  };

  // Parcel center for Terrasse label
  const parcelCenter = toCanvas({
    x: plan.parcel.sideLengths.top * 0.5,
    y: plan.parcel.sideLengths.left * 0.37,
  });

  // Dashed Terrasse projection line (from left gap edge horizontally)
  const terrV = (interior.wcHeightCm + interior.leftGapCm * 0.48) / 100;
  const terrP1 = toCanvas({ x: 0, y: terrV });
  const terrP2 = toCanvas({ x: Math.min(plan.parcel.sideLengths.top - 1.2, interior.terrasseLineCm / 100 + 2.1), y: terrV });

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-h-[460px] lg:min-h-0 bg-[#FFFFFF] overflow-hidden select-none"
      data-testid="cad-canvas-container"
      data-view-mode={viewMode}
      data-anchor={plan.parcel.anchorId}
    >
      <svg
        ref={svgRef}
        className="w-full h-full block cursor-crosshair touch-none"
        viewBox={viewBox}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => setHoverPos(null)}
        role="img"
        aria-label="مخطط هندسي تفاعلي لقطعة الأرض T31416/36 والشكل الداخلي"
      >
        <defs>
          <pattern
            id="hatch-wall-red"
            patternUnits="userSpaceOnUse"
            width={0.35}
            height={0.35}
            patternTransform="rotate(45)"
          >
            <rect width={0.35} height={0.35} fill="#FEE2E2" />
            <line x1={0} y1={0} x2={0} y2={0.35} stroke="#DC2626" strokeOpacity={0.38} strokeWidth={0.055} />
          </pattern>
          <pattern
            id="hatch-wall-slate"
            patternUnits="userSpaceOnUse"
            width={0.3}
            height={0.3}
            patternTransform="rotate(-45)"
          >
            <rect width={0.3} height={0.3} fill="#E2E8F0" />
            <line x1={0} y1={0} x2={0} y2={0.3} stroke="#475569" strokeOpacity={0.35} strokeWidth={0.05} />
          </pattern>
          <pattern id="hatch-building" patternUnits="userSpaceOnUse" width={0.45} height={0.45} patternTransform="rotate(45)">
            <rect width={0.45} height={0.45} fill="#FEE2E2" fillOpacity={0.55} />
            <line x1={0} y1={0} x2={0} y2={0.45} stroke="#B91C1C" strokeOpacity={0.42} strokeWidth={0.055} />
          </pattern>
          <pattern id="hatch-road" patternUnits="userSpaceOnUse" width={0.5} height={0.5}>
            <rect width={0.5} height={0.5} fill="#E2E8F0" fillOpacity={0.75} />
            <circle cx={0.14} cy={0.16} r={0.03} fill="#64748B" fillOpacity={0.55} />
            <circle cx={0.38} cy={0.34} r={0.03} fill="#475569" fillOpacity={0.5} />
          </pattern>
          <pattern id="hatch-green" patternUnits="userSpaceOnUse" width={0.55} height={0.55}>
            <rect width={0.55} height={0.55} fill="#DCFCE7" fillOpacity={0.62} />
            <circle cx={0.18} cy={0.22} r={0.055} fill="none" stroke="#15803D" strokeOpacity={0.45} strokeWidth={0.035} />
            <circle cx={0.42} cy={0.42} r={0.04} fill="#15803D" fillOpacity={0.35} />
          </pattern>
          <pattern id="hatch-concrete" patternUnits="userSpaceOnUse" width={0.42} height={0.42} patternTransform="rotate(30)">
            <rect width={0.42} height={0.42} fill="#F1F5F9" fillOpacity={0.85} />
            <line x1={0} y1={0} x2={0.42} y2={0} stroke="#64748B" strokeOpacity={0.35} strokeWidth={0.035} />
            <circle cx={0.22} cy={0.22} r={0.025} fill="#475569" fillOpacity={0.5} />
          </pattern>
          <pattern id="hatch-water" patternUnits="userSpaceOnUse" width={0.6} height={0.36}>
            <rect width={0.6} height={0.36} fill="#E0F2FE" fillOpacity={0.72} />
            <path d="M 0 0.18 Q 0.15 0.08 0.3 0.18 T 0.6 0.18" fill="none" stroke="#0284C7" strokeOpacity={0.55} strokeWidth={0.035} />
          </pattern>
        </defs>

        {/* Drafting grid */}
        <g className="pointer-events-none">
          {gridLinesX.map((gx) => {
            const isMajor = Math.abs(gx % (gridStep * 5)) < 0.001;
            return (
              <line
                key={`gx-${gx}`}
                x1={gx}
                y1={vbTop}
                x2={gx}
                y2={vbBottom}
                stroke={isMajor ? '#CBD5E1' : '#E2E8F0'}
                strokeWidth={(isMajor ? 1 : 0.6) * invScale}
                strokeOpacity={isMajor ? 0.8 : 0.55}
              />
            );
          })}
          {gridLinesY.map((gy) => {
            const isMajor = Math.abs(gy % (gridStep * 5)) < 0.001;
            return (
              <line
                key={`gy-${gy}`}
                x1={vbLeft}
                y1={gy}
                x2={vbRight}
                y2={gy}
                stroke={isMajor ? '#CBD5E1' : '#E2E8F0'}
                strokeWidth={(isMajor ? 1 : 0.6) * invScale}
                strokeOpacity={isMajor ? 0.8 : 0.55}
              />
            );
          })}
        </g>

        {/* Grid coordinate ticks in Lambert / Context modes */}
        {viewMode !== 'local' && (
          <g className="pointer-events-none">
            {gridLinesX
              .filter((_, i) => i % (viewMode === 'context' ? 1 : 2) === 0)
              .map((gx) => (
                <text
                  key={`tx-${gx}`}
                  x={gx}
                  y={vbBottom - 6 * invScale}
                  fontSize={9.5 * invScale}
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#64748B"
                  textAnchor="middle"
                  direction="ltr"
                >
                  {(gx + REF_X).toFixed(0)}
                </text>
              ))}
            {gridLinesY
              .filter((_, i) => i % (viewMode === 'context' ? 1 : 2) === 0)
              .map((gy) => (
                <text
                  key={`ty-${gy}`}
                  x={vbLeft + 8 * invScale}
                  y={gy - 3 * invScale}
                  fontSize={9.5 * invScale}
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#64748B"
                  textAnchor="start"
                  direction="ltr"
                >
                  {(REF_Y - gy).toFixed(0)}
                </text>
              ))}
          </g>
        )}

        {/* Optional calibrated sketch reference overlay (local view only) */}
        {viewMode === 'local' && interior.showSketchOverlay && (
          <image
            href={PROJECT_META.sketchImage}
            x={-0.3}
            y={-0.25}
            width={plan.parcel.sideLengths.top + 0.6}
            height={plan.parcel.sideLengths.left + 0.55}
            preserveAspectRatio="none"
            opacity={interior.sketchOpacity}
            className="pointer-events-none"
          />
        )}

        {/* Parcel base polygon */}
        <polygon
          points={parcelPtsStr}
          fill="#F8FAFC"
          fillOpacity={interior.showSketchOverlay && viewMode === 'local' ? 0.35 : 0.85}
          stroke="#1D4ED8"
          strokeWidth={2.2 * invScale}
          strokeLinejoin="round"
        />

        {/* Context view: Survey reference stations & sightlines */}
        {viewMode === 'context' && (
          <g>
            {SURVEY_POINTS.filter((p) => p.kind === 'station').map((st) => {
              const sPt = worldToCanvas(st.x, st.y);
              const centerPt = worldToCanvas(
                plan.parcel.cornersLocal.reduce((a, c) => a + c.x, 0) / 4,
                plan.parcel.cornersLocal.reduce((a, c) => a + c.y, 0) / 4
              );
              const tri = 7 * invScale;
              return (
                <g key={st.id}>
                  <line
                    x1={sPt.x}
                    y1={sPt.y}
                    x2={centerPt.x}
                    y2={centerPt.y}
                    stroke="#64748B"
                    strokeDasharray={`${5 * invScale} ${4 * invScale}`}
                    strokeWidth={1 * invScale}
                    strokeOpacity={0.55}
                  />
                  <polygon
                    points={`${sPt.x},${sPt.y - tri} ${sPt.x + tri * 0.9},${sPt.y + tri * 0.7} ${sPt.x - tri * 0.9},${sPt.y + tri * 0.7}`}
                    fill="#0F172A"
                    stroke="#FFFFFF"
                    strokeWidth={1.2 * invScale}
                  />
                  <text
                    x={sPt.x}
                    y={sPt.y - tri - 5 * invScale}
                    textAnchor="middle"
                    fontSize={11 * invScale}
                    fontFamily="IBM Plex Mono, monospace"
                    fontWeight={600}
                    fill="#0F172A"
                    direction="ltr"
                  >
                    {st.id}
                  </text>
                  <text
                    x={sPt.x}
                    y={sPt.y + tri + 12 * invScale}
                    textAnchor="middle"
                    fontSize={9.5 * invScale}
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#475569"
                    direction="ltr"
                  >
                    {`${st.x.toFixed(2)}, ${st.y.toFixed(2)}`}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* Dashed Terrasse line & label */}
        {viewMode !== 'context' && interior.showInterior && (
          <g className="pointer-events-none">
            <line
              x1={terrP1.x}
              y1={terrP1.y}
              x2={terrP2.x}
              y2={terrP2.y}
              stroke="#64748B"
              strokeWidth={1 * invScale}
              strokeDasharray={`${6 * invScale} ${4 * invScale}`}
            />
            {interior.showLabels && (
              <g>
                <text
                  x={parcelCenter.x}
                  y={parcelCenter.y}
                  textAnchor="middle"
                  fontSize={14 * invScale}
                  fontWeight={600}
                  fill="#334155"
                  fontFamily="IBM Plex Mono, monospace"
                  direction="ltr"
                >
                  Terrasse
                </text>
                <text
                  x={parcelCenter.x}
                  y={parcelCenter.y + 17 * invScale}
                  textAnchor="middle"
                  fontSize={10.5 * invScale}
                  fill="#64748B"
                  fontFamily="IBM Plex Mono, monospace"
                  direction="ltr"
                >
                  {`${plan.terrasseAreaM2.toFixed(2)} m²`}
                </text>
              </g>
            )}
          </g>
        )}

        {/* Interior room polygons (W.C, Bua, Central block, partitions) */}
        {viewMode !== 'context' &&
          plan.interiorPolygons.map((poly) => {
            const cx = poly.points.reduce((a, p) => a + p.x, 0) / poly.points.length;
            const cy = poly.points.reduce((a, p) => a + p.y, 0) / poly.points.length;
            const c = toCanvas({ x: cx, y: cy });
            const fill = poly.hatch === 'wall' ? 'url(#hatch-wall-slate)' : poly.fill;
            return (
              <g key={poly.id}>
                <polygon
                  points={toPolyString(poly.points)}
                  fill={fill}
                  fillOpacity={0.78}
                  stroke={poly.stroke}
                  strokeWidth={(poly.strokeWidth ?? 1.4) * invScale}
                  strokeLinejoin="round"
                />
                {interior.showLabels && poly.group !== 'partition' && (
                  <g className="pointer-events-none select-none">
                    <text
                      x={c.x}
                      y={c.y - 4 * invScale}
                      textAnchor="middle"
                      fontSize={12 * invScale}
                      fontWeight={600}
                      fill={poly.stroke}
                      fontFamily={poly.group === 'center_block' ? 'IBM Plex Sans Arabic, sans-serif' : 'IBM Plex Mono, monospace'}
                    >
                      {poly.label}
                    </text>
                    {poly.sublabel && (
                      <text
                        x={c.x}
                        y={c.y + 12 * invScale}
                        textAnchor="middle"
                        fontSize={9.5 * invScale}
                        fill="#475569"
                        fontFamily="IBM Plex Mono, monospace"
                        direction="ltr"
                      >
                        {`${poly.sublabel} cm`}
                      </text>
                    )}
                    <text
                      x={c.x}
                      y={c.y + 25 * invScale}
                      textAnchor="middle"
                      fontSize={9.5 * invScale}
                      fill="#64748B"
                      fontFamily="IBM Plex Mono, monospace"
                      direction="ltr"
                    >
                      {`${poly.areaM2.toFixed(2)} m²`}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

        {/* RED-CIRCLED EDGE DETAIL (Main requested shape) */}
        {viewMode !== 'context' && (
          <g>
            {/* Subtle crimson zone halo showing the circled engineering edge */}
            {plan.redWallPolygons.map((poly) => (
              <polygon
                key={poly.id}
                points={toPolyString(poly.points)}
                fill={poly.hatch === 'wall' ? 'url(#hatch-wall-red)' : poly.fill}
                fillOpacity={0.92}
                stroke={poly.stroke}
                strokeWidth={(poly.strokeWidth ?? 1.6) * invScale}
                strokeLinejoin="round"
              />
            ))}
            {/* Continuous bold polyline highlighting the generated shape profile */}
            <polyline
              points={toPolyString(plan.redWallPath)}
              fill="none"
              stroke="#B91C1C"
              strokeWidth={2.5 * invScale}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* Dimension lines */}
        {viewMode !== 'context' &&
          interior.showDimensions &&
          plan.dimensions
            .filter((d) => (interior.showInterior ? true : d.group !== 'interior'))
            .map(renderDimension)}

        {/* Interactive Red-wall vertices (R1..R16) */}
        {viewMode !== 'context' &&
          plan.vertices
            .filter((v) => v.group === 'red_wall')
            .map((v) => {
              const p = toCanvas({ x: v.u, y: v.v });
              const isSelected = v.id === selectedVertexId;
              return (
                <g
                  key={v.id}
                  data-vertex-node="true"
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectVertex(isSelected ? null : v.id);
                  }}
                >
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={(isSelected ? 7 : 3.1) * invScale}
                    fill={isSelected ? '#B91C1C' : '#FFFFFF'}
                    stroke="#B91C1C"
                    strokeWidth={(isSelected ? 2 : 1.3) * invScale}
                  />
                  {(isSelected || (interior.showLabels && ['R1', 'R3'].includes(v.id))) && (
                    <text
                      x={p.x - 10 * invScale}
                      y={v.id === 'R1' ? p.y - 7 * invScale : p.y + 11 * invScale}
                      textAnchor="end"
                      fontSize={(isSelected ? 11 : 9) * invScale}
                      fontWeight={600}
                      fill="#991B1B"
                      fontFamily="IBM Plex Mono, monospace"
                      direction="ltr"
                    >
                      {v.label}
                    </text>
                  )}
                </g>
              );
            })}

        {/* Parcel corner monuments (A, B, C, D / B1841..B1840) */}
        {plan.parcel.cornersLocal.map((c) => {
          const p = toCanvas({ x: c.u, y: c.v });
          const isA = c.alias === 'A';
          const isSelected = c.id === selectedVertexId;
          const labelOffsetY = c.v < plan.parcel.sideLengths.left / 2 ? -14 * invScale : 20 * invScale;
          const labelOffsetX = c.u < plan.parcel.sideLengths.top / 2 ? -8 * invScale : 8 * invScale;
          return (
            <g
              key={c.id}
              data-vertex-node="true"
              className="cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                onSelectVertex(isSelected ? null : c.id);
              }}
            >
              {/* Outer selection / start-point marker */}
              {isA && (
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={12 * invScale}
                  fill="#FEF3C7"
                  fillOpacity={0.85}
                  stroke="#B45309"
                  strokeWidth={1.8 * invScale}
                />
              )}
              <circle
                cx={p.x}
                cy={p.y}
                r={(isA ? 6 : 5) * invScale}
                fill={isA ? '#B45309' : isSelected ? '#1E3A8A' : '#1D4ED8'}
                stroke="#FFFFFF"
                strokeWidth={1.6 * invScale}
              />
              {viewMode !== 'context' && (
                <text
                  x={p.x + labelOffsetX}
                  y={p.y + labelOffsetY}
                  textAnchor={c.u < plan.parcel.sideLengths.top / 2 ? 'end' : 'start'}
                  fontSize={(isA ? 13 : 11) * invScale}
                  fontWeight={700}
                  fill={isA ? '#92400E' : '#1E3A8A'}
                  fontFamily="IBM Plex Mono, monospace"
                  direction="ltr"
                >
                  {`${c.alias} · ${c.id}`}
                </text>
              )}
            </g>
          );
        })}

        {/* Context parcel label */}
        {viewMode === 'context' && (
          <g className="pointer-events-none">
            {(() => {
              const cp = worldToCanvas(429730.97, 509253.07);
              const w = 112 * invScale;
              const h = 19 * invScale;
              return (
                <>
                  <rect
                    x={cp.x - w / 2}
                    y={cp.y - 54 * invScale}
                    width={w}
                    height={h}
                    rx={3 * invScale}
                    fill="#FFFFFF"
                    fillOpacity={0.96}
                    stroke="#BFDBFE"
                    strokeWidth={0.9 * invScale}
                  />
                  <text
                    x={cp.x}
                    y={cp.y - 44.5 * invScale}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={10.5 * invScale}
                    fontWeight={700}
                    fill="#1D4ED8"
                    fontFamily="IBM Plex Mono, monospace"
                    direction="ltr"
                  >
                    T31416/36 SDI
                  </text>
                </>
              );
            })()}
          </g>
        )}
        {/* Unified CAD / Covadis / Topogen / AI Project Overlay */}
        {viewMode !== 'context' && project && (
          <ProjectOverlay
            project={project}
            toCanvas={toCanvas}
            invScale={invScale}
            activeTool={activeTool}
            showEntities={showProjectOverlay}
            draftPolyline={draftPolyline}
            hoverPos={hoverPos ? { x: hoverPos.u, y: hoverPos.v } : null}
            snapInfo={snapInfo}
            aiHighlight={aiHighlight}
          />
        )}
      </svg>

      {/* North arrow indicator */}
      <div
        className="absolute top-3 left-3 flex flex-col items-center bg-white/95 border border-slate-200 rounded-md px-2 py-1.5 pointer-events-none"
        title="اتجاه الشمال الجغرافي (لامبير)"
      >
        <Compass
          className="w-5 h-5 text-slate-700"
          style={{
            transform:
              viewMode === 'local'
                ? `rotate(${plan.parcel.azimuthTopDeg - 90}deg)`
                : 'rotate(0deg)',
          }}
        />
        <span className="text-[10px] font-mono font-semibold text-slate-600 leading-none mt-0.5">
          N
        </span>
      </div>

      {/* Canvas zoom toolbar */}
      <div className="absolute bottom-3 left-3 flex items-center gap-1 bg-white/95 border border-slate-200 rounded-md p-1">
        <button
          type="button"
          onClick={() => handleZoom(1.25)}
          className="p-1.5 rounded text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
          aria-label="تكبير المخطط"
          title="تكبير"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => handleZoom(0.8)}
          className="p-1.5 rounded text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
          aria-label="تصغير المخطط"
          title="تصغير"
        >
          <Minus className="w-4 h-4" />
        </button>
        <div className="w-px h-4 bg-slate-200 mx-0.5" aria-hidden="true" />
        <button
          type="button"
          onClick={handleReset}
          className="p-1.5 rounded text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
          aria-label="إعادة ضبط العرض"
          title="إعادة ضبط العرض"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
      </div>

      {/* Selected vertex or hover coordinate readout */}
      <div
        className="absolute bottom-3 right-3 bg-white/95 border border-slate-200 rounded-md px-3 py-1.5 text-xs font-mono tabular-nums text-slate-700 flex items-center gap-3 pointer-events-none"
        dir="ltr"
      >
        <Crosshair className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        {selectedVertex ? (
          <span className="flex items-center gap-2">
            <strong className="text-red-700">{selectedVertex.label}</strong>
            <span className="text-slate-400">|</span>
            <span>X: {selectedVertex.worldX.toFixed(2)}</span>
            <span>Y: {selectedVertex.worldY.toFixed(2)}</span>
            <span className="text-slate-400 hidden sm:inline">
              (u:{selectedVertex.u.toFixed(2)}, v:{selectedVertex.v.toFixed(2)})
            </span>
          </span>
        ) : hoverPos ? (
          <span className="flex items-center gap-2">
            <span>X: {hoverPos.x.toFixed(2)}</span>
            <span>Y: {hoverPos.y.toFixed(2)}</span>
            <span className="text-slate-400 hidden sm:inline">
              (u:{hoverPos.u.toFixed(2)}, v:{hoverPos.v.toFixed(2)})
            </span>
            {snapInfo && (
              <span className="text-emerald-700 font-semibold border-l border-slate-200 pl-2">
                {snapInfo.label}
              </span>
            )}
          </span>
        ) : (
          <span className="text-slate-500">
            Scale · {viewport.zoom.toFixed(0)} px/m
          </span>
        )}
      </div>

      {/* Legend strip (clean unboxed typographic metadata) */}
      <div className="absolute top-3 right-3 bg-white/92 border border-slate-200 rounded-md px-2.5 py-1.5 text-[11px] text-slate-600 flex items-center gap-3 pointer-events-none">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-0.5 bg-blue-700" />
          حدود القطعة
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-1 bg-red-700" />
          الشكل المطلوب (الدائرة الحمراء)
        </span>
        <span className="hidden sm:flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-600" />
          نقطة البداية A
        </span>
      </div>
    </div>
  );
}

interface ProjectOverlayProps {
  project: CadProject;
  toCanvas: (pt: Point2D) => Point2D;
  invScale: number;
  activeTool: ActiveToolId;
  showEntities: boolean;
  draftPolyline: Vec2[];
  hoverPos: Vec2 | null;
  snapInfo: SnapResult | null;
  aiHighlight: AiHighlight | null;
}

function ProjectOverlay({
  project,
  toCanvas,
  invScale,
  activeTool,
  showEntities,
  draftPolyline,
  hoverPos,
  snapInfo,
  aiHighlight,
}: ProjectOverlayProps) {
  const layerMap = useMemo(() => {
    const m = new Map<string, CadLayer>();
    for (const l of project.layers) m.set(l.id, l);
    return m;
  }, [project.layers]);

  const pointsById = useMemo(() => {
    const m = new Map<string, CadPoint>();
    for (const e of project.entities) {
      if (e.kind === 'point') m.set(e.id, e);
    }
    return m;
  }, [project.entities]);

  const vrdNodesMap = useMemo(() => {
    const m = new Map<string, CadVrdNode>();
    for (const e of project.entities) {
      if (e.kind === 'vrd_node') m.set(e.id, e);
    }
    return m;
  }, [project.entities]);

  const isVisible = (layerId: string) => layerMap.get(layerId)?.visible ?? true;

  const addedSet = useMemo(() => new Set(aiHighlight?.addedIds ?? []), [aiHighlight]);
  const updatedSet = useMemo(() => new Set(aiHighlight?.updatedIds ?? []), [aiHighlight]);
  const deletedSet = useMemo(() => new Set(aiHighlight?.deletedIds ?? []), [aiHighlight]);

  const highlightStroke = (id: string, fallback: string) => {
    if (deletedSet.has(id)) return '#DC2626';
    if (updatedSet.has(id)) return '#D97706';
    if (addedSet.has(id)) return '#059669';
    return fallback;
  };

  const toPolyPts = (pts: Vec2[]) =>
    pts
      .map((p) => {
        const c = toCanvas(p);
        return `${c.x.toFixed(4)},${c.y.toFixed(4)}`;
      })
      .join(' ');

  const showPointLabels =
    project.settings.showPointLabels || activeTool === 'points_io' || activeTool === 'tin';

  const interactiveCursor =
    activeTool === 'polyline' ||
    activeTool === 'offset' ||
    activeTool === 'trim_extend' ||
    activeTool === 'hatch' ||
    activeTool === 'block';

  return (
    <g className={interactiveCursor ? '' : 'pointer-events-none'}>
      {/* 1. TIN Mesh (Covadis Tool 9) */}
      {project.settings.showTin && project.tin && isVisible('layer_tin') && (
        <g className="pointer-events-none">
          {project.tin.triangles.map((tri, idx) => {
            const pa = pointsById.get(tri.a);
            const pb = pointsById.get(tri.b);
            const pc = pointsById.get(tri.c);
            if (!pa || !pb || !pc) return null;
            const ca = toCanvas({ x: pa.x, y: pa.y });
            const cb = toCanvas({ x: pb.x, y: pb.y });
            const cc = toCanvas({ x: pc.x, y: pc.y });
            return (
              <polygon
                key={`tin-${idx}`}
                points={`${ca.x.toFixed(3)},${ca.y.toFixed(3)} ${cb.x.toFixed(3)},${cb.y.toFixed(3)} ${cc.x.toFixed(3)},${cc.y.toFixed(3)}`}
                fill="none"
                stroke="#78716C"
                strokeOpacity={0.42}
                strokeWidth={0.75 * invScale}
              />
            );
          })}
        </g>
      )}

      {/* 2. Contour Lines (Covadis Tool 10) */}
      {project.settings.showContours && isVisible('layer_tin') && (
        <g className="pointer-events-none">
          {project.contours.map((cLine) => {
            const stroke = cLine.isMaster ? '#92400E' : '#B45309';
            const sw = (cLine.isMaster ? 1.55 : 0.85) * invScale;
            const midSeg = cLine.segments[Math.floor(cLine.segments.length / 2)];
            return (
              <g key={cLine.id}>
                {cLine.segments.map((seg, sIdx) => {
                  const p1 = toCanvas(seg[0]);
                  const p2 = toCanvas(seg[1]);
                  return (
                    <line
                      key={sIdx}
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke={stroke}
                      strokeOpacity={cLine.isMaster ? 0.88 : 0.55}
                      strokeWidth={sw}
                    />
                  );
                })}
                {cLine.isMaster && midSeg && (() => {
                  const mp = toCanvas({
                    x: (midSeg[0].x + midSeg[1].x) / 2,
                    y: (midSeg[0].y + midSeg[1].y) / 2,
                  });
                  return (
                    <g transform={`translate(${mp.x}, ${mp.y})`}>
                      <rect
                        x={-17 * invScale}
                        y={-6.5 * invScale}
                        width={34 * invScale}
                        height={13 * invScale}
                        rx={2 * invScale}
                        fill="#FFFFFF"
                        fillOpacity={0.9}
                      />
                      <text
                        x={0}
                        y={0}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={8.5 * invScale}
                        fontFamily="IBM Plex Mono, monospace"
                        fontWeight={600}
                        fill="#92400E"
                        direction="ltr"
                      >
                        {cLine.elevation.toFixed(2)}
                      </text>
                    </g>
                  );
                })()}
              </g>
            );
          })}
        </g>
      )}

      {/* 3. User / Sub-parcel polygons & hatches */}
      {showEntities && project.entities.map((ent: CadEntity) => {
        if (ent.kind !== 'polygon' || !isVisible(ent.layerId)) return null;
        if (ent.isParcel && ent.hatch === 'none' && !addedSet.has(ent.id) && !updatedSet.has(ent.id)) {
          return null;
        }
        const lyr = layerMap.get(ent.layerId);
        const pat = hatchToPattern(ent.hatch);
        const stroke = highlightStroke(ent.id, lyr?.color ?? '#1D4ED8');
        const fill = pat ?? (ent.fillColor ?? 'transparent');
        const fillOp = pat ? 0.82 : (ent.fillOpacity ?? 0.22);
        const cx = ent.vertices.reduce((s, v) => s + v.x, 0) / ent.vertices.length;
        const cy = ent.vertices.reduce((s, v) => s + v.y, 0) / ent.vertices.length;
        const cc = toCanvas({ x: cx, y: cy });
        return (
          <g key={ent.id} data-entity-id={ent.id}>
            <polygon
              points={toPolyPts(ent.vertices)}
              fill={fill}
              fillOpacity={fillOp}
              stroke={stroke}
              strokeWidth={(ent.isSubParcel ? 2.1 : lyr?.lineWidth ?? 1.5) * invScale}
              strokeDasharray={
                deletedSet.has(ent.id)
                  ? `${4 * invScale} ${3 * invScale}`
                  : ent.isSubParcel
                  ? `${6 * invScale} ${3 * invScale}`
                  : lineDashArray(lyr?.lineStyle ?? 'solid', invScale)
              }
              className={interactiveCursor ? 'cursor-pointer' : ''}
            />
            {ent.isSubParcel && ent.label && (
              <text
                x={cc.x}
                y={cc.y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={11 * invScale}
                fontWeight={700}
                fontFamily="IBM Plex Mono, monospace"
                fill="#0F172A"
                direction="ltr"
                className="pointer-events-none"
              >
                {ent.name ?? ent.label}
              </text>
            )}
          </g>
        );
      })}

      {/* 4. Lines & Polylines (including axis_main) */}
      {showEntities && project.entities.map((ent) => {
        if (!isVisible(ent.layerId)) return null;
        const lyr = layerMap.get(ent.layerId);
        const stroke = highlightStroke(ent.id, lyr?.color ?? '#0F172A');
        const dash = deletedSet.has(ent.id)
          ? `${4 * invScale} ${3 * invScale}`
          : lineDashArray(lyr?.lineStyle ?? 'solid', invScale);

        if (ent.kind === 'line') {
          const a = toCanvas(ent.start);
          const b = toCanvas(ent.end);
          return (
            <line
              key={ent.id}
              data-entity-id={ent.id}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={stroke}
              strokeWidth={(lyr?.lineWidth ?? 1.6) * invScale}
              strokeDasharray={dash}
              strokeLinecap="round"
              className={interactiveCursor ? 'cursor-pointer' : ''}
            />
          );
        }

        if (ent.kind === 'polyline' && ent.vertices.length >= 2) {
          const cv = ent.vertices.map((v) => toCanvas(v));
          let d = `M ${cv[0].x.toFixed(4)} ${cv[0].y.toFixed(4)}`;
          const count = ent.closed ? cv.length : cv.length - 1;
          for (let i = 0; i < count; i++) {
            const next = cv[(i + 1) % cv.length];
            const bulge = ent.bulges?.[i] ?? 0;
            d += ` ${segmentToSvgPath(cv[i], next, bulge)}`;
          }
          if (ent.closed) d += ' Z';
          const showAxis = ent.isAxis && (
            activeTool === 'profile_long' ||
            activeTool === 'profile_cross' ||
            activeTool === 'cubatures' ||
            activeTool === 'ai_optimizer' ||
            activeTool === 'select' ||
            addedSet.has(ent.id) ||
            updatedSet.has(ent.id)
          );
          if (ent.isAxis && !showAxis) return null;
          return (
            <path
              key={ent.id}
              data-entity-id={ent.id}
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={(ent.isAxis ? 2.2 : lyr?.lineWidth ?? 1.7) * invScale}
              strokeDasharray={dash}
              strokeLinejoin="round"
              strokeLinecap="round"
              className={interactiveCursor ? 'cursor-pointer' : ''}
            />
          );
        }
        return null;
      })}

      {/* 5. VRD Pipes & Nodes (Covadis Tool 14) */}
      {showEntities && project.entities.map((ent) => {
        if (ent.kind !== 'vrd_pipe' || !isVisible(ent.layerId)) return null;
        const n1 = vrdNodesMap.get(ent.fromNodeId);
        const n2 = vrdNodesMap.get(ent.toNodeId);
        if (!n1 || !n2) return null;
        const p1 = toCanvas(n1.position);
        const p2 = toCanvas(n2.position);
        const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
        const hyd = computeVrdPipeHydraulics(ent, vrdNodesMap);
        const color = highlightStroke(
          ent.id,
          ent.network === 'water' ? '#0284C7' : ent.network === 'electric' ? '#CA8A04' : '#9A3412'
        );
        return (
          <g key={ent.id} data-entity-id={ent.id} className="pointer-events-none">
            <line
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke={color}
              strokeWidth={2.4 * invScale}
              strokeDasharray={ent.network === 'water' ? `${6 * invScale} ${3 * invScale}` : undefined}
            />
            {hyd && (activeTool === 'vrd' || activeTool === 'select') && (
              <g transform={`translate(${mid.x}, ${mid.y - 10 * invScale})`}>
                <rect
                  x={-28 * invScale}
                  y={-7 * invScale}
                  width={56 * invScale}
                  height={14 * invScale}
                  rx={2 * invScale}
                  fill="#FFF7ED"
                  stroke="#FDBA74"
                  strokeWidth={0.7 * invScale}
                />
                <text
                  x={0}
                  y={0}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={8 * invScale}
                  fontFamily="IBM Plex Mono, monospace"
                  fontWeight={600}
                  fill="#9A3412"
                  direction="ltr"
                >
                  {`Ø${ent.diameterMm} ${hyd.slopePct.toFixed(1)}%`}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {showEntities && project.entities.map((ent) => {
        if (ent.kind !== 'vrd_node' || !isVisible(ent.layerId)) return null;
        const p = toCanvas(ent.position);
        const r = 5.5 * invScale;
        const color = highlightStroke(ent.id, '#9A3412');
        return (
          <g key={ent.id} data-entity-id={ent.id} className="pointer-events-none">
            <circle cx={p.x} cy={p.y} r={r} fill="#FFFFFF" stroke={color} strokeWidth={1.9 * invScale} />
            <circle cx={p.x} cy={p.y} r={r * 0.4} fill={color} />
            {(activeTool === 'vrd' || activeTool === 'select') && (
              <text
                x={p.x}
                y={p.y + 13 * invScale}
                textAnchor="middle"
                fontSize={8.5 * invScale}
                fontFamily="IBM Plex Mono, monospace"
                fontWeight={600}
                fill="#7C2D12"
                direction="ltr"
              >
                {`${ent.name?.split(' ')[0] ?? ent.id} · Rad ${ent.invertElevation.toFixed(2)}`}
              </text>
            )}
          </g>
        );
      })}

      {/* 6. Blocks & Symbols (AutoCAD Tool 7) */}
      {showEntities && project.entities.map((ent) => {
        if (ent.kind !== 'block' || !isVisible(ent.layerId)) return null;
        const p = toCanvas(ent.position);
        const lyr = layerMap.get(ent.layerId);
        const color = highlightStroke(ent.id, lyr?.color ?? '#0F172A');
        const highlighted = addedSet.has(ent.id) || updatedSet.has(ent.id) || deletedSet.has(ent.id);
        return (
          <g
            key={ent.id}
            data-entity-id={ent.id}
            transform={`translate(${p.x}, ${p.y}) rotate(${ent.rotationDeg})`}
            className="pointer-events-none"
          >
            {highlighted && (
              <circle
                cx={0}
                cy={0}
                r={12 * invScale}
                fill={color}
                fillOpacity={0.14}
                stroke={color}
                strokeWidth={1.4 * invScale}
                strokeDasharray={`${3 * invScale} ${2 * invScale}`}
              />
            )}
            <BlockSymbolIcon symbol={ent.symbol} color={color} invScale={invScale} scale={ent.scale} />
          </g>
        );
      })}

      {/* 7. Topographic Points (Covadis Tool 8) */}
      {(showEntities || project.settings.showPointLabels) && project.entities.map((ent) => {
        if (ent.kind !== 'point' || !isVisible(ent.layerId)) return null;
        const p = toCanvas({ x: ent.x, y: ent.y });
        const r = (showPointLabels ? 2.6 : 1.7) * invScale;
        const color = highlightStroke(ent.id, ent.code === 'BORNE' ? '#1D4ED8' : '#0E7490');
        return (
          <g key={ent.id} data-entity-id={ent.id} className="pointer-events-none">
            <circle cx={p.x} cy={p.y} r={r} fill={color} fillOpacity={showPointLabels ? 0.92 : 0.45} />
            {showPointLabels && (
              <text
                x={p.x + 4 * invScale}
                y={p.y - 3 * invScale}
                fontSize={8 * invScale}
                fontFamily="IBM Plex Mono, monospace"
                fill="#0F172A"
                direction="ltr"
              >
                {`${ent.name ?? ent.id} (${ent.z.toFixed(2)})`}
              </text>
            )}
          </g>
        );
      })}

      {/* 8. Habillage & Bornage Text Labels (Topogen Tool 19 & AI 25) */}
      {project.settings.showHabillage && isVisible('layer_labels') &&
        project.entities.map((ent) => {
          if (ent.kind !== 'text') return null;
          const p = toCanvas(ent.position);
          const color = highlightStroke(ent.id, ent.color ?? '#0F172A');
          return (
            <g
              key={ent.id}
              transform={`translate(${p.x}, ${p.y}) rotate(${ent.rotationDeg ?? 0})`}
              className="pointer-events-none"
            >
              <rect
                x={-ent.text.length * 3.1 * invScale - 3 * invScale}
                y={-6.5 * invScale}
                width={ent.text.length * 6.2 * invScale + 6 * invScale}
                height={13 * invScale}
                rx={2 * invScale}
                fill="#FFFFFF"
                fillOpacity={0.92}
                stroke={ent.category === 'bornage' ? '#93C5FD' : 'none'}
                strokeWidth={0.7 * invScale}
              />
              <text
                x={0}
                y={0}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={(ent.category === 'bornage' ? 10 : 9) * invScale}
                fontWeight={ent.category === 'bornage' ? 700 : 500}
                fontFamily="IBM Plex Mono, monospace"
                fill={color}
                direction="ltr"
              >
                {ent.text}
              </text>
            </g>
          );
        })}

      {/* 9. Live Draft Polyline Preview */}
      {draftPolyline.length > 0 && (
        <g className="pointer-events-none">
          <polyline
            points={toPolyPts(draftPolyline)}
            fill="none"
            stroke="#2563EB"
            strokeWidth={2 * invScale}
            strokeLinejoin="round"
          />
          {hoverPos && (() => {
            const last = toCanvas(draftPolyline[draftPolyline.length - 1]);
            const target = toCanvas(snapInfo?.point ?? hoverPos);
            return (
              <line
                x1={last.x}
                y1={last.y}
                x2={target.x}
                y2={target.y}
                stroke="#2563EB"
                strokeWidth={1.4 * invScale}
                strokeDasharray={`${5 * invScale} ${4 * invScale}`}
              />
            );
          })()}
          {draftPolyline.map((pt, i) => {
            const c = toCanvas(pt);
            return (
              <circle
                key={i}
                cx={c.x}
                cy={c.y}
                r={3.5 * invScale}
                fill="#FFFFFF"
                stroke="#2563EB"
                strokeWidth={1.6 * invScale}
              />
            );
          })}
        </g>
      )}

      {/* 10. OSNAP Live Marker */}
      {snapInfo && project.settings.osnapEnabled && (activeTool === 'polyline' || activeTool === 'block' || activeTool === 'trim_extend') && (() => {
        const c = toCanvas(snapInfo.point);
        const s = 6 * invScale;
        return (
          <g transform={`translate(${c.x}, ${c.y})`} className="pointer-events-none">
            {snapInfo.mode === 'endpoint' && (
              <rect x={-s} y={-s} width={s * 2} height={s * 2} fill="none" stroke="#059669" strokeWidth={2 * invScale} />
            )}
            {snapInfo.mode === 'midpoint' && (
              <polygon points={`0,${-s} ${s},${s} ${-s},${s}`} fill="none" stroke="#059669" strokeWidth={2 * invScale} />
            )}
            {snapInfo.mode === 'center' && (
              <circle cx={0} cy={0} r={s} fill="none" stroke="#059669" strokeWidth={2 * invScale} />
            )}
            {snapInfo.mode === 'intersection' && (
              <g stroke="#059669" strokeWidth={2 * invScale}>
                <line x1={-s} y1={-s} x2={s} y2={s} />
                <line x1={-s} y1={s} x2={s} y2={-s} />
              </g>
            )}
            {snapInfo.mode === 'perpendicular' && (
              <path d={`M ${-s} ${s} L ${-s} ${-s} L ${s} ${-s}`} fill="none" stroke="#059669" strokeWidth={2 * invScale} />
            )}
          </g>
        );
      })()}
    </g>
  );
}

function BlockSymbolIcon({
  symbol,
  color,
  invScale,
  scale,
}: {
  symbol: BlockSymbolType;
  color: string;
  invScale: number;
  scale: number;
}) {
  const s = 7.5 * invScale * (scale || 1);
  if (symbol === 'tree') {
    return (
      <g>
        <circle cx={0} cy={0} r={s} fill="#DCFCE7" stroke={color} strokeWidth={1.3 * invScale} />
        <circle cx={0} cy={0} r={s * 0.28} fill={color} />
      </g>
    );
  }
  if (symbol === 'lamp') {
    return (
      <g>
        <circle cx={0} cy={0} r={s * 0.72} fill="#FEF9C3" stroke={color} strokeWidth={1.4 * invScale} />
        <line x1={-s * 0.85} y1={0} x2={s * 0.85} y2={0} stroke={color} strokeWidth={1.1 * invScale} />
        <line x1={0} y1={-s * 0.85} x2={0} y2={s * 0.85} stroke={color} strokeWidth={1.1 * invScale} />
      </g>
    );
  }
  if (symbol === 'manhole') {
    return (
      <g>
        <rect x={-s * 0.65} y={-s * 0.65} width={s * 1.3} height={s * 1.3} fill="#FFEDD5" stroke={color} strokeWidth={1.4 * invScale} />
        <circle cx={0} cy={0} r={s * 0.32} fill="none" stroke={color} strokeWidth={1.1 * invScale} />
      </g>
    );
  }
  if (symbol === 'monument') {
    return (
      <g>
        <rect x={-s * 0.55} y={-s * 0.55} width={s * 1.1} height={s * 1.1} fill="#DBEAFE" stroke={color} strokeWidth={1.5 * invScale} />
        <circle cx={0} cy={0} r={s * 0.18} fill={color} />
      </g>
    );
  }
  if (symbol === 'hydrant') {
    return (
      <g>
        <polygon points={`0,${-s * 0.8} ${s * 0.8},0 0,${s * 0.8} ${-s * 0.8},0`} fill="#E0F2FE" stroke={color} strokeWidth={1.4 * invScale} />
      </g>
    );
  }
  // pole
  return (
    <g>
      <circle cx={0} cy={0} r={s * 0.55} fill="#FFFFFF" stroke={color} strokeWidth={1.6 * invScale} />
      <line x1={-s * 0.4} y1={-s * 0.4} x2={s * 0.4} y2={s * 0.4} stroke={color} strokeWidth={1.2 * invScale} />
    </g>
  );
}
