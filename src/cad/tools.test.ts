import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAiDiffPreview,
  buildEarthworkOptimizerPlan,
  buildSmartDivisionPlan,
  scanDrawingForCleanup,
  validateAiActions,
} from './aiBridge';
import { createHistory, pushHistory, redoHistory, undoHistory } from './history';
import { createSeedProject } from './seedProject';
import type { CadLine, CadPoint, CadVrdNode } from './model';
import {
  computePolylineLength,
  extendLineEntity,
  findOsnapPoint,
  offsetPolyline,
  trimLineEntity,
} from './tools/autocad';
import {
  computeCrossSections,
  computeCubatures,
  computeDelaunayTIN,
  computeLongProfile,
  computeVrdPipeHydraulics,
  generateContours,
  parsePointsText,
  sampleElevationFromTin,
} from './tools/covadis';
import {
  computeTopometricPair,
  divideParcelByArea,
  generateFullProjectDXF,
  generateLandXML,
  intersectByGisements,
  lambertMarocToWgs84,
  polyArea,
  projectPointOntoLine,
  wgs84ToLambertMaroc,
} from './tools/topogen';

// --- AutoCAD Tools (1-7) ---
test('AutoCAD: Polyline length with straight segments and bulge arc', () => {
  const straight = computePolylineLength(
    [
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 4 },
    ],
    false
  );
  assert.equal(straight, 7);

  // Semicircle bulge=1 has length pi * r
  const semi = computePolylineLength(
    [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
    ],
    false,
    [1]
  );
  assert.ok(Math.abs(semi - Math.PI) < 0.001, `semi=${semi}`);
});

test('AutoCAD: Offset, Trim, Extend, and OSNAP', () => {
  const off = offsetPolyline(
    [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ],
    2
  );
  assert.ok(Math.abs(off[0].y - 2) < 1e-6);
  assert.ok(Math.abs(off[1].y - 2) < 1e-6);

  const cutter: CadLine = {
    id: 'c1',
    kind: 'line',
    layerId: 'layer_draw',
    start: { x: 5, y: -2 },
    end: { x: 5, y: 2 },
  };
  const target: CadLine = {
    id: 't1',
    kind: 'line',
    layerId: 'layer_draw',
    start: { x: 0, y: 0 },
    end: { x: 10, y: 0 },
  };
  const trimmed = trimLineEntity(target, { x: 9.5, y: 0 }, [target, cutter]);
  assert.ok(trimmed && Math.abs(trimmed.end.x - 5) < 1e-4);

  const shortLine: CadLine = {
    id: 's1',
    kind: 'line',
    layerId: 'layer_draw',
    start: { x: 0, y: 0 },
    end: { x: 2, y: 0 },
  };
  const extended = extendLineEntity(shortLine, { x: 2, y: 0 }, [shortLine, cutter]);
  assert.ok(extended && Math.abs(extended.end.x - 5) < 1e-4);

  const snap = findOsnapPoint(
    { x: 5.1, y: 0.1 },
    [target, cutter],
    { endpoint: true, midpoint: true, center: true, intersection: true, perpendicular: true },
    0.5
  );
  assert.ok(snap && Math.abs(snap.point.x - 5) < 1e-3);
});

// --- Covadis Tools (8-14) ---
test('Covadis: Import points, Delaunay TIN, Contours, Profile, Cross-sections, Cubatures, VRD', () => {
  const parsed = parsePointsText('Name,X,Y,Z\nP1,0,0,100\nP2,10,0,102\nP3,10,10,103\nP4,0,10,101');
  assert.equal(parsed.points.length, 4);
  assert.equal(parsed.errors.length, 0);

  const tin = computeDelaunayTIN(parsed.points);
  assert.ok(tin && tin.triangles.length === 2);

  const zMid = sampleElevationFromTin({ x: 5, y: 5 }, parsed.points, tin);
  assert.ok(Math.abs(zMid - 101.5) < 0.05, `zMid=${zMid}`);

  const contours = generateContours(parsed.points, tin, 0.5, 1.0);
  assert.ok(contours.length >= 4);

  const prof = computeLongProfile(
    [
      { x: 0, y: 5 },
      { x: 10, y: 5 },
    ],
    parsed.points,
    tin,
    2.5,
    1.0,
    100.5
  );
  assert.ok(prof.length >= 4);

  const secs = computeCrossSections(
    [
      { x: 0, y: 5 },
      { x: 10, y: 5 },
    ],
    parsed.points,
    tin,
    5,
    4,
    0,
    101.5
  );
  const cub = computeCubatures(secs);
  assert.ok(Number.isFinite(cub.cutVolumeM3) && Number.isFinite(cub.fillVolumeM3));

  const nodes = new Map<string, CadVrdNode>([
    ['n1', { id: 'n1', kind: 'vrd_node', layerId: 'layer_vrd_sewer', network: 'sewer', position: { x: 0, y: 0 }, tnElevation: 100, invertElevation: 99, depth: 1 }],
    ['n2', { id: 'n2', kind: 'vrd_node', layerId: 'layer_vrd_sewer', network: 'sewer', position: { x: 10, y: 0 }, tnElevation: 100, invertElevation: 98.8, depth: 1.2 }],
  ]);
  const hyd = computeVrdPipeHydraulics(
    { id: 'p1', kind: 'vrd_pipe', layerId: 'layer_vrd_sewer', network: 'sewer', fromNodeId: 'n1', toNodeId: 'n2', diameterMm: 300 },
    nodes
  );
  assert.ok(hyd && Math.abs(hyd.lengthM - 10) < 0.001 && Math.abs(hyd.slopePct - 2.0) < 0.01);
});

// --- Topogen Tools (15-20) ---
test('Topogen: Lambert Maroc Zone 1 <-> WGS84 roundtrip, Topometry, Parcel Division & Exports', () => {
  const orig = { x: 429728.01, y: 509259.95 };
  const wgs = lambertMarocToWgs84(orig.x, orig.y, 'zone1');
  const back = wgs84ToLambertMaroc(wgs.lat, wgs.lon, 'zone1');
  assert.ok(Math.abs(back.x - orig.x) < 0.05, `dx=${back.x - orig.x}`);
  assert.ok(Math.abs(back.y - orig.y) < 0.05, `dy=${back.y - orig.y}`);

  const pair = computeTopometricPair({ x: 0, y: 0 }, { x: 10, y: 10 });
  assert.ok(Math.abs(pair.gisementDeg - 45) < 0.01);
  assert.ok(Math.abs(pair.gisementGon - 50) < 0.01);

  const proj = projectPointOntoLine({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 });
  assert.ok(Math.abs(proj.abscissa - 5) < 1e-4 && Math.abs(Math.abs(proj.offset) - 3) < 1e-4);

  const inter = intersectByGisements({ x: 0, y: 0 }, 90, { x: 5, y: -5 }, 0);
  assert.ok(inter && Math.abs(inter.x - 5) < 0.01 && Math.abs(inter.y) < 0.01);

  // Divide 12x9 = 108 m2 rectangle into 40 m2 & 68 m2
  const rect = [
    { x: 0, y: 0 },
    { x: 12, y: 0 },
    { x: 12, y: 9 },
    { x: 0, y: 9 },
  ];
  const div = divideParcelByArea(rect, 40, 0);
  assert.ok(div && Math.abs(div.areaA - 40) < 0.1 && Math.abs(div.areaB - 68) < 0.1);
  assert.ok(Math.abs(polyArea(div.lotA) + polyArea(div.lotB) - 108) < 0.1);

  const project = createSeedProject();
  const points = project.entities.filter((e): e is CadPoint => e.kind === 'point');
  project.tin = computeDelaunayTIN(points);
  const xml = generateLandXML(project);
  assert.ok(xml.includes('<LandXML') && xml.includes('<Faces>'));
  const dxf = generateFullProjectDXF(project);
  assert.ok(dxf.includes('POLYLINE') && dxf.includes('EOF'));
});

// --- AI Bridge & Undo/Redo (21-25) ---
test('AI Bridge: Validation rejects unsafe/missing targets, Diff Preview applies and Undoes atomically', () => {
  const project = createSeedProject();
  const { valid, errors } = validateAiActions(project, [
    { type: 'deleteEntity', id: 'non_existent_id' },
    { type: 'moveToLayer', entityIds: ['blk_lamp_1', 'blk_lamp_2'], layerId: 'layer_lighting' },
  ]);
  assert.equal(errors.length, 1);
  assert.equal(valid.length, 1);

  const diff = buildAiDiffPreview(project, valid);
  assert.equal(diff.updatedIds.length, 2);
  assert.equal(diff.nextProject.entities.find((e) => e.id === 'blk_lamp_1')?.layerId, 'layer_lighting');
  // Original untouched
  assert.equal(project.entities.find((e) => e.id === 'blk_lamp_1')?.layerId, 'layer_draw');

  // Undo/Redo roundtrip
  let hist = createHistory(project);
  hist = pushHistory(hist, diff.nextProject, 'AI Move Lamps');
  assert.equal(hist.present.entities.find((e) => e.id === 'blk_lamp_1')?.layerId, 'layer_lighting');
  hist = undoHistory(hist);
  assert.equal(hist.present.entities.find((e) => e.id === 'blk_lamp_1')?.layerId, 'layer_draw');
  hist = redoHistory(hist);
  assert.equal(hist.present.entities.find((e) => e.id === 'blk_lamp_1')?.layerId, 'layer_lighting');

  // Cleanup scanner detects misplaced lamps
  const cleanup = scanDrawingForCleanup(project);
  assert.ok(cleanup.actions.length >= 1);

  // Earthwork optimizer converges to valid slope
  const opt = buildEarthworkOptimizerPlan(project);
  assert.equal(opt.actions.length, 1);

  // Smart division creates 2 sublots
  const divPlan = buildSmartDivisionPlan(project, 2, 0);
  assert.equal(divPlan.actions.length, 2);
});
