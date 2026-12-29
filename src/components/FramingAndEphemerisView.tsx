// src/components/FramingAndEphemerisView.tsx
// Session Framing, Mosaic Grid, 24-hour Altitude & Meridian Transit Curve,
// plus real Jupiter Galilean Moons and Lunar Libration tools.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Compass,
  Grid2x2,
  Image as ImageIcon,
  ListPlus,
  Moon,
  Mountain,
  RotateCw,
  Sun,
} from 'lucide-react';
import {
  BRIGHT_STARS,
  type CelestialBodyState,
  type ObserverLocation,
} from '../lib/astronomy.ts';
import { MESSIER_110_CATALOG } from '../lib/messierCatalog.ts';
import { EXTENDED_DEEP_SKY_CATALOG } from '../lib/extendedCatalog.ts';
import {
  emitFieldSync,
  FIELD_HYDRATED_EVENT,
  HORIZON_LABELS,
  HORIZON_PRESETS,
  horizonAltitudeAtAz,
  loadCustomHorizon,
  saveCustomHorizon,
  SEQUENCER_STORAGE_KEY,
} from '../lib/fieldSync.ts';
import {
  computeAltitudeCurve,
  computeGalileanMoons,
  computeLunarLibration,
  computeMosaicPanels,
  computeOpticsFov,
  formatAngleShort,
  getTargetAngularSizeArcmin,
  projectGnomonicArcmin,
  SENSOR_PRESETS,
} from '../lib/framingMath.ts';
import { computeLocalSiderealTime, formatHms } from '../lib/astroDiagnostics.ts';
import { formatDecDeg, formatRaHours } from '../lib/telescopeClient.ts';
import type { SequencerStep } from '../lib/telescopeImaging.ts';
import type { EquipmentProfile } from '../types/skytrace.ts';

interface FramingAndEphemerisViewProps {
  location: ObserverLocation;
  bodies: CelestialBodyState[];
  initialTargetId?: string | null;
  equipmentProfile?: EquipmentProfile | null;
  onSendPanelsToSequencer?: (steps: SequencerStep[]) => void;
}

const MOVING_SOLAR_IDS = new Set(['mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'moon', 'sun']);
type SkySurveyId = 'dss2' | '2mass' | 'panstarrs' | 'none';

function fmtTime(ms: number | null): string {
  if (ms === null) return '—';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function fmtFlipEta(min: number | null): string {
  if (min === null) return '—';
  if (min <= 0) return 'Transiting now';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `in ${h}h ${m}m` : `in ${m}m`;
}

export const FramingAndEphemerisView: React.FC<FramingAndEphemerisViewProps> = ({
  location,
  bodies,
  initialTargetId,
  equipmentProfile,
  onSendPanelsToSequencer,
}) => {
  const selectableTargets = useMemo(() => {
    const out: Array<{ id: string; name: string; category: string; raHours: number; decDeg: number; magnitude: number }> = [];
    const seen = new Set<string>();
    for (const b of bodies) {
      if (b.id.toLowerCase() === 'sun' || b.name.toLowerCase() === 'sun') continue;
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      out.push({
        id: b.id,
        name: b.name,
        category: b.category,
        raHours: b.raHours,
        decDeg: b.decDeg,
        magnitude: b.magnitude,
      });
    }
    for (const m of MESSIER_110_CATALOG) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      out.push({
        id: m.id,
        name: `${m.id.toUpperCase()} — ${m.name}`,
        category: m.category,
        raHours: m.raHours,
        decDeg: m.decDeg,
        magnitude: m.magnitude,
      });
    }
    for (const e of EXTENDED_DEEP_SKY_CATALOG) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out.push({
        id: e.id,
        name: `${e.ngc} — ${e.name}`,
        category: e.category,
        raHours: e.raHours,
        decDeg: e.decDeg,
        magnitude: e.magnitude,
      });
    }
    return out;
  }, [bodies]);

  const defaultId =
    selectableTargets.find((t) => t.id === initialTargetId)?.id ??
    selectableTargets.find((t) => t.id === 'm42')?.id ??
    selectableTargets.find((t) => t.id === 'm31')?.id ??
    selectableTargets[0]?.id ??
    'm42';

  const [targetId, setTargetId] = useState<string>(defaultId);
  const [compareId, setCompareId] = useState<string>('');
  const [sensorId, setSensorId] = useState<string>('apsc');
  const [focalMm, setFocalMm] = useState<number>(() => equipmentProfile?.focalLengthMm || 480);
  const [apertureMm, setApertureMm] = useState<number>(() => equipmentProfile?.apertureMm || 80);
  const [multiplier, setMultiplier] = useState<number>(1);
  const [mosaicRows, setMosaicRows] = useState<1 | 2 | 3>(1);
  const [mosaicCols, setMosaicCols] = useState<1 | 2 | 3>(1);
  const [overlapPct, setOverlapPct] = useState<number>(20);
  const [rotationDeg, setRotationDeg] = useState<number>(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [queuedNotice, setQueuedNotice] = useState<string | null>(null);
  const [jupOffsetHours, setJupOffsetHours] = useState<number>(0);
  const [jupInvert, setJupInvert] = useState<boolean>(false);
  const [survey, setSurvey] = useState<SkySurveyId>('dss2');
  const [surveyOpacity, setSurveyOpacity] = useState<number>(0.85);
  const [surveyError, setSurveyError] = useState<boolean>(false);
  const [debouncedSurveyUrl, setDebouncedSurveyUrl] = useState<string | null>(null);
  const [horizon, setHorizon] = useState<number[]>(() => loadCustomHorizon());
  const [showHorizonEditor, setShowHorizonEditor] = useState<boolean>(false);

  const queuedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialTargetId && selectableTargets.some((t) => t.id === initialTargetId)) {
      setTargetId(initialTargetId);
    }
  }, [initialTargetId, selectableTargets]);

  useEffect(() => {
    const onHydrated = () => setHorizon(loadCustomHorizon());
    window.addEventListener(FIELD_HYDRATED_EVENT, onHydrated);
    return () => {
      window.removeEventListener(FIELD_HYDRATED_EVENT, onHydrated);
      if (queuedTimerRef.current) {
        window.clearTimeout(queuedTimerRef.current);
        queuedTimerRef.current = null;
      }
    };
  }, []);

  const target = selectableTargets.find((t) => t.id === targetId) ?? selectableTargets[0];
  const compareTarget = compareId ? selectableTargets.find((t) => t.id === compareId) ?? null : null;
  const sensor = SENSOR_PRESETS.find((s) => s.id === sensorId) ?? SENSOR_PRESETS[6];

  const now = useMemo(() => new Date(), []);
  const lstStr = useMemo(() => formatHms(computeLocalSiderealTime(now, location.longitude)), [now, location.longitude]);

  const curve = useMemo(
    () => (target ? computeAltitudeCurve(target.id, target.raHours, target.decDeg, location, now) : null),
    [target, location, now],
  );
  const compareCurve = useMemo(
    () =>
      compareTarget
        ? computeAltitudeCurve(compareTarget.id, compareTarget.raHours, compareTarget.decDeg, location, now)
        : null,
    [compareTarget, location, now],
  );

  const optics = useMemo(
    () =>
      computeOpticsFov({
        apertureMm,
        focalLengthMm: focalMm,
        multiplier,
        sensorWidthMm: sensor.widthMm,
        sensorHeightMm: sensor.heightMm,
        pixelUm: sensor.pixelUm,
        declinationDeg: target?.decDeg ?? 0,
      }),
    [apertureMm, focalMm, multiplier, sensor, target?.decDeg],
  );

  const panels = useMemo(
    () =>
      target
        ? computeMosaicPanels({
            centerRaHours: target.raHours,
            centerDecDeg: target.decDeg,
            fovWidthArcmin: optics.fovWidthArcmin,
            fovHeightArcmin: optics.fovHeightArcmin,
            rows: mosaicRows,
            cols: mosaicCols,
            overlapPct,
            rotationDeg,
          })
        : [],
    [target, optics.fovWidthArcmin, optics.fovHeightArcmin, mosaicRows, mosaicCols, overlapPct, rotationDeg],
  );

  const targetSize = useMemo(() => getTargetAngularSizeArcmin(target?.id ?? 'm42'), [target?.id]);

  // View window half-extent in arcmin to comfortably contain mosaic & target
  const totalMosaicW = optics.fovWidthArcmin * (mosaicCols - (mosaicCols - 1) * (overlapPct / 100));
  const totalMosaicH = optics.fovHeightArcmin * (mosaicRows - (mosaicRows - 1) * (overlapPct / 100));
  const viewSpanArcmin = Math.max(20, Math.max(Math.hypot(totalMosaicW, totalMosaicH), targetSize[0]) * 1.45);
  const halfSpan = viewSpanArcmin * 0.5;

  const isMovingTarget = Boolean(target && MOVING_SOLAR_IDS.has(target.id.toLowerCase()));
  const panstarrsOutOfRange = survey === 'panstarrs' && Boolean(target && target.decDeg < -30);

  useEffect(() => {
    if (!target || survey === 'none' || isMovingTarget || panstarrsOutOfRange) {
      setDebouncedSurveyUrl(null);
      setSurveyError(false);
      return;
    }
    const raDeg = ((target.raHours * 15) % 360 + 360) % 360;
    const decDeg = Math.max(-90, Math.min(90, target.decDeg));
    const fovDeg = Math.max(0.08, Math.min(12, viewSpanArcmin / 60));
    const url = `/api/sky-cutout?ra=${raDeg.toFixed(4)}&dec=${decDeg.toFixed(4)}&fov=${fovDeg.toFixed(3)}&survey=${survey}`;
    const timer = window.setTimeout(() => {
      setSurveyError(false);
      setDebouncedSurveyUrl(url);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [target?.id, target?.raHours, target?.decDeg, viewSpanArcmin, survey, isMovingTarget, panstarrsOutOfRange]);

  const hasCustomHorizon = useMemo(() => horizon.some((v) => v > 0), [horizon]);

  const clearDarkHours = useMemo(() => {
    if (!curve) return 0;
    let slots = 0;
    for (const p of curve.points) {
      const minAlt = Math.max(5, horizonAltitudeAtAz(horizon, p.azDeg));
      if (p.sunAltDeg <= -12 && p.altDeg >= minAlt) slots++;
    }
    return Math.round(slots * 0.25 * 10) / 10;
  }, [curve, horizon]);

  const fieldNeighbors = useMemo(() => {
    if (!target) return { stars: [], dsos: [] };
    const stars = BRIGHT_STARS.map((s) => ({
      name: s.name,
      mag: s.mag,
      ...projectGnomonicArcmin(s.raHours, s.decDeg, target.raHours, target.decDeg),
    })).filter((s) => Math.abs(s.xArcmin) <= halfSpan && Math.abs(s.yArcmin) <= halfSpan);

    const dsos = [
      ...MESSIER_110_CATALOG.map((m) => ({ id: m.id, code: m.id.toUpperCase(), name: m.name, raHours: m.raHours, decDeg: m.decDeg })),
      ...EXTENDED_DEEP_SKY_CATALOG.map((e) => ({ id: e.id, code: e.ngc, name: e.name, raHours: e.raHours, decDeg: e.decDeg })),
    ]
      .filter((m) => m.id !== target.id)
      .map((m) => ({
        id: m.code,
        name: m.name,
        ...projectGnomonicArcmin(m.raHours, m.decDeg, target.raHours, target.decDeg),
      }))
      .filter((d) => Math.abs(d.xArcmin) <= halfSpan && Math.abs(d.yArcmin) <= halfSpan)
      .slice(0, 14);

    return { stars, dsos };
  }, [target, halfSpan]);

  const jupDate = useMemo(() => new Date(Date.now() + jupOffsetHours * 3600_000), [jupOffsetHours]);
  const jupSnap = useMemo(() => computeGalileanMoons(jupDate), [jupDate]);
  const moonLib = useMemo(() => computeLunarLibration(now), [now]);

  const handleQueueMosaic = () => {
    if (!target || panels.length === 0) return;
    const altNow = Math.round(curve?.points[0]?.altDeg ?? 30);
    const moonSep = curve?.currentMoonSepDeg ?? 90;
    const newSteps: SequencerStep[] = panels.map((p) => ({
      id: `mosaic-${target.id}-${p.index}-${Date.now()}`,
      targetId: `${target.id}-p${p.index}`,
      name: panels.length === 1 ? target.name : `${target.name} · ${p.label}`,
      category: target.category,
      raHours: p.raHours,
      decDeg: p.decDeg,
      altitudeDeg: altNow,
      magnitude: target.magnitude,
      moonSepDeg: moonSep,
      action: target.category === 'Planet' || target.category === 'Moon' ? 'lucky-40' : 'live-stack',
      status: 'pending',
      note: `${mosaicRows}×${mosaicCols} ${panels.length === 1 ? 'frame' : 'mosaic'} · PA ${rotationDeg}°`,
    }));

    if (onSendPanelsToSequencer) {
      onSendPanelsToSequencer(newSteps);
    } else {
      try {
        const raw = window.localStorage.getItem(SEQUENCER_STORAGE_KEY);
        const existing = raw ? (JSON.parse(raw) as SequencerStep[]) : [];
        const merged = [...(Array.isArray(existing) ? existing : []), ...newSteps].slice(0, 30);
        window.localStorage.setItem(SEQUENCER_STORAGE_KEY, JSON.stringify(merged));
        emitFieldSync({ sequencerSteps: merged });
      } catch {
        // ignore storage quota errors
      }
    }
    setQueuedNotice(`Queued ${newSteps.length} ${newSteps.length === 1 ? 'target' : 'mosaic panels'} to Tour Sequencer`);
    if (queuedTimerRef.current) window.clearTimeout(queuedTimerRef.current);
    queuedTimerRef.current = window.setTimeout(() => {
      queuedTimerRef.current = null;
      setQueuedNotice(null);
    }, 3200);
  };

  // Altitude SVG dimensions
  const chartW = 760;
  const chartH = 210;
  const padL = 36;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;
  const xFor = (i: number) => padL + (i / 96) * innerW;
  const yFor = (altDeg: number) => padT + ((90 - Math.max(-20, Math.min(90, altDeg))) / 110) * innerH;

  const hoverPoint = curve && hoverIdx !== null ? curve.points[hoverIdx] : null;
  const hoverCompare = compareCurve && hoverIdx !== null ? compareCurve.points[hoverIdx] : null;

  const framingSvgSize = 360;
  const pxPerArcmin = framingSvgSize / viewSpanArcmin;
  const toSvgX = (xArcmin: number) => framingSvgSize * 0.5 - xArcmin * pxPerArcmin; // East left (sky view)
  const toSvgY = (yArcmin: number) => framingSvgSize * 0.5 - yArcmin * pxPerArcmin; // North up

  return (
    <div className="space-y-5">
      {/* Header Controls */}
      <div className="sky-panel rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-white">
              Framing, Mosaic &amp; Transit Planner
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Real 24-hour altitude curves, meridian flip countdown, sensor FOV mosaic framing, and planetary moons for {location.label}.
            </p>
          </div>
          <div className="font-mono text-xs text-slate-300 tabular-nums">
            LST <span className="text-sky-300">{lstStr}</span>
            <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
            UTC <span>{now.toISOString().slice(11, 16)}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-400">Primary Target</span>
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="w-full min-h-[38px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1.5 text-xs text-white"
            >
              {selectableTargets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.category})
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Compare Target (optional)</span>
            <select
              value={compareId}
              onChange={(e) => setCompareId(e.target.value)}
              className="w-full min-h-[38px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1.5 text-xs text-white"
            >
              <option value="">None</option>
              {selectableTargets
                .filter((t) => t.id !== targetId)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Camera Sensor</span>
            <select
              value={sensorId}
              onChange={(e) => setSensorId(e.target.value)}
              className="w-full min-h-[38px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1.5 text-xs text-white"
            >
              {SENSOR_PRESETS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.widthMm}×{s.heightMm} mm)
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            <label className="space-y-1">
              <span className="text-slate-400 block truncate">Aperture mm</span>
              <input
                type="number"
                min={14}
                max={600}
                value={apertureMm}
                onChange={(e) => setApertureMm(Math.max(14, Math.min(600, Number(e.target.value) || 80)))}
                className="w-full min-h-[38px] rounded-lg border border-white/15 bg-slate-950/90 px-2 py-1 font-mono text-xs text-white tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block truncate">Focal mm</span>
              <input
                type="number"
                min={14}
                max={5000}
                value={focalMm}
                onChange={(e) => setFocalMm(Math.max(14, Math.min(5000, Number(e.target.value) || 480)))}
                className="w-full min-h-[38px] rounded-lg border border-white/15 bg-slate-950/90 px-2 py-1 font-mono text-xs text-white tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block truncate">Reducer</span>
              <select
                value={multiplier}
                onChange={(e) => setMultiplier(Number(e.target.value))}
                className="w-full min-h-[38px] rounded-lg border border-white/15 bg-slate-950/90 px-1.5 py-1 font-mono text-xs text-white tabular-nums"
              >
                <option value={0.63}>0.63×</option>
                <option value={0.72}>0.72×</option>
                <option value={0.8}>0.8×</option>
                <option value={1}>1.0×</option>
                <option value={1.5}>1.5×</option>
                <option value={2}>2.0×</option>
                <option value={3}>3.0×</option>
              </select>
            </label>
          </div>
        </div>
      </div>

      {/* 24-Hour Altitude & Meridian Transit Chart */}
      {curve && target && (
        <section className="sky-panel rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="font-display text-sm font-semibold text-white">24-Hour Altitude &amp; Meridian Transit</h3>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                RA {formatRaHours(target.raHours)} · Dec {formatDecDeg(target.decDeg)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
              <span className="text-sky-300">— {target.name.split(' — ')[0]}</span>
              {compareTarget && <span className="text-violet-300">— {compareTarget.name.split(' — ')[0]}</span>}
              <span className="text-amber-300/80">--- Moon</span>
              {hasCustomHorizon && <span className="text-rose-300/80">■ Horizon mask</span>}
              <span className="text-slate-500">Dark shading = Sun &lt; −18°</span>
              <button
                type="button"
                onClick={() => setShowHorizonEditor((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                  showHorizonEditor || hasCustomHorizon
                    ? 'border-rose-400/50 bg-rose-500/15 text-rose-100'
                    : 'border-white/15 bg-slate-950/70 text-slate-300 hover:text-white'
                }`}
              >
                <Mountain className="h-3 w-3" />
                <span>Horizon Mask</span>
              </button>
            </div>
          </div>

          <div className="relative overflow-x-auto">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="w-full min-w-[540px] h-[210px] cursor-crosshair select-none"
              onMouseLeave={() => setHoverIdx(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * chartW;
                const frac = Math.max(0, Math.min(1, (relX - padL) / innerW));
                setHoverIdx(Math.round(frac * 96));
              }}
            >
              {/* Twilight bands */}
              {curve.points.slice(0, -1).map((p, i) => {
                const fill =
                  p.sunAltDeg <= -18
                    ? 'rgba(2, 6, 23, 0.85)'
                    : p.sunAltDeg <= -12
                      ? 'rgba(15, 23, 62, 0.58)'
                      : p.sunAltDeg <= -6
                        ? 'rgba(30, 58, 138, 0.34)'
                        : 'rgba(148, 163, 184, 0.08)';
                return (
                  <rect
                    key={i}
                    x={xFor(i)}
                    y={padT}
                    width={innerW / 96 + 0.4}
                    height={innerH}
                    fill={fill}
                  />
                );
              })}

              {/* Horizontal altitude guides */}
              {[0, 30, 60, 90].map((alt) => (
                <g key={alt}>
                  <line
                    x1={padL}
                    y1={yFor(alt)}
                    x2={chartW - padR}
                    y2={yFor(alt)}
                    stroke={alt === 0 ? 'rgba(248,250,252,0.35)' : alt === 30 ? 'rgba(52,211,153,0.28)' : 'rgba(148,163,184,0.16)'}
                    strokeWidth={alt === 0 ? 1.2 : 1}
                    strokeDasharray={alt === 30 ? '4 4' : undefined}
                  />
                  <text x={padL - 6} y={yFor(alt) + 3} textAnchor="end" fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
                    {alt}°
                  </text>
                </g>
              ))}

              {/* Time ticks every 4h */}
              {[0, 16, 32, 48, 64, 80, 96].map((i) => {
                const pt = curve.points[i];
                if (!pt) return null;
                return (
                  <text key={i} x={xFor(i)} y={chartH - 7} textAnchor="middle" fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
                    {i === 0 ? 'Now' : fmtTime(pt.timeMs)}
                  </text>
                );
              })}

              {/* Moon dashed curve */}
              <path
                d={curve.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.moonAltDeg).toFixed(1)}`).join(' ')}
                fill="none"
                stroke="rgba(251,191,36,0.55)"
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />

              {/* Compare curve */}
              {compareCurve && (
                <path
                  d={compareCurve.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.altDeg).toFixed(1)}`).join(' ')}
                  fill="none"
                  stroke="#a78bfa"
                  strokeWidth="1.6"
                />
              )}

              {/* Custom local horizon obstruction curve */}
              {hasCustomHorizon && (
                <path
                  d={
                    `M ${xFor(0).toFixed(1)} ${yFor(0).toFixed(1)} ` +
                    curve.points
                      .map((p, i) => `L ${xFor(i).toFixed(1)} ${yFor(horizonAltitudeAtAz(horizon, p.azDeg)).toFixed(1)}`)
                      .join(' ') +
                    ` L ${xFor(96).toFixed(1)} ${yFor(0).toFixed(1)} Z`
                  }
                  fill="rgba(244, 63, 94, 0.22)"
                  stroke="rgba(251, 113, 133, 0.65)"
                  strokeWidth="1.2"
                />
              )}

              {/* Primary target curve */}
              <path
                d={curve.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.altDeg).toFixed(1)}`).join(' ')}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.2"
              />

              {/* Transit marker */}
              {curve.peakAltDeg > 0 && (() => {
                const peakI = Math.round((curve.peakTimeMs - curve.points[0].timeMs) / (15 * 60_000));
                const px = xFor(Math.max(0, Math.min(96, peakI)));
                const py = yFor(curve.peakAltDeg);
                return (
                  <g>
                    <line x1={px} y1={padT} x2={px} y2={chartH - padB} stroke="rgba(56,189,248,0.35)" strokeDasharray="3 3" />
                    <circle cx={px} cy={py} r="4" fill="#38bdf8" stroke="#020617" strokeWidth="1.5" />
                  </g>
                );
              })()}

              {/* Hover crosshair */}
              {hoverPoint && hoverIdx !== null && (
                <g>
                  <line x1={xFor(hoverIdx)} y1={padT} x2={xFor(hoverIdx)} y2={chartH - padB} stroke="rgba(226,232,240,0.6)" strokeWidth="1" />
                  <circle cx={xFor(hoverIdx)} cy={yFor(hoverPoint.altDeg)} r="4" fill="#ffffff" />
                </g>
              )}
            </svg>
          </div>

          {hoverPoint ? (
            <p className="font-mono text-[11px] text-slate-200 tabular-nums border-t border-white/10 pt-2">
              {fmtTime(hoverPoint.timeMs)} · Alt {hoverPoint.altDeg.toFixed(1)}° · Az {Math.round(hoverPoint.azDeg)}° · Airmass {hoverPoint.airmass ?? '—'} · Moon sep {Math.round(hoverPoint.moonSepDeg)}°
              {hoverCompare && compareTarget ? ` · ${compareTarget.name.split(' — ')[0]} Alt ${hoverCompare.altDeg.toFixed(1)}°` : ''}
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 border-t border-white/10 pt-3 text-xs">
              <div>
                <p className="text-[11px] text-slate-400">Rise</p>
                <p className="font-mono text-white tabular-nums">
                  {curve.isCircumpolar ? 'Circumpolar' : curve.neverRises ? 'Never' : fmtTime(curve.riseTimeMs)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Transit (Meridian)</p>
                <p className="font-mono text-sky-300 tabular-nums">{fmtTime(curve.transitTimeMs)}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Meridian Flip</p>
                <p className="font-mono text-white tabular-nums">{fmtFlipEta(curve.meridianFlipEtaMin)}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Set</p>
                <p className="font-mono text-white tabular-nums">
                  {curve.isCircumpolar ? 'Circumpolar' : curve.neverRises ? 'Never' : fmtTime(curve.setTimeMs)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Peak Alt / Airmass</p>
                <p className="font-mono text-white tabular-nums">
                  {curve.peakAltDeg}° / {curve.minAirmass ?? '—'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">
                  {hasCustomHorizon ? 'Clear Dark / >30°' : 'Min Moon Sep / Dark >30°'}
                </p>
                <p className={`font-mono tabular-nums ${curve.minMoonSepDeg < 25 ? 'text-amber-300' : 'text-emerald-300'}`}>
                  {hasCustomHorizon ? `${clearDarkHours}h / ${curve.darkHoursAbove30}h` : `${curve.minMoonSepDeg}° / ${curve.darkHoursAbove30}h`}
                </p>
              </div>
            </div>
          )}

          {showHorizonEditor && (
            <div className="border-t border-white/10 pt-3 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-slate-300">
                  Set local tree, roof, or balcony obstruction height (0°–80°) every 30° of azimuth. Saved &amp; synced to your account.
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {HORIZON_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setHorizon([...preset.values]);
                        saveCustomHorizon(preset.values);
                      }}
                      className="rounded border border-white/15 bg-slate-950/80 px-2 py-1 text-[10.5px] text-slate-300 hover:border-sky-400/50 hover:text-white whitespace-nowrap"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-12 gap-2">
                {HORIZON_LABELS.map((lbl, idx) => (
                  <label key={lbl} className="space-y-1 text-center">
                    <span className="block font-mono text-[10px] text-slate-400">{lbl}</span>
                    <input
                      type="range"
                      min={0}
                      max={80}
                      step={2}
                      value={horizon[idx] ?? 0}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setHorizon((prev) => {
                          const next = [...prev];
                          next[idx] = val;
                          saveCustomHorizon(next);
                          return next;
                        });
                      }}
                      aria-label={`Horizon obstruction at ${lbl}`}
                      className="w-full accent-rose-400 h-1.5"
                    />
                    <span className="block font-mono text-[10px] text-rose-200 tabular-nums">{horizon[idx] ?? 0}°</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* FOV & Mosaic Framing Simulator + Optical Specs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="sky-panel rounded-2xl p-4 sm:p-5 lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-white">
              <Grid2x2 className="h-4 w-4 text-sky-300" />
              <span>FOV &amp; Mosaic Framing</span>
            </h3>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              Frame {formatAngleShort(optics.fovWidthDeg)} × {formatAngleShort(optics.fovHeightDeg)} · Target {targetSize[0].toFixed(1)}′ × {targetSize[1].toFixed(1)}′
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-4 items-center">
            <div className="relative rounded-xl border border-white/10 bg-[#03050B] overflow-hidden shrink-0 h-[290px] w-[290px] sm:h-[320px] sm:w-[320px]">
              {debouncedSurveyUrl && !surveyError && (
                <img
                  src={debouncedSurveyUrl}
                  alt=""
                  onError={() => setSurveyError(true)}
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                  style={{ opacity: surveyOpacity }}
                />
              )}
              <svg viewBox={`0 0 ${framingSvgSize} ${framingSvgSize}`} className="relative z-10 h-full w-full">
                {/* Cardinal compass ticks */}
                <text x={framingSvgSize / 2} y="14" textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="monospace">N</text>
                <text x={framingSvgSize / 2} y={framingSvgSize - 6} textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="monospace">S</text>
                <text x="12" y={framingSvgSize / 2 + 3} textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="monospace">E</text>
                <text x={framingSvgSize - 12} y={framingSvgSize / 2 + 3} textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="monospace">W</text>
                <line x1={framingSvgSize / 2} y1="22" x2={framingSvgSize / 2} y2={framingSvgSize - 22} stroke="rgba(148,163,184,0.1)" strokeDasharray="3 3" />
                <line x1="22" y1={framingSvgSize / 2} x2={framingSvgSize - 22} y2={framingSvgSize / 2} stroke="rgba(148,163,184,0.1)" strokeDasharray="3 3" />

                {/* Real nearby bright stars */}
                {fieldNeighbors.stars.map((s) => (
                  <g key={s.name}>
                    <circle cx={toSvgX(s.xArcmin)} cy={toSvgY(s.yArcmin)} r={Math.max(1.5, 4.2 - s.mag * 0.5)} fill="#e2e8f0" />
                    <text x={toSvgX(s.xArcmin) + 5} y={toSvgY(s.yArcmin) - 3} fill="#94a3b8" fontSize="8.5">
                      {s.name}
                    </text>
                  </g>
                ))}

                {/* Real nearby Messier neighbors */}
                {fieldNeighbors.dsos.map((d) => (
                  <g key={d.id}>
                    <circle cx={toSvgX(d.xArcmin)} cy={toSvgY(d.yArcmin)} r="4.5" fill="none" stroke="rgba(167,139,250,0.65)" strokeDasharray="2 2" />
                    <text x={toSvgX(d.xArcmin) + 6} y={toSvgY(d.yArcmin) + 3} fill="#c4b5fd" fontSize="8.5" fontFamily="monospace">
                      {d.id}
                    </text>
                  </g>
                ))}

                {/* Primary target apparent ellipse */}
                <g transform={`translate(${framingSvgSize / 2}, ${framingSvgSize / 2}) rotate(${-targetSize[2]})`}>
                  <ellipse
                    rx={Math.max(4, (targetSize[0] * 0.5) * pxPerArcmin)}
                    ry={Math.max(4, (targetSize[1] * 0.5) * pxPerArcmin)}
                    fill="rgba(56,189,248,0.16)"
                    stroke="#38bdf8"
                    strokeWidth="1.4"
                  />
                  <circle cx="0" cy="0" r="2" fill="#e0f2fe" />
                </g>

                {/* Mosaic panel rectangles */}
                {panels.map((p) => {
                  const cx = toSvgX(p.cxArcmin);
                  const cy = toSvgY(p.cyArcmin);
                  const rw = p.widthArcmin * pxPerArcmin;
                  const rh = p.heightArcmin * pxPerArcmin;
                  return (
                    <g key={p.index} transform={`translate(${cx.toFixed(1)}, ${cy.toFixed(1)}) rotate(${-p.rotationDeg})`}>
                      <rect
                        x={(-rw / 2).toFixed(1)}
                        y={(-rh / 2).toFixed(1)}
                        width={rw.toFixed(1)}
                        height={rh.toFixed(1)}
                        fill="rgba(245,158,11,0.06)"
                        stroke="#f59e0b"
                        strokeWidth="1.4"
                      />
                      <text
                        x={(-rw / 2 + 5).toFixed(1)}
                        y={(-rh / 2 + 12).toFixed(1)}
                        fill="#fcd34d"
                        fontSize="9"
                        fontFamily="monospace"
                      >
                        P{p.index}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="flex-1 w-full space-y-3 text-xs">
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex-1 min-w-[140px] space-y-1">
                  <span className="flex items-center gap-1 text-slate-400">
                    <ImageIcon className="h-3 w-3 text-sky-300" />
                    <span>Sky Survey Backdrop</span>
                  </span>
                  <select
                    value={survey}
                    onChange={(e) => setSurvey(e.target.value as SkySurveyId)}
                    className="w-full min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2 py-1 text-xs text-white"
                  >
                    <option value="dss2">DSS2 Color (All-Sky)</option>
                    <option value="2mass">2MASS Infrared (All-Sky)</option>
                    <option value="panstarrs">PanSTARRS DR1 (Dec &gt; −30°)</option>
                    <option value="none">Grid Only (Offline)</option>
                  </select>
                </label>
                {survey !== 'none' && !isMovingTarget && !panstarrsOutOfRange && !surveyError && (
                  <label className="w-28 space-y-1">
                    <div className="flex justify-between text-[10.5px] text-slate-400">
                      <span>Opacity</span>
                      <span className="font-mono tabular-nums">{Math.round(surveyOpacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={1}
                      step={0.05}
                      value={surveyOpacity}
                      onChange={(e) => setSurveyOpacity(Number(e.target.value))}
                      className="w-full accent-sky-400"
                    />
                  </label>
                )}
              </div>
              {survey !== 'none' && (isMovingTarget || panstarrsOutOfRange || surveyError) && (
                <p className="text-[10.5px] text-amber-300/90">
                  {isMovingTarget
                    ? 'Static survey backdrop applies to fixed deep-sky targets (planets & Moon move).'
                    : panstarrsOutOfRange
                      ? 'PanSTARRS covers Dec > −30°. Switch to DSS2 Color or 2MASS for southern targets.'
                      : 'Sky survey image unavailable right now — showing offline vector framing reticle.'}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-400">Mosaic Rows</span>
                  <select
                    value={mosaicRows}
                    onChange={(e) => setMosaicRows(Number(e.target.value) as 1 | 2 | 3)}
                    className="w-full min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2 py-1 font-mono text-white"
                  >
                    <option value={1}>1 row</option>
                    <option value={2}>2 rows</option>
                    <option value={3}>3 rows</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Mosaic Cols</span>
                  <select
                    value={mosaicCols}
                    onChange={(e) => setMosaicCols(Number(e.target.value) as 1 | 2 | 3)}
                    className="w-full min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2 py-1 font-mono text-white"
                  >
                    <option value={1}>1 col</option>
                    <option value={2}>2 cols</option>
                    <option value={3}>3 cols</option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 text-slate-400">
                    <RotateCw className="h-3 w-3" /> Camera Rotation (PA)
                  </span>
                  <span className="font-mono text-white tabular-nums">{rotationDeg}°</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={360}
                  step={5}
                  value={rotationDeg}
                  onChange={(e) => setRotationDeg(Number(e.target.value))}
                  className="w-full accent-amber-400"
                />
              </label>

              {panels.length > 1 && (
                <label className="block space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Panel Overlap</span>
                    <span className="font-mono text-white tabular-nums">{overlapPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={35}
                    step={5}
                    value={overlapPct}
                    onChange={(e) => setOverlapPct(Number(e.target.value))}
                    className="w-full accent-amber-400"
                  />
                </label>
              )}

              <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-white/10 pt-3 font-mono text-[11px] tabular-nums">
                <div>
                  <span className="text-slate-400 font-sans block text-[10.5px]">Effective Focal / f-ratio</span>
                  <span className="text-white">{optics.effectiveFocalMm} mm · f/{optics.fRatio}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-sans block text-[10.5px]">Image Scale</span>
                  <span className="text-sky-300">{optics.imageScaleArcsecPx}″/px</span>
                </div>
                <div>
                  <span className="text-slate-400 font-sans block text-[10.5px]">Sampling (2–3″ seeing)</span>
                  <span className="text-slate-200 font-sans">{optics.samplingLabel}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-sans block text-[10.5px]">Dawes Limit / NPF max</span>
                  <span className="text-white">{optics.dawesArcsec}″ / {optics.npfMaxSec}s</span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleQueueMosaic}
                className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/25"
              >
                <ListPlus className="h-4 w-4" />
                <span>
                  {panels.length === 1 ? 'Send Target to Tour Sequencer' : `Send All ${panels.length} Mosaic Panels to Sequencer`}
                </span>
              </button>
              {queuedNotice && (
                <p className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                  <Check className="h-3.5 w-3.5" />
                  <span>{queuedNotice}</span>
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Right Column: Galilean Moons + Lunar Libration */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          {/* Jupiter Galilean Moons */}
          <section className="sky-panel rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-white">
                  <Sun className="h-4 w-4 text-amber-300" />
                  <span>Jupiter Galilean Moons</span>
                </h3>
                <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {jupDate.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · Disk {jupSnap.jupiterDiamArcsec}″ · {jupSnap.earthDistAu} AU
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJupInvert((v) => !v)}
                className="min-h-[32px] rounded-md border border-white/15 px-2 py-1 text-[11px] text-slate-300 hover:text-white whitespace-nowrap"
              >
                {jupInvert ? 'Inverted (E right)' : 'Normal (E left)'}
              </button>
            </div>

            <div className="rounded-lg border border-white/10 bg-[#03050B] px-2 py-3">
              <svg viewBox="0 0 380 78" className="h-[74px] w-full">
                <line x1="10" y1="39" x2="370" y2="39" stroke="rgba(148,163,184,0.18)" strokeDasharray="2 3" />
                {/* Jupiter equatorial band disk */}
                <circle cx="190" cy="39" r="13" fill="#d97706" opacity="0.9" />
                <rect x="178" y="34" width="24" height="3" rx="1" fill="#fef3c7" opacity="0.7" />
                <rect x="178" y="41" width="24" height="3" rx="1" fill="#92400e" opacity="0.75" />
                {jupSnap.moons.map((m) => {
                  const dir = jupInvert ? 1 : -1;
                  const mx = 190 + dir * m.xRj * 6.2;
                  const my = 39 - m.yRj * 6.2;
                  return (
                    <g key={m.id} opacity={m.behind ? 0.35 : 1}>
                      <circle cx={mx} cy={my} r={m.id === 'ganymede' ? 3.4 : 2.7} fill={m.color} stroke="#020617" strokeWidth="0.8" />
                      <text x={mx} y={my < 39 ? my - 7 : my + 14} textAnchor="middle" fill={m.color} fontSize="9.5" fontFamily="monospace">
                        {m.code}
                      </text>
                    </g>
                  );
                })}
                <text x="12" y="14" fill="#64748b" fontSize="9" fontFamily="monospace">{jupInvert ? 'W' : 'E'}</text>
                <text x="368" y="14" textAnchor="end" fill="#64748b" fontSize="9" fontFamily="monospace">{jupInvert ? 'E' : 'W'}</text>
              </svg>
            </div>

            <label className="block space-y-1 text-[11px]">
              <div className="flex items-center justify-between text-slate-400">
                <span>Time offset scrubber</span>
                <span className="font-mono text-white tabular-nums">
                  {jupOffsetHours === 0 ? 'Now' : `${jupOffsetHours > 0 ? '+' : ''}${jupOffsetHours}h`}
                </span>
              </div>
              <input
                type="range"
                min={-24}
                max={24}
                step={0.5}
                value={jupOffsetHours}
                onChange={(e) => setJupOffsetHours(Number(e.target.value))}
                className="w-full accent-amber-400"
              />
            </label>

            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums border-t border-white/10 pt-2">
              {jupSnap.moons.map((m) => (
                <div key={m.id} className="flex items-center justify-between text-slate-300">
                  <span className="font-sans" style={{ color: m.color }}>{m.name}</span>
                  <span>{m.eventLabel}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Lunar Libration Compass */}
          <section className="sky-panel rounded-2xl p-4 sm:p-5 flex items-center gap-4">
            <svg viewBox="0 0 88 88" className="h-20 w-20 shrink-0" aria-label="Lunar libration indicator">
              <circle cx="44" cy="44" r="34" fill="#0f172a" stroke="rgba(148,163,184,0.45)" strokeWidth="1.2" />
              <line x1="44" y1="10" x2="44" y2="78" stroke="rgba(148,163,184,0.2)" />
              <line x1="10" y1="44" x2="78" y2="44" stroke="rgba(148,163,184,0.2)" />
              <circle
                cx={44 + (moonLib.subEarthLonDeg / 10) * 26}
                cy={44 - (moonLib.subEarthLatDeg / 10) * 26}
                r="4.5"
                fill="#38bdf8"
              />
              <text x="44" y="8" textAnchor="middle" fill="#64748b" fontSize="8" fontFamily="monospace">N</text>
              <text x="82" y="47" textAnchor="middle" fill="#64748b" fontSize="8" fontFamily="monospace">E</text>
            </svg>
            <div className="min-w-0 space-y-1 text-xs">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-white">
                <Moon className="h-4 w-4 text-sky-300" />
                <span>Lunar Libration</span>
              </h3>
              <p className="text-slate-300">{moonLib.limbHint}</p>
              <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                Lat {moonLib.subEarthLatDeg > 0 ? `+${moonLib.subEarthLatDeg}` : moonLib.subEarthLatDeg}° · Lon {moonLib.subEarthLonDeg > 0 ? `+${moonLib.subEarthLonDeg}` : moonLib.subEarthLonDeg}°
              </p>
              <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                <Compass className="inline h-3 w-3 mr-1 text-slate-500" />
                {moonLib.distKm.toLocaleString()} km · Apparent {moonLib.diamArcmin}′
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
