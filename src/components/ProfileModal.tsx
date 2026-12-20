import React from 'react';
import { X } from 'lucide-react';
import type { CrossSection, CubatureResult, ProfilePoint } from '../cad/model';

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
  initialView: 'long' | 'cross' | 'cubatures';
  longProfile: ProfilePoint[];
  crossSections: CrossSection[];
  cubatures: CubatureResult;
  slopePct: number;
}

export function ProfileModal({
  open,
  onClose,
  initialView,
  longProfile,
  crossSections,
  cubatures,
  slopePct,
}: ProfileModalProps) {
  const [view, setView] = React.useState<'long' | 'cross' | 'cubatures'>(initialView);

  React.useEffect(() => {
    setView(initialView);
  }, [initialView, open]);

  if (!open) return null;

  // Render SVG Longitudinal Profile
  const renderLongSvg = () => {
    if (longProfile.length < 2) {
      return <p className="text-xs text-slate-500 p-6 text-center">يرجى إضافة محور مشروع ونقاط طبوغرافية.</p>;
    }
    const W = 780;
    const H = 260;
    const padL = 54, padR = 24, padT = 24, padB = 40;
    const maxS = longProfile[longProfile.length - 1].station || 1;
    const allZ = longProfile.flatMap((p) => [p.tnZ, p.projectZ]);
    const minZ = Math.min(...allZ) - 0.35;
    const maxZ = Math.max(...allZ) + 0.35;
    const sx = (s: number) => padL + (s / maxS) * (W - padL - padR);
    const sy = (z: number) => H - padB - ((z - minZ) / (maxZ - minZ || 1)) * (H - padT - padB);

    const tnPath = longProfile.map((p, i) => `${i === 0 ? 'M' : 'L'} ${sx(p.station).toFixed(1)} ${sy(p.tnZ).toFixed(1)}`).join(' ');
    const prPath = longProfile.map((p, i) => `${i === 0 ? 'M' : 'L'} ${sx(p.station).toFixed(1)} ${sy(p.projectZ).toFixed(1)}`).join(' ');

    return (
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-white border border-slate-200 rounded-md">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const z = minZ + t * (maxZ - minZ);
          const y = sy(z);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#E2E8F0" strokeWidth={1} />
              <text x={padL - 8} y={y + 3} textAnchor="end" fontSize={10} fontFamily="IBM Plex Mono, monospace" fill="#64748B">
                {z.toFixed(2)}
              </text>
            </g>
          );
        })}
        <path d={tnPath} fill="none" stroke="#15803D" strokeWidth={2.2} />
        <path d={prPath} fill="none" stroke="#DC2626" strokeWidth={2} strokeDasharray="6 4" />
        {longProfile.map((p) => (
          <g key={p.station}>
            <line x1={sx(p.station)} y1={sy(p.tnZ)} x2={sx(p.station)} y2={H - padB} stroke="#CBD5E1" strokeWidth={0.7} strokeDasharray="2 3" />
            <circle cx={sx(p.station)} cy={sy(p.tnZ)} r={3} fill="#15803D" />
            <circle cx={sx(p.station)} cy={sy(p.projectZ)} r={2.5} fill="#DC2626" />
            <text x={sx(p.station)} y={H - 16} textAnchor="middle" fontSize={9.5} fontFamily="IBM Plex Mono, monospace" fill="#475569">
              {p.station.toFixed(1)}m
            </text>
          </g>
        ))}
      </svg>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-lg w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <h2 id="profile-modal-title" className="text-base font-semibold text-slate-900">
              المقاطع الطولية والعرضية وحسابات الحفر والردم
            </h2>
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              {(
                [
                  { id: 'long', label: 'Profil en long' },
                  { id: 'cross', label: 'Profils travers' },
                  { id: 'cubatures', label: 'Cubatures' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setView(t.id)}
                  className={`px-2.5 py-1 text-xs rounded whitespace-nowrap ${
                    view === t.id ? 'bg-white text-slate-900 font-medium shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded hover:bg-slate-100" aria-label="إغلاق">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50">
          {view === 'long' && (
            <>
              <div className="flex items-center gap-5 text-xs">
                <span className="flex items-center gap-1.5">
                  <span className="w-4 h-0.5 bg-emerald-700 inline-block" /> الأرض الطبيعية (TN)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-4 h-0.5 bg-red-600 inline-block border-t border-dashed border-red-600" /> خط المشروع (ميل {slopePct}%)
                </span>
              </div>
              {renderLongSvg()}
              <div className="border border-slate-200 rounded-md bg-white overflow-x-auto">
                <table className="w-full text-[11px] font-mono tabular-nums border-collapse" dir="ltr">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3 text-left">PK (m)</th>
                      <th className="py-2 px-3 text-right">TN (m)</th>
                      <th className="py-2 px-3 text-right">Projet (m)</th>
                      <th className="py-2 px-3 text-right">ΔZ (m)</th>
                      <th className="py-2 px-3 text-left">Type</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {longProfile.map((p) => (
                      <tr key={p.station}>
                        <td className="py-1.5 px-3">{p.station.toFixed(2)}</td>
                        <td className="py-1.5 px-3 text-right text-emerald-800">{p.tnZ.toFixed(3)}</td>
                        <td className="py-1.5 px-3 text-right text-red-700">{p.projectZ.toFixed(3)}</td>
                        <td className="py-1.5 px-3 text-right">{p.deltaZ >= 0 ? `+${p.deltaZ.toFixed(3)}` : p.deltaZ.toFixed(3)}</td>
                        <td className="py-1.5 px-3">{p.deltaZ >= 0 ? 'Remblai' : 'Déblai'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {view === 'cross' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {crossSections.map((sec, idx) => {
                const W = 320, H = 150, pad = 24;
                const minOff = sec.samples[0]?.offset ?? -2;
                const maxOff = sec.samples[sec.samples.length - 1]?.offset ?? 2;
                const zs = sec.samples.flatMap((s) => [s.tnZ, s.projectZ]);
                const minZ = Math.min(...zs) - 0.25;
                const maxZ = Math.max(...zs) + 0.25;
                const sx = (o: number) => pad + ((o - minOff) / (maxOff - minOff || 1)) * (W - pad * 2);
                const sy = (z: number) => H - pad - ((z - minZ) / (maxZ - minZ || 1)) * (H - pad * 2);
                const tnD = sec.samples.map((s, i) => `${i === 0 ? 'M' : 'L'} ${sx(s.offset).toFixed(1)} ${sy(s.tnZ).toFixed(1)}`).join(' ');
                const prD = sec.samples.map((s, i) => `${i === 0 ? 'M' : 'L'} ${sx(s.offset).toFixed(1)} ${sy(s.projectZ).toFixed(1)}`).join(' ');
                return (
                  <div key={sec.id} className="bg-white border border-slate-200 rounded-md p-3">
                    <div className="flex items-center justify-between text-xs mb-2">
                      <strong>مقطع P{idx + 1} · PK {sec.station.toFixed(2)} m</strong>
                      <span className="font-mono text-[11px] text-slate-500" dir="ltr">
                        D:{sec.cutAreaM2.toFixed(2)} m² | R:{sec.fillAreaM2.toFixed(2)} m²
                      </span>
                    </div>
                    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-slate-50/70 rounded">
                      <path d={tnD} fill="none" stroke="#15803D" strokeWidth={2} />
                      <path d={prD} fill="none" stroke="#DC2626" strokeWidth={1.8} strokeDasharray="4 3" />
                    </svg>
                  </div>
                );
              })}
            </div>
          )}

          {view === 'cubatures' && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-white border border-slate-200 rounded-md p-3.5">
                  <span className="text-xs text-slate-500">حجم الحفر (Déblai)</span>
                  <div className="text-2xl font-mono font-semibold text-red-700 mt-1 tabular-nums" dir="ltr">
                    {cubatures.cutVolumeM3.toFixed(2)} <span className="text-xs text-slate-400">m³</span>
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md p-3.5">
                  <span className="text-xs text-slate-500">حجم الردم (Remblai)</span>
                  <div className="text-2xl font-mono font-semibold text-emerald-700 mt-1 tabular-nums" dir="ltr">
                    {cubatures.fillVolumeM3.toFixed(2)} <span className="text-xs text-slate-400">m³</span>
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-md p-3.5">
                  <span className="text-xs text-slate-500">الصافي (Net)</span>
                  <div className="text-2xl font-mono font-semibold text-slate-900 mt-1 tabular-nums" dir="ltr">
                    {cubatures.netVolumeM3 >= 0 ? '+' : ''}{cubatures.netVolumeM3.toFixed(2)} <span className="text-xs text-slate-400">m³</span>
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-md bg-white overflow-x-auto">
                <table className="w-full text-xs font-mono tabular-nums border-collapse" dir="ltr">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3 text-left">Segment</th>
                      <th className="py-2 px-3 text-right">PK Start (m)</th>
                      <th className="py-2 px-3 text-right">PK End (m)</th>
                      <th className="py-2 px-3 text-right">Déblai (m³)</th>
                      <th className="py-2 px-3 text-right">Remblai (m³)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cubatures.gridBreakdown.map((row) => (
                      <tr key={row.label}>
                        <td className="py-2 px-3 font-medium">{row.label}</td>
                        <td className="py-2 px-3 text-right">{row.stationStart.toFixed(2)}</td>
                        <td className="py-2 px-3 text-right">{row.stationEnd.toFixed(2)}</td>
                        <td className="py-2 px-3 text-right text-red-700">{row.cutM3.toFixed(3)}</td>
                        <td className="py-2 px-3 text-right text-emerald-700">{row.fillM3.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
