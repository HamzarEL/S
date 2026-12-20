import React from 'react';
import { AlertTriangle, Check, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { AiActionPlan, AiDiffSummary } from '../cad/model';

interface AiDiffModalProps {
  plan: AiActionPlan | null;
  diff: AiDiffSummary | null;
  onApply: () => void;
  onCancel: () => void;
}

export function AiDiffModal({ plan, diff, onApply, onCancel }: AiDiffModalProps) {
  if (!plan || !diff) return null;

  const hasChanges = diff.entries.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-diff-title"
      onClick={onCancel}
    >
      <div
        className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl max-h-[86vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 id="ai-diff-title" className="text-base font-semibold text-slate-900">
              معاينة التغييرات — {plan.title}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{plan.summary}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded text-slate-500 hover:bg-slate-100"
            aria-label="إغلاق المعاينة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Summary counts */}
          <div className="flex flex-wrap items-center gap-4 text-xs border-b border-slate-100 pb-3">
            <span className="text-emerald-700 font-medium">
              إضافة: <strong className="font-mono tabular-nums">{diff.addedIds.length}</strong>
            </span>
            <span className="text-amber-800 font-medium">
              تعديل: <strong className="font-mono tabular-nums">{diff.updatedIds.length}</strong>
            </span>
            <span className="text-red-700 font-medium">
              حذف: <strong className="font-mono tabular-nums">{diff.deletedIds.length}</strong>
            </span>
          </div>

          {/* Validation warnings / errors */}
          {plan.validationErrors.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-md p-3 text-xs text-red-800 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                عمليات مرفوضة أثناء التحقق الهندسي:
              </div>
              <ul className="list-disc pr-5 space-y-0.5">
                {plan.validationErrors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {plan.validationWarnings.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-xs text-amber-900 space-y-1">
              <ul className="list-disc pr-5 space-y-0.5">
                {plan.validationWarnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Detailed Diff List */}
          {hasChanges ? (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-md overflow-hidden">
              {diff.entries.map((entry, idx) => {
                const style =
                  entry.kind === 'add'
                    ? 'bg-emerald-50/70 text-emerald-900'
                    : entry.kind === 'delete'
                    ? 'bg-red-50/70 text-red-900'
                    : entry.kind === 'update'
                    ? 'bg-amber-50/60 text-amber-950'
                    : 'bg-blue-50/60 text-blue-950';
                const Icon =
                  entry.kind === 'add' ? Plus : entry.kind === 'delete' ? Trash2 : RefreshCw;
                return (
                  <div key={`${entry.targetId}-${idx}`} className={`px-3 py-2.5 flex items-start gap-2.5 text-xs ${style}`}>
                    <Icon className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold flex items-center justify-between gap-2">
                        <span className="truncate">{entry.label}</span>
                        <span className="font-mono text-[10px] opacity-70" dir="ltr">
                          {entry.targetId}
                        </span>
                      </div>
                      <p className="text-[11px] opacity-85 mt-0.5">{entry.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500 text-center py-6">
              لا توجد تعديلات مطلوبة لتطبيقها على المخطط الحالي.
            </p>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <p className="text-[11px] text-slate-500">
            يُسجَّل كل تطبيق كخطوة واحدة قابلة للتراجع بضغطة زر (Undo).
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={onApply}
              disabled={!hasChanges}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40"
            >
              <Check className="w-3.5 h-3.5" />
              تطبيق التعديلات
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
