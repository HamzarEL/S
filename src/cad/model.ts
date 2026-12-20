export type LayerLineStyle = 'solid' | 'dashed' | 'dotted' | 'dashdot';

export type HatchPatternId = 'none' | 'building' | 'road' | 'green' | 'concrete' | 'water';

export type BlockSymbolType = 'tree' | 'lamp' | 'manhole' | 'monument' | 'hydrant' | 'pole';

export type VrdNetworkType = 'sewer' | 'water' | 'electric';

export type ToolTab = 'autocad' | 'covadis' | 'topogen' | 'ai' | 'parcel' | 'dxf';

export type ActiveToolId =
  | 'select'
  | 'polyline'
  | 'offset'
  | 'trim_extend'
  | 'osnap'
  | 'layers'
  | 'hatch'
  | 'block'
  | 'points_io'
  | 'tin'
  | 'contours'
  | 'profile_long'
  | 'profile_cross'
  | 'cubatures'
  | 'vrd'
  | 'coord_transform'
  | 'topometric'
  | 'parcel_division'
  | 'coord_table'
  | 'habillage'
  | 'layout_export'
  | 'ai_copilot'
  | 'ai_cleanup'
  | 'ai_optimizer'
  | 'ai_division'
  | 'ai_habillage';

export type OsnapMode = 'endpoint' | 'midpoint' | 'center' | 'intersection' | 'perpendicular';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 extends Vec2 {
  z: number;
}

export interface CadLayer {
  id: string;
  name: string;
  color: string;
  lineStyle: LayerLineStyle;
  lineWidth: number;
  visible: boolean;
  locked: boolean;
}

interface BaseEntity {
  id: string;
  layerId: string;
  name?: string;
}

export interface CadPoint extends BaseEntity {
  kind: 'point';
  x: number;
  y: number;
  z: number;
  code?: string;
  isBoundary?: boolean;
}

export interface CadLine extends BaseEntity {
  kind: 'line';
  start: Vec2;
  end: Vec2;
  z1?: number;
  z2?: number;
}

export interface CadPolyline extends BaseEntity {
  kind: 'polyline';
  vertices: Vec2[];
  /** Optional bulge per segment (tan(theta/4)) for curved arcs */
  bulges?: number[];
  closed: boolean;
  elevation?: number;
  isAxis?: boolean;
}

export interface CadPolygon extends BaseEntity {
  kind: 'polygon';
  vertices: Vec2[];
  hatch: HatchPatternId;
  fillColor?: string;
  fillOpacity?: number;
  elevation?: number;
  label?: string;
  isParcel?: boolean;
  isSubParcel?: boolean;
}

export interface CadBlock extends BaseEntity {
  kind: 'block';
  symbol: BlockSymbolType;
  position: Vec2;
  rotationDeg: number;
  scale: number;
  z?: number;
}

export interface CadVrdNode extends BaseEntity {
  kind: 'vrd_node';
  network: VrdNetworkType;
  position: Vec2;
  tnElevation: number;
  invertElevation: number; // Radier / Fil d'eau
  depth: number; // tn - invert
}

export interface CadVrdPipe extends BaseEntity {
  kind: 'vrd_pipe';
  network: VrdNetworkType;
  fromNodeId: string;
  toNodeId: string;
  diameterMm: number;
  material?: string;
  slopePct?: number;
  lengthM?: number;
}

export interface CadText extends BaseEntity {
  kind: 'text';
  position: Vec2;
  text: string;
  size: number;
  rotationDeg?: number;
  color?: string;
  category?: 'label' | 'dimension' | 'bornage' | 'contour';
}

export type CadEntity =
  | CadPoint
  | CadLine
  | CadPolyline
  | CadPolygon
  | CadBlock
  | CadVrdNode
  | CadVrdPipe
  | CadText;

export interface TinTriangle {
  a: string; // CadPoint id
  b: string;
  c: string;
}

export interface TinMesh {
  triangles: TinTriangle[];
  pointIds: string[];
  generatedAt: number;
}

export interface ContourLine {
  id: string;
  elevation: number;
  isMaster: boolean;
  segments: [Vec2, Vec2][];
}

export interface ProfilePoint {
  station: number; // distance along axis (m)
  x: number;
  y: number;
  tnZ: number; // natural ground elevation
  projectZ: number; // design elevation
  deltaZ: number; // project - tn (+ fill / - cut)
}

export interface CrossSection {
  id: string;
  station: number;
  center: Vec2;
  tangent: Vec2;
  normal: Vec2;
  samples: { offset: number; tnZ: number; projectZ: number }[];
  cutAreaM2: number;
  fillAreaM2: number;
}

export interface CubatureResult {
  cutVolumeM3: number;
  fillVolumeM3: number;
  netVolumeM3: number;
  sampleCount: number;
  cellAreaM2: number;
  gridBreakdown: {
    label: string;
    stationStart: number;
    stationEnd: number;
    cutM3: number;
    fillM3: number;
  }[];
}

export interface CartoucheConfig {
  paperSize: 'A4' | 'A3' | 'A1';
  orientation: 'landscape' | 'portrait';
  scaleDenom: number; // e.g. 100 -> 1:100
  projectTitle: string;
  parcelRef: string;
  clientName: string;
  engineerName: string;
  dateStr: string;
  coordSystem: string;
}

export interface ProjectDesignSettings {
  projectElevationOffset: number; // delta added to average TN
  projectSlopePct: number; // longitudinal design slope %
  projectGradeStartZ: number | null; // explicit start Z if set
  roadHalfWidthM: number;
  contourMinorIntervalM: number;
  contourMajorIntervalM: number;
  showTin: boolean;
  showContours: boolean;
  showHabillage: boolean;
  showPointLabels: boolean;
  osnapEnabled: boolean;
  osnapModes: Record<OsnapMode, boolean>;
  activeLayerId: string;
  crossSectionSpacingM: number;
  crossSectionWidthM: number;
}

export interface CadProject {
  layers: CadLayer[];
  entities: CadEntity[];
  tin: TinMesh | null;
  contours: ContourLine[];
  settings: ProjectDesignSettings;
  cartouche: CartoucheConfig;
}

/** Structured, validated mutations allowed through the AI Action Bridge */
export type AiAction =
  | { type: 'addEntity'; entity: CadEntity; reason?: string }
  | { type: 'updateEntity'; id: string; patch: Partial<CadEntity>; reason?: string }
  | { type: 'deleteEntity'; id: string; reason?: string }
  | { type: 'moveToLayer'; entityIds: string[]; layerId: string; newLayer?: CadLayer; reason?: string }
  | { type: 'modifyVertex'; entityId: string; vertexIndex: number; position: Vec2; reason?: string }
  | { type: 'updateElevation'; entityId: string; z: number; reason?: string }
  | { type: 'setProfileGrade'; startZ: number; slopePct: number; reason?: string }
  | { type: 'updateCartouche'; patch: Partial<CartoucheConfig>; reason?: string }
  | { type: 'updateSettings'; patch: Partial<ProjectDesignSettings>; reason?: string };

export interface AiActionPlan {
  id: string;
  sourceTool: ActiveToolId;
  title: string;
  summary: string;
  actions: AiAction[];
  validationErrors: string[];
  validationWarnings: string[];
}

export interface AiDiffSummary {
  addedIds: string[];
  updatedIds: string[];
  deletedIds: string[];
  nextProject: CadProject;
  entries: {
    kind: 'add' | 'update' | 'delete' | 'setting';
    targetId: string;
    label: string;
    detail: string;
  }[];
}
