// src/lib/blindPlateSolver.ts
// Real scale- and rotation-invariant geometric triangle plate solver (b/a, c/a invariants)
// indexed against ~120 bright J2000 catalog stars (mag <= 3.4) with 2D Kabsch similarity
// fitting and unique 1-to-1 inlier verification.
import { BRIGHT_STARS } from './astronomy.ts';
import { EXTRA_SOLVER_STARS } from './extendedCatalog.ts';

export interface SolverStarRef {
  name: string;
  raHours: number;
  decDeg: number;
  mag: number;
  ux: number;
  uy: number;
  uz: number;
}

export interface DetectedStarPoint {
  x: number;
  y: number;
  flux: number;
}

export interface BlindMatchedStar {
  name: string;
  raHours: number;
  decDeg: number;
  mag: number;
  xPct: number;
  yPct: number;
  residualPx: number;
}

export interface BlindSolveResult {
  centerRaHours: number;
  centerDecDeg: number;
  solvedFovDeg: number;
  rotationDeg: number;
  inliers: number;
  rmsErrorDeg: number;
  matchedStars: BlindMatchedStar[];
}

interface CatTriangle {
  i0: number; // opposite longest side a
  i1: number; // opposite middle side b
  i2: number; // opposite shortest side c
  aRad: number;
  r1: number; // b / a
  r2: number; // c / a
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const GRID_BINS = 56;
const MIN_R = 0.16;
const MAX_R = 0.992;

let cachedCatalog: SolverStarRef[] | null = null;
let cachedGrid: Map<number, CatTriangle[]> | null = null;

function raDecToUnit(raHours: number, decDeg: number): [number, number, number] {
  const a = raHours * 15 * DEG2RAD;
  const d = decDeg * DEG2RAD;
  const cd = Math.cos(d);
  return [cd * Math.cos(a), cd * Math.sin(a), Math.sin(d)];
}

function unitToRaDec(x: number, y: number, z: number): { raHours: number; decDeg: number } {
  const len = Math.max(1e-12, Math.hypot(x, y, z));
  const decDeg = Math.asin(Math.max(-1, Math.min(1, z / len))) * RAD2DEG;
  const raHours = (((Math.atan2(y, x) * RAD2DEG) / 15) % 24 + 24) % 24;
  return { raHours, decDeg };
}

function binIndex(r1: number, r2: number): [number, number] {
  const b1 = Math.max(0, Math.min(GRID_BINS - 1, Math.floor(((r1 - MIN_R) / (1 - MIN_R)) * GRID_BINS)));
  const b2 = Math.max(0, Math.min(GRID_BINS - 1, Math.floor(((r2 - MIN_R) / (1 - MIN_R)) * GRID_BINS)));
  return [b1, b2];
}

function getCatalogAndIndex(): { catalog: SolverStarRef[]; grid: Map<number, CatTriangle[]> } {
  if (cachedCatalog && cachedGrid) return { catalog: cachedCatalog, grid: cachedGrid };

  const raw: Array<{ name: string; raHours: number; decDeg: number; mag: number }> = [
    ...BRIGHT_STARS.map((s) => ({ name: s.name, raHours: s.raHours, decDeg: s.decDeg, mag: s.mag })),
    ...EXTRA_SOLVER_STARS,
  ];
  raw.sort((a, b) => a.mag - b.mag);

  // Deduplicate stars closer than 0.25°
  const catalog: SolverStarRef[] = [];
  for (const s of raw) {
    const [ux, uy, uz] = raDecToUnit(s.raHours, s.decDeg);
    const dup = catalog.some((c) => c.ux * ux + c.uy * uy + c.uz * uz > 0.99999);
    if (!dup) catalog.push({ ...s, ux, uy, uz });
  }

  const grid = new Map<number, CatTriangle[]>();
  const minSepCos = Math.cos(46 * DEG2RAD);
  const maxSepCos = Math.cos(1.2 * DEG2RAD);
  const n = catalog.length;

  for (let i = 0; i < n - 2; i++) {
    const si = catalog[i];
    for (let j = i + 1; j < n - 1; j++) {
      const sj = catalog[j];
      const dijCos = si.ux * sj.ux + si.uy * sj.uy + si.uz * sj.uz;
      if (dijCos < minSepCos || dijCos > maxSepCos) continue;
      for (let k = j + 1; k < n; k++) {
        const sk = catalog[k];
        const dikCos = si.ux * sk.ux + si.uy * sk.uy + si.uz * sk.uz;
        if (dikCos < minSepCos || dikCos > maxSepCos) continue;
        const djkCos = sj.ux * sk.ux + sj.uy * sk.uy + sj.uz * sk.uz;
        if (djkCos < minSepCos || djkCos > maxSepCos) continue;

        const djk = Math.acos(Math.max(-1, Math.min(1, djkCos))); // opposite i
        const dik = Math.acos(Math.max(-1, Math.min(1, dikCos))); // opposite j
        const dij = Math.acos(Math.max(-1, Math.min(1, dijCos))); // opposite k

        // Sort vertices so opposite sides satisfy a >= b >= c
        const pairs: Array<{ idx: number; opp: number }> = [
          { idx: i, opp: djk },
          { idx: j, opp: dik },
          { idx: k, opp: dij },
        ];
        pairs.sort((p, q) => q.opp - p.opp);
        const a = pairs[0].opp;
        const b = pairs[1].opp;
        const c = pairs[2].opp;
        const r1 = b / a;
        const r2 = c / a;
        if (r2 < MIN_R || r1 > MAX_R || r1 - r2 < 0.015) continue;
        // Reject near-collinear triangles via triangle inequality margin
        if (r1 + r2 < 1.04) continue;

        const [b1, b2] = binIndex(r1, r2);
        const key = b1 * GRID_BINS + b2;
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push({ i0: pairs[0].idx, i1: pairs[1].idx, i2: pairs[2].idx, aRad: a, r1, r2 });
      }
    }
  }

  cachedCatalog = catalog;
  cachedGrid = grid;
  return { catalog, grid };
}

/** Build tangent-plane basis at unit vector (cx, cy, cz): +u = West (right when looking out with North up), +v = North (up). */
function tangentBasis(cx: number, cy: number, cz: number) {
  const horiz = Math.hypot(cx, cy);
  let wx: number;
  let wy: number;
  let wz: number;
  if (horiz > 1e-6) {
    // East = (-cy, cx, 0)/horiz; West = (cy, -cx, 0)/horiz
    wx = cy / horiz;
    wy = -cx / horiz;
    wz = 0;
  } else {
    wx = 1;
    wy = 0;
    wz = 0;
  }
  // North = C x West = (cy*wz - cz*wy, cz*wx - cx*wz, cx*wy - cy*wx) — verify: at C=(1,0,0), W=(0,-1,0), C x W = (0,0,-1), so use W x C!
  const nx = wy * cz - wz * cy;
  const ny = wz * cx - wx * cz;
  const nz = wx * cy - wy * cx;
  const nLen = Math.max(1e-10, Math.hypot(nx, ny, nz));
  return {
    cx,
    cy,
    cz,
    wx,
    wy,
    wz,
    nx: nx / nLen,
    ny: ny / nLen,
    nz: nz / nLen,
  };
}

/** Extract clean, deduplicated, flux-weighted star centroids from an ImageData frame. */
export function extractStarCentroids(imageData: ImageData, maxStars = 36): DetectedStarPoint[] {
  const { width: w, height: h, data } = imageData;
  const n = w * h;
  if (w < 32 || h < 32) return [];

  const lum = new Float32Array(n);
  const sample: number[] = [];
  const stride = Math.max(1, Math.floor(n / 12000));
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const l = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
    lum[i] = l;
    if (i % stride === 0) sample.push(l);
  }
  sample.sort((a, b) => a - b);
  const med = sample[Math.floor(sample.length * 0.5)] ?? 20;
  const devs = sample.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
  const mad = Math.max(2.5, (devs[Math.floor(devs.length * 0.5)] ?? 2) * 1.4826);
  const thresh = Math.min(242, med + Math.max(28, 6.0 * mad));

  const rawPeaks: DetectedStarPoint[] = [];
  const margin = 6;
  for (let y = margin; y < h - margin; y += 2) {
    const row = y * w;
    for (let x = margin; x < w - margin; x += 2) {
      const c = lum[row + x];
      if (c < thresh) continue;
      if (
        c >= lum[row + x - 2] &&
        c >= lum[row + x + 2] &&
        c >= lum[row - 2 * w + x] &&
        c >= lum[row + 2 * w + x]
      ) {
        // Compute 7x7 flux-weighted centroid above local background
        let sumF = 0;
        let sumX = 0;
        let sumY = 0;
        const floor = med + 2.5 * mad;
        for (let dy = -3; dy <= 3; dy++) {
          const rIdx = (y + dy) * w;
          for (let dx = -3; dx <= 3; dx++) {
            const v = lum[rIdx + x + dx] - floor;
            if (v > 0) {
              sumF += v;
              sumX += (x + dx) * v;
              sumY += (y + dy) * v;
            }
          }
        }
        if (sumF > 0) {
          rawPeaks.push({ x: sumX / sumF, y: sumY / sumF, flux: sumF });
        }
      }
    }
  }

  rawPeaks.sort((a, b) => b.flux - a.flux);
  const minDistSq = Math.pow(Math.max(8, Math.min(w, h) * 0.015), 2);
  const kept: DetectedStarPoint[] = [];
  for (const p of rawPeaks) {
    if (kept.some((k) => (k.x - p.x) ** 2 + (k.y - p.y) ** 2 < minDistSq)) continue;
    kept.push(p);
    if (kept.length >= maxStars) break;
  }
  return kept;
}

/**
 * Attempt true blind star-pattern plate solving from detected pixel coordinates.
 * Returns null when fewer than enough consistent catalog stars match (never guesses).
 */
export function blindPlateSolve(
  stars: DetectedStarPoint[],
  width: number,
  height: number,
  options?: { minFovDeg?: number; maxFovDeg?: number },
): BlindSolveResult | null {
  if (stars.length < 4 || width < 32 || height < 32) return null;

  const { catalog, grid } = getCatalogAndIndex();
  const minFovDeg = options?.minFovDeg ?? 5;
  const maxFovDeg = options?.maxFovDeg ?? 115;

  const sorted = [...stars].sort((a, b) => b.flux - a.flux);
  // Deduplicate close detections
  const minDistSq = Math.pow(Math.max(7, Math.min(width, height) * 0.012), 2);
  const verifyStars: DetectedStarPoint[] = [];
  for (const s of sorted) {
    if (verifyStars.some((k) => (k.x - s.x) ** 2 + (k.y - s.y) ** 2 < minDistSq)) continue;
    verifyStars.push(s);
    if (verifyStars.length >= 28) break;
  }
  if (verifyStars.length < 4) return null;

  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const maxDim = Math.max(width, height);
  const diagPx = Math.hypot(width, height);
  const tolRatio = 0.016;
  const tolPx = Math.max(5.5, maxDim * 0.015);
  const tolPxSq = tolPx * tolPx;

  const imgPts = verifyStars.map((s) => ({
    ix: s.x - halfW,
    iy: -(s.y - halfH), // +up
    x: s.x,
    y: s.y,
  }));

  const K = Math.min(13, imgPts.length);
  const minSidePx = maxDim * 0.08;

  let bestScore = -1;
  let bestResult: BlindSolveResult | null = null;

  for (let i = 0; i < K - 2; i++) {
    for (let j = i + 1; j < K - 1; j++) {
      const dij = Math.hypot(imgPts[i].ix - imgPts[j].ix, imgPts[i].iy - imgPts[j].iy);
      if (dij < minSidePx * MIN_R) continue;
      for (let k = j + 1; k < K; k++) {
        const dik = Math.hypot(imgPts[i].ix - imgPts[k].ix, imgPts[i].iy - imgPts[k].iy);
        const djk = Math.hypot(imgPts[j].ix - imgPts[k].ix, imgPts[j].iy - imgPts[k].iy);

        const verts = [
          { idx: i, opp: djk },
          { idx: j, opp: dik },
          { idx: k, opp: dij },
        ];
        verts.sort((p, q) => q.opp - p.opp);
        const aPx = verts[0].opp;
        if (aPx < minSidePx) continue;
        const r1 = verts[1].opp / aPx;
        const r2 = verts[2].opp / aPx;
        if (r2 < MIN_R || r1 > MAX_R || r1 - r2 < 0.015 || r1 + r2 < 1.04) continue;

        const p0 = imgPts[verts[0].idx];
        const p1 = imgPts[verts[1].idx];
        const p2 = imgPts[verts[2].idx];
        const mxI = (p0.ix + p1.ix + p2.ix) / 3;
        const myI = (p0.iy + p1.iy + p2.iy) / 3;
        const dx0 = p0.ix - mxI;
        const dy0 = p0.iy - myI;
        const dx1 = p1.ix - mxI;
        const dy1 = p1.iy - myI;
        const dx2 = p2.ix - mxI;
        const dy2 = p2.iy - myI;
        const denomI = dx0 * dx0 + dy0 * dy0 + dx1 * dx1 + dy1 * dy1 + dx2 * dx2 + dy2 * dy2;
        if (denomI < 1) continue;

        const [cb1, cb2] = binIndex(r1, r2);
        for (let db1 = -1; db1 <= 1; db1++) {
          const nb1 = cb1 + db1;
          if (nb1 < 0 || nb1 >= GRID_BINS) continue;
          for (let db2 = -1; db2 <= 1; db2++) {
            const nb2 = cb2 + db2;
            if (nb2 < 0 || nb2 >= GRID_BINS) continue;
            const bucket = grid.get(nb1 * GRID_BINS + nb2);
            if (!bucket) continue;

            for (const tri of bucket) {
              if (Math.abs(tri.r1 - r1) > tolRatio || Math.abs(tri.r2 - r2) > tolRatio) continue;
              const estFovDeg = (tri.aRad / aPx) * width * RAD2DEG;
              if (estFovDeg < minFovDeg || estFovDeg > maxFovDeg) continue;

              const s0 = catalog[tri.i0];
              const s1 = catalog[tri.i1];
              const s2 = catalog[tri.i2];
              const sx = s0.ux + s1.ux + s2.ux;
              const sy = s0.uy + s1.uy + s2.uy;
              const sz = s0.uz + s1.uz + s2.uz;
              const sLen = Math.hypot(sx, sy, sz);
              if (sLen < 0.2) continue;
              const basis = tangentBasis(sx / sLen, sy / sLen, sz / sLen);

              const proj = (st: SolverStarRef): [number, number] | null => {
                const denom = st.ux * basis.cx + st.uy * basis.cy + st.uz * basis.cz;
                if (denom <= 0.18) return null;
                return [
                  (st.ux * basis.wx + st.uy * basis.wy + st.uz * basis.wz) / denom,
                  (st.ux * basis.nx + st.uy * basis.ny + st.uz * basis.nz) / denom,
                ];
              };
              const q0 = proj(s0);
              const q1 = proj(s1);
              const q2 = proj(s2);
              if (!q0 || !q1 || !q2) continue;

              const muS = (q0[0] + q1[0] + q2[0]) / 3;
              const mvS = (q0[1] + q1[1] + q2[1]) / 3;
              const du0 = q0[0] - muS;
              const dv0 = q0[1] - mvS;
              const du1 = q1[0] - muS;
              const dv1 = q1[1] - mvS;
              const du2 = q2[0] - muS;
              const dv2 = q2[1] - mvS;

              // Proper 2D similarity (image -> sky): u = a*ix - b*iy + tu, v = b*ix + a*iy + tv
              const aCoef = (dx0 * du0 + dy0 * dv0 + dx1 * du1 + dy1 * dv1 + dx2 * du2 + dy2 * dv2) / denomI;
              const bCoef = (dx0 * dv0 - dy0 * du0 + dx1 * dv1 - dy1 * du1 + dx2 * dv2 - dy2 * du2) / denomI;
              const scaleRadPx = Math.hypot(aCoef, bCoef);
              const scale2 = aCoef * aCoef + bCoef * bCoef;
              if (scale2 < 1e-12) continue;

              const tu = muS - (aCoef * mxI - bCoef * myI);
              const tv = mvS - (bCoef * mxI + aCoef * myI);

              // Fast 3-vertex residual check
              const invA = aCoef / scale2;
              const invB = bCoef / scale2;
              const err0Sq = (() => {
                const ru = q0[0] - tu;
                const rv = q0[1] - tv;
                const px = invA * ru + invB * rv;
                const py = -invB * ru + invA * rv;
                return (px - p0.ix) ** 2 + (py - p0.iy) ** 2;
              })();
              if (err0Sq > tolPxSq * 0.65) continue;
              const err1Sq = (() => {
                const ru = q1[0] - tu;
                const rv = q1[1] - tv;
                const px = invA * ru + invB * rv;
                const py = -invB * ru + invA * rv;
                return (px - p1.ix) ** 2 + (py - p1.iy) ** 2;
              })();
              if (err1Sq > tolPxSq * 0.65) continue;

              // Compute solved image center in 3D unit coordinates
              const cx3 = basis.cx + tu * basis.wx + tv * basis.nx;
              const cy3 = basis.cy + tu * basis.wy + tv * basis.ny;
              const cz3 = basis.cz + tu * basis.wz + tv * basis.nz;
              const c3Len = Math.hypot(cx3, cy3, cz3);
              const centerCosCut = Math.cos(Math.min(1.45, scaleRadPx * diagPx * 0.62));

              const usedImg = new Set<number>();
              const matched: BlindMatchedStar[] = [];
              let sumErrSq = 0;
              let inFrameCat = 0;

              for (const st of catalog) {
                if ((st.ux * cx3 + st.uy * cy3 + st.uz * cz3) / c3Len < centerCosCut) continue;
                const qp = proj(st);
                if (!qp) continue;
                const ru = qp[0] - tu;
                const rv = qp[1] - tv;
                const pixX = halfW + (invA * ru + invB * rv);
                const pixY = halfH - (-invB * ru + invA * rv);
                if (pixX < -tolPx || pixX > width + tolPx || pixY < -tolPx || pixY > height + tolPx) continue;
                inFrameCat++;

                let bestIdx = -1;
                let bestDSq = tolPxSq;
                for (let m = 0; m < imgPts.length; m++) {
                  if (usedImg.has(m)) continue;
                  const dSq = (imgPts[m].x - pixX) ** 2 + (imgPts[m].y - pixY) ** 2;
                  if (dSq < bestDSq) {
                    bestDSq = dSq;
                    bestIdx = m;
                  }
                }
                if (bestIdx >= 0) {
                  usedImg.add(bestIdx);
                  sumErrSq += bestDSq;
                  matched.push({
                    name: st.name,
                    raHours: st.raHours,
                    decDeg: st.decDeg,
                    mag: st.mag,
                    xPct: Math.round((pixX / width) * 1000) / 10,
                    yPct: Math.round((pixY / height) * 1000) / 10,
                    residualPx: Math.round(Math.sqrt(bestDSq) * 10) / 10,
                  });
                }
              }

              const inliers = matched.length;
              if (inliers < 4) continue;
              const rmsPx = Math.sqrt(sumErrSq / inliers);
              if (rmsPx > maxDim * 0.014) continue;

              // Poisson false-alarm probability (Astrometry.net style) for the extra (inliers - 3) matches
              const extra = inliers - 3;
              const effR = Math.min(tolPx, Math.max(2.6, rmsPx * 1.6));
              const pHit = (Math.PI * effR * effR) / (width * height);
              const lambda = Math.max(
                1e-7,
                Math.max(1, inFrameCat - 3) * Math.max(1, imgPts.length - 3) * pHit,
              );
              let logFact = 0;
              for (let fIdx = 2; fIdx <= extra; fIdx++) logFact += Math.log(fIdx);
              const log10P = (-lambda + extra * Math.log(lambda) - logFact) / Math.LN10;
              // Bonferroni penalty for the number of seed image triangles tested
              const triTrials = Math.max(1, (K * (K - 1) * (K - 2)) / 6);
              const minNegLog10P = inliers === 4 ? 4.8 + Math.log10(triTrials) : 4.2 + Math.log10(triTrials);
              if (-log10P < minNegLog10P) continue;
              if (inliers === 4 && (rmsPx > maxDim * 0.0025 || imgPts.length > 9 || inFrameCat > 8)) continue;

              const score = -log10P;
              if (score > bestScore) {
                bestScore = score;
                const { raHours, decDeg } = unitToRaDec(cx3, cy3, cz3);
                const solvedFovDeg = Math.round(2 * Math.atan(scaleRadPx * halfW) * RAD2DEG * 10) / 10;
                const rotationDeg = Math.round((((Math.atan2(bCoef, aCoef) * RAD2DEG) % 360) + 360) % 360 * 10) / 10;
                const rmsErrorDeg = Math.round(rmsPx * scaleRadPx * RAD2DEG * 100) / 100;
                matched.sort((x, y) => x.mag - y.mag);
                bestResult = {
                  centerRaHours: raHours,
                  centerDecDeg: decDeg,
                  solvedFovDeg,
                  rotationDeg,
                  inliers,
                  rmsErrorDeg,
                  matchedStars: matched,
                };
              }
            }
          }
        }
      }
    }
    const found = bestResult as BlindSolveResult | null;
    if (found && found.inliers >= 11 && found.rmsErrorDeg < 0.25) break;
  }

  return bestResult;
}
