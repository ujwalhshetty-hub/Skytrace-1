// src/components/TelescopeToolsDrawer.tsx
// Tabbed Smart Observatory Tools inside AstroVisionLab:
// 1. Live Stack (EAA) + Dark Frame + 64-bin Histogram Stretch
// 2. Record Video, Time-Lapse Intervalometer & Planetary Lucky Imaging
// 3. Capture-to-Center Auto-Align, Polar Alignment & Bahtinov Mask
// 4. Tonight's Guided Session Sequencer
import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Aperture,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Circle,
  Compass,
  Crosshair,
  Download,
  Film,
  Layers,
  ListOrdered,
  Loader2,
  Moon,
  Navigation,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Timer,
  Trash2,
  Wand2,
} from 'lucide-react';
import { formatDecDeg, formatRaHours, type TelescopeMountState } from '../lib/telescopeClient.ts';
import {
  formatHoursHM,
  type CenterOffsetResult,
  type HistogramStretch,
  type LuckyStackResult,
  type PolarAlignmentInfo,
  type SequenceActionKind,
  type SequencerStep,
  type TourFilterKind,
} from '../lib/telescopeImaging.ts';
import type { GoToTargetOption } from './TelescopeConnectPanel.tsx';
import {
  computeExposurePlan,
  type FilterBandKind,
  type FrameDiagnosticsResult,
  type TargetClassKind,
} from '../lib/astroDiagnostics.ts';

export type TelescopeToolTab = 'live-stack' | 'record' | 'align' | 'sequencer' | 'diagnostics';

export interface LiveStackStats {
  active: boolean;
  paused: boolean;
  frameCount: number;
  rejectedCount: number;
  avgShiftPx: number;
  snrBoostEst: number;
  elapsedSec: number;
  hasDarkFrame: boolean;
  capturingDark: boolean;
  error: string | null;
}

export interface TimelapseState {
  running: boolean;
  intervalSec: 2 | 5 | 10 | 30 | 60;
  targetCount: 5 | 10 | 20 | 50;
  frames: string[];
  compiling: boolean;
}

export interface RecordingState {
  active: boolean;
  elapsedSec: number;
  lastUrl: string | null;
  lastExt: string;
  error: string | null;
}

interface TelescopeToolsDrawerProps {
  open: boolean;
  activeTab: TelescopeToolTab;
  onChangeTab: (tab: TelescopeToolTab) => void;
  streaming: boolean;
  corsRestricted: boolean;
  mountState: TelescopeMountState;
  gotoTargets: GoToTargetOption[];
  // 1. Live Stack (EAA)
  liveStack: LiveStackStats;
  showStackedCanvas: boolean;
  onToggleShowStackedCanvas: (show: boolean) => void;
  rejectBlurry: boolean;
  onToggleRejectBlurry: (val: boolean) => void;
  histogram: number[];
  stretch: HistogramStretch;
  onChangeStretch: (next: HistogramStretch) => void;
  onAutoStretch: () => void;
  onStartLiveStack: () => void;
  onPauseResumeLiveStack: () => void;
  onStopLiveStack: () => void;
  onResetLiveStack: () => void;
  onCaptureDarkFrame: () => void;
  onClearDarkFrame: () => void;
  onSendLiveStackToAi: () => void;
  onSaveLiveStackPng: () => void;
  onOpenLiveStackDarkroom?: () => void;
  // 2. Record, Time-Lapse & Lucky Imaging
  recording: RecordingState;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onDownloadRecording: () => void;
  timelapse: TimelapseState;
  onChangeTimelapseInterval: (sec: 2 | 5 | 10 | 30 | 60) => void;
  onChangeTimelapseCount: (count: 5 | 10 | 20 | 50) => void;
  onStartTimelapse: () => void;
  onStopTimelapse: () => void;
  onClearTimelapse: () => void;
  onCompileTimelapseVideo: () => void;
  onAnalyzeDataUrl: (dataUrl: string, label: string) => void;
  luckyFrames: 20 | 40 | 60;
  onChangeLuckyFrames: (n: 20 | 40 | 60) => void;
  luckyKeepPct: 20 | 35 | 50;
  onChangeLuckyKeepPct: (pct: 20 | 35 | 50) => void;
  luckyProgress: { phase: 'capturing' | 'stacking'; current: number; total: number } | null;
  lastLuckyResult: LuckyStackResult | null;
  onRunLuckyStack: () => void;
  // 3. Auto-Center, Polar & Bahtinov
  polarInfo: PolarAlignmentInfo;
  showPolarOverlay: boolean;
  onTogglePolarOverlay: () => void;
  invertPolarScope: boolean;
  onToggleInvertPolarScope: () => void;
  showBahtinovOverlay: boolean;
  onToggleBahtinovOverlay: () => void;
  centerInvertEW: boolean;
  onToggleCenterInvertEW: () => void;
  centerInvertNS: boolean;
  onToggleCenterInvertNS: () => void;
  centerResult: CenterOffsetResult | null;
  centerBusy: boolean;
  onMeasureCenterOffset: (targetName: string) => void;
  onApplyCenterNudge: (raHours: number, decDeg: number, targetName: string) => void;
  onOpenMountConnect: () => void;
  // 4. Guided Sequencer
  tourFilter: TourFilterKind;
  onChangeTourFilter: (f: TourFilterKind) => void;
  steps: SequencerStep[];
  onBuildTour: (f: TourFilterKind) => void;
  onAddStep: (target: GoToTargetOption) => void;
  onRemoveStep: (id: string) => void;
  onMoveStep: (id: string, dir: -1 | 1) => void;
  onChangeStepAction: (id: string, action: SequenceActionKind) => void;
  onSetActiveStep: (id: string) => void;
  onToggleStepDone: (id: string) => void;
  onRunStepSlew: (step: SequencerStep) => void;
  onRunStepAction: (step: SequencerStep) => void;
  onRunAutoStep: (step: SequencerStep) => void;
  autoStepBusy: boolean;
  // 5. Optical Diagnostics (HFR/FWHM, 3x3 tilt, drift)
  diagnostics?: FrameDiagnosticsResult | null;
  hfrHistory?: number[];
  liveDiagActive?: boolean;
  onRunDiagnostics?: () => void;
  onToggleLiveDiagnostics?: () => void;
  onResetDriftAnchor?: () => void;
  hasCapturedImage?: boolean;
  onOpenCapturedDarkroom?: () => void;
  defaultFRatio?: number;
}

const TOOL_TABS: Array<{ id: TelescopeToolTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'live-stack', label: 'Live Stack', icon: Layers },
  { id: 'record', label: 'Record & Lucky', icon: Film },
  { id: 'align', label: 'Align & Center', icon: Crosshair },
  { id: 'sequencer', label: 'Tour Sequencer', icon: ListOrdered },
  { id: 'diagnostics', label: 'Diagnostics', icon: Activity },
];

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const TelescopeToolsDrawer: React.FC<TelescopeToolsDrawerProps> = (props) => {
  const {
    open,
    activeTab,
    onChangeTab,
    streaming,
    corsRestricted,
    mountState,
    gotoTargets,
    liveStack,
    histogram,
    stretch,
    recording,
    timelapse,
    polarInfo,
    centerResult,
    steps,
  } = props;

  const [addTargetId, setAddTargetId] = useState(gotoTargets[0]?.id ?? '');
  const [centerTargetName, setCenterTargetName] = useState('');
  const [expFRatio, setExpFRatio] = useState<number>(() => props.defaultFRatio && props.defaultFRatio > 1 ? Math.round(props.defaultFRatio * 10) / 10 : 6);
  const [expBortle, setExpBortle] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('skytrace_bortle_class'));
      if (Number.isInteger(saved) && saved >= 1 && saved <= 9) return saved;
    } catch {
      // ignore
    }
    return 5;
  });
  const [expFilter, setExpFilter] = useState<FilterBandKind>('broadband');
  const [expTarget, setExpTarget] = useState<TargetClassKind>('bright-dso');
  const [expTracked, setExpTracked] = useState<boolean>(true);
  const exposurePlan = useMemo(
    () => computeExposurePlan({ fRatio: expFRatio, bortle: expBortle, filter: expFilter, target: expTarget, tracked: expTracked }),
    [expFRatio, expBortle, expFilter, expTarget, expTracked],
  );

  const activeSeqStep = useMemo(() => steps.find((s) => s.status === 'active') ?? steps[0] ?? null, [steps]);
  const effectiveCenterName = centerTargetName || activeSeqStep?.name || 'Centered Target';
  const effectiveAddTarget = gotoTargets.find((t) => t.id === addTargetId) ?? gotoTargets[0] ?? null;

  if (!open) return null;

  const canReadPixels = streaming && !corsRestricted;

  return (
    <div className="border-t border-white/10 pt-3.5 space-y-3.5 text-xs">
      <div
        role="tablist"
        aria-label="Smart observatory tools"
        className="flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-slate-950/85 p-1"
      >
        {TOOL_TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChangeTab(t.id)}
              className={`flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                active ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. CONTINUOUS LIVE STACK (EAA) */}
      {activeTab === 'live-stack' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {!liveStack.active ? (
                <button
                  type="button"
                  disabled={!canReadPixels || liveStack.capturingDark}
                  onClick={props.onStartLiveStack}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{liveStack.frameCount > 0 ? 'Continue Live Stack' : 'Start Live Stack'}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={props.onPauseResumeLiveStack}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 font-medium text-amber-100 hover:bg-amber-500/30"
                  >
                    {liveStack.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    <span>{liveStack.paused ? 'Resume' : 'Pause'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={props.onStopLiveStack}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-400/45 bg-rose-500/15 px-3 py-1.5 font-medium text-rose-100 hover:bg-rose-500/25"
                  >
                    <Square className="h-3.5 w-3.5" />
                    <span>Stop</span>
                  </button>
                </>
              )}

              {liveStack.frameCount > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => props.onToggleShowStackedCanvas(!props.showStackedCanvas)}
                    className="min-h-[38px] rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-slate-200 hover:bg-white/10"
                  >
                    {props.showStackedCanvas ? 'Viewing Stack' : 'Viewing Raw'}
                  </button>
                  <button
                    type="button"
                    onClick={props.onResetLiveStack}
                    aria-label="Reset live stack"
                    className="flex min-h-[38px] items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-slate-300 hover:bg-white/10"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset</span>
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={!canReadPixels || liveStack.capturingDark || liveStack.active}
                onClick={liveStack.hasDarkFrame ? props.onClearDarkFrame : props.onCaptureDarkFrame}
                title="Cover your telescope dust cap and capture a 5-frame dark master to subtract hot pixels"
                className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-medium disabled:opacity-45 ${
                  liveStack.hasDarkFrame
                    ? 'border-violet-400/50 bg-violet-500/20 text-violet-100'
                    : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {liveStack.capturingDark ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Moon className="h-3.5 w-3.5" />}
                <span>
                  {liveStack.capturingDark
                    ? 'Capturing Dark...'
                    : liveStack.hasDarkFrame
                      ? 'Dark Master Active (Clear)'
                      : 'Capture Dark Frame'}
                </span>
              </button>
            </div>

            {liveStack.frameCount > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {props.onOpenLiveStackDarkroom && (
                  <button
                    type="button"
                    onClick={props.onOpenLiveStackDarkroom}
                    className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-violet-400/45 bg-violet-500/15 px-3 py-1.5 text-violet-100 hover:bg-violet-500/25"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>Darkroom</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={props.onSaveLiveStackPng}
                  className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-slate-200 hover:bg-white/10"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Save PNG</span>
                </button>
                <button
                  type="button"
                  onClick={props.onSendLiveStackToAi}
                  className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-sky-400"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Analyze Stack</span>
                </button>
              </div>
            )}
          </div>

          {!canReadPixels && (
            <p className="text-[11px] text-slate-400">
              {corsRestricted
                ? 'Live stacking requires pixel access, which is blocked by cross-origin headers on this stream. Switch to App Window capture or enable CORS.'
                : 'Start your camera, USB eyepiece, or telescope app window above to begin continuous live stacking.'}
            </p>
          )}

          {liveStack.error && <p className="text-[11px] text-rose-300">{liveStack.error}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-300 tabular-nums">
            <span>
              Frames: <strong className="text-white">{liveStack.frameCount}</strong>
              {liveStack.rejectedCount > 0 ? ` (${liveStack.rejectedCount} dropped)` : ''} · Time{' '}
              {formatDuration(liveStack.elapsedSec)} · SNR ~{liveStack.snrBoostEst.toFixed(2)}× · Drift{' '}
              {liveStack.avgShiftPx}px
            </span>
            <label className="flex items-center gap-1.5 font-sans text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={props.rejectBlurry}
                onChange={(e) => props.onToggleRejectBlurry(e.target.checked)}
                className="h-3.5 w-3.5 accent-sky-400"
              />
              <span>Auto-drop blurry frames</span>
            </label>
          </div>

          {/* Live 64-bin Histogram + Stretch Sliders */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12 items-center border-t border-white/10 pt-3">
            <div className="md:col-span-5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Luminance Histogram</span>
                <button
                  type="button"
                  disabled={liveStack.frameCount === 0}
                  onClick={props.onAutoStretch}
                  className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 disabled:opacity-40"
                >
                  <Wand2 className="h-3 w-3" />
                  <span>Auto-Stretch</span>
                </button>
              </div>
              <div className="relative h-20 w-full overflow-hidden rounded-lg border border-white/10 bg-[#02040a] p-1">
                <svg viewBox="0 0 64 100" preserveAspectRatio="none" className="h-full w-full">
                  {histogram.map((val, idx) => (
                    <rect
                      key={idx}
                      x={idx}
                      y={100 - Math.max(1, val * 98)}
                      width={0.88}
                      height={Math.max(1, val * 98)}
                      fill="rgba(125, 211, 252, 0.72)"
                    />
                  ))}
                  <line
                    x1={stretch.blackPoint * 64}
                    y1={0}
                    x2={stretch.blackPoint * 64}
                    y2={100}
                    stroke="#f87171"
                    strokeWidth={0.8}
                  />
                  <line
                    x1={stretch.whitePoint * 64}
                    y1={0}
                    x2={stretch.whitePoint * 64}
                    y2={100}
                    stroke="#34d399"
                    strokeWidth={0.8}
                  />
                </svg>
              </div>
            </div>

            <div className="md:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2.5 text-[11px]">
              <label className="space-y-1">
                <div className="flex justify-between text-slate-300">
                  <span>Black Point</span>
                  <span className="font-mono tabular-nums">{Math.round(stretch.blackPoint * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.85}
                  step={0.01}
                  value={stretch.blackPoint}
                  onChange={(e) =>
                    props.onChangeStretch({
                      ...stretch,
                      blackPoint: Math.min(Number(e.target.value), stretch.whitePoint - 0.1),
                    })
                  }
                  className="w-full accent-rose-400"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-slate-300">
                  <span>Midtone Lift</span>
                  <span className="font-mono tabular-nums">{stretch.midtone.toFixed(2)}γ</span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={2.4}
                  step={0.02}
                  value={stretch.midtone}
                  onChange={(e) => props.onChangeStretch({ ...stretch, midtone: Number(e.target.value) })}
                  className="w-full accent-sky-400"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-slate-300">
                  <span>White Point</span>
                  <span className="font-mono tabular-nums">{Math.round(stretch.whitePoint * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.01}
                  value={stretch.whitePoint}
                  onChange={(e) =>
                    props.onChangeStretch({
                      ...stretch,
                      whitePoint: Math.max(Number(e.target.value), stretch.blackPoint + 0.1),
                    })
                  }
                  className="w-full accent-emerald-400"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-slate-300">
                  <span>Color Saturation</span>
                  <span className="font-mono tabular-nums">{Math.round(stretch.saturation * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.8}
                  step={0.05}
                  value={stretch.saturation}
                  onChange={(e) => props.onChangeStretch({ ...stretch, saturation: Number(e.target.value) })}
                  className="w-full accent-violet-400"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* 2. RECORD VIDEO, TIME-LAPSE & LUCKY IMAGING */}
      {activeTab === 'record' && (
        <div className="space-y-4">
          {/* Live Video Recording */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-white">Live Video Recording</p>
              <p className="text-[11px] text-slate-400">
                Save raw live telescope footage (with current flip/rotation) directly to your device.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!recording.active ? (
                <button
                  type="button"
                  disabled={!canReadPixels}
                  onClick={props.onStartRecording}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-rose-500 px-3.5 py-1.5 font-semibold text-white hover:bg-rose-400 disabled:opacity-45"
                >
                  <Circle className="h-3 w-3 fill-current" />
                  <span>Start Recording</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={props.onStopRecording}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-400 bg-rose-500/25 px-3.5 py-1.5 font-mono font-semibold text-rose-100 tabular-nums"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop · {formatDuration(recording.elapsedSec)}</span>
                </button>
              )}
              {recording.lastUrl && !recording.active && (
                <button
                  type="button"
                  onClick={props.onDownloadRecording}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-slate-200 hover:bg-white/10"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download .{recording.lastExt}</span>
                </button>
              )}
            </div>
          </div>
          {recording.error && <p className="text-[11px] text-rose-300">{recording.error}</p>}

          {/* Planetary Lucky Imaging */}
          <div className="border-t border-white/10 pt-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-white">Planetary &amp; Lunar Lucky Imaging</p>
              <p className="text-[11px] text-slate-400">
                Captures a rapid burst, scores sharpness, drops turbulent frames, and stacks only the crispest subset.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={props.luckyFrames}
                onChange={(e) => props.onChangeLuckyFrames(Number(e.target.value) as 20 | 40 | 60)}
                aria-label="Lucky imaging total frames"
                className="min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1 text-xs text-white"
              >
                <option value={20}>20 frames</option>
                <option value={40}>40 frames</option>
                <option value={60}>60 frames</option>
              </select>
              <select
                value={props.luckyKeepPct}
                onChange={(e) => props.onChangeLuckyKeepPct(Number(e.target.value) as 20 | 35 | 50)}
                aria-label="Sharpest frames percentage to keep"
                className="min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1 text-xs text-white"
              >
                <option value={20}>Keep best 20%</option>
                <option value={35}>Keep best 35%</option>
                <option value={50}>Keep best 50%</option>
              </select>
              <button
                type="button"
                disabled={!canReadPixels || Boolean(props.luckyProgress)}
                onClick={props.onRunLuckyStack}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-violet-500 px-3.5 py-1.5 font-semibold text-white hover:bg-violet-400 disabled:opacity-45"
              >
                {props.luckyProgress ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Aperture className="h-3.5 w-3.5" />}
                <span>
                  {props.luckyProgress
                    ? `${props.luckyProgress.phase === 'capturing' ? 'Capturing' : 'Stacking'} ${props.luckyProgress.current}/${props.luckyProgress.total}`
                    : 'Run Lucky Stack'}
                </span>
              </button>
            </div>
          </div>
          {props.lastLuckyResult && (
            <p className="font-mono text-[11px] text-violet-200 tabular-nums">
              Last lucky stack: kept {props.lastLuckyResult.framesKept}/{props.lastLuckyResult.totalCaptured} sharpest ·
              Peak {props.lastLuckyResult.bestSharpness} vs Median {props.lastLuckyResult.medianSharpness} · SNR ~
              {props.lastLuckyResult.snrBoostEst}×
            </p>
          )}

          {/* Time-Lapse Intervalometer */}
          <div className="border-t border-white/10 pt-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-white">Time-Lapse Intervalometer</p>
                <p className="text-[11px] text-slate-400">
                  Capture spaced frames for eclipses, Moon rises, or Jupiter’s rotation, then export as a video clip.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={timelapse.intervalSec}
                  disabled={timelapse.running}
                  onChange={(e) => props.onChangeTimelapseInterval(Number(e.target.value) as 2 | 5 | 10 | 30 | 60)}
                  aria-label="Interval between frames"
                  className="min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2 py-1 text-xs text-white"
                >
                  {[2, 5, 10, 30, 60].map((s) => (
                    <option key={s} value={s}>
                      Every {s}s
                    </option>
                  ))}
                </select>
                <select
                  value={timelapse.targetCount}
                  disabled={timelapse.running}
                  onChange={(e) => props.onChangeTimelapseCount(Number(e.target.value) as 5 | 10 | 20 | 50)}
                  aria-label="Total intervalometer frames"
                  className="min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2 py-1 text-xs text-white"
                >
                  {[5, 10, 20, 50].map((n) => (
                    <option key={n} value={n}>
                      {n} shots
                    </option>
                  ))}
                </select>
                {!timelapse.running ? (
                  <button
                    type="button"
                    disabled={!canReadPixels}
                    onClick={props.onStartTimelapse}
                    className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/20 px-3 py-1.5 font-medium text-sky-100 hover:bg-sky-500/30 disabled:opacity-45"
                  >
                    <Timer className="h-3.5 w-3.5" />
                    <span>Start Sequence</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={props.onStopTimelapse}
                    className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-400/45 bg-rose-500/20 px-3 py-1.5 font-mono text-rose-100 tabular-nums"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>
                      Stop ({timelapse.frames.length}/{timelapse.targetCount})
                    </span>
                  </button>
                )}
              </div>
            </div>

            {timelapse.frames.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {timelapse.frames.slice(-16).map((src, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => props.onAnalyzeDataUrl(src, `Time-Lapse Frame #${idx + 1}`)}
                      title="Click to analyze this frame in AstroVision"
                      className="h-14 w-20 shrink-0 overflow-hidden rounded-md border border-white/15 bg-black hover:border-sky-400"
                    >
                      <img src={src} alt={`Time-lapse frame ${idx + 1}`} className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px]">
                  <span className="font-mono text-slate-400 tabular-nums">
                    {timelapse.frames.length} captured (click any thumbnail to inspect)
                  </span>
                  <button
                    type="button"
                    disabled={timelapse.running || timelapse.compiling || timelapse.frames.length < 2}
                    onClick={props.onCompileTimelapseVideo}
                    className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 disabled:opacity-40"
                  >
                    <Download className="h-3 w-3" />
                    <span>{timelapse.compiling ? 'Exporting video...' : 'Export Time-Lapse Video'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={timelapse.running}
                    onClick={props.onClearTimelapse}
                    className="text-rose-300 hover:text-rose-200 disabled:opacity-40"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. AUTO-CENTER, POLAR ALIGNMENT & BAHTINOV */}
      {activeTab === 'align' && (
        <div className="space-y-4">
          {/* Polar Alignment & Bahtinov Overlays */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-white">Polar Alignment ({polarInfo.hemisphere === 'north' ? 'Northern' : 'Southern'})</p>
                <button
                  type="button"
                  onClick={props.onTogglePolarOverlay}
                  className={`min-h-[34px] rounded-lg border px-3 py-1 text-[11px] font-medium ${
                    props.showPolarOverlay
                      ? 'border-sky-400/55 bg-sky-500/20 text-sky-100'
                      : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {props.showPolarOverlay ? 'Hide Reticle' : 'Show Polar Reticle'}
                </button>
              </div>
              <p className="font-mono text-[11px] text-sky-200 tabular-nums">
                Alt {polarInfo.altitudeDeg}° · Place {polarInfo.starName} at <strong className="text-white">{polarInfo.clockLabel}</strong> · HA{' '}
                {formatHoursHM(polarInfo.hourAngleHours)} · LST {formatHoursHM(polarInfo.lstHours)}
              </p>
              <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={props.invertPolarScope}
                  onChange={props.onToggleInvertPolarScope}
                  className="h-3.5 w-3.5 accent-sky-400"
                />
                <span>Inverted optical polar scope (180° flip)</span>
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-white">Bahtinov Focus Mask Guide</p>
                <button
                  type="button"
                  onClick={props.onToggleBahtinovOverlay}
                  className={`min-h-[34px] rounded-lg border px-3 py-1 text-[11px] font-medium ${
                    props.showBahtinovOverlay
                      ? 'border-amber-400/55 bg-amber-500/20 text-amber-100'
                      : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {props.showBahtinovOverlay ? 'Hide Guide' : 'Show Bahtinov Guide'}
                </button>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                With a Bahtinov mask on your telescope, zoom in 2×–4× on a bright star and turn the focuser until the middle diffraction spike sits centered inside the X.
              </p>
            </div>
          </div>

          {/* Capture -> Solve -> Auto-Center */}
          <div className="border-t border-white/10 pt-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-white">Capture → Measure → Auto-Center</p>
                <p className="text-[11px] text-slate-400">
                  Snaps a live frame, finds the brightest target centroid, measures angular offset from center, and sends a corrective nudge to your GoTo mount.
                </p>
              </div>
              {!mountState.connected && (
                <button
                  type="button"
                  onClick={props.onOpenMountConnect}
                  className="min-h-[34px] rounded-lg border border-sky-400/45 bg-sky-500/15 px-3 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/25"
                >
                  Link GoTo Mount
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={centerTargetName}
                onChange={(e) => setCenterTargetName(e.target.value)}
                placeholder={activeSeqStep ? `Target: ${activeSeqStep.name}` : 'Target label (optional)'}
                className="min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1 text-xs text-white placeholder:text-slate-500"
              />
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input type="checkbox" checked={props.centerInvertEW} onChange={props.onToggleCenterInvertEW} className="accent-sky-400" />
                <span>Invert E/W</span>
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input type="checkbox" checked={props.centerInvertNS} onChange={props.onToggleCenterInvertNS} className="accent-sky-400" />
                <span>Invert N/S</span>
              </label>
              <button
                type="button"
                disabled={!canReadPixels || props.centerBusy}
                onClick={() => props.onMeasureCenterOffset(effectiveCenterName)}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-1.5 font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-45"
              >
                {props.centerBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Crosshair className="h-3.5 w-3.5" />}
                <span>Snap &amp; Measure Offset</span>
              </button>
            </div>

            {centerResult && (
              <div className="flex flex-wrap items-center gap-4 pt-1">
                {centerResult.snapshotDataUrl && (
                  <img
                    src={centerResult.snapshotDataUrl}
                    alt="Measured center offset frame"
                    className="h-24 w-36 rounded-lg border border-white/15 object-cover bg-black"
                  />
                )}
                <div className="space-y-1.5 flex-1 min-w-[200px]">
                  {centerResult.ok ? (
                    <>
                      <p className="font-mono text-[11px] text-amber-200 tabular-nums">
                        Offset: {centerResult.totalOffsetArcmin}′ (ΔX {centerResult.offsetXDeg > 0 ? '+' : ''}
                        {centerResult.offsetXDeg.toFixed(2)}°, ΔY {centerResult.offsetYDeg > 0 ? '+' : ''}
                        {centerResult.offsetYDeg.toFixed(2)}°) · SNR {centerResult.peakSnr}
                      </p>
                      <p className="font-mono text-[10.5px] text-slate-400 tabular-nums">
                        Corrected target: RA {formatRaHours(centerResult.suggestedRaHours)} · Dec{' '}
                        {formatDecDeg(centerResult.suggestedDecDeg)}
                      </p>
                      <button
                        type="button"
                        disabled={!mountState.connected}
                        onClick={() =>
                          props.onApplyCenterNudge(
                            centerResult.suggestedRaHours,
                            centerResult.suggestedDecDeg,
                            centerResult.targetName,
                          )
                        }
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
                      >
                        <Compass className="h-3.5 w-3.5" />
                        <span>{mountState.connected ? 'Nudge Mount to Center' : 'Connect Mount to Apply Nudge'}</span>
                      </button>
                    </>
                  ) : (
                    <p className="flex items-start gap-1.5 text-[11px] text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>{centerResult.error}</span>
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. TONIGHT'S GUIDED SESSION SEQUENCER */}
      {activeTab === 'sequencer' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={props.tourFilter}
                onChange={(e) => props.onChangeTourFilter(e.target.value as TourFilterKind)}
                aria-label="Tour target mix"
                className="min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1 text-xs text-white"
              >
                <option value="mix">Best Mix Tonight</option>
                <option value="solar-system">Planets &amp; Moon</option>
                <option value="deep-sky">Deep Sky (Nebulae &amp; Galaxies)</option>
                <option value="messier">Messier Sprint</option>
              </select>
              <button
                type="button"
                onClick={() => props.onBuildTour(props.tourFilter)}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap"
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>Auto-Build Tonight’s Tour</span>
              </button>
            </div>

            {effectiveAddTarget && (
              <div className="flex items-center gap-1.5">
                <select
                  value={effectiveAddTarget.id}
                  onChange={(e) => setAddTargetId(e.target.value)}
                  aria-label="Add target to sequence"
                  className="min-h-[36px] max-w-[180px] rounded-lg border border-white/15 bg-slate-950/90 px-2 py-1 text-xs text-white"
                >
                  {gotoTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({Math.round(t.altitudeDeg)}°)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => props.onAddStep(effectiveAddTarget)}
                  aria-label="Add selected target"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          {steps.length === 0 ? (
            <p className="text-[11px] text-slate-400 py-2">
              No targets queued yet. Click <strong>Auto-Build Tonight’s Tour</strong> to rank the highest, cleanest above-horizon objects (Sun excluded) away from bright moonlight.
            </p>
          ) : (
            <div className="divide-y divide-white/10 border-t border-white/10">
              {steps.map((step, idx) => {
                const isActive = step.status === 'active';
                const isDone = step.status === 'done';
                return (
                  <div
                    key={step.id}
                    className={`flex flex-wrap items-center justify-between gap-2.5 py-2.5 px-1.5 ${
                      isActive ? 'bg-sky-500/[0.07]' : ''
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-[200px] flex-1">
                      <button
                        type="button"
                        onClick={() => props.onToggleStepDone(step.id)}
                        aria-label={isDone ? `Mark ${step.name} pending` : `Mark ${step.name} done`}
                        className="mt-0.5 text-slate-400 hover:text-emerald-300"
                      >
                        {isDone ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <Circle className="h-4 w-4" />}
                      </button>
                      <button type="button" onClick={() => props.onSetActiveStep(step.id)} className="text-left min-w-0">
                        <p className={`font-semibold truncate ${isDone ? 'text-slate-500 line-through' : 'text-white'}`}>
                          {idx + 1}. {step.name}
                          {isActive && <span className="ml-2 font-mono text-[10px] font-normal text-sky-300">Current</span>}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate font-mono tabular-nums">
                          {step.note} · Moon {step.moonSepDeg}° away
                        </p>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value={step.action}
                        onChange={(e) => props.onChangeStepAction(step.id, e.target.value as SequenceActionKind)}
                        aria-label={`Action for ${step.name}`}
                        className="min-h-[32px] rounded-md border border-white/15 bg-slate-950/90 px-2 py-1 text-[11px] text-slate-200"
                      >
                        <option value="capture">Capture</option>
                        <option value="stack-10">Stack 10×</option>
                        <option value="lucky-40">Lucky 40</option>
                        <option value="live-stack">Live Stack</option>
                      </select>
                      <button
                        type="button"
                        disabled={!mountState.connected}
                        onClick={() => props.onRunStepSlew(step)}
                        title={mountState.connected ? `Slew mount to ${step.name}` : 'Connect GoTo mount to slew'}
                        className="min-h-[32px] rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-sky-500/20 disabled:opacity-35 inline-flex items-center gap-1"
                      >
                        <Navigation className="h-3 w-3" />
                        <span>Slew</span>
                      </button>
                      <button
                        type="button"
                        disabled={!canReadPixels || props.autoStepBusy}
                        onClick={() => props.onRunStepAction(step)}
                        className="min-h-[32px] rounded-md border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-35"
                      >
                        Run
                      </button>
                      {isActive && mountState.connected && canReadPixels && (
                        <button
                          type="button"
                          disabled={props.autoStepBusy}
                          onClick={() => props.onRunAutoStep(step)}
                          title="Slew, settle 3s, capture/stack, and advance"
                          className="min-h-[32px] rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
                        >
                          {props.autoStepBusy ? 'Running...' : 'Slew & Run'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => props.onMoveStep(step.id, -1)}
                        aria-label="Move up"
                        className="p-1 text-slate-400 hover:text-white disabled:opacity-25"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === steps.length - 1}
                        onClick={() => props.onMoveStep(step.id, 1)}
                        aria-label="Move down"
                        className="p-1 text-slate-400 hover:text-white disabled:opacity-25"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => props.onRemoveStep(step.id)}
                        aria-label={`Remove ${step.name}`}
                        className="p-1 text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 5. OPTICAL DIAGNOSTICS & EXPOSURE PLANNER */}
      {activeTab === 'diagnostics' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-white">Star Quality, HFR/FWHM &amp; 3×3 Sensor Tilt</p>
              <p className="text-[11px] text-slate-400">
                Measures isolated unsaturated stars on the live feed or latest captured frame to verify focus, tracking roundness, and field flatness.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {props.onRunDiagnostics && (
                <button
                  type="button"
                  disabled={!canReadPixels && !props.hasCapturedImage}
                  onClick={props.onRunDiagnostics}
                  className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/15 px-3 py-1 font-medium text-sky-100 hover:bg-sky-500/25 disabled:opacity-45"
                >
                  <Activity className="h-3.5 w-3.5" />
                  <span>Inspect Frame</span>
                </button>
              )}
              {props.onToggleLiveDiagnostics && canReadPixels && (
                <button
                  type="button"
                  onClick={props.onToggleLiveDiagnostics}
                  className={`flex min-h-[34px] items-center gap-1.5 rounded-lg border px-3 py-1 font-medium ${
                    props.liveDiagActive
                      ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100'
                      : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <span>{props.liveDiagActive ? 'Stop Live HFR' : 'Monitor Live HFR'}</span>
                </button>
              )}
              {props.onOpenCapturedDarkroom && props.hasCapturedImage && (
                <button
                  type="button"
                  onClick={props.onOpenCapturedDarkroom}
                  className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-violet-400/45 bg-violet-500/15 px-3 py-1 font-medium text-violet-100 hover:bg-violet-500/25"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Open Darkroom</span>
                </button>
              )}
            </div>
          </div>

          {props.diagnostics ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                  <div className="rounded-lg border border-white/10 bg-slate-950/70 p-2.5">
                    <span className="font-sans text-[10px] text-slate-400 block">Stars Detected</span>
                    <span className="text-base font-semibold text-white">{props.diagnostics.starCount}</span>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-slate-950/70 p-2.5">
                    <span className="font-sans text-[10px] text-slate-400 block">Median HFR</span>
                    <span className="text-base font-semibold text-sky-300">
                      {props.diagnostics.medianHfrPx !== null ? `${props.diagnostics.medianHfrPx} px` : '—'}
                    </span>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-slate-950/70 p-2.5">
                    <span className="font-sans text-[10px] text-slate-400 block">Median FWHM</span>
                    <span className="text-base font-semibold text-white">
                      {props.diagnostics.medianFwhmPx !== null ? `${props.diagnostics.medianFwhmPx} px` : '—'}
                    </span>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-slate-950/70 p-2.5">
                    <span className="font-sans text-[10px] text-slate-400 block">Eccentricity</span>
                    <span className="text-base font-semibold text-white">
                      {props.diagnostics.medianEccentricity !== null ? props.diagnostics.medianEccentricity : '—'}
                    </span>
                    <span className="font-sans text-[9.5px] text-slate-400 block">{props.diagnostics.roundnessLabel}</span>
                  </div>
                </div>

                {/* Live HFR V-curve trend sparkline */}
                {props.hfrHistory && props.hfrHistory.length >= 2 && (
                  <div className="rounded-lg border border-white/10 bg-slate-950/70 p-2.5 space-y-1">
                    <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                      <span>Focus HFR Trend (lower = sharper)</span>
                      <span className="font-mono tabular-nums text-sky-300">
                        Best {Math.min(...props.hfrHistory).toFixed(2)} px
                      </span>
                    </div>
                    <svg viewBox="0 0 320 52" className="h-[52px] w-full">
                      {(() => {
                        const vals = props.hfrHistory;
                        const minV = Math.min(...vals);
                        const maxV = Math.max(minV + 0.2, ...vals);
                        const step = 310 / Math.max(1, vals.length - 1);
                        const d = vals
                          .map((v, i) => `${i === 0 ? 'M' : 'L'} ${(5 + i * step).toFixed(1)} ${(46 - ((v - minV) / (maxV - minV)) * 38).toFixed(1)}`)
                          .join(' ');
                        return <path d={d} fill="none" stroke="#38bdf8" strokeWidth="1.8" />;
                      })()}
                    </svg>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                  <span>{props.diagnostics.tiltVerdict}</span>
                  {props.diagnostics.driftTotalPx !== null && (
                    <span className="font-mono tabular-nums text-amber-200">
                      Drift Δ {props.diagnostics.driftTotalPx} px ({props.diagnostics.driftDxPx}, {props.diagnostics.driftDyPx})
                      {props.onResetDriftAnchor && (
                        <button
                          type="button"
                          onClick={props.onResetDriftAnchor}
                          className="ml-2 font-sans text-sky-300 hover:underline"
                        >
                          Zero
                        </button>
                      )}
                    </span>
                  )}
                </div>
              </div>

              {/* 3x3 Sensor Tilt Matrix */}
              <div className="lg:col-span-5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>3×3 Field Flatness / Tilt (HFR px)</span>
                  {props.diagnostics.cornerDeltaPct !== null && (
                    <span className="font-mono tabular-nums text-slate-200">
                      Corners {props.diagnostics.cornerDeltaPct > 0 ? '+' : ''}
                      {props.diagnostics.cornerDeltaPct}% vs center
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5 font-mono text-center tabular-nums">
                  {props.diagnostics.tiltCells.map((cell) => (
                    <div
                      key={cell.label}
                      className={`rounded-lg border p-2 ${
                        cell.label === 'C'
                          ? 'border-sky-400/45 bg-sky-500/10'
                          : 'border-white/10 bg-slate-950/70'
                      }`}
                    >
                      <span className="text-[9.5px] text-slate-500 block">{cell.label}</span>
                      <span className="text-xs font-semibold text-white">
                        {cell.medianHfrPx !== null ? cell.medianHfrPx.toFixed(2) : '—'}
                      </span>
                      <span className="text-[9px] text-slate-500 block">{cell.starCount}★</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-slate-400">
              {canReadPixels || props.hasCapturedImage
                ? 'Click Inspect Frame or start Monitor Live HFR to measure focus sharpness, eccentricity, and sensor tilt.'
                : 'Open your camera/telescope feed or load a night-sky photo to run star diagnostics.'}
            </p>
          )}

          {/* Smart Exposure & Integration Calculator */}
          <div className="border-t border-white/10 pt-3.5 space-y-3">
            <p className="font-semibold text-white">Exposure &amp; Integration Estimator</p>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
              <label className="space-y-1">
                <span className="text-slate-400">f-ratio</span>
                <input
                  type="number"
                  min={1.4}
                  max={20}
                  step={0.1}
                  value={expFRatio}
                  onChange={(e) => setExpFRatio(Math.max(1.4, Math.min(20, Number(e.target.value) || 6)))}
                  className="w-full min-h-[34px] rounded-lg border border-white/15 bg-slate-950/90 px-2 font-mono text-white tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Bortle</span>
                <select
                  value={expBortle}
                  onChange={(e) => setExpBortle(Number(e.target.value))}
                  className="w-full min-h-[34px] rounded-lg border border-white/15 bg-slate-950/90 px-2 text-white"
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((b) => (
                    <option key={b} value={b}>Bortle {b}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Filter</span>
                <select
                  value={expFilter}
                  onChange={(e) => setExpFilter(e.target.value as FilterBandKind)}
                  className="w-full min-h-[34px] rounded-lg border border-white/15 bg-slate-950/90 px-2 text-white"
                >
                  <option value="broadband">UV/IR Broadband</option>
                  <option value="uhc-cls">UHC / CLS</option>
                  <option value="dual-narrowband">Dual-Band Ha/OIII</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Target</span>
                <select
                  value={expTarget}
                  onChange={(e) => setExpTarget(e.target.value as TargetClassKind)}
                  className="w-full min-h-[34px] rounded-lg border border-white/15 bg-slate-950/90 px-2 text-white"
                >
                  <option value="bright-dso">Bright Nebula</option>
                  <option value="galaxy">Galaxy</option>
                  <option value="faint-nebula">Faint Nebula</option>
                  <option value="cluster">Star Cluster</option>
                  <option value="lunar-planet">Moon / Planet</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Mount</span>
                <select
                  value={expTracked ? 'tracked' : 'untracked'}
                  onChange={(e) => setExpTracked(e.target.value === 'tracked')}
                  className="w-full min-h-[34px] rounded-lg border border-white/15 bg-slate-950/90 px-2 text-white"
                >
                  <option value="tracked">Tracked / GoTo</option>
                  <option value="untracked">Untracked Tripod</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-200 tabular-nums">
              <span>
                Sub: <strong className="text-sky-300">{exposurePlan.subRangeLabel}</strong>
                <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
                Clean stack: <strong className="text-white">{exposurePlan.minTotalMin} min</strong> (~{exposurePlan.minFrames} frames)
                <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
                Deep stack: <strong className="text-emerald-300">{exposurePlan.deepTotalMin} min</strong> (~{exposurePlan.deepFrames} frames)
              </span>
            </div>
            <p className="text-[10.5px] text-slate-400">{exposurePlan.note}</p>
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Viewfinder Overlays: Polar Scope Clock Reticle & Bahtinov Focus Mask Guide
// ---------------------------------------------------------------------------
export const PolarScopeOverlay: React.FC<{ info: PolarAlignmentInfo; inverted: boolean }> = ({ info, inverted }) => {
  const rad = ((info.clockAngleDeg - 90) * Math.PI) / 180;
  const r = 68;
  const sx = 100 + Math.cos(rad) * r;
  const sy = 100 + Math.sin(rad) * r;

  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <svg viewBox="0 0 200 200" className="h-56 w-56 sm:h-64 sm:w-64">
        <circle cx="100" cy="100" r={r} fill="none" stroke="rgba(248, 113, 113, 0.65)" strokeWidth="1.2" />
        <circle cx="100" cy="100" r={r - 6} fill="none" stroke="rgba(248, 113, 113, 0.25)" strokeWidth="0.7" />
        <circle cx="100" cy="100" r={r + 6} fill="none" stroke="rgba(248, 113, 113, 0.25)" strokeWidth="0.7" />
        <line x1="100" y1="12" x2="100" y2="188" stroke="rgba(248, 113, 113, 0.35)" strokeWidth="0.8" />
        <line x1="12" y1="100" x2="188" y2="100" stroke="rgba(248, 113, 113, 0.35)" strokeWidth="0.8" />
        <text x="100" y="22" textAnchor="middle" fill="rgba(254, 202, 202, 0.85)" fontSize="9" fontFamily="monospace">
          12
        </text>
        <text x="180" y="103" textAnchor="middle" fill="rgba(254, 202, 202, 0.85)" fontSize="9" fontFamily="monospace">
          3
        </text>
        <text x="100" y="185" textAnchor="middle" fill="rgba(254, 202, 202, 0.85)" fontSize="9" fontFamily="monospace">
          6
        </text>
        <text x="20" y="103" textAnchor="middle" fill="rgba(254, 202, 202, 0.85)" fontSize="9" fontFamily="monospace">
          9
        </text>
        <circle cx={sx} cy={sy} r="4.5" fill="#fbbf24" stroke="#000" strokeWidth="1" />
        <circle cx={sx} cy={sy} r="8" fill="none" stroke="rgba(251, 191, 36, 0.75)" strokeWidth="0.9" />
      </svg>
      <div className="absolute bottom-3 right-3 rounded-md bg-black/80 px-2.5 py-1 font-mono text-[10.5px] text-rose-200 tabular-nums">
        {info.starName} @ {info.clockLabel} · Alt {info.altitudeDeg}°{inverted ? ' · Inverted' : ''}
      </div>
    </div>
  );
};

export const BahtinovMaskOverlay: React.FC = () => (
  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
    <svg viewBox="0 0 240 240" className="h-60 w-60 opacity-75">
      <circle cx="120" cy="120" r="10" fill="none" stroke="rgba(251, 191, 36, 0.85)" strokeWidth="1" />
      {/* Symmetric outer X spikes (±20°) */}
      <line x1="15" y1="82" x2="225" y2="158" stroke="rgba(56, 189, 248, 0.8)" strokeWidth="1" strokeDasharray="4 4" />
      <line x1="15" y1="158" x2="225" y2="82" stroke="rgba(56, 189, 248, 0.8)" strokeWidth="1" strokeDasharray="4 4" />
      {/* Central reference spike */}
      <line x1="10" y1="120" x2="230" y2="120" stroke="rgba(251, 191, 36, 0.9)" strokeWidth="1.2" />
    </svg>
  </div>
);
