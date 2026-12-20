import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  FileCode2,
  Layers,
  Plus,
  RefreshCw,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_DXF_OPTIONS,
  DXF_TEMPLATES,
  auditDxfText,
  buildProjectDXF,
  dxfLineStyleName,
  hexToAci,
  parseDXF,
  sanitizeDxfName,
  transformEntities,
  type DxfBuildOptions,
  type DxfCoordSpace,
  type DxfUnits,
  type DxfVersion,
} from '../cad/dxfEngine';
import { triggerDownload } from '../cad/export';
import type { CadEntity, CadProject, CadPolyline, CadLine, CadPoint, CadText, Vec2 } from '../cad/model';
import type { ComputedPlan } from '../cad/types';

type StudioTab = 'build' | 'import' | 'code' | 'templates';
type QuickShape = 'line' | 'rect' | 'circle' | 'point' | 'text';

interface DxfStudioPanelProps {
  project: CadProject;
  plan: ComputedPlan;
  onMutateProject: (updater: (prev: CadProject) => CadProject, label: string) => void;
  onStatusMessage?: (msg: string) => void;
}

export function DxfStudioPanel({
  project,
  plan,
  onMutateProject,
  onStatusMessage,
}: DxfStudioPanelProps) {
  const [subTab, setSubTab] = useState<StudioTab>('build');
  const [options, setOptions] = useState<DxfBuildOptions>(DEFAULT_DXF_OPTIONS);
  const [copied, setCopied] = useState(false);

  // Import state
  const [importRaw, setImportRaw] = useState('');
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importShiftToLocal, setImportShiftToLocal] = useState(true);
  const [importScale, setImportScale] = useState(1);

  // Live code editor state
  const [editorText, setEditorText] = useState<string | null>(null);
  const [editorMsg, setEditorMsg] = useState<string | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  // Quick DXF entity builder state
  const [quickShape, setQuickShape] = useState<QuickShape>('rect');
  const [quickLayerId, setQuickLayerId] = useState('layer_draw');
  const [qx1, setQx1] = useState('1.0');
  const [qy1, setQy1] = useState('1.0');
  const [qx2, setQx2] = useState('4.5');
  const [qy2, setQy2] = useState('3.2');
  const [qRadius, setQRadius] = useState('1.2');
  const [qText, setQText] = useState('LOT_A');
  const [qHeight, setQHeight] = useState('0.35');
  const [qElev, setQElev] = useState('125.00');

  // Generate live DXF from project + plan + options
  const generatedDxf = useMemo(
    () => buildProjectDXF(project, plan, options),
    [project, plan, options]
  );

  const generatedAudit = useMemo(
    () => auditDxfText(generatedDxf),
    [generatedDxf]
  );

  const activeCodeText = editorText ?? generatedDxf;
  const activeCodeAudit = useMemo(
    () => (subTab === 'code' ? auditDxfText(activeCodeText) : generatedAudit),
    [subTab, activeCodeText, generatedAudit]
  );

  const importParsed = useMemo(() => {
    if (!importRaw.trim()) return null;
    return parseDXF(importRaw);
  }, [importRaw]);

  const importAudit = useMemo(() => {
    if (!importRaw.trim()) return null;
    return auditDxfText(importRaw);
  }, [importRaw]);

  const updateOpt = <K extends keyof DxfBuildOptions>(key: K, value: DxfBuildOptions[K]) => {
    setOptions((prev) => ({ ...prev, [key]: value }));
  };

  const handleDownloadGenerated = () => {
    const baseName = sanitizeDxfName(project.cartouche.parcelRef || 'drawing', true);
    const filename = `${baseName}_${options.version}_${options.coordSpace}_${options.units}.dxf`;
    triggerDownload(generatedDxf, filename, 'application/dxf');
    onStatusMessage?.(`تم تصدير ملف ${filename}`);
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onStatusMessage?.('تعذر النسخ التلقائي إلى الحافظة.');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportRaw(reader.result);
        setImportMsg(`تم تحميل الملف: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`);
      }
    };
    reader.readAsText(file);
  };

  const handleImportToCanvas = (rawSource: string, shiftAuto: boolean, scaleFactor: number) => {
    const parsed = parseDXF(rawSource);
    if (parsed.entities.length === 0) {
      setImportMsg('لم يتم العثور على عناصر هندسية صالحة داخل ملف DXF.');
      return;
    }

    let dx = 0;
    let dy = 0;
    if (shiftAuto && parsed.bounds) {
      const spanX = parsed.bounds.maxX - parsed.bounds.minX;
      // Auto-shift real-world Lambert/large coords near parcel local origin (0,0)
      if (Math.abs(parsed.bounds.minX) > 100 || Math.abs(parsed.bounds.minY) > 100 || spanX > 500) {
        dx = -parsed.bounds.minX;
        dy = -parsed.bounds.minY;
      }
    }

    const transformed = transformEntities(parsed.entities, dx, dy, scaleFactor);
    const stamp = Date.now();
    const renamed = transformed.map((ent, idx) => ({ ...ent, id: `${ent.id}_${stamp}_${idx}` }));

    onMutateProject((prev) => {
      const existingIds = new Set(prev.layers.map((l) => l.id));
      const newLayers = parsed.layers.filter((l) => !existingIds.has(l.id));
      return {
        ...prev,
        layers: [...prev.layers, ...newLayers],
        entities: [...prev.entities, ...renamed],
      };
    }, `استيراد DXF (${renamed.length} عنصر)`);

    const msg = `تم استيراد ${renamed.length} عنصر و${parsed.layers.length} طبقة بنجاح إلى اللوحة.`;
    setImportMsg(msg);
    setEditorMsg(msg);
    onStatusMessage?.(msg);
  };

  const handleConvertAndDownload = () => {
    if (!importParsed || importParsed.entities.length === 0) return;
    let dx = 0;
    let dy = 0;
    if (importShiftToLocal && importParsed.bounds && Math.abs(importParsed.bounds.minX) > 100) {
      dx = -importParsed.bounds.minX;
      dy = -importParsed.bounds.minY;
    }
    const tempProject: CadProject = {
      ...project,
      layers: [...project.layers, ...importParsed.layers],
      entities: transformEntities(importParsed.entities, dx, dy, importScale),
      tin: null,
      contours: [],
    };
    const convertedDxf = buildProjectDXF(tempProject, plan, {
      ...options,
      includeParcel: false,
      includeRedWall: false,
      includeInterior: false,
      includeTinFaces: false,
      includeContours: false,
      includeVrd: false,
    });
    const outName = `converted_${options.version}_${options.units}.dxf`;
    triggerDownload(convertedDxf, outName, 'application/dxf');
    setImportMsg(`تم تحويل وإعادة تصدير ${outName}.`);
  };

  const jumpToSection = (sectionName: string) => {
    const el = editorRef.current;
    if (!el) return;
    const text = el.value;
    const idx =
      sectionName === 'EOF'
        ? text.lastIndexOf('EOF')
        : text.indexOf(`2\n${sectionName}`);
    if (idx >= 0) {
      el.focus();
      el.setSelectionRange(idx, Math.min(text.length, idx + sectionName.length + 2));
      const linesBefore = text.slice(0, idx).split('\n').length;
      el.scrollTop = Math.max(0, (linesBefore - 3) * 16.5);
    }
  };

  const handleAddQuickEntity = () => {
    const x1 = Number(qx1) || 0;
    const y1 = Number(qy1) || 0;
    const x2 = Number(qx2) || 0;
    const y2 = Number(qy2) || 0;
    const r = Math.max(0.1, Number(qRadius) || 1);
    const z = Number(qElev) || 0;
    const id = `q_${quickShape}_${Date.now()}`;

    let ent: CadEntity;
    if (quickShape === 'line') {
      ent = {
        id,
        kind: 'line',
        layerId: quickLayerId,
        name: `خط DXF (${Math.hypot(x2 - x1, y2 - y1).toFixed(2)}m)`,
        start: { x: x1, y: y1 },
        end: { x: x2, y: y2 },
        z1: z,
        z2: z,
      } satisfies CadLine;
    } else if (quickShape === 'rect') {
      ent = {
        id,
        kind: 'polyline',
        layerId: quickLayerId,
        name: `مستطيل ${Math.abs(x2 - x1).toFixed(2)}×${Math.abs(y2 - y1).toFixed(2)}m`,
        vertices: [
          { x: x1, y: y1 },
          { x: x2, y: y1 },
          { x: x2, y: y2 },
          { x: x1, y: y2 },
        ],
        closed: true,
        elevation: z,
      } satisfies CadPolyline;
    } else if (quickShape === 'circle') {
      const segs = 28;
      const verts: Vec2[] = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        verts.push({ x: +(x1 + Math.cos(a) * r).toFixed(4), y: +(y1 + Math.sin(a) * r).toFixed(4) });
      }
      ent = {
        id,
        kind: 'polyline',
        layerId: quickLayerId,
        name: `دائرة R=${r.toFixed(2)}m`,
        vertices: verts,
        closed: true,
        elevation: z,
      } satisfies CadPolyline;
    } else if (quickShape === 'point') {
      ent = {
        id,
        kind: 'point',
        layerId: quickLayerId,
        name: qText.trim() || `P_${Date.now().toString().slice(-3)}`,
        x: x1,
        y: y1,
        z,
        code: 'DXF',
      } satisfies CadPoint;
    } else {
      ent = {
        id,
        kind: 'text',
        layerId: quickLayerId,
        position: { x: x1, y: y1 },
        text: qText.trim() || 'NOTE',
        size: Math.max(0.1, Number(qHeight) || 0.3),
        color: '#0F172A',
        category: 'label',
      } satisfies CadText;
    }

    onMutateProject(
      (prev) => ({
        ...prev,
        entities: [...prev.entities, ent],
        settings:
          quickShape === 'text'
            ? { ...prev.settings, showHabillage: true }
            : prev.settings,
      }),
      `إضافة عنصر DXF (${quickShape})`
    );
    onStatusMessage?.(`تمت إضافة عنصر جديد إلى المشروع وملف DXF.`);
  };

  return (
    <aside
      className="w-full lg:w-[440px] shrink-0 bg-[#F8FAFC] border-t lg:border-t-0 lg:border-r border-slate-200 flex flex-col lg:h-full overflow-hidden"
      aria-label="منصة تطوير وإنشاء ملفات DXF"
    >
      {/* Panel header & sub-tabs */}
      <div className="px-3.5 pt-3 pb-2 bg-white border-b border-slate-200 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-blue-700 shrink-0" />
            <h2 className="text-xs font-bold text-slate-900">منصة تطوير وإنشاء ملفات DXF</h2>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500" dir="ltr">
            {generatedAudit.totalEntities} ent · {(generatedAudit.byteSize / 1024).toFixed(1)} KB
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1 p-0.5 bg-slate-100 rounded-md" role="tablist">
          {(
            [
              { id: 'build', label: 'إنشاء وتصدير' },
              { id: 'import', label: 'استيراد وتحويل' },
              { id: 'code', label: 'محرر الكود' },
              { id: 'templates', label: 'قوالب وبناء' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={subTab === t.id}
              onClick={() => {
                setSubTab(t.id);
                if (t.id === 'code' && editorText === null) setEditorText(generatedDxf);
              }}
              className={`py-1.5 px-1 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
                subTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable workspace content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* === SUB-TAB 1: BUILD & EXPORT === */}
        {subTab === 'build' && (
          <>
            {/* Live validation status strip */}
            <div
              className={`rounded-md border p-2.5 flex items-center justify-between gap-2 ${
                generatedAudit.valid
                  ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              <div className="flex items-center gap-2">
                {generatedAudit.valid ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                )}
                <span className="font-medium">
                  {generatedAudit.valid
                    ? 'ملف DXF سليم وجاهز للفتح في AutoCAD / Covadis'
                    : `تم اكتشاف ${generatedAudit.errors.length} أخطاء في البنية`}
                </span>
              </div>
              <span className="font-mono text-[11px]" dir="ltr">
                {generatedAudit.version}
              </span>
            </div>

            {/* Core format settings */}
            <div className="bg-white border border-slate-200 rounded-md p-3 space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[11px] text-slate-600 block mb-1">إصدار AutoCAD</span>
                  <select
                    value={options.version}
                    onChange={(e) => updateOpt('version', e.target.value as DxfVersion)}
                    className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white font-mono text-[11px]"
                    dir="ltr"
                  >
                    <option value="AC1009">R12 (AC1009)</option>
                    <option value="AC1015">R2000 (AC1015)</option>
                    <option value="AC1027">R2013 (AC1027 UTF-8)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-600 block mb-1">نظام الإحداثيات</span>
                  <select
                    value={options.coordSpace}
                    onChange={(e) => updateOpt('coordSpace', e.target.value as DxfCoordSpace)}
                    className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white text-[11px]"
                  >
                    <option value="lambert">لامبير الحقيقي (X,Y)</option>
                    <option value="local">محلي (A = 0,0)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-600 block mb-1">وحدة القياس</span>
                  <select
                    value={options.units}
                    onChange={(e) => updateOpt('units', e.target.value as DxfUnits)}
                    className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white text-[11px]"
                  >
                    <option value="m">متر (m — INSUNITS 6)</option>
                    <option value="cm">سنتيمتر (cm — INSUNITS 5)</option>
                    <option value="mm">مليمتر (mm — INSUNITS 4)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-600 block mb-1">الدقة العشرية</span>
                  <select
                    value={options.precision}
                    onChange={(e) => updateOpt('precision', Number(e.target.value) as 2 | 3 | 4 | 6)}
                    className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white font-mono text-[11px]"
                    dir="ltr"
                  >
                    <option value={2}>0.00 (2 dec)</option>
                    <option value={3}>0.000 (3 dec)</option>
                    <option value={4}>0.0000 (4 dec)</option>
                    <option value={6}>0.000000 (6 dec)</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-slate-100">
                <label className="block">
                  <span className="text-[11px] text-slate-600 block mb-1">إزاحة الأصل X (م)</span>
                  <input
                    type="number"
                    step={0.5}
                    value={options.originOffsetX}
                    onChange={(e) => updateOpt('originOffsetX', Number(e.target.value) || 0)}
                    className="w-full px-2 py-1 border border-slate-300 rounded font-mono text-[11px]"
                    dir="ltr"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-600 block mb-1">إزاحة الأصل Y (م)</span>
                  <input
                    type="number"
                    step={0.5}
                    value={options.originOffsetY}
                    onChange={(e) => updateOpt('originOffsetY', Number(e.target.value) || 0)}
                    className="w-full px-2 py-1 border border-slate-300 rounded font-mono text-[11px]"
                    dir="ltr"
                  />
                </label>
              </div>
            </div>

            {/* Content inclusion checklist */}
            <div className="bg-white border border-slate-200 rounded-md p-3 space-y-2">
              <p className="font-semibold text-slate-800 text-[11px]">محتويات وأقسام ملف DXF</p>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                {(
                  [
                    ['includeTables', 'جدول الطبقات (TABLES)'],
                    ['includeBlocks', 'تعريف البلوكات (BLOCKS)'],
                    ['includeParcel', 'حدود القطعة T31416/36'],
                    ['includeRedWall', 'الضلع الدائري الأحمر'],
                    ['includeInterior', 'التقسيم الداخلي'],
                    ['includeProjectEntities', 'عناصر AutoCAD'],
                    ['includePoints', 'نقاط الرفع TN'],
                    ['includeTinFaces', 'أسطح TIN (3DFACE)'],
                    ['includeContours', 'منحنيات التسوية'],
                    ['includeVrd', 'شبكات VRD'],
                    ['includeTexts', 'النصوص والترقيم'],
                    ['includeFrame', 'إطار التخطيط والـ Cartouche'],
                    ['asciiSafeNames', 'توافق ASCII للطبقات'],
                  ] as [keyof DxfBuildOptions, string][]
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-1.5 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(options[key])}
                      onChange={(e) => updateOpt(key, e.target.checked)}
                      className="w-3.5 h-3.5 accent-blue-700 shrink-0"
                    />
                    <span className="truncate">{label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Action buttons */}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleDownloadGenerated}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium"
              >
                <Download className="w-3.5 h-3.5" />
                تحميل ملف .dxf
              </button>
              <button
                type="button"
                onClick={() => handleCopy(generatedDxf)}
                className="inline-flex items-center justify-center gap-1 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 rounded-md text-slate-700"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'تم النسخ' : 'نسخ'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditorText(generatedDxf);
                  setSubTab('code');
                }}
                className="inline-flex items-center justify-center gap-1 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 rounded-md text-slate-700"
                title="معاينة وتعديل كود DXF"
              >
                <Code2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Layer ACI color mapping table */}
            <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] font-semibold text-slate-700">
                <span className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" /> جدول طبقات DXF (ACI)
                </span>
                <span className="font-mono text-slate-500">{generatedAudit.layersDeclared.length}</span>
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-slate-100">
                {project.layers.map((lyr) => (
                  <div key={lyr.id} className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0 border border-slate-300"
                        style={{ backgroundColor: lyr.color }}
                      />
                      <span className="truncate text-slate-800">{lyr.name}</span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500 shrink-0" dir="ltr">
                      ACI {hexToAci(lyr.color)} · {dxfLineStyleName(lyr.lineStyle)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Entity counts summary */}
            <div className="bg-white border border-slate-200 rounded-md p-3">
              <p className="font-semibold text-slate-700 text-[11px] mb-2">ملخص الكيانات المصدّرة</p>
              <div className="flex flex-wrap gap-2 text-[11px] font-mono" dir="ltr">
                {Object.entries(generatedAudit.entityCounts).map(([k, v]) => (
                  <span key={k} className="px-2 py-0.5 bg-slate-100 rounded text-slate-700">
                    {k}: <strong>{v}</strong>
                  </span>
                ))}
              </div>
            </div>
          </>
        )}

        {/* === SUB-TAB 2: IMPORT & CONVERT === */}
        {subTab === 'import' && (
          <div className="space-y-3">
            <p className="text-slate-600 leading-relaxed">
              ارفع ملف <code className="font-mono" dir="ltr">.dxf</code> أو الصق محتواه لقراءة الطبقات والكيانات، عرضها على اللوحة، أو تحويل الإصدار والوحدة وإعادة التصدير.
            </p>

            <label className="block border border-dashed border-slate-300 rounded-md p-3.5 text-center bg-white cursor-pointer hover:bg-slate-50 transition-colors">
              <Upload className="w-4 h-4 mx-auto text-slate-500 mb-1" />
              <span className="text-[11px] font-medium text-slate-700">رفع ملف AutoCAD DXF (ASCII)</span>
              <input type="file" accept=".dxf,.txt" onChange={handleFileUpload} className="hidden" />
            </label>

            <textarea
              rows={6}
              value={importRaw}
              onChange={(e) => setImportRaw(e.target.value)}
              className="w-full p-2.5 bg-white border border-slate-300 rounded-md font-mono text-[10.5px] leading-relaxed"
              dir="ltr"
              placeholder={'0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n5\n21\n5\n0\nENDSEC\n0\nEOF'}
            />

            {importParsed && importAudit && (
              <div className="bg-white border border-slate-200 rounded-md p-3 space-y-2 text-[11px]">
                <div className="flex items-center justify-between font-medium">
                  <span>نتائج التحليل</span>
                  <span className="font-mono text-slate-500" dir="ltr">
                    {importParsed.version} · {importParsed.entities.length} ent · {importParsed.layers.length} lyr
                  </span>
                </div>
                {importParsed.bounds && (
                  <div className="text-[10.5px] font-mono bg-slate-50 rounded p-2 text-slate-600" dir="ltr">
                    X: [{importParsed.bounds.minX.toFixed(2)} .. {importParsed.bounds.maxX.toFixed(2)}]
                    {' · '}
                    Y: [{importParsed.bounds.minY.toFixed(2)} .. {importParsed.bounds.maxY.toFixed(2)}]
                  </div>
                )}
                {!importAudit.valid && (
                  <div className="text-red-700 bg-red-50 border border-red-200 rounded p-2">
                    {importAudit.errors.join(' · ')}
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <label className="flex items-center gap-1.5 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={importShiftToLocal}
                      onChange={(e) => setImportShiftToLocal(e.target.checked)}
                      className="w-3.5 h-3.5 accent-blue-700"
                    />
                    <span>إزاحة تلقائية نحو A(0,0)</span>
                  </label>
                  <label className="flex items-center gap-1 text-slate-600">
                    <span>مقياس</span>
                    <input
                      type="number"
                      step={0.1}
                      value={importScale}
                      onChange={(e) => setImportScale(Number(e.target.value) || 1)}
                      className="w-16 px-1.5 py-0.5 border border-slate-300 rounded font-mono text-center"
                      dir="ltr"
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                disabled={!importParsed || importParsed.entities.length === 0}
                onClick={() => handleImportToCanvas(importRaw, importShiftToLocal, importScale)}
                className="flex-1 py-2 bg-slate-900 text-white rounded-md font-medium hover:bg-slate-800 disabled:opacity-40"
              >
                استيراد إلى اللوحة
              </button>
              <button
                type="button"
                disabled={!importParsed || importParsed.entities.length === 0}
                onClick={handleConvertAndDownload}
                className="flex-1 py-2 bg-blue-700 text-white rounded-md font-medium hover:bg-blue-800 disabled:opacity-40"
              >
                تحويل وتصدير {options.version}
              </button>
            </div>

            {importMsg && (
              <p className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-2">
                {importMsg}
              </p>
            )}
          </div>
        )}

        {/* === SUB-TAB 3: LIVE DXF CODE EDITOR === */}
        {subTab === 'code' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {['HEADER', 'TABLES', 'BLOCKS', 'ENTITIES', 'EOF'].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => jumpToSection(sec)}
                    className="px-2 py-0.5 text-[10px] font-mono bg-white border border-slate-200 rounded hover:bg-slate-100 text-slate-700"
                    dir="ltr"
                  >
                    {sec}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditorText(generatedDxf);
                  setEditorMsg('تم تحديث الكود من المشروع الحالي.');
                }}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-white border border-slate-300 rounded hover:bg-slate-50"
              >
                <RefreshCw className="w-3 h-3" /> تحديث
              </button>
            </div>

            <textarea
              ref={editorRef}
              rows={18}
              value={activeCodeText}
              onChange={(e) => setEditorText(e.target.value)}
              spellCheck={false}
              className="w-full p-2.5 bg-slate-950 text-slate-100 border border-slate-700 rounded-md font-mono text-[10.5px] leading-snug focus-visible:outline-2 focus-visible:outline-blue-500"
              dir="ltr"
            />

            <div className="flex flex-wrap items-center justify-between text-[11px] bg-white border border-slate-200 rounded p-2">
              <span className={activeCodeAudit.valid ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
                {activeCodeAudit.valid
                  ? `بنية سليمة (${activeCodeAudit.totalEntities} عنصر)`
                  : `${activeCodeAudit.errors.length} أخطاء · ${activeCodeAudit.warnings.length} تحذيرات`}
              </span>
              <span className="font-mono text-slate-500" dir="ltr">
                {activeCodeAudit.lineCount} lines · {(activeCodeAudit.byteSize / 1024).toFixed(1)} KB
              </span>
            </div>

            {activeCodeAudit.errors.length > 0 && (
              <div className="bg-red-50 border border-red-200 text-red-800 rounded p-2 text-[11px] space-y-0.5">
                {activeCodeAudit.errors.slice(0, 5).map((e, i) => (
                  <div key={i}>• {e}</div>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => handleImportToCanvas(activeCodeText, true, 1)}
                className="flex-1 py-2 bg-white border border-slate-300 hover:bg-slate-50 rounded-md font-medium text-slate-800"
              >
                تطبيق الكود على اللوحة
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerDownload(activeCodeText, `edited_${options.version}.dxf`, 'application/dxf');
                  setEditorMsg('تم تنزيل ملف DXF المحرّر.');
                }}
                className="flex-1 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium inline-flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> تنزيل الملف
              </button>
            </div>
            {editorMsg && <p className="text-[11px] text-emerald-700">{editorMsg}</p>}
          </div>
        )}

        {/* === SUB-TAB 4: TEMPLATES & QUICK BUILDER === */}
        {subTab === 'templates' && (
          <div className="space-y-4">
            {/* Quick Entity Creator */}
            <div className="bg-white border border-slate-200 rounded-md p-3 space-y-2.5">
              <p className="font-semibold text-slate-800">إنشاء كيان DXF سريع</p>
              <div className="grid grid-cols-5 gap-1 p-0.5 bg-slate-100 rounded">
                {(
                  [
                    ['rect', 'مستطيل'],
                    ['line', 'خط'],
                    ['circle', 'دائرة'],
                    ['point', 'نقطة'],
                    ['text', 'نص'],
                  ] as [QuickShape, string][]
                ).map(([s, label]) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setQuickShape(s)}
                    className={`py-1 text-[10.5px] rounded ${
                      quickShape === s ? 'bg-white font-semibold text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <label className="block">
                <span className="text-[10.5px] text-slate-600">الطبقة (Layer)</span>
                <select
                  value={quickLayerId}
                  onChange={(e) => setQuickLayerId(e.target.value)}
                  className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded bg-white text-[11px]"
                >
                  {project.layers.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]" dir="ltr">
                <label className="block">
                  <span className="text-[10px] text-slate-500">X1</span>
                  <input type="number" step={0.1} value={qx1} onChange={(e) => setQx1(e.target.value)} className="w-full px-2 py-1 border border-slate-300 rounded" />
                </label>
                <label className="block">
                  <span className="text-[10px] text-slate-500">Y1</span>
                  <input type="number" step={0.1} value={qy1} onChange={(e) => setQy1(e.target.value)} className="w-full px-2 py-1 border border-slate-300 rounded" />
                </label>
                {(quickShape === 'line' || quickShape === 'rect') && (
                  <>
                    <label className="block">
                      <span className="text-[10px] text-slate-500">X2</span>
                      <input type="number" step={0.1} value={qx2} onChange={(e) => setQx2(e.target.value)} className="w-full px-2 py-1 border border-slate-300 rounded" />
                    </label>
                    <label className="block">
                      <span className="text-[10px] text-slate-500">Y2</span>
                      <input type="number" step={0.1} value={qy2} onChange={(e) => setQy2(e.target.value)} className="w-full px-2 py-1 border border-slate-300 rounded" />
                    </label>
                  </>
                )}
                {quickShape === 'circle' && (
                  <label className="block col-span-2">
                    <span className="text-[10px] text-slate-500">Radius (m)</span>
                    <input type="number" step={0.1} value={qRadius} onChange={(e) => setQRadius(e.target.value)} className="w-full px-2 py-1 border border-slate-300 rounded" />
                  </label>
                )}
                {(quickShape === 'text' || quickShape === 'point') && (
                  <label className="block col-span-2">
                    <span className="text-[10px] text-slate-500">{quickShape === 'text' ? 'Text' : 'Point ID'}</span>
                    <input type="text" value={qText} onChange={(e) => setQText(e.target.value)} className="w-full px-2 py-1 border border-slate-300 rounded" />
                  </label>
                )}
                {quickShape === 'text' ? (
                  <label className="block col-span-2">
                    <span className="text-[10px] text-slate-500">Height (m)</span>
                    <input type="number" step={0.05} value={qHeight} onChange={(e) => setQHeight(e.target.value)} className="w-full px-2 py-1 border border-slate-300 rounded" />
                  </label>
                ) : (
                  <label className="block col-span-2">
                    <span className="text-[10px] text-slate-500">Elevation Z (m)</span>
                    <input type="number" step={0.1} value={qElev} onChange={(e) => setQElev(e.target.value)} className="w-full px-2 py-1 border border-slate-300 rounded" />
                  </label>
                )}
              </div>

              <button
                type="button"
                onClick={handleAddQuickEntity}
                className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> إضافة الكيان إلى اللوحة والـ DXF
              </button>
            </div>

            {/* Ready-made DXF Templates */}
            <div className="space-y-2">
              <p className="font-semibold text-slate-800">قوالب هندسية جاهزة</p>
              {DXF_TEMPLATES.map((tpl) => (
                <div
                  key={tpl.id}
                  className="bg-white border border-slate-200 rounded-md p-3 flex flex-col gap-2"
                >
                  <div>
                    <h3 className="font-semibold text-slate-900">{tpl.title}</h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">{tpl.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const ents = tpl.build();
                      onMutateProject(
                        (prev) => ({ ...prev, entities: [...prev.entities, ...ents] }),
                        `إضافة قالب: ${tpl.title}`
                      );
                      onStatusMessage?.(`تم إدراج قالب «${tpl.title}» (${ents.length} عناصر).`);
                    }}
                    className="self-start px-3 py-1 bg-blue-50 border border-blue-200 text-blue-900 hover:bg-blue-100 rounded text-[11px] font-medium"
                  >
                    إدراج القالب في المخطط
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
