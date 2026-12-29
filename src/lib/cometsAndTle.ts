// src/lib/cometsAndTle.ts
// Real SGP4 satellite pass prediction using satellite.js + live CelesTrak TLEs,
// plus real two-body heliocentric comet ephemeris solver from MPC orbital elements.
import * as Astronomy from 'astronomy-engine';
import {
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  gstime,
  propagate,
  radiansToDegrees,
  twoline2satrec,
  type SatRec,
} from 'satellite.js';
import type { ObserverLocation } from './astronomy.ts';
import type { PredictedSatellitePass } from './satellitesAndQuests.ts';

export interface TleRecord {
  noradId: number;
  name: string;
  line1: string;
  line2: string;
}

const BASE_MAG_BY_NORAD: Record<number, number> = {
  25544: -3.2,
  48274: -1.8,
  20580: 1.5,
  33591: 3.1,
  43013: 3.4,
};

/** Predict overhead passes over the next `hoursAhead` hours using real SGP4 propagation. */
export function predictSgp4Passes(
  tles: TleRecord[],
  loc: ObserverLocation,
  startDate = new Date(),
  hoursAhead = 48,
): PredictedSatellitePass[] {
  const observerGd = {
    longitude: degreesToRadians(loc.longitude),
    latitude: degreesToRadians(loc.latitude),
    height: (loc.elevation || 0) / 1000,
  };
  const astroObs = new Astronomy.Observer(loc.latitude, loc.longitude, loc.elevation || 0);
  const startMs = startDate.getTime();
  const stepMs = 60_000; // 1-minute scan
  const totalSteps = Math.min(3600, Math.round((hoursAhead * 3600_000) / stepMs));
  const passes: PredictedSatellitePass[] = [];

  for (const tle of tles) {
    let satrec: SatRec;
    try {
      satrec = twoline2satrec(tle.line1, tle.line2);
    } catch {
      continue;
    }

    let inPass = false;
    let aosMs = 0;
    let aosAz = 0;
    let maxEl = -90;
    let maxMs = 0;
    let maxAz = 0;
    let lastAz = 0;

    for (let i = 0; i <= totalSteps; i++) {
      const tMs = startMs + i * stepMs;
      const dt = new Date(tMs);
      const pv = propagate(satrec, dt);
      if (!pv || !pv.position || typeof pv.position === 'boolean') continue;
      const gmst = gstime(dt);
      const posEcf = eciToEcf(pv.position, gmst);
      const look = ecfToLookAngles(observerGd, posEcf);
      const elDeg = radiansToDegrees(look.elevation);
      const azDeg = ((radiansToDegrees(look.azimuth) % 360) + 360) % 360;

      if (elDeg >= 10) {
        if (!inPass) {
          inPass = true;
          aosMs = tMs;
          aosAz = azDeg;
          maxEl = elDeg;
          maxMs = tMs;
          maxAz = azDeg;
        } else if (elDeg > maxEl) {
          maxEl = elDeg;
          maxMs = tMs;
          maxAz = azDeg;
        }
        lastAz = azDeg;
      } else if (inPass) {
        inPass = false;
        const losMs = tMs;
        if (maxEl >= 12) {
          const midDate = new Date(maxMs);
          const aosDate = new Date(aosMs);
          const sunEq = Astronomy.Equator(Astronomy.Body.Sun, midDate, astroObs, true, true);
          const sunHor = Astronomy.Horizon(midDate, astroObs, sunEq.ra, sunEq.dec, 'normal');
          const darkEnough = sunHor.altitude <= -4;
          const baseMag = BASE_MAG_BY_NORAD[tle.noradId] ?? 2.8;
          const estMag = Math.round((baseMag + (90 - maxEl) * 0.025) * 10) / 10;
          const qualityLabel: PredictedSatellitePass['qualityLabel'] =
            darkEnough && maxEl >= 42 ? 'Brilliant' : maxEl >= 22 ? 'Good' : 'Low Horizon';
          const fmtShort = (d: Date) =>
            d.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });

          passes.push({
            id: `sgp4-${tle.noradId}-${aosMs}`,
            satId: `norad-${tle.noradId}`,
            satName: tle.name,
            noradId: tle.noradId,
            aosIso: aosDate.toISOString(),
            maxIso: midDate.toISOString(),
            losIso: new Date(losMs).toISOString(),
            aosLabel: fmtShort(aosDate),
            maxLabel: midDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            durationSec: Math.round((losMs - aosMs) / 1000),
            maxAltDeg: Math.round(maxEl),
            azStartDeg: Math.round(aosAz),
            azPeakDeg: Math.round(maxAz),
            azEndDeg: Math.round(lastAz),
            estMag,
            qualityLabel,
            minutesUntilStart: Math.max(0, Math.round((aosMs - startMs) / 60_000)),
          });
        }
      }
    }
  }

  passes.sort((a, b) => new Date(a.aosIso).getTime() - new Date(b.aosIso).getTime());
  return passes.slice(0, 24);
}

export interface CometElements {
  id: string;
  name: string;
  perihelionIso: string;
  q: number;
  e: number;
  argPeriDeg: number;
  nodeDeg: number;
  inclDeg: number;
  absMagH: number;
  slopeG: number;
}

export interface CometLiveState {
  id: string;
  name: string;
  raHours: number;
  decDeg: number;
  altitudeDeg: number;
  azimuthDeg: number;
  sunDistAu: number;
  earthDistAu: number;
  elongationDeg: number;
  estimatedMag: number;
  visibleNow: boolean;
  solarSafe: boolean;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const GAUSS_K = 0.01720209895; // Gaussian gravitational constant (rad/day)

/** Solve heliocentric position (x, y) in orbital plane for elliptical, parabolic, or hyperbolic orbit. */
function solveOrbitPlane(q: number, e: number, dtDays: number): { r: number; nu: number } {
  if (Math.abs(e - 1) < 1e-4) {
    // Barker's equation (parabolic)
    const W = (3 * GAUSS_K * dtDays) / Math.sqrt(2 * q * q * q);
    const y = Math.cbrt(W + Math.sqrt(W * W + 1));
    const D = y - 1 / y;
    const nu = 2 * Math.atan(D);
    const r = q * (1 + D * D);
    return { r, nu };
  }
  if (e < 1) {
    const a = q / (1 - e);
    const n = GAUSS_K / Math.sqrt(a * a * a);
    const M = ((n * dtDays + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    let E = M + e * Math.sin(M);
    for (let i = 0; i < 12; i++) {
      const f = E - e * Math.sin(E) - M;
      const fp = 1 - e * Math.cos(E);
      const dE = f / Math.max(1e-6, fp);
      E -= dE;
      if (Math.abs(dE) < 1e-7) break;
    }
    const r = a * (1 - e * Math.cos(E));
    const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E * 0.5), Math.sqrt(1 - e) * Math.cos(E * 0.5));
    return { r, nu };
  }
  // Hyperbolic (e > 1)
  const a = q / (e - 1);
  const n = GAUSS_K / Math.sqrt(a * a * a);
  const M = n * dtDays;
  let H = Math.asinh(M / e);
  for (let i = 0; i < 12; i++) {
    const f = e * Math.sinh(H) - H - M;
    const fp = e * Math.cosh(H) - 1;
    const dH = f / Math.max(1e-6, fp);
    H -= dH;
    if (Math.abs(dH) < 1e-7) break;
  }
  const r = a * (e * Math.cosh(H) - 1);
  const nu = 2 * Math.atan2(Math.sqrt(e + 1) * Math.sinh(H * 0.5), Math.sqrt(e - 1) * Math.cosh(H * 0.5));
  return { r, nu };
}

export function propagateComets(comets: CometElements[], loc: ObserverLocation, date = new Date()): CometLiveState[] {
  const obs = new Astronomy.Observer(loc.latitude, loc.longitude, loc.elevation || 0);
  const earthHelio = Astronomy.HelioVector(Astronomy.Body.Earth, date);
  const sunEq = Astronomy.Equator(Astronomy.Body.Sun, date, obs, true, true);
  const obliq = 23.439291 * DEG2RAD;
  const cosO = Math.cos(obliq);
  const sinO = Math.sin(obliq);

  const out: CometLiveState[] = [];
  for (const c of comets) {
    const tpMs = new Date(c.perihelionIso).getTime();
    if (!Number.isFinite(tpMs)) continue;
    const dtDays = (date.getTime() - tpMs) / 86_400_000;
    const { r, nu } = solveOrbitPlane(c.q, c.e, dtDays);
    if (!Number.isFinite(r) || r <= 0.01 || r > 40) continue;

    const u = nu + c.argPeriDeg * DEG2RAD;
    const node = c.nodeDeg * DEG2RAD;
    const inc = c.inclDeg * DEG2RAD;

    const xe = r * (Math.cos(node) * Math.cos(u) - Math.sin(node) * Math.sin(u) * Math.cos(inc));
    const ye = r * (Math.sin(node) * Math.cos(u) + Math.cos(node) * Math.sin(u) * Math.cos(inc));
    const ze = r * (Math.sin(u) * Math.sin(inc));

    // Rotate ecliptic J2000 -> equatorial J2000
    const xq = xe;
    const yq = ye * cosO - ze * sinO;
    const zq = ye * sinO + ze * cosO;

    const dx = xq - earthHelio.x;
    const dy = yq - earthHelio.y;
    const dz = zq - earthHelio.z;
    const delta = Math.hypot(dx, dy, dz);
    if (delta < 0.001) continue;

    const raHours = (((Math.atan2(dy, dx) * RAD2DEG) / 15) % 24 + 24) % 24;
    const decDeg = Math.asin(Math.max(-1, Math.min(1, dz / delta))) * RAD2DEG;
    const hor = Astronomy.Horizon(date, obs, raHours, decDeg, 'normal');

    const a1 = raHours * 15 * DEG2RAD;
    const d1 = decDeg * DEG2RAD;
    const a2 = sunEq.ra * 15 * DEG2RAD;
    const d2 = sunEq.dec * DEG2RAD;
    const elong = Math.acos(Math.max(-1, Math.min(1, Math.sin(d1) * Math.sin(d2) + Math.cos(d1) * Math.cos(d2) * Math.cos(a1 - a2)))) * RAD2DEG;

    const mag = c.absMagH + 5 * Math.log10(delta) + 2.5 * c.slopeG * Math.log10(r);
    if (!Number.isFinite(mag) || mag > 18.0) continue;

    out.push({
      id: c.id,
      name: c.name,
      raHours,
      decDeg,
      altitudeDeg: Math.round(hor.altitude * 10) / 10,
      azimuthDeg: Math.round(hor.azimuth),
      sunDistAu: Math.round(r * 100) / 100,
      earthDistAu: Math.round(delta * 100) / 100,
      elongationDeg: Math.round(elong),
      estimatedMag: Math.round(mag * 10) / 10,
      visibleNow: hor.altitude > 5 && elong > 15,
      solarSafe: elong >= 10,
    });
  }

  out.sort((a, b) => a.estimatedMag - b.estimatedMag);
  return out.slice(0, 12);
}
