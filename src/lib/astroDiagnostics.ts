// src/lib/astroDiagnostics.ts
// Real optical diagnostics & observatory physics:
// - Isolated star detection, HFR (Half-Flux Radius), FWHM, and 2nd-moment eccentricity
// - 3x3 sensor tilt / field curvature map
// - Frame-to-frame optical drift anchor tracking
// - Magnus-Tetens dew point & condensation risk
// - Local Sidereal Time (LST) via astronomy-engine
// - Practical sub-exposure & total integration estimator scaled by f-ratio & Bortle SQM
import * as Astronomy from 'astronomy-engine';

export interface DetectedStar {
  x: number;
  y: number;
  hfrPx: number;
  eccentricity: number;
  peak: number;
  snr: number;
}

export interface TiltCell {
  row: number;
  col: number;
  label: string;
  starCount: number;
  medianHfrPx: number | null;
}

export interface FrameDiagnosticsResult {
  timestampMs: number;
  width: number;
  height: number;
  starCount: number;
  backgroundMedian: number;
  backgroundNoise: number;
  medianHfrPx: number | null;
  medianFwhmPx: number | null;
  medianFwhmArcsec: number | null;
  medianEccentricity: number | null;
  roundnessLabel: 'Round' | 'Slight elongation' | 'Elongated (drift/coma)' | 'No stars';
  tiltCells: TiltCell[];
  cornerDeltaPct: number | null;
  tiltVerdict: string;
  anchor: { x: number; y: number } | null;
  driftDxPx: number | null;
  driftDyPx: number | null;
  driftTotalPx: number | null;
  stars: DetectedStar[];
  error: string | null;
}

const CELL_LABELS = ['TL', 'TC', 'TR', 'ML', 'C', 'MR', 'BL', 'BC', 'BR'];

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) * 0.5 : s[mid];
}

export function analyzeStarField(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  imageScaleArcsecPerPx?: number | null,
  prevAnchor?: { x: number; y: number } | null,
): FrameDiagnosticsResult {
  const now = Date.now();
  const emptyCells: TiltCell[] = CELL_LABELS.map((label, i) => ({
    row: Math.floor(i / 3),
    col: i % 3,
    label,
    starCount: 0,
    medianHfrPx: null,
  }));

  const makeEmpty = (error: string | null, w = 0, h = 0): FrameDiagnosticsResult => ({
    timestampMs: now,
    width: w,
    height: h,
    starCount: 0,
    backgroundMedian: 0,
    backgroundNoise: 0,
    medianHfrPx: null,
    medianFwhmPx: null,
    medianFwhmArcsec: null,
    medianEccentricity: null,
    roundnessLabel: 'No stars',
    tiltCells: emptyCells,
    cornerDeltaPct: null,
    tiltVerdict: error ?? 'Point at a star field to inspect focus & tilt.',
    anchor: null,
    driftDxPx: null,
    driftDyPx: null,
    driftTotalPx: null,
    stars: [],
    error,
  });

  const sw =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
  const sh =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;
  if (!sw || !sh) return makeEmpty('No active frame available yet.');

  const scale = Math.min(1, 720 / Math.max(sw, sh));
  const w = Math.max(64, Math.round(sw * scale));
  const h = Math.max(64, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return makeEmpty('Canvas 2D unavailable.');

  ctx.drawImage(source, 0, 0, w, h);
  let pixels: Uint8ClampedArray;
  try {
    pixels = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return makeEmpty('Stream blocks pixel inspection (cross-origin restriction).', w, h);
  }

  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    lum[i] = 0.2126 * pixels[p] + 0.7152 * pixels[p + 1] + 0.0722 * pixels[p + 2];
  }

  // Estimate global background median & MAD
  const sample: number[] = [];
  const stride = Math.max(1, Math.floor(n / 12000));
  for (let i = 0; i < n; i += stride) sample.push(lum[i]);
  const bgMed = medianOf(sample) ?? 0;
  const devs = sample.map((v) => Math.abs(v - bgMed));
  const bgMad = Math.max(1.2, (medianOf(devs) ?? 1) * 1.4826);
  const threshold = bgMed + Math.max(14, bgMad * 5.2);

  // Detect local 5x5 maxima
  const candidates: Array<{ x: number; y: number; v: number }> = [];
  const margin = 10;
  for (let y = margin; y < h - margin; y++) {
    const row = y * w;
    for (let x = margin; x < w - margin; x++) {
      const v = lum[row + x];
      if (v < threshold || v >= 253) continue; // reject faint noise & hard-saturated cores
      let isPeak = true;
      for (let dy = -2; dy <= 2 && isPeak; dy++) {
        const r2 = (y + dy) * w;
        for (let dx = -2; dx <= 2; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (lum[r2 + x + dx] > v) {
            isPeak = false;
            break;
          }
        }
      }
      if (isPeak) candidates.push({ x, y, v });
    }
  }

  candidates.sort((a, b) => b.v - a.v);

  // Deduplicate nearby peaks & measure centroid, HFR, and 2nd-moment eccentricity
  const stars: DetectedStar[] = [];
  const minSepSq = 18 * 18;
  const aperR = 8;

  for (const cand of candidates) {
    if (stars.length >= 28) break;
    if (stars.some((s) => (s.x - cand.x) ** 2 + (s.y - cand.y) ** 2 < minSepSq)) continue;

    // Local annulus background (r in [7..9])
    const ring: number[] = [];
    for (let dy = -9; dy <= 9; dy++) {
      for (let dx = -9; dx <= 9; dx++) {
        const r2 = dx * dx + dy * dy;
        if (r2 >= 49 && r2 <= 81) ring.push(lum[(cand.y + dy) * w + (cand.x + dx)]);
      }
    }
    const localBg = medianOf(ring) ?? bgMed;

    let sumI = 0;
    let sumX = 0;
    let sumY = 0;
    for (let dy = -aperR; dy <= aperR; dy++) {
      for (let dx = -aperR; dx <= aperR; dx++) {
        if (dx * dx + dy * dy > aperR * aperR) continue;
        const val = lum[(cand.y + dy) * w + (cand.x + dx)] - localBg;
        if (val > bgMad * 1.5) {
          sumI += val;
          sumX += val * (cand.x + dx);
          sumY += val * (cand.y + dy);
        }
      }
    }
    if (sumI <= bgMad * 12) continue;
    const cx = sumX / sumI;
    const cy = sumY / sumI;

    // Half-Flux Radius (sum(I * r) / sum(I)) & second moments
    let sumIR = 0;
    let mxx = 0;
    let myy = 0;
    let mxy = 0;
    for (let dy = -aperR; dy <= aperR; dy++) {
      for (let dx = -aperR; dx <= aperR; dx++) {
        if (dx * dx + dy * dy > aperR * aperR) continue;
        const px = cand.x + dx;
        const py = cand.y + dy;
        const val = lum[py * w + px] - localBg;
        if (val > bgMad * 1.5) {
          const rx = px - cx;
          const ry = py - cy;
          sumIR += val * Math.hypot(rx, ry);
          mxx += val * rx * rx;
          myy += val * ry * ry;
          mxy += val * rx * ry;
        }
      }
    }

    const hfr = sumIR / sumI;
    if (hfr < 0.45 || hfr > 7.5) continue;

    mxx /= sumI;
    myy /= sumI;
    mxy /= sumI;
    const trace = mxx + myy;
    const diff = mxx - myy;
    const root = Math.hypot(diff, 2 * mxy);
    const lam1 = Math.max(0.05, (trace + root) * 0.5);
    const lam2 = Math.max(0.05, (trace - root) * 0.5);
    const ecc = Math.sqrt(Math.max(0, 1 - lam2 / lam1));
    const snr = (cand.v - localBg) / bgMad;

    stars.push({
      x: cx / scale,
      y: cy / scale,
      hfrPx: Math.round((hfr / scale) * 100) / 100,
      eccentricity: Math.round(ecc * 100) / 100,
      peak: Math.round(cand.v),
      snr: Math.round(snr * 10) / 10,
    });
  }

  if (stars.length === 0) {
    return {
      ...makeEmpty(null, sw, sh),
      backgroundMedian: Math.round(bgMed),
      backgroundNoise: Math.round(bgMad * 10) / 10,
      tiltVerdict: 'No isolated unsaturated stars detected. Adjust focus or exposure.',
    };
  }

  const medHfr = medianOf(stars.map((s) => s.hfrPx));
  // For a 2D Gaussian PSF, FWHM ≈ 2 * HFR
  const medFwhm = medHfr !== null ? Math.round(medHfr * 2 * 100) / 100 : null;
  const medFwhmArcsec =
    medFwhm !== null && imageScaleArcsecPerPx && imageScaleArcsecPerPx > 0
      ? Math.round(medFwhm * imageScaleArcsecPerPx * 100) / 100
      : null;
  const medEcc = medianOf(stars.map((s) => s.eccentricity));
  const roundnessLabel =
    medEcc === null
      ? 'No stars'
      : medEcc <= 0.42
        ? 'Round'
        : medEcc <= 0.58
          ? 'Slight elongation'
          : 'Elongated (drift/coma)';

  // 3x3 tilt map
  const buckets: number[][] = Array.from({ length: 9 }, () => []);
  for (const s of stars) {
    const col = Math.min(2, Math.floor((s.x / sw) * 3));
    const row = Math.min(2, Math.floor((s.y / sh) * 3));
    buckets[row * 3 + col].push(s.hfrPx);
  }
  const tiltCells: TiltCell[] = buckets.map((vals, i) => ({
    row: Math.floor(i / 3),
    col: i % 3,
    label: CELL_LABELS[i],
    starCount: vals.length,
    medianHfrPx: vals.length > 0 ? Math.round((medianOf(vals) ?? 0) * 100) / 100 : null,
  }));

  const centerHfr = tiltCells[4].medianHfrPx;
  const cornerVals = [0, 2, 6, 8]
    .map((i) => tiltCells[i].medianHfrPx)
    .filter((v): v is number => v !== null);
  let cornerDeltaPct: number | null = null;
  let tiltVerdict = 'Need stars in center and corners to assess tilt.';
  if (centerHfr && centerHfr > 0 && cornerVals.length >= 2) {
    const avgCorner = cornerVals.reduce((a, b) => a + b, 0) / cornerVals.length;
    cornerDeltaPct = Math.round(((avgCorner - centerHfr) / centerHfr) * 100);
    if (Math.abs(cornerDeltaPct) <= 12) {
      tiltVerdict = 'Flat field — corners closely match center sharpness.';
    } else if (cornerDeltaPct <= 28) {
      tiltVerdict = 'Mild edge softening — minor backfocus or curvature.';
    } else {
      tiltVerdict = 'Noticeable corner bloat — check backfocus, flattener, or tilt.';
    }
  } else if (stars.length < 5) {
    tiltVerdict = `${stars.length} stars found — capture a richer star field for tilt check.`;
  }

  // Brightest star constellation centroid for drift tracking
  const top5 = stars.slice(0, Math.min(5, stars.length));
  const anchor = {
    x: top5.reduce((a, s) => a + s.x, 0) / top5.length,
    y: top5.reduce((a, s) => a + s.y, 0) / top5.length,
  };
  let driftDxPx: number | null = null;
  let driftDyPx: number | null = null;
  let driftTotalPx: number | null = null;
  if (prevAnchor) {
    const dx = anchor.x - prevAnchor.x;
    const dy = anchor.y - prevAnchor.y;
    const tot = Math.hypot(dx, dy);
    // Ignore huge jumps caused by a different star set popping in
    if (tot < Math.max(sw, sh) * 0.2) {
      driftDxPx = Math.round(dx * 10) / 10;
      driftDyPx = Math.round(dy * 10) / 10;
      driftTotalPx = Math.round(tot * 10) / 10;
    }
  }

  return {
    timestampMs: now,
    width: sw,
    height: sh,
    starCount: stars.length,
    backgroundMedian: Math.round(bgMed),
    backgroundNoise: Math.round(bgMad * 10) / 10,
    medianHfrPx: medHfr !== null ? Math.round(medHfr * 100) / 100 : null,
    medianFwhmPx: medFwhm,
    medianFwhmArcsec: medFwhmArcsec,
    medianEccentricity: medEcc !== null ? Math.round(medEcc * 100) / 100 : null,
    roundnessLabel,
    tiltCells,
    cornerDeltaPct,
    tiltVerdict,
    anchor,
    driftDxPx,
    driftDyPx,
    driftTotalPx,
    stars,
    error: null,
  };
}

/** Magnus-Tetens approximation for dew point (°C). Accurate within ±0.4°C for -40..50°C. */
export function computeDewPointC(tempC: number, humidityPct: number): number {
  const rh = Math.max(1, Math.min(100, humidityPct));
  const a = 17.625;
  const b = 243.04;
  const gamma = Math.log(rh / 100) + (a * tempC) / (b + tempC);
  return Math.round(((b * gamma) / (a - gamma)) * 10) / 10;
}

export function classifyDewRisk(spreadC: number, tempC: number): {
  level: 'Low' | 'Moderate' | 'High' | 'Frost Risk';
  guidance: string;
} {
  if (tempC <= 0 && spreadC <= 2.5) {
    return { level: 'Frost Risk', guidance: 'Run dew heaters now; frost can form on optics.' };
  }
  if (spreadC <= 2.0) {
    return { level: 'High', guidance: 'Turn on dew shield & heater straps — condensation likely.' };
  }
  if (spreadC <= 4.5) {
    return { level: 'Moderate', guidance: 'Use a dew shield; keep a heater ready as air cools.' };
  }
  return { level: 'Low', guidance: 'Dry margin — minimal dew risk on mirrors and lenses.' };
}

/** Compute Local Sidereal Time in [0, 24) hours via astronomy-engine. */
export function computeLocalSiderealTime(date: Date, lonDeg: number): number {
  const gmst = Astronomy.SiderealTime(date);
  return (((gmst + lonDeg / 15) % 24) + 24) % 24;
}

export function formatHms(hours: number): string {
  const norm = ((hours % 24) + 24) % 24;
  const h = Math.floor(norm);
  const mFloat = (norm - h) * 60;
  const m = Math.floor(mFloat);
  const s = Math.floor((mFloat - m) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export type FilterBandKind = 'broadband' | 'uhc-cls' | 'dual-narrowband';
export type TargetClassKind = 'bright-dso' | 'galaxy' | 'faint-nebula' | 'cluster' | 'lunar-planet';

export interface ExposurePlanInput {
  fRatio: number;
  bortle: number;
  filter: FilterBandKind;
  target: TargetClassKind;
  tracked: boolean;
}

export interface ExposurePlanResult {
  subRangeLabel: string;
  recommendedSubSec: number;
  minTotalMin: number;
  deepTotalMin: number;
  minFrames: number;
  deepFrames: number;
  note: string;
}

const BORTLE_SQM = [21.95, 21.75, 21.4, 20.8, 19.8, 19.2, 18.5, 18.0, 17.2];

export function computeExposurePlan(input: ExposurePlanInput): ExposurePlanResult {
  const f = Math.max(1.4, Math.min(20, input.fRatio));
  const bortleIdx = Math.max(0, Math.min(8, Math.round(input.bortle) - 1));
  const sqm = BORTLE_SQM[bortleIdx];

  if (input.target === 'lunar-planet') {
    return {
      subRangeLabel: '0.002–0.02 s',
      recommendedSubSec: 0.01,
      minTotalMin: 1,
      deepTotalMin: 3,
      minFrames: 1000,
      deepFrames: 3000,
      note: 'Record high-FPS video and stack the sharpest 20–35% frames (keep Jupiter runs ≤ 3 min to avoid rotation blur).',
    };
  }

  // Relative sky background flux vs Bortle 2 (SQM 21.75)
  const skyFluxRatio = Math.pow(10, (21.75 - sqm) / 2.5);
  // Filter bandpass reduction (approximate practical sky-flux rejection)
  const filterSkyFactor =
    input.filter === 'dual-narrowband' ? 0.16 : input.filter === 'uhc-cls' ? 0.45 : 1.0;
  // Filter signal penalty on broadband targets (galaxies/clusters)
  const isBroadbandTarget = input.target === 'galaxy' || input.target === 'cluster';
  const targetFilterPenalty =
    isBroadbandTarget && input.filter === 'dual-narrowband'
      ? 3.2
      : isBroadbandTarget && input.filter === 'uhc-cls'
        ? 1.6
        : input.filter === 'dual-narrowband'
          ? 0.72
          : 1.0;

  // Baseline at f/5, Bortle 2, broadband: 180s swamping sub, 30–120 min total
  const fScale = (f / 5) * (f / 5);
  let subSec = (180 * fScale) / Math.max(0.25, skyFluxRatio * filterSkyFactor);
  if (input.target === 'cluster') subSec *= 0.55;
  if (!input.tracked) subSec = Math.min(subSec, 2.5);
  subSec = Math.max(input.tracked ? 10 : 0.5, Math.min(input.tracked ? 300 : 10, subSec));

  // Snap to friendly exposure steps
  const steps = input.tracked ? [10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300] : [0.5, 1, 1.5, 2, 3, 5, 8, 10];
  const recommendedSubSec = steps.reduce((best, s) =>
    Math.abs(s - subSec) < Math.abs(best - subSec) ? s : best,
  );
  const lowSub = steps[Math.max(0, steps.indexOf(recommendedSubSec) - 1)];
  const highSub = steps[Math.min(steps.length - 1, steps.indexOf(recommendedSubSec) + 1)];

  const baseMin =
    input.target === 'cluster'
      ? 12
      : input.target === 'bright-dso'
        ? 25
        : input.target === 'galaxy'
          ? 45
          : 75;

  const totalScale = fScale * Math.pow(Math.max(0.6, skyFluxRatio * filterSkyFactor), 0.48) * targetFilterPenalty;
  const minTotalMin = Math.max(5, Math.min(360, Math.round((baseMin * totalScale) / 5) * 5));
  const deepTotalMin = Math.max(minTotalMin + 10, Math.min(900, Math.round((minTotalMin * 2.8) / 5) * 5));

  const minFrames = Math.max(5, Math.ceil((minTotalMin * 60) / recommendedSubSec));
  const deepFrames = Math.max(minFrames + 5, Math.ceil((deepTotalMin * 60) / recommendedSubSec));

  const note =
    isBroadbandTarget && input.filter === 'dual-narrowband'
      ? 'Dual-narrowband blocks broad starlight — switch to UV/IR broadband for galaxies and clusters.'
      : input.tracked
        ? `Practical estimate for f/${f.toFixed(1)} under Bortle ${input.bortle} (SQM ~${sqm.toFixed(1)}). Verify histogram peak stays clear of the left edge.`
        : `Untracked estimate — use short subs to avoid star trails and stack many frames.`;

  return {
    subRangeLabel: lowSub === highSub ? `${recommendedSubSec} s` : `${lowSub}–${highSub} s`,
    recommendedSubSec,
    minTotalMin,
    deepTotalMin,
    minFrames,
    deepFrames,
    note,
  };
}
