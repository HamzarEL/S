import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INTERIOR, DEFAULT_RED_WALL } from './data';
import { computeEngineeringPlan } from './geometry';
import { createSeedProject } from './seedProject';
import { computeDelaunayTIN, generateContours } from './tools/covadis';
import type { CadPoint } from './model';
import {
  DEFAULT_DXF_OPTIONS,
  DXF_TEMPLATES,
  auditDxfText,
  buildProjectDXF,
  parseDXF,
  transformEntities,
} from './dxfEngine';

test('buildProjectDXF produces valid R12, R2000, and R2013 DXF files with zero audit errors', () => {
  const project = createSeedProject();
  const pts = project.entities.filter((e): e is CadPoint => e.kind === 'point');
  project.tin = computeDelaunayTIN(pts);
  project.contours = project.tin ? generateContours(pts, project.tin, 0.25, 0.5) : [];
  const plan = computeEngineeringPlan('B1841', DEFAULT_RED_WALL, DEFAULT_INTERIOR);

  for (const version of ['AC1009', 'AC1015', 'AC1027'] as const) {
    const dxf = buildProjectDXF(project, plan, {
      ...DEFAULT_DXF_OPTIONS,
      version,
      includeFrame: true,
    });
    const audit = auditDxfText(dxf);
    assert.equal(audit.valid, true, `Expected valid DXF for ${version}, errors: ${audit.errors.join('; ')}`);
    assert.equal(audit.version, version);
    assert.equal(audit.balancedSections, true);
    assert.equal(audit.hasEOF, true);
    assert.equal(audit.missingLayers.length, 0, `Missing layers in ${version}: ${audit.missingLayers.join(',')}`);
    assert.ok(audit.totalEntities > 40);
    assert.ok((audit.entityCounts['3DFACE'] ?? 0) > 0, 'Expected TIN 3DFACE entities');
    assert.ok((audit.entityCounts['INSERT'] ?? 0) >= 5, 'Expected block INSERT references');
    if (version !== 'AC1009') {
      assert.ok((audit.entityCounts['LWPOLYLINE'] ?? 0) > 0, 'Expected LWPOLYLINE in R2000+');
    } else {
      assert.ok((audit.entityCounts['POLYLINE'] ?? 0) > 0, 'Expected POLYLINE in R12');
    }
  }
});

test('DXF roundtrip parse preserves entities, layers, and local bounds', () => {
  const project = createSeedProject();
  const plan = computeEngineeringPlan('B1841', DEFAULT_RED_WALL, DEFAULT_INTERIOR);
  const dxf = buildProjectDXF(project, plan, {
    ...DEFAULT_DXF_OPTIONS,
    version: 'AC1015',
    coordSpace: 'local',
    units: 'm',
    includeRedWall: false,
    includeInterior: false,
    includeTinFaces: false,
    includeContours: false,
  });

  const parsed = parseDXF(dxf);
  assert.equal(parsed.version, 'AC1015');
  assert.equal(parsed.unitsCode, 6);
  assert.ok(parsed.layers.length >= 10);
  assert.ok(parsed.entities.some((e) => e.kind === 'point'));
  assert.ok(parsed.entities.some((e) => e.kind === 'block'));
  assert.ok(parsed.entities.some((e) => e.kind === 'polygon' || e.kind === 'polyline'));
  assert.ok(parsed.bounds !== null);
  assert.ok(parsed.bounds!.maxX > 11 && parsed.bounds!.maxY > 8);
});

test('DXF unit scaling (cm/mm) and origin offset apply accurately', () => {
  const project = createSeedProject();
  const plan = computeEngineeringPlan('B1841', DEFAULT_RED_WALL, DEFAULT_INTERIOR);
  const dxfCm = buildProjectDXF(project, plan, {
    ...DEFAULT_DXF_OPTIONS,
    coordSpace: 'local',
    units: 'cm',
    originOffsetX: 10,
    originOffsetY: 5,
    includeRedWall: false,
    includeInterior: false,
    includeProjectEntities: false,
    includeTinFaces: false,
    includeContours: false,
    includeVrd: false,
    includeTexts: false,
  });
  const parsed = parseDXF(dxfCm);
  assert.equal(parsed.unitsCode, 5);
  assert.ok(parsed.bounds !== null);
  assert.ok(Math.abs(parsed.bounds!.minX - 1000) < 5, `Expected minX≈1000 cm, got ${parsed.bounds!.minX}`);
  assert.ok(Math.abs(parsed.bounds!.minY - 500) < 5, `Expected minY≈500 cm, got ${parsed.bounds!.minY}`);
});

test('auditDxfText detects malformed DXF missing EOF and unclosed POLYLINE', () => {
  const broken = ['0', 'SECTION', '2', 'ENTITIES', '0', 'POLYLINE', '8', '0', '0', 'VERTEX', '10', '0', '20', '0'].join('\n');
  const audit = auditDxfText(broken);
  assert.equal(audit.valid, false);
  assert.equal(audit.hasEOF, false);
  assert.equal(audit.balancedSections, false);
  assert.ok(audit.errors.length >= 2);
});

test('DXF_TEMPLATES produce valid entities and transformEntities shifts cleanly', () => {
  for (const tpl of DXF_TEMPLATES) {
    const ents = tpl.build();
    assert.ok(ents.length >= 3);
    const shifted = transformEntities(ents, 2, 3, 1);
    assert.equal(shifted.length, ents.length);
  }
});
