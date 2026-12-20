import React, { useState } from 'react';
import {
  Bot,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Wand2,
} from 'lucide-react';
import { BLOCK_CATALOG, HATCH_CATALOG, computePolylineLength, createLayer } from '../cad/tools/autocad';
import {
  computeDelaunayTIN,
  computeVrdPipeHydraulics,
  exportPointsCSV,
  generateContours,
  parsePointsText,
} from '../cad/tools/covadis';
import {
  LAMBERT_ZONES,
  computeTopometricPair,
  divideParcelByArea,
  generateHabillageEntities,
  intersectByGisements,
  lambertMarocToWgs84,
  polyArea,
  polyPerimeter,
  projectPointOntoLine,
  wgs84ToLambertMaroc,
  type LambertZone,
} from '../cad/tools/topogen';
import {
  buildAutoHabillagePlan,
  buildEarthworkOptimizerPlan,
  buildProjectSummaryForAI,
  buildSmartDivisionPlan,
  finalizePlan,
  scanDrawingForCleanup,
} from '../cad/aiBridge';
import { triggerDownload } from '../cad/export';
import type {
  ActiveToolId,
  AiActionPlan,
  BlockSymbolType,
  CadPoint,
  CadPolygon,
  CadPolyline,
  CadProject,
  CadVrdNode,
  CadVrdPipe,
  HatchPatternId,
  OsnapMode,
} from '../cad/model';
import type { ComputedPlan } from '../cad/types';

interface ToolDrawerProps {
  activeTool: ActiveToolId;
  project: CadProject;
  plan: ComputedPlan;
  onMutateProject: (updater: (prev: CadProject) => CadProject, label: string) => void;
  onProposeAiPlan: (plan: AiActionPlan) => void;
  onOpenProfileModal: (view: 'long' | 'cross' | 'cubatures') => void;
  onOpenPrintModal: () => void;
  // Interactive drawing settings
  offsetDistM: number;
  onOffsetDistChange: (d: number) => void;
  selectedHatch: HatchPatternId;
  onSelectedHatchChange: (h: HatchPatternId) => void;
  selectedBlock: BlockSymbolType;
  onSelectedBlockChange: (b: BlockSymbolType) => void;
  trimMode: 'trim' | 'extend';
  onTrimModeChange: (m: 'trim' | 'extend') => void;
  draftPolylineCount: number;
  draftPolylineLength: number;
  onFinishPolyline: (closed: boolean) => void;
  onCancelPolyline: () => void;
  statusMessage: string | null;
}

export function ToolDrawer({
  activeTool,
  project,
  plan,
  onMutateProject,
  onProposeAiPlan,
  onOpenProfileModal,
  onOpenPrintModal,
  offsetDistM,
  onOffsetDistChange,
  selectedHatch,
  onSelectedHatchChange,
  selectedBlock,
  onSelectedBlockChange,
  trimMode,
  onTrimModeChange,
  draftPolylineCount,
  draftPolylineLength,
  onFinishPolyline,
  onCancelPolyline,
  statusMessage,
}: ToolDrawerProps) {
  // Layer form state
  const [newLayerName, setNewLayerName] = useState('');
  const [newLayerColor, setNewLayerColor] = useState('#0284C7');
  // Points import state
  const [importText, setImportText] = useState('P101,2.0,1.5,124.90,TN\nP102,9.5,2.0,126.10,TN');
  const [importMsg, setImportMsg] = useState<string | null>(null);
  // Coordinate transform state (Tool 15)
  const [lamZone, setLamZone] = useState<LambertZone>('zone1');
  const [txX, setTxX] = useState('429728.01');
  const [txY, setTxY] = useState('509259.95');
  const [txLat, setTxLat] = useState('35.16420');
  const [txLon, setTxLon] = useState('-6.15240');
  // Topometric calculator state (Tool 16)
  const [topoA, setTopoA] = useState({ x: 429728.01, y: 509259.95 });
  const [topoB, setTopoB] = useState({ x: 429738.4, y: 509254.0 });
  const [topoP, setTopoP] = useState({ x: 429732.0, y: 509250.0 });
  const [gisA, setGisA] = useState(120);
  const [gisB, setGisB] = useState(30);
  // Division state (Tool 17 & 24)
  const [divTargetArea, setDivTargetArea] = useState(40);
  const [divAngle, setDivAngle] = useState(0);
  const [aiLotCount, setAiLotCount] = useState(2);
  // AI Copilot state (Tool 21)
  const [aiPrompt, setAiPrompt] = useState('انقل جميع أعمدة الإنارة إلى طبقة الإنارة العمومية');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  // VRD quick add
  const [vrdNewInvert, setVrdNewInvert] = useState('123.30');
  const [vrdDiam, setVrdDiam] = useState(300);

  const points = project.entities.filter((e): e is CadPoint => e.kind === 'point');
  const polylines = project.entities.filter((e): e is CadPolyline => e.kind === 'polyline');
  const mainParcel = project.entities.find((e): e is CadPolygon => e.kind === 'polygon' && !!e.isParcel);
  const vrdNodes = project.entities.filter((e): e is CadVrdNode => e.kind === 'vrd_node');
  const vrdPipes = project.entities.filter((e): e is CadVrdPipe => e.kind === 'vrd_pipe');
  const nodesMap = new Map(vrdNodes.map((n) => [n.id, n]));

  const runAiCopilot = async () => {
    setAiError(null);
    setAiLoading(true);
    try {
      const resp = await fetch('/api/ai/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: aiPrompt,
          mode: activeTool,
          projectSummary: buildProjectSummaryForAI(project),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setAiError(data.error || 'تعذر الاتصال بالمساعد الذكي.');
        return;
      }
      const nextPlan = finalizePlan(
        project,
        activeTool,
        data.title || 'خطة الذكاء الاصطناعي',
        data.summary || '',
        data.actions || []
      );
      onProposeAiPlan(nextPlan);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'خطأ في الشبكة.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleGenerateTin = () => {
    const tin = computeDelaunayTIN(points);
    if (!tin) return;
    const contours = generateContours(
      points,
      tin,
      project.settings.contourMinorIntervalM,
      project.settings.contourMajorIntervalM
    );
    onMutateProject(
      (prev) => ({
        ...prev,
        tin,
        contours,
        settings: { ...prev.settings, showTin: true },
      }),
      'توليد MNT / TIN'
    );
  };

  const handleGenerateContours = () => {
    const tin = project.tin ?? computeDelaunayTIN(points);
    if (!tin) return;
    const contours = generateContours(
      points,
      tin,
      project.settings.contourMinorIntervalM,
      project.settings.contourMajorIntervalM
    );
    onMutateProject(
      (prev) => ({
        ...prev,
        tin,
        contours,
        settings: { ...prev.settings, showContours: true },
      }),
      'توليد منحنيات التسوية'
    );
  };

  const handleImportPoints = () => {
    const { points: parsed, errors } = parsePointsText(importText);
    if (parsed.length === 0) {
      setImportMsg(errors[0] || 'لم يتم العثور على نقاط صالحة.');
      return;
    }
    onMutateProject(
      (prev) => ({ ...prev, entities: [...prev.entities, ...parsed] }),
      `استيراد ${parsed.length} نقطة`
    );
    setImportMsg(`تم استيراد ${parsed.length} نقطة بنجاح${errors.length ? ` (${errors.length} أخطاء)` : ''}.`);
  };

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setImportText(reader.result);
    };
    reader.readAsText(file);
  };

  const wgsResult = lambertMarocToWgs84(Number(txX) || 0, Number(txY) || 0, lamZone);
  const lamResult = wgs84ToLambertMaroc(Number(txLat) || 0, Number(txLon) || 0, lamZone);
  const topoPair = computeTopometricPair(topoA, topoB);
  const topoProj = projectPointOntoLine(topoP, topoA, topoB);
  const topoInter = intersectByGisements(topoA, gisA, topoB, gisB);

  return (
    <aside
      className="w-full lg:w-[372px] shrink-0 bg-[#F8FAFC] border-t lg:border-t-0 lg:border-r border-slate-200 flex flex-col lg:h-full overflow-hidden"
      aria-label="إعدادات الأداة الهندسية النشطة"
    >
      <div className="px-4 py-2.5 bg-white border-b border-slate-200">
        <h2 className="text-xs font-semibold text-slate-900">
          {toolTitle(activeTool)}
        </h2>
        {statusMessage && (
          <p className="text-[11px] text-blue-700 mt-1">{statusMessage}</p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* --- AutoCAD 1: Polyline --- */}
        {activeTool === 'polyline' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              انقر على المخطط لإضافة نقاط متصلة. يدعم الالتقاط الدقيق (OSNAP) مع حساب الطول الكلي تلقائياً.
            </p>
            <div className="bg-white border border-slate-200 rounded-md p-3 flex justify-between font-mono tabular-nums">
              <span className="font-sans text-slate-500">النقاط / الطول</span>
              <span dir="ltr">{draftPolylineCount} pts · {draftPolylineLength.toFixed(2)} m</span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={draftPolylineCount < 2}
                onClick={() => onFinishPolyline(false)}
                className="flex-1 py-1.5 bg-slate-900 text-white rounded disabled:opacity-40"
              >
                إنهاء الخط
              </button>
              <button
                type="button"
                disabled={draftPolylineCount < 3}
                onClick={() => onFinishPolyline(true)}
                className="flex-1 py-1.5 bg-blue-700 text-white rounded disabled:opacity-40"
              >
                إغلاق كمضلع
              </button>
              <button
                type="button"
                disabled={draftPolylineCount === 0}
                onClick={onCancelPolyline}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded disabled:opacity-40"
              >
                إلغاء
              </button>
            </div>
            {polylines.length > 0 && (
              <div className="pt-2 border-t border-slate-200 space-y-1.5">
                <p className="font-semibold text-slate-700">الخطوط الحالية ({polylines.length})</p>
                {polylines.map((pl) => (
                  <div key={pl.id} className="flex justify-between bg-white border border-slate-200 rounded px-2.5 py-1.5">
                    <span className="truncate">{pl.name ?? pl.id}</span>
                    <span className="font-mono tabular-nums text-slate-500" dir="ltr">
                      {computePolylineLength(pl.vertices, pl.closed, pl.bulges).toFixed(2)} m
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* --- AutoCAD 2: Offset --- */}
        {activeTool === 'offset' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              حدد مسافة الإزاحة بالمتر ثم انقر على أي خط أو مضلع على المخطط لإنشاء نسخة موازية فورية.
            </p>
            <div className="flex items-center justify-between bg-white border border-slate-200 rounded p-2.5">
              <label htmlFor="offset-dist">مسافة الإزاحة (Offset)</label>
              <div className="flex items-center gap-1" dir="ltr">
                <input
                  id="offset-dist"
                  type="number"
                  step={0.25}
                  value={offsetDistM}
                  onChange={(e) => onOffsetDistChange(Number(e.target.value) || 0.5)}
                  className="w-20 px-2 py-1 border border-slate-300 rounded font-mono text-right"
                />
                <span className="text-slate-400">m</span>
              </div>
            </div>
          </div>
        )}

        {/* --- AutoCAD 3: Trim / Extend --- */}
        {activeTool === 'trim_extend' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              اختر العملية ثم انقر بالقرب من طرف أي خط مرسوم لقصه أو تمديده حتى أقرب تقاطع.
            </p>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-md">
              <button
                type="button"
                onClick={() => onTrimModeChange('trim')}
                className={`py-1.5 rounded font-medium ${trimMode === 'trim' ? 'bg-white shadow-xs text-slate-900' : 'text-slate-600'}`}
              >
                قص (Trim)
              </button>
              <button
                type="button"
                onClick={() => onTrimModeChange('extend')}
                className={`py-1.5 rounded font-medium ${trimMode === 'extend' ? 'bg-white shadow-xs text-slate-900' : 'text-slate-600'}`}
              >
                تمديد (Extend)
              </button>
            </div>
          </div>
        )}

        {/* --- AutoCAD 4: OSNAP --- */}
        {activeTool === 'osnap' && (
          <div className="space-y-2.5">
            <label className="flex items-center justify-between py-1 font-medium">
              <span>تفعيل الالتقاط التلقائي (OSNAP)</span>
              <input
                type="checkbox"
                checked={project.settings.osnapEnabled}
                onChange={(e) =>
                  onMutateProject(
                    (prev) => ({ ...prev, settings: { ...prev.settings, osnapEnabled: e.target.checked } }),
                    'تبديل OSNAP'
                  )
                }
                className="w-4 h-4 accent-blue-700"
              />
            </label>
            <hr className="border-slate-200" />
            {(
              [
                { id: 'endpoint', label: 'نهايات الخطوط والرؤوس (Endpoint)' },
                { id: 'midpoint', label: 'منتصف الأضلاع (Midpoint)' },
                { id: 'center', label: 'مراكز المضلعات والرموز (Center)' },
                { id: 'intersection', label: 'نقاط التقاطع (Intersection)' },
                { id: 'perpendicular', label: 'الزوايا العمودية (Perpendicular)' },
              ] as { id: OsnapMode; label: string }[]
            ).map((m) => (
              <label key={m.id} className="flex items-center justify-between py-1 text-slate-700 cursor-pointer">
                <span>{m.label}</span>
                <input
                  type="checkbox"
                  checked={project.settings.osnapModes[m.id]}
                  onChange={(e) =>
                    onMutateProject(
                      (prev) => ({
                        ...prev,
                        settings: {
                          ...prev.settings,
                          osnapModes: { ...prev.settings.osnapModes, [m.id]: e.target.checked },
                        },
                      }),
                      'إعدادات OSNAP'
                    )
                  }
                  className="w-4 h-4 accent-blue-700"
                />
              </label>
            ))}
          </div>
        )}

        {/* --- AutoCAD 5: Layers Manager --- */}
        {activeTool === 'layers' && (
          <div className="space-y-3">
            <div className="flex gap-1.5">
              <input
                type="text"
                placeholder="اسم طبقة جديدة..."
                value={newLayerName}
                onChange={(e) => setNewLayerName(e.target.value)}
                className="flex-1 px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
              />
              <input
                type="color"
                value={newLayerColor}
                onChange={(e) => setNewLayerColor(e.target.value)}
                className="w-8 h-8 border border-slate-300 rounded cursor-pointer"
                aria-label="لون الطبقة الجديدة"
              />
              <button
                type="button"
                onClick={() => {
                  const lyr = createLayer(newLayerName, newLayerColor, project.layers.length);
                  onMutateProject((prev) => ({ ...prev, layers: [...prev.layers, lyr] }), `إنشاء طبقة ${lyr.name}`);
                  setNewLayerName('');
                }}
                className="px-2.5 py-1.5 bg-slate-900 text-white rounded"
                aria-label="إضافة طبقة"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md bg-white overflow-hidden">
              {project.layers.map((lyr) => {
                const active = project.settings.activeLayerId === lyr.id;
                return (
                  <div
                    key={lyr.id}
                    className={`px-2.5 py-2 flex items-center gap-2 ${active ? 'bg-blue-50/60' : ''}`}
                  >
                    <input
                      type="color"
                      value={lyr.color}
                      onChange={(e) =>
                        onMutateProject(
                          (prev) => ({
                            ...prev,
                            layers: prev.layers.map((l) => (l.id === lyr.id ? { ...l, color: e.target.value } : l)),
                          }),
                          `تغيير لون ${lyr.name}`
                        )
                      }
                      className="w-5 h-5 border-0 bg-transparent cursor-pointer shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onMutateProject(
                          (prev) => ({ ...prev, settings: { ...prev.settings, activeLayerId: lyr.id } }),
                          `تفعيل ${lyr.name}`
                        )
                      }
                      className="flex-1 text-right truncate text-[11px] font-medium text-slate-800"
                    >
                      {lyr.name}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onMutateProject(
                          (prev) => ({
                            ...prev,
                            layers: prev.layers.map((l) => (l.id === lyr.id ? { ...l, visible: !l.visible } : l)),
                          }),
                          `إخفاء/إظهار ${lyr.name}`
                        )
                      }
                      className="p-1 text-slate-500 hover:text-slate-900"
                      aria-label={`إظهار أو إخفاء ${lyr.name}`}
                    >
                      {lyr.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-40" />}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onMutateProject(
                          (prev) => ({
                            ...prev,
                            layers: prev.layers.map((l) => (l.id === lyr.id ? { ...l, locked: !l.locked } : l)),
                          }),
                          `قفل ${lyr.name}`
                        )
                      }
                      className="p-1 text-slate-500 hover:text-slate-900"
                      aria-label={`قفل ${lyr.name}`}
                    >
                      {lyr.locked ? <Lock className="w-3.5 h-3.5 text-amber-700" /> : <Unlock className="w-3.5 h-3.5 opacity-50" />}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* --- AutoCAD 6: Hatch --- */}
        {activeTool === 'hatch' && (
          <div className="space-y-2.5">
            <p className="text-slate-600 leading-relaxed">
              اختر نمط التهشير ثم انقر داخل أي مضلع مغلق على المخطط لتطبيقه فوراً.
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {HATCH_CATALOG.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => onSelectedHatchChange(h.id)}
                  className={`p-2 rounded border text-right flex items-center gap-2 ${
                    selectedHatch === h.id ? 'bg-blue-50 border-blue-500 text-blue-900 font-medium' : 'bg-white border-slate-200'
                  }`}
                >
                  <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: h.color }} />
                  <span className="truncate text-[11px]">{h.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* --- AutoCAD 7: Blocks & Symbols --- */}
        {activeTool === 'block' && (
          <div className="space-y-2.5">
            <p className="text-slate-600 leading-relaxed">
              اختر الرمز الطبوغرافي ثم انقر على المخطط لإدراجه في الموقع المحدد.
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {BLOCK_CATALOG.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onSelectedBlockChange(b.id)}
                  className={`p-2 rounded border text-right ${
                    selectedBlock === b.id ? 'bg-blue-50 border-blue-500 text-blue-900 font-medium' : 'bg-white border-slate-200'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* --- Covadis 8: Points Import/Export --- */}
        {activeTool === 'points_io' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-800">إجمالي النقاط: {points.length}</span>
              <button
                type="button"
                onClick={() => triggerDownload(exportPointsCSV(points), 'semis_points.csv', 'text/csv;charset=utf-8')}
                className="px-2.5 py-1 bg-white border border-slate-300 rounded hover:bg-slate-50"
              >
                تصدير CSV
              </button>
            </div>
            <label className="flex items-center justify-between py-1">
              <span>إظهار أسماء وارتفاعات النقاط (Z)</span>
              <input
                type="checkbox"
                checked={project.settings.showPointLabels}
                onChange={(e) =>
                  onMutateProject(
                    (prev) => ({ ...prev, settings: { ...prev.settings, showPointLabels: e.target.checked } }),
                    'إظهار تسميات النقاط'
                  )
                }
                className="w-4 h-4 accent-blue-700"
              />
            </label>
            <label className="block border border-dashed border-slate-300 rounded p-2.5 text-center bg-white cursor-pointer hover:bg-slate-50">
              <Upload className="w-4 h-4 mx-auto text-slate-500 mb-1" />
              <span className="text-[11px] text-slate-600">رفع ملف TXT / CSV / XYZ</span>
              <input type="file" accept=".txt,.csv,.xyz" onChange={handleFileImport} className="hidden" />
            </label>
            <textarea
              rows={4}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              className="w-full p-2 font-mono text-[11px] bg-white border border-slate-300 rounded"
              dir="ltr"
              placeholder="Name,X,Y,Z"
            />
            <button
              type="button"
              onClick={handleImportPoints}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
            >
              استيراد النقاط إلى المخطط
            </button>
            {importMsg && <p className="text-[11px] text-emerald-700">{importMsg}</p>}
          </div>
        )}

        {/* --- Covadis 9: MNT / TIN --- */}
        {activeTool === 'tin' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              توليد النموذج الرقمي للأرض باستخدام تثليث ديلوناي (Bowyer-Watson) من {points.length} نقطة طبوغرافية.
            </p>
            <button
              type="button"
              onClick={handleGenerateTin}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
            >
              توليد شبكة MNT / TIN
            </button>
            <label className="flex items-center justify-between py-1">
              <span>إظهار شبكة المثلثات (TIN)</span>
              <input
                type="checkbox"
                checked={project.settings.showTin}
                onChange={(e) =>
                  onMutateProject(
                    (prev) => ({ ...prev, settings: { ...prev.settings, showTin: e.target.checked } }),
                    'إظهار/إخفاء TIN'
                  )
                }
                className="w-4 h-4 accent-blue-700"
              />
            </label>
            {project.tin && (
              <div className="bg-white border border-slate-200 rounded p-2.5 font-mono tabular-nums text-[11px]">
                عدد المثلثات: <strong>{project.tin.triangles.length}</strong> · النقاط: <strong>{project.tin.pointIds.length}</strong>
              </div>
            )}
          </div>
        )}

        {/* --- Covadis 10: Contours --- */}
        {activeTool === 'contours' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[11px] text-slate-600">الفاصل الثانوي (m)</span>
                <input
                  type="number"
                  step={0.1}
                  min={0.05}
                  value={project.settings.contourMinorIntervalM}
                  onChange={(e) =>
                    onMutateProject(
                      (prev) => ({
                        ...prev,
                        settings: { ...prev.settings, contourMinorIntervalM: Math.max(0.05, Number(e.target.value) || 0.25) },
                      }),
                      'تحديث الفاصل الثانوي'
                    )
                  }
                  className="w-full mt-1 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                  dir="ltr"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-slate-600">الفاصل الرئيسي (m)</span>
                <input
                  type="number"
                  step={0.25}
                  min={0.1}
                  value={project.settings.contourMajorIntervalM}
                  onChange={(e) =>
                    onMutateProject(
                      (prev) => ({
                        ...prev,
                        settings: { ...prev.settings, contourMajorIntervalM: Math.max(0.1, Number(e.target.value) || 0.5) },
                      }),
                      'تحديث الفاصل الرئيسي'
                    )
                  }
                  className="w-full mt-1 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                  dir="ltr"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={handleGenerateContours}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
            >
              توليد منحنيات التسوية
            </button>
            <label className="flex items-center justify-between py-1">
              <span>إظهار المنحنيات على المخطط</span>
              <input
                type="checkbox"
                checked={project.settings.showContours}
                onChange={(e) =>
                  onMutateProject(
                    (prev) => ({ ...prev, settings: { ...prev.settings, showContours: e.target.checked } }),
                    'إظهار/إخفاء المنحنيات'
                  )
                }
                className="w-4 h-4 accent-blue-700"
              />
            </label>
            <p className="text-[11px] text-slate-500 font-mono">
              المنحنيات المولّدة: {project.contours.length}
            </p>
          </div>
        )}

        {/* --- Covadis 11, 12, 13: Profile / Cross / Cubatures --- */}
        {(activeTool === 'profile_long' || activeTool === 'profile_cross' || activeTool === 'cubatures') && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[11px] text-slate-600">ميل المشروع (%)</span>
                <input
                  type="number"
                  step={0.1}
                  value={project.settings.projectSlopePct}
                  onChange={(e) =>
                    onMutateProject(
                      (prev) => ({ ...prev, settings: { ...prev.settings, projectSlopePct: Number(e.target.value) || 0 } }),
                      'تعديل ميل المشروع'
                    )
                  }
                  className="w-full mt-1 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                  dir="ltr"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-slate-600">تباعد المقاطع (m)</span>
                <input
                  type="number"
                  step={0.5}
                  min={1}
                  value={project.settings.crossSectionSpacingM}
                  onChange={(e) =>
                    onMutateProject(
                      (prev) => ({
                        ...prev,
                        settings: { ...prev.settings, crossSectionSpacingM: Math.max(1, Number(e.target.value) || 3) },
                      }),
                      'تعديل تباعد المقاطع'
                    )
                  }
                  className="w-full mt-1 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                  dir="ltr"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() =>
                onOpenProfileModal(
                  activeTool === 'profile_long' ? 'long' : activeTool === 'profile_cross' ? 'cross' : 'cubatures'
                )
              }
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
            >
              فتح مخطط وجدول {activeTool === 'cubatures' ? 'الحفر والردم' : 'المقاطع'}
            </button>
          </div>
        )}

        {/* --- Covadis 14: VRD Networks --- */}
        {activeTool === 'vrd' && (
          <div className="space-y-3">
            <p className="text-slate-600">
              شبكة الصرف الصحي والماء والكهرباء مع حساب الميول (Pentes) وأعماق الحفر تلقائياً.
            </p>
            <div className="bg-white border border-slate-200 rounded divide-y divide-slate-100">
              {vrdPipes.map((pipe) => {
                const hyd = computeVrdPipeHydraulics(pipe, nodesMap);
                return (
                  <div key={pipe.id} className="p-2.5 flex items-center justify-between text-[11px]">
                    <div>
                      <strong className="text-slate-800">{pipe.name ?? pipe.id}</strong>
                      <div className="text-slate-500 font-mono" dir="ltr">
                        Ø{pipe.diameterMm}mm · {hyd ? `${hyd.lengthM.toFixed(2)}m` : '-'}
                      </div>
                      {hyd?.warning && <div className="text-amber-700 mt-0.5">{hyd.warning}</div>}
                    </div>
                    <span className="font-mono font-semibold text-orange-800" dir="ltr">
                      {hyd ? `${hyd.slopePct.toFixed(2)}%` : '-'}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="bg-white border border-slate-200 rounded p-2.5 space-y-2">
              <p className="font-semibold text-slate-700">تعديل منسوب القاع (Radier) للعقدة R3</p>
              <div className="flex gap-1.5" dir="ltr">
                <input
                  type="number"
                  step={0.05}
                  value={vrdNewInvert}
                  onChange={(e) => setVrdNewInvert(e.target.value)}
                  className="flex-1 px-2 py-1 border border-slate-300 rounded font-mono"
                />
                <button
                  type="button"
                  onClick={() =>
                    onMutateProject(
                      (prev) => ({
                        ...prev,
                        entities: prev.entities.map((e) =>
                          e.id === 'vrd_n3' && e.kind === 'vrd_node'
                            ? { ...e, invertElevation: Number(vrdNewInvert), depth: +(e.tnElevation - Number(vrdNewInvert)).toFixed(2) }
                            : e
                        ),
                      }),
                      'تحديث منسوب R3'
                    )
                  }
                  className="px-2.5 py-1 bg-slate-900 text-white rounded text-[11px]"
                >
                  تحديث
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span>القطر الافتراضي (mm)</span>
                <select
                  value={vrdDiam}
                  onChange={(e) => setVrdDiam(Number(e.target.value))}
                  className="px-2 py-0.5 border border-slate-300 rounded font-mono bg-white"
                >
                  <option value={200}>200</option>
                  <option value={300}>300</option>
                  <option value={400}>400</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* --- Topogen 15: Coordinate Transformation --- */}
        {activeTool === 'coord_transform' && (
          <div className="space-y-3">
            <select
              value={lamZone}
              onChange={(e) => setLamZone(e.target.value as LambertZone)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-[11px]"
              dir="ltr"
            >
              {Object.entries(LAMBERT_ZONES).map(([k, z]) => (
                <option key={k} value={k}>{z.label}</option>
              ))}
            </select>
            <div className="bg-white border border-slate-200 rounded p-2.5 space-y-2">
              <p className="font-semibold text-slate-800">Lambert → WGS84</p>
              <div className="grid grid-cols-2 gap-1.5 font-mono" dir="ltr">
                <input value={txX} onChange={(e) => setTxX(e.target.value)} className="px-2 py-1 border border-slate-300 rounded text-[11px]" placeholder="X" />
                <input value={txY} onChange={(e) => setTxY(e.target.value)} className="px-2 py-1 border border-slate-300 rounded text-[11px]" placeholder="Y" />
              </div>
              <div className="text-[11px] font-mono bg-slate-50 rounded p-2 text-blue-900" dir="ltr">
                Lat: {wgsResult.lat.toFixed(6)}° · Lon: {wgsResult.lon.toFixed(6)}°
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded p-2.5 space-y-2">
              <p className="font-semibold text-slate-800">WGS84 → Lambert</p>
              <div className="grid grid-cols-2 gap-1.5 font-mono" dir="ltr">
                <input value={txLat} onChange={(e) => setTxLat(e.target.value)} className="px-2 py-1 border border-slate-300 rounded text-[11px]" placeholder="Lat" />
                <input value={txLon} onChange={(e) => setTxLon(e.target.value)} className="px-2 py-1 border border-slate-300 rounded text-[11px]" placeholder="Lon" />
              </div>
              <div className="text-[11px] font-mono bg-slate-50 rounded p-2 text-emerald-900" dir="ltr">
                X: {lamResult.x.toFixed(2)} m · Y: {lamResult.y.toFixed(2)} m
              </div>
            </div>
          </div>
        )}

        {/* --- Topogen 16: Topometric Calculations --- */}
        {activeTool === 'topometric' && (
          <div className="space-y-3 font-mono text-[11px]">
            <div className="bg-white border border-slate-200 rounded p-2.5 space-y-1.5">
              <p className="font-sans font-semibold text-slate-800">النقطة A و B (المسافة والسمت)</p>
              <div className="grid grid-cols-2 gap-1.5" dir="ltr">
                <input type="number" value={topoA.x} onChange={(e) => setTopoA({ ...topoA, x: +e.target.value })} className="px-1.5 py-1 border rounded" />
                <input type="number" value={topoA.y} onChange={(e) => setTopoA({ ...topoA, y: +e.target.value })} className="px-1.5 py-1 border rounded" />
                <input type="number" value={topoB.x} onChange={(e) => setTopoB({ ...topoB, x: +e.target.value })} className="px-1.5 py-1 border rounded" />
                <input type="number" value={topoB.y} onChange={(e) => setTopoB({ ...topoB, y: +e.target.value })} className="px-1.5 py-1 border rounded" />
              </div>
              <div className="bg-slate-50 p-2 rounded text-slate-800 space-y-0.5" dir="ltr">
                <div>D = <strong>{topoPair.distanceM.toFixed(3)} m</strong></div>
                <div>Gisement = <strong>{topoPair.gisementGon.toFixed(3)} gon</strong> ({topoPair.gisementDeg.toFixed(2)}°)</div>
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded p-2.5 space-y-1.5">
              <p className="font-sans font-semibold text-slate-800">الإسقاط العمودي للنقطة P على AB</p>
              <div className="grid grid-cols-2 gap-1.5" dir="ltr">
                <input type="number" value={topoP.x} onChange={(e) => setTopoP({ ...topoP, x: +e.target.value })} className="px-1.5 py-1 border rounded" />
                <input type="number" value={topoP.y} onChange={(e) => setTopoP({ ...topoP, y: +e.target.value })} className="px-1.5 py-1 border rounded" />
              </div>
              <div className="bg-slate-50 p-2 rounded" dir="ltr">
                Abscisse: {topoProj.abscissa.toFixed(2)} m · Déport: {topoProj.offset.toFixed(2)} m
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded p-2.5 space-y-1.5">
              <p className="font-sans font-semibold text-slate-800">التقاطع بسمتين (Intersection)</p>
              <div className="grid grid-cols-2 gap-1.5" dir="ltr">
                <input type="number" value={gisA} onChange={(e) => setGisA(+e.target.value)} className="px-1.5 py-1 border rounded" />
                <input type="number" value={gisB} onChange={(e) => setGisB(+e.target.value)} className="px-1.5 py-1 border rounded" />
              </div>
              <div className="bg-slate-50 p-2 rounded" dir="ltr">
                {topoInter ? `X: ${topoInter.x.toFixed(2)} · Y: ${topoInter.y.toFixed(2)}` : 'لا يوجد تقاطع'}
              </div>
            </div>
          </div>
        )}

        {/* --- Topogen 17: Parcel Division --- */}
        {activeTool === 'parcel_division' && (
          <div className="space-y-3">
            <label className="block">
              <span className="text-[11px] text-slate-600">المساحة المستهدفة للقطعة الأولى (m²)</span>
              <input
                type="number"
                value={divTargetArea}
                min={5}
                max={100}
                onChange={(e) => setDivTargetArea(Number(e.target.value) || 40)}
                className="w-full mt-1 px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
                dir="ltr"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-slate-600">زاوية القطع (°)</span>
              <input
                type="number"
                value={divAngle}
                onChange={(e) => setDivAngle(Number(e.target.value) || 0)}
                className="w-full mt-1 px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
                dir="ltr"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                if (!mainParcel) return;
                const res = divideParcelByArea(mainParcel.vertices, divTargetArea, divAngle);
                if (!res) return;
                onProposeAiPlan(
                  finalizePlan(
                    project,
                    'parcel_division',
                    'تجزئة قطعة أرض حسب مساحة مستهدفة',
                    `Lot A: ${res.areaA.toFixed(2)} m² · Lot B: ${res.areaB.toFixed(2)} m² (المجموع ${(res.areaA + res.areaB).toFixed(2)} m²)`,
                    [
                      {
                        type: 'addEntity',
                        entity: {
                          id: `lot_a_${Date.now()}`,
                          kind: 'polygon',
                          layerId: 'layer_parcel',
                          name: `Lot A (${res.areaA.toFixed(1)} m²)`,
                          label: `Lot A`,
                          vertices: res.lotA,
                          hatch: 'none',
                          fillColor: '#DBEAFE',
                          fillOpacity: 0.25,
                          isSubParcel: true,
                        },
                      },
                      {
                        type: 'addEntity',
                        entity: {
                          id: `lot_b_${Date.now()}`,
                          kind: 'polygon',
                          layerId: 'layer_parcel',
                          name: `Lot B (${res.areaB.toFixed(1)} m²)`,
                          label: `Lot B`,
                          vertices: res.lotB,
                          hatch: 'none',
                          fillColor: '#DCFCE7',
                          fillOpacity: 0.25,
                          isSubParcel: true,
                        },
                      },
                    ]
                  )
                );
              }}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
            >
              معاينة التجزئة
            </button>
          </div>
        )}

        {/* --- Topogen 18: Coordinates & Area Table --- */}
        {activeTool === 'coord_table' && (
          <div className="space-y-3">
            <div className="bg-white border border-slate-200 rounded p-2.5 flex justify-between font-mono tabular-nums text-[11px]">
              <span className="font-sans text-slate-600">المساحة / المحيط</span>
              <span dir="ltr">
                {mainParcel ? `${polyArea(mainParcel.vertices).toFixed(2)} m² · ${polyPerimeter(mainParcel.vertices).toFixed(2)} m` : '-'}
              </span>
            </div>
            <div className="border border-slate-200 rounded bg-white overflow-hidden">
              <table className="w-full text-[11px] font-mono tabular-nums" dir="ltr">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-1.5 px-2 text-left">Borne</th>
                    <th className="py-1.5 px-2 text-right">X</th>
                    <th className="py-1.5 px-2 text-right">Y</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {plan.parcel.cornersLocal.map((c, idx) => (
                    <tr key={c.id}>
                      <td className="py-1.5 px-2">B{idx + 1} ({c.id})</td>
                      <td className="py-1.5 px-2 text-right">{c.x.toFixed(2)}</td>
                      <td className="py-1.5 px-2 text-right">{c.y.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* --- Topogen 19: Habillage & Bornage --- */}
        {activeTool === 'habillage' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              ترقيم أركان القطعة تلقائياً (B1, B2...) وكتابة أطوال الأضلاع خارج المضلع لمنع التداخل.
            </p>
            <button
              type="button"
              onClick={() => {
                if (!mainParcel) return;
                const labels = generateHabillageEntities(mainParcel.vertices, 'layer_labels');
                onMutateProject(
                  (prev) => ({
                    ...prev,
                    entities: [
                      ...prev.entities.filter((e) => !(e.kind === 'text' && (e.category === 'bornage' || e.category === 'dimension'))),
                      ...labels,
                    ],
                    settings: { ...prev.settings, showHabillage: true },
                  }),
                  'ترقيم الحدود (Habillage)'
                );
              }}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
            >
              توليد الترقيم وأطوال الأضلاع
            </button>
          </div>
        )}

        {/* --- Topogen 20: Print Layout & Exports --- */}
        {activeTool === 'layout_export' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              إعداد صفحة طباعة بمقياس مضبوط (A4 / A3 / A1) مع الإطار والجدول التعريفي (Cartouche) وتصدير DXF وLandXML.
            </p>
            <button
              type="button"
              onClick={onOpenPrintModal}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
            >
              فتح إعدادات الطباعة والتصدير
            </button>
          </div>
        )}

        {/* --- AI 21: AI Command Copilot --- */}
        {activeTool === 'ai_copilot' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              اكتب أمراً هندسياً طبيعياً ليحوّله المساعد الذكي إلى تعديلات مهيكلة تمر عبر التحقق ومعاينة التغييرات قبل التطبيق.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[
                'انقل جميع أعمدة الإنارة إلى طبقة الإنارة العمومية',
                'وسّع عرض الطريق إلى 2.5 متر',
                'فعّل شبكة TIN ومنحنيات التسوية',
              ].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setAiPrompt(s)}
                  className="text-[11px] px-2 py-1 bg-white border border-slate-200 rounded hover:bg-slate-50 text-right"
                >
                  {s}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              className="w-full p-2.5 bg-white border border-slate-300 rounded text-xs"
              placeholder="مثال: انقل أعمدة الإنارة إلى طبقة الإضاءة..."
            />
            {aiError && (
              <div className="bg-red-50 border border-red-200 text-red-800 rounded p-2 text-[11px]">
                {aiError}
              </div>
            )}
            <button
              type="button"
              disabled={aiLoading || !aiPrompt.trim()}
              onClick={runAiCopilot}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
            >
              <Bot className="w-4 h-4" />
              {aiLoading ? 'جارٍ تحليل المشروع...' : 'توليد خطة التعديل والمعاينة'}
            </button>
          </div>
        )}

        {/* --- AI 22: Auto Cleanup --- */}
        {activeTool === 'ai_cleanup' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              يفحص المخطط بحثاً عن النقاط المكررة، القيم الشاذة للارتفاع Z، الفجوات الهندسية، وأخطاء تنظيم الطبقات.
            </p>
            <button
              type="button"
              onClick={() => onProposeAiPlan(scanDrawingForCleanup(project))}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
            >
              <Wand2 className="w-4 h-4" /> فحص واقتراح الإصلاحات
            </button>
          </div>
        )}

        {/* --- AI 23: Earthwork Optimizer --- */}
        {activeTool === 'ai_optimizer' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              يحلل خط الأرض الطبيعية (TN) ويعدّل منسوب وميل المشروع تلقائياً لموازنة الحفر والردم (Déblai ≈ Remblai).
            </p>
            <button
              type="button"
              onClick={() => onProposeAiPlan(buildEarthworkOptimizerPlan(project))}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
            >
              <Sparkles className="w-4 h-4" /> حساب الخط الأمثل والمعاينة
            </button>
          </div>
        )}

        {/* --- AI 24: Smart Division --- */}
        {activeTool === 'ai_division' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              يولّد تقسيمات عقارية متوازنة انطلاقاً من حدود القطعة الأم مع عرض معاينة ملونة قبل التطبيق.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[11px] text-slate-600">عدد القطع</span>
                <select
                  value={aiLotCount}
                  onChange={(e) => setAiLotCount(Number(e.target.value))}
                  className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                >
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                  <option value={4}>4</option>
                </select>
              </label>
              <label className="block">
                <span className="text-[11px] text-slate-600">اتجاه التقسيم (°)</span>
                <input
                  type="number"
                  value={divAngle}
                  onChange={(e) => setDivAngle(Number(e.target.value) || 0)}
                  className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                  dir="ltr"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => onProposeAiPlan(buildSmartDivisionPlan(project, aiLotCount, divAngle))}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
            >
              توليد التجزئة الذكية ومعاينتها
            </button>
          </div>
        )}

        {/* --- AI 25: Auto Habillage & Layout --- */}
        {activeTool === 'ai_habillage' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              يرقّم حدود القطعة وأبعادها تلقائياً خارج المضلع دون تداخل، ويختار مقاس الورق والمقياس الأنسب للطباعة.
            </p>
            <button
              type="button"
              onClick={() => onProposeAiPlan(buildAutoHabillagePlan(project))}
              className="w-full py-2 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
            >
              معاينة التنسيق التلقائي للطباعة
            </button>
          </div>
        )}

        {/* Clean entity delete shortcut hint when drawing */}
        {activeTool === 'select' && project.entities.filter((e) => !e.id.startsWith('parcel_')).length > 0 && (
          <div className="space-y-2">
            <p className="text-slate-600">
              ملخص عناصر المشروع النشط ({project.entities.length} عنصر · {project.layers.length} طبقة).
            </p>
            <div className="flex justify-between text-[11px] bg-white border border-slate-200 rounded p-2">
              <span>نقاط TN</span>
              <span className="font-mono">{points.length}</span>
            </div>
            <div className="flex justify-between text-[11px] bg-white border border-slate-200 rounded p-2">
              <span>عقد / قنوات VRD</span>
              <span className="font-mono">{vrdNodes.length} / {vrdPipes.length}</span>
            </div>
            {project.entities.some((e) => e.kind === 'polygon' && e.isSubParcel) && (
              <button
                type="button"
                onClick={() =>
                  onMutateProject(
                    (prev) => ({
                      ...prev,
                      entities: prev.entities.filter((e) => !(e.kind === 'polygon' && e.isSubParcel)),
                    }),
                    'حذف التجزئات المؤقتة'
                  )
                }
                className="w-full inline-flex items-center justify-center gap-1 py-1.5 text-red-700 bg-red-50 border border-red-200 rounded"
              >
                <Trash2 className="w-3.5 h-3.5" /> إزالة قطع التجزئة
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

function toolTitle(id: ActiveToolId): string {
  const map: Record<ActiveToolId, string> = {
    select: 'إدارة عناصر المشروع',
    polyline: '1. Polyline — رسم متعدد الخطوط',
    offset: '2. Offset — إزاحة موازية',
    trim_extend: '3. Trim / Extend — قص وتمديد',
    osnap: '4. Object Snap — الالتقاط الدقيق',
    layers: '5. Layers Manager — إدارة الطبقات',
    hatch: '6. Hatch — تهشير المساحات',
    block: '7. Blocks & Symbols — الرموز الطبوغرافية',
    points_io: '8. Semis de points — استيراد وتصدير XYZ',
    tin: '9. MNT / TIN — تثليث ديلوناي',
    contours: '10. Courbes de niveau — منحنيات التسوية',
    profile_long: '11. Profil en long — المقطع الطولي',
    profile_cross: '12. Profils en travers — المقاطع العرضية',
    cubatures: '13. Cubatures — حساب الحفر والردم',
    vrd: '14. Réseaux VRD — الشبكات والميول',
    coord_transform: '15. تحويل الإحداثيات (Lambert / WGS84)',
    topometric: '16. الحسابات الطوبومترية',
    parcel_division: '17. تجزئة القطع الأرضية',
    coord_table: '18. جدول الإحداثيات والمساحة',
    habillage: '19. Habillage & Bornage — الترقيم والأبعاد',
    layout_export: '20. الطباعة والتصدير (DXF / LandXML / PDF)',
    ai_copilot: '21. المساعد الهندسي الذكي (AI Copilot)',
    ai_cleanup: '22. التنظيف والإصلاح التلقائي',
    ai_optimizer: '23. التحسين الذكي للحفر والردم',
    ai_division: '24. التجزئة الذكية للقطع الأرضية',
    ai_habillage: '25. التنسيق التلقائي للطباعة والإخراج',
  };
  return map[id];
}
