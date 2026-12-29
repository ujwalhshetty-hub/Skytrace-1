// src/lib/telescopeImaging.ts
// Real-time browser-native astrophotography engines:
// - Continuous LiveStackSession (align, stack, dark-frame subtraction, histogram, stretch)
// - Planetary Lucky Imaging (sharpness-ranked best-% frame stacker)
// - Polar Alignment clock-angle calculator (Polaris / Sigma Octantis via astronomy-engine)
// - Centroid-guided Capture-to-Center angular offset measurement
// - Tonight's Guided Session Sequencer target ranker
// - MediaRecorder MIME selection & time-lapse WebM compiler

import * as Astronomy from 'astronomy-engine';
import { getSkyState, type ObserverLocation, type WeatherSnapshot } from './astronomy.ts';
import { MESSIER_110_CATALOG } from './messierCatalog.ts';
import { computeFrameSharpness, drawOrientedFrame, type OpticalOrientation } from './telescopeClient.ts';

// ---------------------------------------------------------------------------
// 1. Continuous Live Stacker (EAA) + Histogram Stretch
// ---------------------------------------------------------------------------
export interface HistogramStretch {
  blackPoint: number; // 0 .. 0.85
  midtone: number; // 0.25 .. 2.8 (gamma exponent: <1 lifts shadows/midtones)
  whitePoint: number; // 0.15 .. 1.0
  saturation: number; // 0 .. 1.8
}

export const DEFAULT_HISTOGRAM_STRETCH: HistogramStretch = {
  blackPoint: 0.04,
  midtone: 0.82,
  whitePoint: 0.98,
  saturation: 1.12,
};

export interface LiveStackFrameResult {
  frameCount: number;
  rejectedCount: number;
  accepted: boolean;
  alignedShiftPx: number;
  avgShiftPx: number;
  sharpness: number;
  snrBoostEst: number;
  elapsedSec: number;
  error?: string;
}

function getSourceDims(source: HTMLVideoElement | HTMLImageElement): { w: number; h: number } {
  if (source instanceof HTMLVideoElement) {
    return { w: source.videoWidth, h: source.videoHeight };
  }
  return { w: source.naturalWidth, h: source.naturalHeight };
}

function findBrightestPeak(
  px: Uint8ClampedArray,
  w: number,
  h: number,
  xStart: number,
  xEnd: number,
  yStart: number,
  yEnd: number,
  step: number,
): { x: number; y: number; lum: number } {
  let bestScore = -1;
  let bestX = Math.floor((xStart + xEnd) / 2);
  let bestY = Math.floor((yStart + yEnd) / 2);
  for (let y = yStart; y <= yEnd; y += step) {
    const row = y * w;
    for (let x = xStart; x <= xEnd; x += step) {
      const idx = (row + x) * 4;
      const lum = 0.2126 * px[idx] + 0.7152 * px[idx + 1] + 0.0722 * px[idx + 2];
      if (lum > bestScore) {
        bestScore = lum;
        bestX = x;
        bestY = y;
      }
    }
  }
  return { x: bestX, y: bestY, lum: bestScore };
}

export class LiveStackSession {
  private workCanvas: HTMLCanvasElement;
  private workCtx: CanvasRenderingContext2D | null;
  private accum: Float32Array | null = null;
  private darkFrame: Float32Array | null = null;
  private darkFrameCount = 0;
  private width = 0;
  private height = 0;
  private frameCount = 0;
  private rejectedCount = 0;
  private anchorX = 0;
  private anchorY = 0;
  private totalShiftPx = 0;
  private startedAtMs = 0;
  private peakSharpness = 0;

  constructor() {
    this.workCanvas = document.createElement('canvas');
    this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: true });
  }

  get hasDarkFrame(): boolean {
    return this.darkFrame !== null && this.darkFrameCount > 0;
  }

  get count(): number {
    return this.frameCount;
  }

  get dimensions(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  private ensureSize(source: HTMLVideoElement | HTMLImageElement, orientation: OpticalOrientation, maxDim = 920): boolean {
    const { w: srcW, h: srcH } = getSourceDims(source);
    if (!srcW || !srcH || !this.workCtx) return false;
    const swapped = orientation.rotateDeg === 90 || orientation.rotateDeg === 270;
    const baseW = swapped ? srcH : srcW;
    const baseH = swapped ? srcW : srcH;
    const scale = Math.min(1, maxDim / Math.max(baseW, baseH));
    const w = Math.max(160, Math.round(baseW * scale));
    const h = Math.max(120, Math.round(baseH * scale));

    if (w !== this.width || h !== this.height || !this.accum) {
      this.width = w;
      this.height = h;
      this.workCanvas.width = w;
      this.workCanvas.height = h;
      this.accum = new Float32Array(w * h * 3);
      this.frameCount = 0;
      this.rejectedCount = 0;
      this.totalShiftPx = 0;
      this.peakSharpness = 0;
      this.startedAtMs = Date.now();
      // Drop dark frame if resolution/orientation changed
      if (this.darkFrame && this.darkFrame.length !== w * h * 3) {
        this.darkFrame = null;
        this.darkFrameCount = 0;
      }
    }
    return true;
  }

  reset(): void {
    if (this.accum) this.accum.fill(0);
    this.frameCount = 0;
    this.rejectedCount = 0;
    this.totalShiftPx = 0;
    this.peakSharpness = 0;
    this.startedAtMs = Date.now();
  }

  clearDarkFrame(): void {
    this.darkFrame = null;
    this.darkFrameCount = 0;
  }

  async captureDarkFrame(
    source: HTMLVideoElement | HTMLImageElement,
    orientation: OpticalOrientation,
    samples = 5,
    onProgress?: (idx: number, total: number) => void,
  ): Promise<void> {
    if (!this.ensureSize(source, orientation) || !this.workCtx) {
      throw new Error('Live stream is not ready to capture a dark frame.');
    }
    const w = this.width;
    const h = this.height;
    const buf = new Float32Array(w * h * 3);
    for (let i = 0; i < samples; i++) {
      onProgress?.(i + 1, samples);
      drawOrientedFrame(this.workCtx, source, w, h, orientation);
      let px: Uint8ClampedArray;
      try {
        px = this.workCtx.getImageData(0, 0, w, h).data;
      } catch {
        throw new Error('Cannot read pixels from this stream due to cross-origin restrictions.');
      }
      for (let p = 0; p < w * h; p++) {
        const s = p * 4;
        const d = p * 3;
        buf[d] += px[s];
        buf[d + 1] += px[s + 1];
        buf[d + 2] += px[s + 2];
      }
      if (i < samples - 1) {
        await new Promise((r) => window.setTimeout(r, 90));
      }
    }
    for (let i = 0; i < buf.length; i++) {
      buf[i] /= samples;
    }
    this.darkFrame = buf;
    this.darkFrameCount = samples;
  }

  addFrame(
    source: HTMLVideoElement | HTMLImageElement,
    orientation: OpticalOrientation,
    options?: { rejectBlurry?: boolean; align?: boolean },
  ): LiveStackFrameResult {
    if (!this.ensureSize(source, orientation) || !this.workCtx || !this.accum) {
      return {
        frameCount: this.frameCount,
        rejectedCount: this.rejectedCount,
        accepted: false,
        alignedShiftPx: 0,
        avgShiftPx: 0,
        sharpness: 0,
        snrBoostEst: Math.max(1, Math.round(Math.sqrt(Math.max(1, this.frameCount)) * 100) / 100),
        elapsedSec: this.startedAtMs ? Math.floor((Date.now() - this.startedAtMs) / 1000) : 0,
        error: 'Waiting for live stream frame.',
      };
    }

    const w = this.width;
    const h = this.height;
    if (this.frameCount === 0 && this.rejectedCount === 0) {
      this.startedAtMs = Date.now();
    }

    drawOrientedFrame(this.workCtx, source, w, h, orientation);
    let px: Uint8ClampedArray;
    try {
      px = this.workCtx.getImageData(0, 0, w, h).data;
    } catch {
      return {
        frameCount: this.frameCount,
        rejectedCount: this.rejectedCount,
        accepted: false,
        alignedShiftPx: 0,
        avgShiftPx: 0,
        sharpness: 0,
        snrBoostEst: 1,
        elapsedSec: 0,
        error: 'Cross-origin restriction prevents reading pixels from this stream. Use App Window capture or enable CORS.',
      };
    }

    const sharpness = computeFrameSharpness(source, 96) ?? 0;
    if (this.frameCount >= 3 && options?.rejectBlurry && this.peakSharpness > 8 && sharpness < this.peakSharpness * 0.58) {
      this.rejectedCount++;
      return {
        frameCount: this.frameCount,
        rejectedCount: this.rejectedCount,
        accepted: false,
        alignedShiftPx: 0,
        avgShiftPx: this.frameCount > 1 ? Math.round((this.totalShiftPx / (this.frameCount - 1)) * 10) / 10 : 0,
        sharpness,
        snrBoostEst: Math.round(Math.sqrt(this.frameCount) * 100) / 100,
        elapsedSec: Math.floor((Date.now() - this.startedAtMs) / 1000),
      };
    }
    if (sharpness > this.peakSharpness) this.peakSharpness = sharpness;

    let dx = 0;
    let dy = 0;
    const doAlign = options?.align !== false;
    if (doAlign) {
      if (this.frameCount === 0) {
        const peak = findBrightestPeak(
          px,
          w,
          h,
          Math.floor(w * 0.2),
          Math.floor(w * 0.8),
          Math.floor(h * 0.2),
          Math.floor(h * 0.8),
          3,
        );
        this.anchorX = peak.x;
        this.anchorY = peak.y;
      } else {
        const r = 28;
        const peak = findBrightestPeak(
          px,
          w,
          h,
          Math.max(2, this.anchorX - r),
          Math.min(w - 3, this.anchorX + r),
          Math.max(2, this.anchorY - r),
          Math.min(h - 3, this.anchorY + r),
          2,
        );
        dx = peak.x - this.anchorX;
        dy = peak.y - this.anchorY;
      }
    }

    const shift = Math.hypot(dx, dy);
    if (this.frameCount > 0) this.totalShiftPx += shift;

    const accum = this.accum;
    const dark = this.darkFrame;
    for (let y = 0; y < h; y++) {
      const sy = Math.max(0, Math.min(h - 1, y + dy));
      const sRow = sy * w;
      const dRow = y * w;
      for (let x = 0; x < w; x++) {
        const sx = Math.max(0, Math.min(w - 1, x + dx));
        const sIdx = (sRow + sx) * 4;
        const aIdx = (dRow + x) * 3;
        if (dark) {
          accum[aIdx] += Math.max(0, px[sIdx] - dark[aIdx]);
          accum[aIdx + 1] += Math.max(0, px[sIdx + 1] - dark[aIdx + 1]);
          accum[aIdx + 2] += Math.max(0, px[sIdx + 2] - dark[aIdx + 2]);
        } else {
          accum[aIdx] += px[sIdx];
          accum[aIdx + 1] += px[sIdx + 1];
          accum[aIdx + 2] += px[sIdx + 2];
        }
      }
    }

    this.frameCount++;
    return {
      frameCount: this.frameCount,
      rejectedCount: this.rejectedCount,
      accepted: true,
      alignedShiftPx: Math.round(shift * 10) / 10,
      avgShiftPx: this.frameCount > 1 ? Math.round((this.totalShiftPx / (this.frameCount - 1)) * 10) / 10 : 0,
      sharpness,
      snrBoostEst: Math.round(Math.sqrt(this.frameCount) * 100) / 100,
      elapsedSec: Math.floor((Date.now() - this.startedAtMs) / 1000),
    };
  }

  computeHistogram(bins = 64): number[] {
    const out = new Array<number>(bins).fill(0);
    if (!this.accum || this.frameCount === 0) return out;
    const invN = 1 / this.frameCount;
    const totalPx = this.width * this.height;
    const stride = Math.max(1, Math.floor(totalPx / 12000));
    let maxBin = 1;
    for (let i = 0; i < totalPx; i += stride) {
      const a = i * 3;
      const lum = (0.2126 * this.accum[a] + 0.7152 * this.accum[a + 1] + 0.0722 * this.accum[a + 2]) * invN;
      const b = Math.max(0, Math.min(bins - 1, Math.floor((lum / 255) * bins)));
      out[b]++;
      if (out[b] > maxBin) maxBin = out[b];
    }
    return out.map((v) => Math.round((v / maxBin) * 1000) / 1000);
  }

  autoStretchParams(): HistogramStretch {
    if (!this.accum || this.frameCount === 0) return { ...DEFAULT_HISTOGRAM_STRETCH };
    const hist = new Uint32Array(256);
    const invN = 1 / this.frameCount;
    const totalPx = this.width * this.height;
    const stride = Math.max(1, Math.floor(totalPx / 20000));
    let sampled = 0;
    for (let i = 0; i < totalPx; i += stride) {
      const a = i * 3;
      const lum = (0.2126 * this.accum[a] + 0.7152 * this.accum[a + 1] + 0.0722 * this.accum[a + 2]) * invN;
      const b = Math.max(0, Math.min(255, Math.round(lum)));
      hist[b]++;
      sampled++;
    }
    const percentile = (p: number) => {
      const target = sampled * p;
      let acc = 0;
      for (let i = 0; i < 256; i++) {
        acc += hist[i];
        if (acc >= target) return i / 255;
      }
      return 1;
    };
    const p08 = percentile(0.08);
    const p50 = percentile(0.5);
    const p996 = percentile(0.996);
    const blackPoint = Math.max(0, Math.min(0.75, Math.round(p08 * 0.92 * 100) / 100));
    const whitePoint = Math.max(blackPoint + 0.14, Math.min(1, Math.round(Math.max(p996, 0.35) * 100) / 100));
    const normMed = Math.max(0.04, Math.min(0.9, (p50 - blackPoint) / (whitePoint - blackPoint)));
    // Aim midtone median toward ~0.18 (classic dark-sky stretch without washing out)
    const rawGamma = Math.log(0.18) / Math.log(normMed);
    const midtone = Math.max(0.35, Math.min(1.6, Math.round(rawGamma * 100) / 100));
    return { blackPoint, midtone, whitePoint, saturation: 1.18 };
  }

  renderStretched(targetCanvas: HTMLCanvasElement, stretch: HistogramStretch): void {
    if (!this.accum || this.frameCount === 0 || !this.width || !this.height) return;
    if (targetCanvas.width !== this.width || targetCanvas.height !== this.height) {
      targetCanvas.width = this.width;
      targetCanvas.height = this.height;
    }
    const ctx = targetCanvas.getContext('2d');
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    const out = ctx.createImageData(w, h);
    const dst = out.data;
    const accum = this.accum;
    const invN = 1 / this.frameCount;

    const bp = Math.max(0, Math.min(0.9, stretch.blackPoint)) * 255;
    const wp = Math.max(bp + 12, Math.min(255, stretch.whitePoint * 255));
    const invSpan = 1 / (wp - bp);
    const gamma = Math.max(0.2, Math.min(3.0, stretch.midtone));
    const sat = Math.max(0, Math.min(2.0, stretch.saturation));

    // Precompute 256-entry stretch LUT for fast real-time updates
    const lut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      const t = Math.max(0, Math.min(1, (i - bp) * invSpan));
      lut[i] = Math.round(Math.pow(t, gamma) * 255);
    }

    for (let i = 0; i < w * h; i++) {
      const a = i * 3;
      const o = i * 4;
      const r0 = lut[Math.min(255, Math.max(0, Math.round(accum[a] * invN)))];
      const g0 = lut[Math.min(255, Math.max(0, Math.round(accum[a + 1] * invN)))];
      const b0 = lut[Math.min(255, Math.max(0, Math.round(accum[a + 2] * invN)))];
      if (Math.abs(sat - 1) > 0.02) {
        const lum = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
        dst[o] = Math.max(0, Math.min(255, Math.round(lum + (r0 - lum) * sat)));
        dst[o + 1] = Math.max(0, Math.min(255, Math.round(lum + (g0 - lum) * sat)));
        dst[o + 2] = Math.max(0, Math.min(255, Math.round(lum + (b0 - lum) * sat)));
      } else {
        dst[o] = r0;
        dst[o + 1] = g0;
        dst[o + 2] = b0;
      }
      dst[o + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
  }

  exportDataUrl(stretch: HistogramStretch, mimeType: 'image/jpeg' | 'image/png' = 'image/jpeg', quality = 0.93): string {
    const out = document.createElement('canvas');
    this.renderStretched(out, stretch);
    return out.toDataURL(mimeType, quality);
  }
}

// ---------------------------------------------------------------------------
// 2. Planetary Lucky Imaging (Best-% Sharpest Frame Stacker)
// ---------------------------------------------------------------------------
export interface LuckyStackResult {
  stackedDataUrl: string;
  totalCaptured: number;
  framesKept: number;
  keepPct: number;
  bestSharpness: number;
  medianSharpness: number;
  snrBoostEst: number;
}

export async function luckyStackFrames(
  source: HTMLVideoElement | HTMLImageElement,
  totalFrames: 20 | 40 | 60,
  keepPct: 20 | 35 | 50,
  orientation: OpticalOrientation,
  onProgress?: (phase: 'capturing' | 'stacking', current: number, total: number) => void,
): Promise<LuckyStackResult> {
  const { w: srcW, h: srcH } = getSourceDims(source);
  if (!srcW || !srcH) throw new Error('Live stream dimensions unavailable.');

  const swapped = orientation.rotateDeg === 90 || orientation.rotateDeg === 270;
  const baseW = swapped ? srcH : srcW;
  const baseH = swapped ? srcW : srcH;
  const scale = Math.min(1, 760 / Math.max(baseW, baseH));
  const w = Math.max(160, Math.round(baseW * scale));
  const h = Math.max(120, Math.round(baseH * scale));

  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas unavailable for lucky imaging.');

  const captured: Array<{ data: Uint8ClampedArray; sharpness: number }> = [];
  for (let i = 0; i < totalFrames; i++) {
    onProgress?.('capturing', i + 1, totalFrames);
    drawOrientedFrame(ctx, source, w, h, orientation);
    let data: Uint8ClampedArray;
    try {
      data = ctx.getImageData(0, 0, w, h).data;
    } catch {
      throw new Error('Cannot read pixels from this stream because cross-origin access is blocked. Use App Window capture.');
    }
    // Copy pixel buffer for ranking
    const copy = new Uint8ClampedArray(data);
    const sharpness = computeFrameSharpness(source, 112) ?? 0;
    captured.push({ data: copy, sharpness });
    if (i < totalFrames - 1) {
      await new Promise((r) => window.setTimeout(r, 45));
    }
  }

  const sorted = [...captured].sort((a, b) => b.sharpness - a.sharpness);
  const framesKept = Math.max(2, Math.round((totalFrames * keepPct) / 100));
  const bestSharpness = Math.round((sorted[0]?.sharpness ?? 0) * 10) / 10;
  const medianSharpness = Math.round((sorted[Math.floor(sorted.length / 2)]?.sharpness ?? 0) * 10) / 10;
  const chosen = sorted.slice(0, framesKept);

  const accum = new Float32Array(w * h * 3);
  const anchor = findBrightestPeak(
    chosen[0].data,
    w,
    h,
    Math.floor(w * 0.12),
    Math.floor(w * 0.88),
    Math.floor(h * 0.12),
    Math.floor(h * 0.88),
    3,
  );

  for (let f = 0; f < chosen.length; f++) {
    onProgress?.('stacking', f + 1, chosen.length);
    const px = chosen[f].data;
    let dx = 0;
    let dy = 0;
    if (f > 0) {
      const r = 34;
      const peak = findBrightestPeak(
        px,
        w,
        h,
        Math.max(2, anchor.x - r),
        Math.min(w - 3, anchor.x + r),
        Math.max(2, anchor.y - r),
        Math.min(h - 3, anchor.y + r),
        2,
      );
      dx = peak.x - anchor.x;
      dy = peak.y - anchor.y;
    }
    for (let y = 0; y < h; y++) {
      const sy = Math.max(0, Math.min(h - 1, y + dy));
      const sRow = sy * w;
      const dRow = y * w;
      for (let x = 0; x < w; x++) {
        const sx = Math.max(0, Math.min(w - 1, x + dx));
        const sIdx = (sRow + sx) * 4;
        const aIdx = (dRow + x) * 3;
        accum[aIdx] += px[sIdx];
        accum[aIdx + 1] += px[sIdx + 1];
        accum[aIdx + 2] += px[sIdx + 2];
      }
    }
  }

  // Average + mild crisp contrast sharpening (3x3 unsharp kernel, amount 0.45)
  const avg = new Float32Array(w * h * 3);
  for (let i = 0; i < accum.length; i++) avg[i] = accum[i] / framesKept;

  const out = ctx.createImageData(w, h);
  const dst = out.data;
  const amount = 0.45;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 3;
      const o = (y * w + x) * 4;
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
        const up = ((y - 1) * w + x) * 3;
        const dn = ((y + 1) * w + x) * 3;
        const lt = (y * w + (x - 1)) * 3;
        const rt = (y * w + (x + 1)) * 3;
        for (let c = 0; c < 3; c++) {
          const blur = (avg[up + c] + avg[dn + c] + avg[lt + c] + avg[rt + c]) * 0.25;
          const val = avg[idx + c] + (avg[idx + c] - blur) * amount;
          dst[o + c] = Math.max(0, Math.min(255, Math.round(val)));
        }
      } else {
        dst[o] = Math.round(avg[idx]);
        dst[o + 1] = Math.round(avg[idx + 1]);
        dst[o + 2] = Math.round(avg[idx + 2]);
      }
      dst[o + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return {
    stackedDataUrl: work.toDataURL('image/jpeg', 0.94),
    totalCaptured: totalFrames,
    framesKept,
    keepPct,
    bestSharpness,
    medianSharpness,
    snrBoostEst: Math.round(Math.sqrt(framesKept) * 100) / 100,
  };
}

// ---------------------------------------------------------------------------
// 3. Polar Alignment Helper (Polaris / Sigma Octantis via astronomy-engine)
// ---------------------------------------------------------------------------
export interface PolarAlignmentInfo {
  hemisphere: 'north' | 'south';
  starName: string;
  altitudeDeg: number;
  lstHours: number;
  hourAngleHours: number;
  clockAngleDeg: number; // 0° = 12 o'clock (top), clockwise
  clockLabel: string; // e.g. "04:18"
  polarOffsetArcmin: number;
}

const POLARIS_RA_HOURS = 2 + 31 / 60 + 49.09 / 3600; // J2000; close enough to JNow for polar-scope clock (~2-3 min)
const POLARIS_OFFSET_ARCMIN = 38.5; // ~0.64° from NCP (epoch ~2026)
const SIGMA_OCT_RA_HOURS = 21 + 8 / 60 + 47 / 3600;
const SIGMA_OCT_OFFSET_ARCMIN = 63.0; // ~1.05° from SCP

function formatClockFromDeg(degCwFromTop: number): string {
  const norm = ((degCwFromTop % 360) + 360) % 360;
  const totalMinutes = Math.round((norm / 360) * 12 * 60) % (12 * 60);
  let h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) h = 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatHoursHM(hours: number): string {
  const norm = ((hours % 24) + 24) % 24;
  const h = Math.floor(norm);
  const m = Math.floor((norm - h) * 60);
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
}

export function computePolarAlignment(latDeg: number, lonDeg: number, date = new Date(), invertedScope = false): PolarAlignmentInfo {
  const hemisphere: 'north' | 'south' = latDeg >= 0 ? 'north' : 'south';
  const gmst = Astronomy.SiderealTime(date);
  const lstHours = (((gmst + lonDeg / 15) % 24) + 24) % 24;
  const starRa = hemisphere === 'north' ? POLARIS_RA_HOURS : SIGMA_OCT_RA_HOURS;
  const hourAngleHours = (((lstHours - starRa) % 24) + 24) % 24;

  // Looking north at NCP: when HA = 0h Polaris is at upper culmination (12 o'clock / 0°),
  // as HA increases Polaris moves counter-clockwise around the pole (9 o'clock at HA = 6h).
  // Looking south at SCP: upper culmination is at 12 o'clock, increasing HA moves clockwise.
  let clockAngleDeg =
    hemisphere === 'north' ? (360 - (hourAngleHours / 24) * 360) % 360 : ((hourAngleHours / 24) * 360) % 360;

  if (invertedScope) {
    clockAngleDeg = (clockAngleDeg + 180) % 360;
  }

  return {
    hemisphere,
    starName: hemisphere === 'north' ? 'Polaris' : 'Sigma Octantis',
    altitudeDeg: Math.round(Math.abs(latDeg) * 10) / 10,
    lstHours,
    hourAngleHours,
    clockAngleDeg,
    clockLabel: formatClockFromDeg(clockAngleDeg),
    polarOffsetArcmin: hemisphere === 'north' ? POLARIS_OFFSET_ARCMIN : SIGMA_OCT_OFFSET_ARCMIN,
  };
}

// ---------------------------------------------------------------------------
// 4. Centroid-Guided Capture-to-Center Offset Measurement
// ---------------------------------------------------------------------------
export interface CenterOffsetResult {
  ok: boolean;
  error?: string;
  targetName: string;
  peakXPct: number;
  peakYPct: number;
  peakSnr: number;
  offsetXDeg: number; // positive = target is right of center
  offsetYDeg: number; // positive = target is above center
  totalOffsetArcmin: number;
  suggestedRaHours: number;
  suggestedDecDeg: number;
  snapshotDataUrl: string;
}

export function measureCenterOffset(
  source: HTMLVideoElement | HTMLImageElement,
  orientation: OpticalOrientation,
  currentMountRaHours: number,
  currentMountDecDeg: number,
  targetName: string,
  fovWidthDeg: number,
  invertEW = false,
  invertNS = false,
): CenterOffsetResult {
  const { w: srcW, h: srcH } = getSourceDims(source);
  if (!srcW || !srcH) {
    return {
      ok: false,
      error: 'Live feed is not ready.',
      targetName,
      peakXPct: 50,
      peakYPct: 50,
      peakSnr: 0,
      offsetXDeg: 0,
      offsetYDeg: 0,
      totalOffsetArcmin: 0,
      suggestedRaHours: currentMountRaHours,
      suggestedDecDeg: currentMountDecDeg,
      snapshotDataUrl: '',
    };
  }

  const swapped = orientation.rotateDeg === 90 || orientation.rotateDeg === 270;
  const baseW = swapped ? srcH : srcW;
  const baseH = swapped ? srcW : srcH;
  const scale = Math.min(1, 640 / Math.max(baseW, baseH));
  const w = Math.max(120, Math.round(baseW * scale));
  const h = Math.max(90, Math.round(baseH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      ok: false,
      error: 'Canvas unavailable.',
      targetName,
      peakXPct: 50,
      peakYPct: 50,
      peakSnr: 0,
      offsetXDeg: 0,
      offsetYDeg: 0,
      totalOffsetArcmin: 0,
      suggestedRaHours: currentMountRaHours,
      suggestedDecDeg: currentMountDecDeg,
      snapshotDataUrl: '',
    };
  }

  drawOrientedFrame(ctx, source, w, h, orientation);
  let px: Uint8ClampedArray;
  try {
    px = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return {
      ok: false,
      error: 'Cannot measure offset on a cross-origin restricted network stream.',
      targetName,
      peakXPct: 50,
      peakYPct: 50,
      peakSnr: 0,
      offsetXDeg: 0,
      offsetYDeg: 0,
      totalOffsetArcmin: 0,
      suggestedRaHours: currentMountRaHours,
      suggestedDecDeg: currentMountDecDeg,
      snapshotDataUrl: '',
    };
  }

  // Background mean & std
  let sum = 0;
  let sumSq = 0;
  let cnt = 0;
  for (let i = 0; i < w * h; i += 9) {
    const o = i * 4;
    const lum = 0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2];
    sum += lum;
    sumSq += lum * lum;
    cnt++;
  }
  const mean = sum / Math.max(1, cnt);
  const std = Math.sqrt(Math.max(1, sumSq / Math.max(1, cnt) - mean * mean));

  const peak = findBrightestPeak(
    px,
    w,
    h,
    Math.floor(w * 0.06),
    Math.floor(w * 0.94),
    Math.floor(h * 0.06),
    Math.floor(h * 0.94),
    2,
  );
  const snr = (peak.lum - mean) / Math.max(2, std);

  if (snr < 2.2 || peak.lum < mean + 18) {
    return {
      ok: false,
      error: 'No bright star, planet, or target core detected in frame (sky may be covered or too dim).',
      targetName,
      peakXPct: 50,
      peakYPct: 50,
      peakSnr: Math.round(snr * 10) / 10,
      offsetXDeg: 0,
      offsetYDeg: 0,
      totalOffsetArcmin: 0,
      suggestedRaHours: currentMountRaHours,
      suggestedDecDeg: currentMountDecDeg,
      snapshotDataUrl: canvas.toDataURL('image/jpeg', 0.85),
    };
  }

  // Intensity-weighted centroid in a 16px patch around brightest peak
  let wx = 0;
  let wy = 0;
  let wSum = 0;
  const r = 16;
  const floor = mean + (peak.lum - mean) * 0.35;
  for (let y = Math.max(0, peak.y - r); y <= Math.min(h - 1, peak.y + r); y++) {
    for (let x = Math.max(0, peak.x - r); x <= Math.min(w - 1, peak.x + r); x++) {
      const o = (y * w + x) * 4;
      const lum = 0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2];
      const wt = Math.max(0, lum - floor);
      wx += x * wt;
      wy += y * wt;
      wSum += wt;
    }
  }
  const cx = wSum > 0 ? wx / wSum : peak.x;
  const cy = wSum > 0 ? wy / wSum : peak.y;

  const fovW = Math.max(0.2, Math.min(35, fovWidthDeg));
  const fovH = fovW * (h / w);
  const dxNorm = (cx - w / 2) / w; // +right
  const dyNorm = (h / 2 - cy) / h; // +up
  const offsetXDeg = dxNorm * fovW;
  const offsetYDeg = dyNorm * fovH;
  const totalOffsetArcmin = Math.round(Math.hypot(offsetXDeg, offsetYDeg) * 60 * 10) / 10;

  // Map frame offset to equatorial delta (capped to ±5° per nudge for mechanical safety)
  const cosDec = Math.max(0.15, Math.cos((currentMountDecDeg * Math.PI) / 180));
  const rawDeltaRaDeg = Math.max(-5, Math.min(5, (invertEW ? -offsetXDeg : offsetXDeg) / cosDec));
  const rawDeltaDecDeg = Math.max(-5, Math.min(5, invertNS ? -offsetYDeg : offsetYDeg));
  const suggestedRaHours = (((currentMountRaHours + rawDeltaRaDeg / 15) % 24) + 24) % 24;
  const suggestedDecDeg = Math.max(-89.5, Math.min(89.5, currentMountDecDeg + rawDeltaDecDeg));

  // Annotate snapshot with crosshair + detected target circle
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 18, h / 2);
  ctx.lineTo(w / 2 + 18, h / 2);
  ctx.moveTo(w / 2, h / 2 - 18);
  ctx.lineTo(w / 2, h / 2 + 18);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(251, 191, 36, 0.95)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 14, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(w / 2, h / 2);
  ctx.lineTo(cx, cy);
  ctx.stroke();
  ctx.setLineDash([]);

  return {
    ok: true,
    targetName,
    peakXPct: Math.round((cx / w) * 1000) / 10,
    peakYPct: Math.round((cy / h) * 1000) / 10,
    peakSnr: Math.round(snr * 10) / 10,
    offsetXDeg: Math.round(offsetXDeg * 1000) / 1000,
    offsetYDeg: Math.round(offsetYDeg * 1000) / 1000,
    totalOffsetArcmin,
    suggestedRaHours,
    suggestedDecDeg,
    snapshotDataUrl: canvas.toDataURL('image/jpeg', 0.88),
  };
}

// ---------------------------------------------------------------------------
// 5. Tonight's Guided Session Sequencer Builder
// ---------------------------------------------------------------------------
export type SequenceActionKind = 'capture' | 'stack-10' | 'lucky-40' | 'live-stack';
export type TourFilterKind = 'mix' | 'solar-system' | 'deep-sky' | 'messier';

export interface SequencerStep {
  id: string;
  targetId: string;
  name: string;
  category: string;
  raHours: number;
  decDeg: number;
  altitudeDeg: number;
  magnitude: number;
  moonSepDeg: number;
  action: SequenceActionKind;
  status: 'pending' | 'active' | 'done';
  note: string;
}

function angularSepDeg(ra1H: number, dec1D: number, ra2H: number, dec2D: number): number {
  const r1 = (ra1H * 15 * Math.PI) / 180;
  const d1 = (dec1D * Math.PI) / 180;
  const r2 = (ra2H * 15 * Math.PI) / 180;
  const d2 = (dec2D * Math.PI) / 180;
  const c = Math.max(-1, Math.min(1, Math.sin(d1) * Math.sin(d2) + Math.cos(d1) * Math.cos(d2) * Math.cos(r1 - r2)));
  return (Math.acos(c) * 180) / Math.PI;
}

export function buildTonightTour(
  location: ObserverLocation,
  weather: WeatherSnapshot | null,
  filter: TourFilterKind,
  limit = 6,
): SequencerStep[] {
  const now = new Date();
  const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
  const sky = getSkyState(now, location, weather);
  const moonEq = Astronomy.Equator(Astronomy.Body.Moon, now, observer, true, true);
  const moonIllum = sky.moon.illuminationPct;
  const sunEq = Astronomy.Equator(Astronomy.Body.Sun, now, observer, true, true);

  interface Candidate {
    targetId: string;
    name: string;
    category: string;
    raHours: number;
    decDeg: number;
    altitudeDeg: number;
    magnitude: number;
    moonSepDeg: number;
    score: number;
    action: SequenceActionKind;
    note: string;
  }

  const seen = new Set<string>();
  const candidates: Candidate[] = [];

  for (const b of sky.bodies) {
    if (b.id.toLowerCase() === 'sun' || b.name.trim().toLowerCase() === 'sun') continue;
    if (b.altitudeDeg < 12) continue;
    const sunSep = angularSepDeg(b.raHours, b.decDeg, sunEq.ra, sunEq.dec);
    if (sunSep < 12) continue;
    const isSS = b.category === 'Planet' || b.category === 'Moon';
    if (filter === 'solar-system' && !isSS) continue;
    if (filter === 'deep-sky' && isSS) continue;
    if (filter === 'messier') continue;
    seen.add(b.id);

    const moonSep = b.category === 'Moon' ? 180 : angularSepDeg(b.raHours, b.decDeg, moonEq.ra, moonEq.dec);
    let score = b.altitudeDeg * 0.9 - b.magnitude * 4.5 + (isSS ? 26 : 0);
    if (!isSS && moonIllum > 45 && moonSep < 45) score -= (45 - moonSep) * 0.6;

    candidates.push({
      targetId: b.id,
      name: b.name,
      category: b.category,
      raHours: b.raHours,
      decDeg: b.decDeg,
      altitudeDeg: Math.round(b.altitudeDeg),
      magnitude: b.magnitude,
      moonSepDeg: Math.round(moonSep),
      score,
      action: isSS ? 'lucky-40' : 'live-stack',
      note: isSS
        ? b.category === 'Moon'
          ? 'Best for sharp lunar lucky imaging'
          : `Bright planet at ${Math.round(b.altitudeDeg)}° alt`
        : moonIllum > 50 && moonSep < 40
          ? `Close to bright Moon (${Math.round(moonSep)}°)`
          : `${b.category} · ${Math.round(b.altitudeDeg)}° alt`,
    });
  }

  if (filter !== 'solar-system') {
    for (const m of MESSIER_110_CATALOG) {
      if (seen.has(m.id)) continue;
      const hor = Astronomy.Horizon(now, observer, m.raHours, m.decDeg, 'normal');
      if (hor.altitude < 18) continue;
      const sunSep = angularSepDeg(m.raHours, m.decDeg, sunEq.ra, sunEq.dec);
      if (sunSep < 18) continue;
      const moonSep = angularSepDeg(m.raHours, m.decDeg, moonEq.ra, moonEq.dec);
      let score = hor.altitude * 0.85 + (10 - m.magnitude) * 6.5;
      if (moonIllum > 45 && moonSep < 45) score -= (45 - moonSep) * 0.7;
      if (m.category === 'Nebula' || m.category === 'Cluster') score += 4;
      seen.add(m.id);
      candidates.push({
        targetId: m.id,
        name: `M${m.mNum} ${m.name}`,
        category: m.category,
        raHours: m.raHours,
        decDeg: m.decDeg,
        altitudeDeg: Math.round(hor.altitude),
        magnitude: m.magnitude,
        moonSepDeg: Math.round(moonSep),
        score,
        action: m.magnitude <= 6 ? 'stack-10' : 'live-stack',
        note: `${m.objectType} in ${m.constellation} · mag ${m.magnitude.toFixed(1)}`,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // For 'mix', guarantee variety: up to 2 solar system + rest deep sky/Messier
  let picked: Candidate[] = [];
  if (filter === 'mix') {
    const ss = candidates.filter((c) => c.category === 'Planet' || c.category === 'Moon').slice(0, 2);
    const dso = candidates.filter((c) => c.category !== 'Planet' && c.category !== 'Moon').slice(0, limit - ss.length);
    picked = [...ss, ...dso];
  } else {
    picked = candidates.slice(0, limit);
  }

  return picked.map((c, idx) => ({
    id: `seq-${c.targetId}-${Date.now()}-${idx}`,
    targetId: c.targetId,
    name: c.name,
    category: c.category,
    raHours: c.raHours,
    decDeg: c.decDeg,
    altitudeDeg: c.altitudeDeg,
    magnitude: c.magnitude,
    moonSepDeg: c.moonSepDeg,
    action: c.action,
    status: idx === 0 ? 'active' : 'pending',
    note: c.note,
  }));
}

// ---------------------------------------------------------------------------
// 6. MediaRecorder MIME Picker & Time-Lapse WebM Compiler
// ---------------------------------------------------------------------------
export function pickSupportedRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m));
}

export async function compileFramesToVideo(frameDataUrls: string[], fps = 6): Promise<Blob> {
  if (frameDataUrls.length === 0) throw new Error('No frames to compile.');
  if (typeof MediaRecorder === 'undefined') throw new Error('Video recording is not supported in this browser.');

  const loadImg = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to decode captured frame.'));
      img.src = src;
    });

  const first = await loadImg(frameDataUrls[0]);
  const w = Math.min(1280, first.naturalWidth || 960);
  const h = Math.round((w * (first.naturalHeight || 540)) / (first.naturalWidth || 960));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');

  const stream = canvas.captureStream(fps);
  const mimeType = pickSupportedRecorderMimeType();
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 4_500_000 } : undefined);
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const done = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }));
  });

  recorder.start();
  const delayMs = Math.max(80, Math.round(1000 / fps));
  for (let i = 0; i < frameDataUrls.length; i++) {
    const img = i === 0 ? first : await loadImg(frameDataUrls[i]);
    ctx.drawImage(img, 0, 0, w, h);
    await new Promise((r) => window.setTimeout(r, delayMs));
  }
  recorder.stop();
  stream.getTracks().forEach((t) => t.stop());
  return done;
}
