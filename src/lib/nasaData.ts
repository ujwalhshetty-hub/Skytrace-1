// src/lib/nasaData.ts
// Official NASA Goddard Planetary Fact Sheet (NSSDC), NASA/IPAC Messier/DSO Reference Data,
// and Optical Magnification / Telescope Minimum Zoom Calculator.

export interface NasaPlanetFactSheet {
  id: string;
  name: string;
  equatorialDiameterKm: number;
  mass1e24Kg: number;
  meanDensityKgM3: number;
  surfaceGravityMs2: number;
  escapeVelocityKms: number;
  rotationPeriodHours: number;
  orbitalPeriodDays: number;
  orbitalEccentricity: number;
  orbitalInclinationDeg: number;
  meanTempC: number;
  confirmedMoons: number;
  ringSystem: boolean;
  geometricAlbedo: number;
  sourceCitation: string;
}

export interface NasaDsoReferenceSpec {
  id: string;
  ngcDesignation: string;
  messierDesignation: string;
  objectClass: string;
  angularSizeArcmin: string;
  surfaceBrightnessMagArcmin2: number;
  distanceLy: string;
  sourceCitation: string;
}

export type ObservationMethod = 'Naked Eye' | 'Binoculars' | 'Telescope Required';

export interface OpticsRequirement {
  method: ObservationMethod;
  minTelescopeZoom: string;
  recommendedAperture: string;
  briefNote: string;
}

// Verified constants published by NASA Goddard Space Flight Center Planetary Fact Sheet (nssdc.gsfc.nasa.gov)
export const NASA_PLANETARY_FACT_SHEETS: Record<string, NasaPlanetFactSheet> = {
  mercury: {
    id: 'mercury',
    name: 'Mercury',
    equatorialDiameterKm: 4879,
    mass1e24Kg: 0.33,
    meanDensityKgM3: 5429,
    surfaceGravityMs2: 3.7,
    escapeVelocityKms: 4.3,
    rotationPeriodHours: 1407.6,
    orbitalPeriodDays: 88.0,
    orbitalEccentricity: 0.206,
    orbitalInclinationDeg: 7.0,
    meanTempC: 167,
    confirmedMoons: 0,
    ringSystem: false,
    geometricAlbedo: 0.142,
    sourceCitation: 'NASA Goddard Planetary Fact Sheet (NSSDC)',
  },
  venus: {
    id: 'venus',
    name: 'Venus',
    equatorialDiameterKm: 12104,
    mass1e24Kg: 4.87,
    meanDensityKgM3: 5243,
    surfaceGravityMs2: 8.87,
    escapeVelocityKms: 10.36,
    rotationPeriodHours: -5832.5,
    orbitalPeriodDays: 224.7,
    orbitalEccentricity: 0.007,
    orbitalInclinationDeg: 3.39,
    meanTempC: 464,
    confirmedMoons: 0,
    ringSystem: false,
    geometricAlbedo: 0.689,
    sourceCitation: 'NASA Goddard Planetary Fact Sheet (NSSDC)',
  },
  earth: {
    id: 'earth',
    name: 'Earth',
    equatorialDiameterKm: 12756,
    mass1e24Kg: 5.97,
    meanDensityKgM3: 5514,
    surfaceGravityMs2: 9.8,
    escapeVelocityKms: 11.19,
    rotationPeriodHours: 23.93,
    orbitalPeriodDays: 365.256,
    orbitalEccentricity: 0.017,
    orbitalInclinationDeg: 0.0,
    meanTempC: 15,
    confirmedMoons: 1,
    ringSystem: false,
    geometricAlbedo: 0.434,
    sourceCitation: 'NASA Goddard Planetary Fact Sheet (NSSDC)',
  },
  moon: {
    id: 'moon',
    name: 'The Moon',
    equatorialDiameterKm: 3475,
    mass1e24Kg: 0.073,
    meanDensityKgM3: 3340,
    surfaceGravityMs2: 1.62,
    escapeVelocityKms: 2.38,
    rotationPeriodHours: 655.7,
    orbitalPeriodDays: 27.32,
    orbitalEccentricity: 0.055,
    orbitalInclinationDeg: 5.14,
    meanTempC: -20,
    confirmedMoons: 0,
    ringSystem: false,
    geometricAlbedo: 0.136,
    sourceCitation: 'NASA Goddard Moon Fact Sheet (NSSDC)',
  },
  mars: {
    id: 'mars',
    name: 'Mars',
    equatorialDiameterKm: 6792,
    mass1e24Kg: 0.642,
    meanDensityKgM3: 3934,
    surfaceGravityMs2: 3.71,
    escapeVelocityKms: 5.03,
    rotationPeriodHours: 24.62,
    orbitalPeriodDays: 687.0,
    orbitalEccentricity: 0.094,
    orbitalInclinationDeg: 1.85,
    meanTempC: -65,
    confirmedMoons: 2,
    ringSystem: false,
    geometricAlbedo: 0.17,
    sourceCitation: 'NASA Goddard Planetary Fact Sheet (NSSDC)',
  },
  jupiter: {
    id: 'jupiter',
    name: 'Jupiter',
    equatorialDiameterKm: 142984,
    mass1e24Kg: 1898.0,
    meanDensityKgM3: 1326,
    surfaceGravityMs2: 23.1,
    escapeVelocityKms: 59.5,
    rotationPeriodHours: 9.93,
    orbitalPeriodDays: 4331,
    orbitalEccentricity: 0.049,
    orbitalInclinationDeg: 1.3,
    meanTempC: -110,
    confirmedMoons: 95,
    ringSystem: true,
    geometricAlbedo: 0.538,
    sourceCitation: 'NASA Goddard Planetary Fact Sheet (NSSDC)',
  },
  saturn: {
    id: 'saturn',
    name: 'Saturn',
    equatorialDiameterKm: 120536,
    mass1e24Kg: 568.0,
    meanDensityKgM3: 687,
    surfaceGravityMs2: 9.0,
    escapeVelocityKms: 35.5,
    rotationPeriodHours: 10.7,
    orbitalPeriodDays: 10747,
    orbitalEccentricity: 0.052,
    orbitalInclinationDeg: 2.49,
    meanTempC: -140,
    confirmedMoons: 146,
    ringSystem: true,
    geometricAlbedo: 0.499,
    sourceCitation: 'NASA Goddard Planetary Fact Sheet (NSSDC)',
  },
  uranus: {
    id: 'uranus',
    name: 'Uranus',
    equatorialDiameterKm: 51118,
    mass1e24Kg: 86.8,
    meanDensityKgM3: 1270,
    surfaceGravityMs2: 8.7,
    escapeVelocityKms: 21.3,
    rotationPeriodHours: -17.24,
    orbitalPeriodDays: 30589,
    orbitalEccentricity: 0.047,
    orbitalInclinationDeg: 0.77,
    meanTempC: -195,
    confirmedMoons: 28,
    ringSystem: true,
    geometricAlbedo: 0.488,
    sourceCitation: 'NASA Goddard Planetary Fact Sheet (NSSDC)',
  },
  neptune: {
    id: 'neptune',
    name: 'Neptune',
    equatorialDiameterKm: 49528,
    mass1e24Kg: 102.0,
    meanDensityKgM3: 1638,
    surfaceGravityMs2: 11.0,
    escapeVelocityKms: 23.5,
    rotationPeriodHours: 16.11,
    orbitalPeriodDays: 59800,
    orbitalEccentricity: 0.01,
    orbitalInclinationDeg: 1.77,
    meanTempC: -200,
    confirmedMoons: 16,
    ringSystem: true,
    geometricAlbedo: 0.442,
    sourceCitation: 'NASA Goddard Planetary Fact Sheet (NSSDC)',
  },
};

export const NASA_DSO_REFERENCE_SPECS: Record<string, NasaDsoReferenceSpec> = {
  m31: {
    id: 'm31',
    ngcDesignation: 'NGC 224',
    messierDesignation: 'M31',
    objectClass: 'SA(s)b Spiral Galaxy',
    angularSizeArcmin: "178' × 63'",
    surfaceBrightnessMagArcmin2: 13.5,
    distanceLy: '2.537M ly',
    sourceCitation: 'NASA/IPAC Extragalactic Database (NED)',
  },
  m42: {
    id: 'm42',
    ngcDesignation: 'NGC 1976',
    messierDesignation: 'M42',
    objectClass: 'Diffuse H II Emission Nebula',
    angularSizeArcmin: "85' × 60'",
    surfaceBrightnessMagArcmin2: 11.0,
    distanceLy: '1,344 ly',
    sourceCitation: 'NASA Spitzer/Hubble Messier Catalog',
  },
  m45: {
    id: 'm45',
    ngcDesignation: 'Melotte 22',
    messierDesignation: 'M45',
    objectClass: 'Open Star Cluster + Reflection Nebula',
    angularSizeArcmin: "110'",
    surfaceBrightnessMagArcmin2: 10.2,
    distanceLy: '444 ly',
    sourceCitation: 'NASA/IPAC IRSA & Gaia DR3 Open Cluster Ref',
  },
  m1: {
    id: 'm1',
    ngcDesignation: 'NGC 1952',
    messierDesignation: 'M1',
    objectClass: 'Pulsar Wind Supernova Remnant',
    angularSizeArcmin: "6' × 4'",
    surfaceBrightnessMagArcmin2: 11.8,
    distanceLy: '6,500 ly',
    sourceCitation: 'NASA Chandra/Hubble Messier Reference',
  },
  m13: {
    id: 'm13',
    ngcDesignation: 'NGC 6205',
    messierDesignation: 'M13',
    objectClass: 'Class V Globular Cluster',
    angularSizeArcmin: "20'",
    surfaceBrightnessMagArcmin2: 11.5,
    distanceLy: '22,200 ly',
    sourceCitation: 'NASA Hubble Globular Cluster Catalog',
  },
  m57: {
    id: 'm57',
    ngcDesignation: 'NGC 6720',
    messierDesignation: 'M57',
    objectClass: 'Bipolar Planetary Nebula',
    angularSizeArcmin: "1.4' × 1.0'",
    surfaceBrightnessMagArcmin2: 9.3,
    distanceLy: '2,570 ly',
    sourceCitation: 'NASA JWST/Hubble Planetary Nebula Archive',
  },
  m51: {
    id: 'm51',
    ngcDesignation: 'NGC 5194',
    messierDesignation: 'M51',
    objectClass: 'SA(s)bc Interacting Spiral Galaxy',
    angularSizeArcmin: "11' × 7'",
    surfaceBrightnessMagArcmin2: 12.9,
    distanceLy: '31M ly',
    sourceCitation: 'NASA/IPAC Extragalactic Database (NED)',
  },
  m8: {
    id: 'm8',
    ngcDesignation: 'NGC 6523',
    messierDesignation: 'M8',
    objectClass: 'Giant H II Star-Forming Region',
    angularSizeArcmin: "90' × 40'",
    surfaceBrightnessMagArcmin2: 12.4,
    distanceLy: '4,100 ly',
    sourceCitation: 'NASA Hubble/ESO Messier Reference',
  },
};

export function computeOpticsRequirement(params: {
  id: string;
  category: 'Planet' | 'Moon' | 'Star' | 'Galaxy' | 'Nebula' | 'Cluster';
  magnitude: number;
  moonIlluminationPct: number;
  moonAltitudeDeg: number;
  elongationDeg?: number;
}): OpticsRequirement {
  const { id, category, magnitude, moonIlluminationPct, moonAltitudeDeg, elongationDeg } = params;
  const highMoonGlare = moonAltitudeDeg > 5 && moonIlluminationPct >= 65;

  if (id === 'moon' || category === 'Moon') {
    return {
      method: 'Naked Eye',
      minTelescopeZoom: 'Naked Eye · 20x+ craters',
      recommendedAperture: 'Unaided Eye / 50mm+ Scope',
      briefNote: 'Visible with naked eye; 20x+ minimum telescope zoom resolves lunar craters.',
    };
  }

  if (id === 'venus') {
    const tooClose = elongationDeg !== undefined && elongationDeg < 10;
    return {
      method: tooClose ? 'Binoculars' : 'Naked Eye',
      minTelescopeZoom: 'Naked Eye · 25x+ phases',
      recommendedAperture: 'Unaided Eye / 60mm+ Scope',
      briefNote: tooClose
        ? 'Very close to Sun glare; use caution — 25x+ telescope zoom reveals disk phase.'
        : 'Easily visible with naked eye; 25x+ minimum telescope zoom resolves disk phases.',
    };
  }

  if (id === 'mercury') {
    const tightElong = elongationDeg !== undefined && elongationDeg < 14;
    return {
      method: tightElong ? 'Binoculars' : 'Naked Eye',
      minTelescopeZoom: tightElong ? 'Binoculars 7x · 40x+ min' : 'Naked Eye · 40x+ phases',
      recommendedAperture: '7x50 Binoculars / 70mm+ Scope',
      briefNote: tightElong
        ? 'Low in twilight glare: 7x+ binoculars recommended; 40x+ telescope zoom shows phase.'
        : 'Visible low in twilight with naked eye; 40x+ minimum telescope zoom shows phase.',
    };
  }

  if (id === 'mars') {
    return {
      method: 'Naked Eye',
      minTelescopeZoom: 'Naked Eye · 80x+ surface',
      recommendedAperture: 'Unaided Eye / 90mm+ Scope',
      briefNote: 'Visible as a reddish star to naked eye; 80x+ minimum telescope zoom resolves disk.',
    };
  }

  if (id === 'jupiter') {
    return {
      method: 'Naked Eye',
      minTelescopeZoom: 'Naked Eye · 35x+ bands',
      recommendedAperture: 'Unaided Eye / 60mm+ Scope',
      briefNote: 'Visible with naked eye; 10x shows 4 moons, 35x+ telescope zoom min for cloud belts.',
    };
  }

  if (id === 'saturn') {
    return {
      method: 'Naked Eye',
      minTelescopeZoom: 'Naked Eye · 25x+ rings',
      recommendedAperture: 'Unaided Eye / 60mm+ Scope',
      briefNote: 'Visible with naked eye; 25x+ minimum telescope zoom required to see rings.',
    };
  }

  if (id === 'uranus') {
    return {
      method: 'Binoculars',
      minTelescopeZoom: 'Binoculars 10x · 35x+ min',
      recommendedAperture: '10x50 Binoculars / 70mm Scope',
      briefNote: highMoonGlare
        ? 'Telescope/binoculars needed in bright moonlight (35x+ min; 100x+ resolves cyan disk).'
        : 'Practically invisible to naked eye in city glow; 10x binoculars or 35x+ telescope zoom min.',
    };
  }

  if (id === 'neptune') {
    return {
      method: 'Telescope Required',
      minTelescopeZoom: 'Telescope req. · 50x+ min',
      recommendedAperture: '80mm+ Refractor / 130mm Reflector',
      briefNote: 'Not visible to naked eye (mag ~7.8); telescope required with 50x+ min zoom (120x+ for disk).',
    };
  }

  // Deep-Sky Objects
  if (id === 'm45') {
    return {
      method: 'Naked Eye',
      minTelescopeZoom: 'Naked Eye · 10x–20x wide',
      recommendedAperture: 'Unaided Eye / 7x50 Binoculars',
      briefNote: 'Visible with naked eye ("Seven Sisters"); 10x–20x widefield reveals 50+ stars.',
    };
  }

  if (id === 'm31') {
    return {
      method: highMoonGlare ? 'Binoculars' : 'Naked Eye',
      minTelescopeZoom: highMoonGlare ? '7x50 Binoculars · 20x+ min' : 'Naked Eye (dark) · 20x+ min',
      recommendedAperture: '7x50 Binoculars / 70mm Scope',
      briefNote: highMoonGlare
        ? 'Bright Moon washes out core: 7x50 binoculars or 20x+ widefield telescope zoom needed.'
        : 'Faint naked-eye oval in dark skies; 20x+ telescope or 7x50 binoculars shows bright core.',
    };
  }

  if (id === 'm42') {
    return {
      method: highMoonGlare ? 'Binoculars' : 'Naked Eye',
      minTelescopeZoom: highMoonGlare ? '10x Binoculars · 25x+ min' : 'Naked Eye · 25x+ Trapezium',
      recommendedAperture: '7x50 Binoculars / 70mm Scope',
      briefNote: highMoonGlare
        ? 'Moon glare softens nebula: 10x binoculars or 25x+ telescope zoom resolves Trapezium stars.'
        : 'Hazy patch to naked eye in Orion’s Sword; 25x+ min telescope zoom resolves Trapezium.',
    };
  }

  if (id === 'm13') {
    return {
      method: 'Telescope Required',
      minTelescopeZoom: 'Telescope req. · 35x+ min',
      recommendedAperture: '80mm+ Scope (150mm to resolve)',
      briefNote: 'Too faint for naked eye; 10x binoculars show smudge, 35x+ telescope min resolves stars.',
    };
  }

  if (id === 'm8') {
    return {
      method: 'Binoculars',
      minTelescopeZoom: '10x Binoculars · 25x+ min',
      recommendedAperture: '10x50 Binoculars / 80mm Scope',
      briefNote: 'Needs dark skies for naked eye; 10x binoculars or 25x+ telescope zoom recommended.',
    };
  }

  if (id === 'm1') {
    return {
      method: 'Telescope Required',
      minTelescopeZoom: 'Telescope req. · 40x+ min',
      recommendedAperture: '100mm+ Telescope (dark sky)',
      briefNote: 'Not visible to naked eye (mag 8.4); telescope required with 40x+ minimum zoom.',
    };
  }

  if (id === 'm51') {
    return {
      method: 'Telescope Required',
      minTelescopeZoom: 'Telescope req. · 45x+ min',
      recommendedAperture: '114mm+ Telescope (dark sky)',
      briefNote: 'Not visible to naked eye (mag 8.4); telescope required with 45x+ min zoom for dual cores.',
    };
  }

  if (id === 'm57') {
    return {
      method: 'Telescope Required',
      minTelescopeZoom: 'Telescope req. · 60x+ min',
      recommendedAperture: '100mm+ Telescope',
      briefNote: 'Not visible to naked eye (mag 8.8); telescope required with 60x+ min zoom to see the ring.',
    };
  }

  // Generic magnitude fallback
  if (magnitude <= 4.5 && !highMoonGlare) {
    return {
      method: 'Naked Eye',
      minTelescopeZoom: 'Naked Eye · 20x+ detail',
      recommendedAperture: 'Unaided Eye',
      briefNote: 'Visible with naked eye; 20x+ telescope zoom enhances structural detail.',
    };
  }
  if (magnitude <= 6.2) {
    return {
      method: 'Binoculars',
      minTelescopeZoom: '10x Binoculars · 25x+ min',
      recommendedAperture: '10x50 Binoculars / 70mm Scope',
      briefNote: 'Binoculars or small telescope (25x+ min zoom) recommended.',
    };
  }
  return {
    method: 'Telescope Required',
    minTelescopeZoom: 'Telescope req. · 50x+ min',
    recommendedAperture: '100mm+ Telescope',
    briefNote: 'Not visible to naked eye; telescope required with 50x+ minimum zoom.',
  };
}

// ============================================================================
// NASA / JPL CNEOS & SMASSII ASTEROID TAXONOMY, ORBITAL FAMILIES & MISSIONS
// ============================================================================

export interface AsteroidSpectralType {
  id: string;
  code: string;
  name: string;
  fractionOfKnown: string;
  albedoRange: string;
  typicalDensityGcm3: string;
  composition: string;
  parentRegion: string;
  colorHex: string;
  exampleAsteroids: string[];
  scientificSignificance: string;
  sourceCitation: string;
}

export interface AsteroidOrbitalFamily {
  id: string;
  name: string;
  abbreviation: string;
  orbitalBounds: string;
  earthCrossing: boolean;
  populationNotes: string;
  hazardCriteria: string;
  examples: string[];
  sourceCitation: string;
}

export interface NotableAsteroidSpec {
  id: string;
  designation: string;
  name: string;
  spectralType: string;
  orbitalFamily: string;
  diameterKm: string;
  densityGcm3: number;
  rotationHours: number;
  albedo: number;
  visualMagRange: string;
  typicalMag: number;
  raHoursRef: number;
  decDegRef: number;
  orbitAuRange: string;
  nasaMission: string;
  isPotentiallyHazardous: boolean;
  opticsMethod: ObservationMethod;
  minTelescopeZoom: string;
  opticsNote: string;
  summary: string;
  sourceCitation: string;
}

export interface MeteorShowerSpec {
  id: string;
  name: string;
  iauCode: string;
  parentBody: string;
  parentType: 'Comet' | 'Asteroid' | 'Extinct Comet / Asteroid';
  activeWindow: string;
  peakDateLabel: string;
  peakMonth: number; // 0-indexed (0 = Jan, 11 = Dec)
  peakDay: number;
  windowDays: number;
  zhr: string;
  entryVelocityKms: number;
  radiantRaHours: number;
  radiantDecDeg: number;
  constellation: string;
  summary: string;
  sourceCitation: string;
}

export const ASTEROID_SPECTRAL_TYPES: AsteroidSpectralType[] = [
  {
    id: 'c-type',
    code: 'C-type',
    name: 'Carbonaceous (Chondrite)',
    fractionOfKnown: '~75% of all known asteroids',
    albedoRange: '0.03 – 0.09 (coal-dark)',
    typicalDensityGcm3: '1.2 – 2.2 g/cm³',
    composition: 'Hydrated clay minerals (phyllosilicates), carbon compounds, organics, trace water ice.',
    parentRegion: 'Outer Main Asteroid Belt (> 2.7 AU)',
    colorHex: '#64748b',
    exampleAsteroids: ['1 Ceres', '101955 Bennu (B-subtype)', '162173 Ryugu', '253 Mathilde'],
    scientificSignificance:
      'Preserves unaltered proto-solar chemistry; prime carriers of prebiotic organics and water to early Earth.',
    sourceCitation: 'NASA SMASSII Taxonomy & OSIRIS-REx / Hayabusa2 Science Teams',
  },
  {
    id: 's-type',
    code: 'S-type',
    name: 'Silicaceous (Stony-Iron Silicate)',
    fractionOfKnown: '~17% of known asteroids',
    albedoRange: '0.10 – 0.22 (moderately bright)',
    typicalDensityGcm3: '2.0 – 3.0 g/cm³',
    composition: 'Iron- and magnesium-rich silicates (olivine, pyroxene) mixed with metallic nickel-iron.',
    parentRegion: 'Inner Main Asteroid Belt (< 2.5 AU) & NEAs',
    colorHex: '#f59e0b',
    exampleAsteroids: ['433 Eros', '25143 Itokawa', '243 Ida', '65803 Didymos', '99942 Apophis (Sq)'],
    scientificSignificance:
      'Parent bodies of ordinary chondrite meteorites (most common falls on Earth); NASA DART and NEAR targets.',
    sourceCitation: 'NASA JPL Small-Body Database & SMASSII Classification',
  },
  {
    id: 'm-type',
    code: 'M-type',
    name: 'Metallic (Nickel-Iron Core)',
    fractionOfKnown: '~5% – 8% (third major class)',
    albedoRange: '0.10 – 0.18 (high radar albedo)',
    typicalDensityGcm3: '3.5 – 5.3 g/cm³',
    composition: 'Metallic iron-nickel alloy with localized pyroxene / enstatite silicate mixtures.',
    parentRegion: 'Middle Main Asteroid Belt (~2.7 – 3.0 AU)',
    colorHex: '#38bdf8',
    exampleAsteroids: ['16 Psyche', '21 Lutetia', '216 Kleopatra'],
    scientificSignificance:
      'Thought to be exposed planetary cores stripped of rocky mantles by giant early-solar-system impacts; target of NASA Psyche mission.',
    sourceCitation: 'NASA Psyche Mission / JPL Radar Astronomy',
  },
  {
    id: 'v-type',
    code: 'V-type',
    name: 'Vestoid (Basaltic Crust)',
    fractionOfKnown: 'Rare (~6% near Vesta family)',
    albedoRange: '0.30 – 0.42 (highly reflective)',
    typicalDensityGcm3: '3.2 – 3.5 g/cm³',
    composition: 'Volcanic basaltic crust rich in pyroxene, matching HED (howardite-eucrite-diogenite) meteorites.',
    parentRegion: 'Vesta Dynamical Family (~2.36 AU) & basaltic NEAs',
    colorHex: '#e2e8f0',
    exampleAsteroids: ['4 Vesta', '3908 Nyx', '1459 Magnya'],
    scientificSignificance:
      'Crustal debris excavated from giant Rheasilvia impact basin on protoplanet 4 Vesta, observed up close by NASA Dawn.',
    sourceCitation: 'NASA Dawn Mission / HED Meteorite Spectroscopy',
  },
  {
    id: 'd-p-type',
    code: 'D / P-type',
    name: 'Primitive Organic-Rich (Outer Belt / Trojan)',
    fractionOfKnown: 'Dominant among Jupiter Trojans',
    albedoRange: '0.02 – 0.06 (reddish-black)',
    typicalDensityGcm3: '0.8 – 1.5 g/cm³',
    composition: 'Carbon-rich kerogen organics, anhydrous silicates, and subsurface volatile ices.',
    parentRegion: 'Outer Belt (> 3.2 AU), Jupiter Trojans (5.2 AU), Hildas',
    colorHex: '#f87171',
    exampleAsteroids: ['624 Hektor', '3548 Eurybates', '65 Cybele'],
    scientificSignificance:
      'Fossils of giant-planet migration studied by NASA Lucy spacecraft across L4 and L5 Trojan swarms.',
    sourceCitation: 'NASA Lucy Mission / JPL Small-Body Archive',
  },
  {
    id: 'e-type',
    code: 'E-type',
    name: 'Enstatite Achondrite (High-Albedo)',
    fractionOfKnown: 'Rare (~1% Hungaria Group)',
    albedoRange: '0.35 – 0.60+ (brightest stony class)',
    typicalDensityGcm3: '2.4 – 2.9 g/cm³',
    composition: 'Iron-free enstatite (MgSiO3) silicate and oldhamite sulfides formed under strongly reducing conditions.',
    parentRegion: 'Innermost Hungaria Belt (~1.8 – 2.0 AU)',
    colorHex: '#bae6fd',
    exampleAsteroids: ['44 Nysa', '2867 Steins', '434 Hungaria'],
    scientificSignificance:
      'Links high-temperature inner protoplanetary disk condensation to aubrite enstatite meteorites.',
    sourceCitation: 'ESA Rosetta / NASA IRTF SpeX Spectral Archive',
  },
];

export const ASTEROID_ORBITAL_FAMILIES: AsteroidOrbitalFamily[] = [
  {
    id: 'main-belt',
    name: 'Main Asteroid Belt',
    abbreviation: 'MBA',
    orbitalBounds: 'a = 2.1 – 3.3 AU (between Mars & Jupiter)',
    earthCrossing: false,
    populationNotes: 'Over 1.3 million tracked bodies sculpted by Jupiter Kirkwood orbital resonances (3:1, 5:2, 2:1).',
    hazardCriteria: 'Dynamically stable; collisions inject fragments via resonances into Earth-crossing orbits.',
    examples: ['1 Ceres', '4 Vesta', '2 Pallas', '16 Psyche'],
    sourceCitation: 'NASA JPL Center for Near-Earth Object Studies (CNEOS)',
  },
  {
    id: 'apollo',
    name: 'Apollo Group (Earth-Crossing NEAs)',
    abbreviation: 'APO',
    orbitalBounds: 'a >= 1.0 AU, perihelion q <= 1.017 AU',
    earthCrossing: true,
    populationNotes: '~62% of all discovered Near-Earth Asteroids; orbits spend majority of time outside 1 AU but dip inside Earth orbit.',
    hazardCriteria: 'Houses the majority of close Earth flybys and Potentially Hazardous Asteroids.',
    examples: ['101955 Bennu', '162173 Ryugu', '65803 Didymos', '1862 Apollo'],
    sourceCitation: 'NASA CNEOS Orbit Classification Definitions',
  },
  {
    id: 'aten',
    name: 'Aten Group (Earth-Crossing Interior)',
    abbreviation: 'ATE',
    orbitalBounds: 'a < 1.0 AU, aphelion Q > 0.983 AU',
    earthCrossing: true,
    populationNotes: '~7% of NEAs; orbital periods shorter than 1 Earth year while still intersecting Earth’s orbit near aphelion.',
    hazardCriteria: 'Harder to detect optically near solar elongation; monitored via NEOWISE / NEO Surveyor.',
    examples: ['99942 Apophis', '2062 Aten', '3753 Cruithne'],
    sourceCitation: 'NASA CNEOS Orbit Classification Definitions',
  },
  {
    id: 'amor',
    name: 'Amor Group (Earth-Approaching Exterior)',
    abbreviation: 'AMO',
    orbitalBounds: 'a > 1.0 AU, 1.017 < q <= 1.30 AU',
    earthCrossing: false,
    populationNotes: '~29% of NEAs; graze outside Earth’s orbit between Mars and Earth without crossing 1 AU.',
    hazardCriteria: 'Do not cross Earth’s orbit today, though planetary perturbations can turn Amors into Apollos.',
    examples: ['433 Eros', '1221 Amor', '1036 Ganymed'],
    sourceCitation: 'NASA CNEOS Orbit Classification Definitions',
  },
  {
    id: 'atira',
    name: 'Atira / Interior-to-Earth Objects',
    abbreviation: 'IEO',
    orbitalBounds: 'Aphelion Q < 0.983 AU (entirely inside Earth’s orbit)',
    earthCrossing: false,
    populationNotes: '< 1% of known NEAs due to severe twilight glare observational bias.',
    hazardCriteria: 'No immediate Earth crossing unless perturbed outward by Venus/Mercury.',
    examples: ['163693 Atira', '594913 ꞌAylóꞌchaxnim'],
    sourceCitation: 'NASA CNEOS Orbit Classification Definitions',
  },
  {
    id: 'pha',
    name: 'Potentially Hazardous Asteroids',
    abbreviation: 'PHA',
    orbitalBounds: 'Earth MOID <= 0.05 AU (~7.48M km) & Abs Mag H <= 22.0',
    earthCrossing: true,
    populationNotes: '~2,400+ cataloged objects >= ~140 meters wide capable of regional impact devastation.',
    hazardCriteria: 'NASA Planetary Defense Coordination Office tracks ephemerides 100+ years ahead on Sentry.',
    examples: ['99942 Apophis', '101955 Bennu', '4179 Toutatis'],
    sourceCitation: 'NASA Planetary Defense Coordination Office (PDCO)',
  },
  {
    id: 'trojans',
    name: 'Jupiter Trojans (L4 / L5 Swarms)',
    abbreviation: 'TJN',
    orbitalBounds: 'a ~ 5.20 AU, co-orbital +-60 deg ahead/behind Jupiter',
    earthCrossing: false,
    populationNotes: 'Dark D/P/C-type primordial bodies trapped around stable Lagrange points L4 ("Greek") & L5 ("Trojan").',
    hazardCriteria: 'Trapped in Jupiter 1:1 mean-motion resonance; zero Earth hazard.',
    examples: ['624 Hektor', '3548 Eurybates', '11351 Leucus'],
    sourceCitation: 'NASA Lucy Mission / Minor Planet Center',
  },
  {
    id: 'centaurs',
    name: 'Centaurs (Outer Giant-Crossing Bodies)',
    abbreviation: 'CEN',
    orbitalBounds: '5.2 AU < a < 30.1 AU (between Jupiter & Neptune)',
    earthCrossing: false,
    populationNotes: 'Hybrid ice-rock planetesimals migrating inward from the Kuiper Belt; some develop cometary comas or rings.',
    hazardCriteria: 'Dynamically short-lived (< 10 Myr) orbits steered by giant planets.',
    examples: ['2060 Chiron', '10199 Chariklo', '5145 Pholus'],
    sourceCitation: 'NASA JPL Small-Body Database',
  },
];

export const NOTABLE_NASA_ASTEROIDS: NotableAsteroidSpec[] = [
  {
    id: 'ast-vesta',
    designation: '4 Vesta',
    name: '4 Vesta',
    spectralType: 'V-type (Basaltic)',
    orbitalFamily: 'Main Asteroid Belt',
    diameterKm: '525 km (mean)',
    densityGcm3: 3.456,
    rotationHours: 5.34,
    albedo: 0.423,
    visualMagRange: '5.1 – 8.5 mag',
    typicalMag: 6.2,
    raHoursRef: 13.8,
    decDegRef: -8.5,
    orbitAuRange: '2.15 – 2.57 AU',
    nasaMission: 'NASA Dawn (Orbited 2011–2012)',
    isPotentiallyHazardous: false,
    opticsMethod: 'Binoculars',
    minTelescopeZoom: '10x Binoculars · 25x+ min',
    opticsNote: 'Brightest asteroid in Earth’s sky! Borderline naked-eye (mag 5.1) at opposition; 10x50 binoculars or 25x+ telescope zoom tracks its motion easily.',
    summary: 'Second-most massive Main Belt body; differentiated rocky protoplanet with iron core and the 500-km Rheasilvia crater.',
    sourceCitation: 'NASA Dawn / NSSDC Asteroid Fact Sheet',
  },
  {
    id: 'ast-ceres',
    designation: '1 Ceres (Dwarf Planet)',
    name: '1 Ceres',
    spectralType: 'C / G-type (Carbonaceous)',
    orbitalFamily: 'Main Asteroid Belt',
    diameterKm: '939.4 km',
    densityGcm3: 2.162,
    rotationHours: 9.07,
    albedo: 0.09,
    visualMagRange: '6.7 – 9.3 mag',
    typicalMag: 7.4,
    raHoursRef: 19.2,
    decDegRef: -22.4,
    orbitAuRange: '2.55 – 2.98 AU',
    nasaMission: 'NASA Dawn (Orbited 2015–2018)',
    isPotentiallyHazardous: false,
    opticsMethod: 'Telescope Required',
    minTelescopeZoom: '10x50 Binoculars · 30x+ min',
    opticsNote: 'Too faint for naked eye (mag ~7.0); steady 10x50 binoculars or 30x+ minimum telescope zoom resolves Ceres cleanly.',
    summary: 'Largest object in the Asteroid Belt (~1/3 of belt total mass), harboring hydrated salts and subsurface cryovolcanic brines.',
    sourceCitation: 'NASA Dawn / NSSDC Asteroid Fact Sheet',
  },
  {
    id: 'ast-pallas',
    designation: '2 Pallas',
    name: '2 Pallas',
    spectralType: 'B-type (Carbonaceous)',
    orbitalFamily: 'Main Asteroid Belt (34.8° tilt)',
    diameterKm: '512 km',
    densityGcm3: 2.92,
    rotationHours: 7.81,
    albedo: 0.155,
    visualMagRange: '6.5 – 10.6 mag',
    typicalMag: 8.2,
    raHoursRef: 16.4,
    decDegRef: 14.2,
    orbitAuRange: '2.13 – 3.41 AU',
    nasaMission: 'Keck / Hubble Adaptive Optics Survey',
    isPotentiallyHazardous: false,
    opticsMethod: 'Telescope Required',
    minTelescopeZoom: 'Telescope req. · 35x+ min',
    opticsNote: 'Not visible to naked eye; telescope required with 35x+ minimum zoom and finder chart.',
    summary: 'Third-largest Main Belt asteroid traveling on a remarkably inclined 34.8° orbit with heavily cratered golf-ball topography.',
    sourceCitation: 'NASA JPL Small-Body Database',
  },
  {
    id: 'ast-psyche',
    designation: '16 Psyche',
    name: '16 Psyche',
    spectralType: 'M-type (Metallic Core)',
    orbitalFamily: 'Main Asteroid Belt',
    diameterKm: '222 km',
    densityGcm3: 3.9,
    rotationHours: 4.2,
    albedo: 0.12,
    visualMagRange: '9.2 – 12.1 mag',
    typicalMag: 10.1,
    raHoursRef: 4.8,
    decDegRef: 19.5,
    orbitAuRange: '2.52 – 3.33 AU',
    nasaMission: 'NASA Psyche Spacecraft (En route, arrives 2029)',
    isPotentiallyHazardous: false,
    opticsMethod: 'Telescope Required',
    minTelescopeZoom: 'Telescope req. · 60x+ min',
    opticsNote: 'Not visible to naked eye (mag ~10); 150mm+ telescope with 60x+ minimum zoom needed.',
    summary: 'Massive metal-rich asteroid believed to be the stripped metallic-silicate core of an ancient protoplanet.',
    sourceCitation: 'NASA Psyche Mission / JPL',
  },
  {
    id: 'ast-bennu',
    designation: '101955 Bennu',
    name: '101955 Bennu',
    spectralType: 'B / C-type (Carbonaceous Rubble)',
    orbitalFamily: 'Apollo NEA (PHA)',
    diameterKm: '0.490 km (490 m)',
    densityGcm3: 1.19,
    rotationHours: 4.3,
    albedo: 0.044,
    visualMagRange: '12 – 21+ mag',
    typicalMag: 19.5,
    raHoursRef: 11.2,
    decDegRef: -3.2,
    orbitAuRange: '0.897 – 1.356 AU',
    nasaMission: 'NASA OSIRIS-REx (Sample returned Sept 2023)',
    isPotentiallyHazardous: true,
    opticsMethod: 'Telescope Required',
    minTelescopeZoom: 'Large Research Scope · 180x+ min',
    opticsNote: 'Extremely dark (4.4% albedo); invisible to naked eye and backyard scopes except brief close approaches on 200mm+ astrographs.',
    summary: 'Loosely bound carbonaceous rubble pile sampled by NASA OSIRIS-REx; returned pristine carbon, phosphates, and water-bearing clay to Earth.',
    sourceCitation: 'NASA OSIRIS-REx & CNEOS Sentry',
  },
  {
    id: 'ast-apophis',
    designation: '99942 Apophis',
    name: '99942 Apophis',
    spectralType: 'Sq-type (Silicaceous)',
    orbitalFamily: 'Aten -> Apollo (2029) PHA',
    diameterKm: '0.370 km (370 m)',
    densityGcm3: 3.2,
    rotationHours: 30.56,
    albedo: 0.23,
    visualMagRange: '3.1 (Apr 13 2029) – 20+ mag',
    typicalMag: 18.2,
    raHoursRef: 9.6,
    decDegRef: 12.1,
    orbitAuRange: '0.746 – 1.099 AU',
    nasaMission: 'NASA OSIRIS-APEX (Rendezvous Apr 2029)',
    isPotentiallyHazardous: true,
    opticsMethod: 'Telescope Required',
    minTelescopeZoom: 'Naked Eye on Apr 13, 2029 · Else 160x+',
    opticsNote: 'Normally mag 18+ (large observatories only), EXCEPT on April 13, 2029 when it passes 31,600 km from Earth at mag ~3.1 — clearly visible to the naked eye!',
    summary: 'Will make the closest historic pass of an asteroid this size inside geostationary satellite altitude on April 13, 2029 (zero impact risk for 100+ years).',
    sourceCitation: 'NASA CNEOS & OSIRIS-APEX',
  },
  {
    id: 'ast-didymos',
    designation: '65803 Didymos & Dimorphos',
    name: '65803 Didymos Binary',
    spectralType: 'S-type (Stony)',
    orbitalFamily: 'Apollo Binary NEA (PHA)',
    diameterKm: '0.78 km + 0.16 km moonlet',
    densityGcm3: 2.17,
    rotationHours: 2.26,
    albedo: 0.15,
    visualMagRange: '14.2 – 19.5 mag',
    typicalMag: 16.5,
    raHoursRef: 6.1,
    decDegRef: 21.0,
    orbitAuRange: '1.013 – 2.275 AU',
    nasaMission: 'NASA DART Planetary Defense Impact (Sept 2022)',
    isPotentiallyHazardous: true,
    opticsMethod: 'Telescope Required',
    minTelescopeZoom: 'Telescope req. · 140x+ (250mm+ scope)',
    opticsNote: 'Too faint for naked eye or small binoculars; requires 250mm+ backyard CCD/visual telescope during opposition passes.',
    summary: 'Humanity’s first asteroid deflection target: NASA’s DART spacecraft shortened moonlet Dimorphos’s 11h55m orbit by 33 minutes.',
    sourceCitation: 'NASA DART Investigation Team / APL',
  },
  {
    id: 'ast-eros',
    designation: '433 Eros',
    name: '433 Eros',
    spectralType: 'S-type (Silicaceous)',
    orbitalFamily: 'Amor NEA',
    diameterKm: '34.4 × 11.2 × 11.2 km',
    densityGcm3: 2.67,
    rotationHours: 5.27,
    albedo: 0.25,
    visualMagRange: '7.1 – 14.5 mag',
    typicalMag: 10.8,
    raHoursRef: 2.1,
    decDegRef: 28.0,
    orbitAuRange: '1.133 – 1.783 AU',
    nasaMission: 'NASA NEAR Shoemaker (First asteroid orbit & landing, 2001)',
    isPotentiallyHazardous: false,
    opticsMethod: 'Telescope Required',
    minTelescopeZoom: 'Telescope req. · 50x+ min',
    opticsNote: 'Never visible to naked eye; 100mm+ telescope with 50x+ zoom detects its movement across background stars during close approaches.',
    summary: 'Peanut-shaped near-Earth monolith that became the first asteroid ever orbited and landed on by a spacecraft.',
    sourceCitation: 'NASA NEAR Shoemaker / NSSDC',
  },
  {
    id: 'ast-ryugu',
    designation: '162173 Ryugu',
    name: '162173 Ryugu',
    spectralType: 'C / Cg-type (Carbonaceous)',
    orbitalFamily: 'Apollo NEA (PHA)',
    diameterKm: '0.90 km (900 m)',
    densityGcm3: 1.19,
    rotationHours: 7.63,
    albedo: 0.045,
    visualMagRange: '15.0 – 22+ mag',
    typicalMag: 19.0,
    raHoursRef: 17.5,
    decDegRef: -16.8,
    orbitAuRange: '0.963 – 1.416 AU',
    nasaMission: 'JAXA/NASA Hayabusa2 Sample Return (2020)',
    isPotentiallyHazardous: true,
    opticsMethod: 'Telescope Required',
    minTelescopeZoom: 'Large Astrograph · 180x+ min',
    opticsNote: 'Invisible to naked eye; deep astrophotography telescopes required during favorable Earth flybys.',
    summary: 'Spinning-top diamond rubble-pile asteroid whose returned samples contained over 20 amino acids and pristine early solar water.',
    sourceCitation: 'JAXA Hayabusa2 / NASA Astromaterials Curation',
  },
];

export const METEOR_SHOWER_CATALOG: MeteorShowerSpec[] = [
  {
    id: 'ms-quadrantids',
    name: 'Quadrantids',
    iauCode: '010 QUA',
    parentBody: 'Asteroid 2003 EH1 (196256)',
    parentType: 'Asteroid',
    activeWindow: 'Dec 28 – Jan 12',
    peakDateLabel: 'Jan 3 – Jan 4',
    peakMonth: 0,
    peakDay: 4,
    windowDays: 8,
    zhr: '80 – 120 / hr (sharp 6h peak)',
    entryVelocityKms: 41,
    radiantRaHours: 15.33,
    radiantDecDeg: 49.5,
    constellation: 'Boötes',
    summary: 'Known for bright blue fireballs radiating from defunct constellation Quadrans Muralis; crisp narrow peak.',
    sourceCitation: 'NASA Meteoroid Environment Office / IAU MDC',
  },
  {
    id: 'ms-lyrids',
    name: 'Lyrids',
    iauCode: '006 LYR',
    parentBody: 'Comet C/1861 G1 (Thatcher)',
    parentType: 'Comet',
    activeWindow: 'Apr 15 – Apr 29',
    peakDateLabel: 'Apr 21 – Apr 22',
    peakMonth: 3,
    peakDay: 22,
    windowDays: 7,
    zhr: '18 – 20 / hr',
    entryVelocityKms: 49,
    radiantRaHours: 18.07,
    radiantDecDeg: 34.0,
    constellation: 'Lyra (near Vega)',
    summary: 'One of humanity’s oldest recorded showers (2,700+ years of observations), delivering fast streaks with persistent glowing trains.',
    sourceCitation: 'NASA Meteoroid Environment Office / IAU MDC',
  },
  {
    id: 'ms-eta-aquariids',
    name: 'Eta Aquariids',
    iauCode: '031 ETA',
    parentBody: 'Comet 1P/Halley',
    parentType: 'Comet',
    activeWindow: 'Apr 19 – May 28',
    peakDateLabel: 'May 5 – May 6',
    peakMonth: 4,
    peakDay: 6,
    windowDays: 14,
    zhr: '45 – 55 / hr (Southern & Tropics)',
    entryVelocityKms: 66,
    radiantRaHours: 22.53,
    radiantDecDeg: -1.0,
    constellation: 'Aquarius',
    summary: 'Ultra-fast 66 km/s debris stream from Halley’s Comet famous for long earth-grazing horizon streaks before dawn.',
    sourceCitation: 'NASA Meteoroid Environment Office / IAU MDC',
  },
  {
    id: 'ms-delta-aquariids',
    name: 'Southern Delta Aquariids',
    iauCode: '005 SDA',
    parentBody: 'Comet 96P/Machholz Complex',
    parentType: 'Comet',
    activeWindow: 'Jul 12 – Aug 23',
    peakDateLabel: 'Jul 29 – Jul 30',
    peakMonth: 6,
    peakDay: 30,
    windowDays: 14,
    zhr: '20 – 25 / hr',
    entryVelocityKms: 41,
    radiantRaHours: 22.67,
    radiantDecDeg: -16.0,
    constellation: 'Aquarius',
    summary: 'Steady summer shower overlapping with early Perseids, favoring low-northern & southern latitudes after midnight.',
    sourceCitation: 'NASA Meteoroid Environment Office / IAU MDC',
  },
  {
    id: 'ms-perseids',
    name: 'Perseids',
    iauCode: '007 PER',
    parentBody: 'Comet 109P/Swift-Tuttle',
    parentType: 'Comet',
    activeWindow: 'Jul 17 – Aug 24',
    peakDateLabel: 'Aug 12 – Aug 13',
    peakMonth: 7,
    peakDay: 12,
    windowDays: 16,
    zhr: '90 – 100 / hr (fireball-rich)',
    entryVelocityKms: 59,
    radiantRaHours: 3.2,
    radiantDecDeg: 58.0,
    constellation: 'Perseus',
    summary: 'Beloved summer fireball shower from massive 26-km Comet Swift-Tuttle; bright colorful trails across warm August nights.',
    sourceCitation: 'NASA Meteoroid Environment Office / IAU MDC',
  },
  {
    id: 'ms-draconids',
    name: 'Draconids',
    iauCode: '009 DRA',
    parentBody: 'Comet 21P/Giacobini-Zinner',
    parentType: 'Comet',
    activeWindow: 'Oct 6 – Oct 10',
    peakDateLabel: 'Oct 8',
    peakMonth: 9,
    peakDay: 8,
    windowDays: 4,
    zhr: '10 / hr (periodic outbursts)',
    entryVelocityKms: 21,
    radiantRaHours: 17.47,
    radiantDecDeg: 54.0,
    constellation: 'Draco',
    summary: 'Slow, graceful 21 km/s meteors catching up to Earth from behind — uniquely best observed right after evening twilight rather than dawn!',
    sourceCitation: 'NASA Meteoroid Environment Office / IAU MDC',
  },
  {
    id: 'ms-orionids',
    name: 'Orionids',
    iauCode: '008 ORI',
    parentBody: 'Comet 1P/Halley',
    parentType: 'Comet',
    activeWindow: 'Oct 2 – Nov 7',
    peakDateLabel: 'Oct 21 – Oct 22',
    peakMonth: 9,
    peakDay: 21,
    windowDays: 12,
    zhr: '20 / hr',
    entryVelocityKms: 66,
    radiantRaHours: 6.33,
    radiantDecDeg: 16.0,
    constellation: 'Orion',
    summary: 'Earth’s second annual crossing of Halley’s Comet debris stream; fast yellow-green meteors framing Orion after midnight.',
    sourceCitation: 'NASA Meteoroid Environment Office / IAU MDC',
  },
  {
    id: 'ms-leonids',
    name: 'Leonids',
    iauCode: '013 LEO',
    parentBody: 'Comet 55P/Tempel-Tuttle',
    parentType: 'Comet',
    activeWindow: 'Nov 6 – Nov 30',
    peakDateLabel: 'Nov 17 – Nov 18',
    peakMonth: 10,
    peakDay: 17,
    windowDays: 9,
    zhr: '15 / hr (33-yr storm cycle)',
    entryVelocityKms: 71,
    radiantRaHours: 10.13,
    radiantDecDeg: 22.0,
    constellation: 'Leo',
    summary: 'Among the fastest meteors recorded (71 km/s) on a head-on retrograde encounter; produces historic meteor storms every ~33 years.',
    sourceCitation: 'NASA Meteoroid Environment Office / IAU MDC',
  },
  {
    id: 'ms-geminids',
    name: 'Geminids',
    iauCode: '004 GEM',
    parentBody: 'Rock Comet / Asteroid 3200 Phaethon',
    parentType: 'Extinct Comet / Asteroid',
    activeWindow: 'Dec 4 – Dec 17',
    peakDateLabel: 'Dec 13 – Dec 14',
    peakMonth: 11,
    peakDay: 14,
    windowDays: 8,
    zhr: '120 – 150 / hr (strongest annual)',
    entryVelocityKms: 35,
    radiantRaHours: 7.47,
    radiantDecDeg: 32.5,
    constellation: 'Gemini (near Castor)',
    summary: 'Strongest and most reliable meteor shower of the year! Dense rocky grains from blue asteroid 3200 Phaethon create golden-green streaks.',
    sourceCitation: 'NASA Meteoroid Environment Office / IAU MDC',
  },
  {
    id: 'ms-ursids',
    name: 'Ursids',
    iauCode: '015 URS',
    parentBody: 'Comet 8P/Tuttle',
    parentType: 'Comet',
    activeWindow: 'Dec 17 – Dec 26',
    peakDateLabel: 'Dec 22',
    peakMonth: 11,
    peakDay: 22,
    windowDays: 5,
    zhr: '10 / hr',
    entryVelocityKms: 33,
    radiantRaHours: 14.47,
    radiantDecDeg: 76.0,
    constellation: 'Ursa Minor',
    summary: 'Solstice shower radiating near Polaris around the Northern Winter Solstice, circumpolar for mid-northern observers.',
    sourceCitation: 'NASA Meteoroid Environment Office / IAU MDC',
  },
];

