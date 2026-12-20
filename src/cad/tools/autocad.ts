import type {
  BlockSymbolType,
  CadEntity,
  CadLayer,
  CadLine,
  CadPolygon,
  CadPolyline,
  HatchPatternId,
  OsnapMode,
  Vec2,
} from '../model';

export const BLOCK_CATALOG: { id: BlockSymbolType; label: string; defaultLayer: string }[] = [
  { id: 'tree', label: 'شجرة', defaultLayer: 'layer_green' },
  { id: 'lamp', label: 'عمود إنارة', defaultLayer: 'layer_lighting' },
  { id: 'manhole', label: 'بالوعة / ريكار', defaultLayer: 'layer_vrd_sewer' },
  { id: 'monument', label: 'نصب / بورن', defaultLayer: 'layer_parcel' },
  { id: 'hydrant', label: 'فوهة إطفاء', defaultLayer: 'layer_vrd_water' },
  { id: 'pole', label: 'عمود كهربائي', defaultLayer: 'layer_lighting' },
];

export const HATCH_CATALOG: { id: HatchPatternId; label: string; color: string }[] = [
  { id: 'none', label: 'بدون تهشير', color: '#94A3B8' },
  { id: 'building', label: 'مبانٍ (خطوط 45°)', color: '#B91C1C' },
  { id: 'road', label: 'طرق وإسفلت', color: '#475569' },
  { id: 'green', label: 'مساحات خضراء', color: '#15803D' },
  { id: 'concrete', label: 'خرسانة مسلحة', color: '#64748B' },
  { id: 'water', label: 'مياه / أحواض', color: '#0284C7' },
];

export function dist2(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Tool 1: Polyline exact length (supports optional arc bulges: tan(theta/4)) */
export function computePolylineLength(vertices: Vec2[], closed = false, bulges?: number[]): number {
  if (vertices.length < 2) return 0;
  const count = closed ? vertices.length : vertices.length - 1;
  let total = 0;
  for (let i = 0; i < count; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const chord = dist2(a, b);
    const bulge = bulges?.[i] ?? 0;
    if (Math.abs(bulge) < 1e-6 || chord < 1e-9) {
      total += chord;
    } else {
      const theta = 4 * Math.atan(Math.abs(bulge));
      const radius = chord / (2 * Math.sin(theta / 2));
      total += radius * theta;
    }
  }
  return total;
}

/** Tool 1 helper: Convert segment with bulge to SVG arc command */
export function segmentToSvgPath(a: Vec2, b: Vec2, bulge = 0): string {
  if (Math.abs(bulge) < 1e-6) {
    return `L ${b.x.toFixed(4)} ${b.y.toFixed(4)}`;
  }
  const chord = dist2(a, b);
  const theta = 4 * Math.atan(Math.abs(bulge));
  const r = chord / (2 * Math.sin(theta / 2));
  const largeArc = Math.abs(bulge) > 1 ? 1 : 0;
  const sweep = bulge > 0 ? 1 : 0;
  return `A ${r.toFixed(4)} ${r.toFixed(4)} 0 ${largeArc} ${sweep} ${b.x.toFixed(4)} ${b.y.toFixed(4)}`;
}

/** Line-line intersection (infinite lines) */
export function intersectInfiniteLines(
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  p4: Vec2
): { point: Vec2; t: number; u: number } | null {
  const dx1 = p2.x - p1.x;
  const dy1 = p2.y - p1.y;
  const dx2 = p4.x - p3.x;
  const dy2 = p4.y - p3.y;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((p3.x - p1.x) * dy2 - (p3.y - p1.y) * dx2) / denom;
  const u = ((p3.x - p1.x) * dy1 - (p3.y - p1.y) * dx1) / denom;
  return {
    point: { x: p1.x + t * dx1, y: p1.y + t * dy1 },
    t,
    u,
  };
}

/** Segment-segment intersection (bounded 0..1) */
export function intersectSegments(p1: Vec2, p2: Vec2, p3: Vec2, p4: Vec2): Vec2 | null {
  const res = intersectInfiniteLines(p1, p2, p3, p4);
  if (!res) return null;
  if (res.t >= -1e-6 && res.t <= 1 + 1e-6 && res.u >= -1e-6 && res.u <= 1 + 1e-6) {
    return res.point;
  }
  return null;
}

/** Tool 2: Offset for lines, polylines, and polygons with mitered corner joins */
export function offsetPolyline(vertices: Vec2[], distanceM: number, closed = false): Vec2[] {
  if (vertices.length < 2 || Math.abs(distanceM) < 1e-6) return vertices.map((v) => ({ ...v }));
  const n = vertices.length;
  const segCount = closed ? n : n - 1;

  const normals: Vec2[] = [];
  for (let i = 0; i < segCount; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) {
      normals.push({ x: 0, y: 0 });
    } else {
      normals.push({ x: -dy / len, y: dx / len });
    }
  }

  const shiftedSegs = Array.from({ length: segCount }, (_, i) => {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    const nm = normals[i];
    return {
      p1: { x: a.x + nm.x * distanceM, y: a.y + nm.y * distanceM },
      p2: { x: b.x + nm.x * distanceM, y: b.y + nm.y * distanceM },
    };
  });

  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    if (!closed && i === 0) {
      out.push(shiftedSegs[0].p1);
      continue;
    }
    if (!closed && i === n - 1) {
      out.push(shiftedSegs[segCount - 1].p2);
      continue;
    }
    const prevIdx = (i - 1 + segCount) % segCount;
    const currIdx = i % segCount;
    const sPrev = shiftedSegs[prevIdx];
    const sCurr = shiftedSegs[currIdx];
    const inter = intersectInfiniteLines(sPrev.p1, sPrev.p2, sCurr.p1, sCurr.p2);
    if (inter && dist2(inter.point, vertices[i]) <= Math.abs(distanceM) * 4.5 + 0.01) {
      out.push(inter.point);
    } else {
      out.push({
        x: (sPrev.p2.x + sCurr.p1.x) / 2,
        y: (sPrev.p2.y + sCurr.p1.y) / 2,
      });
    }
  }
  return out;
}

export function createOffsetEntity(entity: CadEntity, distanceM: number, newId: string): CadEntity | null {
  if (entity.kind === 'line') {
    const pts = offsetPolyline([entity.start, entity.end], distanceM, false);
    const out: CadLine = { ...entity, id: newId, name: `${entity.name ?? 'خط'} (موازي)`, start: pts[0], end: pts[1] };
    return out;
  }
  if (entity.kind === 'polyline') {
    const pts = offsetPolyline(entity.vertices, distanceM, entity.closed);
    const out: CadPolyline = { ...entity, id: newId, name: `${entity.name ?? 'مسار'} (موازي)`, vertices: pts, isAxis: false };
    return out;
  }
  if (entity.kind === 'polygon') {
    const pts = offsetPolyline(entity.vertices, distanceM, true);
    const out: CadPolygon = { ...entity, id: newId, name: `${entity.name ?? 'مضلع'} (موازي)`, vertices: pts, isParcel: false };
    return out;
  }
  return null;
}

function extractSegments(entities: CadEntity[], excludeId?: string): [Vec2, Vec2][] {
  const segs: [Vec2, Vec2][] = [];
  for (const e of entities) {
    if (e.id === excludeId) continue;
    if (e.kind === 'line') {
      segs.push([e.start, e.end]);
    } else if (e.kind === 'polyline' || e.kind === 'polygon') {
      const closed = e.kind === 'polygon' || e.closed;
      const count = closed ? e.vertices.length : e.vertices.length - 1;
      for (let i = 0; i < count; i++) {
        segs.push([e.vertices[i], e.vertices[(i + 1) % e.vertices.length]]);
      }
    }
  }
  return segs;
}

/** Tool 3: Trim a line entity back to the nearest intersection relative to the clicked end */
export function trimLineEntity(
  target: CadLine,
  clickPt: Vec2,
  allEntities: CadEntity[]
): CadLine | null {
  const cutters = extractSegments(allEntities, target.id);
  const hits: { t: number; point: Vec2 }[] = [];
  for (const [c1, c2] of cutters) {
    const res = intersectInfiniteLines(target.start, target.end, c1, c2);
    if (res && res.t > 1e-4 && res.t < 1 - 1e-4 && res.u >= -1e-4 && res.u <= 1 + 1e-4) {
      hits.push({ t: res.t, point: res.point });
    }
  }
  if (hits.length === 0) return null;
  const distToStart = dist2(clickPt, target.start);
  const distToEnd = dist2(clickPt, target.end);
  if (distToStart <= distToEnd) {
    // Trim start forward to smallest t
    hits.sort((a, b) => a.t - b.t);
    return { ...target, start: hits[0].point };
  }
  // Trim end backward to largest t
  hits.sort((a, b) => b.t - a.t);
  return { ...target, end: hits[0].point };
}

/** Tool 3: Extend a line entity forward to the first cutting edge */
export function extendLineEntity(
  target: CadLine,
  clickPt: Vec2,
  allEntities: CadEntity[]
): CadLine | null {
  const cutters = extractSegments(allEntities, target.id);
  const distToStart = dist2(clickPt, target.start);
  const distToEnd = dist2(clickPt, target.end);
  const extendEnd = distToEnd <= distToStart;

  const hits: { dist: number; point: Vec2 }[] = [];
  for (const [c1, c2] of cutters) {
    const res = intersectInfiniteLines(target.start, target.end, c1, c2);
    if (!res || res.u < -1e-4 || res.u > 1 + 1e-4) continue;
    if (extendEnd && res.t > 1 + 1e-4) {
      hits.push({ dist: dist2(target.end, res.point), point: res.point });
    } else if (!extendEnd && res.t < -1e-4) {
      hits.push({ dist: dist2(target.start, res.point), point: res.point });
    }
  }
  if (hits.length === 0) return null;
  hits.sort((a, b) => a.dist - b.dist);
  return extendEnd ? { ...target, end: hits[0].point } : { ...target, start: hits[0].point };
}

export interface SnapResult {
  point: Vec2;
  mode: OsnapMode;
  label: string;
}

/** Tool 4: Object Snap (OSNAP) engine */
export function findOsnapPoint(
  cursor: Vec2,
  entities: CadEntity[],
  modes: Record<OsnapMode, boolean>,
  toleranceM: number,
  referencePt?: Vec2
): SnapResult | null {
  let best: SnapResult | null = null;
  let bestDist = toleranceM;

  const check = (pt: Vec2, mode: OsnapMode, label: string) => {
    const d = dist2(cursor, pt);
    if (d < bestDist) {
      bestDist = d;
      best = { point: pt, mode, label };
    }
  };

  const segs = extractSegments(entities);

  for (const e of entities) {
    if (e.kind === 'point' && modes.endpoint) {
      check({ x: e.x, y: e.y }, 'endpoint', 'نقطة');
    } else if (e.kind === 'block' && modes.center) {
      check(e.position, 'center', 'مركز رمز');
    } else if (e.kind === 'vrd_node' && modes.center) {
      check(e.position, 'center', 'عقدة');
    } else if (e.kind === 'line') {
      if (modes.endpoint) {
        check(e.start, 'endpoint', 'نهاية');
        check(e.end, 'endpoint', 'نهاية');
      }
      if (modes.midpoint) {
        check({ x: (e.start.x + e.end.x) / 2, y: (e.start.y + e.end.y) / 2 }, 'midpoint', 'منتصف');
      }
    } else if (e.kind === 'polyline' || e.kind === 'polygon') {
      if (modes.endpoint) {
        e.vertices.forEach((v) => check(v, 'endpoint', 'رأس'));
      }
      if (modes.midpoint) {
        const closed = e.kind === 'polygon' || e.closed;
        const count = closed ? e.vertices.length : e.vertices.length - 1;
        for (let i = 0; i < count; i++) {
          const a = e.vertices[i];
          const b = e.vertices[(i + 1) % e.vertices.length];
          check({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 'midpoint', 'منتصف');
        }
      }
      if (e.kind === 'polygon' && modes.center && e.vertices.length >= 3) {
        const cx = e.vertices.reduce((s, p) => s + p.x, 0) / e.vertices.length;
        const cy = e.vertices.reduce((s, p) => s + p.y, 0) / e.vertices.length;
        check({ x: cx, y: cy }, 'center', 'مركز مضلع');
      }
    }
  }

  if (modes.intersection && segs.length <= 80) {
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        const hit = intersectSegments(segs[i][0], segs[i][1], segs[j][0], segs[j][1]);
        if (hit) check(hit, 'intersection', 'تقاطع');
      }
    }
  }

  if (modes.perpendicular && referencePt) {
    for (const [a, b] of segs) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      if (l2 < 1e-9) continue;
      const t = ((referencePt.x - a.x) * dx + (referencePt.y - a.y) * dy) / l2;
      if (t >= 0 && t <= 1) {
        check({ x: a.x + t * dx, y: a.y + t * dy }, 'perpendicular', 'عمودي');
      }
    }
  }

  return best;
}

/** Tool 5: Layers helper */
export function createLayer(name: string, color = '#0EA5E9', existingCount = 0): CadLayer {
  return {
    id: `layer_${Date.now()}_${existingCount}`,
    name: name.trim() || `طبقة ${existingCount + 1}`,
    color,
    lineStyle: 'solid',
    lineWidth: 1.4,
    visible: true,
    locked: false,
  };
}
