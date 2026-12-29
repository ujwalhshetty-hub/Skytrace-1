// src/components/HomeDashboard.tsx
import React, { useMemo, useRef, useState } from 'react';
import * as Astronomy from 'astronomy-engine';
import {
  ArrowRight,
  Award,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  LineChart,
  Satellite,
  Sparkles,
  Telescope,
  Video,
} from 'lucide-react';
import {
  toLocalDateKey,
  type AstronomicalEventItem,
  type CelestialBodyState,
  type HourlyVisibilityPoint,
  type ObserverLocation,
  type WeatherSnapshot,
} from '../lib/astronomy.ts';
import { computeEquipmentMetrics, type PredictedSatellitePass } from '../lib/satellitesAndQuests.ts';
import type { EquipmentProfile, NavTab, ObservationRecord } from '../types/skytrace.ts';
import { VisibilityWaveChart } from './VisibilityWaveChart.tsx';
import { DarkSkyPlanner } from './DarkSkyPlanner.tsx';

interface HomeDashboardProps {
  userName: string | null;
  location: ObserverLocation;
  weather: WeatherSnapshot | null;
  skyState: {
    bodies: CelestialBodyState[];
    moon: { phaseName: string; illuminationPct: number; altitudeDeg: number };
    twilight: { astroDuskLabel: string; astroDawnLabel: string };
    skyClarityPct: number;
    hourlyWave: HourlyVisibilityPoint[];
    bestWindowLabel: string;
  };
  events: AstronomicalEventItem[];
  observations: ObservationRecord[];
  onNavigate: (tab: NavTab) => void;
  onOpenCalendarDay?: (dateKey: string) => void;
  onSelectExploreObject: (objId: string) => void;
  onDropAstrophoto: (dataUrl: string, fileName: string) => void;
  onOpenObservation: (obs: ObservationRecord) => void;
  onOpenAssistant: () => void;
  onOpenLiveCamera?: () => void;
  followedCount?: number;
  equipmentProfile?: EquipmentProfile | null;
  nextSatPass?: PredictedSatellitePass | null;
  questsCompletedCount?: number;
  questsTotalCount?: number;
}

const QUICK_EXPLORE_IDS = ['m31', 'm42', 'jupiter', 'saturn', 'moon'];

function MoonPhaseGlyph({ phaseDeg, active }: { phaseDeg: number; active: boolean }) {
  const rad = (phaseDeg * Math.PI) / 180;
  const rx = Math.abs(Math.cos(rad)) * 11.5;
  const waxing = phaseDeg < 180;
  const sweepDark = phaseDeg > 90 && phaseDeg < 270 ? 0 : 1;

  return (
    <div
      className={`flex h-7 w-7 items-center justify-center rounded-full transition ${
        active
          ? 'bg-sky-500/40 ring-2 ring-sky-400 shadow-[0_0_18px_rgba(56,189,248,0.8)]'
          : 'bg-slate-950/65'
      }`}
    >
      <svg width="20" height="20" viewBox="0 0 28 28" aria-hidden="true">
        <circle cx="14" cy="14" r="11.5" fill={active ? '#0c4a6e' : '#1e293b'} />
        <path
          d={
            waxing
              ? `M 14 2.5 A 11.5 11.5 0 0 1 14 25.5 A ${rx.toFixed(2)} 11.5 0 0 ${sweepDark} 14 2.5 Z`
              : `M 14 2.5 A 11.5 11.5 0 0 0 14 25.5 A ${rx.toFixed(2)} 11.5 0 0 ${1 - sweepDark} 14 2.5 Z`
          }
          fill={active ? '#e0f2fe' : '#cbd5e1'}
        />
      </svg>
    </div>
  );
}

function CosmicAiCompanionSvg() {
  return (
    <svg viewBox="0 0 96 108" className="h-16 w-14 shrink-0 drop-shadow-[0_0_14px_rgba(168,85,247,0.5)]" aria-hidden="true">
      <defs>
        <radialGradient id="aiOrbGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#f0abfc" />
          <stop offset="45%" stopColor="#818cf8" />
          <stop offset="100%" stopColor="#4f46e5" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="botBody" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#e2e8f0" />
          <stop offset="55%" stopColor="#94a3b8" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
      </defs>
      <circle cx="20" cy="60" r="16" fill="url(#aiOrbGlow)" opacity="0.9" />
      <ellipse cx="20" cy="60" rx="13" ry="4.5" transform="rotate(-22 20 60)" fill="none" stroke="#bae6fd" strokeWidth="1.2" opacity="0.85" />
      <circle cx="20" cy="60" r="3.5" fill="#ffffff" />
      <rect x="34" y="18" width="44" height="34" rx="14" fill="url(#botBody)" stroke="#cbd5e1" strokeWidth="1.2" />
      <rect x="40" y="25" width="32" height="20" rx="8" fill="#090f24" />
      <circle cx="49" cy="35" r="3.5" fill="#38bdf8" />
      <circle cx="63" cy="35" r="3.5" fill="#38bdf8" />
      <circle cx="50" cy="34" r="1.1" fill="#ffffff" />
      <circle cx="64" cy="34" r="1.1" fill="#ffffff" />
      <line x1="56" y1="18" x2="56" y2="11" stroke="#cbd5e1" strokeWidth="2" />
      <circle cx="56" cy="9" r="3" fill="#38bdf8" />
      <rect x="41" y="55" width="30" height="30" rx="11" fill="url(#botBody)" />
      <circle cx="56" cy="69" r="5" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.5" />
      <path d="M 41 64 Q 30 66 24 62" fill="none" stroke="#cbd5e1" strokeWidth="5.5" strokeLinecap="round" />
      <path d="M 71 64 Q 82 70 80 80" fill="none" stroke="#94a3b8" strokeWidth="5.5" strokeLinecap="round" />
    </svg>
  );
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  userName,
  location,
  weather,
  skyState,
  events,
  observations,
  onNavigate,
  onOpenCalendarDay,
  onSelectExploreObject,
  onDropAstrophoto,
  onOpenObservation,
  onOpenAssistant,
  onOpenLiveCamera,
  followedCount = 0,
  equipmentProfile,
  nextSatPass,
  questsCompletedCount = 0,
  questsTotalCount = 6,
}) => {
  const gearMetrics = computeEquipmentMetrics(equipmentProfile);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [quickIdx, setQuickIdx] = useState(0);

  const quickObjects = useMemo(
    () =>
      QUICK_EXPLORE_IDS.map((id) => skyState.bodies.find((b) => b.id === id)).filter(
        Boolean,
      ) as CelestialBodyState[],
    [skyState.bodies],
  );
  const featuredExplore = quickObjects[quickIdx % Math.max(1, quickObjects.length)] ?? skyState.bodies[0];

  const sevenDayTimeline = useMemo(() => {
    const base = new Date();
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      const phaseDeg = Astronomy.MoonPhase(d);
      return {
        key: toLocalDateKey(d),
        weekday: d.toLocaleDateString([], { weekday: 'short' }),
        dateLabel: d.toLocaleDateString([], { month: 'short', day: 'numeric' }),
        phaseDeg,
        isToday: i === 0,
      };
    });
  }, []);

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onDropAstrophoto(reader.result, file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const topTarget = useMemo(() => {
    let best = skyState.bodies[0];
    for (let i = 1; i < skyState.bodies.length; i++) {
      if (skyState.bodies[i].objectVisibilityPct > (best?.objectVisibilityPct ?? -1)) {
        best = skyState.bodies[i];
      }
    }
    return best;
  }, [skyState.bodies]);
  const clarity = skyState.skyClarityPct;
  const ringCircumference = 2 * Math.PI * 22;
  const ringOffset = ringCircumference * (1 - clarity / 100);
  const latestObservation = observations[0] ?? null;

  return (
    <div className="relative flex flex-col justify-between gap-2.5 min-h-[calc(100vh-72px)]">
      {/* Constellation Lines & Bright Star Overlay centered across the open Milky Way */}
      <svg
        viewBox="0 0 1200 420"
        className="pointer-events-none absolute inset-x-0 top-0 h-[340px] w-full opacity-90"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="starGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="35%" stopColor="#7dd3fc" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
          </radialGradient>
        </defs>
        <polyline
          points="385,175 450,195 495,140 560,158 610,105 660,175 585,210 510,202 450,195"
          fill="none"
          stroke="rgba(125, 211, 252, 0.36)"
          strokeWidth="1.15"
        />
        <polyline
          points="610,105 700,78 740,148 660,175"
          fill="none"
          stroke="rgba(167, 139, 250, 0.32)"
          strokeWidth="1.15"
        />
        <line x1="610" y1="105" x2="660" y2="112" stroke="rgba(125, 211, 252, 0.55)" strokeWidth="1" />
        {[
          [385, 175],
          [450, 195],
          [495, 140],
          [560, 158],
          [610, 105],
          [660, 175],
          [585, 210],
          [700, 78],
          [740, 148],
        ].map(([x, y], idx) => (
          <circle key={idx} cx={x} cy={y} r={idx === 4 ? 7.5 : 2.8} fill="url(#starGlow)" />
        ))}
      </svg>

      {/* MAIN UPPER AREA: Compact Left Edge | Wide Open Cosmic Center | Compact Right Edge */}
      <div className="relative z-10 flex flex-col sm:flex-row items-stretch justify-between gap-4 flex-1">
        {/* LEFT EDGE COLUMN (compact width so center Earth & Milky Way stay wide open) */}
        <div className="w-full sm:w-[248px] lg:w-[272px] shrink-0 flex flex-col gap-3">
          {/* Hero Greeting */}
          <div className="pt-0.5">
            <h1 className="font-serif-hero text-2xl lg:text-[30px] font-semibold tracking-tight text-white drop-shadow-[0_2px_18px_rgba(4,6,18,0.95)] leading-tight">
              {userName ? `Welcome back, ${userName.split(' ')[0]}!` : 'Welcome back, Stargazer!'}
            </h1>
            <p className="mt-1 text-[11px] lg:text-xs text-slate-200/90 drop-shadow leading-snug">
              Let’s explore what the universe has in store for you tonight.
            </p>
          </div>

          {/* Compact Tonight's Sky Card */}
          <div className="sky-panel rounded-2xl p-3">
            <div className="flex items-start justify-between gap-1.5">
              <div className="flex items-start gap-2">
                <div className="flex h-6 w-6 items-center justify-center rounded-md bg-sky-500/20 border border-sky-400/35 shrink-0">
                  <LineChart className="h-3 w-3 text-sky-300" />
                </div>
                <div>
                  <h2 className="font-display text-xs font-semibold text-white leading-tight">
                    Tonight’s Sky
                  </h2>
                  <p className="text-[10px] text-slate-300">
                    {clarity >= 70
                      ? 'Excellent for stargazing!'
                      : clarity >= 40
                        ? 'Moderate sky conditions'
                        : 'Challenging sky conditions'}
                  </p>
                </div>
              </div>

              <VisibilityWaveChart
                triggerVariant="pill"
                hourlyWave={skyState.hourlyWave}
                skyClarityPct={skyState.skyClarityPct}
                bestWindowLabel={skyState.bestWindowLabel}
                bodies={skyState.bodies}
                cloudCoverPct={weather?.cloudCoverPct ?? null}
                moonIlluminationPct={skyState.moon.illuminationPct}
              />
            </div>

            <div className="mt-2.5 flex items-center gap-3">
              {/* Compact Circular Ring Gauge */}
              <div className="relative flex h-[58px] w-[58px] items-center justify-center shrink-0">
                <svg className="h-[58px] w-[58px] -rotate-90" viewBox="0 0 56 56">
                  <defs>
                    <linearGradient id="skyRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#34d399" />
                      <stop offset="55%" stopColor="#38bdf8" />
                      <stop offset="100%" stopColor="#818cf8" />
                    </linearGradient>
                  </defs>
                  <circle cx="28" cy="28" r="22" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="4.8" />
                  <circle
                    cx="28"
                    cy="28"
                    r="22"
                    fill="none"
                    stroke="url(#skyRingGrad)"
                    strokeWidth="4.8"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                  />
                </svg>
                <span className="absolute font-mono text-sm font-bold text-white tabular-nums">
                  {clarity}%
                </span>
              </div>

              {/* 3 Compact Checkmarks */}
              <ul className="space-y-1 text-[10.5px] text-slate-200 min-w-0">
                <li className="flex items-center gap-1.5">
                  <Check className="h-3 w-3 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    {weather && weather.cloudCoverPct !== null
                      ? weather.cloudCoverPct <= 25
                        ? 'Clear Skies'
                        : `${weather.cloudCoverPct}% Clouds`
                      : 'Clarity Ready'}
                  </span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="h-3 w-3 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    {skyState.moon.illuminationPct <= 45
                      ? 'Low Moonlight'
                      : `Moon ${skyState.moon.illuminationPct}%`}
                  </span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="h-3 w-3 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    {clarity >= 65 ? 'Good Visibility' : skyState.bestWindowLabel}
                  </span>
                </li>
              </ul>
            </div>

            {/* Compact Gear FOV & Next Visible Satellite Pass Telemetry */}
            <div className="mt-2.5 border-t border-white/10 pt-2 space-y-1 text-[10px]">
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="flex w-full items-center justify-between gap-2 text-left text-slate-300 hover:text-sky-200 transition"
              >
                <span className="flex items-center gap-1 truncate">
                  <Telescope className="h-3 w-3 text-sky-400 shrink-0" />
                  <span className="truncate">{equipmentProfile?.name ?? '80mm f/6 APO'}</span>
                </span>
                <span className="font-mono text-sky-300 tabular-nums shrink-0">
                  {gearMetrics.magnification}× · {gearMetrics.trueFovDeg}°
                </span>
              </button>
              {nextSatPass && (
                <button
                  type="button"
                  onClick={() => onNavigate('explorer')}
                  className="flex w-full items-center justify-between gap-2 text-left text-slate-300 hover:text-cyan-200 transition"
                >
                  <span className="flex items-center gap-1 truncate">
                    <Satellite className="h-3 w-3 text-cyan-400 shrink-0" />
                    <span className="truncate">{nextSatPass.satName.split(' (')[0]} Pass</span>
                  </span>
                  <span className="font-mono text-cyan-300 tabular-nums shrink-0">
                    {nextSatPass.maxLabel} · {nextSatPass.maxAltDeg}°
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* CENTER COSMIC STAGE (wide open Milky Way + Earth horizon + floating Sirius pill + centered compact photo portal) */}
        <div className="flex-1 flex flex-col justify-between items-center min-w-0">
          {/* Open Upper Cosmic Sky with discreet Sirius Callout */}
          <div className="w-full flex-1 flex items-start justify-center pt-5">
            <button
              onClick={() => onSelectExploreObject(topTarget?.id ?? 'm31')}
              className="sky-pill sky-panel-interactive hidden md:flex items-center gap-2 rounded-xl px-3 py-1.5 text-left ml-24"
            >
              <Sparkles className="h-3.5 w-3.5 text-sky-300 shrink-0" />
              <div>
                <p className="text-[11px] font-semibold text-white leading-tight">
                  {topTarget && topTarget.objectVisibilityPct > 25 ? topTarget.name.split(' (')[0] : 'Sirius'}
                </p>
                <p className="text-[9.5px] text-slate-300 leading-tight">
                  {topTarget && topTarget.objectVisibilityPct > 25
                    ? `Alt ${topTarget.altitudeDeg}° · ${topTarget.objectVisibilityPct}% · ${topTarget.optics.minTelescopeZoom}`
                    : 'Naked Eye · Brightest night star'}
                </p>
              </div>
            </button>
          </div>

          {/* Centered Compact Astronomy Photo Portal sitting low over Earth horizon */}
          <section
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`sky-panel sky-panel-interactive relative w-full max-w-[540px] cursor-pointer rounded-2xl px-4 py-2.5 transition ${
              dragging ? 'border-sky-400 bg-sky-500/15' : ''
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />

            <div className="grid grid-cols-1 items-center gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-4 text-left">
                <h2 className="font-display text-sm font-semibold text-white leading-snug">
                  Drop your astronomy photo{' '}
                  <span className="font-serif-hero italic font-normal text-sky-100">here...</span>
                </h2>
                <p className="mt-0.5 text-[10px] text-slate-300">or click to explore</p>
              </div>

              <div className="sm:col-span-4 relative flex items-center justify-center py-0.5">
                <div className="absolute -bottom-1 h-5 w-36 rounded-full border border-sky-400/65 bg-sky-500/15 shadow-[0_0_26px_rgba(56,189,248,0.55)]" />
                <div className="absolute -bottom-2 h-7 w-44 rounded-full border border-violet-400/40" />
                <div className="animate-float-portal relative h-14 w-20 -rotate-3 overflow-hidden rounded-lg border border-sky-300/80 shadow-[0_0_22px_rgba(56,189,248,0.5)]">
                  <img
                    src="/src/assets/images/orion_nebula_card_1797070061048.jpg"
                    alt="Astronomy photo upload portal"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>

              <div className="sm:col-span-4 flex flex-col gap-1.5 text-left">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                  <p className="text-[10px] text-slate-200 leading-snug">
                    AI identifies stars, clears clouds &amp; enhances beauty.
                  </p>
                </div>
                {onOpenLiveCamera && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenLiveCamera();
                    }}
                    className="inline-flex items-center gap-1.5 self-start rounded-lg border border-emerald-400/45 bg-emerald-500/20 px-2.5 py-1 text-[10px] font-semibold text-emerald-100 hover:bg-emerald-500/30"
                  >
                    <Video className="h-3 w-3 text-emerald-300" />
                    <span>Open Live Footage</span>
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* RIGHT EDGE COLUMN (compact width hugging right side) */}
        <aside className="w-full sm:w-[244px] lg:w-[264px] shrink-0 flex flex-col justify-between gap-2.5">
          {/* Compact Upcoming Events */}
          <div className="sky-panel rounded-2xl p-3">
            <div className="flex items-center justify-between mb-2">
              <h2 className="flex items-center gap-1.5 font-display text-xs font-semibold text-white">
                <Calendar className="h-3.5 w-3.5 text-sky-300" />
                Upcoming Events
              </h2>
              <button
                onClick={() => onNavigate('calendar')}
                className="flex items-center gap-1 text-[10px] text-slate-300 hover:text-sky-200 transition"
              >
                <span>View all</span>
                <ArrowRight className="h-2.5 w-2.5" />
              </button>
            </div>

            <div className="space-y-1.5">
              {events.slice(0, 3).map((ev, idx) => {
                const thumb =
                  ev.category === 'Moon Phase' || ev.category === 'Eclipse'
                    ? '/src/assets/images/lunar_surface_card_1797070062024.jpg'
                    : ev.category === 'Planetary'
                      ? '/src/assets/images/jupiter_planet_card_1797070062098.jpg'
                      : idx % 2 === 0
                        ? '/src/assets/images/orion_nebula_card_1797070061048.jpg'
                        : '/src/assets/images/andromeda_galaxy_card_1797070061911.jpg';
                return (
                  <button
                    key={ev.id}
                    onClick={() => onNavigate('calendar')}
                    className="flex w-full items-center gap-2 rounded-xl bg-slate-950/55 border border-white/10 p-1.5 text-left transition hover:border-sky-400/45"
                  >
                    <img
                      src={thumb}
                      alt={ev.title}
                      referrerPolicy="no-referrer"
                      className="h-8 w-9 rounded-lg object-cover shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-semibold text-white">{ev.title}</p>
                      <p className="truncate font-mono text-[9.5px] text-slate-400 tabular-nums">
                        {ev.localDateLabel} · {ev.localTimeLabel}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compact Quick Explore */}
          {featuredExplore && (
            <div className="sky-panel rounded-2xl p-3">
              <div className="flex items-center justify-between mb-1.5">
                <h2 className="flex items-center gap-1.5 font-display text-xs font-semibold text-white">
                  <Sparkles className="h-3.5 w-3.5 text-sky-300" />
                  Quick Explore
                </h2>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() =>
                      setQuickIdx((i) => (i - 1 + quickObjects.length) % Math.max(1, quickObjects.length))
                    }
                    aria-label="Previous object"
                    className="flex h-5 w-5 items-center justify-center rounded bg-white/5 text-slate-300 hover:bg-white/15"
                  >
                    <ChevronLeft className="h-3 w-3" />
                  </button>
                  <button
                    onClick={() => setQuickIdx((i) => (i + 1) % Math.max(1, quickObjects.length))}
                    aria-label="Next object"
                    className="flex h-5 w-5 items-center justify-center rounded bg-white/5 text-slate-300 hover:bg-white/15"
                  >
                    <ChevronRight className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <button
                onClick={() => onSelectExploreObject(featuredExplore.id)}
                className="group w-full text-left"
              >
                <div className="overflow-hidden rounded-xl border border-white/10 h-16 w-full bg-black">
                  <img
                    src={
                      featuredExplore.image || '/src/assets/images/andromeda_galaxy_card_1797070061911.jpg'
                    }
                    alt={featuredExplore.name}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] text-sky-300 truncate leading-tight">
                      {featuredExplore.optics.minTelescopeZoom}
                    </p>
                    <p className="truncate text-[11px] font-semibold text-white">{featuredExplore.name}</p>
                  </div>
                  <span className="flex h-7 w-7 items-center justify-center rounded-full border border-indigo-400/45 bg-indigo-500/30 text-sky-100 group-hover:bg-sky-500/40 shrink-0 shadow-[0_0_12px_rgba(99,102,241,0.35)]">
                    <ArrowRight className="h-3 w-3" />
                  </span>
                </div>
              </button>
            </div>
          )}
        </aside>
      </div>

      {/* BOTTOM 3-CARD ROW: Slimmer compact height keeping upper center sky wide open */}
      <section className="relative z-10 grid grid-cols-1 gap-2.5 sm:grid-cols-12 items-stretch">
        {/* Your Observations (4 cols) */}
        <div className="sky-panel rounded-2xl p-2.5 sm:p-3 sm:col-span-4 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-1.5 gap-2">
            <h2 className="flex items-center gap-1.5 font-display text-xs font-semibold text-white">
              <Telescope className="h-3.5 w-3.5 text-sky-300" />
              Your Observations
            </h2>
            <div className="flex items-center gap-2 text-[10px]">
              <button
                onClick={() => onNavigate('observatory')}
                className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200"
              >
                <Award className="h-2.5 w-2.5" />
                <span className="font-mono tabular-nums">{questsCompletedCount}/{questsTotalCount}</span>
              </button>
              <span className="text-slate-600">·</span>
              <button
                onClick={() => onNavigate('observatory')}
                className="inline-flex items-center gap-1 text-rose-300 hover:text-rose-200"
              >
                <Heart className="h-2.5 w-2.5 fill-rose-400/50" />
                <span>Liked ({followedCount})</span>
              </button>
              <span className="text-slate-600">·</span>
              <button
                onClick={() => onNavigate('observatory')}
                className="text-sky-300 hover:text-sky-200"
              >
                Journal
              </button>
            </div>
          </div>

          {latestObservation ? (
            <button
              onClick={() => onOpenObservation(latestObservation)}
              className="flex items-center gap-2.5 rounded-xl bg-slate-950/55 border border-white/10 p-1.5 text-left hover:border-sky-400/40 transition"
            >
              {latestObservation.originalImageData ? (
                <img
                  src={latestObservation.originalImageData}
                  alt={latestObservation.title}
                  referrerPolicy="no-referrer"
                  className="h-11 w-12 rounded-lg object-cover shrink-0"
                />
              ) : (
                <div className="flex h-11 w-12 items-center justify-center rounded-lg bg-indigo-500/15 shrink-0">
                  <Telescope className="h-4 w-4 text-sky-300" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] font-semibold text-white">{latestObservation.title}</p>
                <p className="truncate font-mono text-[9.5px] text-slate-400 tabular-nums">
                  {new Date(latestObservation.observedAt).toLocaleDateString()} · {latestObservation.objectName}
                </p>
                {latestObservation.isReconstructed && (
                  <span className="mt-0.5 inline-block rounded-full bg-violet-500/25 border border-violet-400/35 px-2 py-0.5 text-[9px] font-medium text-violet-200">
                    Enhanced
                  </span>
                )}
              </div>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            </button>
          ) : (
            <button
              onClick={() => onNavigate('astrovision')}
              className="flex items-center gap-2.5 rounded-xl bg-slate-950/50 border border-white/10 p-1.5 text-left hover:border-sky-400/45 transition"
            >
              <img
                src="/src/assets/images/orion_nebula_card_1797070061048.jpg"
                alt="Star Gazing"
                referrerPolicy="no-referrer"
                className="h-11 w-12 rounded-lg object-cover shrink-0"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] font-semibold text-white">Star Gazing – {location.city}</p>
                <p className="truncate font-mono text-[9.5px] text-slate-400 tabular-nums">
                  Tonight · {skyState.bestWindowLabel}
                </p>
                <span className="mt-0.5 inline-block rounded-full bg-violet-500/25 border border-violet-400/35 px-2 py-0.5 text-[9px] font-medium text-violet-200">
                  Enhanced
                </span>
              </div>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            </button>
          )}
        </div>

        {/* Astronomy Timeline – Next 7 Days (5 cols) */}
        <div className="sky-panel rounded-2xl p-2.5 sm:p-3 sm:col-span-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-1">
            <h2 className="flex items-center gap-1.5 font-display text-xs font-semibold text-white">
              <Calendar className="h-3.5 w-3.5 text-violet-300" />
              Astronomy Timeline – Next 7 Days
            </h2>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {sevenDayTimeline.map((day) => (
              <button
                key={day.key}
                onClick={() => (onOpenCalendarDay ? onOpenCalendarDay(day.key) : onNavigate('calendar'))}
                className="flex flex-col items-center gap-0.5 rounded-lg py-0.5 hover:bg-white/5 transition"
              >
                <MoonPhaseGlyph phaseDeg={day.phaseDeg} active={day.isToday} />
                <span className={`text-[9.5px] font-medium ${day.isToday ? 'text-white font-semibold' : 'text-slate-400'}`}>
                  {day.weekday}
                </span>
                <span className="font-mono text-[8.5px] text-slate-400 tabular-nums">{day.dateLabel}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Explore the Universe with SkyTrace AI (3 cols) */}
        <button
          onClick={onOpenAssistant}
          className="sky-ai-card sky-panel-interactive relative overflow-hidden rounded-2xl p-2.5 sm:p-3 text-left sm:col-span-3 flex items-center justify-between gap-2"
        >
          <div className="relative z-10 flex flex-col justify-between h-full min-w-0">
            <div>
              <h2 className="font-display text-xs font-semibold text-white leading-snug">
                Explore the Universe with SkyTrace AI
              </h2>
              <p className="mt-0.5 text-[10px] text-slate-300">Ask anything about the cosmos...</p>
            </div>
            <span className="mt-1.5 inline-flex items-center gap-1 text-sky-300">
              <ArrowRight className="h-3.5 w-3.5" />
            </span>
          </div>
          <CosmicAiCompanionSvg />
        </button>
      </section>

      <DarkSkyPlanner
        location={location}
        weather={weather}
        moonIlluminationPct={skyState.moon.illuminationPct}
      />
    </div>
  );
};
