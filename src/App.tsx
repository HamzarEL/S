import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Image as ImageIcon } from 'lucide-react';
import { DEFAULT_INTERIOR, DEFAULT_RED_WALL, PROJECT_META } from './cad/data';
import { generateCSV, triggerDownload } from './cad/export';
import { computeEngineeringPlan } from './cad/geometry';
import { buildAiDiffPreview } from './cad/aiBridge';
import { createHistory, pushHistory, redoHistory, undoHistory } from './cad/history';
import { createSeedProject } from './cad/seedProject';
import {
  BLOCK_CATALOG,
  computePolylineLength,
  createOffsetEntity,
  extendLineEntity,
  trimLineEntity,
} from './cad/tools/autocad';
import {
  computeCrossSections,
  computeCubatures,
  computeLongProfile,
} from './cad/tools/covadis';
import type {
  ActiveToolId,
  AiActionPlan,
  BlockSymbolType,
  CadBlock,
  CadLine,
  CadPoint,
  CadPolygon,
  CadPolyline,
  CadProject,
  CartoucheConfig,
  HatchPatternId,
  ToolTab,
  Vec2,
} from './cad/model';
import type { AnchorId, InteriorParams, RedWallParams, ViewMode } from './cad/types';
import { CadCanvas, type AiHighlight } from './components/CadCanvas';
import { InspectorPanel } from './components/InspectorPanel';
import { ReferenceModal } from './components/ReferenceModal';
import { StudioToolbar } from './components/StudioToolbar';
import { ToolDrawer } from './components/ToolDrawer';
import { AiDiffModal } from './components/AiDiffModal';
import { ProfileModal } from './components/ProfileModal';
import { PrintLayoutModal } from './components/PrintLayoutModal';
import { DxfStudioPanel } from './components/DxfStudioPanel';
import { DEFAULT_DXF_OPTIONS, buildProjectDXF } from './cad/dxfEngine';

function pointInPolygon(pt: Vec2, verts: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const xi = verts[i].x;
    const yi = verts[i].y;
    const xj = verts[j].x;
    const yj = verts[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export default function App() {
  // Turn 1 parcel & red-wall solver state
  const [anchorId, setAnchorId] = useState<AnchorId>('B1841');
  const [viewMode, setViewMode] = useState<ViewMode>('local');
  const [redWall, setRedWall] = useState<RedWallParams>(DEFAULT_RED_WALL);
  const [interior, setInterior] = useState<InteriorParams>(DEFAULT_INTERIOR);
  const [selectedVertexId, setSelectedVertexId] = useState<string | null>(null);
  const [showReferences, setShowReferences] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Turn 2 unified project state with Undo/Redo history
  const [history, setHistory] = useState(() => createHistory(createSeedProject()));
  const project = history.present;

  // Navigation & active engineering tool state
  const [activeTab, setActiveTab] = useState<ToolTab>('parcel');
  const [activeTool, setActiveTool] = useState<ActiveToolId>('select');
  const [offsetDistM, setOffsetDistM] = useState(0.5);
  const [selectedHatch, setSelectedHatch] = useState<HatchPatternId>('building');
  const [selectedBlock, setSelectedBlock] = useState<BlockSymbolType>('tree');
  const [trimMode, setTrimMode] = useState<'trim' | 'extend'>('trim');
  const [draftPolyline, setDraftPolyline] = useState<Vec2[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Modals
  const [pendingAiPlan, setPendingAiPlan] = useState<AiActionPlan | null>(null);
  const [profileModal, setProfileModal] = useState<{
    open: boolean;
    view: 'long' | 'cross' | 'cubatures';
  }>({ open: false, view: 'long' });
  const [printModalOpen, setPrintModalOpen] = useState(false);

  const plan = useMemo(
    () => computeEngineeringPlan(anchorId, redWall, interior),
    [anchorId, redWall, interior]
  );

  const mutateProject = useCallback(
    (updater: (prev: CadProject) => CadProject, label: string) => {
      setHistory((prev) => {
        const next = updater(prev.present);
        if (next === prev.present) return prev;
        return pushHistory(prev, next, label);
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const undone = undoHistory(prev);
      setStatusMessage(`تم التراجع عن: ${prev.past[prev.past.length - 1].label}`);
      return undone;
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const redone = redoHistory(prev);
      setStatusMessage(`تمت إعادة: ${prev.future[0].label}`);
      return redone;
    });
  }, []);

  const handleToggleOsnap = useCallback(() => {
    mutateProject(
      (prev) => ({
        ...prev,
        settings: { ...prev.settings, osnapEnabled: !prev.settings.osnapEnabled },
      }),
      'تبديل OSNAP'
    );
  }, [mutateProject]);

  // Derived Covadis computations
  const axisEntity = useMemo(
    () =>
      project.entities.find(
        (e): e is CadPolyline => e.kind === 'polyline' && !!e.isAxis
      ),
    [project.entities]
  );
  const tnPoints = useMemo(
    () => project.entities.filter((e): e is CadPoint => e.kind === 'point'),
    [project.entities]
  );

  const longProfile = useMemo(
    () =>
      axisEntity
        ? computeLongProfile(
            axisEntity.vertices,
            tnPoints,
            project.tin,
            1.0,
            project.settings.projectSlopePct,
            project.settings.projectGradeStartZ,
            project.settings.projectElevationOffset
          )
        : [],
    [axisEntity, tnPoints, project.tin, project.settings]
  );

  const crossSections = useMemo(
    () =>
      axisEntity
        ? computeCrossSections(
            axisEntity.vertices,
            tnPoints,
            project.tin,
            project.settings.crossSectionSpacingM,
            project.settings.crossSectionWidthM,
            project.settings.projectSlopePct,
            project.settings.projectGradeStartZ,
            project.settings.projectElevationOffset
          )
        : [],
    [axisEntity, tnPoints, project.tin, project.settings]
  );

  const cubatures = useMemo(() => computeCubatures(crossSections), [crossSections]);

  // AI Diff Preview
  const pendingDiff = useMemo(
    () => (pendingAiPlan ? buildAiDiffPreview(project, pendingAiPlan.actions) : null),
    [pendingAiPlan, project]
  );

  const aiHighlight: AiHighlight | null = useMemo(() => {
    if (!pendingDiff) return null;
    return {
      addedIds: pendingDiff.addedIds,
      updatedIds: pendingDiff.updatedIds,
      deletedIds: pendingDiff.deletedIds,
    };
  }, [pendingDiff]);

  const handleApplyAiPlan = useCallback(() => {
    if (!pendingAiPlan || !pendingDiff) return;
    mutateProject(() => pendingDiff.nextProject, `AI: ${pendingAiPlan.title}`);
    setStatusMessage(`تم تطبيق خطة: ${pendingAiPlan.title}`);
    setPendingAiPlan(null);
  }, [pendingAiPlan, pendingDiff, mutateProject]);

  // Finish draft polyline (Tool 1)
  const handleFinishPolyline = useCallback(
    (closed: boolean) => {
      if (draftPolyline.length < (closed ? 3 : 2)) return;
      const pts = [...draftPolyline];
      const id = closed ? `poly_${Date.now()}` : `pl_${Date.now()}`;
      mutateProject((prev) => {
        const layerId =
          prev.layers.find((l) => l.id === prev.settings.activeLayerId && !l.locked)?.id ??
          'layer_draw';
        const entity = closed
          ? ({
              id,
              kind: 'polygon',
              layerId,
              name: `مضلع (${pts.length} أضلاع)`,
              vertices: pts,
              hatch: 'none',
            } satisfies CadPolygon)
          : ({
              id,
              kind: 'polyline',
              layerId,
              name: `مسار (${computePolylineLength(pts).toFixed(2)} m)`,
              vertices: pts,
              closed: false,
            } satisfies CadPolyline);
        return { ...prev, entities: [...prev.entities, entity] };
      }, closed ? 'رسم مضلع مغلق' : 'رسم Polyline');
      setDraftPolyline([]);
      setStatusMessage(
        closed
          ? 'تم إنشاء المضلع المغلق بنجاح.'
          : `تم حفظ الخط المتعدد بطول ${computePolylineLength(pts).toFixed(2)} m.`
      );
    },
    [draftPolyline, mutateProject]
  );

  // Interactive canvas clicks for AutoCAD tools
  const handleCanvasClickPoint = useCallback(
    (pt: Vec2, hitEntityId?: string) => {
      if (activeTool === 'polyline') {
        setDraftPolyline((prev) => [...prev, pt]);
        return;
      }

      if (activeTool === 'block') {
        const meta = BLOCK_CATALOG.find((b) => b.id === selectedBlock);
        const layerId = meta?.defaultLayer ?? project.settings.activeLayerId;
        const newBlock: CadBlock = {
          id: `blk_${selectedBlock}_${Date.now()}`,
          kind: 'block',
          layerId,
          name: meta?.label ?? selectedBlock,
          symbol: selectedBlock,
          position: pt,
          rotationDeg: 0,
          scale: 1,
        };
        mutateProject(
          (prev) => ({ ...prev, entities: [...prev.entities, newBlock] }),
          `إدراج ${meta?.label ?? selectedBlock}`
        );
        setStatusMessage(`تم إدراج رمز «${meta?.label ?? selectedBlock}».`);
        return;
      }

      if (activeTool === 'hatch') {
        // Use hitEntityId if available, otherwise find innermost polygon containing pt
        let targetPoly = hitEntityId
          ? project.entities.find(
              (e): e is CadPolygon => e.kind === 'polygon' && e.id === hitEntityId
            )
          : undefined;
        if (!targetPoly) {
          const candidates = project.entities.filter(
            (e): e is CadPolygon => e.kind === 'polygon' && pointInPolygon(pt, e.vertices)
          );
          targetPoly = candidates.find((c) => !c.isParcel) ?? candidates[0];
        }
        if (!targetPoly) {
          setStatusMessage('انقر داخل مضلع مغلق أو حدود القطعة لتطبيق التهشير.');
          return;
        }
        const targetId = targetPoly.id;
        mutateProject(
          (prev) => ({
            ...prev,
            entities: prev.entities.map((e) =>
              e.id === targetId && e.kind === 'polygon' ? { ...e, hatch: selectedHatch } : e
            ),
          }),
          `تطبيق تهشير ${selectedHatch}`
        );
        setStatusMessage(`تم تطبيق نمط التهشير على «${targetPoly.name ?? targetPoly.id}».`);
        return;
      }

      if (activeTool === 'offset') {
        let target = hitEntityId
          ? project.entities.find((e) => e.id === hitEntityId)
          : undefined;
        if (!target) {
          target = project.entities.find(
            (e) =>
              (e.kind === 'polygon' && pointInPolygon(pt, e.vertices)) ||
              (e.kind === 'polyline' && e.isAxis)
          );
        }
        if (!target) {
          setStatusMessage('انقر على خط أو مضلع لإنشاء نسخة موازية (Offset).');
          return;
        }
        const offsetEnt = createOffsetEntity(target, offsetDistM, `off_${Date.now()}`);
        if (!offsetEnt) {
          setStatusMessage('هذا العنصر لا يدعم الإزاحة الموازية.');
          return;
        }
        mutateProject(
          (prev) => ({ ...prev, entities: [...prev.entities, offsetEnt] }),
          `إزاحة موازية ${offsetDistM} m`
        );
        setStatusMessage(`تم إنشاء نسخة موازية بمسافة ${offsetDistM} m.`);
        return;
      }

      if (activeTool === 'trim_extend') {
        const targetLine = hitEntityId
          ? project.entities.find(
              (e): e is CadLine => e.kind === 'line' && e.id === hitEntityId
            )
          : undefined;
        if (!targetLine) {
          setStatusMessage('انقر قرب طرف خط مرسوم للقص أو التمديد حتى أقرب تقاطع.');
          return;
        }
        const updated =
          trimMode === 'trim'
            ? trimLineEntity(targetLine, pt, project.entities)
            : extendLineEntity(targetLine, pt, project.entities);
        if (!updated) {
          setStatusMessage('لم يتم العثور على تقاطع صالح على امتداد هذا الخط.');
          return;
        }
        mutateProject(
          (prev) => ({
            ...prev,
            entities: prev.entities.map((e) => (e.id === updated.id ? updated : e)),
          }),
          trimMode === 'trim' ? 'قص خط (Trim)' : 'تمديد خط (Extend)'
        );
        setStatusMessage(
          trimMode === 'trim' ? 'تم قص الخط عند أول تقاطع.' : 'تم تمديد الخط حتى أول تقاطع.'
        );
      }
    },
    [
      activeTool,
      selectedBlock,
      selectedHatch,
      offsetDistM,
      trimMode,
      project.entities,
      project.settings.activeLayerId,
      mutateProject,
    ]
  );

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) {
          e.preventDefault();
          handleRedo();
        } else {
          e.preventDefault();
          handleUndo();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (e.key === 'Escape') {
        if (pendingAiPlan) setPendingAiPlan(null);
        else if (profileModal.open) setProfileModal((p) => ({ ...p, open: false }));
        else if (printModalOpen) setPrintModalOpen(false);
        else if (showReferences) setShowReferences(false);
        else if (draftPolyline.length > 0) {
          setDraftPolyline([]);
          setStatusMessage('تم إلغاء الرسم الحالي.');
        }
        return;
      }

      if (inInput) return;

      if (e.key === 'Enter' && activeTool === 'polyline' && draftPolyline.length >= 2) {
        e.preventDefault();
        handleFinishPolyline(false);
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'v') {
        setActiveTab('autocad');
        setActiveTool('select');
      } else if (key === 'p') {
        setActiveTab('autocad');
        setActiveTool('polyline');
      } else if (key === 'o') {
        setActiveTab('autocad');
        setActiveTool('offset');
      } else if (key === 't') {
        setActiveTab('autocad');
        setActiveTool('trim_extend');
      } else if (key === 's') {
        handleToggleOsnap();
      } else if (key === 'l') {
        setActiveTab('autocad');
        setActiveTool('layers');
      } else if (key === 'h') {
        setActiveTab('autocad');
        setActiveTool('hatch');
      } else if (key === 'b') {
        setActiveTab('autocad');
        setActiveTool('block');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTool,
    draftPolyline.length,
    handleFinishPolyline,
    handleRedo,
    handleToggleOsnap,
    handleUndo,
    pendingAiPlan,
    printModalOpen,
    profileModal.open,
    showReferences,
  ]);

  const handleExportDXF = () => {
    const content = buildProjectDXF(project, plan, DEFAULT_DXF_OPTIONS);
    triggerDownload(content, 'T31416-36_studio_R2000.dxf', 'application/dxf');
    setStatusMessage('تم تصدير ملف DXF كامل (R2000 مع الطبقات والبلوكات).');
  };

  const handleExportCSV = () => {
    const content = generateCSV(plan);
    triggerDownload(content, 'T31416-36_coordinates.csv', 'text/csv;charset=utf-8');
  };

  const handleExportSVG = () => {
    const el = svgRef.current;
    if (!el) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(el);
    triggerDownload(source, 'T31416-36_plan.svg', 'image/svg+xml;charset=utf-8');
  };

  const handleResetAll = () => {
    setAnchorId('B1841');
    setRedWall(DEFAULT_RED_WALL);
    setInterior(DEFAULT_INTERIOR);
    setSelectedVertexId(null);
  };

  const handleCartoucheChange = useCallback(
    (patch: Partial<CartoucheConfig>) => {
      mutateProject(
        (prev) => ({ ...prev, cartouche: { ...prev.cartouche, ...patch } }),
        'تعديل Cartouche'
      );
    },
    [mutateProject]
  );

  const handleToolSelect = useCallback((tool: ActiveToolId) => {
    setActiveTool(tool);
    setStatusMessage(null);
    if (tool !== 'polyline') {
      setDraftPolyline([]);
    }
  }, []);

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Minimal single-row 3-zone header */}
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-8 print:hidden">
        <a
          href="#top"
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          مخطط {PROJECT_META.parcelTitle}
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm text-slate-600">
          <button
            type="button"
            onClick={() => setViewMode('local')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
              viewMode === 'local'
                ? 'text-slate-900 font-semibold border-b-2 border-blue-700'
                : 'hover:text-slate-900'
            }`}
          >
            مخطط محلي
          </button>
          <button
            type="button"
            onClick={() => setViewMode('lambert')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
              viewMode === 'lambert'
                ? 'text-slate-900 font-semibold border-b-2 border-blue-700'
                : 'hover:text-slate-900'
            }`}
          >
            إسقاط لامبير
          </button>
          <button
            type="button"
            onClick={() => setViewMode('context')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
              viewMode === 'context'
                ? 'text-slate-900 font-semibold border-b-2 border-blue-700'
                : 'hover:text-slate-900'
            }`}
          >
            محطات الرفع
          </button>
          <button
            type="button"
            onClick={() => setShowReferences(true)}
            className="whitespace-nowrap shrink-0 pb-0.5 hover:text-slate-900 transition-colors"
          >
            الصور الأصلية
          </button>
        </nav>

        <button
          type="button"
          onClick={handleExportDXF}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          <Download className="w-3.5 h-3.5" />
          تصدير DXF
        </button>
      </header>

      {/* Modular 25-tool Engineering Suite Toolbar */}
      <div className="print:hidden">
        <StudioToolbar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          activeTool={activeTool}
          onToolSelect={handleToolSelect}
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          undoCount={history.past.length}
          redoCount={history.future.length}
          onUndo={handleUndo}
          onRedo={handleRedo}
          osnapEnabled={project.settings.osnapEnabled}
          onToggleOsnap={handleToggleOsnap}
        />
      </div>

      {/* Workspace metrics & utility bar */}
      <div className="shrink-0 bg-[#F8FAFC] border-b border-slate-200 px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
          <span>
            الأبعاد:{' '}
            <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
              {plan.parcel.sideLengths.top.toFixed(2)} × {plan.parcel.sideLengths.left.toFixed(2)} m
            </strong>
          </span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span>
            المساحة الكلية:{' '}
            <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
              {plan.parcel.parcelAreaM2.toFixed(2)} m²
            </strong>
          </span>
          <span aria-hidden="true" className="text-slate-300 hidden sm:inline">
            ·
          </span>
          <span className="hidden sm:inline">
            البداية A:{' '}
            <strong className="font-mono tabular-nums text-amber-800" dir="ltr">
              {anchorId}
            </strong>
          </span>
          <span aria-hidden="true" className="text-slate-300 hidden md:inline">
            ·
          </span>
          <span className="hidden md:inline">
            الضلع الدائري:{' '}
            <strong className="font-mono tabular-nums text-red-700" dir="ltr">
              {plan.redWallRawSumCm.toFixed(0)} / {plan.redWallTargetCm.toFixed(1)} cm
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Mobile view mode switcher */}
          <div className="flex md:hidden items-center gap-1 p-0.5 bg-slate-200/70 rounded">
            {(
              [
                { id: 'local', label: 'محلي' },
                { id: 'lambert', label: 'لامبير' },
                { id: 'context', label: 'ST' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setViewMode(m.id)}
                className={`px-2 py-1 text-[11px] rounded whitespace-nowrap ${
                  viewMode === m.id ? 'bg-white text-slate-900 font-medium shadow-xs' : 'text-slate-600'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded whitespace-nowrap transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={handleExportSVG}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded whitespace-nowrap transition-colors"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            SVG
          </button>
          <button
            type="button"
            onClick={() => setShowReferences(true)}
            className="md:hidden inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded whitespace-nowrap"
          >
            المراجع
          </button>
        </div>
      </div>

      {/* Main Drafting Split Layout */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row print:hidden">
        <CadCanvas
          plan={plan}
          viewMode={viewMode}
          interior={interior}
          selectedVertexId={selectedVertexId}
          onSelectVertex={setSelectedVertexId}
          svgRef={svgRef}
          project={project}
          activeTool={activeTab === 'parcel' ? 'select' : activeTool}
          showProjectOverlay={activeTab !== 'parcel'}
          draftPolyline={draftPolyline}
          onCanvasClickPoint={activeTab === 'parcel' ? undefined : handleCanvasClickPoint}
          aiHighlight={aiHighlight}
        />

        {activeTab === 'parcel' ? (
          <InspectorPanel
            plan={plan}
            anchorId={anchorId}
            onAnchorChange={setAnchorId}
            redWall={redWall}
            onRedWallChange={(patch) => setRedWall((prev) => ({ ...prev, ...patch }))}
            interior={interior}
            onInteriorChange={(patch) => setInterior((prev) => ({ ...prev, ...patch }))}
            onResetAll={handleResetAll}
            selectedVertexId={selectedVertexId}
            onSelectVertex={setSelectedVertexId}
          />
        ) : activeTab === 'dxf' ? (
          <DxfStudioPanel
            project={project}
            plan={plan}
            onMutateProject={mutateProject}
            onStatusMessage={setStatusMessage}
          />
        ) : (
          <ToolDrawer
            activeTool={activeTool}
            project={project}
            plan={plan}
            onMutateProject={mutateProject}
            onProposeAiPlan={setPendingAiPlan}
            onOpenProfileModal={(view) => setProfileModal({ open: true, view })}
            onOpenPrintModal={() => setPrintModalOpen(true)}
            offsetDistM={offsetDistM}
            onOffsetDistChange={setOffsetDistM}
            selectedHatch={selectedHatch}
            onSelectedHatchChange={setSelectedHatch}
            selectedBlock={selectedBlock}
            onSelectedBlockChange={setSelectedBlock}
            trimMode={trimMode}
            onTrimModeChange={setTrimMode}
            draftPolylineCount={draftPolyline.length}
            draftPolylineLength={computePolylineLength(draftPolyline)}
            onFinishPolyline={handleFinishPolyline}
            onCancelPolyline={() => {
              setDraftPolyline([]);
              setStatusMessage('تم إلغاء المسار الحالي.');
            }}
            statusMessage={statusMessage}
          />
        )}
      </main>

      <ReferenceModal open={showReferences} onClose={() => setShowReferences(false)} />

      <AiDiffModal
        plan={pendingAiPlan}
        diff={pendingDiff}
        onApply={handleApplyAiPlan}
        onCancel={() => setPendingAiPlan(null)}
      />

      <ProfileModal
        open={profileModal.open}
        onClose={() => setProfileModal((p) => ({ ...p, open: false }))}
        initialView={profileModal.view}
        longProfile={longProfile}
        crossSections={crossSections}
        cubatures={cubatures}
        slopePct={project.settings.projectSlopePct}
      />

      <PrintLayoutModal
        open={printModalOpen}
        onClose={() => setPrintModalOpen(false)}
        project={project}
        plan={plan}
        onCartoucheChange={handleCartoucheChange}
      />
    </div>
  );
}

