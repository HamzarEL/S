import { BOUNDARY_ORDER, SURVEY_POINTS } from './data';
import type {
  AnchorId,
  ComputedPlan,
  DimensionAnnotation,
  InteriorParams,
  LocalVertex,
  ParcelGeometry,
  Point2D,
  PolygonShape,
  RedWallParams,
  SegmentSummary,
} from './types';

export function distance(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function polygonArea(points: Point2D[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function getBoundaryMap(): Record<AnchorId, Point2D> {
  const map = {} as Record<AnchorId, Point2D>;
  for (const p of SURVEY_POINTS) {
    if (p.kind === 'boundary') {
      map[p.id as AnchorId] = { x: p.x, y: p.y };
    }
  }
  return map;
}

/**
 * Returns the 4 parcel corner IDs rotated so that `anchorId` is first (corner A),
 * walking clockwise around the parcel so the interior lies in (+u, +v).
 */
export function getOrderedCorners(anchorId: AnchorId): AnchorId[] {
  const idx = BOUNDARY_ORDER.indexOf(anchorId);
  const start = idx >= 0 ? idx : 0;
  return [
    BOUNDARY_ORDER[start],
    BOUNDARY_ORDER[(start + 1) % 4],
    BOUNDARY_ORDER[(start + 2) % 4],
    BOUNDARY_ORDER[(start + 3) % 4],
  ];
}

export function localToWorld(
  u: number,
  v: number,
  parcel: Pick<ParcelGeometry, 'origin' | 'basisU' | 'basisV'>
): Point2D {
  return {
    x: parcel.origin.x + u * parcel.basisU.x + v * parcel.basisV.x,
    y: parcel.origin.y + u * parcel.basisU.y + v * parcel.basisV.y,
  };
}

export function worldToLocal(
  x: number,
  y: number,
  parcel: Pick<ParcelGeometry, 'origin' | 'basisU' | 'basisV'>
): { u: number; v: number } {
  const dx = x - parcel.origin.x;
  const dy = y - parcel.origin.y;
  return {
    u: dx * parcel.basisU.x + dy * parcel.basisU.y,
    v: dx * parcel.basisV.x + dy * parcel.basisV.y,
  };
}

export function computeParcelGeometry(anchorId: AnchorId): ParcelGeometry {
  const map = getBoundaryMap();
  const order = getOrderedCorners(anchorId);
  const pA = map[order[0]];
  const pB = map[order[1]];
  const pC = map[order[2]];
  const pD = map[order[3]];

  const duX = pB.x - pA.x;
  const duY = pB.y - pA.y;
  const topLen = Math.hypot(duX, duY);
  const basisU: Point2D = { x: duX / topLen, y: duY / topLen };

  // Pick right-hand perpendicular that points toward pD (inside the parcel).
  const candidateV1: Point2D = { x: basisU.y, y: -basisU.x };
  const candidateV2: Point2D = { x: -basisU.y, y: basisU.x };
  const dVec = { x: pD.x - pA.x, y: pD.y - pA.y };
  const dot1 = dVec.x * candidateV1.x + dVec.y * candidateV1.y;
  const basisV: Point2D = dot1 >= 0 ? candidateV1 : candidateV2;

  const aliases = ['A', 'B', 'C', 'D'];
  const cornersLocal = order.map((id, i) => {
    const pt = map[id];
    const loc = worldToLocal(pt.x, pt.y, { origin: pA, basisU, basisV });
    return { id, alias: aliases[i], u: loc.u, v: loc.v, x: pt.x, y: pt.y };
  });

  const sideLengths = {
    top: distance(pA, pB),
    right: distance(pB, pC),
    bottom: distance(pC, pD),
    left: distance(pD, pA),
  };

  const interiorAngles = order.map((_, i) => {
    const prev = map[order[(i + 3) % 4]];
    const curr = map[order[i]];
    const next = map[order[(i + 1) % 4]];
    const v1 = { x: prev.x - curr.x, y: prev.y - curr.y };
    const v2 = { x: next.x - curr.x, y: next.y - curr.y };
    const denom = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y);
    const cos = Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / denom));
    return (Math.acos(cos) * 180) / Math.PI;
  });

  const azimuthTopDeg = ((Math.atan2(duX, duY) * 180) / Math.PI + 360) % 360;

  return {
    anchorId,
    cornersLocal,
    sideLengths,
    diagonals: { d1: distance(pA, pC), d2: distance(pB, pD) },
    interiorAngles,
    parcelAreaM2: polygonArea([pA, pB, pC, pD]),
    perimeterM: sideLengths.top + sideLengths.right + sideLengths.bottom + sideLengths.left,
    azimuthTopDeg,
    origin: pA,
    basisU,
    basisV,
  };
}

/**
 * Linearly interpolates the right parcel boundary X (u) coordinate at vertical position v
 * between B (top-right corner) and C (bottom-right corner).
 */
function rightBoundaryU(parcel: ParcelGeometry, v: number): number {
  const b = parcel.cornersLocal[1];
  const c = parcel.cornersLocal[2];
  const dv = c.v - b.v;
  if (Math.abs(dv) < 1e-9) return b.u;
  const t = v / dv;
  return b.u + t * (c.u - b.u);
}

/**
 * Linearly interpolates the left parcel boundary U coordinate at vertical position v
 * between A (top-left) and D (bottom-left).
 */
function leftBoundaryU(parcel: ParcelGeometry, v: number): number {
  const a = parcel.cornersLocal[0];
  const d = parcel.cornersLocal[3];
  const dv = d.v - a.v;
  if (Math.abs(dv) < 1e-9) return a.u;
  const t = v / dv;
  return a.u + t * (d.u - a.u);
}

function makeVertex(
  id: string,
  label: string,
  group: LocalVertex['group'],
  u: number,
  v: number,
  parcel: ParcelGeometry,
  note?: string
): LocalVertex {
  const w = localToWorld(u, v, parcel);
  return {
    id,
    label,
    group,
    u,
    v,
    worldX: w.x,
    worldY: w.y,
    note,
  };
}

function clampPos(n: number, min = 1, max = 2000): number {
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
}

export function computeEngineeringPlan(
  anchorId: AnchorId,
  redWall: RedWallParams,
  interior: InteriorParams
): ComputedPlan {
  const parcel = computeParcelGeometry(anchorId);
  const targetRightM = parcel.cornersLocal[2].v - parcel.cornersLocal[1].v;
  const targetRightCm = targetRightM * 100;
  const targetTopCm = parcel.cornersLocal[1].u * 100;
  const targetLeftCm = parcel.cornersLocal[3].v * 100;

  // Build sequential vertical segments along the red-circled right edge
  const rawSegDefs: { id: string; label: string; rawCm: number; kind: SegmentSummary['kind'] }[] =
    redWall.topRecessMode === 'sum_112_26_188'
      ? [
          { id: 'recess_left', label: 'التجويف العلوي (داخلي)', rawCm: clampPos(redWall.topRecessLeftDepthCm), kind: 'recess' },
          { id: 'recess_cap', label: 'سماكة جدار التجويف', rawCm: clampPos(redWall.topRecessCapThicknessCm), kind: 'stub' },
          { id: 'upper_bay', label: 'المسافة العلوية (188)', rawCm: clampPos(redWall.topRecessRightSpanCm), kind: 'bay' },
        ]
      : [
          { id: 'alt_top_wall', label: 'الارتداد العلوي البديل (215)', rawCm: clampPos(redWall.topRecessAltHeightCm), kind: 'recess' },
        ];

  rawSegDefs.push(
    { id: 'stub1', label: 'البروز الجداري 1 (سماكة)', rawCm: clampPos(redWall.stub1ThicknessCm), kind: 'stub' },
    { id: 'mid_bay', label: 'الفضاء الأوسط (288)', rawCm: clampPos(redWall.middleBaySpanCm), kind: 'bay' },
    { id: 'stub2', label: 'البروز الجداري 2 (سماكة)', rawCm: clampPos(redWall.stub2ThicknessCm), kind: 'stub' },
    { id: 'low_bay', label: 'الفضاء السفلي (144)', rawCm: clampPos(redWall.lowerBaySpanCm), kind: 'bay' },
    { id: 'stub3', label: 'البروز الجداري 3 (سماكة)', rawCm: clampPos(redWall.stub3ThicknessCm), kind: 'stub' },
    { id: 'bottom_ret', label: 'الارتداد السفلي (64)', rawCm: clampPos(redWall.bottomReturnCm), kind: 'bay' }
  );

  const rawSumCm = rawSegDefs.reduce((acc, s) => acc + s.rawCm, 0);
  const closureErrorCm = rawSumCm - targetRightCm;
  const closureRatioPct = targetRightCm > 0 ? (closureErrorCm / targetRightCm) * 100 : 0;
  const scale = redWall.closureMode === 'adjusted' && rawSumCm > 0 ? targetRightCm / rawSumCm : 1;

  let cursorV = 0;
  const redWallSegments: SegmentSummary[] = rawSegDefs.map((seg) => {
    const adjustedCm = seg.rawCm * scale;
    const startV = cursorV / 100;
    cursorV += adjustedCm;
    const endV = cursorV / 100;
    return {
      id: seg.id,
      label: seg.label,
      rawCm: seg.rawCm,
      adjustedCm,
      deltaCm: adjustedCm - seg.rawCm,
      startV,
      endV,
      kind: seg.kind,
    };
  });

  const segById = new Map<string, SegmentSummary>();
  for (const s of redWallSegments) segById.set(s.id, s);

  const wRecess = clampPos(redWall.topRecessWidthCm, 10, 400) / 100;
  const tRecessWall = clampPos(redWall.topRecessWallThickCm, 5, 50) / 100;
  const s1Top = clampPos(redWall.stub1TopProjCm, 10, 300) / 100;
  const s1Bot = clampPos(redWall.stub1BottomProjCm, 10, 300) / 100;
  const s2Top = clampPos(redWall.stub2TopProjCm, 10, 300) / 100;
  const s2Bot = clampPos(redWall.stub2BottomProjCm, 10, 300) / 100;
  const s3Proj = clampPos(redWall.stub3ProjCm, 10, 300) / 100;

  const redWallPolygons: PolygonShape[] = [];
  const vertices: LocalVertex[] = [];
  const dimensions: DimensionAnnotation[] = [];

  // Parcel corner vertices
  parcel.cornersLocal.forEach((c) => {
    vertices.push({
      id: c.id,
      label: `${c.alias} (${c.id})`,
      group: 'parcel',
      u: c.u,
      v: c.v,
      worldX: c.x,
      worldY: c.y,
      note: c.alias === 'A' ? 'نقطة البداية' : 'حد القطعة',
    });
  });

  // Top-right recess stub (vertical double-line wall hanging down from top boundary)
  const recessEndV =
    redWall.topRecessMode === 'sum_112_26_188'
      ? segById.get('recess_left')!.endV
      : Math.min(segById.get('alt_top_wall')!.endV, (redWall.topRecessLeftDepthCm / 100) * scale);

  const rTop0 = rightBoundaryU(parcel, 0);
  const rRecessEnd = rightBoundaryU(parcel, recessEndV);

  const topWallStubPts: Point2D[] = [
    { x: rTop0 - wRecess - tRecessWall, y: 0 },
    { x: rTop0 - wRecess, y: 0 },
    { x: rRecessEnd - wRecess, y: recessEndV },
    { x: rRecessEnd - wRecess - tRecessWall, y: recessEndV },
  ];
  redWallPolygons.push({
    id: 'rw_top_stub',
    label: 'حاجز التجويف',
    sublabel: `${redWall.topRecessLeftDepthCm}×${redWall.topRecessWallThickCm}`,
    group: 'red_wall',
    points: topWallStubPts,
    areaM2: polygonArea(topWallStubPts),
    fill: '#FEE2E2',
    stroke: '#B91C1C',
    strokeWidth: 1.5,
    hatch: 'wall',
  });

  // Recess open zone (between top stub and right boundary, 80cm wide)
  const recessZonePts: Point2D[] = [
    { x: rTop0 - wRecess, y: 0 },
    { x: rTop0, y: 0 },
    { x: rRecessEnd, y: recessEndV },
    { x: rRecessEnd - wRecess, y: recessEndV },
  ];
  redWallPolygons.push({
    id: 'rw_recess_zone',
    label: 'التجويف',
    sublabel: `${redWall.topRecessWidthCm}×${Math.round(recessEndV * 100)}`,
    group: 'red_wall',
    points: recessZonePts,
    areaM2: polygonArea(recessZonePts),
    fill: '#FEF2F2',
    stroke: '#DC2626',
    strokeWidth: 1.2,
    hatch: 'none',
  });

  // Horizontal Stub 1 (86cm top / 75cm bottom, 26cm thick)
  const s1 = segById.get('stub1')!;
  const rS1Top = rightBoundaryU(parcel, s1.startV);
  const rS1Bot = rightBoundaryU(parcel, s1.endV);
  const stub1Pts: Point2D[] = [
    { x: rS1Top - s1Top, y: s1.startV },
    { x: rS1Top, y: s1.startV },
    { x: rS1Bot, y: s1.endV },
    { x: rS1Bot - s1Bot, y: s1.endV },
  ];
  redWallPolygons.push({
    id: 'rw_stub1',
    label: 'كتف 1',
    sublabel: `${redWall.stub1TopProjCm}/${redWall.stub1BottomProjCm}×${redWall.stub1ThicknessCm}`,
    group: 'red_wall',
    points: stub1Pts,
    areaM2: polygonArea(stub1Pts),
    fill: '#FECACA',
    stroke: '#B91C1C',
    strokeWidth: 1.6,
    hatch: 'wall',
  });

  // Horizontal Stub 2 (84cm / 84cm, 27cm thick)
  const s2 = segById.get('stub2')!;
  const rS2Top = rightBoundaryU(parcel, s2.startV);
  const rS2Bot = rightBoundaryU(parcel, s2.endV);
  const stub2Pts: Point2D[] = [
    { x: rS2Top - s2Top, y: s2.startV },
    { x: rS2Top, y: s2.startV },
    { x: rS2Bot, y: s2.endV },
    { x: rS2Bot - s2Bot, y: s2.endV },
  ];
  redWallPolygons.push({
    id: 'rw_stub2',
    label: 'كتف 2',
    sublabel: `${redWall.stub2TopProjCm}×${redWall.stub2ThicknessCm}`,
    group: 'red_wall',
    points: stub2Pts,
    areaM2: polygonArea(stub2Pts),
    fill: '#FECACA',
    stroke: '#B91C1C',
    strokeWidth: 1.6,
    hatch: 'wall',
  });

  // Horizontal Stub 3 (bottom-right wall return, 26cm thick)
  const s3 = segById.get('stub3')!;
  const rS3Top = rightBoundaryU(parcel, s3.startV);
  const rS3Bot = rightBoundaryU(parcel, s3.endV);
  const stub3Pts: Point2D[] = [
    { x: rS3Top - s3Proj, y: s3.startV },
    { x: rS3Top, y: s3.startV },
    { x: rS3Bot, y: s3.endV },
    { x: rS3Bot - s3Proj, y: s3.endV },
  ];
  redWallPolygons.push({
    id: 'rw_stub3',
    label: 'كتف 3',
    sublabel: `${redWall.stub3ProjCm}×${redWall.stub3ThicknessCm}`,
    group: 'red_wall',
    points: stub3Pts,
    areaM2: polygonArea(stub3Pts),
    fill: '#FECACA',
    stroke: '#B91C1C',
    strokeWidth: 1.6,
    hatch: 'wall',
  });

  // Continuous closed outer contour of the red-circled edge shape
  const botV = segById.get('bottom_ret')!.endV;
  const rBot = rightBoundaryU(parcel, botV);
  const redWallPath: Point2D[] = [
    { x: rTop0, y: 0 },
    { x: rTop0 - wRecess - tRecessWall, y: 0 },
    { x: rRecessEnd - wRecess - tRecessWall, y: recessEndV },
    { x: rRecessEnd - wRecess, y: recessEndV },
    { x: rRecessEnd, y: recessEndV },
    { x: rS1Top, y: s1.startV },
    { x: rS1Top - s1Top, y: s1.startV },
    { x: rS1Bot - s1Bot, y: s1.endV },
    { x: rS1Bot, y: s1.endV },
    { x: rS2Top, y: s2.startV },
    { x: rS2Top - s2Top, y: s2.startV },
    { x: rS2Bot - s2Bot, y: s2.endV },
    { x: rS2Bot, y: s2.endV },
    { x: rS3Top, y: s3.startV },
    { x: rS3Top - s3Proj, y: s3.startV },
    { x: rS3Bot - s3Proj, y: s3.endV },
    { x: rS3Bot, y: s3.endV },
    { x: rBot, y: botV },
  ];

  // Key engineering vertices along the red-circled wall (P1..P12)
  const rwVertexSpecs: { id: string; label: string; p: Point2D; note: string }[] = [
    { id: 'R1', label: 'R1', p: { x: rTop0 - wRecess - tRecessWall, y: 0 }, note: 'بداية حاجز التجويف' },
    { id: 'R2', label: 'R2', p: { x: rRecessEnd - wRecess - tRecessWall, y: recessEndV }, note: 'نهاية حاجز التجويف (خارجي)' },
    { id: 'R3', label: 'R3', p: { x: rRecessEnd - wRecess, y: recessEndV }, note: 'زاوية التجويف الداخلية' },
    { id: 'R4', label: 'R4', p: { x: rRecessEnd, y: recessEndV }, note: 'نقطة التجويف على الحد الشرقي' },
    { id: 'R5', label: 'R5', p: { x: rS1Top, y: s1.startV }, note: 'أصل الكتف 1 على الحد' },
    { id: 'R6', label: 'R6', p: { x: rS1Top - s1Top, y: s1.startV }, note: 'رأس الكتف 1 العلوي' },
    { id: 'R7', label: 'R7', p: { x: rS1Bot - s1Bot, y: s1.endV }, note: 'رأس الكتف 1 السفلي' },
    { id: 'R8', label: 'R8', p: { x: rS1Bot, y: s1.endV }, note: 'بداية الفضاء الأوسط (288)' },
    { id: 'R9', label: 'R9', p: { x: rS2Top, y: s2.startV }, note: 'أصل الكتف 2 على الحد' },
    { id: 'R10', label: 'R10', p: { x: rS2Top - s2Top, y: s2.startV }, note: 'رأس الكتف 2 العلوي' },
    { id: 'R11', label: 'R11', p: { x: rS2Bot - s2Bot, y: s2.endV }, note: 'رأس الكتف 2 السفلي' },
    { id: 'R12', label: 'R12', p: { x: rS2Bot, y: s2.endV }, note: 'بداية الفضاء السفلي (144)' },
    { id: 'R13', label: 'R13', p: { x: rS3Top, y: s3.startV }, note: 'أصل الكتف 3 على الحد' },
    { id: 'R14', label: 'R14', p: { x: rS3Top - s3Proj, y: s3.startV }, note: 'رأس الكتف 3 العلوي' },
    { id: 'R15', label: 'R15', p: { x: rS3Bot - s3Proj, y: s3.endV }, note: 'رأس الكتف 3 السفلي' },
    { id: 'R16', label: 'R16', p: { x: rS3Bot, y: s3.endV }, note: 'بداية الارتداد السفلي (64)' },
  ];
  rwVertexSpecs.forEach((v) => {
    vertices.push(makeVertex(v.id, v.label, 'red_wall', v.p.x, v.p.y, parcel, v.note));
  });

  // Interior layout starting from A (top-left)
  const interiorPolygons: PolygonShape[] = [];
  const wcW = clampPos(interior.wcWidthCm, 50, 700) / 100;
  const wcH = clampPos(interior.wcHeightCm, 50, 600) / 100;
  const leftGapM = clampPos(interior.leftGapCm, 50, 600) / 100;
  const buaW = clampPos(interior.buaWidthCm, 50, 600) / 100;
  const corridorM = clampPos(interior.corridorGapCm, 20, 300) / 100;
  const ctrTopW = clampPos(interior.centerTopWidthCm, 100, 700) / 100;
  const ctrH = clampPos(interior.centerHeightCm, 100, 500) / 100;
  const ctrRightGapM = clampPos(interior.centerRightGapCm, 20, 250) / 100;
  const ctrWallT = clampPos(interior.centerWallThickCm, 5, 40) / 100;
  const ctrOuterH = clampPos(interior.centerOuterHeightCm, 100, 500) / 100;
  const ctrStubRet = clampPos(interior.centerStubReturnCm, 5, 80) / 100;

  if (interior.showInterior) {
    // 1. W.C. (anchored directly at corner A = 0,0)
    const wcPts: Point2D[] = [
      { x: 0, y: 0 },
      { x: wcW, y: 0 },
      { x: wcW, y: wcH },
      { x: leftBoundaryU(parcel, wcH), y: wcH },
    ];
    interiorPolygons.push({
      id: 'room_wc',
      label: 'W.C',
      sublabel: `${(wcW * 100).toFixed(0)} × ${(wcH * 100).toFixed(0)}`,
      group: 'wc',
      points: wcPts,
      areaM2: polygonArea(wcPts),
      fill: '#E0F2FE',
      stroke: '#0369A1',
      strokeWidth: 1.5,
      hatch: 'none',
    });
    vertices.push(makeVertex('W1', 'W1', 'wc', wcW, 0, parcel, 'الزاوية الشرقية لـ W.C'));
    vertices.push(makeVertex('W2', 'W2', 'wc', wcW, wcH, parcel, 'الزاوية الجنوبية الشرقية لـ W.C'));
    vertices.push(makeVertex('W3', 'W3', 'wc', leftBoundaryU(parcel, wcH), wcH, parcel, 'الزاوية الجنوبية الغربية لـ W.C'));

    // 2. Bua (bottom-left room)
    const buaTopV = wcH + leftGapM;
    const buaBotV = targetRightM;
    const buaLeftTop = leftBoundaryU(parcel, buaTopV);
    const buaLeftBot = parcel.cornersLocal[3].u;
    if (buaTopV < buaBotV - 0.3) {
      const buaPts: Point2D[] = [
        { x: buaLeftTop, y: buaTopV },
        { x: buaLeftTop + buaW, y: buaTopV },
        { x: buaLeftBot + buaW, y: buaBotV },
        { x: buaLeftBot, y: buaBotV },
      ];
      interiorPolygons.push({
        id: 'room_bua',
        label: 'Bua',
        sublabel: `${(buaW * 100).toFixed(0)} × ${Math.round((buaBotV - buaTopV) * 100)}`,
        group: 'bua',
        points: buaPts,
        areaM2: polygonArea(buaPts),
        fill: '#F1F5F9',
        stroke: '#334155',
        strokeWidth: 1.5,
        hatch: 'none',
      });

      // Top wall of Bua with 53 + 70 cm segments
      const seg1 = clampPos(interior.buaTopSeg1Cm, 10, 200) / 100;
      const seg2 = clampPos(interior.buaTopSeg2Cm, 10, 200) / 100;
      interiorPolygons.push({
        id: 'bua_wall_1',
        label: 'جدار',
        group: 'partition',
        points: [
          { x: buaLeftTop, y: buaTopV - 0.06 },
          { x: buaLeftTop + seg1 + seg2, y: buaTopV - 0.06 },
          { x: buaLeftTop + seg1 + seg2, y: buaTopV + 0.06 },
          { x: buaLeftTop, y: buaTopV + 0.06 },
        ],
        areaM2: (seg1 + seg2) * 0.12,
        fill: '#CBD5E1',
        stroke: '#334155',
        strokeWidth: 1.1,
        hatch: 'wall',
      });
    }

    // 3. Central structural block (1m, 2m, 6m, 7m) with 333cm top wall & 266cm height
    const ctrStartU = buaLeftBot + buaW + corridorM;
    const ctrTopV = buaBotV - ctrH;
    const ctrEndU = Math.min(ctrStartU + ctrTopW, rightBoundaryU(parcel, ctrTopV) - 1.2);
    if (ctrTopV > wcH && ctrEndU > ctrStartU + 1) {
      const ctrPts: Point2D[] = [
        { x: ctrStartU, y: ctrTopV },
        { x: ctrEndU, y: ctrTopV },
        { x: ctrEndU, y: buaBotV },
        { x: ctrStartU, y: buaBotV },
      ];
      interiorPolygons.push({
        id: 'room_center',
        label: 'الكتلة الوسطى',
        sublabel: `${Math.round((ctrEndU - ctrStartU) * 100)} × ${Math.round(ctrH * 100)}`,
        group: 'center_block',
        points: ctrPts,
        areaM2: polygonArea(ctrPts),
        fill: '#FEF3C7',
        stroke: '#92400E',
        strokeWidth: 1.4,
        hatch: 'none',
      });
      vertices.push(makeVertex('C1', 'C1', 'center_block', ctrStartU, ctrTopV, parcel, 'ركن الكتلة الوسطى الشمالي الغربي'));
      vertices.push(makeVertex('C2', 'C2', 'center_block', ctrEndU, ctrTopV, parcel, 'ركن الكتلة الوسطى الشمالي الشرقي'));

      // Outer right partition wall next to central block (gap 93cm, height 249cm, thickness 15cm, top return 25cm)
      const partU = ctrEndU + ctrRightGapM;
      const partTopV = buaBotV - ctrOuterH;
      if (partU + ctrWallT < rightBoundaryU(parcel, partTopV) - 0.5) {
        interiorPolygons.push({
          id: 'center_right_partition',
          label: 'فاصل 15',
          group: 'partition',
          points: [
            { x: partU - ctrStubRet, y: partTopV },
            { x: partU + ctrWallT, y: partTopV },
            { x: partU + ctrWallT, y: buaBotV },
            { x: partU, y: buaBotV },
            { x: partU, y: partTopV + ctrWallT },
            { x: partU - ctrStubRet, y: partTopV + ctrWallT },
          ],
          areaM2: ctrOuterH * ctrWallT + ctrStubRet * ctrWallT,
          fill: '#CBD5E1',
          stroke: '#334155',
          strokeWidth: 1.2,
          hatch: 'wall',
        });
      }
    }
  }

  // Parcel outer dimensions
  const [pA, pB, pC, pD] = parcel.cornersLocal;
  dimensions.push(
    {
      id: 'dim_top',
      p1: { x: pA.u, y: pA.v },
      p2: { x: pB.u, y: pB.v },
      offset: -0.95,
      text: `${parcel.sideLengths.top.toFixed(3)} m`,
      group: 'parcel',
      color: '#1D4ED8',
    },
    {
      id: 'dim_right',
      p1: { x: pB.u, y: pB.v },
      p2: { x: pC.u, y: pC.v },
      offset: -1.15,
      text: `${parcel.sideLengths.right.toFixed(3)} m`,
      group: 'parcel',
      color: '#1D4ED8',
    },
    {
      id: 'dim_bottom',
      p1: { x: pC.u, y: pC.v },
      p2: { x: pD.u, y: pD.v },
      offset: -0.9,
      text: `${parcel.sideLengths.bottom.toFixed(3)} m`,
      group: 'parcel',
      color: '#1D4ED8',
    },
    {
      id: 'dim_left',
      p1: { x: pD.u, y: pD.v },
      p2: { x: pA.u, y: pA.v },
      offset: -0.9,
      text: `${parcel.sideLengths.left.toFixed(3)} m`,
      group: 'parcel',
      color: '#1D4ED8',
    }
  );

  // Red-circled edge segment dimensions (skip tiny <38cm thickness labels on the vertical chain so they never collide with ticks; they render at the stub tips instead)
  redWallSegments.forEach((seg) => {
    if (seg.rawCm < 38) return;
    const u1 = rightBoundaryU(parcel, seg.startV);
    const u2 = rightBoundaryU(parcel, seg.endV);
    const displayText =
      redWall.closureMode === 'adjusted' && Math.abs(seg.deltaCm) >= 0.5
        ? `${seg.adjustedCm.toFixed(1)} (${seg.rawCm})`
        : `${seg.rawCm}`;
    dimensions.push({
      id: `dim_rw_${seg.id}`,
      p1: { x: u1, y: seg.startV },
      p2: { x: u2, y: seg.endV },
      offset: -0.5,
      text: `${displayText}`,
      rawCm: seg.rawCm,
      adjustedCm: seg.adjustedCm,
      group: 'red_wall',
      color: '#B91C1C',
    });
  });

  // Projection & stub thickness dimensions on the red-circled stubs (matches original hand sketch)
  dimensions.push(
    {
      id: 'dim_rw_recess_w',
      p1: { x: rTop0 - wRecess, y: 0 },
      p2: { x: rTop0, y: 0 },
      offset: -0.35,
      text: `${redWall.topRecessWidthCm}`,
      group: 'red_wall',
      color: '#B91C1C',
    },
    {
      id: 'dim_rw_s1_top',
      p1: { x: rS1Top - s1Top, y: s1.startV },
      p2: { x: rS1Top, y: s1.startV },
      offset: -0.25,
      text: `${redWall.stub1TopProjCm}`,
      group: 'red_wall',
      color: '#B91C1C',
    },
    {
      id: 'dim_rw_s1_bot',
      p1: { x: rS1Bot - s1Bot, y: s1.endV },
      p2: { x: rS1Bot, y: s1.endV },
      offset: 0.25,
      text: `${redWall.stub1BottomProjCm}`,
      group: 'red_wall',
      color: '#B91C1C',
    },
    {
      id: 'dim_rw_s1_thick',
      p1: { x: rS1Top - s1Top, y: s1.startV },
      p2: { x: rS1Bot - s1Bot, y: s1.endV },
      offset: 0.34,
      text: `${redWall.stub1ThicknessCm}`,
      group: 'red_wall',
      color: '#B91C1C',
    },
    {
      id: 'dim_rw_s2_top',
      p1: { x: rS2Top - s2Top, y: s2.startV },
      p2: { x: rS2Top, y: s2.startV },
      offset: -0.25,
      text: `${redWall.stub2TopProjCm}`,
      group: 'red_wall',
      color: '#B91C1C',
    },
    {
      id: 'dim_rw_s2_bot',
      p1: { x: rS2Bot - s2Bot, y: s2.endV },
      p2: { x: rS2Bot, y: s2.endV },
      offset: 0.25,
      text: `${redWall.stub2BottomProjCm}`,
      group: 'red_wall',
      color: '#B91C1C',
    },
    {
      id: 'dim_rw_s2_thick',
      p1: { x: rS2Top - s2Top, y: s2.startV },
      p2: { x: rS2Bot - s2Bot, y: s2.endV },
      offset: 0.34,
      text: `${redWall.stub2ThicknessCm}`,
      group: 'red_wall',
      color: '#B91C1C',
    },
    {
      id: 'dim_rw_s3_top',
      p1: { x: rS3Top - s3Proj, y: s3.startV },
      p2: { x: rS3Top, y: s3.startV },
      offset: -0.25,
      text: `${redWall.stub3ProjCm}`,
      group: 'red_wall',
      color: '#B91C1C',
    },
    {
      id: 'dim_rw_s3_thick',
      p1: { x: rS3Top - s3Proj, y: s3.startV },
      p2: { x: rS3Bot - s3Proj, y: s3.endV },
      offset: 0.34,
      text: `${redWall.stub3ThicknessCm}`,
      group: 'red_wall',
      color: '#B91C1C',
    }
  );

  // Interior dimension annotations
  if (interior.showInterior) {
    dimensions.push(
      {
        id: 'dim_wc_w',
        p1: { x: 0, y: wcH },
        p2: { x: wcW, y: wcH },
        offset: 0.35,
        text: `${interior.wcWidthCm}`,
        group: 'interior',
        color: '#0369A1',
      },
      {
        id: 'dim_wc_h',
        p1: { x: wcW, y: 0 },
        p2: { x: wcW, y: wcH },
        offset: -0.35,
        text: `${interior.wcHeightCm}`,
        group: 'interior',
        color: '#0369A1',
      },
      {
        id: 'dim_left_gap',
        p1: { x: leftBoundaryU(parcel, wcH), y: wcH },
        p2: { x: leftBoundaryU(parcel, wcH + leftGapM), y: wcH + leftGapM },
        offset: 0.35,
        text: `${interior.leftGapCm}`,
        group: 'interior',
        color: '#475569',
      },
      {
        id: 'dim_top_terrasse',
        p1: { x: wcW, y: 0 },
        p2: { x: rTop0 - wRecess - tRecessWall, y: 0 },
        offset: -0.35,
        text: '905',
        group: 'interior',
        color: '#475569',
      }
    );
  }

  const redWallAreaM2 = redWallPolygons
    .filter((p) => p.id !== 'rw_recess_zone')
    .reduce((acc, p) => acc + p.areaM2, 0);
  const builtAreaM2 =
    redWallAreaM2 +
    interiorPolygons.filter((p) => p.group !== 'terrasse').reduce((acc, p) => acc + p.areaM2, 0);
  const terrasseAreaM2 = Math.max(0, parcel.parcelAreaM2 - builtAreaM2);

  return {
    parcel,
    redWallPath,
    redWallPolygons,
    interiorPolygons,
    dimensions,
    vertices,
    redWallSegments,
    redWallRawSumCm: rawSumCm,
    redWallTargetCm: targetRightCm,
    redWallClosureErrorCm: closureErrorCm,
    redWallClosureRatioPct: closureRatioPct,
    redWallAreaM2,
    builtAreaM2,
    terrasseAreaM2,
    topEdgeCheckCm: interior.wcWidthCm + 905 + redWall.topRecessWidthCm,
    topEdgeTargetCm: targetTopCm,
    leftEdgeCheckCm: interior.wcHeightCm + interior.leftGapCm + 288,
    leftEdgeTargetCm: targetLeftCm,
  };
}
