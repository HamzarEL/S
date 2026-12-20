import { localToWorld } from './geometry';
import type {
  BlockSymbolType,
  CadBlock,
  CadEntity,
  CadLayer,
  CadLine,
  CadPoint,
  CadPolygon,
  CadPolyline,
  CadProject,
  CadText,
  LayerLineStyle,
  Vec2,
} from './model';
import type { ComputedPlan } from './types';

export type DxfVersion = 'AC1009' | 'AC1015' | 'AC1027';
export type DxfUnits = 'm' | 'cm' | 'mm';
export type DxfCoordSpace = 'local' | 'lambert';

export interface DxfBuildOptions {
  version: DxfVersion;
  units: DxfUnits;
  coordSpace: DxfCoordSpace;
  precision: 2 | 3 | 4 | 6;
  includeTables: boolean;
  includeBlocks: boolean;
  includeParcel: boolean;
  includeRedWall: boolean;
  includeInterior: boolean;
  includeProjectEntities: boolean;
  includePoints: boolean;
  includeTinFaces: boolean;
  includeContours: boolean;
  includeVrd: boolean;
  includeTexts: boolean;
  includeFrame: boolean;
  asciiSafeNames: boolean;
  originOffsetX: number;
  originOffsetY: number;
}

export const DEFAULT_DXF_OPTIONS: DxfBuildOptions = {
  version: 'AC1015',
  units: 'm',
  coordSpace: 'lambert',
  precision: 4,
  includeTables: true,
  includeBlocks: true,
  includeParcel: true,
  includeRedWall: true,
  includeInterior: true,
  includeProjectEntities: true,
  includePoints: true,
  includeTinFaces: true,
  includeContours: true,
  includeVrd: true,
  includeTexts: true,
  includeFrame: false,
  asciiSafeNames: true,
  originOffsetX: 0,
  originOffsetY: 0,
};

export interface DxfAuditResult {
  valid: boolean;
  version: string;
  unitsCode: number | null;
  sectionCount: number;
  balancedSections: boolean;
  hasEOF: boolean;
  lineCount: number;
  byteSize: number;
  entityCounts: Record<string, number>;
  totalEntities: number;
  layersDeclared: string[];
  layersUsed: string[];
  missingLayers: string[];
  errors: string[];
  warnings: string[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

export interface DxfParseResult {
  version: string;
  unitsCode: number | null;
  layers: CadLayer[];
  entities: CadEntity[];
  warnings: string[];
  stats: {
    totalPairs: number;
    entityCounts: Record<string, number>;
  };
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

const MAX_DXF_ENTITIES = 20000;

export function unitScale(units: DxfUnits): number {
  if (units === 'cm') return 100;
  if (units === 'mm') return 1000;
  return 1;
}

export function unitToInsunits(units: DxfUnits): number {
  if (units === 'cm') return 5;
  if (units === 'mm') return 4;
  return 6;
}

export function dxfLineStyleName(style: LayerLineStyle): string {
  if (style === 'dashed') return 'DASHED';
  if (style === 'dotted') return 'DOT';
  if (style === 'dashdot') return 'DASHDOT';
  return 'CONTINUOUS';
}

const ACI_PALETTE: { aci: number; hex: string }[] = [
  { aci: 1, hex: '#DC2626' }, // Red
  { aci: 2, hex: '#CA8A04' }, // Yellow
  { aci: 3, hex: '#15803D' }, // Green
  { aci: 4, hex: '#0E7490' }, // Cyan
  { aci: 5, hex: '#1D4ED8' }, // Blue
  { aci: 6, hex: '#9333EA' }, // Magenta
  { aci: 7, hex: '#0F172A' }, // Black/White
  { aci: 8, hex: '#475569' }, // Dark Gray
  { aci: 9, hex: '#94A3B8' }, // Light Gray
  { aci: 30, hex: '#EA580C' }, // Orange
  { aci: 34, hex: '#9A3412' }, // Rust/Brown
  { aci: 140, hex: '#0284C7' }, // Sky blue
  { aci: 252, hex: '#64748B' }, // Slate
];

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  return [
    parseInt(clean.slice(0, 2), 16) || 0,
    parseInt(clean.slice(2, 4), 16) || 0,
    parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

export function hexToAci(hex: string): number {
  const [r, g, b] = parseHex(hex);
  let best = 7;
  let bestDist = Infinity;
  for (const item of ACI_PALETTE) {
    const [pr, pg, pb] = parseHex(item.hex);
    const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = item.aci;
    }
  }
  return best;
}

export function aciToHex(aci: number): string {
  const hit = ACI_PALETTE.find((p) => p.aci === Math.abs(aci));
  return hit?.hex ?? '#0F172A';
}

export function sanitizeDxfName(name: string, asciiOnly = true): string {
  const trimmed = name.trim() || 'LAYER_0';
  if (!asciiOnly) {
    return trimmed.replace(/[<>/\\":;?*|=,`]/g, '_').slice(0, 48);
  }
  return (
    trimmed
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]/g, '_')
      .replace(/[<>/\\":;?*|=,`\s]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'LAYER_0'
  );
}

/** Map CadLayer IDs to clean DXF layer names */
function getSafeLayerNameMap(layers: CadLayer[], asciiOnly: boolean): Map<string, string> {
  const knownAliases: Record<string, string> = {
    layer_parcel: 'PARCEL_BOUNDARY',
    layer_draw: 'DRAW_GENERAL',
    layer_topo: 'TOPO_POINTS_TN',
    layer_tin: 'MNT_TIN_CONTOURS',
    layer_axis: 'PROJECT_AXIS',
    layer_vrd_sewer: 'VRD_SEWER_EU_EP',
    layer_vrd_water: 'VRD_WATER_AEP',
    layer_lighting: 'LIGHTING_PUBLIC',
    layer_green: 'GREEN_SPACES',
    layer_hatch: 'HATCH_FILLS',
    layer_labels: 'HABILLAGE_LABELS',
  };
  const map = new Map<string, string>();
  const used = new Set<string>();
  for (const lyr of layers) {
    let base = knownAliases[lyr.id] ?? sanitizeDxfName(lyr.name, asciiOnly);
    let candidate = base;
    let i = 2;
    while (used.has(candidate.toUpperCase())) {
      candidate = `${base}_${i++}`;
    }
    used.add(candidate.toUpperCase());
    map.set(lyr.id, candidate);
  }
  return map;
}

function buildHandleGen(start = 0x100): () => string {
  let h = start;
  return () => (h++).toString(16).toUpperCase();
}

function blockNameForSymbol(symbol: BlockSymbolType): string {
  return `SYM_${symbol.toUpperCase()}`;
}

function emitBlockDefinitions(handle: () => string, version: DxfVersion, scale: number): string[] {
  const r12 = version === 'AC1009';
  const blocks: { name: string; shapes: () => string[] }[] = [
    {
      name: 'SYM_TREE',
      shapes: () => [
        ...emitCircle('0', { x: 0, y: 0 }, 0.35 * scale, handle, r12),
        ...emitCircle('0', { x: 0, y: 0 }, 0.08 * scale, handle, r12),
      ],
    },
    {
      name: 'SYM_LAMP',
      shapes: () => [
        ...emitCircle('0', { x: 0, y: 0 }, 0.22 * scale, handle, r12),
        ...emitLine('0', { x: -0.3 * scale, y: 0 }, { x: 0.3 * scale, y: 0 }, handle, r12),
        ...emitLine('0', { x: 0, y: -0.3 * scale }, { x: 0, y: 0.3 * scale }, handle, r12),
      ],
    },
    {
      name: 'SYM_MANHOLE',
      shapes: () => [
        ...emitPolyline('0', [
          { x: -0.25 * scale, y: -0.25 * scale },
          { x: 0.25 * scale, y: -0.25 * scale },
          { x: 0.25 * scale, y: 0.25 * scale },
          { x: -0.25 * scale, y: 0.25 * scale },
        ], true, version, handle),
        ...emitCircle('0', { x: 0, y: 0 }, 0.14 * scale, handle, r12),
      ],
    },
    {
      name: 'SYM_MONUMENT',
      shapes: () => [
        ...emitPolyline('0', [
          { x: -0.18 * scale, y: -0.18 * scale },
          { x: 0.18 * scale, y: -0.18 * scale },
          { x: 0.18 * scale, y: 0.18 * scale },
          { x: -0.18 * scale, y: 0.18 * scale },
        ], true, version, handle),
        ...emitCircle('0', { x: 0, y: 0 }, 0.05 * scale, handle, r12),
      ],
    },
    {
      name: 'SYM_HYDRANT',
      shapes: () => [
        ...emitPolyline('0', [
          { x: 0, y: 0.28 * scale },
          { x: 0.28 * scale, y: 0 },
          { x: 0, y: -0.28 * scale },
          { x: -0.28 * scale, y: 0 },
        ], true, version, handle),
      ],
    },
    {
      name: 'SYM_POLE',
      shapes: () => [
        ...emitCircle('0', { x: 0, y: 0 }, 0.2 * scale, handle, r12),
        ...emitLine('0', { x: -0.14 * scale, y: -0.14 * scale }, { x: 0.14 * scale, y: 0.14 * scale }, handle, r12),
      ],
    },
  ];

  const out: string[] = ['0', 'SECTION', '2', 'BLOCKS'];
  for (const blk of blocks) {
    out.push('0', 'BLOCK');
    if (!r12) out.push('5', handle(), '100', 'AcDbEntity');
    out.push('8', '0');
    if (!r12) out.push('100', 'AcDbBlockBegin');
    out.push('2', blk.name, '70', '0', '10', '0.0', '20', '0.0', '30', '0.0', '3', blk.name, '1', '');
    out.push(...blk.shapes());
    out.push('0', 'ENDBLK');
    if (!r12) out.push('5', handle(), '100', 'AcDbEntity');
    out.push('8', '0');
    if (!r12) out.push('100', 'AcDbBlockEnd');
  }
  out.push('0', 'ENDSEC');
  return out;
}

function fmt(n: number, p: number): string {
  return Number.isFinite(n) ? n.toFixed(p) : '0.0';
}

function emitLine(
  layer: string,
  p1: Vec2,
  p2: Vec2,
  handle: () => string,
  r12: boolean,
  prec = 4,
  z1 = 0,
  z2 = 0
): string[] {
  const out = ['0', 'LINE'];
  if (!r12) out.push('5', handle(), '100', 'AcDbEntity');
  out.push('8', layer);
  if (!r12) out.push('100', 'AcDbLine');
  out.push(
    '10', fmt(p1.x, prec), '20', fmt(p1.y, prec), '30', fmt(z1, prec),
    '11', fmt(p2.x, prec), '21', fmt(p2.y, prec), '31', fmt(z2, prec)
  );
  return out;
}

function emitCircle(
  layer: string,
  c: Vec2,
  radius: number,
  handle: () => string,
  r12: boolean,
  prec = 4,
  z = 0
): string[] {
  const out = ['0', 'CIRCLE'];
  if (!r12) out.push('5', handle(), '100', 'AcDbEntity');
  out.push('8', layer);
  if (!r12) out.push('100', 'AcDbCircle');
  out.push('10', fmt(c.x, prec), '20', fmt(c.y, prec), '30', fmt(z, prec), '40', fmt(radius, prec));
  return out;
}

function emitPoint(
  layer: string,
  p: Vec2,
  z: number,
  handle: () => string,
  r12: boolean,
  prec = 4
): string[] {
  const out = ['0', 'POINT'];
  if (!r12) out.push('5', handle(), '100', 'AcDbEntity');
  out.push('8', layer);
  if (!r12) out.push('100', 'AcDbPoint');
  out.push('10', fmt(p.x, prec), '20', fmt(p.y, prec), '30', fmt(z, prec));
  return out;
}

function emitText(
  layer: string,
  p: Vec2,
  text: string,
  height: number,
  handle: () => string,
  r12: boolean,
  prec = 4,
  rotDeg = 0
): string[] {
  const safeText = text.replace(/[\r\n]+/g, ' ').trim();
  const out = ['0', 'TEXT'];
  if (!r12) out.push('5', handle(), '100', 'AcDbEntity');
  out.push('8', layer);
  if (!r12) out.push('100', 'AcDbText');
  out.push(
    '10', fmt(p.x, prec), '20', fmt(p.y, prec), '30', '0.0',
    '40', fmt(Math.max(0.05, height), Math.min(prec, 3)),
    '1', safeText
  );
  if (Math.abs(rotDeg) > 0.01) out.push('50', fmt(rotDeg, 2));
  if (!r12) out.push('100', 'AcDbText');
  return out;
}

function emitPolyline(
  layer: string,
  verts: Vec2[],
  closed: boolean,
  version: DxfVersion,
  handle: () => string,
  prec = 4,
  bulges?: number[],
  elevation = 0
): string[] {
  if (verts.length < 2) return [];
  if (version === 'AC1009') {
    const out = ['0', 'POLYLINE', '8', layer, '66', '1', '70', closed ? '1' : '0'];
    if (elevation !== 0) out.push('30', fmt(elevation, prec));
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      out.push('0', 'VERTEX', '8', layer, '10', fmt(v.x, prec), '20', fmt(v.y, prec), '30', fmt(elevation, prec));
      const b = bulges?.[i] ?? 0;
      if (Math.abs(b) > 1e-6) out.push('42', fmt(b, 5));
    }
    out.push('0', 'SEQEND');
    return out;
  }

  // Modern LWPOLYLINE (R2000+ / R2013)
  const out = [
    '0', 'LWPOLYLINE',
    '5', handle(),
    '100', 'AcDbEntity',
    '8', layer,
    '100', 'AcDbPolyline',
    '90', String(verts.length),
    '70', closed ? '1' : '0',
  ];
  if (elevation !== 0) out.push('38', fmt(elevation, prec));
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    out.push('10', fmt(v.x, prec), '20', fmt(v.y, prec));
    const b = bulges?.[i] ?? 0;
    if (Math.abs(b) > 1e-6) out.push('42', fmt(b, 5));
  }
  return out;
}

function emit3DFace(
  layer: string,
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
  c: { x: number; y: number; z: number },
  handle: () => string,
  r12: boolean,
  prec = 4
): string[] {
  const out = ['0', '3DFACE'];
  if (!r12) out.push('5', handle(), '100', 'AcDbEntity');
  out.push('8', layer);
  if (!r12) out.push('100', 'AcDbFace');
  out.push(
    '10', fmt(a.x, prec), '20', fmt(a.y, prec), '30', fmt(a.z, prec),
    '11', fmt(b.x, prec), '21', fmt(b.y, prec), '31', fmt(b.z, prec),
    '12', fmt(c.x, prec), '22', fmt(c.y, prec), '32', fmt(c.z, prec),
    '13', fmt(c.x, prec), '23', fmt(c.y, prec), '33', fmt(c.z, prec)
  );
  return out;
}

function emitInsert(
  layer: string,
  blockName: string,
  pos: Vec2,
  scaleFactor: number,
  rotDeg: number,
  handle: () => string,
  r12: boolean,
  prec = 4
): string[] {
  const out = ['0', 'INSERT'];
  if (!r12) out.push('5', handle(), '100', 'AcDbEntity');
  out.push('8', layer);
  if (!r12) out.push('100', 'AcDbBlockReference');
  out.push('2', blockName, '10', fmt(pos.x, prec), '20', fmt(pos.y, prec), '30', '0.0');
  if (Math.abs(scaleFactor - 1) > 1e-4) out.push('41', fmt(scaleFactor, 3), '42', fmt(scaleFactor, 3));
  if (Math.abs(rotDeg) > 0.01) out.push('50', fmt(rotDeg, 2));
  return out;
}

/** Build a complete, AutoCAD-compliant ASCII DXF file from the project + Turn 1 parcel plan */
export function buildProjectDXF(
  project: CadProject,
  plan: ComputedPlan,
  options: DxfBuildOptions = DEFAULT_DXF_OPTIONS
): string {
  const r12 = options.version === 'AC1009';
  const scale = unitScale(options.units);
  const prec = options.precision;
  const handle = buildHandleGen();
  const layerMap = getSafeLayerNameMap(project.layers, options.asciiSafeNames);

  const txPoint = (localPt: Vec2): Vec2 => {
    const base =
      options.coordSpace === 'lambert'
        ? localToWorld(localPt.x, localPt.y, plan.parcel)
        : localPt;
    return {
      x: (base.x + options.originOffsetX) * scale,
      y: (base.y + options.originOffsetY) * scale,
    };
  };

  // Track extra layers created by Turn 1 geometry
  const extraLayers: { name: string; color: number; lineStyle: LayerLineStyle }[] = [];
  if (options.includeParcel) {
    extraLayers.push({ name: 'PARCEL_T31416_36', color: 5, lineStyle: 'solid' });
    extraLayers.push({ name: 'PARCEL_LABELS', color: 5, lineStyle: 'solid' });
  }
  if (options.includeRedWall) {
    extraLayers.push({ name: 'RED_WALL_DETAIL', color: 1, lineStyle: 'solid' });
    extraLayers.push({ name: 'RED_WALL_OUTLINE', color: 1, lineStyle: 'solid' });
    extraLayers.push({ name: 'RED_WALL_POINTS', color: 1, lineStyle: 'solid' });
  }
  if (options.includeInterior) {
    extraLayers.push({ name: 'INTERIOR_LAYOUT', color: 8, lineStyle: 'solid' });
    extraLayers.push({ name: 'INTERIOR_LABELS', color: 8, lineStyle: 'solid' });
  }
  if (options.includeFrame) {
    extraLayers.push({ name: 'CARTOUCHE_FRAME', color: 7, lineStyle: 'solid' });
  }

  const entLines: string[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const trackBound = (p: Vec2) => {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  };

  // 1. Turn 1 Parcel Boundary
  if (options.includeParcel) {
    const pPts = plan.parcel.cornersLocal.map((c) => {
      const p = txPoint({ x: c.u, y: c.v });
      trackBound(p);
      return p;
    });
    entLines.push(...emitPolyline('PARCEL_T31416_36', pPts, true, options.version, handle, prec));
    if (options.includeTexts) {
      for (const c of plan.parcel.cornersLocal) {
        const p = txPoint({ x: c.u, y: c.v });
        entLines.push(
          ...emitText(
            'PARCEL_LABELS',
            { x: p.x + 0.14 * scale, y: p.y + 0.14 * scale },
            `${c.alias}-${c.id}`,
            0.25 * scale,
            handle,
            r12,
            prec
          )
        );
      }
    }
  }

  // 2. Red-circled Wall Detail
  if (options.includeRedWall) {
    for (const poly of plan.redWallPolygons) {
      const pts = poly.points.map((pt) => {
        const p = txPoint(pt);
        trackBound(p);
        return p;
      });
      entLines.push(...emitPolyline('RED_WALL_DETAIL', pts, true, options.version, handle, prec));
    }
    const pathPts = plan.redWallPath.map(txPoint);
    entLines.push(...emitPolyline('RED_WALL_OUTLINE', pathPts, false, options.version, handle, prec));
    for (const v of plan.vertices.filter((vv) => vv.group === 'red_wall')) {
      const p = txPoint({ x: v.u, y: v.v });
      entLines.push(
        ...emitLine('RED_WALL_POINTS', { x: p.x - 0.08 * scale, y: p.y }, { x: p.x + 0.08 * scale, y: p.y }, handle, r12, prec),
        ...emitLine('RED_WALL_POINTS', { x: p.x, y: p.y - 0.08 * scale }, { x: p.x, y: p.y + 0.08 * scale }, handle, r12, prec)
      );
      if (options.includeTexts) {
        entLines.push(...emitText('RED_WALL_POINTS', { x: p.x + 0.09 * scale, y: p.y + 0.09 * scale }, v.label, 0.14 * scale, handle, r12, prec));
      }
    }
  }

  // 3. Turn 1 Interior rooms
  if (options.includeInterior) {
    for (const poly of plan.interiorPolygons) {
      const pts = poly.points.map((pt) => {
        const p = txPoint(pt);
        trackBound(p);
        return p;
      });
      entLines.push(...emitPolyline('INTERIOR_LAYOUT', pts, true, options.version, handle, prec));
      if (options.includeTexts && poly.group !== 'partition') {
        const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
        const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
        entLines.push(...emitText('INTERIOR_LABELS', { x: cx, y: cy }, options.asciiSafeNames ? sanitizeDxfName(poly.id, true) : poly.label, 0.2 * scale, handle, r12, prec));
      }
    }
  }

  // 4. Unified Project Entities
  const pointsMap = new Map<string, CadPoint>();
  const vrdNodeMap = new Map<string, Vec2>();
  for (const e of project.entities) {
    if (e.kind === 'point') pointsMap.set(e.id, e);
    if (e.kind === 'vrd_node') vrdNodeMap.set(e.id, e.position);
  }

  if (options.includeProjectEntities) {
    for (const e of project.entities) {
      const lyr = layerMap.get(e.layerId) ?? 'DRAW_GENERAL';
      if (e.kind === 'point' && options.includePoints) {
        const p = txPoint({ x: e.x, y: e.y });
        trackBound(p);
        entLines.push(...emitPoint(lyr, p, e.z * scale, handle, r12, prec));
        if (options.includeTexts) {
          entLines.push(...emitText(lyr, { x: p.x + 0.1 * scale, y: p.y + 0.08 * scale }, `${e.name ?? e.id} Z=${e.z.toFixed(2)}`, 0.14 * scale, handle, r12, prec));
        }
      } else if (e.kind === 'line') {
        const p1 = txPoint(e.start);
        const p2 = txPoint(e.end);
        trackBound(p1);
        trackBound(p2);
        entLines.push(...emitLine(lyr, p1, p2, handle, r12, prec, (e.z1 ?? 0) * scale, (e.z2 ?? 0) * scale));
      } else if (e.kind === 'polyline') {
        const pts = e.vertices.map((v) => {
          const p = txPoint(v);
          trackBound(p);
          return p;
        });
        entLines.push(...emitPolyline(lyr, pts, e.closed, options.version, handle, prec, e.bulges, (e.elevation ?? 0) * scale));
      } else if (e.kind === 'polygon' && !e.isParcel) {
        const pts = e.vertices.map((v) => {
          const p = txPoint(v);
          trackBound(p);
          return p;
        });
        entLines.push(...emitPolyline(lyr, pts, true, options.version, handle, prec, undefined, (e.elevation ?? 0) * scale));
      } else if (e.kind === 'text' && options.includeTexts) {
        const p = txPoint(e.position);
        trackBound(p);
        entLines.push(
          ...emitText(
            lyr,
            p,
            options.asciiSafeNames ? sanitizeDxfName(e.text, true).replace(/_/g, ' ') : e.text,
            e.size * scale,
            handle,
            r12,
            prec,
            e.rotationDeg ?? 0
          )
        );
      } else if (e.kind === 'block') {
        const p = txPoint(e.position);
        trackBound(p);
        if (options.includeBlocks) {
          entLines.push(...emitInsert(lyr, blockNameForSymbol(e.symbol), p, e.scale, e.rotationDeg, handle, r12, prec));
        } else {
          entLines.push(...emitCircle(lyr, p, 0.25 * scale * e.scale, handle, r12, prec));
        }
      } else if (e.kind === 'vrd_node' && options.includeVrd) {
        const p = txPoint(e.position);
        trackBound(p);
        entLines.push(...emitCircle(lyr, p, 0.22 * scale, handle, r12, prec, e.invertElevation * scale));
        if (options.includeTexts) {
          entLines.push(...emitText(lyr, { x: p.x + 0.25 * scale, y: p.y }, `RAD=${e.invertElevation.toFixed(2)}`, 0.16 * scale, handle, r12, prec));
        }
      } else if (e.kind === 'vrd_pipe' && options.includeVrd) {
        const a = vrdNodeMap.get(e.fromNodeId);
        const b = vrdNodeMap.get(e.toNodeId);
        if (a && b) {
          entLines.push(...emitLine(lyr, txPoint(a), txPoint(b), handle, r12, prec));
        }
      }
    }
  }

  // 5. TIN Triangles as real 3DFACE entities
  if (options.includeTinFaces && project.tin) {
    const lyr = layerMap.get('layer_tin') ?? 'MNT_TIN_CONTOURS';
    for (const tri of project.tin.triangles) {
      const pa = pointsMap.get(tri.a);
      const pb = pointsMap.get(tri.b);
      const pc = pointsMap.get(tri.c);
      if (!pa || !pb || !pc) continue;
      const wa = txPoint({ x: pa.x, y: pa.y });
      const wb = txPoint({ x: pb.x, y: pb.y });
      const wc = txPoint({ x: pc.x, y: pc.y });
      entLines.push(
        ...emit3DFace(
          lyr,
          { x: wa.x, y: wa.y, z: pa.z * scale },
          { x: wb.x, y: wb.y, z: pb.z * scale },
          { x: wc.x, y: wc.y, z: pc.z * scale },
          handle,
          r12,
          prec
        )
      );
    }
  }

  // 6. Contour Lines with elevation
  if (options.includeContours && project.contours.length > 0) {
    const lyr = layerMap.get('layer_tin') ?? 'MNT_TIN_CONTOURS';
    for (const c of project.contours) {
      for (const [s1, s2] of c.segments) {
        entLines.push(...emitLine(lyr, txPoint(s1), txPoint(s2), handle, r12, prec, c.elevation * scale, c.elevation * scale));
      }
    }
  }

  // 7. Optional Drawing Border Frame & Cartouche Text
  if (options.includeFrame && Number.isFinite(minX)) {
    const pad = 1.6 * scale;
    const fPts: Vec2[] = [
      { x: minX - pad, y: minY - pad },
      { x: maxX + pad, y: minY - pad },
      { x: maxX + pad, y: maxY + pad },
      { x: minX - pad, y: maxY + pad },
    ];
    entLines.push(...emitPolyline('CARTOUCHE_FRAME', fPts, true, options.version, handle, prec));
    entLines.push(
      ...emitText(
        'CARTOUCHE_FRAME',
        { x: minX - pad * 0.85, y: maxY + pad * 0.35 },
        `${project.cartouche.parcelRef} | 1:${project.cartouche.scaleDenom} | ${project.cartouche.dateStr}`,
        0.3 * scale,
        handle,
        r12,
        prec
      )
    );
  }

  // Assemble full DXF sections
  const sections: string[] = [];

  // HEADER
  sections.push(
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER', '1', options.version,
    '9', '$INSUNITS', '70', String(unitToInsunits(options.units)),
    '9', '$MEASUREMENT', '70', '1'
  );
  if (options.version === 'AC1027') {
    sections.push('9', '$DWGCODEPAGE', '3', 'UTF-8');
  }
  if (Number.isFinite(minX)) {
    sections.push(
      '9', '$EXTMIN', '10', fmt(minX, prec), '20', fmt(minY, prec), '30', '0.0',
      '9', '$EXTMAX', '10', fmt(maxX, prec), '20', fmt(maxY, prec), '30', '0.0'
    );
  }
  sections.push('0', 'ENDSEC');

  // TABLES (LTYPE + LAYER)
  if (options.includeTables) {
    sections.push('0', 'SECTION', '2', 'TABLES');
    // LTYPE table
    sections.push('0', 'TABLE', '2', 'LTYPE');
    if (!r12) sections.push('5', handle(), '100', 'AcDbSymbolTable');
    sections.push('70', '4');
    const ltypes = [
      { name: 'CONTINUOUS', desc: 'Solid line', pattern: [] as number[] },
      { name: 'DASHED', desc: 'Dashed __ __ __', pattern: [0.5, -0.25] },
      { name: 'DOT', desc: 'Dotted . . .', pattern: [0.0, -0.25] },
      { name: 'DASHDOT', desc: 'Dash dot __ . __', pattern: [0.5, -0.2, 0.0, -0.2] },
    ];
    for (const lt of ltypes) {
      sections.push('0', 'LTYPE');
      if (!r12) sections.push('5', handle(), '100', 'AcDbSymbolTableRecord', '100', 'AcDbLinetypeTableRecord');
      sections.push('2', lt.name, '70', '0', '3', lt.desc, '72', '65', '73', String(lt.pattern.length));
      const patLen = lt.pattern.reduce((a, b) => a + Math.abs(b), 0);
      sections.push('40', fmt(patLen, 2));
      for (const seg of lt.pattern) {
        sections.push('49', fmt(seg, 2));
      }
    }
    sections.push('0', 'ENDTAB');

    // LAYER table
    const allLayers: { name: string; color: number; lineStyle: LayerLineStyle }[] = [
      { name: '0', color: 7, lineStyle: 'solid' },
      ...project.layers.map((l) => ({
        name: layerMap.get(l.id) ?? sanitizeDxfName(l.name, options.asciiSafeNames),
        color: hexToAci(l.color),
        lineStyle: l.lineStyle,
      })),
      ...extraLayers,
    ];
    const dedupLayers = new Map<string, { name: string; color: number; lineStyle: LayerLineStyle }>();
    for (const l of allLayers) {
      const k = l.name.toUpperCase();
      if (!dedupLayers.has(k)) dedupLayers.set(k, l);
    }

    sections.push('0', 'TABLE', '2', 'LAYER');
    if (!r12) sections.push('5', handle(), '100', 'AcDbSymbolTable');
    sections.push('70', String(dedupLayers.size));
    for (const l of dedupLayers.values()) {
      sections.push('0', 'LAYER');
      if (!r12) sections.push('5', handle(), '100', 'AcDbSymbolTableRecord', '100', 'AcDbLayerTableRecord');
      sections.push('2', l.name, '70', '0', '62', String(l.color), '6', dxfLineStyleName(l.lineStyle));
    }
    sections.push('0', 'ENDTAB');
    sections.push('0', 'ENDSEC');
  }

  // BLOCKS
  if (options.includeBlocks) {
    sections.push(...emitBlockDefinitions(handle, options.version, scale));
  }

  // ENTITIES
  sections.push('0', 'SECTION', '2', 'ENTITIES', ...entLines, '0', 'ENDSEC');
  sections.push('0', 'EOF');
  return sections.join('\n');
}

/** Parse ASCII DXF into CadLayer + CadEntity structures */
export function parseDXF(rawText: string): DxfParseResult {
  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: { code: number; val: string }[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code)) continue;
    pairs.push({ code, val: lines[i + 1].trim() });
  }

  let version = 'UNKNOWN';
  let unitsCode: number | null = null;
  let section = '';
  let inLayerTable = false;
  const warnings: string[] = [];
  const layers: CadLayer[] = [];
  const layerNameToId = new Map<string, string>();
  const entities: CadEntity[] = [];
  const entityCounts: Record<string, number> = {};

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const touch = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const ensureLayer = (rawName: string): string => {
    const name = rawName.trim() || '0';
    const key = name.toUpperCase();
    const existing = layerNameToId.get(key);
    if (existing) return existing;
    const id = `dxf_lyr_${sanitizeDxfName(name, true).toLowerCase()}`;
    layerNameToId.set(key, id);
    layers.push({
      id,
      name,
      color: '#1E293B',
      lineStyle: 'solid',
      lineWidth: 1.5,
      visible: true,
      locked: false,
    });
    return id;
  };

  let i = 0;
  let entSeq = 1;
  while (i < pairs.length) {
    const { code, val } = pairs[i];
    if (code === 0 && val === 'SECTION' && i + 1 < pairs.length && pairs[i + 1].code === 2) {
      section = pairs[i + 1].val.toUpperCase();
      i += 2;
      continue;
    }
    if (code === 0 && val === 'ENDSEC') {
      section = '';
      inLayerTable = false;
      i++;
      continue;
    }

    if (section === 'HEADER') {
      if (code === 9 && val === '$ACADVER' && i + 1 < pairs.length) {
        version = pairs[i + 1].val;
        i += 2;
        continue;
      }
      if (code === 9 && val === '$INSUNITS' && i + 1 < pairs.length) {
        const u = Number(pairs[i + 1].val);
        if (Number.isFinite(u)) unitsCode = u;
        i += 2;
        continue;
      }
    }

    if (section === 'TABLES') {
      if (code === 0 && val === 'TABLE' && i + 1 < pairs.length && pairs[i + 1].code === 2) {
        inLayerTable = pairs[i + 1].val.toUpperCase() === 'LAYER';
        i += 2;
        continue;
      }
      if (code === 0 && val === 'ENDTAB') {
        inLayerTable = false;
        i++;
        continue;
      }
      if (inLayerTable && code === 0 && val === 'LAYER') {
        let name = '0';
        let aci = 7;
        let ltype = 'CONTINUOUS';
        let j = i + 1;
        while (j < pairs.length && pairs[j].code !== 0) {
          if (pairs[j].code === 2) name = pairs[j].val;
          if (pairs[j].code === 62) aci = Number(pairs[j].val) || 7;
          if (pairs[j].code === 6) ltype = pairs[j].val.toUpperCase();
          j++;
        }
        const key = name.toUpperCase();
        const id = `dxf_lyr_${sanitizeDxfName(name, true).toLowerCase()}`;
        if (!layerNameToId.has(key)) {
          layerNameToId.set(key, id);
          layers.push({
            id,
            name,
            color: aciToHex(aci),
            lineStyle: ltype.includes('DASH') && ltype.includes('DOT')
              ? 'dashdot'
              : ltype.includes('DASH')
              ? 'dashed'
              : ltype.includes('DOT')
              ? 'dotted'
              : 'solid',
            lineWidth: 1.5,
            visible: aci >= 0,
            locked: false,
          });
        }
        i = j;
        continue;
      }
    }

    if (section === 'ENTITIES' && code === 0) {
      if (entities.length >= MAX_DXF_ENTITIES) {
        warnings.push(`تم الوصول إلى الحد الأقصى للاستيراد (${MAX_DXF_ENTITIES} عنصر).`);
        break;
      }
      const kind = val.toUpperCase();
      let j = i + 1;
      const fields: { code: number; val: string }[] = [];
      while (j < pairs.length && pairs[j].code !== 0) {
        fields.push(pairs[j]);
        j++;
      }

      const getVal = (c: number, fallback = '') => fields.find((f) => f.code === c)?.val ?? fallback;
      const layerName = getVal(8, '0');
      const layerId = ensureLayer(layerName);
      entityCounts[kind] = (entityCounts[kind] ?? 0) + 1;

      if (kind === 'LINE') {
        const x1 = Number(getVal(10, '0'));
        const y1 = Number(getVal(20, '0'));
        const z1 = Number(getVal(30, '0'));
        const x2 = Number(getVal(11, '0'));
        const y2 = Number(getVal(21, '0'));
        const z2 = Number(getVal(31, '0'));
        touch(x1, y1);
        touch(x2, y2);
        const ent: CadLine = {
          id: `dxf_line_${entSeq++}`,
          kind: 'line',
          layerId,
          start: { x: x1, y: y1 },
          end: { x: x2, y: y2 },
          z1,
          z2,
        };
        entities.push(ent);
      } else if (kind === 'POINT') {
        const x = Number(getVal(10, '0'));
        const y = Number(getVal(20, '0'));
        const z = Number(getVal(30, '0'));
        touch(x, y);
        entities.push({
          id: `dxf_pt_${entSeq++}`,
          kind: 'point',
          layerId,
          name: `DP${entSeq}`,
          x,
          y,
          z,
          code: 'DXF',
        });
      } else if (kind === 'TEXT' || kind === 'MTEXT') {
        const x = Number(getVal(10, '0'));
        const y = Number(getVal(20, '0'));
        const size = Number(getVal(40, '0.25')) || 0.25;
        const rot = Number(getVal(50, '0')) || 0;
        const text = getVal(1, '').replace(/\\P/g, ' ');
        touch(x, y);
        if (text) {
          entities.push({
            id: `dxf_txt_${entSeq++}`,
            kind: 'text',
            layerId,
            position: { x, y },
            text,
            size,
            rotationDeg: rot,
            category: 'label',
          } satisfies CadText);
        }
      } else if (kind === 'CIRCLE') {
        const cx = Number(getVal(10, '0'));
        const cy = Number(getVal(20, '0'));
        const r = Number(getVal(40, '0.25')) || 0.25;
        const segs = 24;
        const verts: Vec2[] = [];
        for (let k = 0; k < segs; k++) {
          const a = (k / segs) * Math.PI * 2;
          const vx = cx + Math.cos(a) * r;
          const vy = cy + Math.sin(a) * r;
          touch(vx, vy);
          verts.push({ x: vx, y: vy });
        }
        entities.push({
          id: `dxf_circ_${entSeq++}`,
          kind: 'polyline',
          layerId,
          name: `دائرة R=${r.toFixed(2)}`,
          vertices: verts,
          closed: true,
        } satisfies CadPolyline);
      } else if (kind === 'LWPOLYLINE') {
        const flags = Number(getVal(70, '0')) || 0;
        const closed = (flags & 1) === 1;
        const verts: Vec2[] = [];
        const bulges: number[] = [];
        let curX: number | null = null;
        for (const f of fields) {
          if (f.code === 10) {
            curX = Number(f.val);
          } else if (f.code === 20 && curX !== null) {
            const y = Number(f.val);
            touch(curX, y);
            verts.push({ x: curX, y });
            bulges.push(0);
            curX = null;
          } else if (f.code === 42 && bulges.length > 0) {
            bulges[bulges.length - 1] = Number(f.val) || 0;
          }
        }
        if (verts.length >= 2) {
          if (closed && verts.length >= 3 && bulges.every((b) => Math.abs(b) < 1e-6)) {
            entities.push({
              id: `dxf_pg_${entSeq++}`,
              kind: 'polygon',
              layerId,
              name: `مضلع DXF`,
              vertices: verts,
              hatch: 'none',
            } satisfies CadPolygon);
          } else {
            entities.push({
              id: `dxf_pl_${entSeq++}`,
              kind: 'polyline',
              layerId,
              name: `مسار DXF`,
              vertices: verts,
              bulges,
              closed,
            } satisfies CadPolyline);
          }
        }
      } else if (kind === 'POLYLINE') {
        const flags = Number(getVal(70, '0')) || 0;
        const closed = (flags & 1) === 1;
        const verts: Vec2[] = [];
        const bulges: number[] = [];
        let k = j;
        while (k < pairs.length) {
          if (pairs[k].code === 0 && pairs[k].val.toUpperCase() === 'VERTEX') {
            let vx = 0, vy = 0, vb = 0;
            let m = k + 1;
            while (m < pairs.length && pairs[m].code !== 0) {
              if (pairs[m].code === 10) vx = Number(pairs[m].val);
              if (pairs[m].code === 20) vy = Number(pairs[m].val);
              if (pairs[m].code === 42) vb = Number(pairs[m].val) || 0;
              m++;
            }
            touch(vx, vy);
            verts.push({ x: vx, y: vy });
            bulges.push(vb);
            k = m;
            continue;
          }
          if (pairs[k].code === 0 && pairs[k].val.toUpperCase() === 'SEQEND') {
            k++;
            break;
          }
          k++;
        }
        if (verts.length >= 2) {
          entities.push({
            id: `dxf_pl_${entSeq++}`,
            kind: 'polyline',
            layerId,
            name: `مسار DXF`,
            vertices: verts,
            bulges,
            closed,
          } satisfies CadPolyline);
        }
        i = k;
        continue;
      } else if (kind === 'INSERT') {
        const bName = getVal(2, '').toUpperCase();
        const x = Number(getVal(10, '0'));
        const y = Number(getVal(20, '0'));
        const sx = Number(getVal(41, '1')) || 1;
        const rot = Number(getVal(50, '0')) || 0;
        touch(x, y);
        const symbol: BlockSymbolType = bName.includes('TREE')
          ? 'tree'
          : bName.includes('LAMP')
          ? 'lamp'
          : bName.includes('MANHOLE')
          ? 'manhole'
          : bName.includes('HYDRANT')
          ? 'hydrant'
          : bName.includes('POLE')
          ? 'pole'
          : 'monument';
        entities.push({
          id: `dxf_blk_${entSeq++}`,
          kind: 'block',
          layerId,
          name: bName || symbol,
          symbol,
          position: { x, y },
          rotationDeg: rot,
          scale: sx,
        } satisfies CadBlock);
      }

      i = j;
      continue;
    }

    i++;
  }

  return {
    version,
    unitsCode,
    layers,
    entities,
    warnings,
    stats: { totalPairs: pairs.length, entityCounts },
    bounds: Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null,
  };
}

/** Validate & audit raw DXF ASCII structure */
export function auditDxfText(rawText: string): DxfAuditResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const byteSize = new TextEncoder().encode(rawText).length;

  let sectionDepth = 0;
  let sectionCount = 0;
  let balancedSections = true;
  let hasEOF = false;
  let version = 'UNKNOWN';
  let unitsCode: number | null = null;
  const entityCounts: Record<string, number> = {};
  const layersDeclared = new Set<string>();
  const layersUsed = new Set<string>();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  let section = '';
  let inLayerTable = false;
  let openPolylines = 0;

  for (let i = 0; i + 1 < lines.length; i += 2) {
    const codeStr = lines[i].trim();
    const val = lines[i + 1].trim();
    const code = Number(codeStr);
    if (!Number.isInteger(code)) {
      if (codeStr !== '') {
        errors.push(`كود مجموعة غير صالح عند السطر ${i + 1}: "${codeStr}"`);
      }
      if (errors.length >= 10) break;
      continue;
    }

    if (code === 0 && val === 'EOF') {
      hasEOF = true;
      break;
    }
    if (code === 0 && val === 'SECTION') {
      sectionDepth++;
      sectionCount++;
      section = lines[i + 3]?.trim().toUpperCase() ?? '';
      i += 2;
      continue;
    }
    if (code === 0 && val === 'ENDSEC') {
      sectionDepth--;
      if (sectionDepth < 0) balancedSections = false;
      section = '';
      inLayerTable = false;
      continue;
    }
    if (section === 'HEADER' && code === 9 && val === '$ACADVER') {
      version = lines[i + 3]?.trim() ?? 'UNKNOWN';
    }
    if (section === 'HEADER' && code === 9 && val === '$INSUNITS') {
      const u = Number(lines[i + 3]?.trim());
      if (Number.isFinite(u)) unitsCode = u;
    }
    if (section === 'TABLES' && code === 0 && val === 'TABLE') {
      inLayerTable = (lines[i + 3]?.trim().toUpperCase() ?? '') === 'LAYER';
    }
    if (section === 'TABLES' && inLayerTable && code === 2 && lines[i - 2]?.trim() === '0') {
      layersDeclared.add(val);
    }
    if (section === 'TABLES' && inLayerTable && code === 0 && val === 'LAYER') {
      // look ahead for code 2
      for (let k = i + 2; k + 1 < lines.length; k += 2) {
        const c2 = Number(lines[k].trim());
        if (c2 === 0) break;
        if (c2 === 2) {
          layersDeclared.add(lines[k + 1].trim());
          break;
        }
      }
    }
    if (section === 'ENTITIES') {
      if (code === 0) {
        const u = val.toUpperCase();
        if (u === 'POLYLINE') openPolylines++;
        if (u === 'SEQEND') openPolylines--;
        if (u !== 'VERTEX' && u !== 'SEQEND') {
          entityCounts[u] = (entityCounts[u] ?? 0) + 1;
        }
      }
      if (code === 8) layersUsed.add(val);
      if (code === 10 || code === 11) {
        const x = Number(val);
        if (!Number.isFinite(x)) errors.push(`إحداثية X غير رقمية عند السطر ${i + 2}`);
        else {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
      if (code === 20 || code === 21) {
        const y = Number(val);
        if (!Number.isFinite(y)) errors.push(`إحداثية Y غير رقمية عند السطر ${i + 2}`);
        else {
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  if (sectionDepth !== 0) {
    balancedSections = false;
    errors.push('أقسام SECTION / ENDSEC غير متوازنة.');
  }
  if (!hasEOF) errors.push('الملف يفتقد علامة النهاية الإلزامية EOF.');
  if (version === 'UNKNOWN') warnings.push('لم يُعثر على إصدار $ACADVER في الترويسة.');
  if (openPolylines !== 0) errors.push('يوجد POLYLINE دون علامة الإغلاق SEQEND.');

  const missingLayers: string[] = [];
  if (layersDeclared.size > 0) {
    for (const used of layersUsed) {
      if (!layersDeclared.has(used) && used !== '0') missingLayers.push(used);
    }
    if (missingLayers.length > 0) {
      warnings.push(`طبقات مستخدمة غير معرّفة في جدول LAYER: ${missingLayers.slice(0, 5).join(', ')}`);
    }
  } else if (layersUsed.size > 0) {
    warnings.push('لا يحتوي الملف على جدول TABLES/LAYER (توصية: تفعيل R2000 مع جدول الطبقات).');
  }

  const totalEntities = Object.values(entityCounts).reduce((a, b) => a + b, 0);
  if (totalEntities === 0) warnings.push('قسم ENTITIES فارغ من العناصر الهندسية.');

  return {
    valid: errors.length === 0 && balancedSections && hasEOF,
    version,
    unitsCode,
    sectionCount,
    balancedSections,
    hasEOF,
    lineCount: lines.length,
    byteSize,
    entityCounts,
    totalEntities,
    layersDeclared: Array.from(layersDeclared),
    layersUsed: Array.from(layersUsed),
    missingLayers,
    errors,
    warnings,
    bounds: Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null,
  };
}

export interface DxfTemplateDef {
  id: string;
  title: string;
  description: string;
  build: () => CadEntity[];
}

export const DXF_TEMPLATES: DxfTemplateDef[] = [
  {
    id: 'rect_setback',
    title: 'قطعة 12×9 م مع ارتداد بنائي 1.5 م',
    description: 'يضيف مستطيل خارجي + حدود الارتداد الداخلي + محور وسطي.',
    build: () => [
      {
        id: `tpl_lot_${Date.now()}`,
        kind: 'polygon',
        layerId: 'layer_parcel',
        name: 'حدود القطعة (قالب)',
        vertices: [
          { x: 0, y: 0 },
          { x: 12, y: 0 },
          { x: 12, y: 9 },
          { x: 0, y: 9 },
        ],
        hatch: 'none',
      },
      {
        id: `tpl_setback_${Date.now() + 1}`,
        kind: 'polygon',
        layerId: 'layer_draw',
        name: 'منطقة البناء (ارتداد 1.5م)',
        vertices: [
          { x: 1.5, y: 1.5 },
          { x: 10.5, y: 1.5 },
          { x: 10.5, y: 7.5 },
          { x: 1.5, y: 7.5 },
        ],
        hatch: 'building',
      },
      {
        id: `tpl_axis_${Date.now() + 2}`,
        kind: 'line',
        layerId: 'layer_axis',
        name: 'محور أفقي',
        start: { x: -0.6, y: 4.5 },
        end: { x: 12.6, y: 4.5 },
      },
    ],
  },
  {
    id: 'road_corridor',
    title: 'ممر طرقي VRD بعرض 3 م مع رصيفين',
    description: 'يضيف حافتي الطريق، خط المحور، و3 أعمدة إنارة متوازية.',
    build: () => {
      const ts = Date.now();
      return [
        { id: `tpl_rd_n_${ts}`, kind: 'line', layerId: 'layer_draw', name: 'حافة شمال', start: { x: 0, y: 6.0 }, end: { x: 12, y: 6.0 } },
        { id: `tpl_rd_s_${ts + 1}`, kind: 'line', layerId: 'layer_draw', name: 'حافة جنوب', start: { x: 0, y: 3.0 }, end: { x: 12, y: 3.0 } },
        { id: `tpl_rd_ax_${ts + 2}`, kind: 'polyline', layerId: 'layer_axis', name: 'محور الطريق', vertices: [{ x: 0, y: 4.5 }, { x: 12, y: 4.5 }], closed: false, isAxis: true },
        { id: `tpl_rd_l1_${ts + 3}`, kind: 'block', layerId: 'layer_lighting', name: 'عمود إنارة', symbol: 'lamp', position: { x: 2, y: 6.35 }, rotationDeg: 0, scale: 1 },
        { id: `tpl_rd_l2_${ts + 4}`, kind: 'block', layerId: 'layer_lighting', name: 'عمود إنارة', symbol: 'lamp', position: { x: 6, y: 6.35 }, rotationDeg: 0, scale: 1 },
        { id: `tpl_rd_l3_${ts + 5}`, kind: 'block', layerId: 'layer_lighting', name: 'عمود إنارة', symbol: 'lamp', position: { x: 10, y: 6.35 }, rotationDeg: 0, scale: 1 },
      ];
    },
  },
  {
    id: 'green_buffer',
    title: 'حزام أخضر ومشجر مع نقاط مسح',
    description: 'منطقة خضراء مهشّرة مع 4 أشجار متباعدة على الشريط الشمالي.',
    build: () => {
      const ts = Date.now();
      return [
        {
          id: `tpl_gr_poly_${ts}`,
          kind: 'polygon',
          layerId: 'layer_green',
          name: 'شريط أخضر',
          vertices: [
            { x: 3.0, y: 0.4 },
            { x: 10.2, y: 0.4 },
            { x: 10.2, y: 2.1 },
            { x: 3.0, y: 2.1 },
          ],
          hatch: 'green',
        },
        { id: `tpl_tr1_${ts + 1}`, kind: 'block', layerId: 'layer_green', name: 'شجرة', symbol: 'tree', position: { x: 4.0, y: 1.25 }, rotationDeg: 0, scale: 1 },
        { id: `tpl_tr2_${ts + 2}`, kind: 'block', layerId: 'layer_green', name: 'شجرة', symbol: 'tree', position: { x: 5.8, y: 1.25 }, rotationDeg: 0, scale: 1 },
        { id: `tpl_tr3_${ts + 3}`, kind: 'block', layerId: 'layer_green', name: 'شجرة', symbol: 'tree', position: { x: 7.6, y: 1.25 }, rotationDeg: 0, scale: 1 },
        { id: `tpl_tr4_${ts + 4}`, kind: 'block', layerId: 'layer_green', name: 'شجرة', symbol: 'tree', position: { x: 9.4, y: 1.25 }, rotationDeg: 0, scale: 1 },
      ];
    },
  },
];

/** Shift & scale entities when converting units or origin offset */
export function transformEntities(
  entities: CadEntity[],
  dx: number,
  dy: number,
  scale = 1
): CadEntity[] {
  const tx = (p: Vec2): Vec2 => ({ x: (p.x + dx) * scale, y: (p.y + dy) * scale });
  return entities.map((e) => {
    if (e.kind === 'point') return { ...e, x: (e.x + dx) * scale, y: (e.y + dy) * scale };
    if (e.kind === 'line') return { ...e, start: tx(e.start), end: tx(e.end) };
    if (e.kind === 'polyline') return { ...e, vertices: e.vertices.map(tx) };
    if (e.kind === 'polygon') return { ...e, vertices: e.vertices.map(tx) };
    if (e.kind === 'block') return { ...e, position: tx(e.position), scale: e.scale * scale };
    if (e.kind === 'vrd_node') return { ...e, position: tx(e.position) };
    if (e.kind === 'text') return { ...e, position: tx(e.position), size: e.size * scale };
    return e;
  });
}
