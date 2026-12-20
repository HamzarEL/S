import type { AnchorId, InteriorParams, RedWallParams, SurveyPoint } from './types';

export const PROJECT_META = {
  parcelTitle: 'T31416/36 SDI',
  stationRef: 'T13057/36 SDII',
  sourcePath: '2T-SERVEUR\\Travaux Topographiques\\T31416-36\\Topo\\Topo.tpg',
  topoImage: '/assets/aistudio/IMG-20261218-WA0024_8962a8a7.jpg',
  sketchImage: '/assets/aistudio/IMG_20261218_162954_68b32cb0.jpg',
};

export const SURVEY_POINTS: SurveyPoint[] = [
  { id: 'ST87', x: 429748.90, y: 509219.94, reference: 'T13057/36 SDII', kind: 'station' },
  { id: 'ST88', x: 429771.78, y: 509319.37, reference: 'T13057/36 SDII', kind: 'station' },
  { id: 'ST71', x: 429678.59, y: 509265.53, reference: 'T13057/36 SDII', kind: 'station' },
  { id: 'ST70', x: 429654.42, y: 509207.61, reference: 'T13057/36 SDII', kind: 'station' },
  { id: 'ST86', x: 429694.34, y: 509155.18, reference: 'T13057/36 SDII', kind: 'station' },
  { id: 'B1841', x: 429728.01, y: 509259.95, reference: 'T31416/36 SDI', kind: 'boundary' },
  { id: 'B1846', x: 429738.40, y: 509254.00, reference: 'T31416/36 SDI', kind: 'boundary' },
  { id: 'B1847', x: 429733.93, y: 509246.19, reference: 'T31416/36 SDI', kind: 'boundary' },
  { id: 'B1840', x: 429723.52, y: 509252.15, reference: 'T31416/36 SDI', kind: 'boundary' },
];

export const BOUNDARY_ORDER: AnchorId[] = ['B1841', 'B1846', 'B1847', 'B1840'];

export const DEFAULT_RED_WALL: RedWallParams = {
  topRecessMode: 'sum_112_26_188',
  topRecessWidthCm: 80,
  topRecessLeftDepthCm: 112,
  topRecessCapThicknessCm: 26,
  topRecessAltHeightCm: 215,
  topRecessRightSpanCm: 188,
  topRecessWallThickCm: 15,
  stub1ThicknessCm: 26,
  stub1TopProjCm: 86,
  stub1BottomProjCm: 75,
  middleBaySpanCm: 288,
  stub2ThicknessCm: 27,
  stub2TopProjCm: 84,
  stub2BottomProjCm: 84,
  lowerBaySpanCm: 144,
  stub3ThicknessCm: 26,
  stub3ProjCm: 84,
  bottomReturnCm: 64,
  closureMode: 'adjusted',
};

export const DEFAULT_INTERIOR: InteriorParams = {
  wcWidthCm: 258,
  wcHeightCm: 302,
  leftGapCm: 310,
  buaWidthCm: 248,
  buaTopSeg1Cm: 53,
  buaTopSeg2Cm: 70,
  corridorGapCm: 100,
  centerTopWidthCm: 333,
  centerInnerWidthCm: 319,
  centerHeightCm: 266,
  centerOuterHeightCm: 249,
  centerRightGapCm: 93,
  centerWallThickCm: 15,
  centerStubReturnCm: 25,
  bottomRightSpanCm: 372,
  terrasseLineCm: 298,
  showInterior: true,
  showDimensions: true,
  showLabels: true,
  showSketchOverlay: false,
  sketchOpacity: 0.35,
};
