// src/components/BatchStackerModal.tsx
// Offline multi-frame astrophotography calibration & stacking workspace.
// Accepts Light / Dark / Flat / Bias frames (PNG, JPG, WebP, or FITS),
// performs master calibration, sharpness rejection, star alignment, and Mean / Sigma-Clipped Mean stacking.
import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  FileDown,
  Layers,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { runBatchStack, type BatchStackResult, type StackCombineMode } from '../lib/batchStacker.ts';
import { encodeFitsRgb } from '../lib/astroProcessing.ts';
import { downloadBlob, downloadDataUrl } from '../lib/astroCardRenderer.ts';

interface BatchStackerModalProps {
  open: boolean;
  onClose: () => void;
  onOpenInDarkroom?: (dataUrl: string, title: string) => void;
  onAnalyzeResult?: (dataUrl: string, title: string) => void;
}

const ACCEPT_ATTR = '.fits,.fit,.fts,image/png,image/jpeg,image/webp';

interface DropSlotProps {
  label: string;
  hint: string;
  required?: boolean;
  files: File[];
  maxFiles: number;
  onAdd: (files: File[]) => void;
  onClear: () => void;
}

const FrameDropSlot: React.FC<DropSlotProps> = ({ label, hint, required, files, maxFiles, onAdd, onClear }) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    onAdd(Array.from(list).slice(0, maxFiles));
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        handleFiles(e.dataTransfer.files);
      }}
      className={`rounded-lg border border-dashed p-3 transition-colors ${
        dragOver
          ? 'border-sky-400 bg-sky-500/15'
          : files.length > 0
            ? 'border-emerald-500/45 bg-emerald-500/5'
            : 'border-slate-700 bg-slate-950/60 hover:border-slate-600'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT_ATTR}
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white">
            {label}{' '}
            <span className="font-mono text-[10.5px] font-normal text-slate-400">
              {required ? '(required)' : '(optional)'}
            </span>
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">{hint}</p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {files.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              aria-label={`Clear ${label}`}
              className="flex h-7 w-7 items-center justify-center rounded border border-slate-700 text-slate-400 hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex min-h-[28px] items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-sky-400/50 hover:text-white whitespace-nowrap"
          >
            <Upload className="h-3 w-3" />
            <span>{files.length > 0 ? 'Add' : 'Select'}</span>
          </button>
        </div>
      </div>
      {files.length > 0 && (
        <p className="mt-2 font-mono text-[10.5px] text-emerald-300 tabular-nums truncate">
          {files.length} / {maxFiles} loaded · {files[0].name}
          {files.length > 1 ? ` +${files.length - 1} more` : ''}
        </p>
      )}
    </div>
  );
};

export const BatchStackerModal: React.FC<BatchStackerModalProps> = ({
  open,
  onClose,
  onOpenInDarkroom,
  onAnalyzeResult,
}) => {
  const [lights, setLights] = useState<File[]>([]);
  const [darks, setDarks] = useState<File[]>([]);
  const [flats, setFlats] = useState<File[]>([]);
  const [biases, setBiases] = useState<File[]>([]);

  const [mode, setMode] = useState<StackCombineMode>('sigma');
  const [sigma, setSigma] = useState(2.2);
  const [keepPct, setKeepPct] = useState(85);
  const [align, setAlign] = useState(true);
  const [autoStretch, setAutoStretch] = useState(true);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ stage: string; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BatchStackResult | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, running, onClose]);

  if (!open) return null;

  const appendUnique = (prev: File[], next: File[], max: number) => {
    const seen = new Set(prev.map((f) => `${f.name}:${f.size}`));
    const merged = [...prev];
    for (const f of next) {
      const k = `${f.name}:${f.size}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(f);
      }
    }
    return merged.slice(0, max);
  };

  const handleRun = async () => {
    if (lights.length === 0) {
      setError('Add at least one Light frame to begin stacking.');
      return;
    }
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await runBatchStack({
        lights,
        darks,
        flats,
        biases,
        keepPct,
        mode,
        sigma,
        align,
        autoStretchOutput: autoStretch,
        onProgress: (stage, done, total) => setProgress({ stage, done, total }),
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch stacking failed.');
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const handleDownloadPng = () => {
    if (!result) return;
    downloadDataUrl(result.dataUrl, `skytrace-stack-${result.keptLights}x-${result.mode}.png`);
  };

  const handleDownloadFits = () => {
    if (!result) return;
    const blob = encodeFitsRgb(result.imageData, {
      object: `Batch Stack (${result.keptLights}L/${result.darkCount}D/${result.flatCount}F/${result.biasCount}B)`,
      observedAt: new Date().toISOString(),
      notes: `Mode: ${result.mode}, align: ${align}, SNR gain ~${result.snrBoostEst}x`,
    });
    downloadBlob(blob, `skytrace-stack-${result.keptLights}x.fits`);
  };

  const resultTitle = result ? `Stacked Master (${result.keptLights}L/${result.darkCount}D/${result.flatCount}F)` : 'Stacked Master';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Offline Multi-Frame Batch Stacker"
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
      className="fixed inset-0 z-[72] flex items-center justify-center bg-black/88 p-2 sm:p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-[1200px] flex-col overflow-hidden rounded-xl border border-slate-800 bg-[#07090E] text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 bg-[#0B0E17] px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Layers className="h-4 w-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-semibold text-white truncate">
                Offline Multi-Frame Batch Stacker
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                100% local calibration &amp; alignment · PNG, JPG, WebP, or FITS (.fits/.fit/.fts)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            aria-label="Close Batch Stacker"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white disabled:opacity-45"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-1 min-h-0 flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
          {/* Left: Drop slots & controls */}
          <aside className="w-full lg:w-[390px] shrink-0 overflow-y-auto border-b lg:border-b-0 lg:border-r border-slate-800 bg-[#0B0E17] p-4 space-y-3">
            <FrameDropSlot
              label="Light Frames"
              hint="Your sky exposures (up to 40 frames)"
              required
              files={lights}
              maxFiles={40}
              onAdd={(f) => setLights((p) => appendUnique(p, f, 40))}
              onClear={() => setLights([])}
            />
            <FrameDropSlot
              label="Dark Frames"
              hint="Cap on, same exposure & temperature (removes thermal noise)"
              files={darks}
              maxFiles={20}
              onAdd={(f) => setDarks((p) => appendUnique(p, f, 20))}
              onClear={() => setDarks([])}
            />
            <FrameDropSlot
              label="Flat Frames"
              hint="Evenly illuminated panel/sky (corrects vignetting & dust)"
              files={flats}
              maxFiles={20}
              onAdd={(f) => setFlats((p) => appendUnique(p, f, 20))}
              onClear={() => setFlats([])}
            />
            <FrameDropSlot
              label="Bias Frames"
              hint="Fastest shutter, cap on (subtracts sensor readout pedestal)"
              files={biases}
              maxFiles={20}
              onAdd={(f) => setBiases((p) => appendUnique(p, f, 20))}
              onClear={() => setBiases([])}
            />

            <div className="space-y-3 border-t border-slate-800 pt-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">Combine Mode</span>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value as StackCombineMode)}
                    className="w-full min-h-[34px] rounded-lg border border-slate-700 bg-slate-950 px-2 text-xs text-white"
                  >
                    <option value="sigma">Sigma-Clipped Mean</option>
                    <option value="mean">Simple Mean</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">Sigma Threshold</span>
                  <input
                    type="number"
                    min={1.2}
                    max={4.0}
                    step={0.1}
                    disabled={mode !== 'sigma'}
                    value={sigma}
                    onChange={(e) => setSigma(Number(e.target.value))}
                    className="w-full min-h-[34px] rounded-lg border border-slate-700 bg-slate-950 px-2 font-mono text-xs text-white tabular-nums disabled:opacity-40"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-300">Keep Sharpest Frames</span>
                  <span className="font-mono text-slate-200 tabular-nums">{keepPct}%</span>
                </div>
                <input
                  type="range"
                  min={30}
                  max={100}
                  step={5}
                  value={keepPct}
                  onChange={(e) => setKeepPct(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </label>

              <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={align}
                    onChange={(e) => setAlign(e.target.checked)}
                    className="accent-sky-400"
                  />
                  <span>Star-align drift</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoStretch}
                    onChange={(e) => setAutoStretch(e.target.checked)}
                    className="accent-sky-400"
                  />
                  <span>Auto-stretch linear FITS</span>
                </label>
              </div>

              <button
                type="button"
                disabled={running || lights.length === 0}
                onClick={() => void handleRun()}
                className="flex w-full min-h-[40px] items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-45"
              >
                {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Layers className="h-4 w-4" />}
                <span>
                  {running
                    ? progress?.stage ?? 'Stacking…'
                    : `Stack ${lights.length} Light${lights.length === 1 ? '' : 's'}`}
                </span>
              </button>

              {progress && (
                <p className="font-mono text-[10.5px] text-sky-300 text-center tabular-nums">
                  {progress.stage} ({progress.done}/{Math.max(1, progress.total)})
                </p>
              )}
              {error && <p className="text-xs text-rose-300">{error}</p>}
            </div>
          </aside>

          {/* Right: Preview & frame diagnostics */}
          <div className="flex flex-1 min-h-[320px] flex-col bg-[#03050A]">
            {result ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-200 tabular-nums">
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <Check className="h-3.5 w-3.5" />
                      {result.keptLights}/{result.totalLights} stacked
                    </span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span>SNR ~{result.snrBoostEst}×</span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span>Avg shift {result.avgShiftPx} px</span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span>{result.width}×{result.height}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDownloadPng}
                      className="flex min-h-[32px] items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:text-white"
                    >
                      <Download className="h-3 w-3" />
                      <span>PNG</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadFits}
                      className="flex min-h-[32px] items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:text-white"
                    >
                      <FileDown className="h-3 w-3 text-cyan-300" />
                      <span>FITS</span>
                    </button>
                    {onOpenInDarkroom && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenInDarkroom(result.dataUrl, resultTitle);
                          onClose();
                        }}
                        className="flex min-h-[32px] items-center gap-1 rounded-md border border-sky-500/50 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/25"
                      >
                        <SlidersHorizontal className="h-3 w-3" />
                        <span>Darkroom</span>
                      </button>
                    )}
                    {onAnalyzeResult && (
                      <button
                        type="button"
                        onClick={() => {
                          onAnalyzeResult(result.dataUrl, resultTitle);
                          onClose();
                        }}
                        className="flex min-h-[32px] items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>Analyze</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex-1 overflow-auto flex items-center justify-center p-4">
                  <img
                    src={result.dataUrl}
                    alt="Stacked master astrophotography frame"
                    className="max-h-[54vh] max-w-full rounded border border-slate-800 object-contain"
                  />
                </div>

                <div className="max-h-[150px] overflow-y-auto border-t border-slate-800 bg-[#0B0E17] px-4 py-2 text-[11px]">
                  <table className="w-full text-left font-mono tabular-nums">
                    <thead className="text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="py-1 font-medium">Frame</th>
                        <th className="py-1 font-medium">Sharpness</th>
                        <th className="py-1 font-medium">Shift (px)</th>
                        <th className="py-1 font-medium text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {result.frameStats.map((fs, i) => (
                        <tr key={`${fs.name}-${i}`} className={fs.kept ? 'text-slate-200' : 'text-slate-500'}>
                          <td className="py-1 pr-3 truncate max-w-[240px]">{fs.name}</td>
                          <td className="py-1 pr-3">{fs.sharpness.toFixed(1)}</td>
                          <td className="py-1 pr-3">
                            {fs.dx >= 0 ? `+${fs.dx}` : fs.dx}, {fs.dy >= 0 ? `+${fs.dy}` : fs.dy}
                          </td>
                          <td className={`py-1 text-right ${fs.kept ? 'text-emerald-300' : 'text-amber-400/70'}`}>
                            {fs.kept ? 'Kept' : 'Rejected'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-slate-400 space-y-2">
                <Layers className="h-8 w-8 text-slate-600" />
                <p className="text-sm font-medium text-slate-200">Drop your sub-exposures to build a master stack</p>
                <p className="max-w-md text-xs text-slate-400 leading-relaxed">
                  Add Light frames on the left (plus optional Dark, Flat, and Bias calibration frames). Everything runs locally in your browser with automatic star alignment, sharpness ranking, and satellite/plane rejection via Sigma-Clipped Mean.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
