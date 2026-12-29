// src/lib/astronomy.ts
import * as Astronomy from 'astronomy-engine';
import {
  computeOpticsRequirement,
  METEOR_SHOWER_CATALOG,
  NASA_DSO_REFERENCE_SPECS,
  NASA_PLANETARY_FACT_SHEETS,
  NOTABLE_NASA_ASTEROIDS,
  type MeteorShowerSpec,
  type NasaDsoReferenceSpec,
  type NasaPlanetFactSheet,
  type NotableAsteroidSpec,
  type OpticsRequirement,
} from './nasaData.ts';
import { MESSIER_110_CATALOG } from './messierCatalog.ts';
import { EXTENDED_DEEP_SKY_CATALOG } from './extendedCatalog.ts';

export interface ObserverLocation {
  label: string;
  city: string;
  country: string;
  latitude: number;
  longitude: number;
  elevation: number;
  accuracyMeters?: number;
  timezone?: string;
  authorizedByUser: boolean;
  source: 'browser-gps' | 'search' | 'globe-preset' | 'manual';
}

export interface WeatherSnapshot {
  live: boolean;
  source: string;
  timezone: string;
  temperatureC: number | null;
  humidityPct: number | null;
  rainProbPct: number | null;
  cloudCoverPct: number | null;
  windKmh: number | null;
  jetStreamKmh?: number | null;
  visibilityMeters: number | null;
  conditionLabel: string;
  hourly: Array<{
    timeIso: string;
    hourLabel: string;
    cloudCoverPct: number;
    cloudLowPct: number;
    cloudMidPct: number;
    cloudHighPct: number;
    humidityPct: number;
    rainProbPct: number;
    tempC: number;
    visibilityMeters: number;
    jetStreamKmh?: number | null;
  }>;
}

export interface CelestialBodyState {
  id: string;
  name: string;
  category: 'Planet' | 'Moon' | 'Star' | 'Galaxy' | 'Nebula' | 'Cluster';
  raHours: number;
  decDeg: number;
  altitudeDeg: number;
  azimuthDeg: number;
  magnitude: number;
  constellation: string;
  distanceLabel: string;
  summary: string;
  image?: string;
  visibleNow: boolean;
  objectVisibilityPct: number;
  airmass: number | null;
  earthDistAu: number | null;
  elongationDeg: number | null;
  optics: OpticsRequirement;
  nasaFact: NasaPlanetFactSheet | NasaDsoReferenceSpec | null;
}

export interface HourlyVisibilityPoint {
  timeIso: string;
  hourLabel: string;
  skyClarityPct: number;
  bestObjectVisibilityPct: number;
  cloudCoverPct: number;
  moonIlluminationPct: number;
  moonAltitudeDeg: number;
  sunAltitudeDeg: number;
  isAstronomicalDarkness: boolean;
  isNauticalTwilight: boolean;
  bestTargetName: string;
}

export interface AstronomicalEventItem {
  id: string;
  title: string;
  category: 'Meteor Shower' | 'Moon Phase' | 'Eclipse' | 'Planetary' | 'Deep Sky' | 'ISS Pass';
  globalUtcIso: string;
  localDateLabel: string;
  localTimeLabel: string;
  localVisibilityLabel: string;
  localAltitudeDeg: number | null;
  observingNotes: string;
  summary: string;
}

export function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function weatherCodeToLabel(code: number | undefined): string {
  if (code === undefined) return 'Unavailable';
  if (code === 0) return 'Clear Sky';
  if (code === 1) return 'Mainly Clear';
  if (code === 2) return 'Partly Cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Fog / Mist';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code >= 61 && code <= 67) return 'Rain';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Variable Sky';
}

export function getMoonDetails(date: Date, observer: Astronomy.Observer) {
  const illum = Astronomy.Illumination(Astronomy.Body.Moon, date);
  const phaseAngle = Astronomy.MoonPhase(date);
  const illuminationPct = Math.round(illum.phase_fraction * 100);
  const eq = Astronomy.Equator(Astronomy.Body.Moon, date, observer, true, true);
  const hor = Astronomy.Horizon(date, observer, eq.ra, eq.dec, 'normal');

  let phaseName = 'New Moon';
  if (phaseAngle >= 22.5 && phaseAngle < 67.5) phaseName = 'Waxing Crescent';
  else if (phaseAngle >= 67.5 && phaseAngle < 112.5) phaseName = 'First Quarter';
  else if (phaseAngle >= 112.5 && phaseAngle < 157.5) phaseName = 'Waxing Gibbous';
  else if (phaseAngle >= 157.5 && phaseAngle < 202.5) phaseName = 'Full Moon';
  else if (phaseAngle >= 202.5 && phaseAngle < 247.5) phaseName = 'Waning Gibbous';
  else if (phaseAngle >= 247.5 && phaseAngle < 292.5) phaseName = 'Last Quarter';
  else if (phaseAngle >= 292.5 && phaseAngle < 337.5) phaseName = 'Waning Crescent';

  return {
    phaseName,
    phaseAngleDeg: Math.round(phaseAngle),
    illuminationPct,
    altitudeDeg: Math.round(hor.altitude * 10) / 10,
    azimuthDeg: Math.round(hor.azimuth * 10) / 10,
  };
}

export function getTwilightSchedule(date: Date, observer: Astronomy.Observer) {
  const startOfDay = new Date(date);
  startOfDay.setHours(12, 0, 0, 0);
  const sunset = Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, -1, startOfDay, 1);
  const sunrise = Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, +1, startOfDay, 1);
  const astroDusk = Astronomy.SearchAltitude(Astronomy.Body.Sun, observer, -1, startOfDay, 1, -18);
  const astroDawn = Astronomy.SearchAltitude(Astronomy.Body.Sun, observer, +1, startOfDay, 1, -18);

  const fmt = (t: Astronomy.AstroTime | null) =>
    t ? t.date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Polar / N/A';

  return {
    sunsetLabel: fmt(sunset),
    sunriseLabel: fmt(sunrise),
    astroDuskLabel: fmt(astroDusk),
    astroDawnLabel: fmt(astroDawn),
    astroDuskDate: astroDusk?.date ?? null,
    astroDawnDate: astroDawn?.date ?? null,
  };
}

export interface CatalogObject {
  id: string;
  mNum?: number;
  ngc?: string;
  objectType?: string;
  angularSize?: string;
  name: string;
  category: 'Star' | 'Galaxy' | 'Nebula' | 'Cluster';
  raHours: number;
  decDeg: number;
  magnitude: number;
  constellation: string;
  distanceLabel: string;
  summary: string;
  image?: string;
}

export const DEEP_SKY_CATALOG: CatalogObject[] = [
  ...MESSIER_110_CATALOG.map((m) => ({
    id: m.id,
    mNum: m.mNum,
    ngc: m.ngc,
    objectType: m.objectType,
    angularSize: m.angularSize,
    name: m.name,
    category: m.category,
    raHours: m.raHours,
    decDeg: m.decDeg,
    magnitude: m.magnitude,
    constellation: m.constellation,
    distanceLabel: m.distanceLabel,
    summary: m.summary,
    image: m.image,
  })),
  ...EXTENDED_DEEP_SKY_CATALOG.map((e) => ({
    id: e.id,
    mNum: e.mNum,
    ngc: e.ngc,
    objectType: e.objectType,
    angularSize: e.angularSize,
    name: e.name,
    category: e.category,
    raHours: e.raHours,
    decDeg: e.decDeg,
    magnitude: e.magnitude,
    constellation: e.constellation,
    distanceLabel: e.distanceLabel,
    summary: e.summary,
  })),
];

export interface StarEntry {
  id: string;
  name: string;
  raHours: number;
  decDeg: number;
  mag: number;
  spectral: string;
  constellation: string;
  color: string;
}

export const BRIGHT_STARS: StarEntry[] = [
  { id: 'polaris', name: 'Polaris', raHours: 2.53, decDeg: 89.26, mag: 1.98, spectral: 'F7Ib', constellation: 'Ursa Minor', color: '#fef3c7' },
  { id: 'sirius', name: 'Sirius', raHours: 6.752, decDeg: -16.71, mag: -1.46, spectral: 'A1V', constellation: 'Canis Major', color: '#e0f2fe' },
  { id: 'canopus', name: 'Canopus', raHours: 6.399, decDeg: -52.69, mag: -0.74, spectral: 'A9II', constellation: 'Carina', color: '#fef9c3' },
  { id: 'arcturus', name: 'Arcturus', raHours: 14.261, decDeg: 19.18, mag: -0.05, spectral: 'K1.5III', constellation: 'Bootes', color: '#fed7aa' },
  { id: 'vega', name: 'Vega', raHours: 18.615, decDeg: 38.78, mag: 0.03, spectral: 'A0Va', constellation: 'Lyra', color: '#dbeafe' },
  { id: 'capella', name: 'Capella', raHours: 5.278, decDeg: 45.99, mag: 0.08, spectral: 'G8III', constellation: 'Auriga', color: '#fef08a' },
  { id: 'rigel', name: 'Rigel', raHours: 5.242, decDeg: -8.2, mag: 0.13, spectral: 'B8Ia', constellation: 'Orion', color: '#bfdbfe' },
  { id: 'procyon', name: 'Procyon', raHours: 7.655, decDeg: 5.22, mag: 0.34, spectral: 'F5IV', constellation: 'Canis Minor', color: '#fef3c7' },
  { id: 'betelgeuse', name: 'Betelgeuse', raHours: 5.919, decDeg: 7.41, mag: 0.42, spectral: 'M1-2Ia', constellation: 'Orion', color: '#fdba74' },
  { id: 'altair', name: 'Altair', raHours: 19.846, decDeg: 8.87, mag: 0.76, spectral: 'A7V', constellation: 'Aquila', color: '#e0f2fe' },
  { id: 'aldebaran', name: 'Aldebaran', raHours: 4.598, decDeg: 16.51, mag: 0.86, spectral: 'K5III', constellation: 'Taurus', color: '#fdba74' },
  { id: 'antares', name: 'Antares', raHours: 16.49, decDeg: -26.43, mag: 0.96, spectral: 'M1.5Iab', constellation: 'Scorpius', color: '#fca5a5' },
  { id: 'spica', name: 'Spica', raHours: 13.42, decDeg: -11.16, mag: 0.97, spectral: 'B1III', constellation: 'Virgo', color: '#bfdbfe' },
  { id: 'pollux', name: 'Pollux', raHours: 7.755, decDeg: 28.03, mag: 1.14, spectral: 'K0III', constellation: 'Gemini', color: '#fed7aa' },
  { id: 'fomalhaut', name: 'Fomalhaut', raHours: 22.961, decDeg: -29.62, mag: 1.16, spectral: 'A3V', constellation: 'Piscis Austrinus', color: '#e0f2fe' },
  { id: 'deneb', name: 'Deneb', raHours: 20.69, decDeg: 45.28, mag: 1.25, spectral: 'A2Ia', constellation: 'Cygnus', color: '#e0f2fe' },
  { id: 'regulus', name: 'Regulus', raHours: 10.139, decDeg: 11.97, mag: 1.35, spectral: 'B8IVn', constellation: 'Leo', color: '#bfdbfe' },
  { id: 'castor', name: 'Castor', raHours: 7.576, decDeg: 31.89, mag: 1.58, spectral: 'A1V', constellation: 'Gemini', color: '#e0f2fe' },
  { id: 'bellatrix', name: 'Bellatrix', raHours: 5.419, decDeg: 6.35, mag: 1.64, spectral: 'B2III', constellation: 'Orion', color: '#bfdbfe' },
  { id: 'alnilam', name: 'Alnilam', raHours: 5.603, decDeg: -1.2, mag: 1.69, spectral: 'B0Ia', constellation: 'Orion', color: '#bfdbfe' },
  { id: 'alnitak', name: 'Alnitak', raHours: 5.679, decDeg: -1.94, mag: 1.77, spectral: 'O9.7Ib', constellation: 'Orion', color: '#93c5fd' },
  { id: 'mintaka', name: 'Mintaka', raHours: 5.533, decDeg: -0.3, mag: 2.23, spectral: 'O9.5II', constellation: 'Orion', color: '#93c5fd' },
  { id: 'saiph', name: 'Saiph', raHours: 5.796, decDeg: -9.67, mag: 2.09, spectral: 'B0.5Ia', constellation: 'Orion', color: '#bfdbfe' },
  { id: 'dubhe', name: 'Dubhe', raHours: 11.062, decDeg: 61.75, mag: 1.79, spectral: 'K0III', constellation: 'Ursa Major', color: '#fde68a' },
  { id: 'merak', name: 'Merak', raHours: 11.03, decDeg: 56.38, mag: 2.37, spectral: 'A1V', constellation: 'Ursa Major', color: '#e0f2fe' },
  { id: 'phecda', name: 'Phecda', raHours: 11.897, decDeg: 53.69, mag: 2.44, spectral: 'A0Ve', constellation: 'Ursa Major', color: '#e0f2fe' },
  { id: 'megrez', name: 'Megrez', raHours: 12.257, decDeg: 57.03, mag: 3.31, spectral: 'A3V', constellation: 'Ursa Major', color: '#e0f2fe' },
  { id: 'alioth', name: 'Alioth', raHours: 12.9, decDeg: 55.96, mag: 1.77, spectral: 'A1III', constellation: 'Ursa Major', color: '#e0f2fe' },
  { id: 'mizar', name: 'Mizar', raHours: 13.398, decDeg: 54.93, mag: 2.23, spectral: 'A2Vp', constellation: 'Ursa Major', color: '#e0f2fe' },
  { id: 'alkaid', name: 'Alkaid', raHours: 13.792, decDeg: 49.31, mag: 1.86, spectral: 'B3V', constellation: 'Ursa Major', color: '#bfdbfe' },
  { id: 'schedar', name: 'Schedar', raHours: 0.675, decDeg: 56.54, mag: 2.23, spectral: 'K0IIIa', constellation: 'Cassiopeia', color: '#fed7aa' },
  { id: 'caph', name: 'Caph', raHours: 0.153, decDeg: 59.15, mag: 2.27, spectral: 'F2III', constellation: 'Cassiopeia', color: '#fef3c7' },
  { id: 'navi', name: 'Gamma Cas', raHours: 0.945, decDeg: 60.72, mag: 2.47, spectral: 'B0IVe', constellation: 'Cassiopeia', color: '#bfdbfe' },
  { id: 'ruchbah', name: 'Ruchbah', raHours: 1.43, decDeg: 60.24, mag: 2.68, spectral: 'A5V', constellation: 'Cassiopeia', color: '#e0f2fe' },
  { id: 'segin', name: 'Segin', raHours: 1.906, decDeg: 63.67, mag: 3.37, spectral: 'B3III', constellation: 'Cassiopeia', color: '#bfdbfe' },
  { id: 'alpheratz', name: 'Alpheratz', raHours: 0.139, decDeg: 29.09, mag: 2.06, spectral: 'B8IVp', constellation: 'Andromeda', color: '#bfdbfe' },
  { id: 'mirach', name: 'Mirach', raHours: 1.162, decDeg: 35.62, mag: 2.05, spectral: 'M0III', constellation: 'Andromeda', color: '#fdba74' },
  { id: 'almach', name: 'Almach', raHours: 2.065, decDeg: 42.33, mag: 2.1, spectral: 'K3IIb', constellation: 'Andromeda', color: '#fed7aa' },
];

export const CONSTELLATION_LINES: Array<{ name: string; pairs: Array<[string, string]> }> = [
  {
    name: 'Orion',
    pairs: [
      ['betelgeuse', 'bellatrix'],
      ['betelgeuse', 'alnitak'],
      ['bellatrix', 'mintaka'],
      ['mintaka', 'alnilam'],
      ['alnilam', 'alnitak'],
      ['mintaka', 'rigel'],
      ['alnitak', 'saiph'],
      ['rigel', 'saiph'],
    ],
  },
  {
    name: 'Ursa Major',
    pairs: [
      ['dubhe', 'merak'],
      ['merak', 'phecda'],
      ['phecda', 'megrez'],
      ['megrez', 'dubhe'],
      ['megrez', 'alioth'],
      ['alioth', 'mizar'],
      ['mizar', 'alkaid'],
    ],
  },
  {
    name: 'Cassiopeia',
    pairs: [
      ['caph', 'schedar'],
      ['schedar', 'navi'],
      ['navi', 'ruchbah'],
      ['ruchbah', 'segin'],
    ],
  },
  {
    name: 'Andromeda',
    pairs: [
      ['alpheratz', 'mirach'],
      ['mirach', 'almach'],
    ],
  },
  {
    name: 'Summer Triangle',
    pairs: [
      ['vega', 'deneb'],
      ['deneb', 'altair'],
      ['altair', 'vega'],
    ],
  },
];

const PLANET_META: Array<{
  body: Astronomy.Body;
  id: string;
  name: string;
  distanceLabel: string;
  summary: string;
  image?: string;
}> = [
  {
    body: Astronomy.Body.Moon,
    id: 'moon',
    name: 'The Moon',
    distanceLabel: '384,400 km',
    summary: 'Earth’s natural satellite; crater rims along the shadow terminator offer sharp telescopic relief.',
    image: '/assets/planets/moon.jpg',
  },
  {
    body: Astronomy.Body.Mercury,
    id: 'mercury',
    name: 'Mercury',
    distanceLabel: '0.39 AU orbit',
    summary: 'Innermost rocky planet visible low near twilight horizons at greatest elongation.',
    image: '/assets/planets/mercury.jpg',
  },
  {
    body: Astronomy.Body.Venus,
    id: 'venus',
    name: 'Venus',
    distanceLabel: '0.72 AU orbit',
    summary: 'Brightest planet in Earth’s sky, shrouded in reflective sulfuric-acid cloud decks.',
    image: '/assets/planets/venus.jpg',
  },
  {
    body: Astronomy.Body.Mars,
    id: 'mars',
    name: 'Mars',
    distanceLabel: '1.52 AU orbit',
    summary: 'Iron-oxide desert world showing polar ice caps and dark basaltic plains near opposition.',
    image: '/assets/planets/mars.jpg',
  },
  {
    body: Astronomy.Body.Jupiter,
    id: 'jupiter',
    name: 'Jupiter',
    distanceLabel: '5.20 AU orbit',
    summary: 'Gas giant featuring equatorial cloud belts, the Great Red Spot, and four bright Galilean moons.',
    image: '/assets/planets/jupiter.jpg',
  },
  {
    body: Astronomy.Body.Saturn,
    id: 'saturn',
    name: 'Saturn',
    distanceLabel: '9.58 AU orbit',
    summary: 'Ringed gas giant whose icy rings and moon Titan are unmistakable even in small telescopes.',
    image: '/assets/planets/saturn.jpg',
  },
  {
    body: Astronomy.Body.Uranus,
    id: 'uranus',
    name: 'Uranus',
    distanceLabel: '19.2 AU orbit',
    summary: 'Cyan methane-rich ice giant tilted 98° onto its orbital plane; faint binocular target.',
    image: '/assets/planets/uranus.jpg',
  },
  {
    body: Astronomy.Body.Neptune,
    id: 'neptune',
    name: 'Neptune',
    distanceLabel: '30.1 AU orbit',
    summary: 'Distant deep-azure ice giant requiring binoculars or telescope and a finder chart.',
    image: '/assets/planets/neptune.jpg',
  },
];

export function computeAirmass(altitudeDeg: number): number | null {
  if (altitudeDeg <= 1) return null;
  const rad = (altitudeDeg * Math.PI) / 180;
  const am = 1 / (Math.sin(rad) + 0.50572 * Math.pow(altitudeDeg + 6.07995, -1.6364));
  return Math.round(am * 100) / 100;
}

export function computeSkyClarityPct(params: {
  cloudCoverPct: number;
  rainProbPct: number;
  humidityPct: number;
  sunAltitudeDeg: number;
  moonIlluminationPct: number;
  moonAltitudeDeg: number;
}): number {
  const { cloudCoverPct, rainProbPct, humidityPct, sunAltitudeDeg, moonIlluminationPct, moonAltitudeDeg } = params;
  // General atmospheric clarity: cloud cover dominates, penalized by precipitation risk and high aerosol/humidity
  const cloudFactor = 1 - Math.min(1, cloudCoverPct / 100) * 0.88;
  const rainPenalty = Math.min(0.45, (rainProbPct / 100) * 0.45);
  const humidityPenalty = humidityPct > 80 ? ((humidityPct - 80) / 20) * 0.12 : 0;
  // Darkness factor: daylight degrades optical sky clarity for astronomy
  let darknessFactor = 1.0;
  if (sunAltitudeDeg > -6) darknessFactor = 0.08;
  else if (sunAltitudeDeg > -12) darknessFactor = 0.42;
  else if (sunAltitudeDeg > -18) darknessFactor = 0.78;

  // Mild lunar skyglow impact on faint stars
  const moonPenalty =
    moonAltitudeDeg > 0 ? (moonIlluminationPct / 100) * Math.min(1, moonAltitudeDeg / 45) * 0.14 : 0;

  const raw = 100 * cloudFactor * (1 - rainPenalty) * (1 - humidityPenalty) * darknessFactor * (1 - moonPenalty);
  return Math.max(0, Math.min(100, Math.round(raw)));
}

export function computeObjectVisibilityPct(params: {
  altitudeDeg: number;
  magnitude: number;
  category: CelestialBodyState['category'];
  cloudCoverPct: number;
  sunAltitudeDeg: number;
  moonIlluminationPct: number;
  moonAltitudeDeg: number;
}): number {
  const { altitudeDeg, magnitude, category, cloudCoverPct, sunAltitudeDeg, moonIlluminationPct, moonAltitudeDeg } =
    params;
  if (altitudeDeg <= 2) return 0;
  // Bright planets/Moon survive twilight better than faint nebulae/galaxies
  const isBrightBody = category === 'Moon' || (category === 'Planet' && magnitude < 1.5);
  let twilightFactor = 1;
  if (sunAltitudeDeg > 0) twilightFactor = category === 'Moon' ? 0.35 : 0.02;
  else if (sunAltitudeDeg > -6) twilightFactor = isBrightBody ? 0.45 : 0.05;
  else if (sunAltitudeDeg > -12) twilightFactor = isBrightBody ? 0.82 : 0.32;
  else if (sunAltitudeDeg > -18) twilightFactor = isBrightBody ? 0.96 : 0.72;

  // Atmospheric extinction via altitude
  const altFactor = Math.min(1, Math.pow(Math.max(0, altitudeDeg) / 45, 0.55));
  const cloudFactor = 1 - Math.min(1, cloudCoverPct / 100) * (category === 'Moon' ? 0.75 : 0.92);

  // Faint deep-sky objects suffer significantly from bright moonlight above horizon
  const isDeepSky = category === 'Galaxy' || category === 'Nebula' || category === 'Cluster';
  const moonSensitivity = isDeepSky ? 0.42 : 0.08;
  const moonPenalty =
    moonAltitudeDeg > 0 ? (moonIlluminationPct / 100) * Math.min(1, moonAltitudeDeg / 40) * moonSensitivity : 0;

  // Magnitude boost/attenuation
  const magFactor = Math.max(0.45, Math.min(1.05, 1.05 - Math.max(0, magnitude - 2) * 0.07));

  return Math.max(
    0,
    Math.min(100, Math.round(100 * twilightFactor * altFactor * cloudFactor * (1 - moonPenalty) * magFactor)),
  );
}

export function getSkyState(
  date: Date,
  loc: ObserverLocation,
  weather: WeatherSnapshot | null,
): {
  bodies: CelestialBodyState[];
  moon: ReturnType<typeof getMoonDetails>;
  sunAltitudeDeg: number;
  twilight: ReturnType<typeof getTwilightSchedule>;
  skyClarityPct: number;
  hourlyWave: HourlyVisibilityPoint[];
  bestWindowLabel: string;
} {
  const observer = new Astronomy.Observer(loc.latitude, loc.longitude, loc.elevation || 0);
  const moon = getMoonDetails(date, observer);
  const sunEq = Astronomy.Equator(Astronomy.Body.Sun, date, observer, true, true);
  const sunHor = Astronomy.Horizon(date, observer, sunEq.ra, sunEq.dec, 'normal');
  const sunAltitudeDeg = Math.round(sunHor.altitude * 10) / 10;
  const twilight = getTwilightSchedule(date, observer);

  const curCloud = weather?.cloudCoverPct ?? 35;
  const curRain = weather?.rainProbPct ?? 10;
  const curHum = weather?.humidityPct ?? 55;

  const skyClarityPct = computeSkyClarityPct({
    cloudCoverPct: curCloud,
    rainProbPct: curRain,
    humidityPct: curHum,
    sunAltitudeDeg,
    moonIlluminationPct: moon.illuminationPct,
    moonAltitudeDeg: moon.altitudeDeg,
  });

  const bodies: CelestialBodyState[] = [];

  for (const pm of PLANET_META) {
    const eq = Astronomy.Equator(pm.body, date, observer, true, true);
    const hor = Astronomy.Horizon(date, observer, eq.ra, eq.dec, 'normal');
    const illum = Astronomy.Illumination(pm.body, date);
    const elong = Astronomy.Elongation(pm.body, date);
    const alt = Math.round(hor.altitude * 10) / 10;
    const objVis = computeObjectVisibilityPct({
      altitudeDeg: alt,
      magnitude: illum.mag,
      category: pm.body === Astronomy.Body.Moon ? 'Moon' : 'Planet',
      cloudCoverPct: curCloud,
      sunAltitudeDeg,
      moonIlluminationPct: moon.illuminationPct,
      moonAltitudeDeg: moon.altitudeDeg,
    });
    const category = pm.body === Astronomy.Body.Moon ? 'Moon' : 'Planet';
    const elongDeg = Math.round(elong.elongation * 10) / 10;
    const optics = computeOpticsRequirement({
      id: pm.id,
      category,
      magnitude: illum.mag,
      moonIlluminationPct: moon.illuminationPct,
      moonAltitudeDeg: moon.altitudeDeg,
      elongationDeg: elongDeg,
    });
    bodies.push({
      id: pm.id,
      name: pm.name,
      category,
      raHours: Math.round(eq.ra * 100) / 100,
      decDeg: Math.round(eq.dec * 10) / 10,
      altitudeDeg: alt,
      azimuthDeg: Math.round(hor.azimuth * 10) / 10,
      magnitude: Math.round(illum.mag * 10) / 10,
      constellation: 'Ecliptic',
      distanceLabel: pm.distanceLabel,
      summary: pm.summary,
      image: pm.image,
      visibleNow: alt > 5,
      objectVisibilityPct: objVis,
      airmass: computeAirmass(alt),
      earthDistAu: Math.round(eq.dist * 1000) / 1000,
      elongationDeg: elongDeg,
      optics,
      nasaFact: NASA_PLANETARY_FACT_SHEETS[pm.id] ?? null,
    });
  }

  for (const dso of DEEP_SKY_CATALOG) {
    const hor = Astronomy.Horizon(date, observer, dso.raHours, dso.decDeg, 'normal');
    const alt = Math.round(hor.altitude * 10) / 10;
    const objVis = computeObjectVisibilityPct({
      altitudeDeg: alt,
      magnitude: dso.magnitude,
      category: dso.category,
      cloudCoverPct: curCloud,
      sunAltitudeDeg,
      moonIlluminationPct: moon.illuminationPct,
      moonAltitudeDeg: moon.altitudeDeg,
    });
    const optics = computeOpticsRequirement({
      id: dso.id,
      category: dso.category,
      magnitude: dso.magnitude,
      moonIlluminationPct: moon.illuminationPct,
      moonAltitudeDeg: moon.altitudeDeg,
    });
    const dsoFact: NasaDsoReferenceSpec = NASA_DSO_REFERENCE_SPECS[dso.id] ?? {
      id: dso.id,
      ngcDesignation: dso.ngc ?? dso.id.toUpperCase(),
      messierDesignation: dso.id.toUpperCase(),
      objectClass: dso.objectType ?? dso.category,
      angularSizeArcmin: dso.angularSize ?? '—',
      surfaceBrightnessMagArcmin2: Math.round((dso.magnitude + 3.2) * 10) / 10,
      distanceLy: dso.distanceLabel,
      sourceCitation: 'Charles Messier / NASA IPAC Extragalactic & SIMBAD Catalog',
    };
    bodies.push({
      id: dso.id,
      name: dso.name,
      category: dso.category,
      raHours: dso.raHours,
      decDeg: dso.decDeg,
      altitudeDeg: alt,
      azimuthDeg: Math.round(hor.azimuth * 10) / 10,
      magnitude: dso.magnitude,
      constellation: dso.constellation,
      distanceLabel: dso.distanceLabel,
      summary: dso.summary,
      image: dso.image,
      visibleNow: alt > 10,
      objectVisibilityPct: objVis,
      airmass: computeAirmass(alt),
      earthDistAu: null,
      elongationDeg: null,
      optics,
      nasaFact: dsoFact,
    });
  }

  // Build 24-hour visibility wave starting from current hour
  const hourlyWave: HourlyVisibilityPoint[] = [];
  const baseMs = date.getTime();
  for (let i = 0; i < 24; i++) {
    const sampleDate = new Date(baseMs + i * 3600_000);
    const matchedWeather =
      weather?.hourly.find((h) => Math.abs(new Date(h.timeIso).getTime() - sampleDate.getTime()) < 2400_000) ??
      weather?.hourly[i];
    const cloud = matchedWeather?.cloudCoverPct ?? curCloud;
    const rain = matchedWeather?.rainProbPct ?? curRain;
    const hum = matchedWeather?.humidityPct ?? curHum;

    const sEq = Astronomy.Equator(Astronomy.Body.Sun, sampleDate, observer, true, true);
    const sHor = Astronomy.Horizon(sampleDate, observer, sEq.ra, sEq.dec, 'normal');
    const sAlt = Math.round(sHor.altitude * 10) / 10;
    const mInfo = getMoonDetails(sampleDate, observer);

    const clarity = computeSkyClarityPct({
      cloudCoverPct: cloud,
      rainProbPct: rain,
      humidityPct: hum,
      sunAltitudeDeg: sAlt,
      moonIlluminationPct: mInfo.illuminationPct,
      moonAltitudeDeg: mInfo.altitudeDeg,
    });

    // Best target score at that hour among Jupiter, Saturn, Andromeda, Orion Nebula, Moon
    let bestScore = 0;
    let bestTargetName = 'None';
    for (const pm of PLANET_META) {
      const pEq = Astronomy.Equator(pm.body, sampleDate, observer, true, true);
      const pHor = Astronomy.Horizon(sampleDate, observer, pEq.ra, pEq.dec, 'normal');
      const pIllum = Astronomy.Illumination(pm.body, sampleDate);
      const score = computeObjectVisibilityPct({
        altitudeDeg: pHor.altitude,
        magnitude: pIllum.mag,
        category: pm.body === Astronomy.Body.Moon ? 'Moon' : 'Planet',
        cloudCoverPct: cloud,
        sunAltitudeDeg: sAlt,
        moonIlluminationPct: mInfo.illuminationPct,
        moonAltitudeDeg: mInfo.altitudeDeg,
      });
      if (score > bestScore) {
        bestScore = score;
        bestTargetName = pm.name;
      }
    }
    for (const dso of DEEP_SKY_CATALOG.slice(0, 4)) {
      const dHor = Astronomy.Horizon(sampleDate, observer, dso.raHours, dso.decDeg, 'normal');
      const score = computeObjectVisibilityPct({
        altitudeDeg: dHor.altitude,
        magnitude: dso.magnitude,
        category: dso.category,
        cloudCoverPct: cloud,
        sunAltitudeDeg: sAlt,
        moonIlluminationPct: mInfo.illuminationPct,
        moonAltitudeDeg: mInfo.altitudeDeg,
      });
      if (score > bestScore) {
        bestScore = score;
        bestTargetName = dso.name;
      }
    }

    hourlyWave.push({
      timeIso: sampleDate.toISOString(),
      hourLabel: sampleDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      skyClarityPct: clarity,
      bestObjectVisibilityPct: bestScore,
      cloudCoverPct: cloud,
      moonIlluminationPct: mInfo.illuminationPct,
      moonAltitudeDeg: mInfo.altitudeDeg,
      sunAltitudeDeg: sAlt,
      isAstronomicalDarkness: sAlt <= -18,
      isNauticalTwilight: sAlt > -18 && sAlt <= -6,
      bestTargetName,
    });
  }

  // Find contiguous best 3-hour window
  let bestStartIdx = 0;
  let bestSum = -1;
  for (let i = 0; i <= hourlyWave.length - 3; i++) {
    const sum = hourlyWave[i].skyClarityPct + hourlyWave[i + 1].skyClarityPct + hourlyWave[i + 2].skyClarityPct;
    if (sum > bestSum) {
      bestSum = sum;
      bestStartIdx = i;
    }
  }
  const bestWindowLabel =
    bestSum > 30
      ? `${hourlyWave[bestStartIdx].hourLabel} – ${hourlyWave[Math.min(23, bestStartIdx + 3)].hourLabel}`
      : 'Limited by daylight/clouds';

  return { bodies, moon, sunAltitudeDeg, twilight, skyClarityPct, hourlyWave, bestWindowLabel };
}

export function getUpcomingEvents(fromDate: Date, loc: ObserverLocation, daysAhead = 180): AstronomicalEventItem[] {
  const observer = new Astronomy.Observer(loc.latitude, loc.longitude, loc.elevation || 0);
  const events: AstronomicalEventItem[] = [];
  const endMs = fromDate.getTime() + daysAhead * 86400_000;

  // 1. Real Moon Quarters via astronomy-engine
  let mq = Astronomy.SearchMoonQuarter(fromDate);
  const quarterNames = ['New Moon', 'First Quarter', 'Full Moon', 'Last Quarter'];
  for (let i = 0; i < 28; i++) {
    if (mq.time.date.getTime() > endMs) break;
    const eq = Astronomy.Equator(Astronomy.Body.Moon, mq.time.date, observer, true, true);
    const hor = Astronomy.Horizon(mq.time.date, observer, eq.ra, eq.dec, 'normal');
    const name = quarterNames[mq.quarter];
    events.push({
      id: `moon-${mq.quarter}-${mq.time.date.toISOString()}`,
      title: name,
      category: 'Moon Phase',
      globalUtcIso: mq.time.date.toISOString(),
      localDateLabel: mq.time.date.toLocaleDateString([], { month: 'short', day: 'numeric', weekday: 'short' }),
      localTimeLabel: mq.time.date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      localVisibilityLabel:
        hor.altitude > 0
          ? `Moon above horizon (${Math.round(hor.altitude)}° alt) at exact phase`
          : `Moon below horizon at exact phase; visible later that night`,
      localAltitudeDeg: Math.round(hor.altitude),
      observingNotes:
        mq.quarter === 0
          ? 'Optimal dark-sky window for deep-sky telescopes (20x–60x+ for faint galaxies and nebulae).'
          : mq.quarter === 2
            ? 'Naked eye visible (1x); 20x+ telescope zoom resolves sunlit lunar mare & ray craters.'
            : 'Naked eye visible (1x); 25x+ minimum telescope zoom reveals crisp crater shadows along terminator.',
      summary: `Exact ${name} syzygy computed via JPL ephemeris.`,
    });
    mq = Astronomy.NextMoonQuarter(mq);
  }

  // 2. Real Next Lunar & Solar Eclipse via astronomy-engine
  const lunarEclipse = Astronomy.SearchLunarEclipse(fromDate);
  if (lunarEclipse.peak.date.getTime() <= endMs + 180 * 86400_000) {
    const eq = Astronomy.Equator(Astronomy.Body.Moon, lunarEclipse.peak.date, observer, true, true);
    const hor = Astronomy.Horizon(lunarEclipse.peak.date, observer, eq.ra, eq.dec, 'normal');
    events.push({
      id: `lunar-eclipse-${lunarEclipse.peak.date.toISOString()}`,
      title: `${lunarEclipse.kind.charAt(0).toUpperCase() + lunarEclipse.kind.slice(1)} Lunar Eclipse`,
      category: 'Eclipse',
      globalUtcIso: lunarEclipse.peak.date.toISOString(),
      localDateLabel: lunarEclipse.peak.date.toLocaleDateString([], { month: 'short', day: 'numeric', weekday: 'short' }),
      localTimeLabel: lunarEclipse.peak.date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      localVisibilityLabel:
        hor.altitude > 0
          ? `Visible locally (${Math.round(hor.altitude)}° altitude at maximum eclipse)`
          : 'Not visible from your location (occurs below local horizon)',
      localAltitudeDeg: Math.round(hor.altitude),
      observingNotes: `Naked eye visible (1x); 10x binoculars or 20x+ telescope shows Earth's umbra · Half-duration ~${Math.round(lunarEclipse.sd_total || lunarEclipse.sd_partial || lunarEclipse.sd_penum)} min.`,
      summary: `Global ${lunarEclipse.kind} lunar eclipse predicted by orbital ephemeris.`,
    });
  }

  const solarEclipse = Astronomy.SearchGlobalSolarEclipse(fromDate);
  if (solarEclipse.peak.date.getTime() <= endMs + 180 * 86400_000) {
    const localSolar = Astronomy.SearchLocalSolarEclipse(fromDate, observer);
    const sameDay =
      Math.abs(localSolar.peak.time.date.getTime() - solarEclipse.peak.date.getTime()) < 86400_000 &&
      localSolar.obscuration > 0.01;
    events.push({
      id: `solar-eclipse-${solarEclipse.peak.date.toISOString()}`,
      title: `${solarEclipse.kind.charAt(0).toUpperCase() + solarEclipse.kind.slice(1)} Solar Eclipse`,
      category: 'Eclipse',
      globalUtcIso: solarEclipse.peak.date.toISOString(),
      localDateLabel: solarEclipse.peak.date.toLocaleDateString([], { month: 'short', day: 'numeric', weekday: 'short' }),
      localTimeLabel: solarEclipse.peak.date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      localVisibilityLabel: sameDay
        ? `Locally visible (~${Math.round(localSolar.obscuration * 100)}% obscuration at ${Math.round(localSolar.peak.altitude)}° alt)`
        : 'Global path outside your local horizon / shadow footprint',
      localAltitudeDeg: sameDay ? Math.round(localSolar.peak.altitude) : null,
      observingNotes: 'Requires certified ISO 12312-2 solar filter (naked eye filter glasses or 25x+ solar-filtered telescope).',
      summary: `Global ${solarEclipse.kind} solar eclipse.`,
    });
  }

  // 3. Annual Major Meteor Showers (real IAU peak solar longitudes / dates)
  const showers = [
    { name: 'Geminids Meteor Shower Peak', month: 11, day: 14, zhr: '120–150/hr', radiantDec: 33, radiantRa: 7.5 },
    { name: 'Ursids Meteor Shower Peak', month: 11, day: 22, zhr: '10/hr', radiantDec: 76, radiantRa: 14.5 },
    { name: 'Quadrantids Meteor Shower Peak', month: 0, day: 4, zhr: '80–120/hr', radiantDec: 49, radiantRa: 15.3 },
    { name: 'Lyrids Meteor Shower Peak', month: 3, day: 22, zhr: '18/hr', radiantDec: 34, radiantRa: 18.1 },
    { name: 'Eta Aquariids Meteor Shower Peak', month: 4, day: 6, zhr: '50/hr', radiantDec: -1, radiantRa: 22.5 },
    { name: 'Perseids Meteor Shower Peak', month: 7, day: 12, zhr: '90–100/hr', radiantDec: 58, radiantRa: 3.2 },
    { name: 'Orionids Meteor Shower Peak', month: 9, day: 21, zhr: '20/hr', radiantDec: 16, radiantRa: 6.3 },
    { name: 'Leonids Meteor Shower Peak', month: 10, day: 17, zhr: '15/hr', radiantDec: 22, radiantRa: 10.1 },
  ];

  const year = fromDate.getFullYear();
  for (const s of showers) {
    for (const y of [year, year + 1]) {
      const peak = new Date(Date.UTC(y, s.month, s.day, 3, 0, 0));
      if (peak.getTime() >= fromDate.getTime() - 86400_000 && peak.getTime() <= endMs) {
        const hor = Astronomy.Horizon(peak, observer, s.radiantRa, s.radiantDec, 'normal');
        const moonPeak = getMoonDetails(peak, observer);
        events.push({
          id: `shower-${s.name}-${y}`,
          title: s.name,
          category: 'Meteor Shower',
          globalUtcIso: peak.toISOString(),
          localDateLabel: peak.toLocaleDateString([], { month: 'short', day: 'numeric', weekday: 'short' }),
          localTimeLabel: 'After local midnight',
          localVisibilityLabel:
            hor.altitude > 10
              ? `Radiant reaches ${Math.round(hor.altitude)}°+ altitude · Moon ${moonPeak.illuminationPct}% lit`
              : `Low radiant (${Math.round(hor.altitude)}° alt) — best viewed before dawn`,
          localAltitudeDeg: Math.round(hor.altitude),
          observingNotes: `Naked eye only (1x wide sky; no telescope needed) · Expected ZHR ~${s.zhr} under dark skies.`,
          summary: `Annual meteor shower produced by cometary/asteroidal debris stream.`,
        });
      }
    }
  }

  // 4. Planetary visibility highlight for tonight
  const tonight = new Date(fromDate);
  tonight.setHours(22, 0, 0, 0);
  const jupEq = Astronomy.Equator(Astronomy.Body.Jupiter, tonight, observer, true, true);
  const jupHor = Astronomy.Horizon(tonight, observer, jupEq.ra, jupEq.dec, 'normal');
  events.push({
    id: `planet-jupiter-${tonight.toISOString().slice(0, 10)}`,
    title: 'Jupiter Prime Viewing Window',
    category: 'Planetary',
    globalUtcIso: tonight.toISOString(),
    localDateLabel: tonight.toLocaleDateString([], { month: 'short', day: 'numeric', weekday: 'short' }),
    localTimeLabel: tonight.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    localVisibilityLabel:
      jupHor.altitude > 15
        ? `High at ${Math.round(jupHor.altitude)}° altitude (Az ${Math.round(jupHor.azimuth)}°)`
        : `Low (${Math.round(jupHor.altitude)}° alt) — check earlier/later hours`,
    localAltitudeDeg: Math.round(jupHor.altitude),
    observingNotes: 'Naked eye visible; 10x binoculars reveal 4 Galilean moons, 35x+ telescope zoom minimum for cloud belts.',
    summary: 'Planetary altitude calculated specifically for your observatory coordinates (NASA/JPL ephemeris).',
  });

  return events.sort((a, b) => new Date(a.globalUtcIso).getTime() - new Date(b.globalUtcIso).getTime());
}

export function getHeliocentricPlanets(date: Date) {
  const bodies = [
    { body: Astronomy.Body.Mercury, name: 'Mercury', color: '#a89f91', radius: 0.39, size: 0.19, periodDays: 88, tiltDeg: 0.03, image: '/assets/planets/mercury.jpg' },
    { body: Astronomy.Body.Venus, name: 'Venus', color: '#e6b865', radius: 0.72, size: 0.27, periodDays: 225, tiltDeg: 177.4, image: '/assets/planets/venus.jpg' },
    { body: Astronomy.Body.Earth, name: 'Earth', color: '#38bdf8', radius: 1.0, size: 0.3, periodDays: 365.25, tiltDeg: 23.44, image: '/assets/planets/earth.jpg' },
    { body: Astronomy.Body.Mars, name: 'Mars', color: '#e0724a', radius: 1.52, size: 0.23, periodDays: 687, tiltDeg: 25.19, image: '/assets/planets/mars.jpg' },
    { body: Astronomy.Body.Jupiter, name: 'Jupiter', color: '#e6be94', radius: 5.2, size: 0.62, periodDays: 4333, tiltDeg: 3.13, image: '/assets/planets/jupiter.jpg' },
    { body: Astronomy.Body.Saturn, name: 'Saturn', color: '#f3d999', radius: 9.58, size: 0.52, periodDays: 10759, tiltDeg: 26.73, image: '/assets/planets/saturn.jpg' },
    { body: Astronomy.Body.Uranus, name: 'Uranus', color: '#8ae3ef', radius: 19.2, size: 0.38, periodDays: 30687, tiltDeg: 97.77, image: '/assets/planets/uranus.jpg' },
    { body: Astronomy.Body.Neptune, name: 'Neptune', color: '#4f86f7', radius: 30.1, size: 0.36, periodDays: 60190, tiltDeg: 28.32, image: '/assets/planets/neptune.jpg' },
  ];

  return bodies.map((b, idx) => {
    const vec = Astronomy.HelioVector(b.body, date);
    const angle = Math.atan2(vec.y, vec.x);
    const distAu = Math.hypot(vec.x, vec.y, vec.z);
    // Compressed radial display scale so inner & outer planets are both inspectable in 3D Orrery
    const displayRadius = 2.6 + idx * 1.5;
    return {
      ...b,
      angleRad: angle,
      distAu: Math.round(distAu * 100) / 100,
      x: Math.cos(angle) * displayRadius,
      z: Math.sin(angle) * displayRadius,
      displayRadius,
    };
  });
}

export function getDwarfPlanetMarkers(date: Date) {
  // Pluto via Astronomy Engine + 1 Ceres via J2000 Keplerian mean longitude (Period = 1681.63d, a = 2.767 AU)
  const plutoVec = Astronomy.HelioVector(Astronomy.Body.Pluto, date);
  const plutoAng = Math.atan2(plutoVec.y, plutoVec.x);
  const plutoDist = Math.round(Math.hypot(plutoVec.x, plutoVec.y, plutoVec.z) * 100) / 100;
  const plutoRadius = 14.9;

  const daysSinceJ2000 = (date.getTime() - Date.UTC(2000, 0, 1, 12, 0, 0)) / 86400_000;
  const ceresAng = (((95.989 + (360 / 1681.63) * daysSinceJ2000) % 360) * Math.PI) / 180;
  const ceresRadius = 8.05; // Right inside Main Asteroid Belt between Mars (7.1) & Jupiter (8.6)

  return [
    {
      name: '1 Ceres',
      label: 'Dwarf Planet · Main Belt',
      color: '#cbd5e1',
      distAu: 2.77,
      displayRadius: ceresRadius,
      x: Math.cos(ceresAng) * ceresRadius,
      z: Math.sin(ceresAng) * ceresRadius,
      yOffset: 0.14,
    },
    {
      name: 'Pluto',
      label: 'Kuiper Belt Dwarf Planet',
      color: '#d6bcfa',
      distAu: plutoDist,
      displayRadius: plutoRadius,
      x: Math.cos(plutoAng) * plutoRadius,
      z: Math.sin(plutoAng) * plutoRadius,
      yOffset: 0.9,
    },
  ];
}

export function getUpcomingSolarSystemMilestones(fromDate: Date) {
  const milestones: Array<{ id: string; label: string; date: Date; focusPlanet: string }> = [];
  try {
    const marsOpp = Astronomy.SearchRelativeLongitude(Astronomy.Body.Mars, 0, fromDate);
    milestones.push({
      id: 'mars-opp',
      label: `Next Mars Opposition (${marsOpp.date.toLocaleDateString([], { month: 'short', year: 'numeric' })})`,
      date: marsOpp.date,
      focusPlanet: 'Mars',
    });
  } catch {
    // ignore
  }
  try {
    const jupOpp = Astronomy.SearchRelativeLongitude(Astronomy.Body.Jupiter, 0, fromDate);
    milestones.push({
      id: 'jup-opp',
      label: `Next Jupiter Opposition (${jupOpp.date.toLocaleDateString([], { month: 'short', year: 'numeric' })})`,
      date: jupOpp.date,
      focusPlanet: 'Jupiter',
    });
  } catch {
    // ignore
  }
  try {
    const satOpp = Astronomy.SearchRelativeLongitude(Astronomy.Body.Saturn, 0, fromDate);
    milestones.push({
      id: 'sat-opp',
      label: `Next Saturn Opposition (${satOpp.date.toLocaleDateString([], { month: 'short', year: 'numeric' })})`,
      date: satOpp.date,
      focusPlanet: 'Saturn',
    });
  } catch {
    // ignore
  }
  try {
    const seasons = Astronomy.Seasons(fromDate.getFullYear());
    const nextSolstice =
      seasons.jun_solstice.date > fromDate
        ? seasons.jun_solstice.date
        : seasons.dec_solstice.date > fromDate
          ? seasons.dec_solstice.date
          : Astronomy.Seasons(fromDate.getFullYear() + 1).jun_solstice.date;
    milestones.push({
      id: 'solstice',
      label: `Next Earth Solstice (${nextSolstice.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })})`,
      date: nextSolstice,
      focusPlanet: 'Earth',
    });
  } catch {
    // ignore
  }
  return milestones;
}

export const CURATED_OBSERVATORY_LOCATIONS: ObserverLocation[] = [
  {
    label: 'Mauna Kea, Hawaii, USA',
    city: 'Mauna Kea',
    country: 'United States',
    latitude: 19.8207,
    longitude: -155.4681,
    elevation: 4207,
    timezone: 'Pacific/Honolulu',
    authorizedByUser: true,
    source: 'globe-preset',
  },
  {
    label: 'Atacama (ALMA), Chile',
    city: 'San Pedro de Atacama',
    country: 'Chile',
    latitude: -23.0234,
    longitude: -67.7538,
    elevation: 5058,
    timezone: 'America/Santiago',
    authorizedByUser: true,
    source: 'globe-preset',
  },
  {
    label: 'Bengaluru, India',
    city: 'Bengaluru',
    country: 'India',
    latitude: 12.9716,
    longitude: 77.5946,
    elevation: 920,
    timezone: 'Asia/Kolkata',
    authorizedByUser: true,
    source: 'globe-preset',
  },
  {
    label: 'Mangaluru (Mangalore), Karnataka, India',
    city: 'Mangaluru',
    country: 'India',
    latitude: 12.9141,
    longitude: 74.856,
    elevation: 22,
    timezone: 'Asia/Kolkata',
    authorizedByUser: true,
    source: 'globe-preset',
  },
  {
    label: 'Chikkamagaluru (Chikmagalur), Karnataka, India',
    city: 'Chikkamagaluru',
    country: 'India',
    latitude: 13.3161,
    longitude: 75.772,
    elevation: 1090,
    timezone: 'Asia/Kolkata',
    authorizedByUser: true,
    source: 'globe-preset',
  },
  {
    label: 'La Palma (Roque de los Muchachos), Spain',
    city: 'La Palma',
    country: 'Spain',
    latitude: 28.7636,
    longitude: -17.8947,
    elevation: 2396,
    timezone: 'Atlantic/Canary',
    authorizedByUser: true,
    source: 'globe-preset',
  },
  {
    label: 'Tokyo, Japan',
    city: 'Tokyo',
    country: 'Japan',
    latitude: 35.6762,
    longitude: 139.6503,
    elevation: 40,
    timezone: 'Asia/Tokyo',
    authorizedByUser: true,
    source: 'globe-preset',
  },
  {
    label: 'London, United Kingdom',
    city: 'London',
    country: 'United Kingdom',
    latitude: 51.5072,
    longitude: -0.1276,
    elevation: 11,
    timezone: 'Europe/London',
    authorizedByUser: true,
    source: 'globe-preset',
  },
];

export interface MeteorShowerLiveState extends MeteorShowerSpec {
  altitudeDeg: number;
  azimuthDeg: number;
  radiantAboveHorizon: boolean;
  daysFromPeak: number;
  status: 'Peak Tonight' | 'Active Window' | 'Upcoming';
  moonInterference: 'Dark Sky' | 'Moderate Moon' | 'Bright Moon Glare';
  opticsMethod: 'Naked Eye';
  minTelescopeZoom: string;
  opticsNote: string;
}

export function getMeteorShowersState(
  date: Date,
  loc: ObserverLocation,
  moonIlluminationPct: number,
  moonAltitudeDeg: number,
): MeteorShowerLiveState[] {
  const observer = new Astronomy.Observer(loc.latitude, loc.longitude, loc.elevation || 0);
  const year = date.getFullYear();

  const moonInterference: MeteorShowerLiveState['moonInterference'] =
    moonAltitudeDeg > 5 && moonIlluminationPct >= 60
      ? 'Bright Moon Glare'
      : moonAltitudeDeg > 0 && moonIlluminationPct >= 30
        ? 'Moderate Moon'
        : 'Dark Sky';

  return METEOR_SHOWER_CATALOG.map((sh) => {
    const hor = Astronomy.Horizon(date, observer, sh.radiantRaHours, sh.radiantDecDeg, 'normal');
    const alt = Math.round(hor.altitude * 10) / 10;
    const az = Math.round(hor.azimuth * 10) / 10;

    // Nearest occurrence of peakMonth/peakDay relative to date (prev year, this year, next year)
    let bestDiffDays = 999;
    let upcomingDiffDays = 999;
    for (const y of [year - 1, year, year + 1]) {
      const peakMs = Date.UTC(y, sh.peakMonth, sh.peakDay, 3, 0, 0);
      const diffDays = (peakMs - date.getTime()) / 86400_000;
      if (Math.abs(diffDays) < Math.abs(bestDiffDays)) {
        bestDiffDays = diffDays;
      }
      if (diffDays >= -1.5 && diffDays < upcomingDiffDays) {
        upcomingDiffDays = diffDays;
      }
    }

    const absDiff = Math.abs(bestDiffDays);
    const status: MeteorShowerLiveState['status'] =
      absDiff <= 1.5 ? 'Peak Tonight' : absDiff <= sh.windowDays ? 'Active Window' : 'Upcoming';

    const daysFromPeak =
      status === 'Upcoming' ? Math.round(upcomingDiffDays) : Math.round(bestDiffDays);

    return {
      ...sh,
      altitudeDeg: alt,
      azimuthDeg: az,
      radiantAboveHorizon: alt > 5,
      daysFromPeak,
      status,
      moonInterference,
      opticsMethod: 'Naked Eye' as const,
      minTelescopeZoom: 'Naked Eye (1x Wide Sky · No Telescope)',
      opticsNote:
        'Observed best with unaided eyes (1x, widest sky view) lying back after midnight; telescopes/binoculars narrow FOV too much to catch streaks.',
    };
  }).sort((a, b) => {
    const priority = { 'Peak Tonight': 0, 'Active Window': 1, Upcoming: 2 };
    if (priority[a.status] !== priority[b.status]) return priority[a.status] - priority[b.status];
    return Math.abs(a.daysFromPeak) - Math.abs(b.daysFromPeak);
  });
}

export interface CatalogAsteroidLiveState extends NotableAsteroidSpec {
  altitudeDeg: number;
  azimuthDeg: number;
  aboveHorizon: boolean;
}

export function getCatalogAsteroidsState(date: Date, loc: ObserverLocation): CatalogAsteroidLiveState[] {
  const observer = new Astronomy.Observer(loc.latitude, loc.longitude, loc.elevation || 0);
  return NOTABLE_NASA_ASTEROIDS.map((ast) => {
    const hor = Astronomy.Horizon(date, observer, ast.raHoursRef, ast.decDegRef, 'normal');
    const alt = Math.round(hor.altitude * 10) / 10;
    const az = Math.round(hor.azimuth * 10) / 10;
    return {
      ...ast,
      altitudeDeg: alt,
      azimuthDeg: az,
      aboveHorizon: alt > 5,
    };
  });
}

