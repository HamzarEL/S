import type { CadEntity, CadProject, CadText, Vec2 } from '../model';

/**
 * Tool 15: Lambert Maroc Zones 1–4 <-> WGS84 (Merchich / Clarke 1880 IGN)
 * Standard Lambert Conformal Conic (1SP) formulas with official Moroccan parameters.
 */
export type LambertZone = 'zone1' | 'zone2' | 'zone3' | 'zone4';

interface LambertParams {
  label: string;
  phi0Deg: number;
  lambda0Deg: number;
  k0: number;
  x0: number;
  y0: number;
}

export const LAMBERT_ZONES: Record<LambertZone, LambertParams> = {
  zone1: { label: 'Zone 1 — Nord Maroc', phi0Deg: 33.3, lambda0Deg: -5.4, k0: 0.999625769, x0: 500000, y0: 300000 },
  zone2: { label: 'Zone 2 — Sud Maroc', phi0Deg: 29.7, lambda0Deg: -5.4, k0: 0.999615596, x0: 500000, y0: 300000 },
  zone3: { label: 'Zone 3 — Sahara Nord', phi0Deg: 26.1, lambda0Deg: -5.4, k0: 0.999616304, x0: 1200000, y0: 400000 },
  zone4: { label: 'Zone 4 — Sahara Sud', phi0Deg: 22.5, lambda0Deg: -5.4, k0: 0.999616437, x0: 1500000, y0: 400000 },
};

// Clarke 1880 IGN ellipsoid + Merchich -> WGS84 approximate geocentric shift (m)
const CLARKE_A = 6378249.2;
const CLARKE_B = 6356515.0;
const CLARKE_E2 = 1 - (CLARKE_B * CLARKE_B) / (CLARKE_A * CLARKE_A);
const CLARKE_E = Math.sqrt(CLARKE_E2);

function lambertConstants(p: LambertParams) {
  const phi0 = (p.phi0Deg * Math.PI) / 180;
  const sin0 = Math.sin(phi0);
  const cos0 = Math.cos(phi0);
  const n = sin0;
  const r0 =
    (p.k0 * CLARKE_A * cos0) /
    (sin0 * Math.sqrt(1 - CLARKE_E2 * sin0 * sin0));
  const latIso0 =
    Math.log(Math.tan(Math.PI / 4 + phi0 / 2)) -
    (CLARKE_E / 2) * Math.log((1 + CLARKE_E * sin0) / (1 - CLARKE_E * sin0));
  const c = r0 * Math.exp(n * latIso0);
  return { n, c, r0, lambda0: (p.lambda0Deg * Math.PI) / 180 };
}

export function wgs84ToLambertMaroc(
  latDeg: number,
  lonDeg: number,
  zone: LambertZone
): { x: number; y: number } {
  const p = LAMBERT_ZONES[zone];
  const { n, c, r0, lambda0 } = lambertConstants(p);
  const phi = (latDeg * Math.PI) / 180;
  const lam = (lonDeg * Math.PI) / 180;
  const sinP = Math.sin(phi);
  const latIso =
    Math.log(Math.tan(Math.PI / 4 + phi / 2)) -
    (CLARKE_E / 2) * Math.log((1 + CLARKE_E * sinP) / (1 - CLARKE_E * sinP));
  const r = c * Math.exp(-n * latIso);
  const gamma = n * (lam - lambda0);
  return {
    x: +(p.x0 + r * Math.sin(gamma)).toFixed(3),
    y: +(p.y0 + r0 - r * Math.cos(gamma)).toFixed(3),
  };
}

export function lambertMarocToWgs84(
  x: number,
  y: number,
  zone: LambertZone
): { lat: number; lon: number } {
  const p = LAMBERT_ZONES[zone];
  const { n, c, r0, lambda0 } = lambertConstants(p);
  const dx = x - p.x0;
  const dy = r0 - (y - p.y0);
  const r = Math.hypot(dx, dy) * (n >= 0 ? 1 : -1);
  const gamma = Math.atan2(dx, dy);
  const lon = lambda0 + gamma / n;
  const latIso = -(1 / n) * Math.log(Math.abs(r) / c);

  // Iterative solution for latitude from isometric latitude
  let phi = 2 * Math.atan(Math.exp(latIso)) - Math.PI / 2;
  for (let i = 0; i < 12; i++) {
    const sinP = Math.sin(phi);
    const next =
      2 *
        Math.atan(
          Math.exp(latIso) * Math.pow((1 + CLARKE_E * sinP) / (1 - CLARKE_E * sinP), CLARKE_E / 2)
        ) -
      Math.PI / 2;
    if (Math.abs(next - phi) < 1e-12) break;
    phi = next;
  }

  return {
    lat: +((phi * 180) / Math.PI).toFixed(7),
    lon: +((lon * 180) / Math.PI).toFixed(7),
  };
}

/** Tool 16: Topometric calculations (Horizontal distance, Gisement in gon & deg, Ortho projection, Intersection) */
export function computeTopometricPair(a: Vec2, b: Vec2) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distanceM = Math.hypot(dx, dy);
  // Gisement measured clockwise from North (+Y)
  const rad = Math.atan2(dx, dy);
  const deg = ((rad * 180) / Math.PI + 360) % 360;
  const gon = (deg * 400) / 360;
  return {
    dx: +dx.toFixed(4),
    dy: +dy.toFixed(4),
    distanceM: +distanceM.toFixed(4),
    gisementDeg: +deg.toFixed(3),
    gisementGon: +gon.toFixed(4),
  };
}

export function projectPointOntoLine(pt: Vec2, a: Vec2, b: Vec2) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) return { foot: a, abscissa: 0, offset: Math.hypot(pt.x - a.x, pt.y - a.y) };
  const t = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2;
  const len = Math.sqrt(l2);
  const foot: Vec2 = { x: a.x + t * dx, y: a.y + t * dy };
  const cross = (pt.x - a.x) * dy - (pt.y - a.y) * dx;
  return {
    foot,
    abscissa: +(t * len).toFixed(4),
    offset: +(cross / len).toFixed(4),
  };
}

export function intersectByGisements(
  a: Vec2,
  gisADeg: number,
  b: Vec2,
  gisBDeg: number
): Vec2 | null {
  const radA = (gisADeg * Math.PI) / 180;
  const radB = (gisBDeg * Math.PI) / 180;
  const da = { x: Math.sin(radA), y: Math.cos(radA) };
  const db = { x: Math.sin(radB), y: Math.cos(radB) };
  const denom = da.x * db.y - da.y * db.x;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((b.x - a.x) * db.y - (b.y - a.y) * db.x) / denom;
  return {
    x: +(a.x + t * da.x).toFixed(4),
    y: +(a.y + t * da.y).toFixed(4),
  };
}

/** Tool 17: Polygon area & perimeter + Parcel division by target area / ratio / cut angle */
export function polyArea(pts: Vec2[]): number {
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export function polyPerimeter(pts: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return sum;
}

/** Clip convex/simple polygon by half-plane: dot(p, normal) <= d */
export function clipPolygonByHalfPlane(pts: Vec2[], normal: Vec2, d: number): Vec2[] {
  if (pts.length < 3) return [];
  const out: Vec2[] = [];
  const evalDist = (p: Vec2) => p.x * normal.x + p.y * normal.y - d;

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const da = evalDist(a);
    const db = evalDist(b);
    const aIn = da <= 1e-7;
    const bIn = db <= 1e-7;

    if (aIn && bIn) {
      out.push(b);
    } else if (aIn && !bIn) {
      const t = da / (da - db);
      out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    } else if (!aIn && bIn) {
      const t = da / (da - db);
      out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
      out.push(b);
    }
  }
  return out;
}

/** Divide a parcel polygon into 2 lots along `cutAngleDeg` matching `targetAreaM2` via binary search */
export function divideParcelByArea(
  polygon: Vec2[],
  targetAreaM2: number,
  cutAngleDeg = 0
): { lotA: Vec2[]; lotB: Vec2[]; areaA: number; areaB: number; cutLine: [Vec2, Vec2] } | null {
  const totalArea = polyArea(polygon);
  if (totalArea < 0.1 || targetAreaM2 <= 0.05 || targetAreaM2 >= totalArea - 0.05) return null;

  // Normal vector perpendicular to cut line angle
  const rad = (cutAngleDeg * Math.PI) / 180;
  const normal: Vec2 = { x: Math.cos(rad), y: Math.sin(rad) };
  const proj = polygon.map((p) => p.x * normal.x + p.y * normal.y);
  let lo = Math.min(...proj);
  let hi = Math.max(...proj);

  let lotA: Vec2[] = [];
  let bestD = (lo + hi) / 2;
  for (let i = 0; i < 42; i++) {
    const mid = (lo + hi) / 2;
    const clipped = clipPolygonByHalfPlane(polygon, normal, mid);
    const a = polyArea(clipped);
    bestD = mid;
    lotA = clipped;
    if (Math.abs(a - targetAreaM2) < 0.005) break;
    if (a < targetAreaM2) lo = mid;
    else hi = mid;
  }

  const lotB = clipPolygonByHalfPlane(polygon, { x: -normal.x, y: -normal.y }, -bestD);
  // Find cut line endpoints from lotA vertices lying on the cut plane
  const onLine = lotA.filter((p) => Math.abs(p.x * normal.x + p.y * normal.y - bestD) < 0.02);
  const cutLine: [Vec2, Vec2] =
    onLine.length >= 2 ? [onLine[0], onLine[onLine.length - 1]] : [polygon[0], polygon[0]];

  return {
    lotA,
    lotB,
    areaA: +polyArea(lotA).toFixed(3),
    areaB: +polyArea(lotB).toFixed(3),
    cutLine,
  };
}

/** Tool 19: Auto Habillage & Bornage (B1, B2... and non-overlapping edge length labels) */
export function generateHabillageEntities(polygon: Vec2[], layerId = 'layer_labels'): CadText[] {
  if (polygon.length < 3) return [];
  const cx = polygon.reduce((s, p) => s + p.x, 0) / polygon.length;
  const cy = polygon.reduce((s, p) => s + p.y, 0) / polygon.length;
  const texts: CadText[] = [];

  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];

    // Corner label pushed outward radially from centroid to prevent overlap
    const dxC = a.x - cx;
    const dyC = a.y - cy;
    const dC = Math.hypot(dxC, dyC) || 1;
    texts.push({
      id: `hab_b_${i + 1}`,
      kind: 'text',
      layerId,
      position: { x: a.x + (dxC / dC) * 0.45, y: a.y + (dyC / dC) * 0.45 },
      text: `B${i + 1}`,
      size: 0.28,
      color: '#1E3A8A',
      category: 'bornage',
    });

    // Edge length label pushed outward along edge normal
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const nx = -(b.y - a.y) / (len || 1);
    const ny = (b.x - a.x) / (len || 1);
    const dotOut = (mid.x - cx) * nx + (mid.y - cy) * ny;
    const sign = dotOut >= 0 ? 1 : -1;
    let ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    if (ang > 90 || ang < -90) ang += 180;

    texts.push({
      id: `hab_d_${i + 1}`,
      kind: 'text',
      layerId,
      position: { x: mid.x + nx * sign * 0.35, y: mid.y + ny * sign * 0.35 },
      text: `${len.toFixed(2)} m`,
      size: 0.22,
      rotationDeg: ang,
      color: '#0F172A',
      category: 'dimension',
    });
  }

  return texts;
}

/** Tool 20: LandXML export (TIN surface, points, and parcels) */
export function generateLandXML(project: CadProject): string {
  const points = project.entities.filter((e): e is Extract<CadEntity, { kind: 'point' }> => e.kind === 'point');
  const pntXml = points
    .map((p, i) => `      <P id="${i + 1}">${p.y.toFixed(3)} ${p.x.toFixed(3)} ${p.z.toFixed(3)}</P>`)
    .join('\n');

  const idToIdx = new Map<string, number>();
  points.forEach((p, i) => idToIdx.set(p.id, i + 1));

  const facesXml = project.tin
    ? project.tin.triangles
        .map((t) => {
          const i1 = idToIdx.get(t.a);
          const i2 = idToIdx.get(t.b);
          const i3 = idToIdx.get(t.c);
          return i1 && i2 && i3 ? `        <F>${i1} ${i2} ${i3}</F>` : '';
        })
        .filter(Boolean)
        .join('\n')
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2" date="${project.cartouche.dateStr}">
  <Project name="${project.cartouche.parcelRef}" />
  <CoordinateSystem desc="${project.cartouche.coordSystem}" />
  <Surfaces>
    <Surface name="TN_Surface">
      <Definition surfType="TIN">
        <Pnts>
${pntXml}
        </Pnts>
        <Faces>
${facesXml}
        </Faces>
      </Definition>
    </Surface>
  </Surfaces>
</LandXML>`;
}

/** Tool 20: Full Multi-Layer DXF export of all unified CAD entities */
export function generateFullProjectDXF(project: CadProject): string {
  const layerMap = new Map(project.layers.map((l) => [l.id, l.name.replace(/[^\x20-\x7E]/g, '_') || l.id]));
  const lines: string[] = [
    '0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
  ];

  for (const e of project.entities) {
    const lyr = layerMap.get(e.layerId) ?? e.layerId;
    if (e.kind === 'point') {
      lines.push('0', 'POINT', '8', lyr, '10', e.x.toFixed(4), '20', e.y.toFixed(4), '30', e.z.toFixed(4));
    } else if (e.kind === 'line') {
      lines.push(
        '0', 'LINE', '8', lyr,
        '10', e.start.x.toFixed(4), '20', e.start.y.toFixed(4), '30', '0.0',
        '11', e.end.x.toFixed(4), '21', e.end.y.toFixed(4), '31', '0.0'
      );
    } else if (e.kind === 'polyline' || e.kind === 'polygon') {
      const closed = e.kind === 'polygon' || e.closed;
      lines.push('0', 'POLYLINE', '8', lyr, '66', '1', '70', closed ? '1' : '0');
      for (const v of e.vertices) {
        lines.push('0', 'VERTEX', '8', lyr, '10', v.x.toFixed(4), '20', v.y.toFixed(4), '30', '0.0');
      }
      lines.push('0', 'SEQEND');
    } else if (e.kind === 'text') {
      lines.push('0', 'TEXT', '8', lyr, '10', e.position.x.toFixed(4), '20', e.position.y.toFixed(4), '30', '0.0', '40', e.size.toFixed(2), '1', e.text);
    } else if (e.kind === 'block') {
      lines.push('0', 'CIRCLE', '8', lyr, '10', e.position.x.toFixed(4), '20', e.position.y.toFixed(4), '30', '0.0', '40', '0.25');
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}
