import { localToWorld } from './geometry';
import type { ComputedPlan, Point2D } from './types';

function dxfLine(layer: string, p1: Point2D, p2: Point2D): string {
  return [
    '0', 'LINE',
    '8', layer,
    '10', p1.x.toFixed(4),
    '20', p1.y.toFixed(4),
    '30', '0.0',
    '11', p2.x.toFixed(4),
    '21', p2.y.toFixed(4),
    '31', '0.0',
  ].join('\n');
}

function dxfPolyline(layer: string, points: Point2D[], closed = true): string {
  const lines: string[] = [
    '0', 'POLYLINE',
    '8', layer,
    '66', '1',
    '70', closed ? '1' : '0',
  ];
  for (const pt of points) {
    lines.push('0', 'VERTEX', '8', layer, '10', pt.x.toFixed(4), '20', pt.y.toFixed(4), '30', '0.0');
  }
  lines.push('0', 'SEQEND');
  return lines.join('\n');
}

function dxfText(layer: string, p: Point2D, text: string, height = 0.25): string {
  return [
    '0', 'TEXT',
    '8', layer,
    '10', p.x.toFixed(4),
    '20', p.y.toFixed(4),
    '30', '0.0',
    '40', height.toFixed(2),
    '1', text,
  ].join('\n');
}

/**
 * Generates an AutoCAD DXF (ASCII) in true Lambert coordinates (meters).
 */
export function generateDXF(plan: ComputedPlan): string {
  const entities: string[] = [];

  // Parcel boundary (real world Lambert coords)
  const parcelWorldPts = plan.parcel.cornersLocal.map((c) => ({ x: c.x, y: c.y }));
  entities.push(dxfPolyline('PARCEL_T31416_36', parcelWorldPts, true));

  plan.parcel.cornersLocal.forEach((c) => {
    entities.push(dxfText('PARCEL_LABELS', { x: c.x + 0.12, y: c.y + 0.12 }, `${c.alias}-${c.id}`, 0.26));
  });

  // Red-circled wall polygons
  plan.redWallPolygons.forEach((poly) => {
    const worldPts = poly.points.map((pt) => localToWorld(pt.x, pt.y, plan.parcel));
    entities.push(dxfPolyline('RED_WALL_DETAIL', worldPts, true));
  });

  // Red-circled wall continuous path
  const rwPathWorld = plan.redWallPath.map((pt) => localToWorld(pt.x, pt.y, plan.parcel));
  entities.push(dxfPolyline('RED_WALL_OUTLINE', rwPathWorld, false));

  // Interior polygons
  plan.interiorPolygons.forEach((poly) => {
    const worldPts = poly.points.map((pt) => localToWorld(pt.x, pt.y, plan.parcel));
    entities.push(dxfPolyline('INTERIOR_LAYOUT', worldPts, true));
    const cx = worldPts.reduce((a, p) => a + p.x, 0) / worldPts.length;
    const cy = worldPts.reduce((a, p) => a + p.y, 0) / worldPts.length;
    entities.push(dxfText('INTERIOR_LABELS', { x: cx, y: cy }, poly.id, 0.2));
  });

  // Red wall vertex markers
  plan.vertices
    .filter((v) => v.group === 'red_wall')
    .forEach((v) => {
      const p = { x: v.worldX, y: v.worldY };
      entities.push(dxfLine('RED_WALL_POINTS', { x: p.x - 0.08, y: p.y }, { x: p.x + 0.08, y: p.y }));
      entities.push(dxfLine('RED_WALL_POINTS', { x: p.x, y: p.y - 0.08 }, { x: p.x, y: p.y + 0.08 }));
      entities.push(dxfText('RED_WALL_POINTS', { x: p.x + 0.08, y: p.y + 0.08 }, v.label, 0.14));
    });

  return [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER',
    '1', 'AC1009',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
    ...entities,
    '0', 'ENDSEC',
    '0', 'EOF',
  ].join('\n');
}

/**
 * Generates a UTF-8 CSV table with both local (u, v) and Lambert (X, Y) coordinates.
 */
export function generateCSV(plan: ComputedPlan): string {
  const header = 'ID,Label,Group,Local_U_m,Local_V_m,Lambert_X_m,Lambert_Y_m,Note';
  const rows = plan.vertices.map((v) =>
    [
      v.id,
      `"${v.label}"`,
      v.group,
      v.u.toFixed(4),
      v.v.toFixed(4),
      v.worldX.toFixed(3),
      v.worldY.toFixed(3),
      `"${v.note ?? ''}"`,
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

export function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
