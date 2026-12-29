// src/lib/framingMath.ts
// Real astrophotography framing, mosaic de-projection, 24h altitude & meridian transit curves,
// Jupiter Galilean moons projection, and lunar libration via astronomy-engine.
import * as Astronomy from 'astronomy-engine';
import type { ObserverLocation } from './astronomy.ts';
import { EXTENDED_DEEP_SKY_CATALOG } from './extendedCatalog.ts';

export interface SensorPreset {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
  pixelUm: number;
  note: string;
}

export const SENSOR_PRESETS: SensorPreset[] = [
  { id: 'phone-main', label: 'Smartphone 1/1.28"', widthMm: 9.8, heightMm: 7.3, pixelUm: 2.44, note: 'Typical 12 MP binned main sensor' },
  { id: 'imx462', label: 'IMX462 / Seestar S50', widthMm: 5.57, heightMm: 3.13, pixelUm: 2.9, note: '1920 × 1080 planetary / smart scope' },
  { id: 'imx662', label: 'IMX662 / Seestar S30', widthMm: 5.57, heightMm: 3.13, pixelUm: 2.9, note: 'High-sensitivity 1080p CMOS' },
  { id: 'imx585', label: 'IMX585 (1/1.2")', widthMm: 11.14, heightMm: 6.26, pixelUm: 2.9, note: '3840 × 2160 4K astro CMOS' },
  { id: 'imx533', label: 'IMX533 (1" Square)', widthMm: 11.31, heightMm: 11.31, pixelUm: 3.76, note: '3008 × 3008 cooled square DSO' },
  { id: 'mft', label: 'Micro 4/3 (IMX294)', widthMm: 19.1, heightMm: 13.0, pixelUm: 4.63, note: '4144 × 2822 mirrorless / astro' },
  { id: 'apsc', label: 'APS-C (IMX571)', widthMm: 23.5, heightMm: 15.7, pixelUm: 3.76, note: '6224 × 4168 DSLR / cooled CMOS' },
  { id: 'fullframe', label: 'Full Frame (IMX455)', widthMm: 36.0, heightMm: 24.0, pixelUm: 3.76, note: '9576 × 6388 widefield sensor' },
];

/** Real apparent angular sizes [majorArcmin, minorArcmin, paDeg] for famous Messier objects. */
export const ANGULAR_SIZE_ARCMIN: Record<string, [number, number, number]> = {
  m1: [6, 4, 135],
  m2: [16, 16, 0],
  m3: [18, 18, 0],
  m4: [36, 36, 0],
  m5: [23, 23, 0],
  m6: [25, 25, 0],
  m7: [80, 80, 0],
  m8: [90, 40, 100],
  m11: [14, 14, 0],
  m13: [20, 20, 0],
  m15: [18, 18, 0],
  m16: [35, 28, 30],
  m17: [20, 15, 120],
  m20: [28, 28, 0],
  m22: [32, 32, 0],
  m24: [120, 60, 25],
  m27: [8, 5.6, 125],
  m31: [178, 63, 35],
  m32: [8.7, 6.5, 170],
  m33: [70, 41, 23],
  m35: [28, 28, 0],
  m36: [12, 12, 0],
  m37: [24, 24, 0],
  m38: [21, 21, 0],
  m42: [85, 60, 15],
  m43: [20, 15, 0],
  m44: [95, 95, 0],
  m45: [110, 110, 0],
  m51: [11.2, 6.9, 170],
  m57: [1.4, 1.0, 72],
  m63: [12.6, 7.2, 105],
  m64: [10.0, 5.4, 115],
  m65: [9.8, 2.9, 173],
  m66: [9.1, 4.2, 173],
  m74: [10.5, 9.5, 25],
  m78: [8, 6, 45],
  m81: [26.9, 14.1, 157],
  m82: [11.2, 4.3, 65],
  m83: [12.9, 11.5, 45],
  m92: [14, 14, 0],
  m97: [3.4, 3.3, 0],
  m101: [28.8, 26.9, 0],
  m104: [8.7, 3.5, 89],
  m106: [18.6, 7.2, 150],
  m110: [21.9, 11.0, 165],
  moon: [31, 31, 0],
  sun: [32, 32, 0],
  jupiter: [0.72, 0.67, 0],
  saturn: [0.7, 0.3, 18],
  mars: [0.22, 0.22, 0],
  venus: [0.35, 0.35, 0],
  mercury: [0.12, 0.12, 0],
  uranus: [0.06, 0.06, 0],
  neptune: [0.04, 0.04, 0],
};

const EXTENDED_SIZE_MAP = new Map<string, [number, number, number]>(
  EXTENDED_DEEP_SKY_CATALOG.map((e) => [e.id.toLowerCase(), [e.majorArcmin, e.minorArcmin, 0]]),
);

export function getTargetAngularSizeArcmin(id: string): [number, number, number] {
  const key = id.toLowerCase();
  return ANGULAR_SIZE_ARCMIN[key] ?? EXTENDED_SIZE_MAP.get(key) ?? [10, 10, 0];
}

export interface OpticsFovResult {
  effectiveFocalMm: number;
  fRatio: number;
  fovWidthDeg: number;
  fovHeightDeg: number;
  fovWidthArcmin: number;
  fovHeightArcmin: number;
  imageScaleArcsecPx: number;
  dawesArcsec: number;
  rayleighArcsec: number;
  samplingLabel: 'Under-sampled' | 'Optimal (2–3" seeing)' | 'Slightly over-sampled' | 'Over-sampled';
  npfMaxSec: number;
  resolutionPx: string;
}

export function computeOpticsFov(params: {
  apertureMm: number;
  focalLengthMm: number;
  multiplier: number;
  sensorWidthMm: number;
  sensorHeightMm: number;
  pixelUm: number;
  declinationDeg?: number;
}): OpticsFovResult {
  const aperture = Math.max(10, params.apertureMm);
  const effFocal = Math.max(14, params.focalLengthMm * params.multiplier);
  const fRatio = effFocal / aperture;
  const fovWidthDeg = (2 * Math.atan(params.sensorWidthMm / (2 * effFocal)) * 180) / Math.PI;
  const fovHeightDeg = (2 * Math.atan(params.sensorHeightMm / (2 * effFocal)) * 180) / Math.PI;
  const imageScaleArcsecPx = (params.pixelUm / effFocal) * 206.265;
  const dawesArcsec = 116 / aperture;
  const rayleighArcsec = 138 / aperture;

  const samplingLabel =
    imageScaleArcsecPx > 2.2
      ? 'Under-sampled'
      : imageScaleArcsecPx >= 0.7
        ? 'Optimal (2–3" seeing)'
        : imageScaleArcsecPx >= 0.45
          ? 'Slightly over-sampled'
          : 'Over-sampled';

  // Simplified NPF rule for untracked stars: (35*N + 30*p) / (f * cos(dec))
  const cosDec = Math.max(0.25, Math.cos(((params.declinationDeg ?? 0) * Math.PI) / 180));
  const npfMaxSec = Math.max(0.2, Math.min(30, (35 * fRatio + 30 * params.pixelUm) / (effFocal * cosDec)));

  const pxW = Math.round((params.sensorWidthMm * 1000) / params.pixelUm);
  const pxH = Math.round((params.sensorHeightMm * 1000) / params.pixelUm);

  return {
    effectiveFocalMm: Math.round(effFocal),
    fRatio: Math.round(fRatio * 10) / 10,
    fovWidthDeg,
    fovHeightDeg,
    fovWidthArcmin: fovWidthDeg * 60,
    fovHeightArcmin: fovHeightDeg * 60,
    imageScaleArcsecPx: Math.round(imageScaleArcsecPx * 100) / 100,
    dawesArcsec: Math.round(dawesArcsec * 100) / 100,
    rayleighArcsec: Math.round(rayleighArcsec * 100) / 100,
    samplingLabel,
    npfMaxSec: Math.round(npfMaxSec * 10) / 10,
    resolutionPx: `${pxW.toLocaleString()} × ${pxH.toLocaleString()}`,
  };
}

export function formatAngleShort(deg: number): string {
  const arcmin = deg * 60;
  if (arcmin >= 90) return `${deg.toFixed(2)}°`;
  if (arcmin >= 2) return `${arcmin.toFixed(1)}'`;
  return `${(arcmin * 60).toFixed(0)}"`;
}

export interface AltitudePoint {
  timeMs: number;
  hoursFromStart: number;
  altDeg: number;
  azDeg: number;
  airmass: number | null;
  sunAltDeg: number;
  moonAltDeg: number;
  moonSepDeg: number;
}

export interface AltitudeCurveResult {
  points: AltitudePoint[];
  peakAltDeg: number;
  peakTimeMs: number;
  minAirmass: number | null;
  minMoonSepDeg: number;
  currentMoonSepDeg: number;
  riseTimeMs: number | null;
  setTimeMs: number | null;
  transitTimeMs: number | null;
  meridianFlipEtaMin: number | null;
  isCircumpolar: boolean;
  neverRises: boolean;
  darkHoursAbove30: number;
}

function angularSepDeg(ra1H: number, dec1D: number, ra2H: number, dec2D: number): number {
  const a1 = (ra1H * 15 * Math.PI) / 180;
  const d1 = (dec1D * Math.PI) / 180;
  const a2 = (ra2H * 15 * Math.PI) / 180;
  const d2 = (dec2D * Math.PI) / 180;
  const cos = Math.sin(d1) * Math.sin(d2) + Math.cos(d1) * Math.cos(d2) * Math.cos(a1 - a2);
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

function bodyEnumFromId(id: string): Astronomy.Body | null {
  switch (id.toLowerCase()) {
    case 'mercury': return Astronomy.Body.Mercury;
    case 'venus': return Astronomy.Body.Venus;
    case 'mars': return Astronomy.Body.Mars;
    case 'jupiter': return Astronomy.Body.Jupiter;
    case 'saturn': return Astronomy.Body.Saturn;
    case 'uranus': return Astronomy.Body.Uranus;
    case 'neptune': return Astronomy.Body.Neptune;
    case 'moon': return Astronomy.Body.Moon;
    default: return null;
  }
}

export function computeAltitudeCurve(
  id: string,
  raHours: number,
  decDeg: number,
  loc: ObserverLocation,
  startDate = new Date(),
): AltitudeCurveResult {
  const observer = new Astronomy.Observer(loc.latitude, loc.longitude, loc.elevation || 0);
  const body = bodyEnumFromId(id);
  const steps = 96; // 24 hours at 15-minute resolution
  const startMs = startDate.getTime();
  const points: AltitudePoint[] = [];

  let peakAlt = -90;
  let peakTimeMs = startMs;
  let minMoonSep = 180;
  let riseTimeMs: number | null = null;
  let setTimeMs: number | null = null;
  let darkSlotsAbove30 = 0;

  for (let i = 0; i <= steps; i++) {
    const tMs = startMs + i * 15 * 60_000;
    const dt = new Date(tMs);
    let curRa = raHours;
    let curDec = decDeg;
    if (body) {
      const eq = Astronomy.Equator(body, dt, observer, true, true);
      curRa = eq.ra;
      curDec = eq.dec;
    }
    const hor = Astronomy.Horizon(dt, observer, curRa, curDec, 'normal');
    const sunEq = Astronomy.Equator(Astronomy.Body.Sun, dt, observer, true, true);
    const sunHor = Astronomy.Horizon(dt, observer, sunEq.ra, sunEq.dec, 'normal');
    const moonEq = Astronomy.Equator(Astronomy.Body.Moon, dt, observer, true, true);
    const moonHor = Astronomy.Horizon(dt, observer, moonEq.ra, moonEq.dec, 'normal');

    const sep = angularSepDeg(curRa, curDec, moonEq.ra, moonEq.dec);
    const airmass =
      hor.altitude > 1
        ? Math.round((1 / (Math.sin((hor.altitude * Math.PI) / 180) + 0.50572 * Math.pow(hor.altitude + 6.07995, -1.6364))) * 100) / 100
        : null;

    if (hor.altitude > peakAlt) {
      peakAlt = hor.altitude;
      peakTimeMs = tMs;
    }
    if (sep < minMoonSep) minMoonSep = sep;
    if (sunHor.altitude <= -12 && hor.altitude >= 30) darkSlotsAbove30++;

    if (i > 0) {
      const prev = points[i - 1];
      if (riseTimeMs === null && prev.altDeg < 0 && hor.altitude >= 0) {
        const frac = -prev.altDeg / Math.max(1e-4, hor.altitude - prev.altDeg);
        riseTimeMs = prev.timeMs + frac * 15 * 60_000;
      }
      if (setTimeMs === null && prev.altDeg >= 0 && hor.altitude < 0) {
        const frac = prev.altDeg / Math.max(1e-4, prev.altDeg - hor.altitude);
        setTimeMs = prev.timeMs + frac * 15 * 60_000;
      }
    }

    points.push({
      timeMs: tMs,
      hoursFromStart: i * 0.25,
      altDeg: hor.altitude,
      azDeg: hor.azimuth,
      airmass,
      sunAltDeg: sunHor.altitude,
      moonAltDeg: moonHor.altitude,
      moonSepDeg: sep,
    });
  }

  const allAbove = points.every((p) => p.altDeg >= 0);
  const allBelow = points.every((p) => p.altDeg < 0);
  const transitTimeMs = peakAlt > -90 ? peakTimeMs : null;
  const meridianFlipEtaMin =
    transitTimeMs !== null && peakAlt > 5
      ? Math.round((transitTimeMs - startMs) / 60_000)
      : null;

  const minAirmass =
    peakAlt > 1
      ? Math.round((1 / (Math.sin((peakAlt * Math.PI) / 180) + 0.50572 * Math.pow(peakAlt + 6.07995, -1.6364))) * 100) / 100
      : null;

  return {
    points,
    peakAltDeg: Math.round(peakAlt * 10) / 10,
    peakTimeMs,
    minAirmass,
    minMoonSepDeg: Math.round(minMoonSep),
    currentMoonSepDeg: Math.round(points[0]?.moonSepDeg ?? 180),
    riseTimeMs,
    setTimeMs,
    transitTimeMs,
    meridianFlipEtaMin,
    isCircumpolar: allAbove,
    neverRises: allBelow,
    darkHoursAbove30: Math.round((darkSlotsAbove30 * 0.25) * 10) / 10,
  };
}

/** Gnomonic (tangent-plane) projection of (ra, dec) relative to center (ra0, dec0), returning arcminutes (+X East/left, +Y North/up). */
export function projectGnomonicArcmin(
  raHours: number,
  decDeg: number,
  ra0Hours: number,
  dec0Deg: number,
): { xArcmin: number; yArcmin: number; sepDeg: number } {
  const a = (raHours * 15 * Math.PI) / 180;
  const d = (decDeg * Math.PI) / 180;
  const a0 = (ra0Hours * 15 * Math.PI) / 180;
  const d0 = (dec0Deg * Math.PI) / 180;
  const da = a - a0;
  const cosC = Math.sin(d0) * Math.sin(d) + Math.cos(d0) * Math.cos(d) * Math.cos(da);
  const sepDeg = (Math.acos(Math.max(-1, Math.min(1, cosC))) * 180) / Math.PI;
  if (cosC <= 0.1) return { xArcmin: 1e6, yArcmin: 1e6, sepDeg };
  const xRad = (Math.cos(d) * Math.sin(da)) / cosC;
  const yRad = (Math.cos(d0) * Math.sin(d) - Math.sin(d0) * Math.cos(d) * Math.cos(da)) / cosC;
  const radToArcmin = (180 / Math.PI) * 60;
  return { xArcmin: xRad * radToArcmin, yArcmin: yRad * radToArcmin, sepDeg };
}

/** Inverse gnomonic de-projection from tangent-plane arcmin offsets back to (raHours, decDeg). */
function deprojectGnomonicArcmin(
  xArcmin: number,
  yArcmin: number,
  ra0Hours: number,
  dec0Deg: number,
): { raHours: number; decDeg: number } {
  const arcminToRad = Math.PI / (180 * 60);
  const x = xArcmin * arcminToRad;
  const y = yArcmin * arcminToRad;
  const rho = Math.hypot(x, y);
  if (rho < 1e-10) return { raHours: ((ra0Hours % 24) + 24) % 24, decDeg: dec0Deg };
  const c = Math.atan(rho);
  const a0 = (ra0Hours * 15 * Math.PI) / 180;
  const d0 = (dec0Deg * Math.PI) / 180;
  const sinD = Math.cos(c) * Math.sin(d0) + (y * Math.sin(c) * Math.cos(d0)) / rho;
  const dec = Math.asin(Math.max(-1, Math.min(1, sinD)));
  const ra = a0 + Math.atan2(x * Math.sin(c), rho * Math.cos(d0) * Math.cos(c) - y * Math.sin(d0) * Math.sin(c));
  const raH = (((ra * 180) / Math.PI / 15) % 24 + 24) % 24;
  return { raHours: raH, decDeg: (dec * 180) / Math.PI };
}

export interface MosaicPanel {
  index: number;
  label: string;
  row: number;
  col: number;
  cxArcmin: number;
  cyArcmin: number;
  widthArcmin: number;
  heightArcmin: number;
  rotationDeg: number;
  raHours: number;
  decDeg: number;
}

export function computeMosaicPanels(params: {
  centerRaHours: number;
  centerDecDeg: number;
  fovWidthArcmin: number;
  fovHeightArcmin: number;
  rows: number;
  cols: number;
  overlapPct: number;
  rotationDeg: number;
}): MosaicPanel[] {
  const { centerRaHours, centerDecDeg, fovWidthArcmin, fovHeightArcmin, rows, cols, overlapPct, rotationDeg } = params;
  const stepX = fovWidthArcmin * (1 - overlapPct / 100);
  const stepY = fovHeightArcmin * (1 - overlapPct / 100);
  const rot = (rotationDeg * Math.PI) / 180;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const panels: MosaicPanel[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const lx = (c - (cols - 1) * 0.5) * stepX;
      const ly = ((rows - 1) * 0.5 - r) * stepY;
      const cxArcmin = lx * cosR - ly * sinR;
      const cyArcmin = lx * sinR + ly * cosR;
      const { raHours, decDeg } = deprojectGnomonicArcmin(cxArcmin, cyArcmin, centerRaHours, centerDecDeg);
      panels.push({
        index: panels.length + 1,
        label: rows === 1 && cols === 1 ? 'Single Frame' : `Panel R${r + 1}C${c + 1}`,
        row: r,
        col: c,
        cxArcmin,
        cyArcmin,
        widthArcmin: fovWidthArcmin,
        heightArcmin: fovHeightArcmin,
        rotationDeg,
        raHours,
        decDeg,
      });
    }
  }
  return panels;
}

export interface GalileanMoonPos {
  id: 'io' | 'europa' | 'ganymede' | 'callisto';
  name: string;
  code: string;
  color: string;
  xRj: number;
  yRj: number;
  zRj: number;
  sepArcsec: number;
  inFront: boolean;
  behind: boolean;
  eventLabel: string;
}

export interface JupiterSystemSnapshot {
  jupiterDiamArcsec: number;
  earthDistAu: number;
  moons: GalileanMoonPos[];
}

const AU_KM = 149_597_870.7;
const JUPITER_RADIUS_KM = 71_492;

/** Real Galilean moon projection in Jovian radii along Jupiter's apparent equatorial sky plane. */
export function computeGalileanMoons(date: Date): JupiterSystemSnapshot {
  const jupVec = Astronomy.GeoVector(Astronomy.Body.Jupiter, date, true);
  const distAu = Math.hypot(jupVec.x, jupVec.y, jupVec.z);
  const jupRadiusArcsec = ((JUPITER_RADIUS_KM / (distAu * AU_KM)) * 180 * 3600) / Math.PI;

  // Orthonormal sky basis from Earth toward Jupiter (line-of-sight L, East E, North N) in J2000 eq frame
  const lx = jupVec.x / distAu;
  const ly = jupVec.y / distAu;
  const lz = jupVec.z / distAu;
  const eLen = Math.max(1e-8, Math.hypot(-ly, lx));
  const ex = -ly / eLen;
  const ey = lx / eLen;
  const ez = 0;
  // N = L x E (Wait: let's keep standard right-handed N = E x (-L) = (-lx*lz, -ly*lz, lx^2+ly^2))
  const nx = -lx * lz / eLen;
  const ny = -ly * lz / eLen;
  const nz = (lx * lx + ly * ly) / eLen;

  const jm = Astronomy.JupiterMoons(date);
  const specs: Array<{ id: GalileanMoonPos['id']; name: string; code: string; color: string }> = [
    { id: 'io', name: 'Io', code: 'I', color: '#fde047' },
    { id: 'europa', name: 'Europa', code: 'E', color: '#e2e8f0' },
    { id: 'ganymede', name: 'Ganymede', code: 'G', color: '#fdba74' },
    { id: 'callisto', name: 'Callisto', code: 'C', color: '#cbd5e1' },
  ];

  const moons: GalileanMoonPos[] = specs.map((s) => {
    const v = jm[s.id];
    const xKm = (v.x * ex + v.y * ey + v.z * ez) * AU_KM;
    const yKm = (v.x * nx + v.y * ny + v.z * nz) * AU_KM;
    const zKm = (v.x * lx + v.y * ly + v.z * lz) * AU_KM; // negative = closer to Earth (in front)
    const xRj = xKm / JUPITER_RADIUS_KM;
    const yRj = yKm / JUPITER_RADIUS_KM;
    const zRj = zKm / JUPITER_RADIUS_KM;
    const radialRj = Math.hypot(xRj, yRj);
    const inFront = radialRj < 1.0 && zRj < 0;
    const behind = radialRj < 1.0 && zRj > 0;
    const eventLabel = inFront
      ? 'Transit (in front)'
      : behind
        ? 'Occultation (behind)'
        : `${xRj >= 0 ? 'E' : 'W'} ${Math.abs(xRj).toFixed(1)} Rj`;
    return {
      ...s,
      xRj: Math.round(xRj * 100) / 100,
      yRj: Math.round(yRj * 100) / 100,
      zRj: Math.round(zRj * 100) / 100,
      sepArcsec: Math.round(radialRj * jupRadiusArcsec),
      inFront,
      behind,
      eventLabel,
    };
  });

  return {
    jupiterDiamArcsec: Math.round(jupRadiusArcsec * 2 * 10) / 10,
    earthDistAu: Math.round(distAu * 1000) / 1000,
    moons,
  };
}

export interface LunarLibrationSnapshot {
  subEarthLatDeg: number;
  subEarthLonDeg: number;
  distKm: number;
  diamArcmin: number;
  limbHint: string;
}

export function computeLunarLibration(date: Date): LunarLibrationSnapshot {
  const lib = Astronomy.Libration(date);
  const lat = Math.round(lib.elat * 10) / 10;
  const lon = Math.round(lib.elon * 10) / 10;
  const ns = lat >= 1 ? 'North' : lat <= -1 ? 'South' : '';
  const ew = lon >= 1 ? 'East' : lon <= -1 ? 'West' : '';
  const limbHint =
    ns || ew
      ? `${[ns, ew].filter(Boolean).join('-')} limb tilted toward Earth`
      : 'Nearly centered near-side face';
  return {
    subEarthLatDeg: lat,
    subEarthLonDeg: lon,
    distKm: Math.round(lib.dist_km),
    diamArcmin: Math.round(lib.diam_deg * 60 * 10) / 10,
    limbHint,
  };
}
