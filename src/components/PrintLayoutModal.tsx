import React from 'react';
import { Download, Printer, X } from 'lucide-react';
import type { ComputedPlan } from '../cad/types';
import type { CadProject, CartoucheConfig } from '../cad/model';
import { generateFullProjectDXF, generateLandXML } from '../cad/tools/topogen';
import { triggerDownload } from '../cad/export';

interface PrintLayoutModalProps {
  open: boolean;
  onClose: () => void;
  project: CadProject;
  plan: ComputedPlan;
  onCartoucheChange: (patch: Partial<CartoucheConfig>) => void;
}

export function PrintLayoutModal({
  open,
  onClose,
  project,
  plan,
  onCartoucheChange,
}: PrintLayoutModalProps) {
  if (!open) return null;

  const { cartouche } = project;
  const corners = plan.parcel.cornersLocal;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-lg w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4 print:hidden">
          <h2 id="print-modal-title" className="text-base font-semibold text-slate-900">
            إعداد صفحة الطباعة والإخراج (Cartouche & Export)
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => triggerDownload(generateFullProjectDXF(project), `${cartouche.parcelRef.replace(/\W+/g, '_')}_full.dxf`, 'application/dxf')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" /> DXF
            </button>
            <button
              type="button"
              onClick={() => triggerDownload(generateLandXML(project), `${cartouche.parcelRef.replace(/\W+/g, '_')}.xml`, 'application/xml')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" /> LandXML
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800"
            >
              <Printer className="w-3.5 h-3.5" /> طباعة / PDF
            </button>
            <button type="button" onClick={onClose} className="p-1.5 rounded hover:bg-slate-100" aria-label="إغلاق">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 bg-slate-100 flex flex-col lg:flex-row gap-4">
          {/* Controls */}
          <div className="w-full lg:w-64 shrink-0 bg-white border border-slate-200 rounded-md p-3.5 space-y-3 text-xs print:hidden">
            <div>
              <label className="block text-slate-600 mb-1">حجم الورق</label>
              <select
                value={cartouche.paperSize}
                onChange={(e) => onCartoucheChange({ paperSize: e.target.value as CartoucheConfig['paperSize'] })}
                className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="A4">A4 (210 × 297 mm)</option>
                <option value="A3">A3 (297 × 420 mm)</option>
                <option value="A1">A1 (594 × 841 mm)</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">الاتجاه</label>
              <select
                value={cartouche.orientation}
                onChange={(e) => onCartoucheChange({ orientation: e.target.value as CartoucheConfig['orientation'] })}
                className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="landscape">أفقي (Landscape)</option>
                <option value="portrait">عمودي (Portrait)</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">مقياس الرسم</label>
              <select
                value={cartouche.scaleDenom}
                onChange={(e) => onCartoucheChange({ scaleDenom: Number(e.target.value) })}
                className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                dir="ltr"
              >
                <option value={50}>1 : 50</option>
                <option value={100}>1 : 100</option>
                <option value={200}>1 : 200</option>
                <option value={500}>1 : 500</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">عنوان المشروع</label>
              <input
                type="text"
                value={cartouche.projectTitle}
                onChange={(e) => onCartoucheChange({ projectTitle: e.target.value })}
                className="w-full px-2 py-1.5 border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">المهندس / المكتب</label>
              <input
                type="text"
                value={cartouche.engineerName}
                onChange={(e) => onCartoucheChange({ engineerName: e.target.value })}
                className="w-full px-2 py-1.5 border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">صاحب المشروع</label>
              <input
                type="text"
                value={cartouche.clientName}
                onChange={(e) => onCartoucheChange({ clientName: e.target.value })}
                className="w-full px-2 py-1.5 border border-slate-300 rounded"
              />
            </div>
          </div>

          {/* Paper preview with frame & Cartouche */}
          <div className="flex-1 bg-white border-2 border-slate-800 p-4 rounded-sm flex flex-col justify-between min-h-[420px]">
            <div className="border border-slate-400 flex-1 p-4 flex flex-col lg:flex-row gap-4 items-center justify-between">
              {/* Schematic parcel preview */}
              <svg viewBox="-1.5 -1.5 15 12" className="w-full max-w-md h-auto">
                <polygon
                  points={corners.map((c) => `${c.u.toFixed(2)},${c.v.toFixed(2)}`).join(' ')}
                  fill="#F8FAFC"
                  stroke="#1D4ED8"
                  strokeWidth={0.14}
                />
                {corners.map((c, idx) => (
                  <g key={c.id}>
                    <circle cx={c.u} cy={c.v} r={0.18} fill="#1E3A8A" />
                    <text
                      x={c.u + (c.u < 6 ? -0.6 : 0.6)}
                      y={c.v + (c.v < 4.5 ? -0.4 : 0.7)}
                      fontSize={0.48}
                      fontWeight={700}
                      fontFamily="IBM Plex Mono, monospace"
                      textAnchor="middle"
                      fill="#1E3A8A"
                    >
                      B{idx + 1}
                    </text>
                  </g>
                ))}
                <text x={6} y={4.5} textAnchor="middle" fontSize={0.62} fontFamily="IBM Plex Mono, monospace" fill="#0F172A">
                  {cartouche.parcelRef} · {plan.parcel.parcelAreaM2.toFixed(2)} m²
                </text>
              </svg>

              {/* Corner coordinate table */}
              <div className="w-full lg:w-72 shrink-0 border border-slate-300 text-[10px] font-mono tabular-nums" dir="ltr">
                <div className="bg-slate-100 px-2.5 py-1 font-semibold border-b border-slate-300">
                  Tableau des coordonnées
                </div>
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600">
                      <th className="py-1.5 px-2 text-left">Borne</th>
                      <th className="py-1.5 px-2 text-right">X</th>
                      <th className="py-1.5 px-2 text-right">Y</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {corners.map((c, i) => (
                      <tr key={c.id}>
                        <td className="py-1.5 px-2 whitespace-nowrap">B{i + 1} ({c.id})</td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">{c.x.toFixed(2)}</td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">{c.y.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Official Cartouche */}
            <div className="mt-3 border-2 border-slate-800 grid grid-cols-2 md:grid-cols-4 text-[11px] divide-x divide-x-reverse divide-slate-400">
              <div className="p-2.5">
                <span className="text-[10px] text-slate-500 block">المشروع</span>
                <strong className="text-slate-900">{cartouche.projectTitle}</strong>
              </div>
              <div className="p-2.5">
                <span className="text-[10px] text-slate-500 block">المرجع والمساحة</span>
                <strong className="font-mono" dir="ltr">{cartouche.parcelRef} · {plan.parcel.parcelAreaM2.toFixed(2)} m²</strong>
              </div>
              <div className="p-2.5">
                <span className="text-[10px] text-slate-500 block">المقياس والورق</span>
                <strong className="font-mono" dir="ltr">1:{cartouche.scaleDenom} · {cartouche.paperSize} ({cartouche.orientation})</strong>
              </div>
              <div className="p-2.5">
                <span className="text-[10px] text-slate-500 block">المكتب / التاريخ</span>
                <strong>{cartouche.engineerName}</strong>
                <span className="block font-mono text-[10px] text-slate-500" dir="ltr">{cartouche.dateStr}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
