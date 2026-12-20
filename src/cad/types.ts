export type AnchorId = 'B1841' | 'B1846' | 'B1847' | 'B1840';

export type ViewMode = 'local' | 'lambert' | 'context';

export type TopRecessMode = 'sum_112_26_188' | 'alt_215';

export type ClosureMode = 'adjusted' | 'raw';

export interface SurveyPoint {
  id: AnchorId | 'ST87' | 'ST88' | 'ST71' | 'ST70' | 'ST86';
  x: number;
  y: number;
  reference: string;
  kind: 'boundary' | 'station';
}

export interface Point2D {
  x: number;
  y: number;
}

export interface LocalVertex {
  id: string;
  label: string;
  group: 'red_wall' | 'wc' | 'bua' | 'center_block' | 'parcel';
  u: number; // meters from A along top edge
  v: number; // meters from A along left edge
  worldX: number; // Lambert X
  worldY: number; // Lambert Y
  note?: string;
}

export interface RedWallParams {
  topRecessMode: TopRecessMode;
  topRecessWidthCm: number; // 80
  topRecessLeftDepthCm: number; // 112
  topRecessCapThicknessCm: number; // 26 (or 16)
  topRecessAltHeightCm: number; // 215
  topRecessRightSpanCm: number; // 188
  topRecessWallThickCm: number; // 15 (<15)
  stub1ThicknessCm: number; // 26
  stub1TopProjCm: number; // 86
  stub1BottomProjCm: number; // 75
  middleBaySpanCm: number; // 288
  stub2ThicknessCm: number; // 27
  stub2TopProjCm: number; // 84
  stub2BottomProjCm: number; // 84
  lowerBaySpanCm: number; // 144
  stub3ThicknessCm: number; // 26
  stub3ProjCm: number; // 84 (matches stub 2)
  bottomReturnCm: number; // 64
  closureMode: ClosureMode;
}

export interface InteriorParams {
  wcWidthCm: number; // 258
  wcHeightCm: number; // 302
  leftGapCm: number; // 310
  buaWidthCm: number; // 248
  buaTopSeg1Cm: number; // 53
  buaTopSeg2Cm: number; // 70
  corridorGapCm: number; // 100
  centerTopWidthCm: number; // 333
  centerInnerWidthCm: number; // 319
  centerHeightCm: number; // 266
  centerOuterHeightCm: number; // 249
  centerRightGapCm: number; // 93
  centerWallThickCm: number; // 15
  centerStubReturnCm: number; // 25
  bottomRightSpanCm: number; // 372
  terrasseLineCm: number; // 298
  showInterior: boolean;
  showDimensions: boolean;
  showLabels: boolean;
  showSketchOverlay: boolean;
  sketchOpacity: number;
}

export interface PolygonShape {
  id: string;
  label: string;
  sublabel?: string;
  group: 'red_wall' | 'wc' | 'bua' | 'center_block' | 'terrasse' | 'partition';
  points: Point2D[]; // local (u, v) in meters
  areaM2: number;
  fill: string;
  stroke: string;
  strokeWidth?: number;
  hatch?: 'concrete' | 'wall' | 'none';
}

export interface DimensionAnnotation {
  id: string;
  p1: Point2D; // local (u, v)
  p2: Point2D; // local (u, v)
  offset: number; // perpendicular offset in meters (+outward/right/down)
  text: string;
  rawCm?: number;
  adjustedCm?: number;
  group: 'parcel' | 'red_wall' | 'interior';
  color?: string;
}

export interface SegmentSummary {
  id: string;
  label: string;
  rawCm: number;
  adjustedCm: number;
  deltaCm: number;
  startV: number;
  endV: number;
  kind: 'bay' | 'stub' | 'recess';
}

export interface ParcelGeometry {
  anchorId: AnchorId;
  cornersLocal: { id: AnchorId; alias: string; u: number; v: number; x: number; y: number }[];
  sideLengths: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  diagonals: { d1: number; d2: number };
  interiorAngles: number[];
  parcelAreaM2: number;
  perimeterM: number;
  azimuthTopDeg: number;
  origin: Point2D;
  basisU: Point2D;
  basisV: Point2D;
}

export interface ComputedPlan {
  parcel: ParcelGeometry;
  redWallPath: Point2D[]; // continuous closed outline along the right side
  redWallPolygons: PolygonShape[];
  interiorPolygons: PolygonShape[];
  dimensions: DimensionAnnotation[];
  vertices: LocalVertex[];
  redWallSegments: SegmentSummary[];
  redWallRawSumCm: number;
  redWallTargetCm: number;
  redWallClosureErrorCm: number;
  redWallClosureRatioPct: number;
  redWallAreaM2: number;
  builtAreaM2: number;
  terrasseAreaM2: number;
  topEdgeCheckCm: number;
  topEdgeTargetCm: number;
  leftEdgeCheckCm: number;
  leftEdgeTargetCm: number;
}
