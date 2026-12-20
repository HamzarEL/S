import type {
  CadPoint,
  CadVrdNode,
  CadVrdPipe,
  ContourLine,
  CrossSection,
  CubatureResult,
  ProfilePoint,
  TinMesh,
  TinTriangle,
  Vec2,
} from '../model';

/** Tool 8: Parse TXT / CSV / XYZ point cloud files (Name, X, Y, Z) */
export function parsePointsText(text: string): { points: CadPoint[]; errors: string[] } {
  const lines = text.split(/\r?\n/);
  const points: CadPoint[] = [];
  const errors: string[] = [];

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) return;
    // Skip header line
    if (/^(id|name|num|الاسم|point)/i.test(line)) return;

    const parts = line.split(/[,\t;\s]+/).filter(Boolean);
    let name = `P${points.length + 1}`;
    let x: number;
    let y: number;
    let z = 0;
    let code = 'IMP';

    if (parts.length >= 4 && Number.isNaN(Number(parts[0]))) {
      name = parts[0];
      x = Number(parts[1]);
      y = Number(parts[2]);
      z = Number(parts[3]);
      if (parts[4]) code = parts[4];
    } else if (parts.length >= 3 && !Number.isNaN(Number(parts[0]))) {
      x = Number(parts[0]);
      y = Number(parts[1]);
      z = Number(parts[2]);
      if (parts[3]) code = parts[3];
    } else if (parts.length >= 4) {
      name = parts[0];
      x = Number(parts[1]);
      y = Number(parts[2]);
      z = Number(parts[3]);
    } else {
      errors.push(`سطر ${idx + 1}: تنسيق غير صالح (${line})`);
      return;
    }

    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      errors.push(`سطر ${idx + 1}: قيم رقمية غير صحيحة`);
      return;
    }

    points.push({
      id: `pt_imp_${Date.now()}_${points.length}`,
      kind: 'point',
      layerId: 'layer_topo',
      name,
      x,
      y,
      z,
      code,
    });
  });

  return { points, errors };
}

/** Tool 8: Export point cloud to CSV/XYZ */
export function exportPointsCSV(points: CadPoint[]): string {
  const header = 'Name,X,Y,Z,Code';
  const rows = points.map((p) => `${p.name ?? p.id},${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)},${p.code ?? 'TN'}`);
  return [header, ...rows].join('\n');
}

/** Tool 9: Delaunay Triangulation (Bowyer-Watson algorithm) */
interface InternalTri {
  a: number;
  b: number;
  c: number;
}

function inCircumcircle(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const ax = a.x - p.x;
  const ay = a.y - p.y;
  const bx = b.x - p.x;
  const by = b.y - p.y;
  const cx = c.x - p.x;
  const cy = c.y - p.y;

  const det =
    (ax * ax + ay * ay) * (bx * cy - cx * by) -
    (bx * bx + by * by) * (ax * cy - cx * ay) +
    (cx * cx + cy * cy) * (ax * by - bx * ay);

  // Ensure counter-clockwise orientation
  const orient = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return orient > 0 ? det > 1e-12 : det < -1e-12;
}

export function computeDelaunayTIN(points: CadPoint[]): TinMesh | null {
  if (points.length < 3) return null;

  // Deduplicate nearly identical XY points
  const unique: CadPoint[] = [];
  for (const pt of points) {
    if (!unique.some((u) => Math.hypot(u.x - pt.x, u.y - pt.y) < 1e-4)) {
      unique.push(pt);
    }
  }
  if (unique.length < 3) return null;

  const n = unique.length;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of unique) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const dx = maxX - minX || 1;
  const dy = maxY - minY || 1;
  const deltaMax = Math.max(dx, dy) * 20;
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const coords: Vec2[] = [
    ...unique.map((p) => ({ x: p.x, y: p.y })),
    { x: midX - deltaMax, y: midY - deltaMax },
    { x: midX, y: midY + deltaMax * 1.5 },
    { x: midX + deltaMax, y: midY - deltaMax },
  ];

  let triangles: InternalTri[] = [{ a: n, b: n + 1, c: n + 2 }];

  for (let i = 0; i < n; i++) {
    const p = coords[i];
    const bad: InternalTri[] = [];
    const good: InternalTri[] = [];

    for (const tri of triangles) {
      if (inCircumcircle(p, coords[tri.a], coords[tri.b], coords[tri.c])) {
        bad.push(tri);
      } else {
        good.push(tri);
      }
    }

    // Find boundary edges of the polygonal hole
    const edgeCount = new Map<string, { u: number; v: number; count: number }>();
    const addEdge = (u: number, v: number) => {
      const key = u < v ? `${u}_${v}` : `${v}_${u}`;
      const existing = edgeCount.get(key);
      if (existing) existing.count++;
      else edgeCount.set(key, { u, v, count: 1 });
    };
    for (const t of bad) {
      addEdge(t.a, t.b);
      addEdge(t.b, t.c);
      addEdge(t.c, t.a);
    }

    triangles = good;
    for (const e of edgeCount.values()) {
      if (e.count === 1) {
        triangles.push({ a: e.u, b: e.v, c: i });
      }
    }
  }

  const finalTris: TinTriangle[] = triangles
    .filter((t) => t.a < n && t.b < n && t.c < n)
    .map((t) => ({ a: unique[t.a].id, b: unique[t.b].id, c: unique[t.c].id }));

  return {
    triangles: finalTris,
    pointIds: unique.map((u) => u.id),
    generatedAt: Date.now(),
  };
}

/** Interpolate natural terrain elevation Z at (x, y) using TIN barycentric coords (with IDW fallback) */
export function sampleElevationFromTin(
  pt: Vec2,
  points: CadPoint[],
  tin: TinMesh | null
): number {
  const byId = new Map<string, CadPoint>();
  for (const p of points) byId.set(p.id, p);

  if (tin) {
    for (const tri of tin.triangles) {
      const a = byId.get(tri.a);
      const b = byId.get(tri.b);
      const c = byId.get(tri.c);
      if (!a || !b || !c) continue;
      const denom = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(denom) < 1e-9) continue;
      const l1 = ((b.y - c.y) * (pt.x - c.x) + (c.x - b.x) * (pt.y - c.y)) / denom;
      const l2 = ((c.y - a.y) * (pt.x - c.x) + (a.x - c.x) * (pt.y - c.y)) / denom;
      const l3 = 1 - l1 - l2;
      if (l1 >= -1e-4 && l2 >= -1e-4 && l3 >= -1e-4) {
        return l1 * a.z + l2 * b.z + l3 * c.z;
      }
    }
  }

  // Fallback: Inverse Distance Weighting (IDW)
  let num = 0;
  let den = 0;
  for (const p of points) {
    const d = Math.hypot(p.x - pt.x, p.y - pt.y);
    if (d < 1e-6) return p.z;
    const w = 1 / (d * d);
    num += w * p.z;
    den += w;
  }
  return den > 0 ? num / den : 0;
}

/** Tool 10: Generate Contour Lines (Courbes de niveau) from TIN triangles */
export function generateContours(
  points: CadPoint[],
  tin: TinMesh,
  minorIntervalM = 0.25,
  majorIntervalM = 0.5
): ContourLine[] {
  if (tin.triangles.length === 0 || minorIntervalM <= 0) return [];
  const byId = new Map<string, CadPoint>();
  for (const p of points) byId.set(p.id, p);

  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ) || maxZ <= minZ) return [];

  const startLevel = Math.ceil(minZ / minorIntervalM) * minorIntervalM;
  const endLevel = Math.floor(maxZ / minorIntervalM) * minorIntervalM;
  const contours: ContourLine[] = [];

  const interp = (p1: CadPoint, p2: CadPoint, level: number): Vec2 | null => {
    const dz = p2.z - p1.z;
    if (Math.abs(dz) < 1e-9) return null;
    const t = (level - p1.z) / dz;
    if (t < 0 || t > 1) return null;
    return { x: p1.x + t * (p2.x - p1.x), y: p1.y + t * (p2.y - p1.y) };
  };

  for (let level = startLevel; level <= endLevel + 1e-6; level += minorIntervalM) {
    const roundedLevel = +level.toFixed(3);
    const segments: [Vec2, Vec2][] = [];
    for (const tri of tin.triangles) {
      const a = byId.get(tri.a);
      const b = byId.get(tri.b);
      const c = byId.get(tri.c);
      if (!a || !b || !c) continue;
      const hits: Vec2[] = [];
      const h1 = interp(a, b, roundedLevel);
      const h2 = interp(b, c, roundedLevel);
      const h3 = interp(c, a, roundedLevel);
      if (h1) hits.push(h1);
      if (h2) hits.push(h2);
      if (h3) hits.push(h3);
      if (hits.length === 2) {
        segments.push([hits[0], hits[1]]);
      } else if (hits.length === 3) {
        segments.push([hits[0], hits[1]]);
      }
    }
    if (segments.length > 0) {
      const mod = Math.abs(roundedLevel / majorIntervalM - Math.round(roundedLevel / majorIntervalM));
      contours.push({
        id: `ctr_${roundedLevel}`,
        elevation: roundedLevel,
        isMaster: mod < 0.05,
        segments,
      });
    }
  }

  return contours;
}

/** Sample point & tangent along a polyline at distance `s` */
function samplePolylineAt(axis: Vec2[], s: number): { point: Vec2; tangent: Vec2 } {
  let acc = 0;
  for (let i = 0; i < axis.length - 1; i++) {
    const a = axis[i];
    const b = axis[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-9) continue;
    if (acc + len >= s || i === axis.length - 2) {
      const t = Math.max(0, Math.min(1, (s - acc) / len));
      return {
        point: { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) },
        tangent: { x: (b.x - a.x) / len, y: (b.y - a.y) / len },
      };
    }
    acc += len;
  }
  return { point: axis[axis.length - 1], tangent: { x: 1, y: 0 } };
}

export function polylineTotalLen(axis: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < axis.length - 1; i++) {
    sum += Math.hypot(axis[i + 1].x - axis[i].x, axis[i + 1].y - axis[i].y);
  }
  return sum;
}

/** Tool 11: Longitudinal Profile (Profil en long) */
export function computeLongProfile(
  axis: Vec2[],
  points: CadPoint[],
  tin: TinMesh | null,
  stepM: number,
  projectSlopePct: number,
  projectStartZ: number | null,
  elevationOffset = 0
): ProfilePoint[] {
  if (axis.length < 2 || points.length === 0) return [];
  const totalLen = polylineTotalLen(axis);
  const safeStep = Math.max(0.25, stepM);
  const stations: number[] = [];
  for (let s = 0; s < totalLen; s += safeStep) stations.push(+s.toFixed(3));
  if (stations[stations.length - 1] < totalLen - 0.05) stations.push(+totalLen.toFixed(3));

  const tnValues = stations.map((s) => {
    const { point } = samplePolylineAt(axis, s);
    return { station: s, point, tnZ: sampleElevationFromTin(point, points, tin) };
  });

  const baseStartZ =
    projectStartZ !== null
      ? projectStartZ
      : tnValues[0].tnZ + elevationOffset;

  return tnValues.map((row) => {
    const projectZ = baseStartZ + (row.station * projectSlopePct) / 100;
    return {
      station: row.station,
      x: row.point.x,
      y: row.point.y,
      tnZ: +row.tnZ.toFixed(3),
      projectZ: +projectZ.toFixed(3),
      deltaZ: +(projectZ - row.tnZ).toFixed(3),
    };
  });
}

/** Tool 12: Cross Sections (Profils en travers) perpendicular to axis */
export function computeCrossSections(
  axis: Vec2[],
  points: CadPoint[],
  tin: TinMesh | null,
  spacingM = 3,
  totalWidthM = 4,
  projectSlopePct = 0.8,
  projectStartZ: number | null = null,
  elevationOffset = 0
): CrossSection[] {
  if (axis.length < 2 || points.length === 0) return [];
  const totalLen = polylineTotalLen(axis);
  const halfW = totalWidthM / 2;
  const startTN = sampleElevationFromTin(axis[0], points, tin);
  const baseZ = projectStartZ !== null ? projectStartZ : startTN + elevationOffset;

  const sections: CrossSection[] = [];
  for (let s = 0; s <= totalLen + 0.01; s += Math.max(1, spacingM)) {
    const st = Math.min(s, totalLen);
    const { point, tangent } = samplePolylineAt(axis, st);
    const normal: Vec2 = { x: -tangent.y, y: tangent.x };
    const projectZ = baseZ + (st * projectSlopePct) / 100;

    const sampleCount = 7;
    const samples: { offset: number; tnZ: number; projectZ: number }[] = [];
    for (let k = 0; k < sampleCount; k++) {
      const off = -halfW + (k / (sampleCount - 1)) * totalWidthM;
      const wp = { x: point.x + normal.x * off, y: point.y + normal.y * off };
      samples.push({
        offset: +off.toFixed(2),
        tnZ: +sampleElevationFromTin(wp, points, tin).toFixed(3),
        projectZ: +projectZ.toFixed(3),
      });
    }

    let cutAreaM2 = 0;
    let fillAreaM2 = 0;
    for (let k = 0; k < samples.length - 1; k++) {
      const dx = samples[k + 1].offset - samples[k].offset;
      const d1 = samples[k].projectZ - samples[k].tnZ;
      const d2 = samples[k + 1].projectZ - samples[k + 1].tnZ;
      const avg = (d1 + d2) / 2;
      if (avg < 0) cutAreaM2 += Math.abs(avg) * dx;
      else fillAreaM2 += avg * dx;
    }

    sections.push({
      id: `pt_${Math.round(st * 100)}`,
      station: +st.toFixed(2),
      center: point,
      tangent,
      normal,
      samples,
      cutAreaM2: +cutAreaM2.toFixed(3),
      fillAreaM2: +fillAreaM2.toFixed(3),
    });
    if (st >= totalLen) break;
  }

  return sections;
}

/** Tool 13: Cubatures (Déblai / Remblai) via cross-sectional prismoidal average-end-area method */
export function computeCubatures(sections: CrossSection[]): CubatureResult {
  let cutVolumeM3 = 0;
  let fillVolumeM3 = 0;
  const gridBreakdown: CubatureResult['gridBreakdown'] = [];

  for (let i = 0; i < sections.length - 1; i++) {
    const s1 = sections[i];
    const s2 = sections[i + 1];
    const L = Math.max(0, s2.station - s1.station);
    const cutM3 = ((s1.cutAreaM2 + s2.cutAreaM2) / 2) * L;
    const fillM3 = ((s1.fillAreaM2 + s2.fillAreaM2) / 2) * L;
    cutVolumeM3 += cutM3;
    fillVolumeM3 += fillM3;
    gridBreakdown.push({
      label: `P${i + 1} → P${i + 2}`,
      stationStart: s1.station,
      stationEnd: s2.station,
      cutM3: +cutM3.toFixed(3),
      fillM3: +fillM3.toFixed(3),
    });
  }

  return {
    cutVolumeM3: +cutVolumeM3.toFixed(3),
    fillVolumeM3: +fillVolumeM3.toFixed(3),
    netVolumeM3: +(fillVolumeM3 - cutVolumeM3).toFixed(3),
    sampleCount: sections.length,
    cellAreaM2: sections.length > 0 ? +(cutVolumeM3 + fillVolumeM3).toFixed(2) : 0,
    gridBreakdown,
  };
}

/** Tool 14: Recalculate VRD pipe slopes (%) and node excavation depths */
export function computeVrdPipeHydraulics(
  pipe: CadVrdPipe,
  nodesById: Map<string, CadVrdNode>
): { lengthM: number; slopePct: number; warning?: string } | null {
  const n1 = nodesById.get(pipe.fromNodeId);
  const n2 = nodesById.get(pipe.toNodeId);
  if (!n1 || !n2) return null;
  const lengthM = Math.hypot(n2.position.x - n1.position.x, n2.position.y - n1.position.y);
  if (lengthM < 1e-4) return null;
  const slopePct = ((n1.invertElevation - n2.invertElevation) / lengthM) * 100;
  let warning: string | undefined;
  if (pipe.network === 'sewer') {
    if (slopePct < 0.5) warning = 'ميل أقل من 0.5% (خطر ترسب)';
    else if (slopePct > 8) warning = 'ميل مرتفع جداً (>8%)';
  }
  return {
    lengthM: +lengthM.toFixed(3),
    slopePct: +slopePct.toFixed(2),
    warning,
  };
}
