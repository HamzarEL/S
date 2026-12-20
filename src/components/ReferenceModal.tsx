import React from 'react';
import { X } from 'lucide-react';
import { PROJECT_META } from '../cad/data';

interface ReferenceModalProps {
  open: boolean;
  onClose: () => void;
}

export function ReferenceModal({ open, onClose }: ReferenceModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ref-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-lg w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <div>
            <h2 id="ref-modal-title" className="text-base font-semibold text-slate-900">
              الوثائق المرجعية الأصلية — {PROJECT_META.parcelTitle}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono" dir="ltr">
              {PROJECT_META.sourcePath}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-md text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
            aria-label="إغلاق نافذة المراجع"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-5 overflow-y-auto bg-slate-50">
          <figure className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <img
              src={PROJECT_META.sketchImage}
              alt="الرسم اليدوي الأصلي مع الدائرة الحمراء ونقطة البداية A"
              className="w-full h-72 object-contain bg-slate-100"
              referrerPolicy="no-referrer"
            />
            <figcaption className="px-3 py-2 text-xs text-slate-600 border-t border-slate-100">
              الرسم الميداني الأصلي — النقطة A (أعلى اليسار) والضلع المحاط بالدائرة الحمراء.
            </figcaption>
          </figure>

          <figure className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <img
              src={PROJECT_META.topoImage}
              alt="جدول الإحداثيات الطبوغرافية الأصلي Topo.tpg"
              className="w-full h-72 object-contain bg-slate-100"
              referrerPolicy="no-referrer"
            />
            <figcaption className="px-3 py-2 text-xs text-slate-600 border-t border-slate-100">
              جدول الإحداثيات المرجعي — البورنات B1841..B1840 والمحطات ST87..ST86.
            </figcaption>
          </figure>
        </div>
      </div>
    </div>
  );
}
