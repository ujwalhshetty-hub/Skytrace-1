// src/lib/imageReconstruction.ts
import * as Astronomy from 'astronomy-engine';
import { BRIGHT_STARS, getSkyState, type ObserverLocation } from './astronomy.ts';
import { blindPlateSolve, extractStarCentroids } from './blindPlateSolver.ts';

export interface IdentifiedMarker {
  name: string;
  type: string;
  confidence: number;
  uncertainty: string;
  xPct: number;
  yPct: number;
}

/**
 * Downscales & JPEG-compresses camera/desktop photos client-side before sending to /api/ai/astrovision,
 * preventing 413 payload errors and multi-megabyte mobile upload timeouts.
 */
export async function compressImageForUpload(
  dataUrl: string,
  maxDim = 1280,
  quality = 0.85,
): Promise<{ dataUrl: string; mimeType: string }> {
  if (!dataUrl || dataUrl.length < 350_000) {
    const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
    return { dataUrl, mimeType: mimeMatch ? mimeMatch[1] : 'image/jpeg' };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(64, Math.round(img.width * scale));
        const h = Math.max(64, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl, mimeType: 'image/jpeg' });
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve({ dataUrl: compressed, mimeType: 'image/jpeg' });
      } catch {
        resolve({ dataUrl, mimeType: 'image/jpeg' });
      }
    };
    img.onerror = () => resolve({ dataUrl, mimeType: 'image/jpeg' });
    img.src = dataUrl;
  });
}

/**
 * Generates an honest, pixel-processed clear-sky / contrast-enhanced reconstruction
 * on an offscreen HTML5 canvas from the user's original photograph.
 * Never claims simulated enhancements are real camera-captured photons.
 */
export async function generateReconstructedSkyImage(
  originalDataUrl: string,
  cloudObscurationPct: number,
  lightPollutionPct: number,
  markers: IdentifiedMarker[],
): Promise<{ reconstructedDataUrl: string; compressedOriginalUrl: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(120, Math.round(img.width * scale));
      const h = Math.max(90, Math.round(img.height * scale));

      // Compressed original for fast storage
      const origCanvas = document.createElement('canvas');
      origCanvas.width = w;
      origCanvas.height = h;
      const oCtx = origCanvas.getContext('2d');
      if (!oCtx) {
        reject(new Error('Canvas context unavailable.'));
        return;
      }
      oCtx.drawImage(img, 0, 0, w, h);
      const compressedOriginalUrl = origCanvas.toDataURL('image/jpeg', 0.82);

      // Reconstructed clear-sky pass
      const recCanvas = document.createElement('canvas');
      recCanvas.width = w;
      recCanvas.height = h;
      const ctx = recCanvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable.'));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const data = imageData.data;

      // Estimate background pedestal to attenuate light pollution & cloud haze
      let lumSum = 0;
      const step = 4 * 4;
      let count = 0;
      for (let i = 0; i < data.length; i += step) {
        lumSum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        count++;
      }
      const avgLum = count > 0 ? lumSum / count : 40;
      const hazeFloor = Math.min(95, avgLum * (0.45 + (cloudObscurationPct + lightPollutionPct) / 360));
      const gain = 1.28 + Math.min(0.85, cloudObscurationPct / 130);

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

        // Suppress warm sodium/haze skyglow while preserving stellar/nebular signal
        const nr = Math.max(0, (r - hazeFloor * 0.92) * gain);
        const ng = Math.max(0, (g - hazeFloor * 0.88) * gain);
        const nb = Math.max(0, (b - hazeFloor * 0.76) * (gain * 1.06));

        // Non-linear astronomical asinh-like stretch for faint structure
        const boost = lum > 155 ? 1.12 : 1.0;
        data[i] = Math.min(255, Math.round(Math.pow(nr / 255, 0.86) * 255 * boost));
        data[i + 1] = Math.min(255, Math.round(Math.pow(ng / 255, 0.86) * 255 * boost));
        data[i + 2] = Math.min(255, Math.round(Math.pow(nb / 255, 0.84) * 255 * boost));
      }
      ctx.putImageData(imageData, 0, 0);

      // Subtle astrometric target reticles for high-confidence detections
      ctx.save();
      for (const m of markers.slice(0, 6)) {
        const mx = (Math.max(5, Math.min(95, m.xPct)) / 100) * w;
        const my = (Math.max(8, Math.min(92, m.yPct)) / 100) * h;
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(mx, my, 16, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgba(11, 16, 34, 0.82)';
        const label = `${m.name} (${m.confidence}%)`;
        ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
        const tw = ctx.measureText(label).width;
        const lx = Math.min(w - tw - 16, Math.max(8, mx + 20));
        const ly = Math.max(22, my - 6);
        ctx.fillRect(lx - 4, ly - 12, tw + 8, 17);
        ctx.fillStyle = '#bae6fd';
        ctx.fillText(label, lx, ly);
      }

      // Honest disclosure watermark strip inside reconstructed image
      ctx.fillStyle = 'rgba(7, 10, 22, 0.82)';
      ctx.fillRect(0, h - 26, w, 26);
      ctx.fillStyle = '#c4b5fd';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillText('AI-GENERATED CLEAR-SKY RECONSTRUCTION (SIMULATED ENHANCEMENT)', 12, h - 9);
      ctx.restore();

      const reconstructedDataUrl = recCanvas.toDataURL('image/jpeg', 0.84);
      resolve({ reconstructedDataUrl, compressedOriginalUrl });
    };
    img.onerror = () => reject(new Error('Could not decode uploaded image.'));
    img.src = originalDataUrl;
  });
}

/**
 * Generates a realistic synthetic sample night-sky capture locally on canvas
 * when the user clicks one of the sample AstroVision presets.
 */
export function createSampleNightSkyDataUrl(kind: 'orion-haze' | 'milky-way' | 'moon-clouds'): string {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 480;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 480);
  grad.addColorStop(0, kind === 'milky-way' ? '#090e24' : '#0b132b');
  grad.addColorStop(1, '#1a2342');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 720, 480);

  // Random deterministic starfield
  let seed = kind === 'orion-haze' ? 42 : kind === 'milky-way' ? 99 : 17;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 240; i++) {
    const x = rand() * 720;
    const y = rand() * 440;
    const r = 0.6 + rand() * 1.4;
    ctx.fillStyle = `rgba(226, 236, 255, ${0.3 + rand() * 0.7})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  if (kind === 'orion-haze') {
    // Orion belt + Betelgeuse + Rigel + subtle nebula glow
    const stars = [
      { x: 240, y: 120, r: 4.5, c: '#fdba74' }, // Betelgeuse
      { x: 460, y: 135, r: 3.4, c: '#bfdbfe' }, // Bellatrix
      { x: 325, y: 245, r: 3.2, c: '#dbeafe' }, // Alnitak
      { x: 355, y: 238, r: 3.2, c: '#dbeafe' }, // Alnilam
      { x: 385, y: 230, r: 3.0, c: '#dbeafe' }, // Mintaka
      { x: 265, y: 375, r: 3.3, c: '#bfdbfe' }, // Saiph
      { x: 475, y: 365, r: 4.4, c: '#93c5fd' }, // Rigel
    ];
    const neb = ctx.createRadialGradient(355, 290, 4, 355, 290, 48);
    neb.addColorStop(0, 'rgba(192, 132, 252, 0.55)');
    neb.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = neb;
    ctx.beginPath();
    ctx.arc(355, 290, 48, 0, Math.PI * 2);
    ctx.fill();
    for (const s of stars) {
      ctx.fillStyle = s.c;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'moon-clouds') {
    const moon = ctx.createRadialGradient(360, 210, 12, 360, 210, 82);
    moon.addColorStop(0, '#f8fafc');
    moon.addColorStop(0.65, '#cbd5e1');
    moon.addColorStop(1, 'rgba(148,163,184,0)');
    ctx.fillStyle = moon;
    ctx.beginPath();
    ctx.arc(360, 210, 82, 0, Math.PI * 2);
    ctx.fill();
  }

  // Simulated atmospheric haze / cloud band
  const haze = ctx.createLinearGradient(0, 260, 0, 480);
  haze.addColorStop(0, 'rgba(30, 41, 75, 0.15)');
  haze.addColorStop(1, 'rgba(51, 65, 105, 0.55)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 260, 720, 220);

  return canvas.toDataURL('image/jpeg', 0.88);
}

export interface FrameStackResult {
  stackedDataUrl: string;
  alignedShiftAvgPx: number;
  snrBoostEst: number;
  framesStacked: number;
}

export interface StackOrientation {
  flipH?: boolean;
  flipV?: boolean;
  rotateDeg?: 0 | 90 | 180 | 270;
}

/**
 * Captures a burst of live video or image frames onto Canvas 2D, anchors on the
 * brightest inner-field star/disc peak, aligns subsequent frames for drift (±22px),
 * averages pixel buffers to boost SNR by sqrt(N), and stretches faint sky signal.
 */
export async function stackVideoFrames(
  source: HTMLVideoElement | HTMLImageElement,
  frameCount: 5 | 10 | 15 = 10,
  digitalGain = 1.0,
  onProgress?: (frameIndex: number, total: number) => void,
  orientation?: StackOrientation,
): Promise<FrameStackResult> {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!srcW || !srcH) {
    throw new Error('Live stream dimensions unavailable.');
  }

  const rotateDeg = orientation?.rotateDeg ?? 0;
  const flipH = Boolean(orientation?.flipH);
  const flipV = Boolean(orientation?.flipV);
  const swapped = rotateDeg === 90 || rotateDeg === 270;
  const baseW = swapped ? srcH : srcW;
  const baseH = swapped ? srcW : srcH;

  const maxDim = 960;
  const scale = Math.min(1, maxDim / Math.max(baseW, baseH));
  const w = Math.max(160, Math.round(baseW * scale));
  const h = Math.max(120, Math.round(baseH * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = w;
  workCanvas.height = h;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas unavailable for stacking.');

  const accum = new Float32Array(w * h * 3);
  let anchorX = Math.floor(w / 2);
  let anchorY = Math.floor(h / 2);
  let totalShiftPx = 0;

  for (let f = 0; f < frameCount; f++) {
    onProgress?.(f + 1, frameCount);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    if (rotateDeg !== 0) ctx.rotate((rotateDeg * Math.PI) / 180);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    if (swapped) {
      ctx.drawImage(source, -h / 2, -w / 2, h, w);
    } else {
      ctx.drawImage(source, -w / 2, -h / 2, w, h);
    }
    ctx.restore();

    let frame: ImageData;
    try {
      frame = ctx.getImageData(0, 0, w, h);
    } catch {
      throw new Error(
        'Cannot read pixels from this network stream because its server blocks cross-origin capture. Use App Window capture or enable CORS on the stream.',
      );
    }
    const px = frame.data;

    let dx = 0;
    let dy = 0;

    if (f === 0) {
      // Find brightest smoothed stellar/lunar centroid in inner 60% of frame
      let bestScore = -1;
      const xStart = Math.floor(w * 0.2);
      const xEnd = Math.floor(w * 0.8);
      const yStart = Math.floor(h * 0.2);
      const yEnd = Math.floor(h * 0.8);
      for (let y = yStart; y < yEnd; y += 3) {
        for (let x = xStart; x < xEnd; x += 3) {
          const idx = (y * w + x) * 4;
          const lum = 0.2126 * px[idx] + 0.7152 * px[idx + 1] + 0.0722 * px[idx + 2];
          if (lum > bestScore) {
            bestScore = lum;
            anchorX = x;
            anchorY = y;
          }
        }
      }
    } else {
      // Track brightest peak within ±22px of initial anchor
      let bestScore = -1;
      let peakX = anchorX;
      let peakY = anchorY;
      const r = 22;
      const minX = Math.max(2, anchorX - r);
      const maxX = Math.min(w - 3, anchorX + r);
      const minY = Math.max(2, anchorY - r);
      const maxY = Math.min(h - 3, anchorY + r);
      for (let y = minY; y <= maxY; y += 2) {
        for (let x = minX; x <= maxX; x += 2) {
          const idx = (y * w + x) * 4;
          const lum = 0.2126 * px[idx] + 0.7152 * px[idx + 1] + 0.0722 * px[idx + 2];
          if (lum > bestScore) {
            bestScore = lum;
            peakX = x;
            peakY = y;
          }
        }
      }
      dx = peakX - anchorX;
      dy = peakY - anchorY;
      totalShiftPx += Math.hypot(dx, dy);
    }

    // Shift-align and accumulate channels
    for (let y = 0; y < h; y++) {
      const sy = Math.max(0, Math.min(h - 1, y + dy));
      for (let x = 0; x < w; x++) {
        const sx = Math.max(0, Math.min(w - 1, x + dx));
        const sIdx = (sy * w + sx) * 4;
        const aIdx = (y * w + x) * 3;
        accum[aIdx] += px[sIdx];
        accum[aIdx + 1] += px[sIdx + 1];
        accum[aIdx + 2] += px[sIdx + 2];
      }
    }

    if (f < frameCount - 1) {
      await new Promise((r) => setTimeout(r, 85));
    }
  }

  // Average & apply gentle astronomical stretch + user digital gain
  const out = ctx.createImageData(w, h);
  const outData = out.data;
  const gainBoost = Math.max(1.0, Math.min(2.4, digitalGain));
  let bgSum = 0;
  for (let i = 0; i < w * h; i += 8) {
    const aIdx = i * 3;
    bgSum += (0.2126 * accum[aIdx] + 0.7152 * accum[aIdx + 1] + 0.0722 * accum[aIdx + 2]) / frameCount;
  }
  const avgBg = bgSum / Math.max(1, Math.floor((w * h) / 8));
  const pedestal = Math.min(35, avgBg * 0.28);

  for (let i = 0; i < w * h; i++) {
    const aIdx = i * 3;
    const oIdx = i * 4;
    const r = Math.max(0, (accum[aIdx] / frameCount - pedestal) * gainBoost);
    const g = Math.max(0, (accum[aIdx + 1] / frameCount - pedestal) * gainBoost);
    const b = Math.max(0, (accum[aIdx + 2] / frameCount - pedestal) * gainBoost * 1.03);
    outData[oIdx] = Math.min(255, Math.round(Math.pow(r / 255, 0.85) * 255));
    outData[oIdx + 1] = Math.min(255, Math.round(Math.pow(g / 255, 0.85) * 255));
    outData[oIdx + 2] = Math.min(255, Math.round(Math.pow(b / 255, 0.84) * 255));
    outData[oIdx + 3] = 255;
  }

  ctx.putImageData(out, 0, 0);
  const stackedDataUrl = workCanvas.toDataURL('image/jpeg', 0.91);
  return {
    stackedDataUrl,
    alignedShiftAvgPx: frameCount > 1 ? Math.round((totalShiftPx / (frameCount - 1)) * 10) / 10 : 0,
    snrBoostEst: Math.round(Math.sqrt(frameCount) * 100) / 100,
    framesStacked: frameCount,
  };
}

export interface PlateSolveParams {
  location: ObserverLocation;
  observedAtIso?: string;
  centerAzDeg: number;
  centerAltDeg: number;
  approxFovDeg: number;
}

export interface PlateSolveMatchedObject {
  id: string;
  name: string;
  category: string;
  magnitude: number;
  xPct: number;
  yPct: number;
}

export interface PlateSolveResult {
  annotatedDataUrl: string;
  solvedStarsCount: number;
  centerRaHours: number;
  centerDecDeg: number;
  raFormatted: string;
  decFormatted: string;
  matchedObjects: PlateSolveMatchedObject[];
  solveMethod: 'blind-triangle' | 'aim-assisted';
  solvedFovDeg?: number;
  rotationDeg?: number;
  rmsErrorDeg?: number;
}

function wrapDeltaDeg(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d < -180) d += 360;
  return d;
}

function formatRaHours(raHours: number): string {
  const norm = ((raHours % 24) + 24) % 24;
  const h = Math.floor(norm);
  const m = Math.floor((norm - h) * 60);
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
}

function formatDecDeg(decDeg: number): string {
  const sign = decDeg >= 0 ? '+' : '−';
  const abs = Math.abs(decDeg);
  const d = Math.floor(abs);
  const m = Math.floor((abs - d) * 60);
  return `${sign}${String(d).padStart(2, '0')}° ${String(m).padStart(2, '0')}′`;
}

/**
 * Performs fast astrometric star-peak census and horizon-tangent RA/Dec field solving
 * against astronomy-engine ephemerides for the user's location and aim direction.
 */
export async function autoPlateSolveAndAnnotate(
  imageDataUrl: string,
  params: PlateSolveParams,
): Promise<PlateSolveResult> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(180, Math.round((img.width || 640) * scale));
      const h = Math.max(120, Math.round((img.height || 480) * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('Canvas context unavailable for plate-solving.'));
        return;
      }

      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const px = imageData.data;

      // Scan frame luminance peaks to count detected star centroids
      let bgSum = 0;
      let bgCount = 0;
      for (let i = 0; i < px.length; i += 20) {
        bgSum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
        bgCount++;
      }
      const meanBg = bgCount > 0 ? bgSum / bgCount : 30;
      const threshold = Math.min(235, meanBg + 48);

      const detectedPeaks: Array<{ x: number; y: number; lum: number }> = [];
      for (let y = 6; y < h - 30; y += 5) {
        for (let x = 6; x < w - 6; x += 5) {
          const idx = (y * w + x) * 4;
          const lum = 0.2126 * px[idx] + 0.7152 * px[idx + 1] + 0.0722 * px[idx + 2];
          if (lum > threshold) {
            const left = px[(y * w + (x - 3)) * 4];
            const right = px[(y * w + (x + 3)) * 4];
            const up = px[((y - 3) * w + x) * 4];
            const down = px[((y + 3) * w + x) * 4];
            if (lum >= left && lum >= right && lum >= up && lum >= down) {
              detectedPeaks.push({ x, y, lum });
            }
          }
        }
      }

      // Attempt true blind star-pattern plate solving first (scale- & rotation-invariant triangles)
      const centroids = extractStarCentroids(imageData, 36);
      const blind = blindPlateSolve(centroids, w, h, { minFovDeg: 5, maxFovDeg: 115 });

      const obsDate = params.observedAtIso ? new Date(params.observedAtIso) : new Date();
      let centerRaHours: number;
      let centerDecDeg: number;
      let fovW: number;
      let displayMatches: PlateSolveMatchedObject[];
      let solveMethod: 'blind-triangle' | 'aim-assisted';
      let rotationDeg: number | undefined;
      let rmsErrorDeg: number | undefined;

      if (blind) {
        solveMethod = 'blind-triangle';
        centerRaHours = blind.centerRaHours;
        centerDecDeg = blind.centerDecDeg;
        fovW = blind.solvedFovDeg;
        rotationDeg = blind.rotationDeg;
        rmsErrorDeg = blind.rmsErrorDeg;
        displayMatches = blind.matchedStars.slice(0, 12).map((ms, idx) => ({
          id: `blind-${idx}-${ms.name.toLowerCase().replace(/\s+/g, '-')}`,
          name: ms.name,
          category: 'Star',
          magnitude: ms.mag,
          xPct: Math.max(2, Math.min(98, ms.xPct)),
          yPct: Math.max(2, Math.min(98, ms.yPct)),
        }));
      } else {
        solveMethod = 'aim-assisted';
        // Compute center RA/Dec from Azimuth/Altitude using observer coordinates & LST
        const DEG2RAD = Math.PI / 180;
        const RAD2DEG = 180 / Math.PI;
        const phi = params.location.latitude * DEG2RAD;
        const alt = Math.max(-85, Math.min(89.5, params.centerAltDeg)) * DEG2RAD;
        const az = params.centerAzDeg * DEG2RAD;

        const sinDec = Math.sin(alt) * Math.sin(phi) + Math.cos(alt) * Math.cos(phi) * Math.cos(az);
        const decRad = Math.asin(Math.max(-1, Math.min(1, sinDec)));
        const cosH =
          (Math.sin(alt) - Math.sin(phi) * Math.sin(decRad)) /
          Math.max(1e-6, Math.cos(phi) * Math.cos(decRad));
        let hourAngleRad = Math.acos(Math.max(-1, Math.min(1, cosH)));
        if (Math.sin(az) > 0) hourAngleRad = -hourAngleRad;

        const gmstHours = Astronomy.SiderealTime(obsDate);
        const lstHours = gmstHours + params.location.longitude / 15;
        centerRaHours = (((lstHours - (hourAngleRad * RAD2DEG) / 15) % 24) + 24) % 24;
        centerDecDeg = decRad * RAD2DEG;

        // Project visible sky bodies + bright stars inside camera FOV cone
        fovW = Math.max(8, Math.min(95, params.approxFovDeg || 52));
        const fovH = fovW * (h / w);
        const cosAltCenter = Math.max(0.2, Math.cos(params.centerAltDeg * DEG2RAD));

        const sky = getSkyState(obsDate, params.location, null);
        const observer = new Astronomy.Observer(
          params.location.latitude,
          params.location.longitude,
          params.location.elevation || 0,
        );

        const candidates: Array<{
          id: string;
          name: string;
          category: string;
          magnitude: number;
          az: number;
          alt: number;
        }> = sky.bodies
          .filter((b) => b.altitudeDeg > -2)
          .map((b) => ({
            id: b.id,
            name: b.name,
            category: b.category,
            magnitude: b.magnitude,
            az: b.azimuthDeg,
            alt: b.altitudeDeg,
          }));

        for (const st of BRIGHT_STARS) {
          const hor = Astronomy.Horizon(obsDate, observer, st.raHours, st.decDeg, 'normal');
          if (hor.altitude > 0) {
            candidates.push({
              id: st.id,
              name: st.name,
              category: 'Star',
              magnitude: st.mag,
              az: hor.azimuth,
              alt: hor.altitude,
            });
          }
        }

        const matchedObjects: PlateSolveMatchedObject[] = [];
        for (const c of candidates) {
          const dAzDeg = wrapDeltaDeg(c.az - params.centerAzDeg) * cosAltCenter;
          const dAltDeg = c.alt - params.centerAltDeg;
          if (Math.abs(dAzDeg) <= fovW * 0.48 && Math.abs(dAltDeg) <= fovH * 0.45) {
            const xPct = 50 + (dAzDeg / fovW) * 100;
            const yPct = 50 - (dAltDeg / fovH) * 100;
            matchedObjects.push({
              id: c.id,
              name: c.name,
              category: c.category,
              magnitude: c.magnitude,
              xPct: Math.round(xPct * 10) / 10,
              yPct: Math.round(yPct * 10) / 10,
            });
          }
        }

        matchedObjects.sort((a, b) => a.magnitude - b.magnitude);
        displayMatches = matchedObjects.slice(0, 10);
      }

      const raFormatted = formatRaHours(centerRaHours);
      const decFormatted = formatDecDeg(centerDecDeg);
      const starCount = Math.max(centroids.length, detectedPeaks.length);

      // Draw astrometric RA/Dec tangent coordinate grid
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      for (const frac of [0.25, 0.5, 0.75]) {
        ctx.beginPath();
        ctx.moveTo(w * frac, 12);
        ctx.lineTo(w * frac, h - 32);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(12, h * frac);
        ctx.lineTo(w - 12, h * frac);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Mark up to 18 brightest star peaks
      for (const star of (centroids.length ? centroids : detectedPeaks).slice(0, 18)) {
        ctx.strokeStyle = 'rgba(167, 139, 250, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(star.x, star.y, 7, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Mark matched catalog targets inside field cone
      for (const m of displayMatches) {
        const mx = (m.xPct / 100) * w;
        const my = (m.yPct / 100) * h;
        ctx.strokeStyle = solveMethod === 'blind-triangle' ? '#34d399' : '#22d3ee';
        ctx.lineWidth = 1.6;
        ctx.strokeRect(mx - 11, my - 11, 22, 22);

        const tag = `${m.name} (${m.magnitude.toFixed(1)}m)`;
        ctx.font = '600 11px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tag).width;
        const lx = Math.min(w - tw - 14, Math.max(8, mx + 15));
        const ly = Math.max(20, my - 4);
        ctx.fillStyle = 'rgba(6, 10, 24, 0.86)';
        ctx.fillRect(lx - 4, ly - 12, tw + 8, 16);
        ctx.fillStyle = solveMethod === 'blind-triangle' ? '#6ee7b7' : '#67e8f9';
        ctx.fillText(tag, lx, ly);
      }

      // Astrometric telemetry strip at bottom
      ctx.fillStyle = 'rgba(6, 10, 24, 0.88)';
      ctx.fillRect(0, h - 28, w, 28);
      ctx.fillStyle = solveMethod === 'blind-triangle' ? '#6ee7b7' : '#7dd3fc';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      const methodTag = solveMethod === 'blind-triangle' ? 'BLIND SOLVE' : 'AIM-ASSISTED EST.';
      ctx.fillText(
        `${methodTag} · RA ${raFormatted} · DEC ${decFormatted} · FOV ${fovW.toFixed(1)}° · ${starCount} STARS · ${displayMatches.length} MATCHES`,
        12,
        h - 10,
      );
      ctx.restore();

      resolve({
        annotatedDataUrl: canvas.toDataURL('image/jpeg', 0.9),
        solvedStarsCount: starCount,
        centerRaHours,
        centerDecDeg,
        raFormatted,
        decFormatted,
        matchedObjects: displayMatches,
        solveMethod,
        solvedFovDeg: fovW,
        rotationDeg,
        rmsErrorDeg,
      });
    };
    img.onerror = () => reject(new Error('Could not decode image for astrometric plate-solving.'));
    img.src = imageDataUrl;
  });
}

