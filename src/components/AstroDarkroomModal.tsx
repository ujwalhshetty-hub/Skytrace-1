// src/components/AstroDarkroomModal.tsx
// Pro client-side astrophotography darkroom:
// gradient removal, SCNR green noise reduction, Auto-STF & Asinh/MTF stretch,
// sky denoise, unsharp mask, star reduction, color balance, live RGB histogram,
// drag before/after wipe, HFR star check, PNG download, and standards-compliant FITS export.
import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Download,
  Eye,
  FileDown,
  FolderOpen,
  Loader2,
  Plus,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Wand2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  computeAutoStf,
  DARKROOM_PRESETS,
  decodeFitsToImageData,
  DEFAULT_DARKROOM_SETTINGS,
  encodeFitsRgb,
  loadImageDataFromUrl,
  processAstroImage,
  type DarkroomSettings,
  type RgbHistogram,
} from '../lib/astroProcessing.ts';
import { analyzeStarField, type FrameDiagnosticsResult } from '../lib/astroDiagnostics.ts';
import { downloadBlob, downloadDataUrl } from '../lib/astroCardRenderer.ts';
import {
  FIELD_HYDRATED_EVENT,
  loadCustomDarkroomPresets,
  saveCustomDarkroomPresets,
  type SavedDarkroomPreset,
} from '../lib/fieldSync.ts';
import type { DarkroomWorkerResponse } from '../lib/darkroomWorker.ts';

export interface DarkroomMetadata {
  title: string;
  objectName?: string | null;
  observedAt?: string | null;
  equipment?: string | null;
  exposure?: string | null;
  raDeg?: number | null;
  decDeg?: number | null;
  siteLat?: number | null;
  siteLon?: number | null;
  notes?: string | null;
}

interface AstroDarkroomModalProps {
  open: boolean;
  onClose: () => void;
  imageUrl: string;
  metadata: DarkroomMetadata;
  onApplyProcessed?: (dataUrl: string, label: string) => void;
  onAnalyzeProcessed?: (dataUrl: string, label: string) => void;
}

function buildHistPath(bins: number[], width: number, height: number): string {
  if (bins.length === 0) return '';
  const step = width / (bins.length - 1);
  return bins
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${(i * step).toFixed(1)} ${(height - Math.max(0, Math.min(1, v)) * (height - 2)).toFixed(1)}`)
    .join(' ');
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  onChange: (next: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({ label, value, min, max, step, displayValue, onChange }) => (
  <label className="block space-y-1">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-slate-300">{label}</span>
      <span className="font-mono text-slate-200 tabular-nums">{displayValue}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-sky-400 h-1.5"
    />
  </label>
);

export const AstroDarkroomModal: React.FC<AstroDarkroomModalProps> = ({
  open,
  onClose,
  imageUrl,
  metadata,
  onApplyProcessed,
  onAnalyzeProcessed,
}) => {
  const [settings, setSettings] = useState<DarkroomSettings>(DEFAULT_DARKROOM_SETTINGS);
  const [activePreset, setActivePreset] = useState<string>('neutral');
  const [loading, setLoading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [histogram, setHistogram] = useState<RgbHistogram | null>(null);
  const [clipping, setClipping] = useState<{ low: number; high: number }>({ low: 0, high: 0 });
  const [splitMode, setSplitMode] = useState(true);
  const [splitPct, setSplitPct] = useState(100);
  const [peekingOriginal, setPeekingOriginal] = useState(false);
  const [zoom, setZoom] = useState<1 | 2>(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [starCheck, setStarCheck] = useState<FrameDiagnosticsResult | null>(null);
  const [loadedTitle, setLoadedTitle] = useState<string>(metadata.title);
  const [fitsTag, setFitsTag] = useState<string | null>(null);
  const [customPresets, setCustomPresets] = useState<SavedDarkroomPreset[]>(() => loadCustomDarkroomPresets());
  const [newPresetName, setNewPresetName] = useState('');
  const [history, setHistory] = useState<DarkroomSettings[]>([{ ...DEFAULT_DARKROOM_SETTINGS }]);
  const [historyIdx, setHistoryIdx] = useState(0);

  const sourceDataRef = useRef<ImageData | null>(null);
  const processedDataRef = useRef<ImageData | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const procCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fitsInputRef = useRef<HTMLInputElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerFailedRef = useRef(false);
  const jobIdRef = useRef(0);
  const skipHistoryRef = useRef(false);

  const noticeTimerRef = useRef<number | null>(null);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice((prev) => (prev === msg ? null : prev));
    }, 2400);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const onHydrated = () => setCustomPresets(loadCustomDarkroomPresets());
    window.addEventListener(FIELD_HYDRATED_EVENT, onHydrated);
    return () => window.removeEventListener(FIELD_HYDRATED_EVENT, onHydrated);
  }, []);

  // Initialize Web Worker while modal is open (with clean fallback if unsupported)
  useEffect(() => {
    if (!open || workerFailedRef.current || typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(new URL('../lib/darkroomWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (ev: MessageEvent<DarkroomWorkerResponse>) => {
        const msg = ev.data;
        if (msg.id !== jobIdRef.current) return;
        if (msg.error || !msg.buffer || !msg.width || !msg.height) {
          setProcessing(false);
          return;
        }
        const imgData = new ImageData(new Uint8ClampedArray(msg.buffer), msg.width, msg.height);
        processedDataRef.current = imgData;
        if (msg.histogram) setHistogram(msg.histogram);
        setClipping({ low: msg.clippedLowPct ?? 0, high: msg.clippedHighPct ?? 0 });
        if (procCanvasRef.current) {
          if (procCanvasRef.current.width !== msg.width || procCanvasRef.current.height !== msg.height) {
            procCanvasRef.current.width = msg.width;
            procCanvasRef.current.height = msg.height;
          }
          procCanvasRef.current.getContext('2d')?.putImageData(imgData, 0, 0);
        }
        setProcessing(false);
      };
      worker.onerror = () => {
        workerFailedRef.current = true;
        worker.terminate();
        workerRef.current = null;
      };
      workerRef.current = worker;
      return () => {
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      workerFailedRef.current = true;
    }
  }, [open]);

  // Debounced history recording (max 40 states)
  useEffect(() => {
    if (!open) return;
    if (skipHistoryRef.current) {
      skipHistoryRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      setHistory((prev) => {
        const cur = prev[historyIdx];
        if (cur && JSON.stringify(cur) === JSON.stringify(settings)) return prev;
        const sliced = prev.slice(0, historyIdx + 1);
        const next = [...sliced, { ...settings }].slice(-40);
        setHistoryIdx(next.length - 1);
        return next;
      });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [open, settings, historyIdx]);

  const canUndo = historyIdx > 0;
  const canRedo = historyIdx < history.length - 1;

  const handleUndo = () => {
    if (!canUndo) return;
    const nextIdx = historyIdx - 1;
    skipHistoryRef.current = true;
    setHistoryIdx(nextIdx);
    setActivePreset('custom');
    setSettings({ ...history[nextIdx] });
  };

  const handleRedo = () => {
    if (!canRedo) return;
    const nextIdx = historyIdx + 1;
    skipHistoryRef.current = true;
    setHistoryIdx(nextIdx);
    setActivePreset('custom');
    setSettings({ ...history[nextIdx] });
  };

  const keyHandlersRef = useRef({ onClose, handleUndo, handleRedo });
  keyHandlersRef.current = { onClose, handleUndo, handleRedo };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        keyHandlersRef.current.onClose();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target && ((target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'text') || target.tagName === 'TEXTAREA')) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          keyHandlersRef.current.handleRedo();
        } else {
          keyHandlersRef.current.handleUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        keyHandlersRef.current.handleRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const mountSourceImageData = (imageData: ImageData, naturalWidth: number, naturalHeight: number, title: string, tag: string | null) => {
    sourceDataRef.current = imageData;
    setLoadedTitle(title);
    setFitsTag(tag);
    setError(null);
    setStarCheck(null);
    skipHistoryRef.current = true;
    setSettings({ ...DEFAULT_DARKROOM_SETTINGS });
    setHistory([{ ...DEFAULT_DARKROOM_SETTINGS }]);
    setHistoryIdx(0);
    setActivePreset('neutral');
    setSplitPct(100);
    if (origCanvasRef.current) {
      origCanvasRef.current.width = imageData.width;
      origCanvasRef.current.height = imageData.height;
      origCanvasRef.current.getContext('2d')?.putImageData(imageData, 0, 0);
    }
    if (procCanvasRef.current) {
      procCanvasRef.current.width = imageData.width;
      procCanvasRef.current.height = imageData.height;
      procCanvasRef.current.getContext('2d')?.putImageData(imageData, 0, 0);
    }
    setDims({ w: naturalWidth, h: naturalHeight });
  };

  useEffect(() => {
    if (!open || !imageUrl) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    loadImageDataFromUrl(imageUrl, 1280)
      .then(({ imageData, naturalWidth, naturalHeight }) => {
        if (cancelled) return;
        mountSourceImageData(imageData, naturalWidth, naturalHeight, metadata.title, null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load image.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, imageUrl, metadata.title]);

  const handleOpenLocalFile = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      if (/\.(fits?|fts)$/i.test(file.name)) {
        const buf = await file.arrayBuffer();
        const decoded = decodeFitsToImageData(buf, 1400, true);
        const bitLabel = decoded.header.bitpix < 0 ? `${Math.abs(decoded.header.bitpix)}-bit float` : `${decoded.header.bitpix}-bit`;
        const chLabel = decoded.header.channels === 3 ? 'RGB' : 'Mono';
        const tag = `FITS ${bitLabel} ${chLabel}${decoded.header.isLinear ? ' · Auto-STF' : ''}`;
        mountSourceImageData(decoded.imageData, decoded.naturalWidth, decoded.naturalHeight, decoded.header.object || file.name, tag);
        flashNotice(`Loaded ${file.name}`);
      } else {
        const objUrl = URL.createObjectURL(file);
        try {
          const { imageData, naturalWidth, naturalHeight } = await loadImageDataFromUrl(objUrl, 1400);
          mountSourceImageData(imageData, naturalWidth, naturalHeight, file.name, null);
          flashNotice(`Loaded ${file.name}`);
        } finally {
          URL.revokeObjectURL(objUrl);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open file.');
    } finally {
      setLoading(false);
    }
  };

  // Debounced processing render (off-thread Web Worker with main-thread fallback)
  useEffect(() => {
    if (!open || !sourceDataRef.current) return;
    const src = sourceDataRef.current;
    setProcessing(true);
    const timer = window.setTimeout(() => {
      if (origCanvasRef.current && (origCanvasRef.current.width !== src.width || origCanvasRef.current.height !== src.height)) {
        origCanvasRef.current.width = src.width;
        origCanvasRef.current.height = src.height;
        origCanvasRef.current.getContext('2d')?.putImageData(src, 0, 0);
      }
      const nextJob = ++jobIdRef.current;
      const worker = workerRef.current;
      if (worker && !workerFailedRef.current) {
        try {
          const copy = src.data.buffer.slice(0);
          worker.postMessage({ id: nextJob, width: src.width, height: src.height, buffer: copy, settings }, [copy]);
          return;
        } catch {
          workerFailedRef.current = true;
        }
      }
      const res = processAstroImage(src, settings);
      if (nextJob !== jobIdRef.current) return;
      processedDataRef.current = res.imageData;
      setHistogram(res.histogram);
      setClipping({ low: res.clippedLowPct, high: res.clippedHighPct });
      if (procCanvasRef.current) {
        if (procCanvasRef.current.width !== res.imageData.width || procCanvasRef.current.height !== res.imageData.height) {
          procCanvasRef.current.width = res.imageData.width;
          procCanvasRef.current.height = res.imageData.height;
        }
        procCanvasRef.current.getContext('2d')?.putImageData(res.imageData, 0, 0);
      }
      setProcessing(false);
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open, settings, dims]);

  if (!open) return null;

  const update = <K extends keyof DarkroomSettings>(key: K, val: DarkroomSettings[K]) => {
    setActivePreset('custom');
    setSettings((prev) => ({ ...prev, [key]: val }));
  };

  const handleAutoStf = () => {
    if (!sourceDataRef.current) return;
    const stf = computeAutoStf(sourceDataRef.current);
    setActivePreset('custom');
    setSettings((prev) => ({ ...prev, ...stf }));
    if (splitPct === 100 && splitMode) setSplitPct(65);
    flashNotice('Applied automatic screen stretch');
  };

  const handlePreset = (presetId: string) => {
    const found =
      DARKROOM_PRESETS.find((p) => p.id === presetId) ??
      customPresets.find((p) => p.id === presetId);
    if (!found) return;
    setActivePreset(found.id);
    setSettings({ ...found.settings });
    if (found.id !== 'neutral' && splitPct === 100 && splitMode) setSplitPct(65);
  };

  const handleSaveCustomPreset = () => {
    const label = newPresetName.trim().slice(0, 32);
    if (!label) return;
    const nextItem: SavedDarkroomPreset = {
      id: `user-${Date.now()}`,
      label,
      settings: { ...settings },
    };
    const next = [...customPresets, nextItem].slice(-20);
    setCustomPresets(next);
    saveCustomDarkroomPresets(next);
    setActivePreset(nextItem.id);
    setNewPresetName('');
    flashNotice(`Saved preset “${label}”`);
  };

  const handleDeleteCustomPreset = (id: string) => {
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    saveCustomDarkroomPresets(next);
    if (activePreset === id) setActivePreset('custom');
  };

  const handleReset = () => {
    setActivePreset('neutral');
    setSettings({ ...DEFAULT_DARKROOM_SETTINGS });
    setSplitPct(100);
  };

  const handleInspectStars = () => {
    const canvas = procCanvasRef.current;
    if (!canvas || !canvas.width) return;
    const diag = analyzeStarField(canvas);
    setStarCheck(diag);
  };

  const safeSlug = (metadata.objectName || metadata.title || 'capture')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'capture';

  const exportPngDataUrl = (): string | null => {
    const canvas = procCanvasRef.current;
    if (!canvas || !canvas.width) return null;
    return canvas.toDataURL('image/png');
  };

  const handleDownloadPng = () => {
    const url = exportPngDataUrl();
    if (!url) return;
    downloadDataUrl(url, `skytrace-darkroom-${safeSlug}.png`);
    flashNotice('Downloaded PNG');
  };

  const handleDownloadFits = () => {
    const imgData = processedDataRef.current ?? sourceDataRef.current;
    if (!imgData) return;
    const blob = encodeFitsRgb(imgData, {
      object: metadata.objectName || metadata.title,
      observedAt: metadata.observedAt,
      telescope: metadata.equipment,
      exposure: metadata.exposure,
      raDeg: metadata.raDeg,
      decDeg: metadata.decDeg,
      siteLat: metadata.siteLat,
      siteLon: metadata.siteLon,
      notes: metadata.notes,
    });
    downloadBlob(blob, `skytrace-${safeSlug}.fits`);
    flashNotice('Exported FITS file');
  };

  const handleApply = () => {
    const url = exportPngDataUrl();
    if (!url || !onApplyProcessed) return;
    onApplyProcessed(url, `${metadata.title} (Darkroom)`);
    flashNotice('Applied to AstroVision');
  };

  const handleAnalyze = () => {
    const url = exportPngDataUrl();
    if (!url || !onAnalyzeProcessed) return;
    onAnalyzeProcessed(url, `${metadata.title} (Darkroom)`);
    onClose();
  };

  const effectiveRevealPct = peekingOriginal ? 0 : splitMode ? splitPct : 100;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Astrophotography Darkroom Studio"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/88 p-2 sm:p-4"
    >
      <div className="flex h-[94vh] w-full max-w-[1440px] flex-col overflow-hidden rounded-xl border border-slate-800 bg-[#07090E] text-slate-100">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#0B0E17] px-4 py-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <SlidersHorizontal className="h-4 w-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-semibold text-white truncate">
                Darkroom Studio
              </h2>
              <p className="font-mono text-[11px] text-slate-400 truncate tabular-nums">
                {loadedTitle}
                {dims ? ` · ${dims.w} × ${dims.h} px` : ''}
                {fitsTag ? ` · ${fitsTag}` : ''}
                {processing ? ' · Rendering…' : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {notice && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-300 mr-1">
                <Check className="h-3.5 w-3.5" />
                <span>{notice}</span>
              </span>
            )}
            <input
              ref={fitsInputRef}
              type="file"
              accept=".fits,.fit,.fts,image/*"
              className="hidden"
              onChange={(e) => {
                void handleOpenLocalFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fitsInputRef.current?.click()}
              disabled={loading}
              title="Open a local FITS (.fits/.fit/.fts) or image file directly"
              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-400/50 hover:text-white disabled:opacity-45 whitespace-nowrap"
            >
              <FolderOpen className="h-3.5 w-3.5 text-amber-300" />
              <span>Open FITS</span>
            </button>
            <button
              type="button"
              onClick={handleInspectStars}
              disabled={loading}
              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-400/50 hover:text-white disabled:opacity-45 whitespace-nowrap"
            >
              <Activity className="h-3.5 w-3.5 text-sky-300" />
              <span>Check Stars</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadFits}
              disabled={loading}
              title="Download standards-compliant FITS file for Siril, PixInsight, or ASTAP"
              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-400/50 hover:text-white disabled:opacity-45 whitespace-nowrap"
            >
              <FileDown className="h-3.5 w-3.5 text-cyan-300" />
              <span>Export FITS</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={loading}
              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/25 disabled:opacity-45 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Save PNG</span>
            </button>
            {onApplyProcessed && (
              <button
                type="button"
                onClick={handleApply}
                disabled={loading}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-45 whitespace-nowrap"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Apply</span>
              </button>
            )}
            {onAnalyzeProcessed && (
              <button
                type="button"
                onClick={handleAnalyze}
                disabled={loading}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-45 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Analyze</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Darkroom Studio"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Asymmetric Split Console */}
        <div className="flex flex-1 min-h-0 flex-col lg:flex-row">
          {/* Left Controls Column */}
          <aside className="w-full lg:w-[340px] shrink-0 overflow-y-auto border-b lg:border-b-0 lg:border-r border-slate-800 bg-[#0B0E17] p-4 space-y-5 max-h-[38vh] lg:max-h-none">
            {/* RGB Histogram */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-200">RGB Histogram</span>
                <span className="font-mono text-slate-400 tabular-nums">
                  Clip {clipping.low}% low · {clipping.high}% high
                </span>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#05070C] p-1.5">
                <svg viewBox="0 0 280 76" className="h-[76px] w-full" aria-label="RGB luminance histogram">
                  <line x1="70" y1="0" x2="70" y2="76" stroke="rgba(148,163,184,0.12)" strokeWidth="1" />
                  <line x1="140" y1="0" x2="140" y2="76" stroke="rgba(148,163,184,0.12)" strokeWidth="1" />
                  <line x1="210" y1="0" x2="210" y2="76" stroke="rgba(148,163,184,0.12)" strokeWidth="1" />
                  {histogram && (
                    <>
                      <path d={buildHistPath(histogram.r, 280, 74)} fill="none" stroke="rgba(248,113,113,0.75)" strokeWidth="1.2" />
                      <path d={buildHistPath(histogram.g, 280, 74)} fill="none" stroke="rgba(74,222,128,0.75)" strokeWidth="1.2" />
                      <path d={buildHistPath(histogram.b, 280, 74)} fill="none" stroke="rgba(96,165,250,0.8)" strokeWidth="1.2" />
                      <path d={buildHistPath(histogram.l, 280, 74)} fill="none" stroke="rgba(226,232,240,0.65)" strokeWidth="1" strokeDasharray="2 2" />
                    </>
                  )}
                </svg>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleAutoStf}
                  className="flex flex-1 min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-sky-500/45 bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-100 hover:bg-sky-500/25"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  <span>Auto-Stretch</span>
                </button>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!canUndo}
                  title="Undo (Ctrl/⌘Z)"
                  aria-label="Undo adjustment"
                  className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white disabled:opacity-35"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!canRedo}
                  title="Redo (Ctrl/⌘Shift+Z)"
                  aria-label="Redo adjustment"
                  className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white disabled:opacity-35"
                >
                  <Redo2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  title="Reset all sliders"
                  aria-label="Reset adjustments"
                  className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Presets */}
            <div className="space-y-2 border-t border-slate-800 pt-4">
              <p className="text-xs font-semibold text-white">Observatory Presets</p>
              <div className="grid grid-cols-2 gap-1.5">
                {DARKROOM_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.description}
                    onClick={() => handlePreset(preset.id)}
                    className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-left text-[11px] font-medium transition-colors truncate ${
                      activePreset === preset.id
                        ? 'border-sky-400/65 bg-sky-500/20 text-white'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
                {customPresets.map((preset) => (
                  <div
                    key={preset.id}
                    className={`flex min-h-[34px] items-center rounded-lg border transition-colors ${
                      activePreset === preset.id
                        ? 'border-emerald-400/60 bg-emerald-500/15 text-white'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handlePreset(preset.id)}
                      className="flex-1 min-w-0 px-2.5 py-1 text-left text-[11px] font-medium truncate"
                    >
                      {preset.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomPreset(preset.id)}
                      aria-label={`Delete preset ${preset.label}`}
                      className="px-1.5 text-slate-500 hover:text-rose-300"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                <input
                  type="text"
                  maxLength={32}
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveCustomPreset();
                  }}
                  placeholder="Save current look as…"
                  className="flex-1 min-w-0 min-h-[32px] rounded-md border border-slate-800 bg-slate-950 px-2 text-[11px] text-white placeholder:text-slate-500"
                />
                <button
                  type="button"
                  disabled={!newPresetName.trim()}
                  onClick={handleSaveCustomPreset}
                  className="flex min-h-[32px] items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 text-[11px] font-medium text-slate-200 hover:border-sky-400/50 hover:text-white disabled:opacity-40 whitespace-nowrap"
                >
                  <Plus className="h-3 w-3" />
                  <span>Save</span>
                </button>
              </div>
            </div>

            {/* Calibration & Background */}
            <div className="space-y-3 border-t border-slate-800 pt-4">
              <p className="text-xs font-semibold text-white">Background &amp; Calibration</p>
              <SliderRow
                label="Gradient Removal"
                value={settings.gradientRemoval}
                min={0}
                max={100}
                step={1}
                displayValue={`${settings.gradientRemoval}%`}
                onChange={(v) => update('gradientRemoval', v)}
              />
              <SliderRow
                label="SCNR Green Cast Reduction"
                value={settings.scnrGreen}
                min={0}
                max={100}
                step={1}
                displayValue={`${settings.scnrGreen}%`}
                onChange={(v) => update('scnrGreen', v)}
              />
            </div>

            {/* Stretch & Tone */}
            <div className="space-y-3 border-t border-slate-800 pt-4">
              <p className="text-xs font-semibold text-white">Histogram Stretch</p>
              <SliderRow
                label="Shadows (Black Point)"
                value={settings.shadows}
                min={0}
                max={0.6}
                step={0.005}
                displayValue={settings.shadows.toFixed(3)}
                onChange={(v) => update('shadows', v)}
              />
              <SliderRow
                label="Midtones (MTF)"
                value={settings.midtones}
                min={0.06}
                max={0.9}
                step={0.005}
                displayValue={settings.midtones.toFixed(3)}
                onChange={(v) => update('midtones', v)}
              />
              <SliderRow
                label="Highlights (White Point)"
                value={settings.highlights}
                min={0.4}
                max={1}
                step={0.005}
                displayValue={settings.highlights.toFixed(3)}
                onChange={(v) => update('highlights', v)}
              />
              <SliderRow
                label="Asinh Color Stretch"
                value={settings.asinhStretch}
                min={0}
                max={100}
                step={1}
                displayValue={`${settings.asinhStretch}%`}
                onChange={(v) => update('asinhStretch', v)}
              />
            </div>

            {/* Detail & Stars */}
            <div className="space-y-3 border-t border-slate-800 pt-4">
              <p className="text-xs font-semibold text-white">Detail &amp; Star Field</p>
              <SliderRow
                label="Sky Background Denoise"
                value={settings.skyDenoise}
                min={0}
                max={100}
                step={1}
                displayValue={`${settings.skyDenoise}%`}
                onChange={(v) => update('skyDenoise', v)}
              />
              <SliderRow
                label="Local Sharpen (Unsharp Mask)"
                value={settings.sharpen}
                min={0}
                max={100}
                step={1}
                displayValue={`${settings.sharpen}%`}
                onChange={(v) => update('sharpen', v)}
              />
              <SliderRow
                label="Star Reduction"
                value={settings.starReduction}
                min={0}
                max={100}
                step={1}
                displayValue={`${settings.starReduction}%`}
                onChange={(v) => update('starReduction', v)}
              />
            </div>

            {/* Color */}
            <div className="space-y-3 border-t border-slate-800 pt-4">
              <p className="text-xs font-semibold text-white">Color Balance</p>
              <SliderRow
                label="Temperature"
                value={settings.temperature}
                min={-50}
                max={50}
                step={1}
                displayValue={settings.temperature > 0 ? `+${settings.temperature}` : String(settings.temperature)}
                onChange={(v) => update('temperature', v)}
              />
              <SliderRow
                label="Tint"
                value={settings.tint}
                min={-50}
                max={50}
                step={1}
                displayValue={settings.tint > 0 ? `+${settings.tint}` : String(settings.tint)}
                onChange={(v) => update('tint', v)}
              />
              <SliderRow
                label="Vibrance"
                value={settings.vibrance}
                min={-40}
                max={80}
                step={1}
                displayValue={settings.vibrance > 0 ? `+${settings.vibrance}` : String(settings.vibrance)}
                onChange={(v) => update('vibrance', v)}
              />
              <SliderRow
                label="Saturation"
                value={settings.saturation}
                min={-80}
                max={80}
                step={1}
                displayValue={settings.saturation > 0 ? `+${settings.saturation}` : String(settings.saturation)}
                onChange={(v) => update('saturation', v)}
              />
            </div>
          </aside>

          {/* Right Viewport Canvas */}
          <div className="relative flex flex-1 min-h-0 flex-col bg-[#03050A]">
            {/* Viewport toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2 text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSplitMode((v) => !v);
                    if (!splitMode && splitPct === 100) setSplitPct(55);
                  }}
                  className={`min-h-[32px] rounded-md border px-2.5 py-1 text-xs font-medium ${
                    splitMode ? 'border-sky-400/55 bg-sky-500/20 text-sky-100' : 'border-slate-700 text-slate-300'
                  }`}
                >
                  {splitMode ? 'Split Wipe: On' : 'Split Wipe: Off'}
                </button>
                <button
                  type="button"
                  onPointerDown={() => setPeekingOriginal(true)}
                  onPointerUp={() => setPeekingOriginal(false)}
                  onPointerLeave={() => setPeekingOriginal(false)}
                  onPointerCancel={() => setPeekingOriginal(false)}
                  className="flex min-h-[32px] items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white select-none"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>{peekingOriginal ? 'Showing Original' : 'Hold for Original'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => (z === 1 ? 2 : 1))}
                  className="flex min-h-[32px] items-center gap-1 rounded-md border border-slate-700 px-2.5 py-1 font-mono text-xs text-slate-300 hover:text-white tabular-nums"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                  <span>{zoom === 1 ? 'Fit' : '200%'}</span>
                </button>
              </div>

              {splitMode && (
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <span>Original</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={splitPct}
                    onChange={(e) => setSplitPct(Number(e.target.value))}
                    aria-label="Before and after split position"
                    className="w-28 accent-sky-400"
                  />
                  <span>Processed</span>
                </div>
              )}
            </div>

            {/* Canvas stage */}
            <div className="relative flex-1 overflow-auto flex items-center justify-center p-4">
              {loading && (
                <div className="flex items-center gap-2 text-sm text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                  <span>Loading frame into Darkroom…</span>
                </div>
              )}
              {error && !loading && (
                <p className="max-w-md text-center text-sm text-rose-300">{error}</p>
              )}

              <div
                className={`relative select-none ${loading || error ? 'hidden' : 'inline-block'}`}
                style={{ maxWidth: zoom === 1 ? '100%' : 'none' }}
              >
                <canvas
                  ref={origCanvasRef}
                  className="block rounded border border-slate-800 bg-black"
                  style={{
                    maxWidth: zoom === 1 ? '100%' : 'none',
                    maxHeight: zoom === 1 ? 'calc(94vh - 180px)' : 'none',
                    width: zoom === 2 && dims ? `${Math.min(2400, dims.w * 2)}px` : 'auto',
                    height: 'auto',
                  }}
                />
                <canvas
                  ref={procCanvasRef}
                  className="pointer-events-none absolute inset-0 h-full w-full rounded"
                  style={{
                    clipPath: `inset(0 ${(100 - effectiveRevealPct).toFixed(1)}% 0 0)`,
                  }}
                />
                {splitMode && !peekingOriginal && splitPct > 0 && splitPct < 100 && (
                  <div
                    className="pointer-events-none absolute inset-y-0 w-px bg-sky-400"
                    style={{ left: `${splitPct}%` }}
                  />
                )}
              </div>
            </div>

            {/* Optional Star Quality readout strip */}
            {starCheck && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-[#0B0E17] px-4 py-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-slate-200">
                  <span>{starCheck.starCount} stars</span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span>HFR {starCheck.medianHfrPx !== null ? `${starCheck.medianHfrPx} px` : '--'}</span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span>FWHM {starCheck.medianFwhmPx !== null ? `${starCheck.medianFwhmPx} px` : '--'}</span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span>
                    Ecc {starCheck.medianEccentricity !== null ? starCheck.medianEccentricity : '--'} ({starCheck.roundnessLabel})
                  </span>
                </div>
                <span className="text-slate-400">{starCheck.tiltVerdict}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
