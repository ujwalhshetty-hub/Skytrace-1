// src/lib/astroProcessing.ts
// Client-side astrophotography image processing engine:
// - 6x6 background-grid automatic gradient / light-pollution subtraction (OLS plane fit)
// - SCNR Average-Neutral green noise reduction
// - Asinh + PixInsight-style Midtone Transfer Function (MTF) histogram stretch + Auto-STF
// - Edge-preserving sky-background denoise
// - Threshold-protected separable unsharp mask sharpening
// - Local-peak morphological star reduction
// - Temperature, tint, saturation & vibrance color grading
// - Standard FITS (.fits) scientific export (2880-byte blocks, NAXIS=3 planar RGB, BITPIX=8)

export interface DarkroomSettings {
  /** 0..100 automatic background gradient removal strength */
  gradientRemoval: number;
  /** 0..100 SCNR green noise reduction */
  scnrGreen: number;
  /** 0..0.95 black point clipping */
  shadows: number;
  /** 0.05..0.95 MTF midtone balance (lower = brighter stretch) */
  midtones: number;
  /** 0.2..1.0 white point */
  highlights: number;
  /** 0..100 hyperbolic arcsine stretch strength (preserves star/core color) */
  asinhStretch: number;
  /** 0..100 luminance-masked background denoise */
  skyDenoise: number;
  /** 0..100 local detail sharpening (unsharp mask) */
  sharpen: number;
  /** 0..100 subtle point-source star reduction */
  starReduction: number;
  /** -50..50 color temperature (cool <-> warm) */
  temperature: number;
  /** -50..50 color tint (green <-> magenta) */
  tint: number;
  /** -100..100 saturation */
  saturation: number;
  /** -50..100 vibrance (boosts muted nebula colors gently) */
  vibrance: number;
}

export const DEFAULT_DARKROOM_SETTINGS: DarkroomSettings = {
  gradientRemoval: 0,
  scnrGreen: 0,
  shadows: 0,
  midtones: 0.5,
  highlights: 1,
  asinhStretch: 0,
  skyDenoise: 0,
  sharpen: 0,
  starReduction: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,
};

export interface DarkroomPreset {
  id: string;
  label: string;
  description: string;
  settings: DarkroomSettings;
}

export const DARKROOM_PRESETS: DarkroomPreset[] = [
  {
    id: 'neutral',
    label: 'Neutral',
    description: 'Original untouched pixels',
    settings: { ...DEFAULT_DARKROOM_SETTINGS },
  },
  {
    id: 'nebula',
    label: 'Deep-Sky Nebula',
    description: 'Removes sky gradient, lifts faint nebulosity, kills green cast',
    settings: {
      gradientRemoval: 72,
      scnrGreen: 65,
      shadows: 0.04,
      midtones: 0.3,
      highlights: 0.98,
      asinhStretch: 38,
      skyDenoise: 28,
      sharpen: 22,
      starReduction: 18,
      temperature: 6,
      tint: 4,
      saturation: 18,
      vibrance: 32,
    },
  },
  {
    id: 'galaxy',
    label: 'Galaxy Core',
    description: 'Balanced core protection with crisp dust lanes',
    settings: {
      gradientRemoval: 68,
      scnrGreen: 55,
      shadows: 0.03,
      midtones: 0.34,
      highlights: 1,
      asinhStretch: 52,
      skyDenoise: 22,
      sharpen: 34,
      starReduction: 12,
      temperature: 4,
      tint: 0,
      saturation: 14,
      vibrance: 24,
    },
  },
  {
    id: 'lunar',
    label: 'Lunar & Planetary',
    description: 'Crisp surface/cloud-band contrast without crushing shadow detail',
    settings: {
      gradientRemoval: 0,
      scnrGreen: 20,
      shadows: 0.02,
      midtones: 0.46,
      highlights: 0.98,
      asinhStretch: 8,
      skyDenoise: 12,
      sharpen: 64,
      starReduction: 0,
      temperature: 2,
      tint: 0,
      saturation: 12,
      vibrance: 16,
    },
  },
  {
    id: 'lp-kill',
    label: 'City Sky Clean',
    description: 'Strong Bortle 7–9 light-pollution extraction & neutral sky',
    settings: {
      gradientRemoval: 92,
      scnrGreen: 85,
      shadows: 0.08,
      midtones: 0.36,
      highlights: 0.97,
      asinhStretch: 26,
      skyDenoise: 40,
      sharpen: 18,
      starReduction: 10,
      temperature: -8,
      tint: 2,
      saturation: 12,
      vibrance: 20,
    },
  },
];

export interface RgbHistogram {
  r: number[];
  g: number[];
  b: number[];
  l: number[];
}

export interface ProcessedAstroResult {
  imageData: ImageData;
  histogram: RgbHistogram;
  clippedLowPct: number;
  clippedHighPct: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** PixInsight-style Midtone Transfer Function: m in (0, 1), x in [0, 1]. */
function mtf(m: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (Math.abs(m - 0.5) < 1e-4) return x;
  return ((m - 1) * x) / ((2 * m - 1) * x - m);
}

/** Solve 3x3 linear system A * c = b via Gaussian elimination with partial pivoting. */
function solve3x3(A: number[][], b: number[]): [number, number, number] {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-10) {
      return [0, 0, b[2] ?? 0];
    }
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const div = M[col][col];
    for (let j = col; j < 4; j++) M[col][j] /= div;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j < 4; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return [M[0][3], M[1][3], M[2][3]];
}

/** Fit a smooth plane z = ax*x + ay*y + c to 20th-percentile background tiles for one channel. */
function fitBackgroundPlane(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  channelOffset: number,
): [number, number, number, number] {
  const grid = 6;
  const samples: Array<{ x: number; y: number; v: number }> = [];
  const stepX = Math.max(1, Math.floor(w / grid));
  const stepY = Math.max(1, Math.floor(h / grid));

  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const x0 = gx * stepX;
      const y0 = gy * stepY;
      const x1 = gx === grid - 1 ? w : Math.min(w, x0 + stepX);
      const y1 = gy === grid - 1 ? h : Math.min(h, y0 + stepY);
      const vals: number[] = [];
      const strideX = Math.max(1, Math.floor((x1 - x0) / 14));
      const strideY = Math.max(1, Math.floor((y1 - y0) / 14));
      for (let y = y0; y < y1; y += strideY) {
        const row = y * w;
        for (let x = x0; x < x1; x += strideX) {
          vals.push(data[(row + x) * 4 + channelOffset] / 255);
        }
      }
      if (vals.length === 0) continue;
      vals.sort((a, b) => a - b);
      // 20th percentile strongly rejects stars & bright nebula knots
      const q20 = vals[Math.floor(vals.length * 0.2)];
      samples.push({
        x: (x0 + x1) * 0.5 / w - 0.5,
        y: (y0 + y1) * 0.5 / h - 0.5,
        v: q20,
      });
    }
  }

  if (samples.length < 4) return [0, 0, 0, 0];
  // Reject highest 20% tiles (in case a huge nebula fills part of the frame)
  const sortedV = samples.map((s) => s.v).sort((a, b) => a - b);
  const cutoff = sortedV[Math.floor(sortedV.length * 0.82)];
  const minBg = sortedV[Math.floor(sortedV.length * 0.1)];
  const kept = samples.filter((s) => s.v <= cutoff + 1e-4);

  const A = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const b = [0, 0, 0];
  for (const s of kept) {
    const p = [s.x, s.y, 1];
    for (let i = 0; i < 3; i++) {
      b[i] += p[i] * s.v;
      for (let j = 0; j < 3; j++) A[i][j] += p[i] * p[j];
    }
  }
  const [ax, ay, c] = solve3x3(A, b);
  return [ax, ay, c, minBg];
}

/** Fast separable 1-pass box blur on a single float plane (radius 1..3). */
function boxBlurPlane(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const diam = radius * 2 + 1;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      acc += src[row + Math.max(0, Math.min(w - 1, k))];
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / diam;
      const outIdx = Math.max(0, x - radius);
      const inIdx = Math.min(w - 1, x + radius + 1);
      acc += src[row + inIdx] - src[row + outIdx];
    }
  }

  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      acc += tmp[Math.max(0, Math.min(h - 1, k)) * w + x];
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = acc / diam;
      const outIdx = Math.max(0, y - radius);
      const inIdx = Math.min(h - 1, y + radius + 1);
      acc += tmp[inIdx * w + x] - tmp[outIdx * w + x];
    }
  }
  return dst;
}

/** Compute PixInsight-style Auto-STF (linked luminance median + MAD shadow/midtone stretch). */
export function computeAutoStf(source: ImageData): Pick<DarkroomSettings, 'shadows' | 'midtones' | 'highlights' | 'asinhStretch'> {
  const { data, width, height } = source;
  const total = width * height;
  const step = Math.max(1, Math.floor(total / 24000));
  const lum: number[] = [];
  for (let i = 0; i < total; i += step) {
    const p = i * 4;
    lum.push((0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255);
  }
  if (lum.length < 10) {
    return { shadows: 0, midtones: 0.5, highlights: 1, asinhStretch: 0 };
  }
  lum.sort((a, b) => a - b);
  const median = lum[Math.floor(lum.length * 0.5)];
  const p995 = lum[Math.floor(lum.length * 0.995)];

  const devs = lum.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = Math.max(0.002, devs[Math.floor(devs.length * 0.5)] * 1.4826);

  // Target background ~0.18 when image is dark/linear, gentler if already bright
  const targetBg = median < 0.28 ? 0.2 : Math.min(0.45, median + 0.04);
  const shadows = clamp01(Math.min(0.65, Math.max(0, median - 2.6 * mad)));
  const highlights = Math.max(shadows + 0.25, Math.min(1, Math.max(0.92, p995)));
  const normMed = clamp01((median - shadows) / (highlights - shadows));
  const m = clamp01(mtf(targetBg, normMed));
  const clampedM = Math.max(0.06, Math.min(0.85, Number.isFinite(m) ? m : 0.35));

  return {
    shadows: Math.round(shadows * 1000) / 1000,
    midtones: Math.round(clampedM * 1000) / 1000,
    highlights: Math.round(highlights * 1000) / 1000,
    asinhStretch: median < 0.25 ? 24 : 8,
  };
}

export function processAstroImage(source: ImageData, settings: DarkroomSettings): ProcessedAstroResult {
  const { width: w, height: h, data } = source;
  const n = w * h;
  const rPlane = new Float32Array(n);
  const gPlane = new Float32Array(n);
  const bPlane = new Float32Array(n);

  const gradK = clamp01(settings.gradientRemoval / 100);
  const scnrK = clamp01(settings.scnrGreen / 100);
  const shadows = Math.max(0, Math.min(0.92, settings.shadows));
  const highlights = Math.max(shadows + 0.06, Math.min(1, settings.highlights));
  const invSpan = 1 / (highlights - shadows);
  const mid = Math.max(0.04, Math.min(0.96, settings.midtones));

  const asinhFactor = (settings.asinhStretch / 100) * 18;
  const asinhDenom = asinhFactor > 0.01 ? Math.asinh(asinhFactor) : 1;

  // Temperature / tint multipliers
  const temp = settings.temperature / 100; // -0.5..0.5
  const tint = settings.tint / 100;
  const wbR = 1 + temp * 0.32 + tint * 0.12;
  const wbG = 1 - tint * 0.22;
  const wbB = 1 - temp * 0.32 + tint * 0.12;

  const sat = 1 + settings.saturation / 100;
  const vib = settings.vibrance / 100;

  // 1. Optional background gradient plane fit per channel
  const planeR = gradK > 0.001 ? fitBackgroundPlane(data, w, h, 0) : null;
  const planeG = gradK > 0.001 ? fitBackgroundPlane(data, w, h, 1) : null;
  const planeB = gradK > 0.001 ? fitBackgroundPlane(data, w, h, 2) : null;
  const targetPedestal =
    planeR && planeG && planeB ? Math.min(planeR[3], planeG[3], planeB[3], 0.06) : 0;

  // 2. Per-pixel gradient subtraction + SCNR + stretch + WB + saturation
  for (let y = 0; y < h; y++) {
    const ny = y / h - 0.5;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const p = idx * 4;
      let r = data[p] / 255;
      let g = data[p + 1] / 255;
      let b = data[p + 2] / 255;

      if (planeR && planeG && planeB) {
        const nx = x / w - 0.5;
        const bgR = planeR[0] * nx + planeR[1] * ny + planeR[2];
        const bgG = planeG[0] * nx + planeG[1] * ny + planeG[2];
        const bgB = planeB[0] * nx + planeB[1] * ny + planeB[2];
        r = Math.max(0, r - (bgR - targetPedestal) * gradK);
        g = Math.max(0, g - (bgG - targetPedestal) * gradK);
        b = Math.max(0, b - (bgB - targetPedestal) * gradK);
      }

      // SCNR Average Neutral
      if (scnrK > 0.001) {
        const neutral = (r + b) * 0.5;
        if (g > neutral) {
          g = g * (1 - scnrK) + neutral * scnrK;
        }
      }

      // Black/white clipping
      r = clamp01((r - shadows) * invSpan);
      g = clamp01((g - shadows) * invSpan);
      b = clamp01((b - shadows) * invSpan);

      // Asinh stretch (color-preserving via luminance scaling)
      if (asinhFactor > 0.01) {
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (l > 1e-5) {
          const lNew = Math.asinh(l * asinhFactor) / asinhDenom;
          const gain = lNew / l;
          r = clamp01(r * gain);
          g = clamp01(g * gain);
          b = clamp01(b * gain);
        }
      }

      // MTF stretch
      r = mtf(mid, r);
      g = mtf(mid, g);
      b = mtf(mid, b);

      // White balance
      r = clamp01(r * wbR);
      g = clamp01(g * wbG);
      b = clamp01(b * wbB);

      // Vibrance + saturation
      if (Math.abs(sat - 1) > 0.005 || Math.abs(vib) > 0.005) {
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const curSat = maxC > 1e-4 ? (maxC - minC) / maxC : 0;
        const effectiveSat = Math.max(0, sat + vib * (1 - curSat));
        r = clamp01(l + (r - l) * effectiveSat);
        g = clamp01(l + (g - l) * effectiveSat);
        b = clamp01(l + (b - l) * effectiveSat);
      }

      rPlane[idx] = r;
      gPlane[idx] = g;
      bPlane[idx] = b;
    }
  }

  // 3. Luminance-masked sky denoise
  const denoiseK = clamp01(settings.skyDenoise / 100);
  if (denoiseK > 0.01) {
    const blurR = boxBlurPlane(rPlane, w, h, 1);
    const blurG = boxBlurPlane(gPlane, w, h, 1);
    const blurB = boxBlurPlane(bPlane, w, h, 1);
    for (let i = 0; i < n; i++) {
      const l = 0.2126 * rPlane[i] + 0.7152 * gPlane[i] + 0.0722 * bPlane[i];
      // Apply strongly to dark sky (< 0.35), taper off over bright stars/nebula cores
      const lumMask = clamp01(1 - (l - 0.12) / 0.38);
      const diff =
        Math.abs(rPlane[i] - blurR[i]) +
        Math.abs(gPlane[i] - blurG[i]) +
        Math.abs(bPlane[i] - blurB[i]);
      const edgeMask = clamp01(1 - diff * 5.5);
      const wBlend = denoiseK * lumMask * edgeMask * 0.85;
      if (wBlend > 0.005) {
        rPlane[i] += (blurR[i] - rPlane[i]) * wBlend;
        gPlane[i] += (blurG[i] - gPlane[i]) * wBlend;
        bPlane[i] += (blurB[i] - bPlane[i]) * wBlend;
      }
    }
  }

  // 4. Threshold-protected unsharp mask sharpening
  const sharpK = clamp01(settings.sharpen / 100) * 1.45;
  if (sharpK > 0.01) {
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      lum[i] = 0.2126 * rPlane[i] + 0.7152 * gPlane[i] + 0.0722 * bPlane[i];
    }
    const blurL = boxBlurPlane(lum, w, h, 2);
    const threshold = 0.012;
    for (let i = 0; i < n; i++) {
      const delta = lum[i] - blurL[i];
      if (Math.abs(delta) > threshold) {
        const signed = delta > 0 ? delta - threshold : delta + threshold;
        const boost = signed * sharpK;
        rPlane[i] = clamp01(rPlane[i] + boost);
        gPlane[i] = clamp01(gPlane[i] + boost);
        bPlane[i] = clamp01(bPlane[i] + boost);
      }
    }
  }

  // 5. Subtle morphological star reduction on bright compact stars
  const starK = clamp01(settings.starReduction / 100) * 0.65;
  if (starK > 0.01 && w > 4 && h > 4) {
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      lum[i] = 0.2126 * rPlane[i] + 0.7152 * gPlane[i] + 0.0722 * bPlane[i];
    }
    const rCopy = new Float32Array(rPlane);
    const gCopy = new Float32Array(gPlane);
    const bCopy = new Float32Array(bPlane);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        const c = lum[idx];
        if (c < 0.36) continue;
        // 4-neighbor minimum (morphological erosion)
        const nMin = Math.min(lum[idx - 1], lum[idx + 1], lum[idx - w], lum[idx + w]);
        const contrast = c - nMin;
        if (contrast > 0.14) {
          const blend = starK * clamp01((c - 0.36) / 0.5) * clamp01(contrast * 2.5);
          const ratio = Math.max(0.25, (c * (1 - blend) + nMin * blend) / c);
          rPlane[idx] = clamp01(rCopy[idx] * ratio);
          gPlane[idx] = clamp01(gCopy[idx] * ratio);
          bPlane[idx] = clamp01(bCopy[idx] * ratio);
        }
      }
    }
  }

  // 6. Pack RGBA + 64-bin RGBL histogram
  const out = new Uint8ClampedArray(n * 4);
  const histR = new Array<number>(64).fill(0);
  const histG = new Array<number>(64).fill(0);
  const histB = new Array<number>(64).fill(0);
  const histL = new Array<number>(64).fill(0);
  let lowClip = 0;
  let highClip = 0;

  for (let i = 0; i < n; i++) {
    const r = clamp255(rPlane[i] * 255);
    const g = clamp255(gPlane[i] * 255);
    const b = clamp255(bPlane[i] * 255);
    const p = i * 4;
    out[p] = r;
    out[p + 1] = g;
    out[p + 2] = b;
    out[p + 3] = 255;

    const l = Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b));
    histR[r >> 2]++;
    histG[g >> 2]++;
    histB[b >> 2]++;
    histL[l >> 2]++;
    if (l <= 1) lowClip++;
    if (l >= 254) highClip++;
  }

  // Log-compress histogram slightly so faint nebula wings remain readable
  const normalizeHist = (arr: number[]) => {
    const maxLog = Math.max(1e-3, ...arr.map((v) => Math.log1p(v)));
    return arr.map((v) => Math.log1p(v) / maxLog);
  };

  return {
    imageData: new ImageData(out, w, h),
    histogram: {
      r: normalizeHist(histR),
      g: normalizeHist(histG),
      b: normalizeHist(histB),
      l: normalizeHist(histL),
    },
    clippedLowPct: Math.round((lowClip / Math.max(1, n)) * 1000) / 10,
    clippedHighPct: Math.round((highClip / Math.max(1, n)) * 1000) / 10,
  };
}

export async function loadImageDataFromUrl(url: string, maxDim = 1400): Promise<{ imageData: ImageData; naturalWidth: number; naturalHeight: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const nw = img.naturalWidth || img.width;
      const nh = img.naturalHeight || img.height;
      if (!nw || !nh) {
        reject(new Error('Image has zero dimensions.'));
        return;
      }
      const scale = Math.min(1, maxDim / Math.max(nw, nh));
      const w = Math.max(1, Math.round(nw * scale));
      const h = Math.max(1, Math.round(nh * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('Canvas 2D context unavailable.'));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      try {
        const imageData = ctx.getImageData(0, 0, w, h);
        resolve({ imageData, naturalWidth: nw, naturalHeight: nh });
      } catch {
        reject(new Error('Unable to read image pixels due to browser cross-origin restrictions.'));
      }
    };
    img.onerror = () => reject(new Error('Failed to load image for darkroom processing.'));
    img.src = url;
  });
}

export interface FitsMetadata {
  object?: string | null;
  observedAt?: string | null;
  telescope?: string | null;
  exposure?: string | null;
  raDeg?: number | null;
  decDeg?: number | null;
  siteLat?: number | null;
  siteLon?: number | null;
  notes?: string | null;
}

function sanitizeFitsAscii(value: string, maxLen = 60): string {
  return value
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/'/g, "''")
    .trim()
    .slice(0, maxLen);
}

function fitsStringCard(key: string, value: string, comment = ''): string {
  const k = key.toUpperCase().slice(0, 8).padEnd(8, ' ');
  const v = `'${sanitizeFitsAscii(value, 54).padEnd(8, ' ')}'`;
  const body = comment ? `${k}= ${v} / ${sanitizeFitsAscii(comment, 28)}` : `${k}= ${v}`;
  return body.slice(0, 80).padEnd(80, ' ');
}

function fitsNumericCard(key: string, value: number | string, comment = ''): string {
  const k = key.toUpperCase().slice(0, 8).padEnd(8, ' ');
  const v = String(value).padStart(20, ' ');
  const body = comment ? `${k}= ${v} / ${sanitizeFitsAscii(comment, 44)}` : `${k}= ${v}`;
  return body.slice(0, 80).padEnd(80, ' ');
}

/** Encode an RGBA ImageData as a standards-compliant 3-plane RGB FITS file (2880-byte blocks). */
export function encodeFitsRgb(imageData: ImageData, meta: FitsMetadata = {}): Blob {
  const { width: w, height: h, data } = imageData;
  const cards: string[] = [
    fitsNumericCard('SIMPLE', 'T', 'Standard FITS format'),
    fitsNumericCard('BITPIX', 8, 'Unsigned 8-bit integers per channel'),
    fitsNumericCard('NAXIS', 3, '2D spatial image x 3 RGB planes'),
    fitsNumericCard('NAXIS1', w, 'Image width in pixels'),
    fitsNumericCard('NAXIS2', h, 'Image height in pixels'),
    fitsNumericCard('NAXIS3', 3, 'Color planes (R, G, B)'),
    fitsStringCard('COLORSPC', 'RGB', 'Color space'),
    fitsStringCard('CREATOR', 'SkyTrace Darkroom', 'Processed client-side'),
    fitsStringCard('DATE', new Date().toISOString().replace(/\.\d+Z$/, ''), 'UTC file creation timestamp'),
  ];

  if (meta.object) cards.push(fitsStringCard('OBJECT', meta.object, 'Observed target'));
  if (meta.observedAt) {
    const iso = meta.observedAt.replace(/\.\d+Z$/, '');
    cards.push(fitsStringCard('DATE-OBS', iso, 'Observation timestamp UTC'));
  }
  if (meta.telescope) cards.push(fitsStringCard('TELESCOP', meta.telescope, 'Optics / equipment'));
  if (meta.exposure) cards.push(fitsStringCard('COMMENT', `Exposure: ${meta.exposure}`));
  if (typeof meta.raDeg === 'number' && Number.isFinite(meta.raDeg)) {
    cards.push(fitsNumericCard('RA', meta.raDeg.toFixed(6), 'Right Ascension (deg)'));
  }
  if (typeof meta.decDeg === 'number' && Number.isFinite(meta.decDeg)) {
    cards.push(fitsNumericCard('DEC', meta.decDeg.toFixed(6), 'Declination (deg)'));
  }
  if (typeof meta.siteLat === 'number' && Number.isFinite(meta.siteLat)) {
    cards.push(fitsNumericCard('SITELAT', meta.siteLat.toFixed(5), 'Observer latitude (deg)'));
  }
  if (typeof meta.siteLon === 'number' && Number.isFinite(meta.siteLon)) {
    cards.push(fitsNumericCard('SITELONG', meta.siteLon.toFixed(5), 'Observer longitude (deg)'));
  }
  if (meta.notes) cards.push(fitsStringCard('COMMENT', meta.notes));
  cards.push('END'.padEnd(80, ' '));

  const headerRawLen = cards.length * 80;
  const headerPaddedLen = Math.ceil(headerRawLen / 2880) * 2880;
  const planeLen = w * h;
  const dataRawLen = planeLen * 3;
  const dataPaddedLen = Math.ceil(dataRawLen / 2880) * 2880;

  const buffer = new Uint8Array(headerPaddedLen + dataPaddedLen);
  buffer.fill(0x20, 0, headerPaddedLen); // ASCII spaces pad FITS headers
  const joined = cards.join('');
  for (let i = 0; i < joined.length; i++) {
    buffer[i] = joined.charCodeAt(i) & 0x7f;
  }

  // FITS origin is bottom-left (flip Y relative to browser canvas top-left)
  for (let y = 0; y < h; y++) {
    const srcRow = (h - 1 - y) * w;
    const dstRow = y * w;
    for (let x = 0; x < w; x++) {
      const sp = (srcRow + x) * 4;
      const dp = dstRow + x;
      buffer[headerPaddedLen + dp] = data[sp];
      buffer[headerPaddedLen + planeLen + dp] = data[sp + 1];
      buffer[headerPaddedLen + planeLen * 2 + dp] = data[sp + 2];
    }
  }

  return new Blob([buffer], { type: 'application/fits' });
}

export interface ParsedFitsHeader extends FitsMetadata {
  bitpix: number;
  naxis: number;
  width: number;
  height: number;
  channels: number;
  bzero: number;
  bscale: number;
  isLinear: boolean;
  instrument?: string | null;
}

export interface DecodedFitsPlanes {
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  header: ParsedFitsHeader;
}

export interface DecodedFitsResult {
  imageData: ImageData;
  header: ParsedFitsHeader;
  naturalWidth: number;
  naturalHeight: number;
}

function parseFitsCardValue(card: string): string {
  const raw = card.slice(10).trim();
  if (raw.startsWith("'")) {
    let out = '';
    for (let i = 1; i < raw.length; i++) {
      if (raw[i] === "'") {
        if (raw[i + 1] === "'") {
          out += "'";
          i++;
        } else {
          break;
        }
      } else {
        out += raw[i];
      }
    }
    return out.trim();
  }
  const slash = raw.indexOf('/');
  return (slash >= 0 ? raw.slice(0, slash) : raw).trim();
}

/** Decode a standard FITS (.fits/.fit/.fts) ArrayBuffer into normalized RGB Float32 planes (0..1 range when autoStretch=false, or STF-stretched when true). */
export function decodeFitsToPlanes(buffer: ArrayBuffer, maxDim = 1800): DecodedFitsPlanes {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 2880) {
    throw new Error('File is too small to be a valid FITS image.');
  }
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('ascii');
  const maxHeaderBytes = Math.min(bytes.byteLength, 2880 * 100);
  const headers: Record<string, string> = {};
  let headerEndBlock = -1;

  for (let offset = 0; offset + 80 <= maxHeaderBytes; offset += 80) {
    const card = decoder.decode(bytes.subarray(offset, offset + 80));
    const key = card.slice(0, 8).trim().toUpperCase();
    if (key === 'END') {
      headerEndBlock = Math.ceil((offset + 80) / 2880) * 2880;
      break;
    }
    if (card[8] === '=' && key && key !== 'COMMENT' && key !== 'HISTORY') {
      headers[key] = parseFitsCardValue(card);
    }
  }

  if (headerEndBlock < 0 || headers.SIMPLE !== 'T') {
    throw new Error('Unsupported or invalid FITS header (missing SIMPLE=T or END).');
  }

  const bitpix = Number.parseInt(headers.BITPIX ?? '', 10);
  if (![8, 16, -32, -64].includes(bitpix)) {
    throw new Error(`Unsupported FITS BITPIX (${headers.BITPIX ?? 'missing'}). Supported: 8, 16, -32, -64.`);
  }

  const naxis = Number.parseInt(headers.NAXIS ?? '0', 10);
  const naturalWidth = Number.parseInt(headers.NAXIS1 ?? '0', 10);
  const naturalHeight = Number.parseInt(headers.NAXIS2 ?? '0', 10);
  const channels = naxis >= 3 ? Number.parseInt(headers.NAXIS3 ?? '1', 10) : 1;

  if (naxis < 2 || naxis > 3) {
    throw new Error(`Unsupported FITS NAXIS=${naxis}. Only 2D mono and 3D RGB FITS images are supported.`);
  }
  if (!Number.isFinite(naturalWidth) || !Number.isFinite(naturalHeight) || naturalWidth < 1 || naturalHeight < 1 || naturalWidth > 4096 || naturalHeight > 4096) {
    throw new Error(`FITS image dimensions (${naturalWidth}×${naturalHeight}) exceed supported 4096×4096 limit.`);
  }
  if (channels !== 1 && channels !== 3) {
    throw new Error(`Unsupported FITS plane count (NAXIS3=${channels}). Expected 1 (mono) or 3 (RGB).`);
  }

  const bytesPerSample = Math.abs(bitpix) / 8;
  const planePixels = naturalWidth * naturalHeight;
  const requiredBytes = headerEndBlock + planePixels * channels * bytesPerSample;
  if (requiredBytes > buffer.byteLength) {
    throw new Error('FITS pixel payload is truncated or incomplete.');
  }

  const bzero = Number.isFinite(Number(headers.BZERO)) ? Number(headers.BZERO) : 0;
  const bscale = Number.isFinite(Number(headers.BSCALE)) && Number(headers.BSCALE) !== 0 ? Number(headers.BSCALE) : 1;
  const view = new DataView(buffer);

  const readSample = (bytePos: number): number => {
    let raw = 0;
    if (bitpix === 8) raw = view.getUint8(bytePos);
    else if (bitpix === 16) raw = view.getInt16(bytePos, false);
    else if (bitpix === -32) raw = view.getFloat32(bytePos, false);
    else raw = view.getFloat64(bytePos, false);
    const val = raw * bscale + bzero;
    return Number.isFinite(val) ? val : 0;
  };

  const step = Math.max(1, Math.ceil(Math.max(naturalWidth, naturalHeight) / Math.max(64, maxDim)));
  const width = Math.max(1, Math.ceil(naturalWidth / step));
  const height = Math.max(1, Math.ceil(naturalHeight / step));
  const outLen = width * height;

  const r = new Float32Array(outLen);
  const g = new Float32Array(outLen);
  const b = new Float32Array(outLen);

  // Natural linear scale factor for unstretched calibration math
  const isUnsigned16 = bitpix === 16 && Math.abs(bzero - 32768) < 1;
  const planeBytes = planePixels * bytesPerSample;

  for (let y = 0; y < height; y++) {
    const sy = Math.min(naturalHeight - 1, (height - 1 - y) * step); // flip Y (FITS origin is bottom-left)
    const dstRow = y * width;
    const srcRow = sy * naturalWidth;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(naturalWidth - 1, x * step);
      const pIdx = srcRow + sx;
      const base = headerEndBlock + pIdx * bytesPerSample;
      let rv = readSample(base);
      let gv = channels === 3 ? readSample(base + planeBytes) : rv;
      let bv = channels === 3 ? readSample(base + planeBytes * 2) : rv;
      if (bitpix === 8) {
        rv /= 255;
        gv /= 255;
        bv /= 255;
      } else if (bitpix === 16) {
        if (isUnsigned16) {
          rv /= 65535;
          gv /= 65535;
          bv /= 65535;
        } else {
          rv = (rv + 32768) / 65535;
          gv = (gv + 32768) / 65535;
          bv = (bv + 32768) / 65535;
        }
      }
      r[dstRow + x] = rv;
      g[dstRow + x] = gv;
      b[dstRow + x] = bv;
    }
  }

  // If floating-point FITS has values outside [0, 1] (e.g. ADU 0..65535), normalize gently by percentile/range
  if (bitpix < 0) {
    let minV = Infinity;
    let maxV = -Infinity;
    const stride = Math.max(1, Math.floor(outLen / 16000));
    for (let i = 0; i < outLen; i += stride) {
      const m = Math.max(r[i], g[i], b[i]);
      const lo = Math.min(r[i], g[i], b[i]);
      if (m > maxV) maxV = m;
      if (lo < minV) minV = lo;
    }
    if (maxV > 1.5 || minV < -0.5) {
      const span = Math.max(1e-6, maxV - minV);
      for (let i = 0; i < outLen; i++) {
        r[i] = (r[i] - minV) / span;
        g[i] = (g[i] - minV) / span;
        b[i] = (b[i] - minV) / span;
      }
    }
  }

  const raNum = Number(headers.RA);
  const decNum = Number(headers.DEC);
  const latNum = Number(headers.SITELAT);
  const lonNum = Number(headers.SITELONG);
  const expRaw = headers.EXPTIME ?? headers.EXPOSURE;

  const header: ParsedFitsHeader = {
    bitpix,
    naxis,
    width: naturalWidth,
    height: naturalHeight,
    channels,
    bzero,
    bscale,
    isLinear: bitpix !== 8,
    object: headers.OBJECT || null,
    observedAt: headers['DATE-OBS'] || headers.DATE || null,
    telescope: headers.TELESCOP || headers.INSTRUME || null,
    instrument: headers.INSTRUME || null,
    exposure: expRaw ? `${Number(expRaw).toFixed(Number(expRaw) >= 10 ? 0 : 1)}s` : null,
    raDeg: Number.isFinite(raNum) ? raNum : null,
    decDeg: Number.isFinite(decNum) ? decNum : null,
    siteLat: Number.isFinite(latNum) ? latNum : null,
    siteLon: Number.isFinite(lonNum) ? lonNum : null,
  };

  return { r, g, b, width, height, naturalWidth, naturalHeight, header };
}

/** Decode a FITS file into a displayable RGBA ImageData (applies MAD Auto-STF stretch on 16-bit/float linear FITS). */
export function decodeFitsToImageData(buffer: ArrayBuffer, maxDim = 1800, autoStretch = true): DecodedFitsResult {
  const planes = decodeFitsToPlanes(buffer, maxDim);
  const { r, g, b, width, height, naturalWidth, naturalHeight, header } = planes;
  const n = width * height;
  const rgba = new Uint8ClampedArray(n * 4);

  if (autoStretch && header.isLinear) {
    const stride = Math.max(1, Math.floor(n / 24000));
    const lum: number[] = [];
    for (let i = 0; i < n; i += stride) {
      lum.push(0.2126 * r[i] + 0.7152 * g[i] + 0.0722 * b[i]);
    }
    lum.sort((a, bVal) => a - bVal);
    const median = lum[Math.floor(lum.length * 0.5)] ?? 0;
    const p999 = lum[Math.floor(lum.length * 0.999)] ?? 1;
    const minL = lum[0] ?? 0;
    const devs = lum.map((v) => Math.abs(v - median)).sort((a, bVal) => a - bVal);
    const mad = Math.max(1e-5, (devs[Math.floor(devs.length * 0.5)] ?? 0.001) * 1.4826);

    const black = Math.max(minL, median - 2.8 * mad);
    const white = Math.max(black + 1e-4, p999 > black + 1e-4 ? p999 : lum[lum.length - 1] ?? black + 1);
    const invSpan = 1 / (white - black);
    const normMed = clamp01((median - black) / (white - black));
    const targetBg = 0.2;
    const mid = Math.max(0.002, Math.min(0.85, normMed > 0.0001 ? mtf(targetBg, normMed) : 0.25));

    for (let i = 0; i < n; i++) {
      const p = i * 4;
      rgba[p] = clamp255(mtf(mid, clamp01((r[i] - black) * invSpan)) * 255);
      rgba[p + 1] = clamp255(mtf(mid, clamp01((g[i] - black) * invSpan)) * 255);
      rgba[p + 2] = clamp255(mtf(mid, clamp01((b[i] - black) * invSpan)) * 255);
      rgba[p + 3] = 255;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      rgba[p] = clamp255(r[i] * 255);
      rgba[p + 1] = clamp255(g[i] * 255);
      rgba[p + 2] = clamp255(b[i] * 255);
      rgba[p + 3] = 255;
    }
  }

  return {
    imageData: new ImageData(rgba, width, height),
    header,
    naturalWidth,
    naturalHeight,
  };
}

/** Convert an RGBA ImageData to a PNG or JPEG data URL via an offscreen canvas. */
export function imageDataToDataUrl(imageData: ImageData, mime: 'image/png' | 'image/jpeg' = 'image/png', quality = 0.94): string {
  const canvas = document.createElement('canvas');
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL(mime, quality);
}

