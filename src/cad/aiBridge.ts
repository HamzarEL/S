import { cloneProject } from './history';
import type {
  ActiveToolId,
  AiAction,
  AiActionPlan,
  AiDiffSummary,
  CadEntity,
  CadPoint,
  CadPolygon,
  CadPolyline,
  CadProject,
  Vec2,
} from './model';
import { computeCrossSections, computeCubatures, computeLongProfile } from './tools/covadis';
import { divideParcelByArea, generateHabillageEntities, polyArea } from './tools/topogen';

const ALLOWED_ACTION_TYPES = new Set([
  'addEntity',
  'updateEntity',
  'deleteEntity',
  'moveToLayer',
  'modifyVertex',
  'updateElevation',
  'setProfileGrade',
  'updateCartouche',
  'updateSettings',
]);

/** Creates a compact, safe JSON summary of the current CAD project for Gemini */
export function buildProjectSummaryForAI(project: CadProject) {
  return {
    layers: project.layers.map((l) => ({ id: l.id, name: l.name, color: l.color, visible: l.visible })),
    entities: project.entities.slice(0, 80).map((e) => {
      if (e.kind === 'point') return { id: e.id, kind: e.kind, name: e.name, layerId: e.layerId, x: e.x, y: e.y, z: e.z, code: e.code };
      if (e.kind === 'block') return { id: e.id, kind: e.kind, name: e.name, symbol: e.symbol, layerId: e.layerId, position: e.position };
      if (e.kind === 'line') return { id: e.id, kind: e.kind, name: e.name, layerId: e.layerId, start: e.start, end: e.end };
      if (e.kind === 'polyline' || e.kind === 'polygon') {
        return {
          id: e.id,
          kind: e.kind,
          name: e.name,
          layerId: e.layerId,
          vertexCount: e.vertices.length,
          hatch: e.kind === 'polygon' ? e.hatch : undefined,
          isParcel: e.kind === 'polygon' ? e.isParcel : undefined,
          isAxis: e.kind === 'polyline' ? e.isAxis : undefined,
        };
      }
      return { id: e.id, kind: e.kind, name: e.name, layerId: e.layerId };
    }),
    settings: {
      roadHalfWidthM: project.settings.roadHalfWidthM,
      projectSlopePct: project.settings.projectSlopePct,
      projectGradeStartZ: project.settings.projectGradeStartZ,
      showTin: project.settings.showTin,
      showContours: project.settings.showContours,
      showHabillage: project.settings.showHabillage,
    },
    cartouche: project.cartouche,
  };
}

/** Validates an AI action list against the current project state before generating a Diff Preview */
export function validateAiActions(
  project: CadProject,
  actions: AiAction[]
): { valid: AiAction[]; errors: string[]; warnings: string[] } {
  const valid: AiAction[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const entityIds = new Set(project.entities.map((e) => e.id));
  const layerIds = new Set(project.layers.map((l) => l.id));

  for (const act of actions) {
    if (!act || !ALLOWED_ACTION_TYPES.has(act.type)) {
      errors.push(`أمر غير مدعوم تم رفضه: ${String((act as { type?: unknown })?.type)}`);
      continue;
    }

    if (act.type === 'deleteEntity') {
      if (!entityIds.has(act.id)) {
        errors.push(`لا يمكن حذف عنصر غير موجود: ${act.id}`);
        continue;
      }
      const ent = project.entities.find((e) => e.id === act.id);
      if (ent && project.layers.find((l) => l.id === ent.layerId)?.locked) {
        errors.push(`العنصر ${act.id} داخل طبقة مقفلة.`);
        continue;
      }
      valid.push(act);
    } else if (act.type === 'updateEntity') {
      if (!entityIds.has(act.id)) {
        errors.push(`لا يمكن تعديل عنصر غير موجود: ${act.id}`);
        continue;
      }
      valid.push(act);
    } else if (act.type === 'addEntity') {
      const ent = act.entity as Partial<CadEntity> | undefined;
      if (!ent || !ent.kind || !ent.layerId) {
        errors.push('عنصر جديد ناقص البيانات (kind/layerId).');
        continue;
      }
      if (!layerIds.has(ent.layerId)) {
        warnings.push(`الطبقة ${ent.layerId} غير موجودة، سيتم التحويل إلى layer_draw.`);
        valid.push({
          ...act,
          entity: { ...(ent as CadEntity), id: ent.id || `ai_${Date.now()}_${valid.length}`, layerId: 'layer_draw' },
        });
      } else {
        valid.push({
          ...act,
          entity: { ...(ent as CadEntity), id: ent.id || `ai_${Date.now()}_${valid.length}` },
        });
      }
    } else if (act.type === 'moveToLayer') {
      const existingIds = act.entityIds.filter((id) => entityIds.has(id));
      if (existingIds.length === 0) {
        errors.push(`لم يتم العثور على عناصر صالحة لنقلها للطبقة ${act.layerId}.`);
        continue;
      }
      if (!layerIds.has(act.layerId) && !act.newLayer) {
        warnings.push(`سيتم إنشاء الطبقة تلقائياً: ${act.layerId}`);
      }
      valid.push({ ...act, entityIds: existingIds });
    } else if (act.type === 'modifyVertex') {
      const ent = project.entities.find((e) => e.id === act.entityId);
      if (!ent || (ent.kind !== 'polyline' && ent.kind !== 'polygon')) {
        errors.push(`العنصر ${act.entityId} لا يقبل تعديل الرؤوس.`);
        continue;
      }
      if (act.vertexIndex < 0 || act.vertexIndex >= ent.vertices.length) {
        errors.push(`رقم الرأس غير صحيح للعنصر ${act.entityId}.`);
        continue;
      }
      if (!Number.isFinite(act.position?.x) || !Number.isFinite(act.position?.y)) {
        errors.push(`إحداثيات الرأس غير صالحة للعنصر ${act.entityId}.`);
        continue;
      }
      valid.push(act);
    } else if (act.type === 'updateElevation') {
      if (!entityIds.has(act.entityId) || !Number.isFinite(act.z)) {
        errors.push(`قيمة ارتفاع غير صالحة للعنصر ${act.entityId}.`);
        continue;
      }
      valid.push(act);
    } else if (act.type === 'setProfileGrade') {
      if (!Number.isFinite(act.startZ) || !Number.isFinite(act.slopePct) || Math.abs(act.slopePct) > 25) {
        errors.push('قيم ميل أو منسوب المشروع خارج الحدود الهندسية المسموح بها.');
        continue;
      }
      valid.push(act);
    } else {
      valid.push(act);
    }
  }

  return { valid, errors, warnings };
}

/** Computes a previewable Diff Summary + candidate nextProject WITHOUT mutating the live project */
export function buildAiDiffPreview(project: CadProject, actions: AiAction[]): AiDiffSummary {
  const next = cloneProject(project);
  const addedIds: string[] = [];
  const updatedIds: string[] = [];
  const deletedIds: string[] = [];
  const entries: AiDiffSummary['entries'] = [];

  for (const act of actions) {
    if (act.type === 'addEntity') {
      next.entities.push(act.entity);
      addedIds.push(act.entity.id);
      entries.push({
        kind: 'add',
        targetId: act.entity.id,
        label: act.entity.name ?? act.entity.id,
        detail: act.reason ?? `إضافة عنصر (${act.entity.kind})`,
      });
    } else if (act.type === 'deleteEntity') {
      const idx = next.entities.findIndex((e) => e.id === act.id);
      if (idx >= 0) {
        const old = next.entities[idx];
        next.entities.splice(idx, 1);
        deletedIds.push(act.id);
        entries.push({
          kind: 'delete',
          targetId: act.id,
          label: old.name ?? old.id,
          detail: act.reason ?? `حذف عنصر (${old.kind})`,
        });
      }
    } else if (act.type === 'updateEntity') {
      const idx = next.entities.findIndex((e) => e.id === act.id);
      if (idx >= 0) {
        const old = next.entities[idx];
        next.entities[idx] = { ...old, ...act.patch } as CadEntity;
        updatedIds.push(act.id);
        entries.push({
          kind: 'update',
          targetId: act.id,
          label: old.name ?? old.id,
          detail: act.reason ?? 'تعديل خصائص العنصر',
        });
      }
    } else if (act.type === 'moveToLayer') {
      if (!next.layers.some((l) => l.id === act.layerId)) {
        next.layers.push(
          act.newLayer ?? {
            id: act.layerId,
            name: act.layerId,
            color: '#CA8A04',
            lineStyle: 'solid',
            lineWidth: 1.5,
            visible: true,
            locked: false,
          }
        );
      }
      for (const id of act.entityIds) {
        const ent = next.entities.find((e) => e.id === id);
        if (ent) {
          ent.layerId = act.layerId;
          updatedIds.push(id);
          entries.push({
            kind: 'update',
            targetId: id,
            label: ent.name ?? ent.id,
            detail: act.reason ?? `نقل إلى الطبقة ${act.layerId}`,
          });
        }
      }
    } else if (act.type === 'modifyVertex') {
      const ent = next.entities.find((e) => e.id === act.entityId);
      if (ent && (ent.kind === 'polyline' || ent.kind === 'polygon')) {
        ent.vertices[act.vertexIndex] = { ...act.position };
        updatedIds.push(ent.id);
        entries.push({
          kind: 'update',
          targetId: ent.id,
          label: ent.name ?? ent.id,
          detail: act.reason ?? `تعديل الرأس #${act.vertexIndex + 1}`,
        });
      }
    } else if (act.type === 'updateElevation') {
      const ent = next.entities.find((e) => e.id === act.entityId);
      if (ent && ent.kind === 'point') {
        ent.z = act.z;
        updatedIds.push(ent.id);
        entries.push({
          kind: 'update',
          targetId: ent.id,
          label: ent.name ?? ent.id,
          detail: act.reason ?? `تعديل الارتفاع Z إلى ${act.z.toFixed(2)} m`,
        });
      } else if (ent && ent.kind === 'vrd_node') {
        ent.invertElevation = act.z;
        ent.depth = +(ent.tnElevation - act.z).toFixed(3);
        updatedIds.push(ent.id);
        entries.push({
          kind: 'update',
          targetId: ent.id,
          label: ent.name ?? ent.id,
          detail: act.reason ?? `تعديل منسوب القاع إلى ${act.z.toFixed(2)} m`,
        });
      }
    } else if (act.type === 'setProfileGrade') {
      next.settings.projectGradeStartZ = act.startZ;
      next.settings.projectSlopePct = act.slopePct;
      entries.push({
        kind: 'setting',
        targetId: 'profile_grade',
        label: 'خط المشروع (Profil en long)',
        detail: act.reason ?? `منسوب البداية ${act.startZ.toFixed(2)} m · ميل ${act.slopePct.toFixed(2)}%`,
      });
    } else if (act.type === 'updateCartouche') {
      next.cartouche = { ...next.cartouche, ...act.patch };
      entries.push({
        kind: 'setting',
        targetId: 'cartouche',
        label: 'إعدادات الطباعة والجدول التعريفي',
        detail: act.reason ?? 'تحديث الورق/المقياس/الاتجاه',
      });
    } else if (act.type === 'updateSettings') {
      next.settings = { ...next.settings, ...act.patch };
      entries.push({
        kind: 'setting',
        targetId: 'settings',
        label: 'إعدادات المشروع',
        detail: act.reason ?? 'تحديث إعدادات العرض والهندسة',
      });
    }
  }

  return {
    addedIds: [...new Set(addedIds)],
    updatedIds: [...new Set(updatedIds)],
    deletedIds: [...new Set(deletedIds)],
    nextProject: next,
    entries,
  };
}

export function finalizePlan(
  project: CadProject,
  sourceTool: ActiveToolId,
  title: string,
  summary: string,
  rawActions: AiAction[]
): AiActionPlan {
  const { valid, errors, warnings } = validateAiActions(project, rawActions);
  return {
    id: `plan_${Date.now()}`,
    sourceTool,
    title,
    summary,
    actions: valid,
    validationErrors: errors,
    validationWarnings: warnings,
  };
}

/** Tool 22: Deterministic Drawing Cleanup & Auto-Fix scanner */
export function scanDrawingForCleanup(project: CadProject): AiActionPlan {
  const actions: AiAction[] = [];
  const findings: string[] = [];

  // 1. Duplicate points within 0.05m
  const points = project.entities.filter((e): e is CadPoint => e.kind === 'point');
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      if (Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) < 0.05) {
        actions.push({
          type: 'deleteEntity',
          id: points[j].id,
          reason: `نقطة مكررة مطابقة لـ ${points[i].name ?? points[i].id}`,
        });
        findings.push(`نقطة مكررة: ${points[j].name ?? points[j].id}`);
      }
    }
  }

  // 2. Z Elevation outliers (> 2.5 sigma from median)
  if (points.length >= 5) {
    const zs = points.map((p) => p.z).sort((a, b) => a - b);
    const median = zs[Math.floor(zs.length / 2)];
    const mean = zs.reduce((a, b) => a + b, 0) / zs.length;
    const std = Math.sqrt(zs.reduce((a, z) => a + (z - mean) ** 2, 0) / zs.length) || 0.1;
    for (const p of points) {
      if (Math.abs(p.z - median) > Math.max(2.5 * std, 4.0)) {
        actions.push({
          type: 'updateElevation',
          entityId: p.id,
          z: +median.toFixed(2),
          reason: `قيمة شاذة Z=${p.z} m، تم تعديلها للوسيط ${median.toFixed(2)} m`,
        });
        findings.push(`ارتفاع شاذ في النقطة ${p.name ?? p.id} (${p.z} m)`);
      }
    }
  }

  // 3. Unclosed parcel polylines / near-gap closing
  for (const e of project.entities) {
    if (e.kind === 'polyline' && !e.closed && !e.isAxis && e.vertices.length >= 3) {
      const first = e.vertices[0];
      const last = e.vertices[e.vertices.length - 1];
      const gap = Math.hypot(last.x - first.x, last.y - first.y);
      if (gap > 0.005 && gap < 0.65) {
        actions.push({
          type: 'modifyVertex',
          entityId: e.id,
          vertexIndex: e.vertices.length - 1,
          position: { ...first },
          reason: `إغلاق فجوة هندسية مقدارها ${(gap * 100).toFixed(1)} cm`,
        });
        findings.push(`فجوة ${Math.round(gap * 100)} cm في ${e.name ?? e.id}`);
      }
    }
  }

  // 4. Lamps not yet on layer_lighting
  const misplacedLamps = project.entities.filter(
    (e) => e.kind === 'block' && e.symbol === 'lamp' && e.layerId !== 'layer_lighting'
  );
  if (misplacedLamps.length > 0) {
    actions.push({
      type: 'moveToLayer',
      entityIds: misplacedLamps.map((l) => l.id),
      layerId: 'layer_lighting',
      reason: `تنظيم ${misplacedLamps.length} أعمدة إنارة في طبقة الإنارة العمومية`,
    });
    findings.push(`${misplacedLamps.length} أعمدة إنارة خارج طبقة الإنارة`);
  }

  const summary =
    actions.length > 0
      ? `تم اكتشاف ${findings.length} ملاحظة هندسية: ${findings.join(' · ')}`
      : 'المخطط نظيف هندسياً ولا توجد نقاط مكررة أو ارتفاعات شاذة أو طبقات غير منظمة.';

  return finalizePlan(
    project,
    'ai_cleanup',
    'تقرير التنظيف والإصلاح التلقائي للمخطط',
    summary,
    actions
  );
}

/** Tool 23: Smart Earthwork & Profile Optimizer (Déblai ≈ Remblai) */
export function buildEarthworkOptimizerPlan(project: CadProject): AiActionPlan {
  const axis = project.entities.find((e): e is CadPolyline => e.kind === 'polyline' && !!e.isAxis);
  const points = project.entities.filter((e): e is CadPoint => e.kind === 'point');
  if (!axis || points.length < 3) {
    return finalizePlan(
      project,
      'ai_optimizer',
      'تحسين الحفر والردم',
      'يتطلب التحسين وجود محور مشروع و3 نقاط طبوغرافية على الأقل.',
      []
    );
  }

  const profile = computeLongProfile(axis.vertices, points, project.tin, 1, 0, null, 0);
  const totalLen = profile[profile.length - 1]?.station || 1;
  // Best-fit linear regression of natural ground (TN) minimizes cut/fill imbalance
  const meanS = profile.reduce((a, p) => a + p.station, 0) / profile.length;
  const meanZ = profile.reduce((a, p) => a + p.tnZ, 0) / profile.length;
  let num = 0;
  let den = 0;
  for (const p of profile) {
    num += (p.station - meanS) * (p.tnZ - meanZ);
    den += (p.station - meanS) ** 2;
  }
  const rawSlope = den > 1e-6 ? num / den : 0;
  // Clamp slope between -6% and +6% for comfortable road/VRD engineering standards
  const optSlopePct = +Math.max(-6, Math.min(6, rawSlope * 100)).toFixed(2);
  let optStartZ = meanZ - (optSlopePct / 100) * meanS;

  // Fine-tune startZ via bisection so Déblai ≈ Remblai
  let lo = optStartZ - 1.5;
  let hi = optStartZ + 1.5;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    const secs = computeCrossSections(
      axis.vertices,
      points,
      project.tin,
      project.settings.crossSectionSpacingM,
      project.settings.crossSectionWidthM,
      optSlopePct,
      mid,
      0
    );
    const cub = computeCubatures(secs);
    optStartZ = mid;
    if (Math.abs(cub.fillVolumeM3 - cub.cutVolumeM3) < 0.05) break;
    if (cub.fillVolumeM3 < cub.cutVolumeM3) lo = mid;
    else hi = mid;
  }

  const finalSecs = computeCrossSections(
    axis.vertices,
    points,
    project.tin,
    project.settings.crossSectionSpacingM,
    project.settings.crossSectionWidthM,
    optSlopePct,
    optStartZ,
    0
  );
  const finalCub = computeCubatures(finalSecs);

  return finalizePlan(
    project,
    'ai_optimizer',
    'تحسين خط المشروع وموازنة الحفر والردم',
    `تم حساب الخط الأمثل بطول ${totalLen.toFixed(2)} m وميل ${optSlopePct}% ليصبح الحفر ${finalCub.cutVolumeM3.toFixed(2)} m³ والردم ${finalCub.fillVolumeM3.toFixed(2)} m³ (فرق صافٍ ${finalCub.netVolumeM3.toFixed(2)} m³).`,
    [
      {
        type: 'setProfileGrade',
        startZ: +optStartZ.toFixed(3),
        slopePct: optSlopePct,
        reason: 'موازنة مثالية بين الحفر والردم (Déblai ≈ Remblai) ضمن ميل مسموح',
      },
    ]
  );
}

/** Tool 24: Smart Parcel Division Plan (equal lots by count or target area) */
export function buildSmartDivisionPlan(
  project: CadProject,
  lotCount = 2,
  cutAngleDeg = 90
): AiActionPlan {
  const parcel = project.entities.find((e): e is CadPolygon => e.kind === 'polygon' && !!e.isParcel);
  if (!parcel) {
    return finalizePlan(project, 'ai_division', 'التجزئة الذكية للقطعة', 'لم يتم العثور على مضلع القطعة الأم.', []);
  }
  const totalArea = polyArea(parcel.vertices);
  const count = Math.max(2, Math.min(4, Math.round(lotCount)));
  const perLot = totalArea / count;

  let remaining: Vec2[] = parcel.vertices;
  const actions: AiAction[] = [];

  for (let i = 0; i < count - 1; i++) {
    const res = divideParcelByArea(remaining, perLot, cutAngleDeg);
    if (!res) break;
    actions.push({
      type: 'addEntity',
      entity: {
        id: `sublot_${Date.now()}_${i + 1}`,
        kind: 'polygon',
        layerId: 'layer_parcel',
        name: `تجزئة Lot ${i + 1}`,
        label: `Lot ${i + 1} (${res.areaA.toFixed(1)} m²)`,
        vertices: res.lotA,
        hatch: 'none',
        fillColor: i % 2 === 0 ? '#DBEAFE' : '#DCFCE7',
        fillOpacity: 0.25,
        isSubParcel: true,
      },
      reason: `إنشاء القطعة رقم ${i + 1} بمساحة ${res.areaA.toFixed(2)} m²`,
    });
    remaining = res.lotB;
  }

  actions.push({
    type: 'addEntity',
    entity: {
      id: `sublot_${Date.now()}_${count}`,
      kind: 'polygon',
      layerId: 'layer_parcel',
      name: `تجزئة Lot ${count}`,
      label: `Lot ${count} (${polyArea(remaining).toFixed(1)} m²)`,
      vertices: remaining,
      hatch: 'none',
      fillColor: '#FEF3C7',
      fillOpacity: 0.25,
      isSubParcel: true,
    },
    reason: `إنشاء القطعة رقم ${count} بمساحة ${polyArea(remaining).toFixed(2)} m²`,
  });

  return finalizePlan(
    project,
    'ai_division',
    `تجزئة ذكية إلى ${count} قطع متساوية`,
    `توزيع مساحة ${totalArea.toFixed(2)} m² إلى ${count} قطع بمساحة تقريبية ${perLot.toFixed(2)} m² لكل قطعة وفق زاوية ${cutAngleDeg}°.`,
    actions
  );
}

/** Tool 25: Auto-Habillage & Print Layout Plan */
export function buildAutoHabillagePlan(project: CadProject): AiActionPlan {
  const parcel = project.entities.find((e): e is CadPolygon => e.kind === 'polygon' && !!e.isParcel);
  if (!parcel) {
    return finalizePlan(project, 'ai_habillage', 'التنسيق التلقائي للطباعة', 'لا يوجد مضلع قطعة أم لترقيمه.', []);
  }

  const actions: AiAction[] = [];
  // Remove previous auto-habillage labels cleanly
  project.entities
    .filter((e) => e.kind === 'text' && (e.category === 'bornage' || e.category === 'dimension'))
    .forEach((old) => actions.push({ type: 'deleteEntity', id: old.id, reason: 'استبدال الترقيم السابق' }));

  const labels = generateHabillageEntities(parcel.vertices, 'layer_labels');
  labels.forEach((lbl) =>
    actions.push({ type: 'addEntity', entity: lbl, reason: `إضافة ${lbl.text} خارج الحدود لمنع التداخل` })
  );

  actions.push({
    type: 'updateSettings',
    patch: { showHabillage: true },
    reason: 'تفعيل طبقة الترقيم والأبعاد تلقائياً',
  });

  actions.push({
    type: 'updateCartouche',
    patch: { paperSize: 'A3', orientation: 'landscape', scaleDenom: 100 },
    reason: 'اختيار مقاس A3 أفقي ومقياس 1:100 مناسب لقطعة 12×9 م',
  });

  return finalizePlan(
    project,
    'ai_habillage',
    'التنسيق التلقائي للطباعة والترقيم (Auto-Habillage)',
    'تم حساب مواقع أرقام الحدود (B1..B4) وأطوال الأضلاع خارج المضلع لمنع أي تداخل، وضبط الإخراج على ورق A3 أفقي بمقياس 1:100.',
    actions
  );
}
