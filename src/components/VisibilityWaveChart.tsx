// src/components/VisibilityWaveChart.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { Maximize2, Sparkles, X } from 'lucide-react';
import type { CelestialBodyState, HourlyVisibilityPoint } from '../lib/astronomy.ts';

interface VisibilityWaveChartProps {
  hourlyWave: HourlyVisibilityPoint[];
  skyClarityPct: number;
  bestWindowLabel: string;
  bodies: CelestialBodyState[];
  cloudCoverPct: number | null;
  moonIlluminationPct: number;
  triggerVariant?: 'card' | 'pill';
}

function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

export const VisibilityWaveChart: React.FC<VisibilityWaveChartProps> = ({
  hourlyWave,
  skyClarityPct,
  bestWindowLabel,
  bodies,
  cloudCoverPct,
  moonIlluminationPct,
  triggerVariant = 'card',
}) => {
  const [expanded, setExpanded] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [mode, setMode] = useState<'clarity' | 'object'>('clarity');

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const topBodies = useMemo(
    () => [...bodies].sort((a, b) => b.objectVisibilityPct - a.objectVisibilityPct).slice(0, 12),
    [bodies],
  );

  const slice = hourlyWave.slice(0, 14);
  const w = 260;
  const h = 68;
  const padX = 6;
  const padY = 8;

  const coords = slice.map((pt, idx) => {
    const val = mode === 'clarity' ? pt.skyClarityPct : pt.bestObjectVisibilityPct;
    return {
      x: padX + (idx / Math.max(1, slice.length - 1)) * (w - padX * 2),
      y: h - padY - (val / 100) * (h - padY * 2),
      val,
      pt,
    };
  });

  const linePath = buildSmoothPath(coords);
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x} ${h - padY} L ${coords[0].x} ${h - padY} Z`
      : '';

  let bestIdx = 0;
  let maxVal = -1;
  coords.forEach((c, idx) => {
    if (c.val > maxVal) {
      maxVal = c.val;
      bestIdx = idx;
    }
  });
  const bestX = coords[bestIdx]?.x ?? w * 0.5;
  const activePoint = hoverIdx !== null ? coords[hoverIdx] : coords[0];
  const displayPct = activePoint ? activePoint.val : skyClarityPct;

  return (
    <>
      {triggerVariant === 'pill' ? (
        <button
          onClick={() => setExpanded(true)}
          title="Open 24-hour astronomical visibility breakdown"
          className="flex items-center gap-1 rounded-lg border border-sky-400/25 bg-sky-500/10 px-2 py-1 text-[10px] font-medium text-sky-200 transition hover:bg-sky-500/20 shrink-0"
        >
          <span>24h Wave</span>
          <Maximize2 className="h-2.5 w-2.5" />
        </button>
      ) : (
        <div className="sky-panel rounded-2xl px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2 min-w-0">
              <span className="font-mono text-lg font-bold text-white tabular-nums">{displayPct}%</span>
              <span className="text-[11px] font-medium text-sky-300 truncate">
                {mode === 'clarity' ? 'Sky Clarity Wave' : 'Object Visibility'}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => setMode((m) => (m === 'clarity' ? 'object' : 'clarity'))}
                className="rounded-md bg-white/5 px-2 py-1 text-[10px] font-medium text-slate-300 hover:bg-white/10"
                title="Toggle Sky Clarity vs Object Visibility"
              >
                {mode === 'clarity' ? 'Clarity' : 'Object'}
              </button>
              <button
                onClick={() => setExpanded(true)}
                aria-label="Expand visibility analysis"
                className="flex h-7 w-7 items-center justify-center rounded-md bg-white/5 text-slate-300 transition hover:bg-white/15 hover:text-white"
              >
                <Maximize2 className="h-3 w-3" />
              </button>
            </div>
          </div>

        <div className="relative mt-1.5">
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="w-full overflow-visible"
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id="waveStrokeCompact" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#38bdf8" />
                <stop offset="55%" stopColor="#818cf8" />
                <stop offset="100%" stopColor="#a855f7" />
              </linearGradient>
              <linearGradient id="waveFillCompact" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#7c3aed" stopOpacity="0.0" />
              </linearGradient>
            </defs>

            <rect
              x={Math.max(padX, bestX - 14)}
              y={padY - 2}
              width={28}
              height={h - padY * 2 + 4}
              rx={5}
              fill="rgba(56, 189, 248, 0.1)"
              stroke="rgba(56, 189, 248, 0.28)"
              strokeWidth={0.75}
            />

            <line
              x1={padX}
              y1={h - padY}
              x2={w - padX}
              y2={h - padY}
              stroke="rgba(148, 163, 184, 0.16)"
              strokeWidth={1}
            />

            <path d={areaPath} fill="url(#waveFillCompact)" />
            <path d={linePath} fill="none" stroke="url(#waveStrokeCompact)" strokeWidth={2.2} strokeLinecap="round" />

            {coords.map((c, idx) => (
              <g key={c.pt.timeIso}>
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={hoverIdx === idx ? 3.5 : idx === bestIdx ? 2.5 : 0}
                  fill={hoverIdx === idx ? '#f8fafc' : '#38bdf8'}
                  stroke="#0b1022"
                  strokeWidth={1.2}
                />
                <rect
                  x={c.x - (w - padX * 2) / (coords.length * 2)}
                  y={0}
                  width={(w - padX * 2) / coords.length}
                  height={h}
                  fill="transparent"
                  className="cursor-crosshair"
                  onMouseEnter={() => setHoverIdx(idx)}
                />
              </g>
            ))}
          </svg>

            <div className="mt-0.5 flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
              <span>{activePoint ? activePoint.pt.hourLabel : 'Now'}</span>
              <span className="text-sky-300 truncate max-w-[160px]">
                {activePoint
                  ? `${activePoint.pt.cloudCoverPct}% cloud · ${activePoint.pt.bestTargetName}`
                  : bestWindowLabel}
              </span>
            </div>
          </div>
        </div>
      )}

      {expanded && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setExpanded(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/86 p-4"
        >
          <div className="sky-panel animate-view-enter w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl p-6">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h3 className="font-display text-xl font-semibold text-white">
                  24-Hour Astronomical Visibility Breakdown
                </h3>
                <p className="mt-1 text-xs text-slate-300">
                  Distinguishes general sky clarity (clouds, twilight darkness, rain risk, humidity) from specific celestial object visibility (target altitude, airmass extinction, and lunar glare).
                </p>
              </div>
              <button
                onClick={() => setExpanded(false)}
                aria-label="Close visibility modal"
                className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
              <div className="rounded-xl bg-slate-950/70 p-3 border border-white/10">
                <p className="text-slate-400">Current Sky Clarity</p>
                <p className="mt-1 font-mono text-xl font-semibold text-sky-300 tabular-nums">{skyClarityPct}%</p>
              </div>
              <div className="rounded-xl bg-slate-950/70 p-3 border border-white/10">
                <p className="text-slate-400">Cloud Cover</p>
                <p className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
                  {cloudCoverPct !== null ? `${cloudCoverPct}%` : '--'}
                </p>
              </div>
              <div className="rounded-xl bg-slate-950/70 p-3 border border-white/10">
                <p className="text-slate-400">Moon Illumination</p>
                <p className="mt-1 font-mono text-xl font-semibold text-violet-300 tabular-nums">
                  {moonIlluminationPct}%
                </p>
              </div>
              <div className="rounded-xl bg-slate-950/70 p-3 border border-white/10">
                <p className="text-slate-400">Optimal Window</p>
                <p className="mt-1 font-mono text-sm font-semibold text-emerald-300 tabular-nums">
                  {bestWindowLabel}
                </p>
              </div>
            </div>

            <div className="mt-5 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-2 pr-3 font-medium">Local Hour</th>
                    <th className="py-2 px-3 font-medium">Sky Clarity</th>
                    <th className="py-2 px-3 font-medium">Top Object</th>
                    <th className="py-2 px-3 font-medium">Object Score</th>
                    <th className="py-2 px-3 font-medium">Clouds</th>
                    <th className="py-2 pl-3 font-medium">Darkness State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                  {hourlyWave.slice(0, 16).map((row) => (
                    <tr key={row.timeIso} className="hover:bg-white/5">
                      <td className="py-2 pr-3 text-slate-200">{row.hourLabel}</td>
                      <td className="py-2 px-3 text-sky-300">{row.skyClarityPct}%</td>
                      <td className="py-2 px-3 font-sans text-slate-200">{row.bestTargetName}</td>
                      <td className="py-2 px-3 text-violet-300">{row.bestObjectVisibilityPct}%</td>
                      <td className="py-2 px-3 text-slate-300">{row.cloudCoverPct}%</td>
                      <td className="py-2 pl-3 font-sans text-slate-300">
                        {row.isAstronomicalDarkness
                          ? 'Astronomical Darkness'
                          : row.isNauticalTwilight
                            ? 'Twilight'
                            : 'Daylight'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-6">
              <h4 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sparkles className="h-4 w-4 text-sky-400" />
                Target-Specific Visibility Right Now
              </h4>
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {topBodies.map((b) => (
                    <div
                      key={b.id}
                      className="flex flex-col justify-between gap-1.5 rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-white">{b.name}</p>
                          <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                            Alt {b.altitudeDeg}° · {b.airmass ? `Airmass ${b.airmass}` : 'Below horizon'}
                          </p>
                        </div>
                        <span
                          className={`font-mono font-semibold tabular-nums shrink-0 ${
                            b.objectVisibilityPct >= 65
                              ? 'text-emerald-300'
                              : b.objectVisibilityPct >= 30
                                ? 'text-sky-300'
                                : 'text-slate-500'
                          }`}
                        >
                          {b.objectVisibilityPct}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t border-white/5 pt-1.5 text-[10.5px]">
                        <span
                          className={`font-medium ${
                            b.optics.method === 'Naked Eye'
                              ? 'text-emerald-300'
                              : b.optics.method === 'Binoculars'
                                ? 'text-sky-300'
                                : 'text-violet-300'
                          }`}
                        >
                          {b.optics.method}
                        </span>
                        <span className="font-mono text-slate-300 truncate">{b.optics.minTelescopeZoom}</span>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
