// src/lib/satellitesAndQuests.ts
// Equipment optics metrics calculator, Multi-Satellite local overhead pass predictor
// (ISS, Hubble, Tiangong, NOAA-19), and Seasonal Observing Quests engine.
import * as Astronomy from 'astronomy-engine';
import type { EquipmentMetrics, EquipmentProfile, ObservationRecord, ObservingQuest } from '../types/skytrace.ts';
import type { ObserverLocation } from './astronomy.ts';

export const EQUIPMENT_PRESETS: EquipmentProfile[] = [
  {
    id: 'naked-eye',
    name: 'Naked Eye (Unaided)',
    type: 'naked-eye',
    apertureMm: 7,
    focalLengthMm: 17,
    eyepieceMm: 17,
    barlowMultiplier: 1,
    apparentFovDeg: 95,
  },
  {
    id: 'binos-10x50',
    name: '10×50 Porro Binoculars',
    type: 'binoculars',
    apertureMm: 50,
    focalLengthMm: 200,
    eyepieceMm: 20,
    barlowMultiplier: 1,
    apparentFovDeg: 65,
  },
  {
    id: 'scope-80ed',
    name: '80mm f/6 APO Refractor (480mm)',
    type: 'telescope',
    apertureMm: 80,
    focalLengthMm: 480,
    eyepieceMm: 20,
    barlowMultiplier: 1,
    apparentFovDeg: 52,
  },
  {
    id: 'scope-130pds',
    name: '130mm f/5 Newtonian (650mm)',
    type: 'telescope',
    apertureMm: 130,
    focalLengthMm: 650,
    eyepieceMm: 15,
    barlowMultiplier: 1,
    apparentFovDeg: 58,
  },
  {
    id: 'scope-8dob',
    name: '8″ f/6 Dobsonian (1200mm)',
    type: 'telescope',
    apertureMm: 203,
    focalLengthMm: 1200,
    eyepieceMm: 25,
    barlowMultiplier: 1,
    apparentFovDeg: 52,
  },
];

export const DEFAULT_EQUIPMENT_PROFILE: EquipmentProfile = EQUIPMENT_PRESETS[2]; // 80mm f/6 refractor default starter or easy switch

export function computeEquipmentMetrics(profile?: EquipmentProfile | null): EquipmentMetrics {
  const gear = profile ?? DEFAULT_EQUIPMENT_PROFILE;
  if (gear.type === 'naked-eye') {
    return {
      magnification: 1,
      trueFovDeg: 60,
      limitingMag: 6.2,
      exitPupilMm: 7.0,
      lightGatheringRatio: 1,
      summaryLabel: '1× Unaided Eye · ~6.2 mag limit',
    };
  }

  const rawMag = (Math.max(10, gear.focalLengthMm) * (gear.barlowMultiplier || 1)) / Math.max(2, gear.eyepieceMm);
  const magnification = Math.max(2, Math.round(rawMag));
  const trueFovDeg = Math.min(28, Math.max(0.12, Math.round(((gear.apparentFovDeg || 52) / magnification) * 100) / 100));
  const limitingMag = Math.round((2.1 + 5 * Math.log10(Math.max(10, gear.apertureMm))) * 10) / 10;
  const exitPupilMm = Math.round((gear.apertureMm / magnification) * 10) / 10;
  const lightGatheringRatio = Math.round(Math.pow(gear.apertureMm / 7, 2));

  return {
    magnification,
    trueFovDeg,
    limitingMag,
    exitPupilMm,
    lightGatheringRatio,
    summaryLabel: `${gear.apertureMm}mm @ ${magnification}× · ${trueFovDeg}° FOV · Lim mag ${limitingMag}`,
  };
}

export function evaluateGearSuitability(
  targetMag: number,
  category: string,
  gear?: EquipmentProfile | null,
): { fitsGear: boolean; verdict: string } {
  const m = computeEquipmentMetrics(gear);
  // Planets & Moon are easily observed even under bright twilight; diffuse DSOs require darker skies (~0.8 mag headroom)
  const isDiffuse = category === 'Galaxy' || category === 'Nebula';
  const effectiveLim = isDiffuse ? m.limitingMag - 1.4 : m.limitingMag;

  if (targetMag <= effectiveLim - 2.0) {
    return {
      fitsGear: true,
      verdict: `Easy in ${m.magnification}× optics (${targetMag.toFixed(1)} mag ≤ ${m.limitingMag} limit)`,
    };
  }
  if (targetMag <= effectiveLim) {
    return {
      fitsGear: true,
      verdict: `Visible in your ${m.magnification}× setup under dark skies (${targetMag.toFixed(1)} mag)`,
    };
  }
  return {
    fitsGear: false,
    verdict: `Faint (${targetMag.toFixed(1)} mag > ${m.limitingMag} limit) — use wider aperture or AstroVision stacking`,
  };
}

// ============================================================================
// MULTI-SATELLITE LOCAL OVERHEAD PASS PREDICTOR (ISS, HST, Tiangong, NOAA-19)
// ============================================================================

export interface SatelliteOrbitSpec {
  id: string;
  noradId: number;
  name: string;
  altitudeKm: number;
  inclinationDeg: number;
  periodMin: number;
  raanAnchorDeg: number; // J2000 reference ascending node anchor
  phaseAnchorDeg: number;
  baseMag: number;
  notes: string;
}

export const TRACKED_SATELLITES: SatelliteOrbitSpec[] = [
  {
    id: 'iss',
    noradId: 25544,
    name: 'ISS (ZARYA)',
    altitudeKm: 418,
    inclinationDeg: 51.64,
    periodMin: 92.88,
    raanAnchorDeg: 142.0,
    phaseAnchorDeg: 38.0,
    baseMag: -3.2,
    notes: 'Largest sunlit artificial object in sky (~109m solar truss); shines brighter than Jupiter at zenith.',
  },
  {
    id: 'css',
    noradId: 48274,
    name: 'Tiangong Space Station (CSS)',
    altitudeKm: 392,
    inclinationDeg: 41.47,
    periodMin: 92.35,
    raanAnchorDeg: 215.0,
    phaseAnchorDeg: 112.0,
    baseMag: -1.8,
    notes: 'Modular Chinese orbital station; reaches mag -2 on high overhead twilight passes.',
  },
  {
    id: 'hst',
    noradId: 20580,
    name: 'Hubble Space Telescope (HST)',
    altitudeKm: 532,
    inclinationDeg: 28.47,
    periodMin: 95.3,
    raanAnchorDeg: 58.0,
    phaseAnchorDeg: 245.0,
    baseMag: 1.5,
    notes: 'Low-inclination orbit favoring latitudes between 38°S and 38°N; steady silver dot.',
  },
  {
    id: 'noaa19',
    noradId: 33591,
    name: 'NOAA-19 Weather Satellite',
    altitudeKm: 854,
    inclinationDeg: 99.19,
    periodMin: 102.1,
    raanAnchorDeg: 304.0,
    phaseAnchorDeg: 190.0,
    baseMag: 3.1,
    notes: 'Sun-synchronous polar orbiter crossing North-to-South or South-to-North across any latitude.',
  },
];

export interface PredictedSatellitePass {
  id: string;
  satId: string;
  satName: string;
  noradId: number;
  aosIso: string;
  maxIso: string;
  losIso: string;
  aosLabel: string;
  maxLabel: string;
  durationSec: number;
  maxAltDeg: number;
  azStartDeg: number;
  azPeakDeg: number;
  azEndDeg: number;
  estMag: number;
  qualityLabel: 'Brilliant' | 'Good' | 'Low Horizon';
  minutesUntilStart: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EARTH_RADIUS_KM = 6371.0;

function satTopocentricAt(
  spec: SatelliteOrbitSpec,
  obsLatDeg: number,
  obsLonDeg: number,
  tMs: number,
  phaseOffsetDeg = 0,
): { altDeg: number; azDeg: number; satLatDeg: number; satLonDeg: number; rangeKm: number; sunlit: boolean } {
  const daysSinceRef = (tMs - Date.UTC(2026, 0, 1, 0, 0, 0)) / 86400_000;
  const minsSinceRef = daysSinceRef * 1440;
  // Nodal precession approx ~ -5 deg/day scaled gently
  const raanDeg = (spec.raanAnchorDeg - daysSinceRef * 4.8) % 360;
  const meanAnomalyDeg = (spec.phaseAnchorDeg + phaseOffsetDeg + (minsSinceRef / spec.periodMin) * 360) % 360;
  const gmstDeg = (280.46061837 + 360.98564736629 * (tMs / 86400_000 - 10957.5)) % 360;

  const inc = spec.inclinationDeg * DEG2RAD;
  const raan = raanDeg * DEG2RAD;
  const u = meanAnomalyDeg * DEG2RAD;

  const rSat = EARTH_RADIUS_KM + spec.altitudeKm;
  // Satellite ECI position
  const xEci = rSat * (Math.cos(raan) * Math.cos(u) - Math.sin(raan) * Math.sin(u) * Math.cos(inc));
  const yEci = rSat * (Math.sin(raan) * Math.cos(u) + Math.cos(raan) * Math.sin(u) * Math.cos(inc));
  const zEci = rSat * (Math.sin(u) * Math.sin(inc));

  // Observer ECI position
  const thetaObs = (gmstDeg + obsLonDeg) * DEG2RAD;
  const phiObs = obsLatDeg * DEG2RAD;
  const xObs = EARTH_RADIUS_KM * Math.cos(phiObs) * Math.cos(thetaObs);
  const yObs = EARTH_RADIUS_KM * Math.cos(phiObs) * Math.sin(thetaObs);
  const zObs = EARTH_RADIUS_KM * Math.sin(phiObs);

  const rx = xEci - xObs;
  const ry = yEci - yObs;
  const rz = zEci - zObs;
  const rangeKm = Math.hypot(rx, ry, rz);

  // Rotate range vector into South-East-Zenith (SEZ) frame
  const south =
    Math.sin(phiObs) * Math.cos(thetaObs) * rx +
    Math.sin(phiObs) * Math.sin(thetaObs) * ry -
    Math.cos(phiObs) * rz;
  const east = -Math.sin(thetaObs) * rx + Math.cos(thetaObs) * ry;
  const up =
    Math.cos(phiObs) * Math.cos(thetaObs) * rx +
    Math.cos(phiObs) * Math.sin(thetaObs) * ry +
    Math.sin(phiObs) * rz;

  const altDeg = Math.asin(Math.max(-1, Math.min(1, up / Math.max(1, rangeKm)))) * RAD2DEG;
  const azDeg = ((Math.atan2(east, -south) * RAD2DEG) % 360 + 360) % 360;

  const satLatDeg = Math.asin(Math.max(-1, Math.min(1, zEci / rSat))) * RAD2DEG;
  const satLonRaw = Math.atan2(yEci, xEci) * RAD2DEG - gmstDeg;
  const satLonDeg = ((((satLonRaw + 180) % 360) + 360) % 360) - 180;

  // Approximate sunlight check: satellite height ~400-850km keeps it sunlit up to ~20 deg past terminator
  const sunVec = Astronomy.GeoVector(Astronomy.Body.Sun, new Date(tMs), true);
  const sunMag = Math.hypot(sunVec.x, sunVec.y, sunVec.z) || 1;
  const sx = sunVec.x / sunMag;
  const sy = sunVec.y / sunMag;
  const sz = sunVec.z / sunMag;
  const projOnSun = xEci * sx + yEci * sy + zEci * sz;
  const perpDistSq = Math.max(0, rSat * rSat - projOnSun * projOnSun);
  const sunlit = projOnSun > 0 || perpDistSq > EARTH_RADIUS_KM * EARTH_RADIUS_KM * 0.96;

  return { altDeg, azDeg, satLatDeg, satLonDeg, rangeKm, sunlit };
}

export function predictSatellitePasses(
  loc: ObserverLocation,
  fromDate: Date = new Date(),
  hoursAhead = 48,
): PredictedSatellitePass[] {
  const observer = new Astronomy.Observer(loc.latitude, loc.longitude, loc.elevation || 0);
  const startMs = fromDate.getTime();
  const stepMs = 60_000;
  const totalSteps = Math.floor((hoursAhead * 3600_000) / stepMs);
  const passes: PredictedSatellitePass[] = [];

  for (const spec of TRACKED_SATELLITES) {
    // Quick latitude reach check (+6 deg horizon margin)
    if (Math.abs(loc.latitude) > spec.inclinationDeg + 14 && spec.inclinationDeg < 85) {
      continue;
    }

    let inPass = false;
    let aosMs = 0;
    let maxAlt = -90;
    let maxMs = 0;
    let azStart = 0;
    let azPeak = 0;
    let azEnd = 0;
    let sunlitSamples = 0;
    let totalSamples = 0;

    for (let i = 0; i <= totalSteps; i++) {
      const tMs = startMs + i * stepMs;
      const top = satTopocentricAt(spec, loc.latitude, loc.longitude, tMs);

      if (top.altDeg >= 10) {
        if (!inPass) {
          inPass = true;
          aosMs = tMs;
          maxAlt = top.altDeg;
          maxMs = tMs;
          azStart = Math.round(top.azDeg);
          azPeak = Math.round(top.azDeg);
          azEnd = Math.round(top.azDeg);
          sunlitSamples = top.sunlit ? 1 : 0;
          totalSamples = 1;
        } else {
          totalSamples++;
          if (top.sunlit) sunlitSamples++;
          azEnd = Math.round(top.azDeg);
          if (top.altDeg > maxAlt) {
            maxAlt = top.altDeg;
            maxMs = tMs;
            azPeak = Math.round(top.azDeg);
          }
        }
      } else if (inPass) {
        inPass = false;
        if (maxAlt >= 14 && sunlitSamples >= 1) {
          // Verify local sky is twilight/dark enough to actually spot a satellite (-3 deg or lower)
          const dPeak = new Date(maxMs);
          const sunEq = Astronomy.Equator(Astronomy.Body.Sun, dPeak, observer, true, true);
          const sunHor = Astronomy.Horizon(dPeak, observer, sunEq.ra, sunEq.dec, 'normal');
          if (sunHor.altitude <= -3.5) {
            const estMag = Math.round((spec.baseMag + (90 - maxAlt) * 0.025) * 10) / 10;
            const aosDate = new Date(aosMs);
            passes.push({
              id: `${spec.id}-${aosMs}`,
              satId: spec.id,
              satName: spec.name,
              noradId: spec.noradId,
              aosIso: aosDate.toISOString(),
              maxIso: dPeak.toISOString(),
              losIso: new Date(tMs).toISOString(),
              aosLabel: aosDate.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
              maxLabel: dPeak.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              durationSec: Math.max(120, Math.round((tMs - aosMs) / 1000)),
              maxAltDeg: Math.round(maxAlt),
              azStartDeg: azStart,
              azPeakDeg: azPeak,
              azEndDeg: azEnd,
              estMag,
              qualityLabel: maxAlt >= 45 && estMag <= 0 ? 'Brilliant' : maxAlt >= 25 ? 'Good' : 'Low Horizon',
              minutesUntilStart: Math.round((aosMs - startMs) / 60_000),
            });
          }
        }
      }
    }
  }

  return passes.sort((a, b) => new Date(a.aosIso).getTime() - new Date(b.aosIso).getTime()).slice(0, 14);
}

// ============================================================================
// SEASONAL OBSERVING QUESTS & CHALLENGES ENGINE
// ============================================================================

export function evaluateObservingQuests(params: {
  observations: ObservationRecord[];
  followedObjects: string[];
  equipmentProfile?: EquipmentProfile | null;
  manualClaimedIds?: string[];
  now?: Date;
}): ObservingQuest[] {
  const { observations, followedObjects, equipmentProfile, manualClaimedIds = [], now = new Date() } = params;
  const month = now.getMonth();
  const seasonLabel =
    month >= 2 && month <= 4
      ? 'Spring Galaxy Season'
      : month >= 5 && month <= 7
        ? 'Summer Milky Way'
        : month >= 8 && month <= 10
          ? 'Autumn Andromeda Skies'
          : 'Winter Orion & Clusters';

  const obsTexts = observations.map((o) => `${o.title} ${o.objectName} ${o.objectCategory} ${o.notes ?? ''}`.toLowerCase());
  const messierMatches = new Set<string>();
  for (const txt of obsTexts) {
    const mHits = txt.match(/\bm(1[0-1][0-9]|[1-9][0-9]?)\b/gi) ?? [];
    for (const hit of mHits) messierMatches.add(hit.toLowerCase());
  }
  for (const f of followedObjects) {
    const mHits = f.toLowerCase().match(/\bm(1[0-1][0-9]|[1-9][0-9]?)\b/gi) ?? [];
    for (const hit of mHits) messierMatches.add(hit.toLowerCase());
  }

  const planetHits = new Set<string>();
  for (const p of ['jupiter', 'saturn', 'mars', 'venus', 'moon']) {
    if (obsTexts.some((t) => t.includes(p)) || followedObjects.some((f) => f.toLowerCase().includes(p))) {
      planetHits.add(p);
    }
  }

  const stackedOrVisionCount = observations.filter(
    (o) => o.isReconstructed || (o.equipment ?? '').toLowerCase().includes('stack'),
  ).length;
  const gearCustomized = Boolean(equipmentProfile && equipmentProfile.id !== 'naked-eye');

  const specs: Array<Omit<ObservingQuest, 'completed' | 'manuallyClaimed'>> = [
    {
      id: 'quest-first-light',
      title: 'First Light Observer',
      season: seasonLabel,
      description: 'Follow 2 sky targets and log or analyze at least 1 observation in AstroVision or My Observatory.',
      targetGoal: 3,
      progress: Math.min(3, Math.min(2, followedObjects.length) + Math.min(1, observations.length)),
      rewardTitle: 'Night Watch Initiate',
      nextTargetLabel: 'Explore Orion Nebula (M42)',
      nextExploreId: 'm42',
    },
    {
      id: 'quest-giant-worlds',
      title: 'Gas Giants & Ring Patrol',
      season: 'Year-Round Ecliptic',
      description: 'Inspect, follow, or capture Jupiter, Saturn, and the Moon along the ecliptic plane.',
      targetGoal: 3,
      progress: Math.min(3, ['jupiter', 'saturn', 'moon'].filter((k) => planetHits.has(k)).length),
      rewardTitle: 'Planetary Spotter',
      nextTargetLabel: 'Focus Saturn in 3D Sky',
      nextExploreId: 'saturn',
    },
    {
      id: 'quest-messier-five',
      title: 'Messier Marathon: Top 5',
      season: seasonLabel,
      description: 'Follow or log 5 distinct Messier deep-sky objects (e.g., M31, M42, M45, M13, M51, M57).',
      targetGoal: 5,
      progress: Math.min(5, messierMatches.size),
      rewardTitle: 'Deep-Sky Navigator',
      nextTargetLabel: 'Browse 110 Messier Catalog',
      nextExploreId: 'm31',
    },
    {
      id: 'quest-live-stacker',
      title: 'Lucky Imaging Stacker',
      season: 'Clear-Sky Labs',
      description: 'Capture or stack an astrophotograph through AstroVision AI & log its clear-sky reconstruction.',
      targetGoal: 1,
      progress: Math.min(1, stackedOrVisionCount),
      rewardTitle: 'Signal-to-Noise Specialist',
      nextTargetLabel: 'Open AstroVision Lab',
      nextTab: 'astrovision',
    },
    {
      id: 'quest-custom-optics',
      title: 'Calibrated Observatory Rig',
      season: 'Optics & Precision',
      description: 'Configure your Telescope or Binocular Gear Profile in Settings so FOV reticles match your eyepiece.',
      targetGoal: 1,
      progress: gearCustomized ? 1 : 0,
      rewardTitle: 'Astrometric Calibrator',
      nextTargetLabel: 'Configure Telescope Gear',
      nextTab: 'settings',
    },
    {
      id: 'quest-century-log',
      title: 'Field Journal Archivist',
      season: 'All Seasons',
      description: 'Accumulate 5 sky observations or plate-solved captures inside your My Observatory logbook.',
      targetGoal: 5,
      progress: Math.min(5, observations.length),
      rewardTitle: 'Observatory Fellow',
      nextTargetLabel: 'Open AstroVision Live Feed',
      nextTab: 'astrovision',
    },
  ];

  return specs.map((s) => {
    const manuallyClaimed = manualClaimedIds.includes(s.id);
    const completed = manuallyClaimed || s.progress >= s.targetGoal;
    return {
      ...s,
      progress: completed ? s.targetGoal : s.progress,
      completed,
      manuallyClaimed,
    };
  });
}
