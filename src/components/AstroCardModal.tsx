// src/components/AstroCardModal.tsx
// Modal for previewing, styling, downloading, and sharing PNG astrophotography cards.
import React, { useEffect, useState } from 'react';
import { Check, Download, Loader2, Share2, X } from 'lucide-react';
import {
  dataUrlToFile,
  downloadDataUrl,
  renderAstroCard,
  type AstroCardAspect,
  type AstroCardData,
  type AstroCardTheme,
} from '../lib/astroCardRenderer.ts';

export interface AstroCardLayerOption {
  id: string;
  label: string;
  dataUrl: string;
}

interface AstroCardModalProps {
  open: boolean;
  onClose: () => void;
  data: AstroCardData;
  layers?: AstroCardLayerOption[];
}

const THEMES: Array<{ id: AstroCardTheme; label: string; swatch: string }> = [
  { id: 'deep-space', label: 'Deep Space', swatch: 'bg-[#08122b] border-sky-400/50' },
  { id: 'obsidian-gold', label: 'Obsidian Gold', swatch: 'bg-[#121115] border-amber-300/60' },
  { id: 'gallery-light', label: 'Gallery Light', swatch: 'bg-slate-100 border-slate-400' },
  { id: 'observatory-red', label: 'Night Red', swatch: 'bg-[#1b0507] border-rose-500/60' },
];

export const AstroCardModal: React.FC<AstroCardModalProps> = ({ open, onClose, data, layers }) => {
  const [theme, setTheme] = useState<AstroCardTheme>('deep-space');
  const [aspect, setAspect] = useState<AstroCardAspect>('portrait');
  const [layerId, setLayerId] = useState<string>(layers?.[0]?.id ?? 'default');
  const [showLocation, setShowLocation] = useState(Boolean(data.locationName));
  const [showCoordinates, setShowCoordinates] = useState(Boolean(data.raDec));
  const [showNotes, setShowNotes] = useState(Boolean(data.notes));
  const [cropToFill, setCropToFill] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (layers && layers.length > 0 && !layers.some((l) => l.id === layerId)) {
      setLayerId(layers[0].id);
    }
  }, [open, layers, layerId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const activeImageUrl = layers?.find((l) => l.id === layerId)?.dataUrl ?? data.imageDataUrl;

  const {
    title,
    objectName,
    category,
    observedAt,
    locationName,
    equipment,
    exposure,
    stackLabel,
    raDec,
    notes,
  } = data;

  useEffect(() => {
    if (!open || !activeImageUrl) return;
    let cancelled = false;
    setRendering(true);
    setError(null);
    renderAstroCard(
      {
        imageDataUrl: activeImageUrl,
        title,
        objectName,
        category,
        observedAt,
        locationName,
        equipment,
        exposure,
        stackLabel,
        raDec,
        notes,
      },
      { theme, aspect, showLocation, showCoordinates, showNotes, cropToFill },
    )
      .then((url) => {
        if (!cancelled) setPreviewUrl(url);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to render card.');
      })
      .finally(() => {
        if (!cancelled) setRendering(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    activeImageUrl,
    title,
    objectName,
    category,
    observedAt,
    locationName,
    equipment,
    exposure,
    stackLabel,
    raDec,
    notes,
    theme,
    aspect,
    showLocation,
    showCoordinates,
    showNotes,
    cropToFill,
  ]);

  const copiedTimerRef = React.useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  if (!open) return null;

  const baseFilename = `skytrace-${(data.objectName || data.title || 'capture').toLowerCase()}.png`;
  const canShareFiles =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function';

  const handleDownload = () => {
    if (!previewUrl) return;
    downloadDataUrl(previewUrl, baseFilename);
    setCopiedNotice('Saved PNG card');
    if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedNotice(null);
    }, 2200);
  };

  const handleShare = async () => {
    if (!previewUrl || !canShareFiles) return;
    try {
      const file = await dataUrlToFile(previewUrl, baseFilename);
      if (!navigator.canShare({ files: [file] })) {
        handleDownload();
        return;
      }
      await navigator.share({
        title: data.title || data.objectName || 'SkyTrace Capture',
        files: [file],
      });
    } catch {
      // user cancelled share sheet
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/84 p-4"
    >
      <div className="sky-panel animate-view-enter w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-3.5">
          <div>
            <h2 className="font-display text-lg font-bold text-white">Shareable Astrophotography Card</h2>
            <p className="text-xs text-slate-400">
              Export a clean full-color poster stamped with your target, date, optics, and capture details.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close card exporter"
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-12 items-start">
          {/* Preview */}
          <div className="md:col-span-7 flex items-center justify-center rounded-xl border border-white/10 bg-[#02040a] p-4 min-h-[340px]">
            {rendering && !previewUrl ? (
              <div className="flex flex-col items-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
                <span>Rendering card...</span>
              </div>
            ) : error ? (
              <p className="text-xs text-rose-300 text-center max-w-xs">{error}</p>
            ) : previewUrl ? (
              <img
                src={previewUrl}
                alt="Astrophotography card preview"
                className="max-h-[58vh] w-auto rounded-lg shadow-2xl object-contain"
              />
            ) : null}
          </div>

          {/* Controls */}
          <div className="md:col-span-5 space-y-4 text-xs">
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-slate-300">Card Style</p>
              <div className="grid grid-cols-2 gap-2">
                {THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                      theme === t.id
                        ? 'border-sky-400/60 bg-sky-500/20 text-white'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <span className={`h-3.5 w-3.5 rounded-full border shrink-0 ${t.swatch}`} />
                    <span className="truncate font-medium">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-slate-300">Format</p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'portrait', label: '4:5 Portrait' },
                    { id: 'landscape', label: '16:10 Wide' },
                  ] as const
                ).map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setAspect(a.id)}
                    className={`rounded-lg border px-3 py-2 font-medium transition-colors ${
                      aspect === a.id
                        ? 'border-sky-400/60 bg-sky-500/20 text-white'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            {layers && layers.length > 1 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-slate-300">Image Layer</p>
                <div className="flex flex-wrap gap-1.5">
                  {layers.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => setLayerId(l.id)}
                      className={`rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
                        layerId === l.id
                          ? 'border-sky-400/60 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2 border-t border-white/10 pt-3">
              <p className="text-[11px] font-medium text-slate-300">Details</p>
              <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cropToFill}
                  onChange={(e) => setCropToFill(e.target.checked)}
                  className="h-4 w-4 accent-sky-400"
                />
                <span>Fill photo frame (crop edges)</span>
              </label>
              {data.locationName && (
                <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showLocation}
                    onChange={(e) => setShowLocation(e.target.checked)}
                    className="h-4 w-4 accent-sky-400"
                  />
                  <span>Show observing site</span>
                </label>
              )}
              {data.raDec && (
                <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showCoordinates}
                    onChange={(e) => setShowCoordinates(e.target.checked)}
                    className="h-4 w-4 accent-sky-400"
                  />
                  <span>Show RA / Dec coordinates</span>
                </label>
              )}
              {data.notes && (
                <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showNotes}
                    onChange={(e) => setShowNotes(e.target.checked)}
                    className="h-4 w-4 accent-sky-400"
                  />
                  <span>Include observer note</span>
                </label>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-4">
              <button
                type="button"
                disabled={!previewUrl || rendering}
                onClick={handleDownload}
                className="flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
              >
                {copiedNotice ? <Check className="h-4 w-4" /> : <Download className="h-4 w-4" />}
                <span>{copiedNotice || 'Download PNG'}</span>
              </button>
              {canShareFiles && (
                <button
                  type="button"
                  disabled={!previewUrl || rendering}
                  onClick={() => void handleShare()}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-white/10 disabled:opacity-50"
                >
                  <Share2 className="h-4 w-4" />
                  <span>Share</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
