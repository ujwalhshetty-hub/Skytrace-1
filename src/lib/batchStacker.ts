// src/lib/batchStacker.ts
// Offline multi-frame astrophotography calibration & stacking engine:
// - Accepts PNG/JPG/WebP and FITS (.fits/.fit/.fts) Light, Dark, Flat, and Bias frames
// - Master Bias / Master Dark subtraction + normalized Master Flat division
// - Laplacian sharpness ranking & automatic worst-frame rejection
// - Multi-star peak translation alignment (median shift across brightest anchors)
// - Mean and 2-pass Sigma-Clipped Mean stacking (rejects satellites, planes, hot pixels)
// - Optional automatic STF stretch for dark linear FITS stacks
import { decodeFitsToPlanes, imageDataToDataUrl } from './astroProcessing.ts';

export type StackCombineMode = 'mean' | 'sigma';

export interface BatchFrameStat {
  name: string;
  sharpness: number;
  dx: number;
  dy: number;
  kept: boolean;
}

export interface BatchStackResult {
  imageData: ImageData;
  dataUrl: string;
  width: number;
  height: number;
  totalLights: number;
  keptLights: number;
  rejectedLights: number;
  darkCount: number;
  flatCount: number;
  biasCount: number;
  avgShiftPx: number;
  snrBoostEst: number;
  mode: StackCombineMode;
  frameStats: BatchFrameStat[];
}

interface FloatRgbFrame {
  name: string;
  width: number;
  height: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

export function isFitsFileName(name: string): boolean {
  return /\.(fits?|fts)$/i.test(name.trim());
}

const yieldFrame = () => new Promise<void>((r) => setTimeout(r, 0));

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function mtf(m: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (Math.abs(m - 0.5) < 1e-4) return x;
  return ((m - 1) * x) / ((2 * m - 1) * x - m);
}

function resizePlaneNearest(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  if (sw === dw && sh === dh) return src;
  const dst = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / dh));
    const dRow = y * dw;
    const sRow = sy * sw;
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / dw));
      dst[dRow + x] = src[sRow + sx];
    }
  }
  return dst;
}

async function decodeFileToFloatRgb(file: File, maxDim: number, targetW?: number, targetH?: number): Promise<FloatRgbFrame> {
  if (isFitsFileName(file.name)) {
    const buf = await file.arrayBuffer();
    const decoded = decodeFitsToPlanes(buf, maxDim);
    const dw = targetW ?? decoded.width;
    const dh = targetH ?? decoded.height;
    return {
      name: file.name,
      width: dw,
      height: dh,
      r: resizePlaneNearest(decoded.r, decoded.width, decoded.height, dw, dh),
      g: resizePlaneNearest(decoded.g, decoded.width, decoded.height, dw, dh),
      b: resizePlaneNearest(decoded.b, decoded.width, decoded.height, dw, dh),
    };
  }

  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode image: ${file.name}`));
      el.src = objUrl;
    });
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    if (!nw || !nh) throw new Error(`Empty image dimensions: ${file.name}`);
    const scale = Math.min(1, maxDim / Math.max(nw, nh));
    const dw = targetW ?? Math.max(16, Math.round(nw * scale));
    const dh = targetH ?? Math.max(16, Math.round(nh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dw;
    canvas.height = dh;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(img, 0, 0, dw, dh);
    const data = ctx.getImageData(0, 0, dw, dh).data;
    const n = dw * dh;
    const r = new Float32Array(n);
    const g = new Float32Array(n);
    const b = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      r[i] = data[p] / 255;
      g[i] = data[p + 1] / 255;
      b[i] = data[p + 2] / 255;
    }
    return { name: file.name, width: dw, height: dh, r, g, b };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

async function averageMaster(
  files: File[],
  w: number,
  h: number,
  maxDim: number,
  label: string,
  onProgress?: (stage: string, done: number, total: number) => void,
): Promise<{ r: Float32Array; g: Float32Array; b: Float32Array } | null> {
  if (!files.length) return null;
  const n = w * h;
  const mr = new Float32Array(n);
  const mg = new Float32Array(n);
  const mb = new Float32Array(n);
  for (let i = 0; i < files.length; i++) {
    onProgress?.(label, i + 1, files.length);
    const fr = await decodeFileToFloatRgb(files[i], maxDim, w, h);
    for (let p = 0; p < n; p++) {
      mr[p] += fr.r[p];
      mg[p] += fr.g[p];
      mb[p] += fr.b[p];
    }
    await yieldFrame();
  }
  const inv = 1 / files.length;
  for (let p = 0; p < n; p++) {
    mr[p] *= inv;
    mg[p] *= inv;
    mb[p] *= inv;
  }
  return { r: mr, g: mg, b: mb };
}

function sampleMedian(arr: Float32Array): number {
  const step = Math.max(1, Math.floor(arr.length / 8000));
  const vals: number[] = [];
  for (let i = 0; i < arr.length; i += step) vals.push(arr[i]);
  vals.sort((a, b) => a - b);
  return vals[Math.floor(vals.length * 0.5)] ?? 0;
}

function computeSharpness(fr: FloatRgbFrame): number {
  const { width: w, height: h, r, g, b } = fr;
  const x0 = Math.floor(w * 0.2);
  const x1 = Math.floor(w * 0.8);
  const y0 = Math.floor(h * 0.2);
  const y1 = Math.floor(h * 0.8);
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  const lum = (idx: number) => 0.2126 * r[idx] + 0.7152 * g[idx] + 0.0722 * b[idx];
  for (let y = y0 + 2; y < y1 - 2; y += 3) {
    const row = y * w;
    for (let x = x0 + 2; x < x1 - 2; x += 3) {
      const idx = row + x;
      const lap = 4 * lum(idx) - lum(idx - 1) - lum(idx + 1) - lum(idx - w) - lum(idx + w);
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }
  if (count < 10) return 0;
  const mean = sum / count;
  return Math.max(0, sumSq / count - mean * mean) * 10000;
}

function findAnchorStars(fr: FloatRgbFrame, count = 6): Array<{ x: number; y: number }> {
  const { width: w, height: h, r, g, b } = fr;
  const x0 = Math.floor(w * 0.15);
  const x1 = Math.floor(w * 0.85);
  const y0 = Math.floor(h * 0.15);
  const y1 = Math.floor(h * 0.85);
  const peaks: Array<{ x: number; y: number; v: number }> = [];
  for (let y = y0; y < y1; y += 4) {
    const row = y * w;
    for (let x = x0; x < x1; x += 4) {
      const idx = row + x;
      const v = 0.2126 * r[idx] + 0.7152 * g[idx] + 0.0722 * b[idx];
      if (v > 0.12) {
        peaks.push({ x, y, v });
      }
    }
  }
  peaks.sort((a, bVal) => bVal.v - a.v);
  const anchors: Array<{ x: number; y: number }> = [];
  const minSepSq = 36 * 36;
  for (const p of peaks) {
    if (anchors.some((a) => (a.x - p.x) ** 2 + (a.y - p.y) ** 2 < minSepSq)) continue;
    anchors.push({ x: p.x, y: p.y });
    if (anchors.length >= count) break;
  }
  if (anchors.length === 0) anchors.push({ x: Math.floor(w / 2), y: Math.floor(h / 2) });
  return anchors;
}

function estimateShift(fr: FloatRgbFrame, anchors: Array<{ x: number; y: number }>, radius = 40): { dx: number; dy: number } {
  const { width: w, height: h, r, g, b } = fr;
  const dxs: number[] = [];
  const dys: number[] = [];
  for (const a of anchors) {
    const minX = Math.max(2, a.x - radius);
    const maxX = Math.min(w - 3, a.x + radius);
    const minY = Math.max(2, a.y - radius);
    const maxY = Math.min(h - 3, a.y + radius);
    let bestV = -1;
    let bx = a.x;
    let by = a.y;
    for (let y = minY; y <= maxY; y += 2) {
      const row = y * w;
      for (let x = minX; x <= maxX; x += 2) {
        const idx = row + x;
        const v = 0.2126 * r[idx] + 0.7152 * g[idx] + 0.0722 * b[idx];
        if (v > bestV) {
          bestV = v;
          bx = x;
          by = y;
        }
      }
    }
    dxs.push(bx - a.x);
    dys.push(by - a.y);
  }
  dxs.sort((a, bVal) => a - bVal);
  dys.sort((a, bVal) => a - bVal);
  const mid = Math.floor(dxs.length / 2);
  return { dx: dxs[mid] ?? 0, dy: dys[mid] ?? 0 };
}

export async function runBatchStack(params: {
  lights: File[];
  darks?: File[];
  flats?: File[];
  biases?: File[];
  keepPct: number;
  mode: StackCombineMode;
  sigma?: number;
  align?: boolean;
  autoStretchOutput?: boolean;
  onProgress?: (stage: string, done: number, total: number) => void;
}): Promise<BatchStackResult> {
  const lights = params.lights.slice(0, 40);
  if (lights.length < 1) {
    throw new Error('Add at least one Light frame to stack.');
  }
  const darks = (params.darks ?? []).slice(0, 20);
  const flats = (params.flats ?? []).slice(0, 20);
  const biases = (params.biases ?? []).slice(0, 20);
  const mode = params.mode;
  const sigma = Math.max(1.2, Math.min(4.0, params.sigma ?? 2.2));
  const align = params.align ?? true;
  const keepPct = Math.max(25, Math.min(100, params.keepPct));
  const maxDim = mode === 'sigma' && lights.length > 14 ? 1080 : 1400;

  params.onProgress?.('Reading first light frame…', 0, lights.length);
  const firstLight = await decodeFileToFloatRgb(lights[0], maxDim);
  const { width: w, height: h } = firstLight;
  const n = w * h;

  const masterBias = await averageMaster(biases, w, h, maxDim, 'Building master bias…', params.onProgress);
  const masterDark = await averageMaster(darks, w, h, maxDim, 'Building master dark…', params.onProgress);
  const masterFlat = await averageMaster(flats, w, h, maxDim, 'Building master flat…', params.onProgress);

  if (masterFlat) {
    if (masterBias) {
      for (let i = 0; i < n; i++) {
        masterFlat.r[i] = Math.max(0.01, masterFlat.r[i] - masterBias.r[i]);
        masterFlat.g[i] = Math.max(0.01, masterFlat.g[i] - masterBias.g[i]);
        masterFlat.b[i] = Math.max(0.01, masterFlat.b[i] - masterBias.b[i]);
      }
    }
    const medR = Math.max(0.05, sampleMedian(masterFlat.r));
    const medG = Math.max(0.05, sampleMedian(masterFlat.g));
    const medB = Math.max(0.05, sampleMedian(masterFlat.b));
    for (let i = 0; i < n; i++) {
      masterFlat.r[i] = Math.max(0.25, masterFlat.r[i] / medR);
      masterFlat.g[i] = Math.max(0.25, masterFlat.g[i] / medG);
      masterFlat.b[i] = Math.max(0.25, masterFlat.b[i] / medB);
    }
  }

  const calibrate = (fr: FloatRgbFrame) => {
    const sub = masterDark ?? masterBias;
    for (let i = 0; i < n; i++) {
      let rv = sub ? fr.r[i] - sub.r[i] : fr.r[i];
      let gv = sub ? fr.g[i] - sub.g[i] : fr.g[i];
      let bv = sub ? fr.b[i] - sub.b[i] : fr.b[i];
      if (masterFlat) {
        rv /= masterFlat.r[i];
        gv /= masterFlat.g[i];
        bv /= masterFlat.b[i];
      }
      fr.r[i] = rv > 0 ? rv : 0;
      fr.g[i] = gv > 0 ? gv : 0;
      fr.b[i] = bv > 0 ? bv : 0;
    }
  };

  const decoded: Array<{ frame: FloatRgbFrame; sharpness: number; idx: number }> = [];
  for (let i = 0; i < lights.length; i++) {
    params.onProgress?.('Calibrating & scoring lights…', i + 1, lights.length);
    const fr = i === 0 ? firstLight : await decodeFileToFloatRgb(lights[i], maxDim, w, h);
    calibrate(fr);
    decoded.push({ frame: fr, sharpness: computeSharpness(fr), idx: i });
    await yieldFrame();
  }

  const ranked = [...decoded].sort((a, bVal) => bVal.sharpness - a.sharpness);
  const keepCount = Math.max(1, Math.min(decoded.length, Math.round((decoded.length * keepPct) / 100)));
  const keptSet = new Set(ranked.slice(0, keepCount).map((d) => d.idx));
  const ref = ranked[0];
  const anchors = align && keepCount > 1 ? findAnchorStars(ref.frame, 6) : [];

  const frameStats: BatchFrameStat[] = [];
  const alignedKept: Array<{ frame: FloatRgbFrame; dx: number; dy: number }> = [];
  let totalShift = 0;

  for (let i = 0; i < decoded.length; i++) {
    const item = decoded[i];
    const kept = keptSet.has(item.idx);
    let dx = 0;
    let dy = 0;
    if (kept) {
      if (align && item.idx !== ref.idx) {
        params.onProgress?.('Aligning star frames…', alignedKept.length + 1, keepCount);
        const shift = estimateShift(item.frame, anchors, 40);
        dx = shift.dx;
        dy = shift.dy;
        totalShift += Math.hypot(dx, dy);
      }
      alignedKept.push({ frame: item.frame, dx, dy });
    }
    frameStats.push({
      name: item.frame.name,
      sharpness: Math.round(item.sharpness * 10) / 10,
      dx,
      dy,
      kept,
    });
  }

  params.onProgress?.(mode === 'sigma' && keepCount >= 3 ? 'Sigma-clipping & stacking…' : 'Averaging stacked pixels…', 1, 2);
  await yieldFrame();

  const outR = new Float32Array(n);
  const outG = new Float32Array(n);
  const outB = new Float32Array(n);
  const cnt = new Uint16Array(n);

  // Pass 1: Mean
  for (const { frame, dx, dy } of alignedKept) {
    for (let y = 0; y < h; y++) {
      const sy = y + dy;
      if (sy < 0 || sy >= h) continue;
      const dRow = y * w;
      const sRow = sy * w;
      for (let x = 0; x < w; x++) {
        const sx = x + dx;
        if (sx < 0 || sx >= w) continue;
        const di = dRow + x;
        const si = sRow + sx;
        outR[di] += frame.r[si];
        outG[di] += frame.g[si];
        outB[di] += frame.b[si];
        cnt[di]++;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    const c = cnt[i] || 1;
    outR[i] /= c;
    outG[i] /= c;
    outB[i] /= c;
  }

  // Pass 2: Sigma-clipped mean (when >= 3 frames kept)
  if (mode === 'sigma' && keepCount >= 3) {
    params.onProgress?.('Rejecting outlier trails (σ-clip)…', 2, 2);
    await yieldFrame();
    const varR = new Float32Array(n);
    const varG = new Float32Array(n);
    const varB = new Float32Array(n);
    for (const { frame, dx, dy } of alignedKept) {
      for (let y = 0; y < h; y++) {
        const sy = y + dy;
        if (sy < 0 || sy >= h) continue;
        const dRow = y * w;
        const sRow = sy * w;
        for (let x = 0; x < w; x++) {
          const sx = x + dx;
          if (sx < 0 || sx >= w) continue;
          const di = dRow + x;
          const si = sRow + sx;
          const dr = frame.r[si] - outR[di];
          const dg = frame.g[si] - outG[di];
          const db = frame.b[si] - outB[di];
          varR[di] += dr * dr;
          varG[di] += dg * dg;
          varB[di] += db * db;
        }
      }
    }
    const meanR = new Float32Array(outR);
    const meanG = new Float32Array(outG);
    const meanB = new Float32Array(outB);
    outR.fill(0);
    outG.fill(0);
    outB.fill(0);
    const cR = new Uint16Array(n);
    const cG = new Uint16Array(n);
    const cB = new Uint16Array(n);

    for (let i = 0; i < n; i++) {
      const c = Math.max(1, cnt[i]);
      varR[i] = Math.max(0.004, Math.sqrt(varR[i] / c)) * sigma;
      varG[i] = Math.max(0.004, Math.sqrt(varG[i] / c)) * sigma;
      varB[i] = Math.max(0.004, Math.sqrt(varB[i] / c)) * sigma;
    }

    for (const { frame, dx, dy } of alignedKept) {
      for (let y = 0; y < h; y++) {
        const sy = y + dy;
        if (sy < 0 || sy >= h) continue;
        const dRow = y * w;
        const sRow = sy * w;
        for (let x = 0; x < w; x++) {
          const sx = x + dx;
          if (sx < 0 || sx >= w) continue;
          const di = dRow + x;
          const si = sRow + sx;
          if (Math.abs(frame.r[si] - meanR[di]) <= varR[di]) {
            outR[di] += frame.r[si];
            cR[di]++;
          }
          if (Math.abs(frame.g[si] - meanG[di]) <= varG[di]) {
            outG[di] += frame.g[si];
            cG[di]++;
          }
          if (Math.abs(frame.b[si] - meanB[di]) <= varB[di]) {
            outB[di] += frame.b[si];
            cB[di]++;
          }
        }
      }
    }
    for (let i = 0; i < n; i++) {
      outR[i] = cR[i] ? outR[i] / cR[i] : meanR[i];
      outG[i] = cG[i] ? outG[i] / cG[i] : meanG[i];
      outB[i] = cB[i] ? outB[i] / cB[i] : meanB[i];
    }
  }

  // Optional auto-STF stretch when output is dark linear (e.g. stacked FITS)
  const medL = sampleMedian(outG);
  const rgba = new Uint8ClampedArray(n * 4);
  if ((params.autoStretchOutput ?? true) && medL < 0.14) {
    const stride = Math.max(1, Math.floor(n / 18000));
    const lum: number[] = [];
    for (let i = 0; i < n; i += stride) lum.push(0.2126 * outR[i] + 0.7152 * outG[i] + 0.0722 * outB[i]);
    lum.sort((a, bVal) => a - bVal);
    const med = lum[Math.floor(lum.length * 0.5)] ?? 0;
    const p998 = lum[Math.floor(lum.length * 0.998)] ?? 1;
    const devs = lum.map((v) => Math.abs(v - med)).sort((a, bVal) => a - bVal);
    const mad = Math.max(1e-4, (devs[Math.floor(devs.length * 0.5)] ?? 0.001) * 1.4826);
    const black = Math.max(0, med - 2.6 * mad);
    const white = Math.max(black + 0.01, p998);
    const inv = 1 / (white - black);
    const normMed = clamp01((med - black) / (white - black));
    const mid = Math.max(0.01, Math.min(0.6, normMed > 0.0005 ? mtf(0.18, normMed) : 0.28));
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      rgba[p] = Math.round(mtf(mid, clamp01((outR[i] - black) * inv)) * 255);
      rgba[p + 1] = Math.round(mtf(mid, clamp01((outG[i] - black) * inv)) * 255);
      rgba[p + 2] = Math.round(mtf(mid, clamp01((outB[i] - black) * inv)) * 255);
      rgba[p + 3] = 255;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      rgba[p] = Math.round(clamp01(outR[i]) * 255);
      rgba[p + 1] = Math.round(clamp01(outG[i]) * 255);
      rgba[p + 2] = Math.round(clamp01(outB[i]) * 255);
      rgba[p + 3] = 255;
    }
  }

  const imageData = new ImageData(rgba, w, h);
  const dataUrl = imageDataToDataUrl(imageData, 'image/png');
  return {
    imageData,
    dataUrl,
    width: w,
    height: h,
    totalLights: lights.length,
    keptLights: keepCount,
    rejectedLights: lights.length - keepCount,
    darkCount: darks.length,
    flatCount: flats.length,
    biasCount: biases.length,
    avgShiftPx: keepCount > 1 ? Math.round((totalShift / (keepCount - 1)) * 10) / 10 : 0,
    snrBoostEst: Math.round(Math.sqrt(keepCount) * 100) / 100,
    mode,
    frameStats,
  };
}
