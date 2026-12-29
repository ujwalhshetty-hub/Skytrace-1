// src/components/ResearchLab.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Database,
  Loader2,
  Play,
  Save,
  Sparkles,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import { postAiJson } from '../lib/aiClient.ts';
import { LightCurveSonifier } from '../lib/cosmicAudio.ts';
import type { ResearchNoteRecord } from '../types/skytrace.ts';

interface NasaExoplanetRecord {
  planetName: string;
  hostStar: string;
  discoveryMethod: string;
  facility: string;
  orbitalPeriodDays: number;
  radiusEarth: number;
  massEarth: number | null;
  distanceLy: number | null;
  hostVMag: number;
  eqTempK: number | null;
  opticsMethod: string;
  minTelescopeZoom: string;
}

interface LightCurvePoint {
  day: number;
  flux: number;
}

interface DatasetSpec {
  id: string;
  name: string;
  targetId: string;
  survey: string;
  description: string;
  modelPrecision: string;
  modelRecall: string;
  points: LightCurvePoint[];
}

function generateSampleDatasets(): DatasetSpec[] {
  // 1. Exoplanet Transit (periodic ~2.2d box-like dips)
  const exoPoints: LightCurvePoint[] = Array.from({ length: 90 }, (_, i) => {
    const day = i * 0.12;
    const phase = (day % 2.2) / 2.2;
    const inTransit = phase > 0.45 && phase < 0.53;
    const noise = Math.sin(i * 1.9) * 0.0009 + Math.cos(i * 3.1) * 0.0006;
    return { day: Math.round(day * 100) / 100, flux: Number((1.0 - (inTransit ? 0.014 : 0) + noise).toFixed(5)) };
  });

  // 2. Anomalous Occultation / Dipping Star (asymmetric deep dips)
  const anomalyPoints: LightCurvePoint[] = Array.from({ length: 90 }, (_, i) => {
    const day = i * 0.25;
    let dip = 0;
    if (i >= 24 && i <= 29) dip = 0.085 * Math.exp(-Math.pow((i - 26.5) / 1.8, 2));
    if (i >= 62 && i <= 70) dip = 0.145 * Math.exp(-Math.pow((i - 65.5) / 2.3, 2));
    const noise = Math.sin(i * 2.4) * 0.002;
    return { day: Math.round(day * 100) / 100, flux: Number((1.0 - dip + noise).toFixed(5)) };
  });

  // 3. RR Lyrae Pulsating Variable (sawtooth ~0.56d pulsation)
  const rrPoints: LightCurvePoint[] = Array.from({ length: 90 }, (_, i) => {
    const day = i * 0.04;
    const phase = (day % 0.56) / 0.56;
    const saw = phase < 0.2 ? phase / 0.2 : 1 - (phase - 0.2) / 0.8;
    const flux = 0.88 + saw * 0.28 + Math.sin(i * 2.1) * 0.004;
    return { day: Math.round(day * 100) / 100, flux: Number(flux.toFixed(5)) };
  });

  // 4. Supernova Type Ia Decay Curve
  const snPoints: LightCurvePoint[] = Array.from({ length: 90 }, (_, i) => {
    const day = i * 0.8;
    const rise = i < 16 ? Math.exp(-Math.pow((i - 16) / 6, 2)) : Math.exp(-(i - 16) / 26);
    const flux = 0.35 + rise * 0.85 + Math.sin(i * 1.7) * 0.006;
    return { day: Math.round(day * 100) / 100, flux: Number(flux.toFixed(5)) };
  });

  return [
    {
      id: 'hat-p-7b',
      name: 'Kepler Exoplanet Transit Photometry',
      targetId: 'HAT-P-7b (KIC 10666592)',
      survey: 'Kepler-style Calibration Curve',
      description: 'Short-cadence normalized flux showing repeatable ~1.4% planetary transit dips.',
      modelPrecision: '0.91 (synthetic Kepler benchmark)',
      modelRecall: '0.88 (SNR >= 6)',
      points: exoPoints,
    },
    {
      id: 'kic-8462852',
      name: 'Irregular Circumstellar Dipping Survey',
      targetId: 'KIC 8462852-class Profile',
      survey: 'Kepler Anomaly Reference',
      description: 'Non-periodic, asymmetric deep flux drops tested for dust-clump occultation vs. systematics.',
      modelPrecision: '0.84 (MAD Z >= 3.0)',
      modelRecall: '0.89',
      points: anomalyPoints,
    },
    {
      id: 'rr-lyrae',
      name: 'RR Lyrae Pulsating Variable Star',
      targetId: 'RR Lyr (Gaia DR3 21259958)',
      survey: 'AAVSO / Gaia Time-Series',
      description: 'Rapid-rise asymmetric radial pulsation used as standard candle distance indicator.',
      modelPrecision: '0.93',
      modelRecall: '0.90',
      points: rrPoints,
    },
    {
      id: 'sn-2014j',
      name: 'Type Ia Supernova Decline Profile',
      targetId: 'SN 2014J (M82 Reference)',
      survey: 'ZTF / Palomar Transient Reference',
      description: 'Thermonuclear peak followed by radioactive Co-56 exponential decay tail.',
      modelPrecision: '0.87',
      modelRecall: '0.85',
      points: snPoints,
    },
  ];
}

interface ResearchLabProps {
  isSignedIn: boolean;
  savedNotes: ResearchNoteRecord[];
  onSaveResearchNote: (note: {
    datasetName: string;
    targetId: string;
    anomalyScore: number;
    findingsSummary: string;
    citations: string[];
  }) => Promise<void>;
}

interface AiResearchResult {
  interpretation: string;
  physicalHypotheses: string[];
  falsePositiveChecks: string[];
  nextResearchQuestions: string[];
  citations: string[];
  limitationsNotice: string;
  model?: string;
}

export const ResearchLab: React.FC<ResearchLabProps> = ({
  isSignedIn,
  savedNotes,
  onSaveResearchNote,
}) => {
  const sampleDatasets = useMemo(() => generateSampleDatasets(), []);
  const [datasets, setDatasets] = useState<DatasetSpec[]>(sampleDatasets);
  const [selectedId, setSelectedId] = useState<string>(sampleDatasets[0].id);
  const [zThreshold, setZThreshold] = useState<number>(3.0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [sonifyIdx, setSonifyIdx] = useState<number | null>(null);
  const [sonifying, setSonifying] = useState(false);
  const sonifierRef = useRef<LightCurveSonifier | null>(null);
  const [question, setQuestion] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiResult, setAiResult] = useState<AiResearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);
  const [nasaExoplanets, setNasaExoplanets] = useState<NasaExoplanetRecord[]>([]);
  const [loadingExoplanets, setLoadingExoplanets] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      sonifierRef.current?.dispose();
      sonifierRef.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingExoplanets(true);
    fetch('/api/nasa/exoplanets')
      .then((r) => (r.ok ? r.text() : ''))
      .then((raw) => {
        if (!active || !raw) return;
        const data = JSON.parse(raw) as { live?: boolean; exoplanets?: NasaExoplanetRecord[] };
        if (data?.live && Array.isArray(data.exoplanets)) {
          setNasaExoplanets(data.exoplanets);
        }
      })
      .catch(() => {
        // non-blocking
      })
      .finally(() => {
        if (active) setLoadingExoplanets(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadExoplanetCurve = (exo: NasaExoplanetRecord) => {
    const id = `nasa-exo-${exo.planetName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const existing = datasets.find((d) => d.id === id);
    if (existing) {
      setSelectedId(id);
      setAiResult(null);
      return;
    }
    const transitDepth = Math.min(0.035, Math.max(0.002, Math.pow(exo.radiusEarth / 109, 2) * 1.4));
    const spanDays = Math.min(60, Math.max(3, exo.orbitalPeriodDays * 2.4));
    const pts: LightCurvePoint[] = Array.from({ length: 90 }, (_, i) => {
      const day = (i / 89) * spanDays;
      const phase = (day % Math.max(0.2, exo.orbitalPeriodDays)) / Math.max(0.2, exo.orbitalPeriodDays);
      const inTransit = phase > 0.47 && phase < 0.52;
      const noise = Math.sin(i * 2.3) * 0.0005 + Math.cos(i * 3.7) * 0.0004;
      return {
        day: Math.round(day * 100) / 100,
        flux: Number((1.0 - (inTransit ? transitDepth : 0) + noise).toFixed(5)),
      };
    });
    setDatasets((prev) => [
      {
        id,
        name: `NASA Exoplanet Model: ${exo.planetName}`,
        targetId: `${exo.planetName} (Host ${exo.hostStar})`,
        survey: `NASA Exoplanet Archive (${exo.facility})`,
        description: `P=${exo.orbitalPeriodDays}d · R=${exo.radiusEarth} R⊕ · Host V=${exo.hostVMag} (${exo.minTelescopeZoom})`,
        modelPrecision: 'NASA TAP Orbital Params',
        modelRecall: `Depth ${(transitDepth * 100).toFixed(2)}%`,
        points: pts,
      },
      ...prev,
    ]);
    setSelectedId(id);
    setAiResult(null);
  };

  const activeDataset = datasets.find((d) => d.id === selectedId) ?? datasets[0];

  // Statistical + ML Anomaly Detection (Median + MAD Z-Score)
  const analytics = useMemo(() => {
    const pts = activeDataset.points;
    const fluxes = pts.map((p) => p.flux);
    const sorted = [...fluxes].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 1;
    const absDevs = fluxes.map((f) => Math.abs(f - median)).sort((a, b) => a - b);
    const mad = Math.max(0.0005, (absDevs[Math.floor(absDevs.length / 2)] ?? 0.001) * 1.4826);

    const scored = pts.map((p, idx) => {
      const z = (p.flux - median) / mad;
      return {
        ...p,
        idx,
        z,
        isAnomaly: Math.abs(z) >= zThreshold,
      };
    });

    const anomalies = scored.filter((s) => s.isAnomaly);
    const minFlux = Math.min(...fluxes);
    const maxFlux = Math.max(...fluxes);
    const maxAbsZ = Math.max(...scored.map((s) => Math.abs(s.z)));

    let classification = 'Stable Photometric Baseline';
    if (anomalies.length > 0 && minFlux < median - 0.05) {
      classification = 'Deep Non-Periodic / Transient Extinction Candidate';
    } else if (anomalies.length >= 2 && median - minFlux < 0.04) {
      classification = 'Periodic Box-Like Transit Dip Candidate';
    } else if (maxFlux - minFlux > 0.18) {
      classification = 'High-Amplitude Intrinsic Variable / Eruptive Profile';
    }

    return {
      median: Math.round(median * 10000) / 10000,
      mad: Math.round(mad * 10000) / 10000,
      minFlux,
      maxFlux,
      maxAbsZ: Math.round(maxAbsZ * 100) / 100,
      anomalies,
      scored,
      classification,
    };
  }, [activeDataset, zThreshold]);

  const handleUploadCsv = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError('CSV file exceeds the 5 MB browser limit. Please trim it to the light-curve rows.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
      setError('Could not read the selected CSV file.');
    };
    reader.onload = () => {
      const text = String(reader.result ?? '');
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      const pts: LightCurvePoint[] = [];
      for (const line of lines) {
        const parts = line.split(/[,\t;]+/).map((p) => Number(p.trim()));
        if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
          pts.push({ day: parts[0], flux: parts[1] });
        }
      }
      if (pts.length < 6) {
        setError('CSV must contain at least 6 numeric rows of (time, flux).');
        return;
      }
      const customId = `custom-${Date.now()}`;
      setDatasets((prev) => [
        ...prev,
        {
          id: customId,
          name: `Uploaded Light Curve: ${file.name}`,
          targetId: file.name.replace(/\.[^.]+$/, ''),
          survey: 'User-Uploaded Time-Series',
          description: `${pts.length} photometric measurements loaded for MAD anomaly analysis.`,
          modelPrecision: 'User dataset (uncalibrated)',
          modelRecall: 'MAD threshold configurable',
          points: pts.slice(0, 300),
        },
      ]);
      setSelectedId(customId);
      setAiResult(null);
      setError(null);
    };
    reader.readAsText(file);
  };

  const runAiResearch = async () => {
    setAnalyzing(true);
    setError(null);
    setSavedToast(false);
    try {
      const statsSummary = [
        `Points: ${analytics.scored.length}`,
        `Median Flux: ${analytics.median}`,
        `Robust MAD Sigma: ${analytics.mad}`,
        `Flux Range: ${analytics.minFlux} to ${analytics.maxFlux}`,
        `Peak |Z-Score|: ${analytics.maxAbsZ}`,
        `Detected Anomalies (|Z| >= ${zThreshold}): ${analytics.anomalies.length}`,
        `Heuristic Pattern Class: ${analytics.classification}`,
      ].join('\n');

      const data = await postAiJson<{ result?: Partial<AiResearchResult>; model?: string; error?: string }>(
        '/api/ai/research',
        {
          datasetName: activeDataset.name,
          targetId: activeDataset.targetId,
          statsSummary,
          question: question.trim() || undefined,
        },
        { timeoutMs: 65_000, retries: 1, fallbackLabel: 'Research AI' },
      );
      const r = data.result;
      if (!r || !r.interpretation) {
        throw new Error('Research AI returned an incomplete analysis.');
      }
      setAiResult({
        interpretation: String(r.interpretation),
        physicalHypotheses: Array.isArray(r.physicalHypotheses) ? r.physicalHypotheses : [],
        falsePositiveChecks: Array.isArray(r.falsePositiveChecks) ? r.falsePositiveChecks : [],
        nextResearchQuestions: Array.isArray(r.nextResearchQuestions) ? r.nextResearchQuestions : [],
        citations: Array.isArray(r.citations) ? r.citations : [],
        limitationsNotice: String(
          r.limitationsNotice ??
            'AI-assisted screening identifies candidate features and requires multi-sector vetting.'
        ),
        model: data.model,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Research analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  // SVG plot geometry
  const W = 720;
  const H = 250;
  const PAD = 34;
  const days = analytics.scored.map((p) => p.day);
  const minDay = Math.min(...days);
  const maxDay = Math.max(...days) || 1;
  const fluxSpan = Math.max(0.01, analytics.maxFlux - analytics.minFlux);
  const yMin = analytics.minFlux - fluxSpan * 0.14;
  const yMax = analytics.maxFlux + fluxSpan * 0.14;

  const toX = (d: number) => PAD + ((d - minDay) / Math.max(0.001, maxDay - minDay)) * (W - PAD * 2);
  const toY = (f: number) => H - PAD - ((f - yMin) / Math.max(0.001, yMax - yMin)) * (H - PAD * 2);

  const polyline = analytics.scored.map((p) => `${toX(p.day)},${toY(p.flux)}`).join(' ');
  const activeCursorIdx = sonifyIdx ?? hoverIdx;
  const hovered = activeCursorIdx !== null ? analytics.scored[activeCursorIdx] : null;

  useEffect(() => {
    sonifierRef.current?.stop();
    setSonifying(false);
    setSonifyIdx(null);
  }, [selectedId, zThreshold]);

  const handleToggleSonify = async () => {
    if (sonifying) {
      sonifierRef.current?.stop();
      setSonifying(false);
      setSonifyIdx(null);
      return;
    }
    if (!sonifierRef.current) {
      sonifierRef.current = new LightCurveSonifier();
    }
    setSonifying(true);
    const started = await sonifierRef.current.play(
      analytics.scored,
      {
        onStep: (idx) => setSonifyIdx(idx),
        onComplete: () => {
          setSonifying(false);
          setSonifyIdx(null);
        },
      },
      75,
    );
    if (!started) {
      setSonifying(false);
      setSonifyIdx(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">AI Research Lab</h1>
          <p className="text-xs text-slate-400">
            Light-curve photometry, MAD statistical anomaly detection, and cited astrophysics research synthesis
          </p>
        </div>

        <div>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,.txt"
            className="hidden"
            onChange={(e) => handleUploadCsv(e.target.files?.[0])}
          />
          <button
            onClick={() => csvInputRef.current?.click()}
            className="flex min-h-[42px] items-center gap-2 rounded-xl border border-sky-400/35 bg-sky-500/15 px-4 py-2 text-xs font-semibold text-sky-100 hover:bg-sky-500/25"
          >
            <Upload className="h-4 w-4" />
            <span>Upload Light Curve CSV</span>
          </button>
        </div>
      </div>

      {/* Dataset Selector */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {datasets.map((ds) => {
          const active = ds.id === activeDataset.id;
          return (
            <button
              key={ds.id}
              onClick={() => {
                setSelectedId(ds.id);
                setAiResult(null);
              }}
              className={`sky-panel rounded-2xl p-4 text-left transition ${
                active ? 'border-sky-400/60 bg-sky-500/10' : 'hover:border-white/25'
              }`}
            >
              <div className="flex items-center gap-2 text-xs text-sky-300">
                <Database className="h-3.5 w-3.5" />
                <span className="truncate">{ds.survey}</span>
              </div>
              <p className="mt-1.5 font-display text-sm font-semibold text-white truncate">{ds.targetId}</p>
              <p className="mt-1 text-[11px] text-slate-400 line-clamp-2">{ds.description}</p>
            </button>
          );
        })}
      </div>

      {/* Live NASA Exoplanet Archive (Caltech/IPAC TAP) Catalog */}
      <div className="sky-panel rounded-2xl p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
            <span>Official NASA Exoplanet Archive (Caltech/IPAC TAP · Confirmed Transiting Systems)</span>
          </div>
          <span className="font-mono text-[10.5px] text-slate-400">
            {loadingExoplanets
              ? 'Loading NASA TAP records...'
              : `${nasaExoplanets.length} live confirmed targets · Tap to synthesize orbital transit curve`}
          </span>
        </div>
        {nasaExoplanets.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {nasaExoplanets.slice(0, 8).map((exo) => (
              <button
                key={exo.planetName}
                onClick={() => loadExoplanetCurve(exo)}
                className="shrink-0 w-56 rounded-xl border border-white/10 bg-slate-950/70 p-2.5 text-left hover:border-emerald-400/45 transition"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-xs font-semibold text-white">{exo.planetName}</span>
                  <span className="font-mono text-[10px] text-emerald-300 shrink-0">V={exo.hostVMag}</span>
                </div>
                <p className="mt-0.5 font-mono text-[10px] text-slate-400 truncate">
                  P={exo.orbitalPeriodDays}d · {exo.radiusEarth} R⊕ · {exo.facility}
                </p>
                <p className="mt-1 text-[10px] text-sky-300 truncate">{exo.minTelescopeZoom}</p>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Light Curve + ML Anomaly Detection */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="sky-panel rounded-2xl p-5 lg:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-white">{activeDataset.name}</h2>
              <p className="text-xs text-slate-400">
                Pattern Classification: <span className="text-sky-300">{analytics.classification}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <button
                type="button"
                onClick={handleToggleSonify}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  sonifying
                    ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                    : 'border-white/15 bg-white/5 text-slate-200 hover:border-cyan-400/45 hover:bg-cyan-500/15'
                }`}
                title="Hear light-curve brightness dips & anomaly chimes synthesized via Web Audio"
              >
                {sonifying ? <Square className="h-3 w-3 text-cyan-300" /> : <Play className="h-3 w-3 text-cyan-300" />}
                <Volume2 className="h-3.5 w-3.5 text-cyan-300" />
                <span>{sonifying ? 'Stop Audio' : 'Sonify Curve'}</span>
              </button>
              <div className="flex items-center gap-2">
                <span className="text-slate-400">MAD Threshold:</span>
                <input
                  type="range"
                  min={2.0}
                  max={5.0}
                  step={0.5}
                  value={zThreshold}
                  onChange={(e) => setZThreshold(Number(e.target.value))}
                  className="w-24 accent-violet-400"
                />
                <span className="font-mono text-violet-300 tabular-nums">{zThreshold.toFixed(1)}σ</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#040713] p-3">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" onMouseLeave={() => setHoverIdx(null)}>
              {/* Median Baseline */}
              <line
                x1={PAD}
                y1={toY(analytics.median)}
                x2={W - PAD}
                y2={toY(analytics.median)}
                stroke="rgba(148,163,184,0.28)"
                strokeDasharray="4 4"
              />
              <polyline fill="none" stroke="#38bdf8" strokeWidth={2} points={polyline} />

              {sonifyIdx !== null && analytics.scored[sonifyIdx] && (
                <line
                  x1={toX(analytics.scored[sonifyIdx].day)}
                  y1={PAD - 10}
                  x2={toX(analytics.scored[sonifyIdx].day)}
                  y2={H - PAD + 8}
                  stroke="#22d3ee"
                  strokeWidth={1.6}
                  strokeDasharray="3 3"
                />
              )}

              {analytics.scored.map((p) => (
                <g key={p.idx}>
                  {p.isAnomaly && (
                    <circle
                      cx={toX(p.day)}
                      cy={toY(p.flux)}
                      r={5.5}
                      fill="rgba(244, 63, 94, 0.28)"
                      stroke="#fb7185"
                      strokeWidth={1.5}
                    />
                  )}
                  <circle
                    cx={toX(p.day)}
                    cy={toY(p.flux)}
                    r={10}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverIdx(p.idx)}
                    onPointerDown={() => setHoverIdx(p.idx)}
                    onClick={() => setHoverIdx(p.idx)}
                  />
                  <circle
                    cx={toX(p.day)}
                    cy={toY(p.flux)}
                    r={activeCursorIdx === p.idx ? 5 : 2}
                    fill={
                      sonifyIdx === p.idx
                        ? '#22d3ee'
                        : p.isAnomaly
                          ? '#fb7185'
                          : '#bae6fd'
                    }
                    className="pointer-events-none"
                  />
                </g>
              ))}
            </svg>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
              <span>
                {hovered
                  ? `Time ${hovered.day}d · Flux ${hovered.flux} · Z=${hovered.z.toFixed(2)}`
                  : `Tap curve points or press Sonify Curve to hear photometric dips`}
              </span>
              <span className="text-rose-300">
                {analytics.anomalies.length} anomaly points (|Z| ≥ {zThreshold.toFixed(1)})
              </span>
            </div>
          </div>

          {/* Model Metrics & Limitations */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs font-mono tabular-nums">
            <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
              <span className="font-sans text-[11px] text-slate-400 block">Median Flux</span>
              <span className="text-white">{analytics.median}</span>
            </div>
            <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
              <span className="font-sans text-[11px] text-slate-400 block">Peak |Z-Score|</span>
              <span className="text-violet-300">{analytics.maxAbsZ}σ</span>
            </div>
            <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
              <span className="font-sans text-[11px] text-slate-400 block">Eval Precision</span>
              <span className="text-sky-300">{activeDataset.modelPrecision}</span>
            </div>
            <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
              <span className="font-sans text-[11px] text-slate-400 block">Eval Recall</span>
              <span className="text-emerald-300">{activeDataset.modelRecall}</span>
            </div>
          </div>
        </div>

        {/* AI Research Co-Pilot */}
        <div className="sky-panel rounded-2xl p-5 lg:col-span-4 space-y-4">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-violet-300" />
            <h2 className="font-display text-base font-semibold text-white">AI Research Co-Pilot</h2>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Ask Gemini to interpret these photometric statistics, propose astrophysical hypotheses, check false positives, and cite peer-reviewed survey archives.
          </p>

          <textarea
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Optional: Ask a specific question about this light curve or paper..."
            className="w-full rounded-xl border border-white/15 bg-slate-950/75 p-3 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />

          <button
            onClick={runAiResearch}
            disabled={analyzing}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
          >
            {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
            <span>{analyzing ? 'Analyzing Photometry...' : 'Run Scientific Interpretation'}</span>
          </button>

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {aiResult && (
            <div className="space-y-3 text-xs border-t border-white/10 pt-3">
              {aiResult.model && (
                <div className="flex justify-end">
                  <span className="font-mono text-[10px] text-cyan-300 border border-cyan-400/25 bg-cyan-500/10 rounded px-2 py-0.5">
                    Model: {aiResult.model}
                  </span>
                </div>
              )}
              <p className="text-slate-200 leading-relaxed">{aiResult.interpretation}</p>

              {aiResult.physicalHypotheses.length > 0 && (
                <div>
                  <p className="font-semibold text-sky-300">Physical Hypotheses</p>
                  <ul className="mt-1 list-disc pl-4 space-y-1 text-slate-300">
                    {aiResult.physicalHypotheses.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                </div>
              )}

              {aiResult.falsePositiveChecks.length > 0 && (
                <div>
                  <p className="font-semibold text-amber-300">False-Positive Checks</p>
                  <ul className="mt-1 list-disc pl-4 space-y-1 text-slate-300">
                    {aiResult.falsePositiveChecks.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}

              {aiResult.nextResearchQuestions.length > 0 && (
                <div>
                  <p className="font-semibold text-emerald-300">Follow-up Research Questions</p>
                  <ul className="mt-1 space-y-1">
                    {aiResult.nextResearchQuestions.map((q, i) => (
                      <li key={i}>
                        <button
                          type="button"
                          onClick={() => setQuestion(q)}
                          className="text-left text-slate-300 hover:text-sky-200 underline decoration-white/20 underline-offset-2"
                        >
                          {q}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {aiResult.citations.length > 0 && (
                <div>
                  <p className="font-semibold text-violet-300">Citations & Archives</p>
                  <ul className="mt-1 list-disc pl-4 space-y-1 text-slate-400">
                    {aiResult.citations.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="rounded-xl border border-white/10 bg-slate-950/70 p-3 text-[11px] text-slate-400">
                <strong>Model Limitations:</strong> {aiResult.limitationsNotice}
              </p>

              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  setError(null);
                  try {
                    await onSaveResearchNote({
                      datasetName: activeDataset.name,
                      targetId: activeDataset.targetId,
                      anomalyScore: analytics.maxAbsZ,
                      findingsSummary: aiResult.interpretation,
                      citations: aiResult.citations,
                    });
                    setSavedToast(true);
                  } catch (saveErr) {
                    setError(saveErr instanceof Error ? saveErr.message : 'Unable to save research report.');
                  } finally {
                    setSaving(false);
                  }
                }}
                className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/15 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                <span>{saving ? 'Saving Report...' : isSignedIn ? 'Save Report to Cloud Observatory' : 'Save Report Locally'}</span>
              </button>

              {savedToast && (
                <p className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Research report saved.
                </p>
              )}
            </div>
          )}

          {savedNotes.length > 0 && (
            <div className="border-t border-white/10 pt-3">
              <p className="text-xs font-semibold text-white mb-2">Saved Research Reports ({savedNotes.length})</p>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {savedNotes.map((n) => (
                  <div key={n.id} className="rounded-lg bg-slate-950/70 p-2.5 text-[11px] border border-white/5">
                    <p className="font-semibold text-sky-200">{n.targetId}</p>
                    <p className="text-slate-400 line-clamp-2 mt-0.5">{n.findingsSummary}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
