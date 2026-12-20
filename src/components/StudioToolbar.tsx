import React from 'react';
import {
  Activity,
  Bot,
  Box,
  Calculator,
  Columns2,
  Compass,
  Copy,
  FileSpreadsheet,
  GitBranch,
  Grid2x2,
  Layers,
  LayoutTemplate,
  Magnet,
  MapPin,
  MousePointer2,
  Mountain,
  PaintBucket,
  PenTool,
  Printer,
  Redo2,
  Scissors,
  Sparkles,
  Spline,
  Table2,
  TrendingUp,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-react';
import type { ActiveToolId, ToolTab } from '../cad/model';

interface ToolButtonDef {
  id: ActiveToolId;
  label: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TAB_TOOLS: Record<ToolTab, ToolButtonDef[]> = {
  autocad: [
    { id: 'select', label: 'تحديد', shortcut: 'V', icon: MousePointer2 },
    { id: 'polyline', label: 'Polyline', shortcut: 'P', icon: PenTool },
    { id: 'offset', label: 'Offset', shortcut: 'O', icon: Copy },
    { id: 'trim_extend', label: 'Trim/Ext', shortcut: 'T', icon: Scissors },
    { id: 'osnap', label: 'OSNAP', shortcut: 'S', icon: Magnet },
    { id: 'layers', label: 'الطبقات', shortcut: 'L', icon: Layers },
    { id: 'hatch', label: 'تهشير', shortcut: 'H', icon: PaintBucket },
    { id: 'block', label: 'الرموز', shortcut: 'B', icon: Box },
  ],
  covadis: [
    { id: 'points_io', label: 'استيراد XYZ', icon: Upload },
    { id: 'tin', label: 'MNT / TIN', icon: Mountain },
    { id: 'contours', label: 'منحنيات التسوية', icon: Spline },
    { id: 'profile_long', label: 'Profil en long', icon: TrendingUp },
    { id: 'profile_cross', label: 'Profils travers', icon: Columns2 },
    { id: 'cubatures', label: 'Cubatures', icon: Calculator },
    { id: 'vrd', label: 'شبكات VRD', icon: GitBranch },
  ],
  topogen: [
    { id: 'coord_transform', label: 'تحويل Lambert', icon: Compass },
    { id: 'topometric', label: 'حسابات طوبومترية', icon: Activity },
    { id: 'parcel_division', label: 'تجزئة القطع', icon: Grid2x2 },
    { id: 'coord_table', label: 'جدول المساحة', icon: Table2 },
    { id: 'habillage', label: 'Habillage', icon: MapPin },
    { id: 'layout_export', label: 'طباعة / LandXML', icon: Printer },
  ],
  ai: [
    { id: 'ai_copilot', label: 'المساعد الذكي', icon: Bot },
    { id: 'ai_cleanup', label: 'تنظيف تلقائي', icon: Wand2 },
    { id: 'ai_optimizer', label: 'موازنة الحفر', icon: Sparkles },
    { id: 'ai_division', label: 'تجزئة ذكية', icon: Grid2x2 },
    { id: 'ai_habillage', label: 'تنسيق الإخراج', icon: LayoutTemplate },
  ],
  parcel: [
    { id: 'select', label: 'مخطط T31416/36', icon: FileSpreadsheet },
  ],
  dxf: [
    { id: 'select', label: 'منصة إنشاء وتحرير DXF', icon: FileSpreadsheet },
  ],
};

interface StudioToolbarProps {
  activeTab: ToolTab;
  onTabChange: (tab: ToolTab) => void;
  activeTool: ActiveToolId;
  onToolSelect: (tool: ActiveToolId) => void;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  onUndo: () => void;
  onRedo: () => void;
  osnapEnabled: boolean;
  onToggleOsnap: () => void;
}

export function StudioToolbar({
  activeTab,
  onTabChange,
  activeTool,
  onToolSelect,
  canUndo,
  canRedo,
  undoCount,
  redoCount,
  onUndo,
  onRedo,
  osnapEnabled,
  onToggleOsnap,
}: StudioToolbarProps) {
  const tabs: { id: ToolTab; label: string }[] = [
    { id: 'parcel', label: 'القطعة A' },
    { id: 'dxf', label: 'استوديو DXF' },
    { id: 'autocad', label: 'AutoCAD' },
    { id: 'covadis', label: 'Covadis' },
    { id: 'topogen', label: 'Topogen' },
    { id: 'ai', label: 'AI Agent' },
  ];

  const tools = TAB_TOOLS[activeTab];

  return (
    <div className="shrink-0 bg-white border-b border-slate-200 px-3 lg:px-5 py-1.5 flex flex-col gap-1.5">
      {/* Row 1: Suite Tabs + Undo/Redo/OSNAP */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md overflow-x-auto max-w-full"
          role="tablist"
          aria-label="مجموعات الأدوات الهندسية"
        >
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  onTabChange(t.id);
                  if (t.id !== 'parcel' && t.id !== 'dxf' && TAB_TOOLS[t.id].length > 0) {
                    onToolSelect(TAB_TOOLS[t.id][0].id);
                  } else {
                    onToolSelect('select');
                  }
                }}
                className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  active
                    ? t.id === 'ai'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : t.id === 'dxf'
                      ? 'bg-blue-700 text-white shadow-xs'
                      : 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleOsnap}
            aria-pressed={osnapEnabled}
            title="تفعيل/تعطيل الالتقاط الدقيق (OSNAP - S)"
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border whitespace-nowrap transition-colors ${
              osnapEnabled
                ? 'bg-blue-50 border-blue-300 text-blue-800'
                : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            OSNAP
          </button>

          <div className="w-px h-4 bg-slate-200" aria-hidden="true" />

          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="تراجع (Ctrl+Z)"
            aria-label="تراجع"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Undo2 className="w-3.5 h-3.5" />
            {undoCount > 0 && <span className="font-mono tabular-nums">{undoCount}</span>}
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="إعادة (Ctrl+Y)"
            aria-label="إعادة"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Redo2 className="w-3.5 h-3.5" />
            {redoCount > 0 && <span className="font-mono tabular-nums">{redoCount}</span>}
          </button>
        </div>
      </div>

      {/* Row 2: Active Suite Tool Buttons */}
      {activeTab !== 'parcel' && activeTab !== 'dxf' && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {tools.map((tool) => {
            const Icon = tool.icon;
            const isActive = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onToolSelect(tool.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded border whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  isActive
                    ? 'bg-blue-50 border-blue-500 text-blue-900 font-medium'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tool.label}</span>
                {tool.shortcut && (
                  <kbd className="text-[10px] font-mono text-slate-400 bg-slate-100 px-1 rounded" dir="ltr">
                    {tool.shortcut}
                  </kbd>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
