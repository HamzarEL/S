import { computeParcelGeometry } from './geometry';
import type { CadEntity, CadLayer, CadProject } from './model';

export const DEFAULT_LAYERS: CadLayer[] = [
  { id: 'layer_parcel', name: 'حدود القطعة (Bornage)', color: '#1D4ED8', lineStyle: 'solid', lineWidth: 2, visible: true, locked: false },
  { id: 'layer_draw', name: 'الرسم العام (AutoCAD)', color: '#0F172A', lineStyle: 'solid', lineWidth: 1.6, visible: true, locked: false },
  { id: 'layer_topo', name: 'النقاط الطبوغرافية (Semis)', color: '#0E7490', lineStyle: 'solid', lineWidth: 1.2, visible: true, locked: false },
  { id: 'layer_tin', name: 'الشبكة والمنحنيات (MNT)', color: '#78716C', lineStyle: 'solid', lineWidth: 0.9, visible: true, locked: false },
  { id: 'layer_axis', name: 'محور المشروع (Axe)', color: '#D97706', lineStyle: 'dashdot', lineWidth: 1.8, visible: true, locked: false },
  { id: 'layer_vrd_sewer', name: 'الصرف الصحي (EU/EP)', color: '#9A3412', lineStyle: 'solid', lineWidth: 2.2, visible: true, locked: false },
  { id: 'layer_vrd_water', name: 'الماء الصالح للشرب (AEP)', color: '#0284C7', lineStyle: 'dashed', lineWidth: 1.8, visible: true, locked: false },
  { id: 'layer_lighting', name: 'الإنارة العمومية', color: '#CA8A04', lineStyle: 'solid', lineWidth: 1.5, visible: true, locked: false },
  { id: 'layer_green', name: 'المساحات الخضراء', color: '#15803D', lineStyle: 'solid', lineWidth: 1.2, visible: true, locked: false },
  { id: 'layer_hatch', name: 'التهشير (Hatch)', color: '#475569', lineStyle: 'solid', lineWidth: 1, visible: true, locked: false },
  { id: 'layer_labels', name: 'النصوص والترقيم (Habillage)', color: '#1E293B', lineStyle: 'solid', lineWidth: 1, visible: true, locked: false },
];

export function createSeedProject(): CadProject {
  const parcel = computeParcelGeometry('B1841');
  const parcelVerts = parcel.cornersLocal.map((c) => ({ x: c.u, y: c.v }));

  const entities: CadEntity[] = [
    // Parcel boundary polygon from T31416/36 SDI
    {
      id: 'parcel_main',
      kind: 'polygon',
      layerId: 'layer_parcel',
      name: 'القطعة الأم T31416/36',
      vertices: parcelVerts,
      hatch: 'none',
      fillOpacity: 0.08,
      label: 'T31416/36',
      isParcel: true,
    },
    // Sample topographic elevation grid (natural ground TN around 124.2m - 126.8m)
    ...generateInitialTopoPoints(),
    // Project road / axis polyline across Terrasse
    {
      id: 'axis_main',
      kind: 'polyline',
      layerId: 'layer_axis',
      name: 'المحور الرئيسي',
      vertices: [
        { x: 0.2, y: 4.55 },
        { x: 4.4, y: 4.35 },
        { x: 8.6, y: 4.7 },
        { x: 11.75, y: 4.5 },
      ],
      closed: false,
      isAxis: true,
    },
    // Reference blocks (trees, lamps, manholes) for AI Copilot & Block tools
    { id: 'blk_lamp_1', kind: 'block', layerId: 'layer_draw', name: 'عمود إنارة 1', symbol: 'lamp', position: { x: 1.5, y: 3.4 }, rotationDeg: 0, scale: 1, z: 125.1 },
    { id: 'blk_lamp_2', kind: 'block', layerId: 'layer_draw', name: 'عمود إنارة 2', symbol: 'lamp', position: { x: 6.2, y: 3.45 }, rotationDeg: 0, scale: 1, z: 125.55 },
    { id: 'blk_lamp_3', kind: 'block', layerId: 'layer_draw', name: 'عمود إنارة 3', symbol: 'lamp', position: { x: 10.2, y: 3.4 }, rotationDeg: 0, scale: 1, z: 126.15 },
    { id: 'blk_tree_1', kind: 'block', layerId: 'layer_green', name: 'شجرة 1', symbol: 'tree', position: { x: 3.4, y: 1.15 }, rotationDeg: 0, scale: 1.05, z: 125.35 },
    { id: 'blk_tree_2', kind: 'block', layerId: 'layer_green', name: 'شجرة 2', symbol: 'tree', position: { x: 8.4, y: 1.2 }, rotationDeg: 0, scale: 0.95, z: 126.05 },
    // Sample VRD Sewer network with 3 nodes & 2 pipes
    { id: 'vrd_n1', kind: 'vrd_node', layerId: 'layer_vrd_sewer', name: 'R1 (بالوعة)', network: 'sewer', position: { x: 1.1, y: 5.5 }, tnElevation: 124.85, invertElevation: 123.75, depth: 1.1 },
    { id: 'vrd_n2', kind: 'vrd_node', layerId: 'layer_vrd_sewer', name: 'R2 (بالوعة)', network: 'sewer', position: { x: 6.1, y: 5.5 }, tnElevation: 125.3, invertElevation: 123.62, depth: 1.68 },
    { id: 'vrd_n3', kind: 'vrd_node', layerId: 'layer_vrd_sewer', name: 'R3 (مصب)', network: 'sewer', position: { x: 10.8, y: 5.5 }, tnElevation: 125.75, invertElevation: 123.48, depth: 2.27 },
    { id: 'vrd_p1', kind: 'vrd_pipe', layerId: 'layer_vrd_sewer', name: 'قناة R1-R2', network: 'sewer', fromNodeId: 'vrd_n1', toNodeId: 'vrd_n2', diameterMm: 300, material: 'PVC CR8', lengthM: 5.0, slopePct: 2.6 },
    { id: 'vrd_p2', kind: 'vrd_pipe', layerId: 'layer_vrd_sewer', name: 'قناة R2-R3', network: 'sewer', fromNodeId: 'vrd_n2', toNodeId: 'vrd_n3', diameterMm: 300, material: 'PVC CR8', lengthM: 4.7, slopePct: 2.98 },
  ];

  return {
    layers: DEFAULT_LAYERS,
    entities,
    tin: null,
    contours: [],
    settings: {
      projectElevationOffset: 0,
      projectSlopePct: 0.8,
      projectGradeStartZ: null,
      roadHalfWidthM: 1.5,
      contourMinorIntervalM: 0.25,
      contourMajorIntervalM: 0.5,
      showTin: false,
      showContours: false,
      showHabillage: false,
      showPointLabels: false,
      osnapEnabled: true,
      osnapModes: {
        endpoint: true,
        midpoint: true,
        center: true,
        intersection: true,
        perpendicular: true,
      },
      activeLayerId: 'layer_draw',
      crossSectionSpacingM: 3,
      crossSectionWidthM: 4,
    },
    cartouche: {
      paperSize: 'A3',
      orientation: 'landscape',
      scaleDenom: 100,
      projectTitle: 'مشروع تهيئة قطعة أرضية — مخطط هندسي وطبوغرافي',
      parcelRef: 'T31416/36 SDI',
      clientName: 'صاحب المشروع',
      engineerName: 'مكتب الدراسات الطبوغرافية والهندسية',
      dateStr: new Date().toISOString().slice(0, 10),
      coordSystem: 'Lambert Maroc Zone 1',
    },
  };
}

function generateInitialTopoPoints(): CadEntity[] {
  const pts: CadEntity[] = [];
  // Gentle natural terrain sloping gently from East (126.4m) to West (124.5m) with mild undulation
  const xs = [0, 2.9, 5.9, 8.9, 11.95];
  const ys = [0, 2.25, 4.5, 6.75, 9.0];
  let idx = 1;
  for (const y of ys) {
    for (const x of xs) {
      const slope = 124.55 + (x / 12) * 1.65 + (y / 9) * 0.45;
      const ridge = Math.sin(x * 0.55) * 0.18 + Math.cos(y * 0.7) * 0.14;
      pts.push({
        id: `pt_tn_${idx}`,
        kind: 'point',
        layerId: 'layer_topo',
        name: `P${idx}`,
        x: +x.toFixed(2),
        y: +y.toFixed(2),
        z: +(slope + ridge).toFixed(2),
        code: idx === 1 || idx === 5 || idx === 21 || idx === 25 ? 'BORNE' : 'TN',
      });
      idx++;
    }
  }
  return pts;
}
