import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INTERIOR, DEFAULT_RED_WALL } from './data';
import { generateCSV, generateDXF } from './export';
import { computeEngineeringPlan, computeParcelGeometry, localToWorld, worldToLocal } from './geometry';

test('parcel T31416/36 has exact ~12m x 9m dimensions and ~107.85 m2 area', () => {
  const parcel = computeParcelGeometry('B1841');
  assert.ok(Math.abs(parcel.sideLengths.top - 11.9731) < 0.001, `top=${parcel.sideLengths.top}`);
  assert.ok(Math.abs(parcel.sideLengths.right - 8.9987) < 0.001, `right=${parcel.sideLengths.right}`);
  assert.ok(Math.abs(parcel.sideLengths.bottom - 11.9954) < 0.001, `bottom=${parcel.sideLengths.bottom}`);
  assert.ok(Math.abs(parcel.sideLengths.left - 9.0) < 0.001, `left=${parcel.sideLengths.left}`);
  assert.ok(Math.abs(parcel.parcelAreaM2 - 107.8504) < 0.01, `area=${parcel.parcelAreaM2}`);
  // Interior angles are all ~90 degrees
  for (const ang of parcel.interiorAngles) {
    assert.ok(Math.abs(ang - 90) < 0.25, `angle=${ang}`);
  }
});

test('localToWorld and worldToLocal are exact inverses', () => {
  const parcel = computeParcelGeometry('B1841');
  const samples = [
    { u: 0, v: 0 },
    { u: 11.9731, v: 0 },
    { u: 2.58, v: 3.02 },
    { u: 11.11, v: 4.5 },
  ];
  for (const s of samples) {
    const w = localToWorld(s.u, s.v, parcel);
    const back = worldToLocal(w.x, w.y, parcel);
    assert.ok(Math.abs(back.u - s.u) < 1e-6);
    assert.ok(Math.abs(back.v - s.v) < 1e-6);
  }
});

test('red wall default closure sum matches 901 cm vs 899.9 cm target (+1.13 cm)', () => {
  const plan = computeEngineeringPlan('B1841', DEFAULT_RED_WALL, DEFAULT_INTERIOR);
  assert.equal(plan.redWallRawSumCm, 901);
  assert.ok(Math.abs(plan.redWallClosureErrorCm - 1.13) < 0.1, `err=${plan.redWallClosureErrorCm}`);
  // Adjusted mode closes exactly to the right parcel edge
  const lastSeg = plan.redWallSegments[plan.redWallSegments.length - 1];
  assert.ok(Math.abs(lastSeg.endV * 100 - plan.redWallTargetCm) < 0.01);
});

test('switching top recess mode to alt_215 updates closure calculation', () => {
  const plan = computeEngineeringPlan(
    'B1841',
    { ...DEFAULT_RED_WALL, topRecessMode: 'alt_215', closureMode: 'raw' },
    DEFAULT_INTERIOR
  );
  // 215 + 26 + 288 + 27 + 144 + 26 + 64 = 790
  assert.equal(plan.redWallRawSumCm, 790);
  const lastSeg = plan.redWallSegments[plan.redWallSegments.length - 1];
  assert.ok(Math.abs(lastSeg.endV * 100 - 790) < 0.01);
});

test('changing anchor corner A rotates basis cleanly while preserving area', () => {
  const p1 = computeParcelGeometry('B1841');
  const p2 = computeParcelGeometry('B1846');
  const p3 = computeParcelGeometry('B1840');
  assert.equal(p2.cornersLocal[0].id, 'B1846');
  assert.equal(p2.cornersLocal[0].alias, 'A');
  assert.ok(Math.abs(p1.parcelAreaM2 - p2.parcelAreaM2) < 1e-4);
  assert.ok(Math.abs(p1.parcelAreaM2 - p3.parcelAreaM2) < 1e-4);
  // From B1846, side toward B1847 is 8.999m (short side)
  assert.ok(Math.abs(p2.sideLengths.top - 8.9987) < 0.001);
});

test('DXF and CSV exports include real Lambert coordinates and red wall vertices', () => {
  const plan = computeEngineeringPlan('B1841', DEFAULT_RED_WALL, DEFAULT_INTERIOR);
  const dxf = generateDXF(plan);
  assert.ok(dxf.includes('PARCEL_T31416_36'));
  assert.ok(dxf.includes('RED_WALL_DETAIL'));
  assert.ok(dxf.includes('429728.0100'));
  assert.ok(dxf.includes('509259.9500'));

  const csv = generateCSV(plan);
  assert.ok(csv.startsWith('ID,Label,Group,Local_U_m,Local_V_m,Lambert_X_m,Lambert_Y_m,Note'));
  assert.ok(csv.includes('B1841'));
  assert.ok(csv.includes('R1'));
  assert.ok(csv.includes('R16'));
});
