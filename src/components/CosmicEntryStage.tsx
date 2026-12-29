// src/components/CosmicEntryStage.tsx
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  ArrowRight,
  Cloud,
  Compass,
  Crosshair,
  Globe,
  Loader2,
  MapPin,
  Orbit,
  Radio,
  Search,
  SkipForward,
  Tag,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CURATED_OBSERVATORY_LOCATIONS,
  getSkyState,
  type ObserverLocation,
  type WeatherSnapshot,
  weatherCodeToLabel,
} from '../lib/astronomy.ts';
import {
  createCountryBordersGeometry,
  createInstantFallbackEarthTextures,
  EARTH_ASSET_PATHS,
  getSubsolarDirection,
  latLonToVec3Globe,
  MAJOR_GLOBE_LABELS,
  vec3ToLatLonGlobe,
} from '../lib/earthGlobeAssets.ts';
import {
  EARTH_CLOUDS_FRAGMENT,
  EARTH_CLOUDS_VERTEX,
  EARTH_OUTER_ATMO_FRAGMENT,
  EARTH_OUTER_ATMO_VERTEX,
  EARTH_SURFACE_FRAGMENT,
  EARTH_SURFACE_VERTEX,
} from '../lib/earthShaders.ts';
import {
  MOON_SURFACE_FRAGMENT,
  MOON_SURFACE_VERTEX,
  SUN_BEAM_FRAGMENT,
  SUN_BEAM_VERTEX,
  SUN_CHROMOSPHERE_FRAGMENT,
  SUN_CHROMOSPHERE_VERTEX,
  SUN_CORONA_FRAGMENT,
  SUN_CORONA_VERTEX,
  SUN_PHOTOSPHERE_FRAGMENT,
  SUN_PHOTOSPHERE_VERTEX,
} from '../lib/sunShaders.ts';
import {
  AURORA_FRAGMENT,
  AURORA_VERTEX,
  METEOR_FRAGMENT,
  METEOR_VERTEX,
  STARFIELD_FRAGMENT,
  STARFIELD_VERTEX,
} from '../lib/spaceEnvironmentShaders.ts';
import { searchLocalWorldCities } from '../lib/worldCities.ts';
import { CosmicAmbientEngine } from '../lib/cosmicAudio.ts';
import { acquireSafeWebGLContext } from '../lib/webglSafety.ts';
import { Canvas3DEarthFallback } from './Canvas3DEarthFallback.tsx';

export type EntryMode = 'intro' | 'onboarding';

const INTRO_PHOTO_URL = '/assets/aistudio/skytrace_earth_intro.jpg';
const INTRO_PHOTO_DURATION_MS = 2000;

interface CosmicEntryStageProps {
  mode: EntryMode;
  onIntroComplete: () => void;
  initialLocation: ObserverLocation | null;
  onConfirmLocation: (location: ObserverLocation, weather: WeatherSnapshot | null) => void;
}

interface GeocodeCandidate {
  id: number;
  label: string;
  name: string;
  country: string;
  latitude: number;
  longitude: number;
  elevation: number;
  timezone: string;
}

const INTRO_DURATION_SEC = 9.2;
const TRANSFORM_DURATION_SEC = 1.25;

interface OrbitCraftSpec {
  id: string;
  name: string;
  noradId: number;
  orbitType: string;
  inclinationDeg: number;
  defaultAltKm: number;
  defaultVelKmh: number;
  defaultFootprintKm: number;
  colorHex: number;
}

interface LiveIssFeedState {
  lat: number;
  lon: number;
  altitudeKm: number;
  velocityKmh: number;
  footprintKm: number;
  visibility: string;
  source: string;
  syncedAtMs: number;
}

interface SelectedCraftTelemetry {
  id: string;
  name: string;
  noradId: number;
  orbitType: string;
  inclinationDeg: number;
  lat: number;
  lon: number;
  altitudeKm: number;
  velocityKmh: number;
  footprintKm: number;
  visibility: string;
  source: string;
  isLive: boolean;
}

const ISS_CRAFT_SPEC: OrbitCraftSpec = {
  id: 'iss',
  name: 'ISS (ZARYA)',
  noradId: 25544,
  orbitType: 'LEO Crew Station',
  inclinationDeg: 51.6,
  defaultAltKm: 420,
  defaultVelKmh: 27580,
  defaultFootprintKm: 4510,
  colorHex: 0x38bdf8,
};

const ORBITAL_SATELLITE_SPECS: Array<{
  spec: OrbitCraftSpec;
  tiltX: number;
  rotY: number;
  radius: number;
  speed: number;
  phase: number;
}> = [
  {
    spec: {
      id: 'noaa-20',
      name: 'NOAA-20 Polar',
      noradId: 43013,
      orbitType: 'Sun-Sync Polar LEO',
      inclinationDeg: 98.7,
      defaultAltKm: 824,
      defaultVelKmh: 26810,
      defaultFootprintKm: 6180,
      colorHex: 0x22d3ee,
    },
    tiltX: 1.69,
    rotY: 0.4,
    radius: 2.38,
    speed: 0.26,
    phase: 0.4,
  },
  {
    spec: {
      id: 'hst',
      name: 'Hubble Space Telescope',
      noradId: 20580,
      orbitType: 'LEO Observatory',
      inclinationDeg: 28.5,
      defaultAltKm: 535,
      defaultVelKmh: 27320,
      defaultFootprintKm: 5040,
      colorHex: 0xa78bfa,
    },
    tiltX: 0.5,
    rotY: 1.7,
    radius: 2.32,
    speed: 0.31,
    phase: 2.1,
  },
  {
    spec: {
      id: 'sentinel-2a',
      name: 'Sentinel-2A MSI',
      noradId: 40697,
      orbitType: 'LEO Earth Imaging',
      inclinationDeg: 98.6,
      defaultAltKm: 786,
      defaultVelKmh: 26890,
      defaultFootprintKm: 5980,
      colorHex: 0x34d399,
    },
    tiltX: 1.52,
    rotY: 2.6,
    radius: 2.52,
    speed: 0.21,
    phase: 3.9,
  },
  {
    spec: {
      id: 'gps-3',
      name: 'GPS III SV04',
      noradId: 46826,
      orbitType: 'MEO Navigation',
      inclinationDeg: 55.0,
      defaultAltKm: 20200,
      defaultVelKmh: 13940,
      defaultFootprintKm: 13800,
      colorHex: 0xfbbf24,
    },
    tiltX: 0.96,
    rotY: 0.9,
    radius: 2.84,
    speed: 0.14,
    phase: 5.1,
  },
  {
    spec: {
      id: 'goes-16',
      name: 'GOES-16 Weather',
      noradId: 41866,
      orbitType: 'GEO Weather Ring',
      inclinationDeg: 0.1,
      defaultAltKm: 35786,
      defaultVelKmh: 11070,
      defaultFootprintKm: 16200,
      colorHex: 0xfb923c,
    },
    tiltX: 0.04,
    rotY: 0.0,
    radius: 3.18,
    speed: 0.08,
    phase: 1.3,
  },
];

// Pre-allocated math helpers (zero per-frame allocations)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _sunPos = new THREE.Vector3();
const _beamDir = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _beamSide = new THREE.Vector3();
const _beamNormal = new THREE.Vector3();
const _beamMat4 = new THREE.Matrix4();
const _upVec = new THREE.Vector3(0, 1, 0);
const _craftWorldPos = new THREE.Vector3();
const _nadirDir = new THREE.Vector3();
const _issTargetVec = new THREE.Vector3();
const _issLocalVec = new THREE.Vector3();

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

const latLonToVec3 = latLonToVec3Globe;

// Deep Space Milky Way Dome Texture (only faint distant pinpoint far stars + subtle galactic dust — zero bright white dots)
function createMilkyWayDomeTexture(w = 1024, h = 512): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#010308';
  ctx.fillRect(0, 0, w, h);

  // Subtle Milky Way galactic band across equirectangular dome
  for (let step = 0; step < 24; step++) {
    const u = step / 24;
    const x = u * w;
    const bandY = h * (0.46 + 0.19 * Math.sin(u * Math.PI * 2 + 0.7));
    const bandRadius = h * (0.14 + 0.05 * Math.cos(u * Math.PI * 4));
    const g = ctx.createRadialGradient(x, bandY, 0, x, bandY, bandRadius * 1.45);
    const coreWeight = Math.exp(-Math.pow((u - 0.52) / 0.16, 2));
    g.addColorStop(
      0,
      `rgba(${Math.round(52 + coreWeight * 85)}, ${Math.round(74 + coreWeight * 55)}, 185, ${(0.07 + coreWeight * 0.11).toFixed(3)})`,
    );
    g.addColorStop(0.45, `rgba(55, 48, 163, ${(0.05 + coreWeight * 0.06).toFixed(3)})`);
    g.addColorStop(1, 'rgba(1, 3, 8, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - bandRadius * 1.5, bandY - bandRadius * 1.5, bandRadius * 3, bandRadius * 3);
  }

  // Sparse faint distant pinpoint stars only (0.35px - 0.85px, low brightness)
  for (let i = 0; i < 620; i++) {
    const ux = ((i * 7919 + 13) % 10000) / 10000;
    const nearBand = i % 3 !== 0;
    const bandCenter = 0.46 + 0.19 * Math.sin(ux * Math.PI * 2 + 0.7);
    const uy = nearBand
      ? Math.max(0.02, Math.min(0.98, bandCenter + ((((i * 3571) % 1000) / 1000 - 0.5) * 0.28)))
      : ((i * 6271 + 29) % 10000) / 10000;
    const px = ux * w;
    const py = uy * h;
    const bright = 0.10 + ((i * 1997) % 100) / 360;
    ctx.fillStyle =
      i % 7 === 0
        ? `rgba(147,197,253,${bright.toFixed(2)})`
        : i % 11 === 0
          ? `rgba(216,180,254,${bright.toFixed(2)})`
          : `rgba(226,232,240,${bright.toFixed(2)})`;
    const sz = i % 37 === 0 ? 0.9 : 0.55;
    ctx.fillRect(px, py, sz, sz);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function createProceduralMoonTexture(w = 512, h = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  
  // Base lunar regolith grey
  ctx.fillStyle = '#8c94a0';
  ctx.fillRect(0, 0, w, h);

  // Large lunar maria (basaltic dark plains)
  const maria = [
    { x: w * 0.42, y: h * 0.38, rx: w * 0.18, ry: h * 0.15 }, // Mare Tranquillitatis & Serenitatis
    { x: w * 0.28, y: h * 0.32, rx: w * 0.14, ry: h * 0.12 }, // Mare Imbrium
    { x: w * 0.58, y: h * 0.45, rx: w * 0.15, ry: h * 0.13 }, // Mare Fecunditatis
    { x: w * 0.35, y: h * 0.62, rx: w * 0.16, ry: h * 0.14 }, // Mare Nubium & Cognitum
    { x: w * 0.72, y: h * 0.35, rx: w * 0.12, ry: h * 0.10 }, // Mare Crisium
    { x: w * 0.18, y: h * 0.52, rx: w * 0.11, ry: h * 0.11 }, // Oceanus Procellarum
  ];
  for (const m of maria) {
    const grad = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.rx);
    grad.addColorStop(0, 'rgba(42, 48, 58, 0.85)');
    grad.addColorStop(0.65, 'rgba(64, 72, 84, 0.62)');
    grad.addColorStop(1, 'rgba(140, 148, 160, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(m.x, m.y, m.rx, m.ry, 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Cratering and highlands texture detail
  for (let i = 0; i < 180; i++) {
    const cx = ((i * 311 + 53) % w);
    const cy = ((i * 197 + 23) % h);
    const cr = 2 + (i % 16);
    const isBrightHighland = i % 2 === 0;
    const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr);
    cg.addColorStop(0, isBrightHighland ? 'rgba(215, 222, 232, 0.55)' : 'rgba(38, 44, 52, 0.65)');
    cg.addColorStop(1, 'rgba(140, 148, 160, 0)');
    ctx.fillStyle = cg;
    ctx.fillRect(cx - cr, cy - cr, cr * 2, cr * 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMoonHaloTexture(size = 128): THREE.CanvasTexture {
  const s = document.createElement('canvas');
  s.width = size;
  s.height = size;
  const ctx = s.getContext('2d')!;
  const half = size / 2;
  const g = ctx.createRadialGradient(half, half, half * 0.28, half, half, half);
  g.addColorStop(0, 'rgba(226, 238, 255, 0.42)');
  g.addColorStop(0.52, 'rgba(186, 212, 255, 0.14)');
  g.addColorStop(1, 'rgba(2, 4, 11, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(s);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const CosmicEntryStage: React.FC<CosmicEntryStageProps> = ({
  mode,
  onIntroComplete,
  initialLocation,
  onConfirmLocation,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const emblemRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const [introKey, setIntroKey] = useState(0);

  const modeRef = useRef<EntryMode>(mode);
  modeRef.current = mode;
  const onIntroCompleteRef = useRef(onIntroComplete);
  onIntroCompleteRef.current = onIntroComplete;

  // Transform state between Earth intro photo and full interactive 3D globe onboarding view
  const phaseRef = useRef<{
    stage: 'intro' | 'transforming' | 'globe' | 'diving';
    transformStartedAt: number;
    introFinished: boolean;
  }>({
    stage: 'globe',
    transformStartedAt: 0,
    introFinished: mode !== 'intro',
  });

  const [uiPhase, setUiPhase] = useState<'intro' | 'transforming' | 'globe' | 'diving'>(
    mode === 'intro' ? 'intro' : 'globe',
  );
  const uiPhaseRef = useRef(uiPhase);
  uiPhaseRef.current = uiPhase;
  const wakeSceneLoopRef = useRef<() => void>(() => {});
  const [webglReady, setWebglReady] = useState(true);

  const targetLatLonRef = useRef<{ lat: number; lon: number; hasTarget: boolean }>({
    lat: initialLocation?.latitude ?? 12.9716,
    lon: initialLocation?.longitude ?? 77.5946,
    hasTarget: Boolean(initialLocation),
  });
  const flyToRef = useRef<{ active: boolean; dir: THREE.Vector3 }>({
    active: Boolean(initialLocation),
    dir: latLonToVec3(initialLocation?.latitude ?? 12.9716, initialLocation?.longitude ?? 77.5946, 1).normalize(),
  });
  const diveRef = useRef<{ active: boolean; startedAt: number; onComplete?: () => void }>({
    active: false,
    startedAt: 0,
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodeCandidate[]>([]);
  const [searching, setSearching] = useState(false);

  const [selectedLoc, setSelectedLoc] = useState<ObserverLocation | null>(initialLocation);
  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);
  const [loadingWeather, setLoadingWeather] = useState(false);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualLat, setManualLat] = useState(initialLocation ? String(initialLocation.latitude) : '12.9141');
  const [manualLon, setManualLon] = useState(initialLocation ? String(initialLocation.longitude) : '74.8560');
  const [manualLabel, setManualLabel] = useState(initialLocation?.label ?? 'Custom Observatory Site');

  // Minimal globe overlay toggles (Earth always displays exact physical day/night terminator from the real Sun)
  const [showClouds, setShowClouds] = useState(false);
  const [showBorders, setShowBorders] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [textureStatus, setTextureStatus] = useState<'loading' | 'hd' | 'fallback'>('loading');

  const globePrefsRef = useRef({
    clouds: showClouds,
    borders: showBorders,
    labels: showLabels,
  });
  globePrefsRef.current = {
    clouds: showClouds,
    borders: showBorders,
    labels: showLabels,
  };
  const labelElsRef = useRef<Array<HTMLDivElement | null>>([]);
  const tapPinRef = useRef<(lat: number, lon: number) => void>(() => {});
  const tapSeqRef = useRef(0);
  const mountedRef = useRef(true);

  // Live ISS / Satellite interactive tracking + Ground Footprint + Cosmic Audio Synth
  const [selectedCraft, setSelectedCraft] = useState<SelectedCraftTelemetry | null>(null);
  const [followSelectedCraft, setFollowSelectedCraft] = useState(false);
  const [cosmicAudioOn, setCosmicAudioOn] = useState(false);
  const [liveKpIndex, setLiveKpIndex] = useState<number>(2.0);
  const selectedCraftIdRef = useRef<string | null>(null);
  const followCraftRef = useRef(false);
  followCraftRef.current = followSelectedCraft;
  const liveIssRef = useRef<LiveIssFeedState | null>(null);
  const cosmicAudioRef = useRef<CosmicAmbientEngine | null>(null);
  const onSelectCraftRef = useRef<(spec: OrbitCraftSpec, worldPos: THREE.Vector3, lookAtNow?: boolean) => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cosmicAudioRef.current?.dispose();
      cosmicAudioRef.current = null;
    };
  }, []);

  const completeIntroToGlobe = () => {
    if (phaseRef.current.introFinished) return;
    phaseRef.current.introFinished = true;
    phaseRef.current.stage = 'globe';
    uiPhaseRef.current = 'globe';
    setUiPhase('globe');
    wakeSceneLoopRef.current();
    onIntroCompleteRef.current();
  };

  const triggerSmoothTransformToGlobe = () => {
    completeIntroToGlobe();
  };

  // Auto-advance from the static Earth sunrise + SkyTrace logo intro into the interactive 3D globe
  useEffect(() => {
    if (uiPhase !== 'intro') return;
    const timer = window.setTimeout(() => {
      completeIntroToGlobe();
    }, INTRO_PHOTO_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [uiPhase, introKey]);

  // Sync external mode changes (e.g. clicking location pill inside dashboard or Settings replay intro)
  useEffect(() => {
    if (mode === 'intro') {
      phaseRef.current = {
        stage: 'globe',
        transformStartedAt: 0,
        introFinished: false,
      };
      uiPhaseRef.current = 'intro';
      setUiPhase('intro');
      setIntroKey((k) => k + 1);
    } else {
      phaseRef.current.stage = 'globe';
      phaseRef.current.introFinished = true;
      uiPhaseRef.current = 'globe';
      setUiPhase('globe');
      wakeSceneLoopRef.current();
    }
  }, [mode]);

  // Persistent Single 3D WebGL Earth & Cosmos Scene (always preloaded underneath MP4 video)
  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let disposed = false;
    let frameId = 0;

    try {
      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;

      const webglCanvas = document.createElement('canvas');
      const acquired = acquireSafeWebGLContext(webglCanvas);

      if (!acquired) {
        setWebglReady(false);
        return;
      }

      const { gl, isSoftwareGl } = acquired;

      renderer = new THREE.WebGLRenderer({
        canvas: webglCanvas,
        context: gl,
        antialias: !isSoftwareGl && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent),
        powerPreference: 'default',
      });

      const triggerWebGLFallback = () => {
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        if (!disposed) {
          setWebglReady(false);
        }
      };

      renderer.debug.onShaderError = () => {
        triggerWebGLFallback();
      };

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x02040b);

      const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 220);

      const maxDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.02;
      renderer.setPixelRatio(maxDpr);
      renderer.setSize(width, height);
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.085;
      controls.enablePan = false;
      controls.minDistance = 2.18;
      controls.maxDistance = 11;
      controls.rotateSpeed = 0.68;
      controls.zoomSpeed = 0.9;
      controls.autoRotateSpeed = 0.25;
      controls.enabled = phaseRef.current.stage === 'globe';

      const onControlStart = () => {
        if (phaseRef.current.stage === 'globe') {
          flyToRef.current.active = false;
          controls.autoRotate = false;
        }
      };
      controls.addEventListener('start', onControlStart);

      // 1. Deep Space Milky Way Sky Dome + Multi-Spectral GPU 3D Starfield
      const milkyTex = createMilkyWayDomeTexture(1024, 512);
      const skyGeo = new THREE.SphereGeometry(85, 48, 48);
      const skyMat = new THREE.MeshBasicMaterial({
        map: milkyTex,
        side: THREE.BackSide,
        depthWrite: false,
      });
      const skyDome = new THREE.Mesh(skyGeo, skyMat);
      skyDome.rotation.z = 0.35;
      scene.add(skyDome);

      const starCount = isSoftwareGl ? 900 : 2400;
      const starPos = new Float32Array(starCount * 3);
      const starSize = new Float32Array(starCount);
      const starColor = new Float32Array(starCount * 3);
      const starPhase = new Float32Array(starCount);
      // Spectral palette: O/B blue-white, A/F crisp white, G solar warm, K/M amber-orange
      const spectralRgb: ReadonlyArray<[number, number, number]> = [
        [0.64, 0.80, 1.0],
        [0.86, 0.92, 1.0],
        [1.0, 0.99, 0.96],
        [1.0, 0.92, 0.74],
        [1.0, 0.76, 0.54],
      ];
      for (let i = 0; i < starCount; i++) {
        // Deterministic quasi-random distribution clustered mildly toward galactic plane
        const h1 = ((i * 7919 + 104729) % 100000) / 100000;
        const h2 = ((i * 6271 + 49979) % 100000) / 100000;
        const h3 = ((i * 3571 + 79999) % 100000) / 100000;
        const h4 = ((i * 1997 + 21113) % 100000) / 100000;
        const lon = h1 * Math.PI * 2;
        const rawLat = Math.acos(2 * h2 - 1) - Math.PI / 2;
        // Pull ~45% of stars gently toward Milky Way tilt band
        const lat = i % 9 < 4 ? rawLat * 0.38 + 0.18 * Math.sin(lon + 0.7) : rawLat;
        const rad = 56 + h3 * 26;
        const cl = Math.cos(lat);
        starPos[i * 3] = rad * cl * Math.cos(lon);
        starPos[i * 3 + 1] = rad * Math.sin(lat);
        starPos[i * 3 + 2] = rad * cl * Math.sin(lon);

        const magBias = Math.pow(h4, 3.2);
        starSize[i] = 1.05 + magBias * 2.65;
        starPhase[i] = h3;
        const specIdx = i % 13 === 0 ? 4 : i % 7 === 0 ? 3 : i % 5 === 0 ? 0 : i % 3 === 0 ? 1 : 2;
        const [sr, sg, sb] = spectralRgb[specIdx];
        const lum = 0.55 + 0.45 * magBias;
        starColor[i * 3] = sr * lum;
        starColor[i * 3 + 1] = sg * lum;
        starColor[i * 3 + 2] = sb * lum;
      }
      const starfieldGeo = new THREE.BufferGeometry();
      starfieldGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      starfieldGeo.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1));
      starfieldGeo.setAttribute('aColor', new THREE.BufferAttribute(starColor, 3));
      starfieldGeo.setAttribute('aPhase', new THREE.BufferAttribute(starPhase, 1));
      const starfieldMat = new THREE.ShaderMaterial({
        vertexShader: STARFIELD_VERTEX,
        fragmentShader: STARFIELD_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uPixelRatio: { value: maxDpr },
        },
      });
      const starfieldPoints = new THREE.Points(starfieldGeo, starfieldMat);
      starfieldPoints.rotation.z = 0.35;
      scene.add(starfieldPoints);

      // 2. Scene 1 Volumetric 3D Spiral Galaxy (smooth shader nebula, ZERO floating white dots, safe GLSL pow)
      const galaxyGeo = new THREE.PlaneGeometry(16, 16);
      const galaxyMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 1 },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv - 0.5;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uOpacity;
          varying vec2 vUv;

          void main() {
            float r = length(vUv) * 2.0;
            if (r > 1.0) discard;
            float angle = atan(vUv.y, vUv.x);
            float armTwist = 3.2 * log(r + 0.08) + uTime * 0.22;
            float arms = pow(max(0.0001, 0.5 + 0.5 * cos(angle * 2.0 - armTwist)), 2.1);
            float secondary = pow(max(0.0001, 0.5 + 0.5 * cos(angle * 4.0 - armTwist * 1.15)), 3.0) * 0.5;
            float core = exp(-r * r * 12.0);
            float halo = exp(-r * r * 3.4);
            float radialMask = smoothstep(1.0, 0.14, r);

            vec3 coreCol = vec3(1.0, 0.90, 0.72);
            vec3 blueArm = vec3(0.30, 0.72, 1.0);
            vec3 violetArm = vec3(0.58, 0.34, 0.99);
            vec3 armColor = mix(violetArm, blueArm, clamp(arms, 0.0, 1.0));

            vec3 col = coreCol * core * 1.65 + armColor * (arms + secondary) * halo * 1.35;
            float alpha = clamp((core * 0.96 + (arms + secondary) * halo * 0.88) * radialMask * uOpacity, 0.0, 1.0);
            gl_FragColor = vec4(col, alpha);
          }
        `,
      });
      const galaxyMesh = new THREE.Mesh(galaxyGeo, galaxyMat);
      galaxyMesh.position.set(0, 1.8, -8.5);
      galaxyMesh.rotation.set(-0.85, 0.15, 0.32);
      scene.add(galaxyMesh);

      // 3. Google-Earth-Clarity 3D Earth Group (4K Blue Marble + 4K Black Marble + 2K bump relief + water sunglint + real clouds + Rayleigh atmosphere + vector borders)
      const maxAniso = Math.max(1, renderer.capabilities.getMaxAnisotropy() || 1);
      const instant = createInstantFallbackEarthTextures();
      let activeDayTex: THREE.Texture = instant.dayTex;
      let activeNightTex: THREE.Texture = instant.nightTex;
      let activeBumpTex: THREE.Texture = instant.bumpTex;
      let activeWaterTex: THREE.Texture = instant.waterTex;
      let activeCloudsTex: THREE.Texture = instant.cloudsTex;
      activeDayTex.anisotropy = maxAniso;

      const earthGroup = new THREE.Group();
      const earthSunDir = new THREE.Vector3(-0.35, 0.42, 0.84).normalize();
      const realSubsolar = getSubsolarDirection(new Date());
      let lastSunRefreshMs = performance.now();

      const earthGeo = new THREE.SphereGeometry(2.0, 96, 64);
      const earthMat = new THREE.ShaderMaterial({
        vertexShader: EARTH_SURFACE_VERTEX,
        fragmentShader: EARTH_SURFACE_FRAGMENT,
        uniforms: {
          uDayMap: { value: activeDayTex },
          uNightMap: { value: activeNightTex },
          uBumpMap: { value: activeBumpTex },
          uWaterMap: { value: activeWaterTex },
          uCloudsMap: { value: activeCloudsTex },
          uSunDir: { value: earthSunDir.clone() },
          uCloudOffset: { value: 0 },
          uCloudOpacity: { value: 0.44 },
        },
      });
      const earthMesh = new THREE.Mesh(earthGeo, earthMat);
      earthGroup.add(earthMesh);

      // Load real 4K/2K satellite textures asynchronously and apply 1 GPU upload per frame to eliminate hitches
      const loader = new THREE.TextureLoader();
      const pendingTexUploads: Array<() => void> = [];
      let texQueueScheduled = false;
      const drainTexQueue = () => {
        texQueueScheduled = false;
        if (disposed || pendingTexUploads.length === 0) return;
        const job = pendingTexUploads.shift();
        job?.();
        if (pendingTexUploads.length > 0) {
          texQueueScheduled = true;
          requestAnimationFrame(drainTexQueue);
        }
      };
      const enqueueTexUpload = (fn: () => void) => {
        pendingTexUploads.push(fn);
        if (!texQueueScheduled) {
          texQueueScheduled = true;
          requestAnimationFrame(drainTexQueue);
        }
      };

      let loadedCoreCount = 0;
      const loadEarthTex = (
        url: string,
        isSrgb: boolean,
        wrapHorizontal: boolean,
        onReady: (tex: THREE.Texture) => void,
        onFail?: () => void,
      ) => {
        loader.load(
          url,
          (tex) => {
            if (disposed) {
              tex.dispose();
              return;
            }
            enqueueTexUpload(() => {
              if (disposed) {
                tex.dispose();
                return;
              }
              if (isSrgb) tex.colorSpace = THREE.SRGBColorSpace;
              tex.anisotropy = Math.min(4, maxAniso);
              tex.minFilter = THREE.LinearMipmapLinearFilter;
              tex.magFilter = THREE.LinearFilter;
              tex.wrapS = wrapHorizontal ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
              tex.wrapT = THREE.ClampToEdgeWrapping;
              tex.generateMipmaps = true;
              tex.needsUpdate = true;
              onReady(tex);
            });
          },
          undefined,
          () => {
            onFail?.();
          },
        );
      };

      loadEarthTex(
        EARTH_ASSET_PATHS.day,
        true,
        true,
        (tex) => {
          const prev = activeDayTex;
          activeDayTex = tex;
          earthMat.uniforms.uDayMap.value = tex;
          prev.dispose();
          loadedCoreCount++;
          if (!disposed && loadedCoreCount >= 2) setTextureStatus('hd');
        },
        () => {
          if (!disposed) setTextureStatus('fallback');
        },
      );
      loadEarthTex(EARTH_ASSET_PATHS.night, true, true, (tex) => {
        const prev = activeNightTex;
        activeNightTex = tex;
        earthMat.uniforms.uNightMap.value = tex;
        prev.dispose();
        loadedCoreCount++;
        if (!disposed && loadedCoreCount >= 2) setTextureStatus('hd');
      });
      loadEarthTex(EARTH_ASSET_PATHS.bump, false, true, (tex) => {
        const prev = activeBumpTex;
        activeBumpTex = tex;
        earthMat.uniforms.uBumpMap.value = tex;
        prev.dispose();
      });
      loadEarthTex(EARTH_ASSET_PATHS.water, false, true, (tex) => {
        const prev = activeWaterTex;
        activeWaterTex = tex;
        earthMat.uniforms.uWaterMap.value = tex;
        prev.dispose();
      });

      // Satellite cloud shell with realistic terminator shading & clear-air transparency
      const cloudGeo = new THREE.SphereGeometry(2.022, 64, 48);
      const cloudMat = new THREE.ShaderMaterial({
        vertexShader: EARTH_CLOUDS_VERTEX,
        fragmentShader: EARTH_CLOUDS_FRAGMENT,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uCloudsMap: { value: activeCloudsTex },
          uSunDir: { value: earthSunDir.clone() },
          uOpacity: { value: 0.44 },
        },
      });
      const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
      earthGroup.add(cloudMesh);

      loadEarthTex(EARTH_ASSET_PATHS.clouds, false, true, (tex) => {
        const prev = activeCloudsTex;
        activeCloudsTex = tex;
        cloudMat.uniforms.uCloudsMap.value = tex;
        earthMat.uniforms.uCloudsMap.value = tex;
        prev.dispose();
      });

      // Razor-sharp WebGL vector coastlines & country borders (stay crisp at any zoom)
      const { coastGeometry, borderGeometry } = createCountryBordersGeometry(2.004);
      const coastMat = new THREE.LineBasicMaterial({
        color: 0xbfe9ff,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      });
      const borderMat = new THREE.LineBasicMaterial({
        color: 0xfef3c7,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const coastLines = new THREE.LineSegments(coastGeometry, coastMat);
      const borderLines = new THREE.LineSegments(borderGeometry, borderMat);
      const bordersGroup = new THREE.Group();
      bordersGroup.add(coastLines);
      bordersGroup.add(borderLines);
      earthGroup.add(bordersGroup);

      // Outer Orbital Rayleigh/Mie Atmosphere Scattering Halo (varies accurately with sun direction)
      const outerAtmoGeo = new THREE.SphereGeometry(2.10, 64, 48);
      const outerAtmoMat = new THREE.ShaderMaterial({
        vertexShader: EARTH_OUTER_ATMO_VERTEX,
        fragmentShader: EARTH_OUTER_ATMO_FRAGMENT,
        transparent: true,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        uniforms: {
          uSunDir: { value: earthSunDir.clone() },
        },
      });
      earthGroup.add(new THREE.Mesh(outerAtmoGeo, outerAtmoMat));

      // Night-Side Polar Aurora Borealis & Australis Curtains (~67° geomagnetic ovals tilted ~11°)
      const auroraGroup = new THREE.Group();
      auroraGroup.rotation.set(0.16, 0.3, 0.11);
      const auroraMat = new THREE.ShaderMaterial({
        vertexShader: AURORA_VERTEX,
        fragmentShader: AURORA_FRAGMENT,
        transparent: true,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
          uSunDir: { value: earthSunDir.clone() },
        },
      });
      const auroraNorthGeo = new THREE.CylinderGeometry(0.68, 0.77, 0.17, 72, 1, true);
      const auroraNorth = new THREE.Mesh(auroraNorthGeo, auroraMat);
      auroraNorth.position.y = 1.91;
      auroraGroup.add(auroraNorth);

      const auroraSouthGeo = new THREE.CylinderGeometry(0.77, 0.68, 0.17, 72, 1, true);
      const auroraSouth = new THREE.Mesh(auroraSouthGeo, auroraMat);
      auroraSouth.position.y = -1.91;
      auroraGroup.add(auroraSouth);
      earthGroup.add(auroraGroup);

      // Animated Distant 3D Sun Assembly (boiling photosphere + prominence chromosphere + coronal helmet streamers)
      const sunGroup = new THREE.Group();
      const sunGeo = new THREE.SphereGeometry(1.32, 48, 32);
      const sunMat = new THREE.ShaderMaterial({
        vertexShader: SUN_PHOTOSPHERE_VERTEX,
        fragmentShader: SUN_PHOTOSPHERE_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
        },
      });
      const sunMesh = new THREE.Mesh(sunGeo, sunMat);
      sunGroup.add(sunMesh);

      const sunChromoGeo = new THREE.SphereGeometry(1.44, 36, 24);
      const sunChromoMat = new THREE.ShaderMaterial({
        vertexShader: SUN_CHROMOSPHERE_VERTEX,
        fragmentShader: SUN_CHROMOSPHERE_FRAGMENT,
        transparent: true,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
        },
      });
      const sunChromoMesh = new THREE.Mesh(sunChromoGeo, sunChromoMat);
      sunGroup.add(sunChromoMesh);

      const sunCoronaGeo = new THREE.PlaneGeometry(11.6, 11.6);
      const sunCoronaMat = new THREE.ShaderMaterial({
        vertexShader: SUN_CORONA_VERTEX,
        fragmentShader: SUN_CORONA_FRAGMENT,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
        },
      });
      const sunCoronaPlane = new THREE.Mesh(sunCoronaGeo, sunCoronaMat);
      sunGroup.add(sunCoronaPlane);
      scene.add(sunGroup);

      // Subtle volumetric sunlight shafts traveling from the distant Sun toward Earth's sunlit limb
      const sunBeamGeo = new THREE.PlaneGeometry(5.6, 16.5);
      const sunBeamMat = new THREE.ShaderMaterial({
        vertexShader: SUN_BEAM_VERTEX,
        fragmentShader: SUN_BEAM_FRAGMENT,
        transparent: true,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
        },
      });
      const sunBeamMesh = new THREE.Mesh(sunBeamGeo, sunBeamMat);
      scene.add(sunBeamMesh);

      // Photorealistic 3D Moon (equirectangular NASA albedo + dusty solar terminator + soft blue Earthshine)
      const moonGroup = new THREE.Group();
      const moonGeo = new THREE.SphereGeometry(0.56, 36, 28);
      let activeMoonTex: THREE.Texture = createProceduralMoonTexture(512, 256);
      const moonMat = new THREE.ShaderMaterial({
        vertexShader: MOON_SURFACE_VERTEX,
        fragmentShader: MOON_SURFACE_FRAGMENT,
        uniforms: {
          uMoonMap: { value: activeMoonTex },
          uSunDir: { value: realSubsolar.clone() },
          uEarthDir: { value: new THREE.Vector3(-1, 0, 0) },
        },
      });
      const moonMesh = new THREE.Mesh(moonGeo, moonMat);
      moonGroup.add(moonMesh);

      const moonHaloTex = createMoonHaloTexture(128);
      const moonHaloMat = new THREE.SpriteMaterial({
        map: moonHaloTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.28,
      });
      const moonHaloSprite = new THREE.Sprite(moonHaloMat);
      moonHaloSprite.scale.set(1.55, 1.55, 1);
      moonGroup.add(moonHaloSprite);
      scene.add(moonGroup);

      const moonLoader = new THREE.TextureLoader();
      moonLoader.load(
        EARTH_ASSET_PATHS.moon,
        (loadedTex) => {
          if (disposed) {
            loadedTex.dispose();
            return;
          }
          loadedTex.colorSpace = THREE.SRGBColorSpace;
          loadedTex.anisotropy = maxAniso;
          loadedTex.wrapS = THREE.RepeatWrapping;
          loadedTex.wrapT = THREE.ClampToEdgeWrapping;
          loadedTex.needsUpdate = true;
          const prev = activeMoonTex;
          activeMoonTex = loadedTex;
          moonMat.uniforms.uMoonMap.value = loadedTex;
          prev.dispose();
        },
        undefined,
        () => {
          // Keep procedural cratered lunar texture on offline/decode error
        },
      );

      // 3-Part Composite Location Beacon (anchor node + pulsing orbital halo + vertical beam)
      const beaconGroup = new THREE.Group();
      const pinGeo = new THREE.SphereGeometry(0.036, 18, 18);
      const pinMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      beaconGroup.add(new THREE.Mesh(pinGeo, pinMat));

      const ringGeo = new THREE.RingGeometry(0.06, 0.09, 32);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.y = 0.01;
      beaconGroup.add(ringMesh);

      const beamGeo = new THREE.CylinderGeometry(0.006, 0.014, 0.36, 12);
      const beamMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.78,
      });
      const beamMesh = new THREE.Mesh(beamGeo, beamMat);
      beamMesh.position.y = 0.18;
      beaconGroup.add(beamMesh);
      beaconGroup.visible = targetLatLonRef.current.hasTarget;
      earthGroup.add(beaconGroup);

      // Orbital Satellites, International Space Station (ISS) & Faint Trajectory Rings around Earth
      const orbitalSpaceGroup = new THREE.Group();
      const orbitalDisposables: Array<{ dispose: () => void }> = [];

      // Shared PBR materials for crisp orbital craft sunlight glints
      const trussMetalMat = new THREE.MeshStandardMaterial({
        color: 0xdbeafe,
        metalness: 0.82,
        roughness: 0.25,
      });
      const solarWingMat = new THREE.MeshStandardMaterial({
        color: 0xd97706,
        emissive: 0x3b2106,
        metalness: 0.68,
        roughness: 0.28,
      });
      const satSolarMat = new THREE.MeshStandardMaterial({
        color: 0x1d4ed8,
        emissive: 0x0a1c42,
        metalness: 0.72,
        roughness: 0.22,
      });
      const issTrackMat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      });
      const satTrackMat = new THREE.LineBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.09,
        depthWrite: false,
      });
      orbitalDisposables.push(trussMetalMat, solarWingMat, satSolarMat, issTrackMat, satTrackMat);

      // 3-Part Composite ISS Model (pressurized core + structural truss + 4 paired solar wings + cupola)
      const issCraft = new THREE.Group();
      const issCoreGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.068, 12);
      issCoreGeo.rotateZ(Math.PI / 2);
      const issTrussGeo = new THREE.BoxGeometry(0.016, 0.009, 0.145);
      const issWingGeo = new THREE.BoxGeometry(0.044, 0.0025, 0.022);
      const issCupolaGeo = new THREE.SphereGeometry(0.008, 10, 8);
      orbitalDisposables.push(issCoreGeo, issTrussGeo, issWingGeo, issCupolaGeo);

      issCraft.add(new THREE.Mesh(issCoreGeo, trussMetalMat));
      issCraft.add(new THREE.Mesh(issTrussGeo, trussMetalMat));
      const issCupola = new THREE.Mesh(issCupolaGeo, trussMetalMat);
      issCupola.position.set(0, -0.012, 0);
      issCraft.add(issCupola);

      const wingOffsets: ReadonlyArray<[number, number]> = [
        [-0.026, -0.056],
        [0.026, -0.056],
        [-0.026, 0.056],
        [0.026, 0.056],
      ];
      for (const [wx, wz] of wingOffsets) {
        const wing = new THREE.Mesh(issWingGeo, solarWingMat);
        wing.position.set(wx, 0, wz);
        issCraft.add(wing);
      }

      const buildOrbitRingGeometry = (radius: number, segments = 96) => {
        const pts: number[] = [];
        for (let i = 0; i < segments; i++) {
          const a = (i / segments) * Math.PI * 2;
          pts.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        orbitalDisposables.push(g);
        return g;
      };

      const craftHitGeo = new THREE.SphereGeometry(0.18, 10, 8);
      const craftHitMat = new THREE.MeshBasicMaterial({ visible: false });
      orbitalDisposables.push(craftHitGeo, craftHitMat);

      interface CraftRuntimeEntry {
        spec: OrbitCraftSpec;
        craft: THREE.Group;
        plane: THREE.Group;
        trackMat: THREE.LineBasicMaterial;
        baseTrackColor: number;
        baseTrackOpacity: number;
        radius: number;
        speed: number;
        phase: number;
      }
      const craftEntries = new Map<string, CraftRuntimeEntry>();
      const craftHitMeshes: THREE.Mesh[] = [];

      const issOrbitPlane = new THREE.Group();
      issOrbitPlane.rotation.order = 'YXZ';
      issOrbitPlane.rotation.set(THREE.MathUtils.degToRad(51.6), 0.35, 0);
      const issOrbitRadius = 2.26;
      issOrbitPlane.add(new THREE.LineLoop(buildOrbitRingGeometry(issOrbitRadius, 112), issTrackMat));
      const issHitProxy = new THREE.Mesh(craftHitGeo, craftHitMat);
      issHitProxy.userData = { craftSpec: ISS_CRAFT_SPEC };
      issCraft.add(issHitProxy);
      craftHitMeshes.push(issHitProxy);
      issOrbitPlane.add(issCraft);
      orbitalSpaceGroup.add(issOrbitPlane);
      craftEntries.set(ISS_CRAFT_SPEC.id, {
        spec: ISS_CRAFT_SPEC,
        craft: issCraft,
        plane: issOrbitPlane,
        trackMat: issTrackMat,
        baseTrackColor: 0x38bdf8,
        baseTrackOpacity: 0.16,
        radius: issOrbitRadius,
        speed: 0.34,
        phase: 0,
      });

      // 5 Active Satellites in varied inclinations (NOAA Polar, Hubble 28.5°, Sentinel-2A, GPS MEO, GOES Weather GEO)
      const satCoreGeo = new THREE.BoxGeometry(0.018, 0.016, 0.022);
      const satPanelGeo = new THREE.BoxGeometry(0.072, 0.002, 0.018);
      orbitalDisposables.push(satCoreGeo, satPanelGeo);

      const orbitingSatellites = ORBITAL_SATELLITE_SPECS.map((cfg) => {
        const plane = new THREE.Group();
        plane.rotation.order = 'YXZ';
        plane.rotation.set(cfg.tiltX, cfg.rotY, 0);
        const trackMat = satTrackMat.clone();
        orbitalDisposables.push(trackMat);
        plane.add(new THREE.LineLoop(buildOrbitRingGeometry(cfg.radius, 88), trackMat));
        const craft = new THREE.Group();
        craft.add(new THREE.Mesh(satCoreGeo, trussMetalMat));
        craft.add(new THREE.Mesh(satPanelGeo, satSolarMat));
        const hitMesh = new THREE.Mesh(craftHitGeo, craftHitMat);
        hitMesh.userData = { craftSpec: cfg.spec };
        craft.add(hitMesh);
        craftHitMeshes.push(hitMesh);
        plane.add(craft);
        orbitalSpaceGroup.add(plane);
        const entry: CraftRuntimeEntry = {
          spec: cfg.spec,
          craft,
          plane,
          trackMat,
          baseTrackColor: 0x94a3b8,
          baseTrackOpacity: 0.09,
          radius: cfg.radius,
          speed: cfg.speed,
          phase: cfg.phase,
        };
        craftEntries.set(cfg.spec.id, entry);
        return entry;
      });
      scene.add(orbitalSpaceGroup);

      // Selected Spacecraft Nadir Ground-Track Cone + Horizon Footprint Ring + Surface Sub-Point
      const craftFxGroup = new THREE.Group();
      craftFxGroup.visible = false;
      const footprintConeGeo = new THREE.ConeGeometry(1, 1, 36, 1, true);
      const footprintConeMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const footprintConeMesh = new THREE.Mesh(footprintConeGeo, footprintConeMat);
      craftFxGroup.add(footprintConeMesh);

      const footprintRingGeo = new THREE.RingGeometry(0.93, 1.0, 48);
      footprintRingGeo.rotateX(-Math.PI / 2);
      const footprintRingMat = new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const footprintRingMesh = new THREE.Mesh(footprintRingGeo, footprintRingMat);
      craftFxGroup.add(footprintRingMesh);

      const nadirDotGeo = new THREE.SphereGeometry(0.028, 12, 12);
      const nadirDotMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const nadirDotMesh = new THREE.Mesh(nadirDotGeo, nadirDotMat);
      craftFxGroup.add(nadirDotMesh);
      scene.add(craftFxGroup);
      orbitalDisposables.push(
        footprintConeGeo,
        footprintConeMat,
        footprintRingGeo,
        footprintRingMat,
        nadirDotGeo,
        nadirDotMat,
      );

      // Subtle Distant Solar System Planets (Saturn with rings, Jupiter, Mars, Venus) & Micrometeoroid Streaks
      const deepSpaceObjectsGroup = new THREE.Group();
      const distantPlanetGeo = new THREE.SphereGeometry(0.16, 18, 14);
      const venusMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
      const marsMat = new THREE.MeshBasicMaterial({ color: 0xfb923c });
      const jupiterMat = new THREE.MeshBasicMaterial({ color: 0xfde68a });
      const saturnMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
      const saturnRingGeo = new THREE.RingGeometry(0.23, 0.39, 32);
      const saturnRingMat = new THREE.MeshBasicMaterial({
        color: 0xfde68a,
        transparent: true,
        opacity: 0.58,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      orbitalDisposables.push(
        distantPlanetGeo,
        venusMat,
        marsMat,
        jupiterMat,
        saturnMat,
        saturnRingGeo,
        saturnRingMat,
      );

      const venusPlanet = new THREE.Mesh(distantPlanetGeo, venusMat);
      venusPlanet.position.set(-22, 9.5, -18);
      venusPlanet.scale.setScalar(0.62);
      deepSpaceObjectsGroup.add(venusPlanet);

      const marsPlanet = new THREE.Mesh(distantPlanetGeo, marsMat);
      marsPlanet.position.set(17, -6.5, -24);
      marsPlanet.scale.setScalar(0.55);
      deepSpaceObjectsGroup.add(marsPlanet);

      const jupiterPlanet = new THREE.Mesh(distantPlanetGeo, jupiterMat);
      jupiterPlanet.position.set(-14, -9.5, 22);
      jupiterPlanet.scale.setScalar(0.95);
      deepSpaceObjectsGroup.add(jupiterPlanet);

      const saturnGroup = new THREE.Group();
      saturnGroup.position.set(22, 8.2, 19);
      const saturnSphere = new THREE.Mesh(distantPlanetGeo, saturnMat);
      saturnSphere.scale.setScalar(0.82);
      saturnGroup.add(saturnSphere);
      const saturnRing = new THREE.Mesh(saturnRingGeo, saturnRingMat);
      saturnRing.rotation.set(Math.PI * 0.38, 0.25, 0.42);
      saturnGroup.add(saturnRing);
      deepSpaceObjectsGroup.add(saturnGroup);

      // Pooled Deep-Space Shooting-Star Meteors (zero GC allocations per frame)
      const meteorGeo = new THREE.PlaneGeometry(3.2, 0.09);
      const meteorPool: Array<{
        mesh: THREE.Mesh;
        mat: THREE.ShaderMaterial;
        start: THREE.Vector3;
        vel: THREE.Vector3;
        periodSec: number;
        offsetSec: number;
      }> = [];
      const meteorSpecs = [
        {
          start: new THREE.Vector3(-18, 12, -24),
          vel: new THREE.Vector3(11.5, -6.2, 3.0),
          color: new THREE.Color(0x93c5fd),
          periodSec: 11.5,
          offsetSec: 1.8,
        },
        {
          start: new THREE.Vector3(20, 14, -19),
          vel: new THREE.Vector3(-10.5, -7.4, 2.5),
          color: new THREE.Color(0xfde68a),
          periodSec: 15.0,
          offsetSec: 6.4,
        },
        {
          start: new THREE.Vector3(-12, -10, 25),
          vel: new THREE.Vector3(9.8, 5.2, -3.5),
          color: new THREE.Color(0xc4b5fd),
          periodSec: 19.0,
          offsetSec: 11.2,
        },
      ];
      for (const spec of meteorSpecs) {
        const mat = new THREE.ShaderMaterial({
          vertexShader: METEOR_VERTEX,
          fragmentShader: METEOR_FRAGMENT,
          transparent: true,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          uniforms: {
            uOpacity: { value: 0 },
            uColor: { value: spec.color },
          },
        });
        const mesh = new THREE.Mesh(meteorGeo, mat);
        mesh.visible = false;
        deepSpaceObjectsGroup.add(mesh);
        orbitalDisposables.push(mat);
        meteorPool.push({
          mesh,
          mat,
          start: spec.start,
          vel: spec.vel,
          periodSec: spec.periodSec,
          offsetSec: spec.offsetSec,
        });
      }
      orbitalDisposables.push(meteorGeo);
      scene.add(deepSpaceObjectsGroup);

      scene.add(earthGroup);

      // Physical Sun-to-Earth-to-Moon Lighting Rig (Directional sunlight casting accurate lighting & shadows across Earth and Moon)
      scene.add(new THREE.AmbientLight(0x101828, 0.42));
      scene.add(new THREE.HemisphereLight(0x7dd3fc, 0x050b18, 0.52));
      const sunKey = new THREE.DirectionalLight(0xfffce6, 2.85);
      scene.add(sunKey);
      const earthRimFill = new THREE.DirectionalLight(0x38bdf8, 0.65);
      scene.add(earthRimFill);

      // Frame initial globe so the real distant Sun shines from the upper-left onto Earth's day/night terminator,
      // while the opposite side transitions naturally into night with golden city lights.
      const introHorizonDir = latLonToVec3(26, 48, 1).normalize();
      const _initSunRight = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), realSubsolar);
      if (_initSunRight.lengthSq() < 0.0001) _initSunRight.set(1, 0, 0);
      _initSunRight.normalize();
      const _initSunUp = new THREE.Vector3().crossVectors(realSubsolar, _initSunRight).normalize();
      // Place opening camera at ~38° past Earth's anti-solar line so Sun sits clearly visible in upper-left sky
      // while spinning right reveals the full sunlit continents and spinning left reveals the night hemisphere.
      const fullGlobeDir = realSubsolar
        .clone()
        .multiplyScalar(-0.77)
        .addScaledVector(_initSunRight, 0.62)
        .addScaledVector(_initSunUp, -0.14)
        .normalize();
      const sideOffsetDir = new THREE.Vector3(-introHorizonDir.z, 0.28, introHorizonDir.x).normalize();
      const deepSpaceDir = introHorizonDir.clone().multiplyScalar(0.84).add(sideOffsetDir.multiplyScalar(0.54)).normalize();
      const deepSpaceDist = 7.4;
      const horizonDist = 3.25;
      const fullGlobeDist = 5.65;

      const horizonLookAt = introHorizonDir.clone().multiplyScalar(0.45).add(new THREE.Vector3(0, 1.15, 0));
      const fullGlobeTargetDir = targetLatLonRef.current.hasTarget
        ? flyToRef.current.dir.clone().normalize()
        : fullGlobeDir.clone();
      const fullGlobePos = fullGlobeTargetDir.clone().multiplyScalar(fullGlobeDist);

      // Position deep-space spiral galaxy directly behind Earth's upper horizon along opening sightline
      const deepSpaceCamPos = deepSpaceDir.clone().multiplyScalar(deepSpaceDist);
      const galaxyLookTarget = deepSpaceDir.clone().multiplyScalar(-18).add(new THREE.Vector3(0, 3.8, 0));
      const startLookAt = new THREE.Vector3(0, 1.65, 0);
      galaxyMesh.position.copy(galaxyLookTarget);
      galaxyMesh.lookAt(deepSpaceCamPos);
      galaxyMesh.rotateZ(0.25);
      galaxyMesh.rotateX(-0.32);

      if (phaseRef.current.stage === 'intro') {
        camera.position.copy(deepSpaceCamPos);
        camera.lookAt(startLookAt);
      } else {
        camera.position.copy(fullGlobePos);
        camera.lookAt(0, 0.14, 0);
        controls.target.set(0, 0.14, 0);
        controls.autoRotate = !targetLatLonRef.current.hasTarget && !isSoftwareGl;
      }

      const introStartMs = performance.now();
      let lastFrameMs = introStartMs;

      const onContextLost = (e: Event) => {
        e.preventDefault();
        triggerWebGLFallback();
      };
      renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

      const afterDraw = (cb: () => void) => {
        const wgl = renderer?.getContext() as WebGL2RenderingContext | undefined;
        if (!wgl || wgl.isContextLost() || typeof wgl.fenceSync !== 'function') {
          frameId = window.setTimeout(cb, 50);
          return;
        }
        const sync = wgl.fenceSync(wgl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (!sync) {
          frameId = window.setTimeout(cb, 50);
          return;
        }
        wgl.flush();
        const poll = () => {
          if (disposed || wgl.isContextLost()) {
            try {
              wgl.deleteSync(sync);
            } catch {
              // ignore
            }
            return;
          }
          const state = wgl.getSyncParameter(sync, wgl.SYNC_STATUS);
          if (state === wgl.UNSIGNALED) frameId = window.setTimeout(poll, 5);
          else {
            wgl.deleteSync(sync);
            frameId = window.setTimeout(cb, 50);
          }
        };
        frameId = window.setTimeout(poll, 5);
      };

      // Pre-compile WebGL shaders once on GPU so transitioning out of the intro photo never hitches
      if (!isSoftwareGl) {
        try {
          renderer.compile(scene, camera);
        } catch {
          // Non-fatal if browser blocks synchronous compile
        }
      }

      let prewarmRendered = false;
      let loopActive = false;

      const wakeSceneLoop = () => {
        if (disposed || loopActive) return;
        loopActive = true;
        lastFrameMs = performance.now();
        if (isSoftwareGl) tick(lastFrameMs);
        else frameId = requestAnimationFrame(tick);
      };
      wakeSceneLoopRef.current = wakeSceneLoop;

      const onVisibilityChange = () => {
        if (!document.hidden) wakeSceneLoop();
      };
      document.addEventListener('visibilitychange', onVisibilityChange);

      let lastCraftTelemetryMs = 0;

      const buildCraftTelemetry = (spec: OrbitCraftSpec, worldPos: THREE.Vector3): SelectedCraftTelemetry => {
        const { lat, lon } = vec3ToLatLonGlobe(worldPos);
        const liveIss = spec.id === 'iss' ? liveIssRef.current : null;
        return {
          id: spec.id,
          name: spec.name,
          noradId: spec.noradId,
          orbitType: spec.orbitType,
          inclinationDeg: spec.inclinationDeg,
          lat: liveIss ? Number(liveIss.lat.toFixed(3)) : lat,
          lon: liveIss ? Number(liveIss.lon.toFixed(3)) : lon,
          altitudeKm: liveIss ? Math.round(liveIss.altitudeKm) : spec.defaultAltKm,
          velocityKmh: liveIss ? Math.round(liveIss.velocityKmh) : spec.defaultVelKmh,
          footprintKm: liveIss ? Math.round(liveIss.footprintKm) : spec.defaultFootprintKm,
          visibility: liveIss ? liveIss.visibility : 'sunlit',
          source: liveIss ? liveIss.source : 'SkyTrace Orbital Propagator',
          isLive: Boolean(liveIss),
        };
      };

      onSelectCraftRef.current = (spec: OrbitCraftSpec, worldPos: THREE.Vector3, lookAtNow = false) => {
        selectedCraftIdRef.current = spec.id;
        setSelectedCraft(buildCraftTelemetry(spec, worldPos));
        cosmicAudioRef.current?.playTelemetryChime('iss');
        if (lookAtNow) {
          flyToRef.current = {
            active: true,
            dir: worldPos.clone().normalize(),
          };
        }
      };

      // Raycast click/tap on orbital satellites first, then on 3D Earth to drop a location pin (ignores drag gestures)
      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      let downX = 0;
      let downY = 0;
      let downTime = 0;
      let lastHoverCheckMs = 0;
      const onPointerDown = (e: PointerEvent) => {
        downX = e.clientX;
        downY = e.clientY;
        downTime = performance.now();
      };
      const onPointerMove = (e: PointerEvent) => {
        if (phaseRef.current.stage !== 'globe' || e.pointerType === 'touch' || e.buttons !== 0) return;
        const now = performance.now();
        if (now - lastHoverCheckMs < 60) return;
        lastHoverCheckMs = now;
        const rect = renderer!.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const satHits = raycaster.intersectObjects(craftHitMeshes, false);
        const nextCursor = satHits.length > 0 ? 'pointer' : '';
        if (renderer!.domElement.style.cursor !== nextCursor) {
          renderer!.domElement.style.cursor = nextCursor;
        }
      };
      const onPointerUp = (e: PointerEvent) => {
        if (phaseRef.current.stage !== 'globe') return;
        const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
        const heldMs = performance.now() - downTime;
        if (moved > 6 || heldMs > 420) return;
        const rect = renderer!.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);

        const satHits = raycaster.intersectObjects(craftHitMeshes, false);
        if (satHits.length > 0 && satHits[0].object.userData?.craftSpec) {
          const spec = satHits[0].object.userData.craftSpec as OrbitCraftSpec;
          satHits[0].object.getWorldPosition(_craftWorldPos);
          onSelectCraftRef.current(spec, _craftWorldPos, false);
          return;
        }

        const hits = raycaster.intersectObject(earthMesh, false);
        if (hits.length > 0) {
          const { lat, lon } = vec3ToLatLonGlobe(hits[0].point);
          cosmicAudioRef.current?.playTelemetryChime('pin');
          tapPinRef.current(lat, lon);
        }
      };
      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointermove', onPointerMove);
      renderer.domElement.addEventListener('pointerup', onPointerUp);

      const labelPosCache = MAJOR_GLOBE_LABELS.map((c) => latLonToVec3Globe(c.lat, c.lon, 2.025));
      const cityLabelShown = new Uint8Array(MAJOR_GLOBE_LABELS.length);
      let lastStyledCraftId: string | null | undefined = undefined;

      const tick = (nowMs: number) => {
        if (disposed) return;
        if (gl.isContextLost()) {
          loopActive = false;
          triggerWebGLFallback();
          return;
        }
        // Sleep cleanly while tab is hidden or full-screen intro photo is covering the canvas
        if (document.hidden || (uiPhaseRef.current === 'intro' && prewarmRendered)) {
          loopActive = false;
          return;
        }
        const isFirstPrewarmFrame = !prewarmRendered;
        prewarmRendered = true;
        const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
        lastFrameMs = nowMs;

        // Refresh real astronomical subsolar vector once per minute
        if (nowMs - lastSunRefreshMs > 60_000) {
          getSubsolarDirection(new Date(), realSubsolar);
          lastSunRefreshMs = nowMs;
        }

        // Gentle real-time atmospheric cloud drift + sync shader uniforms
        const prefs = globePrefsRef.current;
        const sunTimeSec = (nowMs - introStartMs) / 1000;
        sunMat.uniforms.uTime.value = sunTimeSec;
        sunChromoMat.uniforms.uTime.value = sunTimeSec;
        sunCoronaMat.uniforms.uTime.value = sunTimeSec;
        sunBeamMat.uniforms.uTime.value = sunTimeSec;
        starfieldMat.uniforms.uTime.value = sunTimeSec;
        auroraMat.uniforms.uTime.value = sunTimeSec;

        cloudMesh.rotation.y += 0.0075 * dt;
        const cloudOffsetNorm = ((cloudMesh.rotation.y / (Math.PI * 2)) % 1 + 1) % 1;
        skyDome.rotation.y += 0.0015 * dt;
        starfieldPoints.rotation.y = skyDome.rotation.y;

        cloudMesh.visible = prefs.clouds;
        bordersGroup.visible = prefs.borders;
        const targetCloudOp = prefs.clouds ? 0.44 : 0;
        cloudMat.uniforms.uOpacity.value = targetCloudOp;
        earthMat.uniforms.uCloudOffset.value = cloudOffsetNorm;
        earthMat.uniforms.uCloudOpacity.value = targetCloudOp;

        // Adapt OrbitControls sensitivity smoothly to zoom altitude (Google Earth feel!)
        const camDist = camera.position.length();
        const zoomFrac = Math.max(0.18, Math.min(1, (camDist - 2.08) / 2.8));
        controls.rotateSpeed = 0.24 + zoomFrac * 0.56;
        controls.zoomSpeed = 0.45 + zoomFrac * 0.55;

        // Subtle crisp border contrast
        coastMat.opacity = 0.20;
        borderMat.opacity = 0.26;

        // Location beacon placement & pulse
        if (targetLatLonRef.current.hasTarget && phaseRef.current.stage !== 'intro') {
          beaconGroup.visible = true;
          latLonToVec3(targetLatLonRef.current.lat, targetLatLonRef.current.lon, 2.01, _v1);
          beaconGroup.position.copy(_v1);
          beaconGroup.quaternion.setFromUnitVectors(_upVec, _v2.copy(_v1).normalize());
          const beaconScale = Math.max(0.35, Math.min(1.0, (camDist - 2.0) / 2.6));
          beaconGroup.scale.setScalar(beaconScale);
          const pulse = 1 + 0.3 * Math.sin(nowMs * 0.005);
          ringMesh.scale.set(pulse, 1, pulse);
          ringMat.opacity = 0.9 - 0.45 * Math.sin(nowMs * 0.005);
        } else {
          beaconGroup.visible = false;
        }

        const st = phaseRef.current.stage;

        if (st === 'intro') {
          const t = (nowMs - introStartMs) / 1000;

          // Update progress bar smoothly without React re-renders
          if (progressBarRef.current) {
            const pct = Math.min(1, t / INTRO_DURATION_SEC);
            progressBarRef.current.style.transform = `scaleX(${pct.toFixed(4)})`;
          }

          // Scene 1 -> 2: Spiral galaxy is immediately visible above Earth's horizon, then recedes as camera glides down onto the glowing limb
          const gAlpha = (0.72 + 0.28 * smoothstep(0.0, 0.9, t)) * (1 - smoothstep(4.2, 6.8, t));
          galaxyMat.uniforms.uTime.value = t;
          galaxyMat.uniforms.uOpacity.value = gAlpha;
          galaxyMesh.visible = gAlpha > 0.005;

          const approach = smoothstep(0.4, 5.8, t);
          // Spherical arc around Earth so camera glides smoothly onto the glowing blue-violet horizon
          _v1.copy(deepSpaceDir).lerp(introHorizonDir, approach).normalize();
          const dist = deepSpaceDist + (horizonDist - deepSpaceDist) * approach;
          camera.position.copy(_v1).multiplyScalar(dist);

          const lookBlend = smoothstep(0.6, 5.4, t);
          _v2.copy(startLookAt).lerp(horizonLookAt, lookBlend);
          camera.lookAt(_v2);

          // Dramatic horizon key lighting
          _sunPos.copy(introHorizonDir).multiplyScalar(10).add(_v3.set(4, 6, 3));
          sunKey.position.copy(_sunPos);

          // Scene 3: SkyTrace Orbital Emblem & Title illuminate over Earth's glowing horizon
          if (emblemRef.current) {
            const lIn = smoothstep(2.8, 4.1, t);
            const lOut = 1 - smoothstep(8.1, 8.95, t);
            const lAlpha = lIn * lOut;
            const lScale = 0.93 + lIn * 0.07;
            emblemRef.current.style.opacity = lAlpha.toFixed(4);
            emblemRef.current.style.transform = `translate3d(0, 0, 0) scale(${lScale.toFixed(4)})`;
          }

          if (t >= INTRO_DURATION_SEC) {
            triggerSmoothTransformToGlobe();
          }
        } else if (st === 'transforming') {
          galaxyMesh.visible = false;
          if (emblemRef.current) {
            const fadeElapsed = (nowMs - phaseRef.current.transformStartedAt) / 450;
            emblemRef.current.style.opacity = Math.max(0, 1 - fadeElapsed).toFixed(4);
          }

          const p = Math.min(1, (nowMs - phaseRef.current.transformStartedAt) / (TRANSFORM_DURATION_SEC * 1000));
          const ease = easeOutCubic(p);

          // Continuous spherical pull-back & re-center from glowing horizon to full clear 3D Earth
          _v1.copy(introHorizonDir).lerp(fullGlobeTargetDir, ease).normalize();
          const dist = horizonDist + (fullGlobeDist - horizonDist) * ease;
          camera.position.copy(_v1).multiplyScalar(dist);

          _v2.copy(horizonLookAt).lerp(_v3.set(0, 0, 0), ease);
          camera.lookAt(_v2);

          _sunPos.copy(camera.position).normalize().multiplyScalar(10).add(_v3.set(4, 4, 3));
          sunKey.position.copy(_sunPos);

          if (p >= 1) {
            phaseRef.current.stage = 'globe';
            controls.target.set(0, 0.14, 0);
            controls.enabled = true;
            controls.autoRotate = !targetLatLonRef.current.hasTarget && !isSoftwareGl;
            controls.update();
            setUiPhase('globe');
            onIntroCompleteRef.current();
          }
        } else if (st === 'diving' || diveRef.current.active) {
          controls.enabled = false;
          controls.autoRotate = false;
          const elapsed = Math.min(1, (nowMs - diveRef.current.startedAt) / 1300);
          const ease = elapsed < 0.5 ? 4 * elapsed * elapsed * elapsed : 1 - Math.pow(-2 * elapsed + 2, 3) / 2;

          _v1.copy(camera.position).normalize().lerp(flyToRef.current.dir, 0.14).normalize();
          const curLen = camera.position.length();
          const nextDist = curLen + (2.36 - curLen) * Math.max(0.08, ease * 0.25);
          camera.position.copy(_v1).multiplyScalar(nextDist);
          // Tilt camera upward slightly on final approach to mirror horizon arc
          _v2.copy(_v1).multiplyScalar(0.35 * ease).add(_v3.set(0, 0.42 * ease, 0));
          camera.lookAt(_v2);
          _sunPos.copy(_v1).multiplyScalar(10).add(_v3.set(3, 4, 3));
          sunKey.position.copy(_sunPos);

          if (elapsed >= 1) {
            diveRef.current.active = false;
            const cb = diveRef.current.onComplete;
            diveRef.current.onComplete = undefined;
            if (cb) cb();
          }
        } else {
          // Interactive full clear 3D Earth onboarding
          controls.enabled = true;
          if (flyToRef.current.active) {
            controls.autoRotate = false;
            const curDist = camera.position.length();
            const idealDist = 5.05;
            const nextDist = THREE.MathUtils.damp(curDist, idealDist, 4.5, dt);
            _v1.copy(camera.position).normalize().lerp(flyToRef.current.dir, 1 - Math.exp(-5.5 * dt)).normalize();
            camera.position.copy(_v1).multiplyScalar(nextDist);
            if (_v1.distanceTo(flyToRef.current.dir) < 0.015) {
              flyToRef.current.active = false;
            }
          }
          controls.update();
        }

        // Always drive Earth, Moon, Aurora, Satellites, Meteors, and distant Sun from the exact real astronomical subsolar direction
        if (st === 'intro' && !isFirstPrewarmFrame) {
          sunGroup.visible = false;
          sunBeamMesh.visible = false;
          moonGroup.visible = false;
          orbitalSpaceGroup.visible = false;
          auroraGroup.visible = false;
          deepSpaceObjectsGroup.visible = false;
        } else {
          _v2.copy(camera.position).normalize();
          _v3.crossVectors(_upVec, _v2);
          if (_v3.lengthSq() < 0.0001) _v3.set(1, 0, 0);
          _v3.normalize(); // camera right
          _v1.crossVectors(_v2, _v3).normalize(); // camera up

          earthSunDir.copy(realSubsolar);
          earthMat.uniforms.uSunDir.value.copy(earthSunDir);
          cloudMat.uniforms.uSunDir.value.copy(earthSunDir);
          outerAtmoMat.uniforms.uSunDir.value.copy(earthSunDir);
          auroraMat.uniforms.uSunDir.value.copy(earthSunDir);

          auroraGroup.visible = true;
          orbitalSpaceGroup.visible = isFirstPrewarmFrame || st === 'globe' || st === 'transforming';
          deepSpaceObjectsGroup.visible = isFirstPrewarmFrame || st === 'globe' || st === 'transforming';

          // Propagate ISS (locked onto real telemetry when live) & active orbital satellites along inclined planes
          const liveIss = liveIssRef.current;
          if (liveIss) {
            const issIncl = THREE.MathUtils.degToRad(51.6);
            latLonToVec3(liveIss.lat, liveIss.lon, 1, _issTargetVec).normalize();
            const sinRatio = Math.max(-1, Math.min(1, -_issTargetVec.y / Math.sin(issIncl)));
            const u0 = Math.asin(sinRatio);
            _issLocalVec.set(Math.cos(u0), -Math.sin(u0) * Math.sin(issIncl), Math.sin(u0) * Math.cos(issIncl));
            const omega = Math.atan2(_issTargetVec.x, _issTargetVec.z) - Math.atan2(_issLocalVec.x, _issLocalVec.z);
            issOrbitPlane.rotation.set(issIncl, omega, 0, 'YXZ');
            const driftRad = Math.min(0.08, Math.max(0, (nowMs - liveIss.syncedAtMs) * 0.0000045));
            const issAngle = u0 + driftRad;
            issCraft.position.set(Math.cos(issAngle) * issOrbitRadius, 0, Math.sin(issAngle) * issOrbitRadius);
            issCraft.rotation.y = -issAngle + Math.PI * 0.5;
          } else {
            const issAngle = sunTimeSec * 0.34;
            issCraft.position.set(Math.cos(issAngle) * issOrbitRadius, 0, Math.sin(issAngle) * issOrbitRadius);
            issCraft.rotation.y = -issAngle + Math.PI * 0.5;
          }

          for (let i = 0; i < orbitingSatellites.length; i++) {
            const sat = orbitingSatellites[i];
            const ang = sat.phase + sunTimeSec * sat.speed;
            sat.craft.position.set(Math.cos(ang) * sat.radius, 0, Math.sin(ang) * sat.radius);
            sat.craft.rotation.y = -ang;
          }

          // Update selected satellite track styles only when selection changes
          const activeCraftId = selectedCraftIdRef.current;
          if (lastStyledCraftId !== activeCraftId) {
            lastStyledCraftId = activeCraftId;
            craftEntries.forEach((entry) => {
              const isSel = entry.spec.id === activeCraftId;
              entry.trackMat.color.setHex(isSel ? entry.spec.colorHex : entry.baseTrackColor);
              entry.trackMat.opacity = isSel ? 0.68 : entry.baseTrackOpacity;
            });
          }

          const selectedEntry = activeCraftId ? craftEntries.get(activeCraftId) : undefined;
          if (selectedEntry && (st === 'globe' || st === 'transforming')) {
            selectedEntry.craft.updateWorldMatrix(true, false);
            selectedEntry.craft.getWorldPosition(_craftWorldPos);
            const r = _craftWorldPos.length();
            _nadirDir.copy(_craftWorldPos).divideScalar(Math.max(0.001, r));
            const horizonAngle = Math.acos(Math.min(0.998, 2.0 / Math.max(2.04, r)));
            const alpha = Math.min(0.46, Math.max(0.14, horizonAngle * 0.56));
            const dCenter = 2.0 * Math.cos(alpha);
            const rRing = 2.0 * Math.sin(alpha);
            const coneH = Math.max(0.06, r - dCenter);

            footprintConeMesh.position.copy(_nadirDir).multiplyScalar(dCenter + coneH * 0.5);
            footprintConeMesh.quaternion.setFromUnitVectors(_upVec, _nadirDir);
            footprintConeMesh.scale.set(rRing, coneH, rRing);
            footprintConeMat.color.setHex(selectedEntry.spec.colorHex);

            const ringPulse = 1 + 0.04 * Math.sin(nowMs * 0.006);
            footprintRingMesh.position.copy(_nadirDir).multiplyScalar(dCenter + 0.007);
            footprintRingMesh.quaternion.setFromUnitVectors(_upVec, _nadirDir);
            footprintRingMesh.scale.set(rRing * ringPulse, 1, rRing * ringPulse);
            footprintRingMat.color.setHex(selectedEntry.spec.colorHex);

            nadirDotMesh.position.copy(_nadirDir).multiplyScalar(2.008);
            nadirDotMat.color.setHex(selectedEntry.spec.colorHex);
            craftFxGroup.visible = true;

            if (followCraftRef.current && st === 'globe' && !flyToRef.current.active) {
              controls.autoRotate = false;
              const curCamLen = camera.position.length();
              _v1.copy(camera.position).normalize().lerp(_nadirDir, 1 - Math.exp(-4.5 * dt)).normalize();
              camera.position.copy(_v1).multiplyScalar(curCamLen);
            }

            if (nowMs - lastCraftTelemetryMs > 480) {
              lastCraftTelemetryMs = nowMs;
              const nextTel = buildCraftTelemetry(selectedEntry.spec, _craftWorldPos);
              setSelectedCraft((prev) =>
                prev &&
                prev.id === nextTel.id &&
                prev.lat === nextTel.lat &&
                prev.lon === nextTel.lon &&
                prev.altitudeKm === nextTel.altitudeKm
                  ? prev
                  : nextTel,
              );
            }
          } else {
            craftFxGroup.visible = false;
          }

          // Update occasional deep-space meteor trails (zero GC allocations)
          for (let i = 0; i < meteorPool.length; i++) {
            const m = meteorPool[i];
            const cycle = (sunTimeSec + m.offsetSec) % m.periodSec;
            const activeWindow = 1.45;
            if (cycle < activeWindow) {
              const p = cycle / activeWindow;
              m.mesh.visible = true;
              m.mesh.position.copy(m.start).addScaledVector(m.vel, p);
              m.mat.uniforms.uOpacity.value = Math.sin(p * Math.PI) * 0.92;
              _beamDir.copy(m.vel).normalize();
              _toCam.copy(camera.position).sub(m.mesh.position).normalize();
              _beamNormal.crossVectors(_toCam, _beamDir);
              if (_beamNormal.lengthSq() < 0.0001) _beamNormal.set(0, 1, 0);
              _beamNormal.normalize();
              _beamSide.crossVectors(_beamDir, _beamNormal).normalize();
              _beamMat4.makeBasis(_beamDir, _beamNormal, _beamSide);
              m.mesh.quaternion.setFromRotationMatrix(_beamMat4);
            } else {
              m.mesh.visible = false;
            }
          }

          // Position the animated 3D Sun far away in real orbital space (fixed relative to Earth!)
          _sunPos.copy(earthSunDir).multiplyScalar(19.0);
          sunGroup.position.copy(_sunPos);
          sunGroup.visible = isFirstPrewarmFrame || st === 'globe' || st === 'transforming';
          sunCoronaPlane.lookAt(camera.position);

          // Soft volumetric sunlight beam oriented from Sun toward Earth, billboarding perpendicular to camera
          sunBeamMesh.position.copy(earthSunDir).multiplyScalar(10.2);
          _beamDir.copy(_sunPos).normalize();
          _toCam.copy(camera.position).sub(sunBeamMesh.position).normalize();
          _beamSide.crossVectors(_beamDir, _toCam);
          if (_beamSide.lengthSq() < 0.0001) _beamSide.set(1, 0, 0);
          _beamSide.normalize();
          _beamNormal.crossVectors(_beamSide, _beamDir).normalize();
          _beamMat4.makeBasis(_beamSide, _beamDir, _beamNormal);
          sunBeamMesh.quaternion.setFromRotationMatrix(_beamMat4);
          sunBeamMesh.visible = isFirstPrewarmFrame || st === 'globe' || st === 'transforming';

          // Update directional sunlight rig pointing from Sun to Earth
          sunKey.position.copy(_sunPos);
          earthRimFill.position.copy(_v2).multiplyScalar(6.5).addScaledVector(_v1, 1.8);

          // Realistic 3D Moon positioned in upper-right cosmic sky with real solar phase & subtle Earthshine
          moonGroup.position
            .copy(_v2)
            .multiplyScalar(-5.4)
            .addScaledVector(_v3, 3.65)
            .addScaledVector(_v1, 2.05);
          moonMat.uniforms.uSunDir.value.copy(_sunPos).sub(moonGroup.position).normalize();
          moonMat.uniforms.uEarthDir.value.copy(moonGroup.position).negate().normalize();
          moonMesh.rotation.y = 0.6 + nowMs * 0.000018;
          moonGroup.visible = isFirstPrewarmFrame || st === 'globe' || st === 'transforming';
        }

        // Update projected world city labels directly via DOM transform (skip unchanged hidden labels)
        const cw = container.clientWidth || window.innerWidth;
        const ch = container.clientHeight || window.innerHeight;
        const camDirNorm = _v2.copy(camera.position).normalize();
        const showAnyLabels = prefs.labels && (st === 'globe' || st === 'transforming');
        for (let i = 0; i < MAJOR_GLOBE_LABELS.length; i++) {
          const el = labelElsRef.current[i];
          if (!el) continue;
          const city = MAJOR_GLOBE_LABELS[i];
          if (!showAnyLabels || (city.minZoom && camDist > city.minZoom)) {
            if (cityLabelShown[i]) {
              el.style.opacity = '0';
              cityLabelShown[i] = 0;
            }
            continue;
          }
          const wp = labelPosCache[i];
          _v1.copy(wp).normalize();
          const facing = _v1.dot(camDirNorm);
          if (facing <= 0.16) {
            if (cityLabelShown[i]) {
              el.style.opacity = '0';
              cityLabelShown[i] = 0;
            }
            continue;
          }
          _v3.copy(wp).project(camera);
          if (_v3.z < -1 || _v3.z > 1) {
            if (cityLabelShown[i]) {
              el.style.opacity = '0';
              cityLabelShown[i] = 0;
            }
            continue;
          }
          const sx = (_v3.x * 0.5 + 0.5) * cw;
          const sy = (-_v3.y * 0.5 + 0.5) * ch;
          if (sx < 16 || sx > cw - 16 || sy < 54 || sy > ch - 130) {
            if (cityLabelShown[i]) {
              el.style.opacity = '0';
              cityLabelShown[i] = 0;
            }
            continue;
          }
          const fade = Math.min(1, (facing - 0.16) / 0.25);
          cityLabelShown[i] = 1;
          el.style.opacity = (fade * 0.92).toFixed(2);
          el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
        }

        try {
          renderer!.render(scene, camera);
        } catch {
          triggerWebGLFallback();
          return;
        }
        if (gl.isContextLost()) {
          triggerWebGLFallback();
          return;
        }
        if (isSoftwareGl) afterDraw(() => tick(performance.now()));
        else frameId = requestAnimationFrame(tick);
      };

      wakeSceneLoop();

      let resizeTimer = 0;
      const onResize = () => {
        clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => {
          if (!container || !renderer || disposed) return;
          const w = container.clientWidth || window.innerWidth;
          const h = container.clientHeight || window.innerHeight;
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        }, 80);
      };
      window.addEventListener('resize', onResize);

      return () => {
        disposed = true;
        loopActive = false;
        wakeSceneLoopRef.current = () => {};
        clearTimeout(resizeTimer);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('resize', onResize);
        renderer?.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer?.domElement.removeEventListener('pointermove', onPointerMove);
        renderer?.domElement.removeEventListener('pointerup', onPointerUp);
        renderer?.domElement.removeEventListener('webglcontextlost', onContextLost);
        controls.removeEventListener('start', onControlStart);
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        controls.dispose();
        skyGeo.dispose();
        skyMat.dispose();
        milkyTex.dispose();
        starfieldGeo.dispose();
        starfieldMat.dispose();
        auroraNorthGeo.dispose();
        auroraSouthGeo.dispose();
        auroraMat.dispose();
        orbitalDisposables.forEach((d) => d.dispose());
        galaxyGeo.dispose();
        galaxyMat.dispose();
        earthGeo.dispose();
        earthMat.dispose();
        activeDayTex.dispose();
        activeNightTex.dispose();
        activeBumpTex.dispose();
        activeWaterTex.dispose();
        activeCloudsTex.dispose();
        coastGeometry.dispose();
        borderGeometry.dispose();
        coastMat.dispose();
        borderMat.dispose();
        sunGeo.dispose();
        sunMat.dispose();
        sunChromoGeo.dispose();
        sunChromoMat.dispose();
        sunCoronaGeo.dispose();
        sunCoronaMat.dispose();
        sunBeamGeo.dispose();
        sunBeamMat.dispose();
        moonGeo.dispose();
        moonMat.dispose();
        activeMoonTex.dispose();
        moonHaloTex.dispose();
        moonHaloMat.dispose();
        cloudGeo.dispose();
        cloudMat.dispose();
        outerAtmoGeo.dispose();
        outerAtmoMat.dispose();
        pinGeo.dispose();
        pinMat.dispose();
        ringGeo.dispose();
        ringMat.dispose();
        beamGeo.dispose();
        beamMat.dispose();
        renderer?.dispose();
      };
    } catch {
      renderer?.dispose();
      setWebglReady(false);
    }
  }, []);

  // Debounced real global geocoding search
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }

    const instantLocal = searchLocalWorldCities(q).map((c) => ({
      id: c.id,
      label: c.label,
      name: c.name,
      country: c.country,
      latitude: c.latitude,
      longitude: c.longitude,
      elevation: c.elevation,
      timezone: c.timezone,
    }));
    if (instantLocal.length > 0) {
      setSearchResults(instantLocal);
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        if (!res.ok) throw new Error('Geocode request failed');
        const data = await res.json();
        if (!mountedRef.current || controller.signal.aborted) return;
        const remote = (data.results ?? []) as GeocodeCandidate[];
        setSearchResults(remote.length > 0 ? remote : instantLocal);
      } catch {
        if (!mountedRef.current || controller.signal.aborted) return;
        setSearchResults(instantLocal);
      } finally {
        if (mountedRef.current && !controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 240);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const loadLocalWeatherAndPreview = async (loc: ObserverLocation) => {
    setSelectedLoc(loc);
    targetLatLonRef.current = { lat: loc.latitude, lon: loc.longitude, hasTarget: true };
    flyToRef.current = {
      active: true,
      dir: latLonToVec3(loc.latitude, loc.longitude, 1).normalize(),
    };

    setLoadingWeather(true);
    try {
      const res = await fetch(`/api/weather?lat=${loc.latitude}&lon=${loc.longitude}`);
      if (!res.ok) {
        if (mountedRef.current) setWeather(null);
        return;
      }
      const data = await res.json();
      if (!mountedRef.current) return;
      if (data.live && data.current) {
        const hourly = (data.hourly?.time ?? []).slice(0, 24).map((t: string, idx: number) => ({
          timeIso: t,
          hourLabel: new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          cloudCoverPct: data.hourly.cloud_cover?.[idx] ?? 0,
          cloudLowPct: data.hourly.cloud_cover_low?.[idx] ?? 0,
          cloudMidPct: data.hourly.cloud_cover_mid?.[idx] ?? 0,
          cloudHighPct: data.hourly.cloud_cover_high?.[idx] ?? 0,
          humidityPct: data.hourly.relative_humidity_2m?.[idx] ?? 50,
          rainProbPct: data.hourly.precipitation_probability?.[idx] ?? 0,
          tempC: data.hourly.temperature_2m?.[idx] ?? 15,
          visibilityMeters: data.hourly.visibility?.[idx] ?? 10000,
        }));
        setWeather({
          live: true,
          source: data.source,
          timezone: data.timezone,
          temperatureC: data.current.temperature_2m,
          humidityPct: data.current.relative_humidity_2m,
          rainProbPct: data.current.precipitation_probability,
          cloudCoverPct: data.current.cloud_cover,
          windKmh: data.current.wind_speed_10m,
          visibilityMeters: data.current.visibility,
          conditionLabel: weatherCodeToLabel(data.current.weather_code),
          hourly,
        });
      } else {
        setWeather(null);
      }
    } catch {
      if (mountedRef.current) setWeather(null);
    } finally {
      if (mountedRef.current) setLoadingWeather(false);
    }
  };

  useEffect(() => {
    if (initialLocation) {
      loadLocalWeatherAndPreview(initialLocation);
    }
  }, []);

  const processPositionFix = async (pos: GeolocationPosition) => {
    const lat = Number(pos.coords.latitude.toFixed(6));
    const lon = Number(pos.coords.longitude.toFixed(6));
    const accuracyMeters = Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : undefined;
    setGeoStatus(
      `Locked precise coordinates (${lat.toFixed(6)}°, ${lon.toFixed(6)}°${accuracyMeters ? ` ±${accuracyMeters}m` : ''}). Resolving locality...`,
    );
    try {
      const revRes = await fetch(`/api/reverse-geocode?lat=${lat}&lon=${lon}`);
      const rev = revRes.ok ? await revRes.json() : {};
      const loc: ObserverLocation = {
        label: rev.label || `${lat.toFixed(6)}°, ${lon.toFixed(6)}°`,
        city: rev.city || 'Current Site',
        country: rev.country || '',
        latitude: lat,
        longitude: lon,
        elevation: Math.round(pos.coords.altitude ?? 20),
        accuracyMeters,
        authorizedByUser: true,
        source: 'browser-gps',
      };
      setGeoStatus(null);
      await loadLocalWeatherAndPreview(loc);
    } catch {
      const loc: ObserverLocation = {
        label: `${lat.toFixed(6)}°, ${lon.toFixed(6)}°`,
        city: 'Precise Coordinates',
        country: '',
        latitude: lat,
        longitude: lon,
        elevation: Math.round(pos.coords.altitude ?? 0),
        accuracyMeters,
        authorizedByUser: true,
        source: 'browser-gps',
      };
      setGeoStatus(null);
      await loadLocalWeatherAndPreview(loc);
    }
  };

  const handleBrowserLocation = () => {
    if (!navigator.geolocation) {
      setGeoStatus('Browser geolocation unavailable. Please search any city or enter coordinates manually.');
      setManualMode(true);
      return;
    }
    setGeoStatus('Requesting precise GPS location permission...');
    navigator.geolocation.getCurrentPosition(
      processPositionFix,
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGeoStatus('Location permission declined. Search for any city worldwide or enter coordinates manually below.');
          setManualMode(true);
          return;
        }
        setGeoStatus('High-accuracy GPS timed out; acquiring network coordinates...');
        navigator.geolocation.getCurrentPosition(
          processPositionFix,
          () => {
            setGeoStatus('Unable to acquire location fix. Search for a city or enter coordinates manually below.');
            setManualMode(true);
          },
          { enableHighAccuracy: false, maximumAge: 0, timeout: 8000 },
        );
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
    );
  };

  const handleApplyManual = () => {
    const lat = Number(manualLat);
    const lon = Number(manualLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      setGeoStatus('Please enter valid latitude (-90 to 90) and longitude (-180 to 180).');
      return;
    }
    setGeoStatus(null);
    loadLocalWeatherAndPreview({
      label: manualLabel.trim() || `${lat.toFixed(6)}°, ${lon.toFixed(6)}°`,
      city: manualLabel.trim() || 'Custom Site',
      country: '',
      latitude: Number(lat.toFixed(6)),
      longitude: Number(lon.toFixed(6)),
      elevation: 0,
      authorizedByUser: true,
      source: 'manual',
    });
  };

  tapPinRef.current = async (rawLat: number, rawLon: number) => {
    const lat = Number(Math.max(-90, Math.min(90, rawLat)).toFixed(5));
    const lon = Number(Math.max(-180, Math.min(180, rawLon)).toFixed(5));
    const seq = ++tapSeqRef.current;
    const coordLabel = `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}°${lon >= 0 ? 'E' : 'W'}`;
    setGeoStatus(`Pinned ${coordLabel}. Resolving place name...`);
    try {
      const res = await fetch(`/api/reverse-geocode?lat=${lat}&lon=${lon}`);
      const rev = res.ok ? await res.json() : {};
      if (!mountedRef.current || seq !== tapSeqRef.current) return;
      const loc: ObserverLocation = {
        label: rev?.label || coordLabel,
        city: rev?.city || 'Selected Point',
        country: rev?.country || '',
        latitude: lat,
        longitude: lon,
        elevation: 0,
        authorizedByUser: true,
        source: 'manual',
      };
      setGeoStatus(null);
      await loadLocalWeatherAndPreview(loc);
    } catch {
      if (!mountedRef.current || seq !== tapSeqRef.current) return;
      setGeoStatus(null);
      await loadLocalWeatherAndPreview({
        label: coordLabel,
        city: 'Selected Point',
        country: '',
        latitude: lat,
        longitude: lon,
        elevation: 0,
        authorizedByUser: true,
        source: 'manual',
      });
    }
  };

  // Live ISS orbital polling + NOAA Kp index feed while on 3D Globe
  useEffect(() => {
    if (uiPhase !== 'globe') return;
    let active = true;

    const pollIss = async () => {
      try {
        const res = await fetch('/api/iss');
        if (!res.ok) return;
        const data = (await res.json()) as {
          live?: boolean;
          latitude?: number;
          longitude?: number;
          altitude?: number;
          velocity?: number;
          footprint?: number;
          visibility?: string;
          source?: string;
        };
        if (!active || !mountedRef.current || !data.live) return;
        if (Number.isFinite(data.latitude) && Number.isFinite(data.longitude)) {
          liveIssRef.current = {
            lat: Number(data.latitude),
            lon: Number(data.longitude),
            altitudeKm: Number(data.altitude ?? 420),
            velocityKmh: Number(data.velocity ?? 27580),
            footprintKm: Number(data.footprint ?? 4510),
            visibility: String(data.visibility ?? 'orbital'),
            source: String(data.source ?? 'WhereTheISS.at'),
            syncedAtMs: performance.now(),
          };
        }
      } catch {
        // non-blocking
      }
    };

    const pollAurora = async () => {
      try {
        const lat = selectedLoc?.latitude ?? 45;
        const lon = selectedLoc?.longitude ?? 0;
        const res = await fetch(`/api/aurora?lat=${lat}&lon=${lon}`);
        if (!res.ok) return;
        const data = (await res.json()) as { live?: boolean; kp?: number | null };
        if (!active || !mountedRef.current) return;
        if (data.live && typeof data.kp === 'number' && Number.isFinite(data.kp)) {
          setLiveKpIndex(data.kp);
          cosmicAudioRef.current?.setKpIndex(data.kp);
        }
      } catch {
        // non-blocking
      }
    };

    pollIss();
    pollAurora();
    const issTimer = window.setInterval(pollIss, 12_000);
    return () => {
      active = false;
      window.clearInterval(issTimer);
    };
  }, [uiPhase, selectedLoc?.latitude, selectedLoc?.longitude]);

  const handleToggleCosmicAudio = async () => {
    if (cosmicAudioOn) {
      cosmicAudioRef.current?.stop();
      setCosmicAudioOn(false);
      return;
    }
    if (!cosmicAudioRef.current) {
      cosmicAudioRef.current = new CosmicAmbientEngine();
    }
    const ok = await cosmicAudioRef.current.start(liveKpIndex);
    setCosmicAudioOn(ok);
  };

  const handleQuickTrackIss = () => {
    if (selectedCraft?.id === 'iss') {
      selectedCraftIdRef.current = null;
      setSelectedCraft(null);
      setFollowSelectedCraft(false);
      return;
    }
    const live = liveIssRef.current;
    const lat = live?.lat ?? 24;
    const lon = live?.lon ?? 12;
    const pos = latLonToVec3(lat, lon, 2.26);
    onSelectCraftRef.current(ISS_CRAFT_SPEC, pos, true);
    setFollowSelectedCraft(true);
  };

  const handleDiveAndEnter = () => {
    if (!selectedLoc || phaseRef.current.stage === 'diving') return;
    cosmicAudioRef.current?.stop();
    setCosmicAudioOn(false);
    selectedCraftIdRef.current = null;
    setSelectedCraft(null);
    setFollowSelectedCraft(false);
    phaseRef.current.stage = 'diving';
    setUiPhase('diving');

    flyToRef.current = {
      active: true,
      dir: latLonToVec3(selectedLoc.latitude, selectedLoc.longitude, 1).normalize(),
    };
    diveRef.current = {
      active: true,
      startedAt: performance.now(),
      onComplete: () => {
        onConfirmLocation(selectedLoc, weather);
      },
    };
  };

  const skyPreview = selectedLoc ? getSkyState(new Date(), selectedLoc, weather) : null;
  const showOnboardingHud = uiPhase === 'globe' || uiPhase === 'diving';

  return (
    <div className="fixed inset-0 h-[100dvh] w-screen overflow-hidden bg-[#02040b] text-slate-100 select-none">
      {/* FULL-SCREEN PERSISTENT 3D BLUE-MARBLE EARTH & COSMOS STAGE (always mounted underneath video) */}
      {webglReady ? (
        <div
          ref={stageRef}
          className={`absolute inset-0 h-full w-full ${
            uiPhase === 'globe' ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
        />
      ) : (
        <Canvas3DEarthFallback
          phaseRef={phaseRef}
          targetLatLonRef={targetLatLonRef}
          emblemRef={emblemRef}
          progressBarRef={progressBarRef}
          onPhaseSync={setUiPhase}
          onIntroComplete={onIntroComplete}
          onDiveCompleteRef={diveRef}
        />
      )}

      {/* CINEMATIC EARTH SUNRISE PHOTO INTRO — cross-fades cleanly into interactive 3D Earth on completion */}
      <div
        className={`absolute inset-0 z-10 overflow-hidden bg-[#02040b] transition-opacity duration-700 ${
          uiPhase === 'intro' ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <img
          key={introKey}
          src={INTRO_PHOTO_URL}
          alt="Earth sunrise horizon seen from orbit"
          decoding="async"
          className={`h-full w-full object-cover object-center ${uiPhase === 'intro' ? 'animate-intro-photo' : ''}`}
        />
        {/* Subtle dark cosmic vignette so the metallic SkyTrace logo pops identically to the video */}
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(2,5,14,0.28)_0%,rgba(2,4,12,0.52)_100%)]" />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#02040b]/55 via-transparent to-[#02040b]/70" />
      </div>

      {/* Smooth atmospheric dissolve veil during final dive transition into interface */}
      <div
        className={`pointer-events-none fixed inset-0 z-30 bg-[#040817] transition-opacity duration-700 ${
          uiPhase === 'diving' ? 'opacity-90 delay-600' : 'opacity-0'
        }`}
      />

      {/* INTRO OVERLAYS: Exact SkyTrace chevron-A wordmark & tagline from the video */}
      {uiPhase === 'intro' && (
        <>
          <div className="relative z-20 flex items-center justify-end gap-2.5 px-5 py-4 sm:px-8">
            <button
              onClick={triggerSmoothTransformToGlobe}
              className="flex min-h-[38px] items-center gap-1.5 rounded-full border border-sky-400/50 bg-[#050a1e]/75 px-4 py-1.5 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/35 whitespace-nowrap"
            >
              <span>Skip</span>
              <SkipForward className="h-3.5 w-3.5" />
            </button>
          </div>

          <div
            key={`logo-${introKey}`}
            ref={emblemRef}
            className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center text-center px-6 animate-intro-logo"
          >
            {/* Exact SKYTRΛCE geometric wordmark with chevron-A & metallic gradient matching the video */}
            <svg
              viewBox="0 0 920 138"
              className="w-[min(88vw,640px)] h-auto drop-shadow-[0_6px_28px_rgba(2,4,12,0.94)]"
              role="img"
              aria-label="SkyTrace — Explore, Discover, Understand"
            >
              <defs>
                <linearGradient id="skytraceVideoMetal" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="50%" stopColor="#E2E8F0" />
                  <stop offset="100%" stopColor="#94A3B8" />
                </linearGradient>
                <radialGradient id="skytraceApexGlint" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.82" />
                  <stop offset="40%" stopColor="#BAE6FD" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
                </radialGradient>
              </defs>

              <g transform="translate(-6 0)">
                {/* Soft glint right below the chevron-A apex matching the video */}
                <ellipse cx="626" cy="64" rx="44" ry="26" fill="url(#skytraceApexGlint)" />

                <g fill="url(#skytraceVideoMetal)">
                  {/* S (x: 64..134) */}
                  <path d="M126,28 C117,22 106,20 96,20 C82,20 74,25 74,33 C74,41 82,44 101,48 C122,52 135,59 135,74 C135,90 120,97 97,97 C81,97 67,92 58,83 L66,73 C74,80 85,85 98,85 C112,85 121,81 121,74 C121,66 113,63 95,59 C74,55 60,48 60,33 C60,18 75,8 97,8 C111,8 123,12 132,19 Z" />
                  {/* K (x: 166..244) */}
                  <path d="M166,11 H180 V51 L225,11 H243 L197,52 L246,95 H227 L187,60 L180,66 V95 H166 Z" />
                  {/* Y (x: 270..356) */}
                  <path d="M270,11 H287 L313,52 L339,11 H356 L320,66 V95 H306 V66 Z" />
                  {/* T (x: 382..454) */}
                  <path d="M382,11 H454 V24 H425 V95 H411 V24 H382 Z" />
                  {/* R (x: 484..558) */}
                  <path d="M484,11 H525 C544,11 556,21 556,37 C556,50 547,59 534,62 L559,95 H542 L519,63 H498 V95 H484 Z M498,24 V51 H523 C535,51 542,46 542,37 C542,29 535,24 523,24 Z" />
                  {/* Λ (signature crossbar-free chevron A from the video, x: 584..668, apex: 626) */}
                  <path d="M626,9 L669,95 H653 L626,38 L599,95 H583 Z" />
                  {/* C (x: 696..776) */}
                  <path d="M768,31 C760,24 750,21 738,21 C717,21 704,34 704,53 C704,72 717,85 738,85 C750,85 760,81 769,74 L777,84 C767,93 753,97 737,97 C708,97 689,79 689,53 C689,27 708,9 737,9 C753,9 767,14 776,22 Z" />
                  {/* E (x: 804..870) */}
                  <path d="M804,11 H869 V24 H818 V46 H862 V58 H818 V82 H870 V95 H804 Z" />
                </g>
              </g>

              {/* Tagline matching the video word-for-word */}
              <text
                x="460"
                y="129"
                textAnchor="middle"
                fill="#E2E8F0"
                fillOpacity="0.95"
                fontFamily="'Outfit', 'Plus Jakarta Sans', system-ui, sans-serif"
                fontSize="21"
                fontWeight="400"
                letterSpacing="7.5"
              >
                EXPLORE · DISCOVER · UNDERSTAND
              </text>
            </svg>
          </div>

          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 w-full px-8 pb-5">
            <div className="mx-auto h-0.5 max-w-md overflow-hidden rounded-full bg-white/15">
              <div
                key={`prog-${introKey}`}
                ref={progressBarRef}
                className="h-full w-full origin-left rounded-full bg-gradient-to-r from-sky-400 via-cyan-300 to-indigo-400 animate-intro-progress"
              />
            </div>
          </div>
        </>
      )}

      {/* Projected Crisp World City Labels (zero React re-renders per frame) */}
      {webglReady && (uiPhase === 'globe' || uiPhase === 'transforming') && (
        <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden="true">
          {MAJOR_GLOBE_LABELS.map((city, idx) => (
            <div
              key={city.name}
              ref={(el) => {
                labelElsRef.current[idx] = el;
              }}
              style={{ opacity: 0, willChange: 'transform, opacity' }}
              className="absolute left-0 top-0 flex items-center gap-1 whitespace-nowrap"
            >
              <span className="h-1 w-1 rounded-full bg-white/90 shadow-[0_0_4px_rgba(2,4,12,0.95)]" />
              <span className="text-[10px] font-medium tracking-wide text-white/95 drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]">
                {city.name}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* LOCATION ONBOARDING OVERLAY (no backdrop-blur over WebGL canvas; fades in seamlessly when camera centers on Earth) */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col items-center pt-5 sm:pt-7 px-4 text-center transition-all duration-700 ${
          uiPhase === 'globe' ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-4'
        }`}
      >
        <p className="font-mono text-[10px] sm:text-xs tracking-[0.26em] text-sky-300 uppercase drop-shadow">
          SkyTrace Global Calibration
        </p>
        <h1 className="mt-1 font-display text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-white drop-shadow-[0_2px_18px_rgba(2,4,12,0.95)]">
          WHERE ARE YOU EXPLORING FROM?
        </h1>
        <p className="mt-1 hidden sm:block text-[11px] text-slate-300/85 drop-shadow">
          Drag to spin · Scroll or pinch to zoom · Click anywhere on Earth to pin
        </p>
      </div>

      {/* Compact Globe Layer, Live ISS & Cosmic Audio Controls (pinned top-right, zero center occlusion, no backdrop-blur over WebGL) */}
      {webglReady && uiPhase === 'globe' && (
        <div className="absolute right-3 top-3 sm:right-5 sm:top-5 z-20 flex flex-col items-end gap-1.5">
          <div className="flex flex-wrap items-center justify-end gap-1 rounded-xl border border-white/15 bg-[#050a1e]/88 px-1.5 py-1 shadow-lg">
            <button
              type="button"
              onClick={handleQuickTrackIss}
              title="Track live ISS position & 3D ground footprint cone"
              className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition whitespace-nowrap ${
                selectedCraft?.id === 'iss'
                  ? 'bg-sky-500/30 text-sky-100 border border-sky-400/50'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Orbit className="h-3 w-3 text-sky-300" />
              <span>Track ISS</span>
            </button>
            <button
              type="button"
              onClick={handleToggleCosmicAudio}
              title="Toggle procedural solar-wind & Kp aurora ambient synth"
              className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition whitespace-nowrap ${
                cosmicAudioOn
                  ? 'bg-violet-500/30 text-violet-100 border border-violet-400/50'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {cosmicAudioOn ? <Volume2 className="h-3 w-3 text-violet-300" /> : <VolumeX className="h-3 w-3" />}
              <span className="hidden sm:inline">{cosmicAudioOn ? `Audio · Kp ${liveKpIndex}` : 'Cosmic Audio'}</span>
            </button>
            <span className="h-3.5 w-px bg-white/15 mx-0.5" />
            <button
              type="button"
              onClick={() => setShowClouds((v) => !v)}
              title="Toggle satellite clouds"
              className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition whitespace-nowrap ${
                showClouds ? 'bg-white/15 text-sky-200' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Cloud className="h-3 w-3" />
              <span className="hidden lg:inline">Clouds</span>
            </button>
            <button
              type="button"
              onClick={() => setShowBorders((v) => !v)}
              title="Toggle coastlines & borders"
              className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition whitespace-nowrap ${
                showBorders ? 'bg-white/15 text-sky-200' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe className="h-3 w-3" />
              <span className="hidden lg:inline">Borders</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLabels((v) => !v)}
              title="Toggle major city labels"
              className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition whitespace-nowrap ${
                showLabels ? 'bg-white/15 text-sky-200' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Tag className="h-3 w-3" />
              <span className="hidden lg:inline">Labels</span>
            </button>
          </div>
          {textureStatus === 'loading' && (
            <span className="rounded-md bg-[#050a1e]/75 px-2 py-0.5 text-[9.5px] font-mono text-sky-300/90">
              Loading 4K imagery…
            </span>
          )}
        </div>
      )}

      {/* Selected Spacecraft Telemetry & Ground Footprint Readout Card (non-blocking corner card, zero backdrop-blur) */}
      {webglReady && uiPhase === 'globe' && selectedCraft && (
        <div className="absolute left-3 top-20 sm:left-5 sm:top-24 z-20 w-72 max-w-[calc(100vw-24px)] rounded-xl border border-sky-400/40 bg-[#050a1e]/92 p-3 shadow-2xl">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Radio className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                <p className="truncate font-display text-xs font-bold text-white">{selectedCraft.name}</p>
              </div>
              <p className="mt-0.5 font-mono text-[10px] text-sky-300/90">
                NORAD {selectedCraft.noradId} · {selectedCraft.orbitType}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close spacecraft telemetry"
              onClick={() => {
                selectedCraftIdRef.current = null;
                setSelectedCraft(null);
                setFollowSelectedCraft(false);
              }}
              className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-1.5 font-mono text-[10px] tabular-nums">
            <div className="rounded-lg border border-white/10 bg-slate-950/75 px-2 py-1">
              <span className="block text-[9px] text-slate-400">ALTITUDE</span>
              <span className="text-slate-100">{selectedCraft.altitudeKm.toLocaleString()} km</span>
            </div>
            <div className="rounded-lg border border-white/10 bg-slate-950/75 px-2 py-1">
              <span className="block text-[9px] text-slate-400">VELOCITY</span>
              <span className="text-slate-100">{selectedCraft.velocityKmh.toLocaleString()} km/h</span>
            </div>
            <div className="rounded-lg border border-white/10 bg-slate-950/75 px-2 py-1">
              <span className="block text-[9px] text-slate-400">SUB-SAT POINT</span>
              <span className="text-sky-200">
                {selectedCraft.lat.toFixed(1)}°, {selectedCraft.lon.toFixed(1)}°
              </span>
            </div>
            <div className="rounded-lg border border-white/10 bg-slate-950/75 px-2 py-1">
              <span className="block text-[9px] text-slate-400">FOOTPRINT · INC</span>
              <span className="text-slate-100">
                {selectedCraft.footprintKm.toLocaleString()} km · {selectedCraft.inclinationDeg}°
              </span>
            </div>
          </div>

          <div className="mt-2.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFollowSelectedCraft((v) => !v)}
              className={`flex-1 rounded-lg border px-2 py-1.5 text-[10px] font-semibold transition ${
                followSelectedCraft
                  ? 'border-sky-400/60 bg-sky-500/25 text-sky-100'
                  : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
              }`}
            >
              {followSelectedCraft ? 'Tracking Orbit' : 'Follow Craft'}
            </button>
            <button
              type="button"
              onClick={() => tapPinRef.current(selectedCraft.lat, selectedCraft.lon)}
              className="flex-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2 py-1.5 text-[10px] font-semibold text-emerald-100 hover:bg-emerald-500/25"
            >
              Pin Ground Track
            </button>
          </div>
          <p className="mt-1.5 truncate font-mono text-[9px] text-slate-400">
            {selectedCraft.isLive ? 'Live' : 'Model'} · {selectedCraft.source}
          </p>
        </div>
      )}

      {showOnboardingHud && (
        <div
          className={`absolute inset-x-0 bottom-0 z-20 px-4 pb-4 sm:pb-6 flex justify-center max-h-[calc(100dvh-76px)] overflow-y-auto overscroll-contain transition-all duration-700 ${
            uiPhase === 'diving' ? 'opacity-0 translate-y-6 pointer-events-none' : 'opacity-100 translate-y-0'
          }`}
        >
          <div className="relative w-full max-w-4xl rounded-2xl border border-sky-400/25 bg-[#050a1e]/88 shadow-[0_20px_50px_rgba(2,4,12,0.9)] p-3.5 sm:p-4 space-y-3">
            {searchResults.length > 0 && (
              <div className="absolute bottom-full left-0 right-0 mb-2 max-h-56 overflow-y-auto rounded-2xl border border-sky-400/35 bg-[#060c20]/96 divide-y divide-white/10 shadow-2xl">
                {searchResults.map((cand) => (
                  <button
                    key={cand.id}
                    onClick={() => {
                      setSearchQuery(cand.label);
                      setSearchResults([]);
                      loadLocalWeatherAndPreview({
                        label: cand.label,
                        city: cand.name,
                        country: cand.country,
                        latitude: Number(cand.latitude.toFixed(6)),
                        longitude: Number(cand.longitude.toFixed(6)),
                        elevation: cand.elevation,
                        timezone: cand.timezone,
                        authorizedByUser: true,
                        source: 'search',
                      });
                    }}
                    className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs sm:text-sm text-slate-100 hover:bg-sky-500/20"
                  >
                    <span className="truncate font-medium">{cand.label}</span>
                    <span className="font-mono text-xs text-sky-300 shrink-0 ml-3 tabular-nums">
                      {cand.latitude.toFixed(4)}°, {cand.longitude.toFixed(4)}°
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <div className="relative flex-1 flex items-center">
                <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-sky-300" />
                <input
                  id="city-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearchResults([]);
                    }
                  }}
                  placeholder="Search any city worldwide (e.g. Mangalore, Chikmagalur, Tokyo, London...)"
                  className="w-full rounded-xl border border-white/15 bg-slate-950/85 py-2.5 pl-10 pr-10 text-xs sm:text-sm text-white placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
                />
                {searching ? (
                  <Loader2 className="absolute right-3 h-4 w-4 animate-spin text-sky-400" />
                ) : searchQuery.length > 0 ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults([]);
                    }}
                    className="absolute right-2.5 flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={handleBrowserLocation}
                  className="flex min-h-[40px] items-center gap-2 rounded-xl border border-sky-400/45 bg-sky-500/20 px-3.5 py-2 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/30 whitespace-nowrap"
                >
                  <Crosshair className="h-3.5 w-3.5 text-sky-300" />
                  <span>Use Precise Location</span>
                </button>
                <button
                  onClick={() => setManualMode((v) => !v)}
                  className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10 whitespace-nowrap"
                >
                  <Compass className="h-3.5 w-3.5 text-violet-300" />
                  <span>{manualMode ? 'Hide' : 'Coords'}</span>
                </button>
              </div>
            </div>

            {geoStatus && <p className="text-[11px] text-amber-300">{geoStatus}</p>}

            {manualMode && (
              <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/10 bg-slate-950/80 p-2.5 sm:grid-cols-3">
                <input
                  type="text"
                  value={manualLabel}
                  onChange={(e) => setManualLabel(e.target.value)}
                  placeholder="Site name"
                  className="rounded-lg border border-white/15 bg-slate-900 px-3 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
                  step="0.0001"
                  value={manualLat}
                  onChange={(e) => setManualLat(e.target.value)}
                  placeholder="Latitude"
                  className="rounded-lg border border-white/15 bg-slate-900 px-3 py-1.5 text-xs text-white font-mono"
                />
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.0001"
                    value={manualLon}
                    onChange={(e) => setManualLon(e.target.value)}
                    placeholder="Longitude"
                    className="w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-1.5 text-xs text-white font-mono"
                  />
                  <button
                    onClick={handleApplyManual}
                    className="rounded-lg bg-violet-500/30 px-3 py-1.5 text-xs font-semibold text-violet-100 hover:bg-violet-500/45 shrink-0"
                  >
                    Pin
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mr-1">
                Quick Sites:
              </span>
              {CURATED_OBSERVATORY_LOCATIONS.slice(0, 6).map((preset) => {
                const isSelected = selectedLoc?.label === preset.label;
                return (
                  <button
                    key={preset.label}
                    onClick={() => loadLocalWeatherAndPreview(preset)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition whitespace-nowrap ${
                      isSelected
                        ? 'border-sky-400/60 bg-sky-500/25 text-sky-100'
                        : 'border-white/10 bg-white/5 text-slate-200 hover:border-sky-400/45 hover:bg-sky-500/15'
                    }`}
                  >
                    {preset.city}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-0.5">
              {selectedLoc ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <MapPin className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                    <span className="truncate font-semibold text-white">{selectedLoc.label}</span>
                  </div>
                  <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                    {selectedLoc.latitude.toFixed(6)}°, {selectedLoc.longitude.toFixed(6)}°
                    {selectedLoc.accuracyMeters ? ` (±${selectedLoc.accuracyMeters}m)` : ''}
                  </span>
                  {loadingWeather ? (
                    <span className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
                      Syncing sky...
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                      {weather ? `${weather.temperatureC}°C · ${weather.cloudCoverPct}% cloud` : ''}
                      {skyPreview ? ` · Clarity ${skyPreview.skyClarityPct}%` : ''}
                    </span>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  Select a quick observatory site above, use GPS, or search any city worldwide.
                </p>
              )}

              <button
                disabled={!selectedLoc || uiPhase === 'diving'}
                onClick={handleDiveAndEnter}
                className="flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 via-indigo-500 to-violet-600 px-5 py-2 text-xs sm:text-sm font-semibold text-white shadow-[0_0_24px_rgba(56,189,248,0.45)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 shrink-0"
              >
                <span>{uiPhase === 'diving' ? 'Zooming to Location...' : 'Explore from Here'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
