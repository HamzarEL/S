import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { BOUNDARY_ORDER, SURVEY_POINTS } from '../cad/data';
import type {
  AnchorId,
  ComputedPlan,
  InteriorParams,
  RedWallParams,
} from '../cad/types';

type InspectorTab = 'red_wall' | 'layout' | 'coords';
type CoordFilter = 'all' | 'parcel' | 'red_wall' | 'stations';

interface InspectorPanelProps {
  plan: ComputedPlan;
  anchorId: AnchorId;
  onAnchorChange: (id: AnchorId) => void;
  redWall: RedWallParams;
  onRedWallChange: (patch: Partial<RedWallParams>) => void;
  interior: InteriorParams;
  onInteriorChange: (patch: Partial<InteriorParams>) => void;
  onResetAll: () => void;
  selectedVertexId: string | null;
  onSelectVertex: (id: string | null) => void;
}

interface NumberFieldProps {
  id: string;
  label: string;
  value: number;
  unit?: string;
  min?: number;
  max?: number;
  onChange: (val: number) => void;
}

function NumberField({ id, label, value, unit = 'cm', min = 1, max = 999, onChange }: NumberFieldProps) {
  return (
    <div className="flex items-center justify-between gap-2 py-1">
      <label htmlFor={id} className="text-xs text-slate-700 truncate">
        {label}
      </label>
      <div className="flex items-center gap-1 shrink-0" dir="ltr">
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(e) => {
            const num = parseFloat(e.target.value);
            if (Number.isFinite(num)) onChange(num);
          }}
          className="w-20 px-2 py-1 text-xs font-mono tabular-nums text-right bg-white border border-slate-300 rounded focus-visible:outline-2 focus-visible:outline-blue-600 focus:border-blue-600"
        />
        <span className="text-[11px] font-mono text-slate-400 w-5">{unit}</span>
      </div>
    </div>
  );
}

export function InspectorPanel({
  plan,
  anchorId,
  onAnchorChange,
  redWall,
  onRedWallChange,
  interior,
  onInteriorChange,
  onResetAll,
  selectedVertexId,
  onSelectVertex,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTab>('red_wall');
  const [coordFilter, setCoordFilter] = useState<CoordFilter>('red_wall');

  const absErr = Math.abs(plan.redWallClosureErrorCm);
  const closureTone =
    absErr <= 2
      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : absErr <= 15
      ? 'text-amber-800 bg-amber-50 border-amber-200'
      : 'text-red-800 bg-red-50 border-red-200';
  const closureGlyph = absErr <= 2 ? '●' : '▲';
  const closureLabel = absErr <= 2 ? 'إغلاق ممتاز' : absErr <= 15 ? 'فرق بسيط' : 'يحتاج مراجعة';

  const coordRows = (() => {
    if (coordFilter === 'stations') {
      return SURVEY_POINTS.filter((p) => p.kind === 'station').map((st) => ({
        id: st.id,
        label: st.id,
        group: st.reference,
        x: st.x,
        y: st.y,
        u: null as number | null,
        v: null as number | null,
        selectable: false,
      }));
    }
    const list = plan.vertices.filter((v) => {
      if (coordFilter === 'all') return true;
      if (coordFilter === 'parcel') return v.group === 'parcel';
      return v.group === 'red_wall';
    });
    return list.map((v) => ({
      id: v.id,
      label: v.label,
      group: v.note ?? v.group,
      x: v.worldX,
      y: v.worldY,
      u: v.u,
      v: v.v,
      selectable: true,
    }));
  })();

  return (
    <aside
      className="w-full lg:w-[372px] shrink-0 bg-[#F8FAFC] border-t lg:border-t-0 lg:border-r border-slate-200 flex flex-col lg:h-full overflow-hidden"
      aria-label="لوحة القياسات والإحداثيات الهندسية"
    >
      {/* Segmented Tabs */}
      <div className="p-2.5 border-b border-slate-200 bg-white">
        <div
          className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md"
          role="tablist"
          aria-label="أقسام التحكم الهندسي"
        >
          {(
            [
              { id: 'red_wall', label: 'الضلع الدائري' },
              { id: 'layout', label: 'النقطة A' },
              { id: 'coords', label: 'الإحداثيات' },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`px-2 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable panel content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {tab === 'red_wall' && (
          <>
            {/* Live closure verification */}
            <section className={`border rounded-md p-3 ${closureTone}`} aria-live="polite">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>
                  {closureGlyph} {closureLabel}
                </span>
                <span className="font-mono tabular-nums" dir="ltr">
                  {plan.redWallClosureErrorCm >= 0 ? '+' : ''}
                  {plan.redWallClosureErrorCm.toFixed(1)} cm
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums" dir="ltr">
                <div>
                  <span className="text-slate-500 block font-sans text-right" dir="rtl">
                    مجموع القياسات الخام
                  </span>
                  <strong className="text-sm">{plan.redWallRawSumCm.toFixed(1)} cm</strong>
                </div>
                <div className="text-right">
                  <span className="text-slate-500 block font-sans" dir="rtl">
                    طول حد الأرض
                  </span>
                  <strong className="text-sm">{plan.redWallTargetCm.toFixed(1)} cm</strong>
                </div>
              </div>
            </section>

            {/* Closure mode & top recess reading mode */}
            <section className="space-y-3">
              <div>
                <p className="text-xs font-semibold text-slate-800 mb-1.5">
                  قراءة التجويف العلوي (أعلى اليمين)
                </p>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-md">
                  <button
                    type="button"
                    onClick={() => onRedWallChange({ topRecessMode: 'sum_112_26_188' })}
                    className={`px-2 py-1.5 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
                      redWall.topRecessMode === 'sum_112_26_188'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span dir="ltr">112 + 26 + 188</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRedWallChange({ topRecessMode: 'alt_215' })}
                    className={`px-2 py-1.5 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
                      redWall.topRecessMode === 'alt_215'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    بديل: <span dir="ltr">215</span>
                  </button>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-slate-800 mb-1.5">
                  معالجة فرق الإغلاق الهندسي
                </p>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-md">
                  <button
                    type="button"
                    onClick={() => onRedWallChange({ closureMode: 'adjusted' })}
                    className={`px-2 py-1.5 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
                      redWall.closureMode === 'adjusted'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    توزيع تلقائي على الحد
                  </button>
                  <button
                    type="button"
                    onClick={() => onRedWallChange({ closureMode: 'raw' })}
                    className={`px-2 py-1.5 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
                      redWall.closureMode === 'raw'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    الأرقام الخام
                  </button>
                </div>
              </div>
            </section>

            <hr className="border-slate-200" />

            {/* Editable segment values (Top to Bottom along Red-circled side) */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900">
                  قياسات الضلع من الأعلى إلى الأسفل
                </h3>
                <button
                  type="button"
                  onClick={onResetAll}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 rounded px-1 py-0.5"
                >
                  <RotateCcw className="w-3 h-3" />
                  استعادة
                </button>
              </div>

              <div className="divide-y divide-slate-200/70">
                <div className="pb-2">
                  <p className="text-[11px] text-slate-500 mb-1">1. التجويف العلوي</p>
                  <NumberField
                    id="rw-recess-w"
                    label="عرض التجويف"
                    value={redWall.topRecessWidthCm}
                    onChange={(v) => onRedWallChange({ topRecessWidthCm: v })}
                  />
                  <NumberField
                    id="rw-recess-t"
                    label="سماكة الحاجز (15 سم)"
                    value={redWall.topRecessWallThickCm}
                    max={60}
                    onChange={(v) => onRedWallChange({ topRecessWallThickCm: v })}
                  />
                  {redWall.topRecessMode === 'sum_112_26_188' ? (
                    <>
                      <NumberField
                        id="rw-recess-l"
                        label="العمق الداخلي"
                        value={redWall.topRecessLeftDepthCm}
                        onChange={(v) => onRedWallChange({ topRecessLeftDepthCm: v })}
                      />
                      <NumberField
                        id="rw-recess-cap"
                        label="سماكة نهاية التجويف"
                        value={redWall.topRecessCapThicknessCm}
                        max={120}
                        onChange={(v) => onRedWallChange({ topRecessCapThicknessCm: v })}
                      />
                      <NumberField
                        id="rw-upper-bay"
                        label="المسافة العلوية (188)"
                        value={redWall.topRecessRightSpanCm}
                        onChange={(v) => onRedWallChange({ topRecessRightSpanCm: v })}
                      />
                    </>
                  ) : (
                    <NumberField
                      id="rw-alt-215"
                      label="الطول البديل (215)"
                      value={redWall.topRecessAltHeightCm}
                      onChange={(v) => onRedWallChange({ topRecessAltHeightCm: v })}
                    />
                  )}
                </div>

                <div className="py-2">
                  <p className="text-[11px] text-slate-500 mb-1">2. الكتف الجداري الأول</p>
                  <NumberField
                    id="rw-s1-top"
                    label="البروز العلوي"
                    value={redWall.stub1TopProjCm}
                    onChange={(v) => onRedWallChange({ stub1TopProjCm: v })}
                  />
                  <NumberField
                    id="rw-s1-bot"
                    label="البروز السفلي"
                    value={redWall.stub1BottomProjCm}
                    onChange={(v) => onRedWallChange({ stub1BottomProjCm: v })}
                  />
                  <NumberField
                    id="rw-s1-t"
                    label="السماكة"
                    value={redWall.stub1ThicknessCm}
                    max={100}
                    onChange={(v) => onRedWallChange({ stub1ThicknessCm: v })}
                  />
                </div>

                <div className="py-2">
                  <NumberField
                    id="rw-mid-bay"
                    label="3. الفضاء الأوسط"
                    value={redWall.middleBaySpanCm}
                    onChange={(v) => onRedWallChange({ middleBaySpanCm: v })}
                  />
                </div>

                <div className="py-2">
                  <p className="text-[11px] text-slate-500 mb-1">4. الكتف الجداري الثاني</p>
                  <NumberField
                    id="rw-s2-top"
                    label="البروز العلوي"
                    value={redWall.stub2TopProjCm}
                    onChange={(v) => onRedWallChange({ stub2TopProjCm: v })}
                  />
                  <NumberField
                    id="rw-s2-bot"
                    label="البروز السفلي"
                    value={redWall.stub2BottomProjCm}
                    onChange={(v) => onRedWallChange({ stub2BottomProjCm: v })}
                  />
                  <NumberField
                    id="rw-s2-t"
                    label="السماكة"
                    value={redWall.stub2ThicknessCm}
                    max={100}
                    onChange={(v) => onRedWallChange({ stub2ThicknessCm: v })}
                  />
                </div>

                <div className="py-2">
                  <NumberField
                    id="rw-low-bay"
                    label="5. الفضاء السفلي"
                    value={redWall.lowerBaySpanCm}
                    onChange={(v) => onRedWallChange({ lowerBaySpanCm: v })}
                  />
                </div>

                <div className="pt-2">
                  <p className="text-[11px] text-slate-500 mb-1">6. الكتف الثالث والارتداد السفلي</p>
                  <NumberField
                    id="rw-s3-proj"
                    label="البروز الداخلي"
                    value={redWall.stub3ProjCm}
                    onChange={(v) => onRedWallChange({ stub3ProjCm: v })}
                  />
                  <NumberField
                    id="rw-s3-t"
                    label="سماكة الكتف 3"
                    value={redWall.stub3ThicknessCm}
                    max={100}
                    onChange={(v) => onRedWallChange({ stub3ThicknessCm: v })}
                  />
                  <NumberField
                    id="rw-bot-ret"
                    label="الارتداد للزاوية السفلية"
                    value={redWall.bottomReturnCm}
                    onChange={(v) => onRedWallChange({ bottomReturnCm: v })}
                  />
                </div>
              </div>
            </section>
          </>
        )}

        {tab === 'layout' && (
          <>
            {/* Anchor point A selector */}
            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-900">
                تحديد نقطة البداية (الزاوية A)
              </h3>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                اختر البورن الذي تبدأ منه الحسابات الهندسية داخل القطعة. القيمة الافتراضية B1841 تطابق اتجاه الرسم الميداني.
              </p>
              <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="اختيار نقطة البداية A">
                {BOUNDARY_ORDER.map((id) => {
                  const active = anchorId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => onAnchorChange(id)}
                      className={`px-3 py-2 rounded-md border text-xs font-mono font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-amber-50 border-amber-500 text-amber-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                      dir="ltr"
                    >
                      A = {id}
                    </button>
                  );
                })}
              </div>
            </section>

            <hr className="border-slate-200" />

            {/* Visibility toggles */}
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-900">طبقات العرض</h3>
              <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer py-0.5">
                <span>إظهار التقسيم الداخلي (W.C / Bua / الوسطى)</span>
                <input
                  type="checkbox"
                  checked={interior.showInterior}
                  onChange={(e) => onInteriorChange({ showInterior: e.target.checked })}
                  className="w-4 h-4 accent-blue-700"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer py-0.5">
                <span>إظهار خطوط الأبعاد</span>
                <input
                  type="checkbox"
                  checked={interior.showDimensions}
                  onChange={(e) => onInteriorChange({ showDimensions: e.target.checked })}
                  className="w-4 h-4 accent-blue-700"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer py-0.5">
                <span>إظهار التسميات والمساحات</span>
                <input
                  type="checkbox"
                  checked={interior.showLabels}
                  onChange={(e) => onInteriorChange({ showLabels: e.target.checked })}
                  className="w-4 h-4 accent-blue-700"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer py-0.5">
                <span>شفافية الرسم الأصلي (للمطابقة)</span>
                <input
                  type="checkbox"
                  checked={interior.showSketchOverlay}
                  onChange={(e) => onInteriorChange({ showSketchOverlay: e.target.checked })}
                  className="w-4 h-4 accent-blue-700"
                />
              </label>
              {interior.showSketchOverlay && (
                <div className="pt-1">
                  <label htmlFor="sketch-opacity" className="text-[11px] text-slate-500 flex justify-between">
                    <span>درجة الشفافية</span>
                    <span className="font-mono tabular-nums">{Math.round(interior.sketchOpacity * 100)}%</span>
                  </label>
                  <input
                    id="sketch-opacity"
                    type="range"
                    min={0.1}
                    max={0.85}
                    step={0.05}
                    value={interior.sketchOpacity}
                    onChange={(e) => onInteriorChange({ sketchOpacity: parseFloat(e.target.value) })}
                    className="w-full mt-1 accent-blue-700"
                  />
                </div>
              )}
            </section>

            <hr className="border-slate-200" />

            {/* Interior room dimensions */}
            <section className="space-y-1">
              <h3 className="text-xs font-semibold text-slate-900 mb-1.5">
                أبعاد الفضاءات الداخلية من A
              </h3>
              <NumberField
                id="in-wc-w"
                label="عرض W.C"
                value={interior.wcWidthCm}
                onChange={(v) => onInteriorChange({ wcWidthCm: v })}
              />
              <NumberField
                id="in-wc-h"
                label="طول W.C"
                value={interior.wcHeightCm}
                onChange={(v) => onInteriorChange({ wcHeightCm: v })}
              />
              <NumberField
                id="in-left-gap"
                label="الفسحة أسفل W.C"
                value={interior.leftGapCm}
                onChange={(v) => onInteriorChange({ leftGapCm: v })}
              />
              <NumberField
                id="in-bua-w"
                label="عرض Bua"
                value={interior.buaWidthCm}
                onChange={(v) => onInteriorChange({ buaWidthCm: v })}
              />
              <NumberField
                id="in-corridor"
                label="الممر بجانب Bua"
                value={interior.corridorGapCm}
                onChange={(v) => onInteriorChange({ corridorGapCm: v })}
              />
              <NumberField
                id="in-ctr-w"
                label="عرض الكتلة الوسطى"
                value={interior.centerTopWidthCm}
                onChange={(v) => onInteriorChange({ centerTopWidthCm: v })}
              />
              <NumberField
                id="in-ctr-h"
                label="ارتفاع الكتلة الوسطى"
                value={interior.centerHeightCm}
                onChange={(v) => onInteriorChange({ centerHeightCm: v })}
              />
            </section>

            <hr className="border-slate-200" />

            {/* Parcel geometry verification */}
            <section className="space-y-1.5 text-xs">
              <h3 className="font-semibold text-slate-900">ملخص هندسة القطعة</h3>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] font-mono tabular-nums text-slate-700">
                <div className="flex justify-between">
                  <span className="font-sans text-slate-500">المساحة</span>
                  <span>{plan.parcel.parcelAreaM2.toFixed(2)} m²</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-500">المحيط</span>
                  <span>{plan.parcel.perimeterM.toFixed(2)} m</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-500">القطر 1</span>
                  <span>{plan.parcel.diagonals.d1.toFixed(3)} m</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-500">القطر 2</span>
                  <span>{plan.parcel.diagonals.d2.toFixed(3)} m</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-500">زاوية A</span>
                  <span>{plan.parcel.interiorAngles[0].toFixed(2)}°</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-500">السمت</span>
                  <span>{plan.parcel.azimuthTopDeg.toFixed(1)}°</span>
                </div>
              </div>
            </section>
          </>
        )}

        {tab === 'coords' && (
          <>
            <div className="grid grid-cols-4 gap-1 p-1 bg-slate-200/70 rounded-md">
              {(
                [
                  { id: 'red_wall', label: 'الضلع' },
                  { id: 'parcel', label: 'الحدود' },
                  { id: 'all', label: 'الكل' },
                  { id: 'stations', label: 'ST' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCoordFilter(f.id)}
                  className={`px-1.5 py-1 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
                    coordFilter === f.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="border border-slate-200 rounded-md bg-white overflow-hidden">
              <table className="w-full text-[11px] border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 px-2 text-right font-medium">النقطة</th>
                    <th className="py-2 px-2 text-left font-mono font-medium" dir="ltr">
                      X (m)
                    </th>
                    <th className="py-2 px-2 text-left font-mono font-medium" dir="ltr">
                      Y (m)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {coordRows.map((row) => {
                    const isSelected = selectedVertexId === row.id;
                    return (
                      <tr
                        key={row.id}
                        onClick={() => row.selectable && onSelectVertex(isSelected ? null : row.id)}
                        className={`${
                          row.selectable ? 'cursor-pointer hover:bg-slate-50' : ''
                        } ${isSelected ? 'bg-red-50 text-red-900' : 'text-slate-700'}`}
                      >
                        <td className="py-1.5 px-2 text-right font-medium whitespace-nowrap">
                          <span className="font-mono" dir="ltr">
                            {row.label}
                          </span>
                        </td>
                        <td className="py-1.5 px-2 text-left" dir="ltr">
                          {row.x.toFixed(2)}
                        </td>
                        <td className="py-1.5 px-2 text-left" dir="ltr">
                          {row.y.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              انقر على أي نقطة في الجدول لتحديد موقعها بدقة على المخطط. يمكنك تصدير كامل الجدول بصيغة CSV أو AutoCAD DXF من الشريط العلوي.
            </p>
          </>
        )}
      </div>
    </aside>
  );
}
