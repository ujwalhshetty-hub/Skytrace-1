// src/components/SkyExplorer.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as Astronomy from 'astronomy-engine';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  AlertTriangle,
  BellRing,
  Clock,
  Compass,
  Crosshair,
  Database,
  Flame,
  Globe,
  Grid2x2,
  Heart,
  Layers,
  Navigation,
  Orbit,
  Pause,
  Play,
  RefreshCw,
  Satellite,
  Search,
  Sparkles,
  Telescope,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { FramingAndEphemerisView } from './FramingAndEphemerisView.tsx';
import {
  predictSgp4Passes,
  propagateComets,
  type CometElements,
  type TleRecord,
} from '../lib/cometsAndTle.ts';
import { formatDecDeg, formatRaHours } from '../lib/telescopeClient.ts';
import {
  BRIGHT_STARS,
  CONSTELLATION_LINES,
  getCatalogAsteroidsState,
  getDwarfPlanetMarkers,
  getHeliocentricPlanets,
  getMeteorShowersState,
  getSkyState,
  getUpcomingSolarSystemMilestones,
  type CatalogAsteroidLiveState,
  type CelestialBodyState,
  type MeteorShowerLiveState,
  type ObserverLocation,
  type WeatherSnapshot,
} from '../lib/astronomy.ts';
import {
  ASTEROID_ORBITAL_FAMILIES,
  ASTEROID_SPECTRAL_TYPES,
  NASA_PLANETARY_FACT_SHEETS,
  type NasaDsoReferenceSpec,
  type NasaPlanetFactSheet,
} from '../lib/nasaData.ts';
import {
  computeEquipmentMetrics,
  evaluateGearSuitability,
  predictSatellitePasses,
  type PredictedSatellitePass,
} from '../lib/satellitesAndQuests.ts';
import type { EquipmentProfile, ObservationRecord } from '../types/skytrace.ts';
import { acquireSafeWebGLContext } from '../lib/webglSafety.ts';
import {
  applyRadialRingUVs,
  createPlanetSurfaceTexture,
  createSaturnRingTexture,
  createSunTexture,
} from '../lib/solarSystemTextures.ts';
import { InteractiveSky3D, type Sky3DTargetSelection, type SkyStarProjected } from './InteractiveSky3D.tsx';
import { StarClusterTrackerCard } from './StarClusterTrackerCard.tsx';

const _orreryOffsetVec = new THREE.Vector3();
const _orreryRaycaster = new THREE.Raycaster();
const _orreryPointerNdc = new THREE.Vector2();

function azToCompass(azDeg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const norm = ((azDeg % 360) + 360) % 360;
  return dirs[Math.round(norm / 45) % 8];
}

function elevationQualityLabel(altDeg: number): string {
  if (altDeg < 0) return 'Below Horizon';
  if (altDeg >= 55) return 'High Overhead (Minimal Atmosphere)';
  if (altDeg >= 20) return 'Ideal Viewing Band';
  return 'Low Horizon (Haze / Extinction)';
}

function twilightPhaseLabel(sunAltDeg: number): string {
  if (sunAltDeg > 0) return 'Daylight';
  if (sunAltDeg > -6) return 'Civil Twilight';
  if (sunAltDeg > -12) return 'Nautical Twilight';
  if (sunAltDeg > -18) return 'Astronomical Twilight';
  return 'Deep Astronomical Dark';
}

function decodeSpectralClass(spectral: string): string {
  const lead = spectral.trim().charAt(0).toUpperCase();
  const map: Record<string, string> = {
    O: 'Hot blue supergiant/main-sequence (~30,000+ K)',
    B: 'Luminous blue-white B-type star (10,000–30,000 K)',
    A: 'Crisp white A-type hydrogen star (7,500–10,000 K)',
    F: 'Yellow-white F-type star (6,000–7,500 K)',
    G: 'Solar-type yellow G-type star (5,200–6,000 K)',
    K: 'Orange K-type giant/dwarf star (3,700–5,200 K)',
    M: 'Cool crimson-orange M-type supergiant/dwarf (<3,700 K)',
  };
  return map[lead] ?? `Spectral classification ${spectral}`;
}

interface SkyExplorerProps {
  location: ObserverLocation;
  weather: WeatherSnapshot | null;
  initialSelectedObjectId?: string | null;
  initialSubTab?: 'skymap' | 'solarsystem' | 'asteroids' | 'satellites' | 'nasa' | 'framing' | null;
  followedObjects: string[];
  onToggleFollow: (name: string) => void;
  equipmentProfile?: EquipmentProfile | null;
  observations?: ObservationRecord[];
  onScheduleSatPassAlert?: (pass: PredictedSatellitePass) => void;
}

interface IssTelemetry {
  live: boolean;
  source: string;
  latitude?: number;
  longitude?: number;
  altitude?: number;
  velocity?: number;
  visibility?: string;
  footprint?: number;
  timestamp?: number;
  error?: string;
}

interface NasaNeowsPayload {
  live: boolean;
  source?: string;
  date?: string;
  count?: number;
  error?: string;
  asteroids: Array<{
    id: string;
    name: string;
    closeApproachTime: string;
    missDistanceLd: number;
    missDistanceKm: number;
    relativeVelocityKms: number;
    estimatedDiameterM: number;
    absoluteMagH: number;
    estimatedVisualMag: number;
    isPotentiallyHazardous: boolean;
    opticsMethod: string;
    minTelescopeZoom: string;
    opticsNote: string;
    jplUrl?: string;
  }>;
}

interface NasaDonkiPayload {
  live: boolean;
  source?: string;
  kpIndex?: number | null;
  error?: string;
  alerts: Array<{
    id: string;
    type: string;
    time: string;
    summary: string;
    opticsImpact: string;
  }>;
}

function isPlanetFactSheet(fact: NasaPlanetFactSheet | NasaDsoReferenceSpec | null): fact is NasaPlanetFactSheet {
  return Boolean(fact && 'equatorialDiameterKm' in fact);
}

type SkySelectionState =
  | { kind: 'body'; body: CelestialBodyState }
  | { kind: 'star'; star: SkyStarProjected }
  | { kind: 'meteor'; meteor: MeteorShowerLiveState }
  | { kind: 'asteroid'; asteroid: CatalogAsteroidLiveState };

export const SkyExplorer: React.FC<SkyExplorerProps> = ({
  location,
  weather,
  initialSelectedObjectId,
  initialSubTab,
  followedObjects,
  onToggleFollow,
  equipmentProfile,
  observations = [],
  onScheduleSatPassAlert,
}) => {
  const [subTab, setSubTab] = useState<'skymap' | 'solarsystem' | 'asteroids' | 'satellites' | 'nasa' | 'framing'>(
    initialSubTab ?? 'skymap',
  );
  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [skyViewMode, setSkyViewMode] = useState<'3d' | '2d'>('3d');
  const [obsTime, setObsTime] = useState<Date>(() => new Date());
  const [searchTerm, setSearchTerm] = useState('');
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const globalSearchRef = useRef<HTMLDivElement | null>(null);
  const [catalogFilter, setCatalogFilter] = useState<
    'all' | 'forgear' | 'planets' | 'deepsky' | 'asteroids' | 'meteors' | 'liked'
  >('all');
  const [showConstellations, setShowConstellations] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showDeepSky, setShowDeepSky] = useState(true);
  const [showRadiants, setShowRadiants] = useState(true);
  const [showAsteroids, setShowAsteroids] = useState(true);
  const [showFovReticle, setShowFovReticle] = useState(false);

  // AR Compass Point-and-Identify State
  const [arEnabled, setArEnabled] = useState(false);
  const [arOrientation, setArOrientation] = useState<{ altDeg: number; azDeg: number } | null>(null);
  const [arStatusMsg, setArStatusMsg] = useState<string | null>(null);

  const [sky3dFocus, setSky3dFocus] = useState<{ altDeg: number; azDeg: number; seq: number } | null>(null);
  const [sky3dZoomReq, setSky3dZoomReq] = useState<{ action: 'in' | 'out' | 'reset'; seq: number } | null>(null);

  // Solar System 3D Time-Lapse State
  const [solarSimDate, setSolarSimDate] = useState<Date>(() => new Date());
  const [orreryPlaying, setOrreryPlaying] = useState(false);
  const [orrerySpeedDaysPerSec, setOrrerySpeedDaysPerSec] = useState<number>(30);
  const solarMilestones = useMemo(() => getUpcomingSolarSystemMilestones(new Date()), []);
  const gearMetrics = useMemo(() => computeEquipmentMetrics(equipmentProfile), [equipmentProfile]);

  // Refs keep 60 FPS orbital time-lapse inside Three.js with zero React re-renders per frame
  const orreryPlayingRef = useRef(orreryPlaying);
  orreryPlayingRef.current = orreryPlaying;
  const orrerySpeedRef = useRef(orrerySpeedDaysPerSec);
  orrerySpeedRef.current = orrerySpeedDaysPerSec;
  const solarSimTimeRef = useRef<number>(solarSimDate.getTime());
  const solarDateTextRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    solarSimTimeRef.current = solarSimDate.getTime();
    if (solarDateTextRef.current) {
      solarDateTextRef.current.textContent = solarSimDate.toLocaleDateString([], {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    }
  }, [solarSimDate]);

  // AR DeviceOrientation Listener (throttled ~20Hz + deadband to avoid 60Hz full-tree re-renders)
  useEffect(() => {
    if (!arEnabled) return;
    let receivedSensor = false;
    let lastArEmitMs = 0;
    let lastAz = -999;
    let lastAlt = -999;
    const timer = window.setTimeout(() => {
      if (!receivedSensor) {
        setArStatusMsg('Live compass sensors unavailable on this browser — drag sky dome or search targets.');
      }
    }, 1800);

    const onOrientation = (ev: DeviceOrientationEvent) => {
      const anyEv = ev as DeviceOrientationEvent & { webkitCompassHeading?: number };
      const rawAlpha = typeof anyEv.webkitCompassHeading === 'number'
        ? anyEv.webkitCompassHeading
        : typeof ev.alpha === 'number'
          ? 360 - ev.alpha
          : null;
      const rawBeta = typeof ev.beta === 'number' ? ev.beta : null;
      if (rawAlpha === null && rawBeta === null) return;
      receivedSensor = true;
      const now = performance.now();
      if (now - lastArEmitMs < 50) return;
      const azDeg = Math.round(((rawAlpha ?? 180) % 360 + 360) % 360);
      // Portrait upright beta ~90° looks at horizon (0°), tilted back toward 180° looks toward zenith (+85°)
      const isLandscape = window.innerWidth > window.innerHeight;
      const tiltSource = isLandscape ? Math.abs(ev.gamma ?? 65) : (rawBeta ?? 90);
      const altDeg = Math.max(-8, Math.min(86, Math.round((tiltSource - 90) * 1.15 + 22)));
      if (Math.abs(azDeg - lastAz) < 1 && Math.abs(altDeg - lastAlt) < 1) return;
      lastArEmitMs = now;
      lastAz = azDeg;
      lastAlt = altDeg;
      setArStatusMsg((prev) => (prev === null ? prev : null));
      setArOrientation({ azDeg, altDeg });
    };

    window.addEventListener('deviceorientationabsolute', onOrientation as EventListener, true);
    window.addEventListener('deviceorientation', onOrientation, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('deviceorientationabsolute', onOrientation as EventListener, true);
      window.removeEventListener('deviceorientation', onOrientation, true);
    };
  }, [arEnabled]);

  const handleToggleArCompass = async () => {
    if (arEnabled) {
      setArEnabled(false);
      setArStatusMsg(null);
      return;
    }
    setSkyViewMode('3d');
    const DevOri = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (DevOri && typeof DevOri.requestPermission === 'function') {
      try {
        const perm = await DevOri.requestPermission();
        if (perm !== 'granted') {
          setArStatusMsg('Motion sensor permission declined. Enable Motion & Orientation in browser settings.');
          return;
        }
      } catch {
        setArStatusMsg('Could not request compass orientation access on this browser.');
        return;
      }
    }
    setArEnabled(true);
  };

  // 2D Dome fallback pan/zoom state (with rAF pointer-drag batching to avoid jank)
  const skyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const pendingPanRef = useRef<{ x: number; y: number } | null>(null);
  const panRafRef = useRef(0);
  const dragRef = useRef<{ active: boolean; x: number; y: number; startX: number; startY: number; moved: boolean }>({
    active: false,
    x: 0,
    y: 0,
    startX: 0,
    startY: 0,
    moved: false,
  });

  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      if (globalSearchRef.current && !globalSearchRef.current.contains(e.target as Node)) {
        setGlobalSearchOpen(false);
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      cancelAnimationFrame(panRafRef.current);
    };
  }, []);

  useEffect(() => {
    if (subTab !== 'skymap' || skyViewMode !== '2d') return;
    const canvas = skyCanvasRef.current;
    if (!canvas) return;
    let pinchDist = 0;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      setZoom((z) => Math.max(0.75, Math.min(2.6, z - e.deltaY * 0.0014)));
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        dragRef.current.active = false;
        pinchDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY,
        );
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        e.stopPropagation();
        const nextDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY,
        );
        if (pinchDist > 0) {
          const ratio = nextDist / pinchDist;
          setZoom((z) => Math.max(0.75, Math.min(2.6, z * ratio)));
        }
        pinchDist = nextDist;
      }
    };
    const onTouchEnd = () => {
      pinchDist = 0;
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd);
    return () => {
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
    };
  }, [subTab, skyViewMode]);

  const skyData = useMemo(() => getSkyState(obsTime, location, weather), [obsTime, location, weather]);

  const meteorShowers = useMemo(
    () => getMeteorShowersState(obsTime, location, skyData.moon.illuminationPct, skyData.moon.altitudeDeg),
    [obsTime, location, skyData.moon.illuminationPct, skyData.moon.altitudeDeg],
  );

  const catalogAsteroids = useMemo(() => getCatalogAsteroidsState(obsTime, location), [obsTime, location]);

  const [selectedTarget, setSelectedTarget] = useState<SkySelectionState | null>(null);
  const appliedInitialIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialSelectedObjectId && initialSelectedObjectId !== appliedInitialIdRef.current) {
      const match = skyData.bodies.find((b) => b.id === initialSelectedObjectId);
      if (match) {
        appliedInitialIdRef.current = initialSelectedObjectId;
        setSelectedTarget({ kind: 'body', body: match });
        setSky3dFocus({ altDeg: match.altitudeDeg, azDeg: match.azimuthDeg, seq: Date.now() });
        return;
      }
    }
    if (!selectedTarget && skyData.bodies.length > 0) {
      const def = skyData.bodies[4] ?? skyData.bodies[0];
      if (def) setSelectedTarget({ kind: 'body', body: def });
    }
  }, [initialSelectedObjectId, skyData.bodies, selectedTarget]);

  // Compute star horizon positions for current obsTime & location
  const projectedStars: SkyStarProjected[] = useMemo(() => {
    const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
    return BRIGHT_STARS.map((star) => {
      const hor = Astronomy.Horizon(obsTime, observer, star.raHours, star.decDeg, 'normal');
      return {
        ...star,
        altitudeDeg: Math.round(hor.altitude * 10) / 10,
        azimuthDeg: Math.round(hor.azimuth * 10) / 10,
      };
    });
  }, [obsTime, location]);

  // Keep every inspected target synced to live obsTime / location coordinates
  const resolvedSelectedTarget: SkySelectionState | null = useMemo(() => {
    if (!selectedTarget) return null;
    if (selectedTarget.kind === 'body') {
      const fresh = skyData.bodies.find((b) => b.id === selectedTarget.body.id);
      return fresh ? { kind: 'body', body: fresh } : selectedTarget;
    }
    if (selectedTarget.kind === 'star') {
      const fresh = projectedStars.find((s) => s.id === selectedTarget.star.id);
      return fresh ? { kind: 'star', star: fresh } : selectedTarget;
    }
    if (selectedTarget.kind === 'meteor') {
      const fresh = meteorShowers.find((m) => m.id === selectedTarget.meteor.id);
      return fresh ? { kind: 'meteor', meteor: fresh } : selectedTarget;
    }
    if (selectedTarget.kind === 'asteroid') {
      const fresh = catalogAsteroids.find((a) => a.id === selectedTarget.asteroid.id);
      return fresh ? { kind: 'asteroid', asteroid: fresh } : selectedTarget;
    }
    return selectedTarget;
  }, [selectedTarget, skyData.bodies, projectedStars, meteorShowers, catalogAsteroids]);

  const selectedBody = resolvedSelectedTarget?.kind === 'body' ? resolvedSelectedTarget.body : null;

  const liveSkySummary = useMemo(() => {
    const visibleBodies = skyData.bodies.filter((b) => b.altitudeDeg > 0);
    const nakedEyeCount = visibleBodies.filter((b) => b.optics.method === 'Naked Eye').length;
    const opticsCount = visibleBodies.length - nakedEyeCount;
    const activeShowers = meteorShowers.filter((m) => m.status === 'Peak Tonight' || m.status === 'Active Window').length;
    const clarityPct = Math.max(0, Math.min(100, 100 - (weather?.cloudCoverPct ?? 18)));
    return {
      visibleTotal: visibleBodies.length,
      nakedEyeCount,
      opticsCount,
      activeShowers,
      clarityPct,
    };
  }, [skyData.bodies, meteorShowers, weather]);

  // Draw All-Sky Stereographic Projection on Canvas (when 2D mode active)
  useEffect(() => {
    if (subTab !== 'skymap' || skyViewMode !== '2d') return;
    const canvas = skyCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(320, Math.round(rect.height));
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = w / 2 + pan.x;
    const cy = h / 2 + pan.y;
    const R = Math.min(w, h) * 0.43 * zoom;

    const project = (altDeg: number, azDeg: number) => {
      // Stereographic-like zenith projection: Zenith at center, Horizon (0°) at R
      const rNorm = (90 - altDeg) / 90;
      const rPx = rNorm * R;
      const azRad = (azDeg * Math.PI) / 180;
      return {
        x: cx + rPx * Math.sin(azRad),
        y: cy - rPx * Math.cos(azRad),
      };
    };

    // Deep space background
    const bg = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.3);
    bg.addColorStop(0, '#0a122a');
    bg.addColorStop(0.7, '#060917');
    bg.addColorStop(1, '#03050c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Horizon dome circle
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10, 17, 40, 0.55)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Alt/Az coordinate grid
    if (showGrid) {
      ctx.strokeStyle = 'rgba(129, 140, 248, 0.14)';
      ctx.lineWidth = 1;
      for (const alt of [30, 60]) {
        ctx.beginPath();
        ctx.arc(cx, cy, ((90 - alt) / 90) * R, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (let az = 0; az < 360; az += 45) {
        const p = project(0, az);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    }

    // Cardinal labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    const cardinals: Array<[string, number]> = [
      ['N', 0],
      ['E', 90],
      ['S', 180],
      ['W', 270],
    ];
    for (const [lbl, az] of cardinals) {
      const p = project(-6, az);
      ctx.fillText(lbl, p.x, p.y + 4);
    }

    // Constellation lines
    const starMap = new Map(projectedStars.map((s) => [s.id, s]));
    if (showConstellations) {
      ctx.strokeStyle = 'rgba(99, 102, 241, 0.42)';
      ctx.lineWidth = 1.2;
      for (const c of CONSTELLATION_LINES) {
        for (const [aId, bId] of c.pairs) {
          const sa = starMap.get(aId);
          const sb = starMap.get(bId);
          if (!sa || !sb) continue;
          if (sa.altitudeDeg < -5 && sb.altitudeDeg < -5) continue;
          const pa = project(sa.altitudeDeg, sa.azimuthDeg);
          const pb = project(sb.altitudeDeg, sb.azimuthDeg);
          ctx.beginPath();
          ctx.moveTo(pa.x, pa.y);
          ctx.lineTo(pb.x, pb.y);
          ctx.stroke();
        }
      }
    }

    // Stars
    for (const star of projectedStars) {
      if (star.altitudeDeg < 0) continue;
      const p = project(star.altitudeDeg, star.azimuthDeg);
      const radius = Math.max(1.6, 3.8 - star.mag * 0.65);
      ctx.fillStyle = star.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();

      const matchesSearch = searchTerm && star.name.toLowerCase().includes(searchTerm.toLowerCase());
      if (star.mag < 1.3 || matchesSearch) {
        ctx.fillStyle = matchesSearch ? '#38bdf8' : 'rgba(226, 232, 240, 0.8)';
        ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(star.name, p.x + radius + 4, p.y + 3);
      }
    }

    // Planets, Moon, Deep-Sky Objects
    for (const body of skyData.bodies) {
      const isDso = body.category === 'Galaxy' || body.category === 'Nebula' || body.category === 'Cluster';
      if (isDso && !showDeepSky) continue;
      if (body.altitudeDeg < 0) continue;
      const p = project(body.altitudeDeg, body.azimuthDeg);
      const isSelected = selectedBody?.id === body.id;

      ctx.strokeStyle = isSelected ? '#38bdf8' : isDso ? 'rgba(192, 132, 252, 0.8)' : 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = isSelected ? 2 : 1.3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, isSelected ? 10 : 6, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = body.category === 'Moon' ? '#f8fafc' : isDso ? '#c084fc' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(p.x, p.y, body.category === 'Moon' ? 5 : 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isSelected ? '#ffffff' : '#cbd5e1';
      ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(body.name.split(' (')[0], p.x + 9, p.y + 4);
    }

    ctx.restore();
  }, [subTab, skyViewMode, projectedStars, skyData.bodies, zoom, pan, showConstellations, showGrid, showDeepSky, selectedBody, searchTerm]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (dragRef.current.moved) {
      dragRef.current.moved = false;
      return;
    }
    const canvas = skyCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;
    const cx = rect.width / 2 + pan.x;
    const cy = rect.height / 2 + pan.y;
    const R = Math.min(rect.width, rect.height) * 0.43 * zoom;

    let best: CelestialBodyState | null = null;
    let bestDist = 26;
    for (const body of skyData.bodies) {
      if (body.altitudeDeg < 0) continue;
      const rPx = ((90 - body.altitudeDeg) / 90) * R;
      const azRad = (body.azimuthDeg * Math.PI) / 180;
      const px = cx + rPx * Math.sin(azRad);
      const py = cy - rPx * Math.cos(azRad);
      const d = Math.hypot(px - clickX, py - clickY);
      if (d < bestDist) {
        bestDist = d;
        best = body;
      }
    }
    if (best) setSelectedTarget({ kind: 'body', body: best });
  };

  // Three.js Solar System Orrery (mount once per tab entry; sync selected planet & positions without recreating WebGL)
  const orreryRef = useRef<HTMLDivElement | null>(null);
  const planetsData = useMemo(() => getHeliocentricPlanets(solarSimDate), [solarSimDate]);
  const dwarfMarkers = useMemo(() => getDwarfPlanetMarkers(solarSimDate), [solarSimDate]);
  const planetsDataRef = useRef(planetsData);
  planetsDataRef.current = planetsData;
  const dwarfMarkersRef = useRef(dwarfMarkers);
  dwarfMarkersRef.current = dwarfMarkers;
  const [selectedPlanetName, setSelectedPlanetName] = useState<string>('Saturn');
  const selectedPlanetRef = useRef(selectedPlanetName);
  selectedPlanetRef.current = selectedPlanetName;
  const orreryZoomActionRef = useRef<((action: 'in' | 'out' | 'reset') => void) | null>(null);
  const orbitMatsRef = useRef<Map<string, THREE.MeshBasicMaterial>>(new Map());
  const planetMeshesRef = useRef<Map<string, THREE.Group>>(new Map());
  const dwarfMeshesRef = useRef<Map<string, THREE.Mesh>>(new Map());
  const selectedRingRef = useRef<THREE.Mesh | null>(null);
  const desiredTargetRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 0, 0));

  useEffect(() => {
    orbitMatsRef.current.forEach((mat, name) => {
      const selected = name === selectedPlanetName;
      mat.color.setHex(selected ? 0x38bdf8 : 0x334155);
      mat.opacity = selected ? 0.88 : 0.45;
    });
    const pGrp = planetMeshesRef.current.get(selectedPlanetName);
    const pSpec = planetsDataRef.current.find((p) => p.name === selectedPlanetName);
    if (selectedRingRef.current && pGrp) {
      pGrp.add(selectedRingRef.current);
      const sc = Math.max(0.55, (pSpec?.size ?? 0.6) * 2.1);
      selectedRingRef.current.scale.set(sc, sc, sc);
      selectedRingRef.current.visible = true;
    }
    if (pGrp) {
      desiredTargetRef.current.set(pGrp.position.x * 0.45, 0, pGrp.position.z * 0.45);
    } else if (pSpec) {
      desiredTargetRef.current.set(pSpec.x * 0.45, 0, pSpec.z * 0.45);
    }
  }, [selectedPlanetName]);

  useEffect(() => {
    planetsData.forEach((p) => {
      const grp = planetMeshesRef.current.get(p.name);
      if (grp) grp.position.set(p.x, 0, p.z);
    });
    dwarfMarkers.forEach((d) => {
      const dm = dwarfMeshesRef.current.get(d.name);
      if (dm) dm.position.set(d.x, d.yOffset, d.z);
    });
  }, [planetsData, dwarfMarkers]);

  useEffect(() => {
    if (subTab !== 'solarsystem') return;
    const container = orreryRef.current;
    if (!container) return;

    const mount2DFallback = () => {
      const canvas = document.createElement('canvas');
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      canvas.style.cursor = 'grab';
      canvas.style.touchAction = 'none';
      container.innerHTML = '';
      container.appendChild(canvas);

      let tilt = 0.42;
      let yaw = 0.25;
      let dragging = false;
      let lastX = 0;
      let lastY = 0;
      let zoom2D = 1.0;
      let pinchDist = 0;

      const onDown = (e: PointerEvent) => {
        if (e.pointerType === 'touch' && !e.isPrimary) return;
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        canvas.style.cursor = 'grabbing';
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      };
      const onMove = (e: PointerEvent) => {
        if (!dragging || pinchDist > 0) return;
        yaw += (e.clientX - lastX) * 0.008;
        tilt = Math.max(0.18, Math.min(1.0, tilt + (e.clientY - lastY) * 0.005));
        lastX = e.clientX;
        lastY = e.clientY;
        draw();
      };
      const onUp = (e: PointerEvent) => {
        dragging = false;
        canvas.style.cursor = 'grab';
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      };
      const onTouchStart = (e: TouchEvent) => {
        e.stopPropagation();
        if (e.touches.length === 2) {
          dragging = false;
          pinchDist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY,
          );
        }
      };
      const onTouchMove = (e: TouchEvent) => {
        if (e.touches.length === 2) {
          e.preventDefault();
          e.stopPropagation();
          const nextDist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY,
          );
          if (pinchDist > 0) {
            const ratio = nextDist / pinchDist;
            zoom2D = Math.max(0.55, Math.min(3.2, zoom2D * ratio));
            draw();
          }
          pinchDist = nextDist;
        }
      };
      const onTouchEnd = () => {
        pinchDist = 0;
      };
      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        zoom2D = Math.max(0.55, Math.min(3.2, zoom2D - e.deltaY * 0.0012));
        draw();
      };

      const draw = () => {
        const currentPlanets = planetsDataRef.current;
        const activePlanet = selectedPlanetRef.current;
        const w = container.clientWidth || 720;
        const h = container.clientHeight || 440;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.save();
        ctx.scale(dpr, dpr);

        ctx.fillStyle = '#040712';
        ctx.fillRect(0, 0, w, h);

        const cx = w / 2;
        const cy = h / 2;
        const maxOrbit = Math.max(...currentPlanets.map((p) => p.displayRadius), 12);
        const scale = (Math.min(w, h) * 0.42 * zoom2D) / maxOrbit;

        // Subtle starfield
        ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
        for (let i = 0; i < 65; i++) {
          const sx = (((i * 197 + 41) % 1000) / 1000) * w;
          const sy = (((i * 313 + 83) % 1000) / 1000) * h;
          ctx.fillRect(sx, sy, i % 3 === 0 ? 1.5 : 1, i % 3 === 0 ? 1.5 : 1);
        }

        // Orbit ellipses
        for (const p of currentPlanets) {
          const r = p.displayRadius * scale;
          ctx.beginPath();
          ctx.ellipse(cx, cy, r, r * tilt, 0, 0, Math.PI * 2);
          ctx.strokeStyle = p.name === activePlanet ? 'rgba(56, 189, 248, 0.85)' : 'rgba(51, 65, 85, 0.55)';
          ctx.lineWidth = p.name === activePlanet ? 1.5 : 1;
          ctx.stroke();
        }

        // Sun glow
        const sunGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, Math.max(18, 1.3 * scale));
        sunGrad.addColorStop(0, '#fef08a');
        sunGrad.addColorStop(0.55, 'rgba(250, 204, 21, 0.55)');
        sunGrad.addColorStop(1, 'rgba(250, 204, 21, 0)');
        ctx.fillStyle = sunGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(18, 1.3 * scale), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(7, 0.48 * scale), 0, Math.PI * 2);
        ctx.fill();

        // Depth-sorted planets
        const projected = currentPlanets
          .map((p) => {
            const rx = p.x * Math.cos(yaw) - p.z * Math.sin(yaw);
            const rz = p.x * Math.sin(yaw) + p.z * Math.cos(yaw);
            return {
              p,
              sx: cx + rx * scale,
              sy: cy + rz * scale * tilt,
              depth: rz,
            };
          })
          .sort((a, b) => a.depth - b.depth);

        for (const item of projected) {
          const { p, sx, sy } = item;
          const pr = Math.max(3.5, p.size * scale * 0.65);
          if (p.name === 'Saturn') {
            ctx.save();
            ctx.translate(sx, sy);
            ctx.rotate(-0.28);
            ctx.beginPath();
            ctx.ellipse(0, 0, pr * 2.1, pr * 0.65, 0, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(253, 230, 138, 0.78)';
            ctx.lineWidth = Math.max(1.5, pr * 0.25);
            ctx.stroke();
            ctx.restore();
          }
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(sx, sy, pr, 0, Math.PI * 2);
          ctx.fill();

          if (p.name === activePlanet) {
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(sx, sy, pr + 4, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.fillStyle = p.name === activePlanet ? '#bae6fd' : '#cbd5e1';
          ctx.font = '11px Inter, system-ui, sans-serif';
          ctx.fillText(p.name, sx + pr + 5, sy + 3);
        }

        ctx.restore();
      };

      orreryZoomActionRef.current = (action) => {
        if (action === 'in') zoom2D = Math.min(3.2, zoom2D * 1.25);
        else if (action === 'out') zoom2D = Math.max(0.55, zoom2D / 1.25);
        else {
          zoom2D = 1.0;
          yaw = 0.25;
          tilt = 0.42;
        }
        draw();
      };

      draw();
      canvas.addEventListener('pointerdown', onDown);
      canvas.addEventListener('pointermove', onMove);
      canvas.addEventListener('pointerup', onUp);
      canvas.addEventListener('pointercancel', onUp);
      canvas.addEventListener('touchstart', onTouchStart, { passive: true });
      canvas.addEventListener('touchmove', onTouchMove, { passive: false });
      canvas.addEventListener('touchend', onTouchEnd);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      window.addEventListener('resize', draw);

      return () => {
        orreryZoomActionRef.current = null;
        canvas.removeEventListener('pointerdown', onDown);
        canvas.removeEventListener('pointermove', onMove);
        canvas.removeEventListener('pointerup', onUp);
        canvas.removeEventListener('pointercancel', onUp);
        canvas.removeEventListener('touchstart', onTouchStart);
        canvas.removeEventListener('touchmove', onTouchMove);
        canvas.removeEventListener('touchend', onTouchEnd);
        canvas.removeEventListener('wheel', onWheel);
        window.removeEventListener('resize', draw);
      };
    };

    let renderer: THREE.WebGLRenderer | null = null;
    let disposed = false;

    try {
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 440;
      const webglCanvas = document.createElement('canvas');
      const acquired = acquireSafeWebGLContext(webglCanvas);
      if (!acquired) {
        return mount2DFallback();
      }
      const { gl, isSoftwareGl } = acquired;

      renderer = new THREE.WebGLRenderer({
        canvas: webglCanvas,
        context: gl,
        antialias: !isSoftwareGl && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent),
        powerPreference: 'default',
      });

      let frameId = 0;
      let fallbackCleanup: (() => void) | null = null;
      const triggerFallback = () => {
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        if (!disposed && !fallbackCleanup) {
          fallbackCleanup = mount2DFallback();
        }
      };

      renderer.debug.onShaderError = () => {
        triggerFallback();
      };

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x040712);

      const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 200);
      camera.position.set(0, 12, 22);

      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(w, h);
      renderer.domElement.style.touchAction = 'none';
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.085;
      controls.enablePan = false;
      controls.enableZoom = false;
      controls.zoomSpeed = 0.85;
      controls.minDistance = 4.5;
      controls.maxDistance = 46;

      const onOrreryWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        const curDist = camera.position.distanceTo(controls.target);
        const factor = e.deltaY > 0 ? 1.1 : 0.9;
        const targetDist = Math.max(controls.minDistance, Math.min(controls.maxDistance, curDist * factor));
        _orreryOffsetVec.copy(camera.position).sub(controls.target).setLength(targetDist);
        camera.position.copy(controls.target).add(_orreryOffsetVec);
        controls.update();
      };
      renderer.domElement.addEventListener('wheel', onOrreryWheel, { passive: false });

      orreryZoomActionRef.current = (action) => {
        if (action === 'reset') {
          camera.position.set(0, 12, 22);
          desiredTargetRef.current.set(0, 0, 0);
          controls.target.set(0, 0, 0);
          controls.update();
          return;
        }
        const curDist = camera.position.distanceTo(controls.target);
        const factor = action === 'in' ? 0.78 : 1.28;
        const targetDist = Math.max(controls.minDistance, Math.min(controls.maxDistance, curDist * factor));
        _orreryOffsetVec.copy(camera.position).sub(controls.target).setLength(targetDist);
        camera.position.copy(controls.target).add(_orreryOffsetVec);
        controls.update();
      };

      const maxAniso = renderer.capabilities.getMaxAnisotropy?.() ?? 4;
      const disposables: Array<{ dispose: () => void }> = [];

      // Deep space background starfield
      const starCount = 850;
      const starPos = new Float32Array(starCount * 3);
      const starCol = new Float32Array(starCount * 3);
      const cTmp = new THREE.Color();
      for (let i = 0; i < starCount; i++) {
        const theta = ((i * 137.508) % 360) * (Math.PI / 180);
        const phi = Math.acos(1 - (2 * (i + 0.5)) / starCount);
        const r = 68 + (i % 7) * 5.5;
        starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        starPos[i * 3 + 1] = r * Math.cos(phi);
        starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
        const hue = i % 5 === 0 ? 0.6 : i % 7 === 0 ? 0.1 : 0.56;
        cTmp.setHSL(hue, i % 4 === 0 ? 0.45 : 0.15, 0.78 + (i % 3) * 0.08);
        starCol[i * 3] = cTmp.r;
        starCol[i * 3 + 1] = cTmp.g;
        starCol[i * 3 + 2] = cTmp.b;
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
      const starMat = new THREE.PointsMaterial({
        size: 0.38,
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        sizeAttenuation: true,
      });
      scene.add(new THREE.Points(starGeo, starMat));
      disposables.push(starGeo, starMat);

      // Textured Photosphere Sun + Glowing Corona + Lighting Rig
      const { surfaceMap: sunSurfaceMap, glowMap: sunGlowMap } = createSunTexture(maxAniso);
      const sunGeo = new THREE.SphereGeometry(1.3, 36, 36);
      const sunMat = new THREE.MeshBasicMaterial({ map: sunSurfaceMap });
      const sunMesh = new THREE.Mesh(sunGeo, sunMat);
      scene.add(sunMesh);

      const coronaMat = new THREE.SpriteMaterial({
        map: sunGlowMap,
        color: 0xffd27d,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const coronaSprite = new THREE.Sprite(coronaMat);
      coronaSprite.scale.set(5.4, 5.4, 1);
      scene.add(coronaSprite);

      scene.add(new THREE.PointLight(0xfff5dc, 3.6, 120, 0.15));
      scene.add(new THREE.HemisphereLight(0x93c5fd, 0x090d1a, 0.6));
      disposables.push(sunSurfaceMap, sunGlowMap, sunGeo, sunMat, coronaMat);

      // Main Asteroid Belt between Mars & Jupiter
      const beltCount = 160;
      const rockGeo = new THREE.DodecahedronGeometry(0.055, 0);
      const rockMat = new THREE.MeshPhongMaterial({ color: 0x9ca3af, shininess: 5 });
      const beltMesh = new THREE.InstancedMesh(rockGeo, rockMat, beltCount);
      beltMesh.frustumCulled = false;
      const dummy = new THREE.Object3D();
      for (let i = 0; i < beltCount; i++) {
        const ang = (i / beltCount) * Math.PI * 2 + (i % 5) * 0.11;
        const rad = 7.6 + ((i * 29) % 100) / 100 * 0.95;
        dummy.position.set(Math.cos(ang) * rad, (((i * 17) % 100) / 100 - 0.5) * 0.35, Math.sin(ang) * rad);
        dummy.rotation.set(i * 0.7, i * 1.1, i * 0.4);
        const sc = 0.55 + ((i * 13) % 100) / 100 * 0.85;
        dummy.scale.set(sc, sc * 0.8, sc * 1.1);
        dummy.updateMatrix();
        beltMesh.setMatrixAt(i, dummy.matrix);
      }
      beltMesh.instanceMatrix.needsUpdate = true;
      scene.add(beltMesh);
      disposables.push(rockGeo, rockMat);

      orbitMatsRef.current.clear();
      planetMeshesRef.current.clear();
      const spinPlanets: Array<{ mesh: THREE.Object3D; speed: number }> = [];
      let earthMoonPivot: THREE.Group | null = null;

      const orreryHitProxies: THREE.Object3D[] = [];
      const orreryHitGeo = new THREE.SphereGeometry(1, 12, 10);
      const orreryHitMat = new THREE.MeshBasicMaterial({ visible: false });
      disposables.push(orreryHitGeo, orreryHitMat);

      for (const p of planetsDataRef.current) {
        const isSelected = p.name === selectedPlanetRef.current;
        const orbitGeo = new THREE.RingGeometry(p.displayRadius - 0.022, p.displayRadius + 0.022, 96);
        orbitGeo.rotateX(-Math.PI / 2);
        const orbitMat = new THREE.MeshBasicMaterial({
          color: isSelected ? 0x38bdf8 : 0x334155,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: isSelected ? 0.92 : 0.44,
        });
        orbitMatsRef.current.set(p.name, orbitMat);
        scene.add(new THREE.Mesh(orbitGeo, orbitMat));
        disposables.push(orbitGeo, orbitMat);

        const planetGroup = new THREE.Group();
        planetGroup.position.set(p.x, 0, p.z);

        const tiltPivot = new THREE.Group();
        tiltPivot.rotation.z = THREE.MathUtils.degToRad(p.tiltDeg ?? 0);
        planetGroup.add(tiltPivot);

        const surfTex = createPlanetSurfaceTexture(p.name, maxAniso);
        const pGeo = new THREE.SphereGeometry(p.size, 32, 24);
        const pMat = new THREE.MeshPhongMaterial({
          map: surfTex,
          shininess: p.name === 'Earth' ? 38 : p.name === 'Venus' || p.name === 'Uranus' ? 18 : 10,
          specular: new THREE.Color(p.name === 'Earth' ? 0x38bdf8 : 0x222222),
          emissive: new THREE.Color(p.name === 'Earth' ? 0x1e293b : 0x050508),
          emissiveMap: p.name === 'Earth' ? surfTex : null,
          emissiveIntensity: p.name === 'Earth' ? 0.45 : 0.12,
        });
        const planetMesh = new THREE.Mesh(pGeo, pMat);
        tiltPivot.add(planetMesh);

        // Generous invisible click/tap sphere so inner terrestrial planets are effortless to select
        const hitMesh = new THREE.Mesh(orreryHitGeo, orreryHitMat);
        const hitScale = Math.max(0.65, p.size * 1.45);
        hitMesh.scale.set(hitScale, hitScale, hitScale);
        hitMesh.userData = { planetName: p.name };
        planetGroup.add(hitMesh);
        orreryHitProxies.push(hitMesh);

        spinPlanets.push({
          mesh: planetMesh,
          speed: p.name === 'Jupiter' ? 0.96 : p.name === 'Saturn' ? 0.84 : p.name === 'Venus' ? -0.18 : 0.48,
        });
        disposables.push(surfTex, pGeo, pMat);

        if (p.name === 'Earth') {
          const atmoGeo = new THREE.SphereGeometry(p.size * 1.12, 28, 24);
          const atmoMat = new THREE.MeshBasicMaterial({
            color: 0x60a5fa,
            transparent: true,
            opacity: 0.24,
            side: THREE.BackSide,
            depthWrite: false,
          });
          tiltPivot.add(new THREE.Mesh(atmoGeo, atmoMat));
          disposables.push(atmoGeo, atmoMat);

          earthMoonPivot = new THREE.Group();
          const mGeo = new THREE.SphereGeometry(p.size * 0.26, 16, 16);
          const mMat = new THREE.MeshPhongMaterial({ color: 0xcbd5e1, shininess: 4 });
          const moonMesh = new THREE.Mesh(mGeo, mMat);
          moonMesh.position.set(p.size * 1.9, 0.04, 0);
          earthMoonPivot.add(moonMesh);
          planetGroup.add(earthMoonPivot);
          disposables.push(mGeo, mMat);
        }

        if (p.name === 'Saturn') {
          const innerR = p.size * 1.32;
          const outerR = p.size * 2.55;
          const ringGeo = new THREE.RingGeometry(innerR, outerR, 72);
          applyRadialRingUVs(ringGeo, innerR, outerR);
          ringGeo.rotateX(-Math.PI / 2);
          const ringTex = createSaturnRingTexture(maxAniso);
          const ringMat = new THREE.MeshBasicMaterial({
            map: ringTex,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.94,
            depthWrite: false,
          });
          tiltPivot.add(new THREE.Mesh(ringGeo, ringMat));
          disposables.push(ringGeo, ringTex, ringMat);
        }

        if (p.name === 'Uranus') {
          const uRingGeo = new THREE.RingGeometry(p.size * 1.45, p.size * 1.72, 48);
          uRingGeo.rotateX(-Math.PI / 2);
          const uRingMat = new THREE.MeshBasicMaterial({
            color: 0xbae6fd,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.34,
          });
          tiltPivot.add(new THREE.Mesh(uRingGeo, uRingMat));
          disposables.push(uRingGeo, uRingMat);
        }

        planetMeshesRef.current.set(p.name, planetGroup);
        scene.add(planetGroup);
      }

      // Dwarf Planets (1 Ceres in Asteroid Belt + Pluto in inclined Kuiper orbit)
      dwarfMeshesRef.current.clear();
      for (const dw of dwarfMarkersRef.current) {
        const dwOrbitGeo = new THREE.RingGeometry(dw.displayRadius - 0.015, dw.displayRadius + 0.015, 96);
        dwOrbitGeo.rotateX(-Math.PI / 2);
        const dwOrbitMat = new THREE.MeshBasicMaterial({
          color: 0xa78bfa,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.22,
        });
        scene.add(new THREE.Mesh(dwOrbitGeo, dwOrbitMat));
        disposables.push(dwOrbitGeo, dwOrbitMat);

        const dwGeo = new THREE.SphereGeometry(0.14, 16, 12);
        const dwMat = new THREE.MeshPhongMaterial({ color: dw.color, emissive: 0x312e81, emissiveIntensity: 0.35 });
        const dwMesh = new THREE.Mesh(dwGeo, dwMat);
        dwMesh.position.set(dw.x, dw.yOffset, dw.z);
        scene.add(dwMesh);
        dwarfMeshesRef.current.set(dw.name, dwMesh);
        disposables.push(dwGeo, dwMat);
      }

      // Highlight ring attached to whichever planet is currently selected in Telemetry
      const selRingGeo = new THREE.RingGeometry(0.95, 1.15, 48);
      selRingGeo.rotateX(-Math.PI / 2);
      const selRingMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      });
      const selRingMesh = new THREE.Mesh(selRingGeo, selRingMat);
      selectedRingRef.current = selRingMesh;
      disposables.push(selRingGeo, selRingMat);
      const initialGrp = planetMeshesRef.current.get(selectedPlanetRef.current);
      const initialSpec = planetsDataRef.current.find((p) => p.name === selectedPlanetRef.current);
      if (initialGrp) {
        initialGrp.add(selRingMesh);
        const sc = Math.max(0.55, (initialSpec?.size ?? 0.6) * 2.1);
        selRingMesh.scale.set(sc, sc, sc);
      }
      if (initialSpec) {
        desiredTargetRef.current.set(initialSpec.x * 0.45, 0, initialSpec.z * 0.45);
      }

      let orreryDownPos = { x: 0, y: 0 };
      let lastHoverCheck = 0;
      const updateOrreryNdc = (clientX: number, clientY: number) => {
        const rect = renderer!.domElement.getBoundingClientRect();
        _orreryPointerNdc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        _orreryPointerNdc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      };
      const onOrreryPointerDown = (e: PointerEvent) => {
        orreryDownPos = { x: e.clientX, y: e.clientY };
      };
      const onOrreryPointerMove = (e: PointerEvent) => {
        if (e.pointerType === 'touch' || e.buttons !== 0) return;
        const now = performance.now();
        if (now - lastHoverCheck < 65) return;
        lastHoverCheck = now;
        updateOrreryNdc(e.clientX, e.clientY);
        _orreryRaycaster.setFromCamera(_orreryPointerNdc, camera);
        const hits = _orreryRaycaster.intersectObjects(orreryHitProxies, false);
        renderer!.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
      };
      const onOrreryPointerUp = (e: PointerEvent) => {
        if (Math.hypot(e.clientX - orreryDownPos.x, e.clientY - orreryDownPos.y) > 7) return;
        updateOrreryNdc(e.clientX, e.clientY);
        _orreryRaycaster.setFromCamera(_orreryPointerNdc, camera);
        const hits = _orreryRaycaster.intersectObjects(orreryHitProxies, false);
        const pickedName = hits[0]?.object?.userData?.planetName as string | undefined;
        if (pickedName) setSelectedPlanetName(pickedName);
      };
      renderer.domElement.addEventListener('pointerdown', onOrreryPointerDown);
      renderer.domElement.addEventListener('pointermove', onOrreryPointerMove);
      renderer.domElement.addEventListener('pointerup', onOrreryPointerUp);

      let resizeTimer = 0;
      const onResize = () => {
        clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => {
          if (!container || !renderer || disposed) return;
          const nw = container.clientWidth || 720;
          const nh = container.clientHeight || 440;
          camera.aspect = nw / nh;
          camera.updateProjectionMatrix();
          renderer.setSize(nw, nh);
        }, 80);
      };
      window.addEventListener('resize', onResize);

      const onContextLost = (e: Event) => {
        e.preventDefault();
        triggerFallback();
      };
      renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

      const afterDraw = (cb: () => void) => {
        const wgl = renderer?.getContext() as WebGL2RenderingContext | undefined;
        if (!wgl || wgl.isContextLost() || typeof wgl.fenceSync !== 'function') {
          frameId = window.setTimeout(cb, 80);
          return;
        }
        const sync = wgl.fenceSync(wgl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (!sync) {
          frameId = window.setTimeout(cb, 80);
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
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      };

      let prevOrreryMs = performance.now();
      let lastDateLabelMs = 0;
      let orreryInViewport = true;
      const io =
        typeof IntersectionObserver !== 'undefined'
          ? new IntersectionObserver(
              (entries) => {
                orreryInViewport = entries[0]?.isIntersecting ?? true;
              },
              { threshold: 0.02 },
            )
          : null;
      io?.observe(container);

      const tick = (nowMs = performance.now()) => {
        if (disposed) return;
        if (gl.isContextLost()) {
          triggerFallback();
          return;
        }
        if (document.hidden || !orreryInViewport) {
          prevOrreryMs = nowMs;
          if (isSoftwareGl) frameId = window.setTimeout(() => tick(performance.now()), 160);
          else frameId = requestAnimationFrame(tick);
          return;
        }
        const dt = Math.min(0.05, Math.max(0.001, (nowMs - prevOrreryMs) / 1000));
        prevOrreryMs = nowMs;

        // Smooth 60 FPS heliocentric orbital playback directly in Three.js (zero React re-renders!)
        if (orreryPlayingRef.current) {
          solarSimTimeRef.current += orrerySpeedRef.current * dt * 86400_000;
          const simDate = new Date(solarSimTimeRef.current);
          const nextPlanets = getHeliocentricPlanets(simDate);
          for (let i = 0; i < nextPlanets.length; i++) {
            const np = nextPlanets[i];
            const grp = planetMeshesRef.current.get(np.name);
            if (grp) grp.position.set(np.x, 0, np.z);
          }
          const nextDwarfs = getDwarfPlanetMarkers(simDate);
          for (let i = 0; i < nextDwarfs.length; i++) {
            const nd = nextDwarfs[i];
            const dm = dwarfMeshesRef.current.get(nd.name);
            if (dm) dm.position.set(nd.x, nd.yOffset, nd.z);
          }
          if (solarDateTextRef.current && nowMs - lastDateLabelMs > 100) {
            lastDateLabelMs = nowMs;
            solarDateTextRef.current.textContent = simDate.toLocaleDateString([], {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            });
          }
        }

        sunMesh.rotation.y += 0.12 * dt;
        beltMesh.rotation.y += 0.028 * dt;
        if (earthMoonPivot) earthMoonPivot.rotation.y += 0.9 * dt;
        for (let i = 0; i < spinPlanets.length; i++) {
          spinPlanets[i].mesh.rotation.y += spinPlanets[i].speed * dt;
        }
        if (selectedRingRef.current) {
          selRingMat.opacity = 0.55 + 0.35 * Math.sin(nowMs * 0.004);
        }
        const dampLambda = isSoftwareGl ? 9 : 5.5;
        controls.target.x = THREE.MathUtils.damp(controls.target.x, desiredTargetRef.current.x, dampLambda, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, desiredTargetRef.current.y, dampLambda, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, desiredTargetRef.current.z, dampLambda, dt);
        controls.update();
        try {
          renderer!.render(scene, camera);
        } catch {
          triggerFallback();
          return;
        }
        if (gl.isContextLost()) {
          triggerFallback();
          return;
        }
        if (isSoftwareGl) afterDraw(() => tick(performance.now()));
        else frameId = requestAnimationFrame(tick);
      };
      if (isSoftwareGl) tick(performance.now());
      else frameId = requestAnimationFrame(tick);

      return () => {
        disposed = true;
        io?.disconnect();
        clearTimeout(resizeTimer);
        orreryZoomActionRef.current = null;
        selectedRingRef.current = null;
        orbitMatsRef.current.clear();
        planetMeshesRef.current.clear();
        dwarfMeshesRef.current.clear();
        window.removeEventListener('resize', onResize);
        renderer?.domElement.removeEventListener('wheel', onOrreryWheel);
        renderer?.domElement.removeEventListener('pointerdown', onOrreryPointerDown);
        renderer?.domElement.removeEventListener('pointermove', onOrreryPointerMove);
        renderer?.domElement.removeEventListener('pointerup', onOrreryPointerUp);
        renderer?.domElement.removeEventListener('webglcontextlost', onContextLost);
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        controls.dispose();
        disposables.forEach((d) => d.dispose());
        renderer?.dispose();
        if (fallbackCleanup) fallbackCleanup();
      };
    } catch {
      renderer?.dispose();
      return mount2DFallback();
    }
  }, [subTab]);

  // Live ISS Telemetry & Multi-Satellite Pass Predictor (real CelesTrak SGP4 TLE with offline fallback)
  const [iss, setIss] = useState<IssTelemetry | null>(null);
  const [loadingIss, setLoadingIss] = useState(false);
  const [scheduledPassIds, setScheduledPassIds] = useState<string[]>([]);
  const [tleRecords, setTleRecords] = useState<TleRecord[] | null>(null);
  const [tleSource, setTleSource] = useState<'live' | 'offline'>('offline');
  const [cometElements, setCometElements] = useState<CometElements[] | null>(null);
  const [loadingComets, setLoadingComets] = useState(false);

  const satellitePasses = useMemo(() => {
    if (tleRecords && tleRecords.length > 0) {
      const sgp4 = predictSgp4Passes(tleRecords, location, new Date(), 48);
      if (sgp4.length > 0) return sgp4;
    }
    return predictSatellitePasses(location, new Date(), 48);
  }, [location, tleRecords]);

  const liveComets = useMemo(
    () => (cometElements && cometElements.length > 0 ? propagateComets(cometElements, location, new Date()) : []),
    [cometElements, location],
  );

  const loadIss = async () => {
    setLoadingIss(true);
    try {
      const res = await fetch('/api/iss');
      const raw = res.ok ? await res.text() : '';
      const data = raw ? (JSON.parse(raw) as IssTelemetry) : null;
      if (data) {
        setIss(data);
      } else {
        setIss({ live: false, source: 'Unavailable', error: 'Unable to reach ISS telemetry endpoint.' });
      }
    } catch {
      setIss({ live: false, source: 'Unavailable', error: 'Unable to reach ISS telemetry endpoint.' });
    } finally {
      setLoadingIss(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    if (subTab === 'satellites') {
      loadIss();
      if (!tleRecords) {
        fetch('/api/satellites/tle', { signal: controller.signal })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (controller.signal.aborted) return;
            if (data?.live && Array.isArray(data.satellites) && data.satellites.length > 0) {
              setTleRecords(data.satellites as TleRecord[]);
              setTleSource('live');
            }
          })
          .catch(() => {
            if (!controller.signal.aborted) setTleSource('offline');
          });
      }
    } else if (subTab === 'asteroids' && cometElements === null && !loadingComets) {
      setLoadingComets(true);
      fetch('/api/comets', { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (controller.signal.aborted) return;
          setCometElements(data?.live && Array.isArray(data.comets) ? (data.comets as CometElements[]) : []);
        })
        .catch(() => {
          if (!controller.signal.aborted) setCometElements([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoadingComets(false);
        });
    }
    return () => controller.abort();
  }, [subTab]);

  // Official NASA Live Data Feeds (NeoWs/CAD + DONKI Space Weather)
  const [neowsData, setNeowsData] = useState<NasaNeowsPayload | null>(null);
  const [donkiData, setDonkiData] = useState<NasaDonkiPayload | null>(null);
  const [loadingNasa, setLoadingNasa] = useState(false);

  const loadNasaFeeds = async () => {
    setLoadingNasa(true);
    try {
      const safeJson = async (url: string) => {
        const res = await fetch(url);
        const text = res.ok ? await res.text() : '';
        return text ? JSON.parse(text) : null;
      };
      const [neoRes, donkiRes] = await Promise.allSettled([
        safeJson('/api/nasa/neows'),
        safeJson('/api/nasa/donki'),
      ]);
      if (neoRes.status === 'fulfilled' && neoRes.value) {
        setNeowsData(neoRes.value as NasaNeowsPayload);
      } else {
        setNeowsData((prev) => prev ?? { live: false, asteroids: [], error: 'Unable to reach NASA NeoWs feed right now.' });
      }
      if (donkiRes.status === 'fulfilled' && donkiRes.value) {
        setDonkiData(donkiRes.value as NasaDonkiPayload);
      } else {
        setDonkiData((prev) => prev ?? { live: false, alerts: [], error: 'Unable to reach NASA DONKI feed right now.' });
      }
    } finally {
      setLoadingNasa(false);
    }
  };

  useEffect(() => {
    if ((subTab === 'skymap' || subTab === 'nasa' || subTab === 'asteroids') && !neowsData && !loadingNasa) {
      loadNasaFeeds();
    }
  }, [subTab]);

  // Unified Global SkyExplorer Search Results across Planets, Deep Sky, Bright Stars, Asteroids, Spectral Types, and Meteor Showers
  const globalSearchResults = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase();
    if (!q) return [];

    type SearchHit =
      | { key: string; group: string; label: string; subtitle: string; onPick: () => void }
    const hits: SearchHit[] = [];

    for (const b of skyData.bodies) {
      if (b.name.toLowerCase().includes(q) || b.category.toLowerCase().includes(q) || b.constellation.toLowerCase().includes(q)) {
        hits.push({
          key: `body:${b.id}`,
          group: b.category,
          label: b.name,
          subtitle: `Alt ${b.altitudeDeg}° · ${b.optics.minTelescopeZoom}`,
          onPick: () => {
            setSubTab('skymap');
            setSelectedTarget({ kind: 'body', body: b });
            setSky3dFocus({ altDeg: b.altitudeDeg, azDeg: b.azimuthDeg, seq: Date.now() });
          },
        });
      }
    }

    for (const ast of catalogAsteroids) {
      if (
        ast.name.toLowerCase().includes(q) ||
        ast.spectralType.toLowerCase().includes(q) ||
        ast.orbitalFamily.toLowerCase().includes(q) ||
        ast.nasaMission.toLowerCase().includes(q)
      ) {
        hits.push({
          key: `ast:${ast.id}`,
          group: 'Asteroid',
          label: `${ast.name} (${ast.spectralType})`,
          subtitle: `${ast.orbitalFamily} · ${ast.diameterKm} · ${ast.minTelescopeZoom}`,
          onPick: () => {
            setSubTab('skymap');
            setShowAsteroids(true);
            setSelectedTarget({ kind: 'asteroid', asteroid: ast });
            setSky3dFocus({ altDeg: ast.altitudeDeg, azDeg: ast.azimuthDeg, seq: Date.now() });
          },
        });
      }
    }

    for (const sp of ASTEROID_SPECTRAL_TYPES) {
      if (
        sp.code.toLowerCase().includes(q) ||
        sp.name.toLowerCase().includes(q) ||
        sp.composition.toLowerCase().includes(q)
      ) {
        hits.push({
          key: `stype:${sp.id}`,
          group: 'Asteroid Class',
          label: `${sp.code} — ${sp.name}`,
          subtitle: `${sp.fractionOfKnown} · Albedo ${sp.albedoRange}`,
          onPick: () => setSubTab('asteroids'),
        });
      }
    }

    for (const ms of meteorShowers) {
      if (
        ms.name.toLowerCase().includes(q) ||
        ms.parentBody.toLowerCase().includes(q) ||
        ms.constellation.toLowerCase().includes(q) ||
        'meteor shower'.includes(q)
      ) {
        hits.push({
          key: `ms:${ms.id}`,
          group: 'Meteor Shower',
          label: `${ms.name} (${ms.status})`,
          subtitle: `Peak ${ms.peakDateLabel} · ZHR ${ms.zhr} · Parent: ${ms.parentBody}`,
          onPick: () => {
            setSubTab('skymap');
            setShowRadiants(true);
            setSelectedTarget({ kind: 'meteor', meteor: ms });
            setSky3dFocus({ altDeg: ms.altitudeDeg, azDeg: ms.azimuthDeg, seq: Date.now() });
          },
        });
      }
    }

    for (const star of projectedStars) {
      if (star.name.toLowerCase().includes(q) || star.constellation.toLowerCase().includes(q)) {
        hits.push({
          key: `star:${star.id}`,
          group: 'Bright Star',
          label: `${star.name} (${star.spectral})`,
          subtitle: `${star.constellation} · Mag ${star.mag} · Alt ${star.altitudeDeg}°`,
          onPick: () => {
            setSubTab('skymap');
            setSelectedTarget({ kind: 'star', star });
            setSky3dFocus({ altDeg: star.altitudeDeg, azDeg: star.azimuthDeg, seq: Date.now() });
          },
        });
      }
    }

    return hits.slice(0, 14);
  }, [globalSearchQuery, skyData.bodies, catalogAsteroids, meteorShowers, projectedStars]);

  const handle3DSelect = (selection: Sky3DTargetSelection) => {
    if (selection.kind === 'body') {
      const m = skyData.bodies.find((b) => b.id === selection.id);
      if (m) setSelectedTarget({ kind: 'body', body: m });
    } else if (selection.kind === 'star') {
      const s = projectedStars.find((st) => st.id === selection.id);
      if (s) setSelectedTarget({ kind: 'star', star: s });
    } else if (selection.kind === 'meteor') {
      const ms = meteorShowers.find((m) => m.id === selection.id);
      if (ms) setSelectedTarget({ kind: 'meteor', meteor: ms });
    } else if (selection.kind === 'asteroid') {
      const ast = catalogAsteroids.find((a) => a.id === selection.id);
      if (ast) setSelectedTarget({ kind: 'asteroid', asteroid: ast });
    }
  };

  const selectedKey3D =
    resolvedSelectedTarget?.kind === 'body'
      ? `body:${resolvedSelectedTarget.body.id}`
      : resolvedSelectedTarget?.kind === 'star'
        ? `star:${resolvedSelectedTarget.star.id}`
        : resolvedSelectedTarget?.kind === 'meteor'
          ? `meteor:${resolvedSelectedTarget.meteor.id}`
          : resolvedSelectedTarget?.kind === 'asteroid'
            ? `asteroid:${resolvedSelectedTarget.asteroid.id}`
            : null;

  const filteredCatalog = useMemo(() => {
    const q = (searchTerm || globalSearchQuery).trim().toLowerCase();
    return skyData.bodies.filter((b) => {
      if (catalogFilter === 'liked' && !followedObjects.includes(b.name)) return false;
      if (catalogFilter === 'forgear') {
        if (b.altitudeDeg <= 5) return false;
        if (!evaluateGearSuitability(b.magnitude, b.category, equipmentProfile).fitsGear) return false;
      }
      if (catalogFilter === 'planets' && b.category !== 'Planet' && b.category !== 'Moon') return false;
      if (catalogFilter === 'deepsky' && b.category !== 'Galaxy' && b.category !== 'Nebula' && b.category !== 'Cluster') {
        return false;
      }
      if (catalogFilter === 'asteroids' || catalogFilter === 'meteors') return false;
      if (!q) return true;
      return b.name.toLowerCase().includes(q) || b.category.toLowerCase().includes(q) || b.constellation.toLowerCase().includes(q);
    });
  }, [skyData.bodies, searchTerm, globalSearchQuery, catalogFilter, followedObjects, equipmentProfile]);

  const filteredAsteroids = useMemo(() => {
    const q = (searchTerm || globalSearchQuery).trim().toLowerCase();
    return catalogAsteroids.filter((a) => {
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.spectralType.toLowerCase().includes(q) ||
        a.orbitalFamily.toLowerCase().includes(q) ||
        a.nasaMission.toLowerCase().includes(q)
      );
    });
  }, [catalogAsteroids, searchTerm, globalSearchQuery]);

  const filteredMeteorShowers = useMemo(() => {
    const q = (searchTerm || globalSearchQuery).trim().toLowerCase();
    return meteorShowers.filter((m) => {
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.parentBody.toLowerCase().includes(q) ||
        m.constellation.toLowerCase().includes(q)
      );
    });
  }, [meteorShowers, searchTerm, globalSearchQuery]);

  const planetCatalogItems = useMemo(
    () => skyData.bodies.filter((b) => b.category === 'Planet' || b.category === 'Moon'),
    [skyData.bodies],
  );

  const selectedPlanetInfo = planetsData.find((p) => p.name === selectedPlanetName) ?? planetsData[5];

  return (
    <div className="space-y-5">
      {/* Header & Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Sky Explorer</h1>
          <p className="text-xs text-slate-400">
            3D Interactive Planetarium, Solar System 3D, Asteroids &amp; Meteor Showers, and NASA Data for {location.label}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-950/90 p-1 border border-white/10">
          <button
            onClick={() => setSubTab('skymap')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap ${
              subTab === 'skymap' ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Compass className="h-3.5 w-3.5" />
            <span>3D Interactive Sky</span>
          </button>
          <button
            onClick={() => setSubTab('solarsystem')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap ${
              subTab === 'solarsystem' ? 'bg-violet-500/25 text-violet-100' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Orbit className="h-3.5 w-3.5" />
            <span>Solar System 3D</span>
          </button>
          <button
            onClick={() => setSubTab('asteroids')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap ${
              subTab === 'asteroids' ? 'bg-amber-500/25 text-amber-100' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Flame className="h-3.5 w-3.5" />
            <span>Asteroids &amp; Meteors</span>
          </button>
          <button
            onClick={() => setSubTab('satellites')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap ${
              subTab === 'satellites' ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Satellite className="h-3.5 w-3.5" />
            <span>Satellites</span>
          </button>
          <button
            onClick={() => setSubTab('framing')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap ${
              subTab === 'framing' ? 'bg-cyan-500/25 text-cyan-100' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Grid2x2 className="h-3.5 w-3.5" />
            <span>Framing &amp; Transit</span>
          </button>
          <button
            onClick={() => setSubTab('nasa')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap ${
              subTab === 'nasa' ? 'bg-emerald-500/25 text-emerald-100' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Database className="h-3.5 w-3.5" />
            <span>NASA Official Data</span>
          </button>
        </div>
      </div>

      {/* NEW SKYEXPLORER UNIFIED SEARCH BAR — Planets, Stars, Messier, Asteroids & Types, Meteor Showers */}
      <div ref={globalSearchRef} className="relative z-30 sky-panel rounded-2xl p-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[230px]">
            <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-sky-300" />
            <input
              type="text"
              value={globalSearchQuery}
              onFocus={() => setGlobalSearchOpen(true)}
              onChange={(e) => {
                setGlobalSearchQuery(e.target.value);
                setGlobalSearchOpen(true);
              }}
              placeholder="Search planets, stars, asteroids (Vesta, Bennu, C-type, M-type), meteor showers (Perseids, Geminids)..."
              className="w-full rounded-xl border border-white/15 bg-slate-950/90 py-2 pl-10 pr-9 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            {globalSearchQuery && (
              <button
                type="button"
                aria-label="Clear SkyExplorer search"
                onClick={() => {
                  setGlobalSearchQuery('');
                  setGlobalSearchOpen(false);
                }}
                className="absolute right-2.5 top-2 rounded p-0.5 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {[
              { label: 'Vesta Asteroid', q: 'Vesta' },
              { label: 'C-Type / M-Type', q: 'M-type' },
              { label: 'Geminids Shower', q: 'Geminids' },
              { label: 'Perseids', q: 'Perseids' },
            ].map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => {
                  setGlobalSearchQuery(chip.q);
                  setGlobalSearchOpen(true);
                }}
                className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1.5 text-slate-300 hover:border-sky-400/45 hover:text-white whitespace-nowrap"
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        {globalSearchOpen && globalSearchQuery.trim() && (
          <div className="mt-2.5 max-h-72 overflow-y-auto rounded-xl border border-sky-400/35 bg-[#050a1e] divide-y divide-white/10">
            {globalSearchResults.length === 0 ? (
              <p className="p-3 text-xs text-slate-400">
                No celestial targets, asteroid types, or meteor showers matched “{globalSearchQuery}”.
              </p>
            ) : (
              globalSearchResults.map((hit) => (
                <button
                  key={hit.key}
                  type="button"
                  onClick={() => {
                    hit.onPick();
                    setGlobalSearchOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs hover:bg-sky-500/15"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-white block truncate">{hit.label}</span>
                    <span className="text-[11px] text-slate-400 block truncate">{hit.subtitle}</span>
                  </div>
                  <span className="shrink-0 rounded-md border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] text-sky-200">
                    {hit.group}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* INTERACTIVE 3D / 2D SKY MAP TAB */}
      {subTab === 'skymap' && (
        <div className="space-y-4">
          {/* Live Sky Intel Strip — Sky Darkness, Observing Window, Visible Targets & Active Showers */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="sky-panel rounded-xl px-4 py-3 text-xs">
              <span className="text-[11px] text-slate-400 block">Sky Darkness &amp; Clarity</span>
              <span className="mt-0.5 font-display text-sm font-semibold text-white block truncate">
                {twilightPhaseLabel(skyData.sunAltitudeDeg)}
              </span>
              <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                Clarity {liveSkySummary.clarityPct}% · Sun {skyData.sunAltitudeDeg}°
              </span>
            </div>

            <div className="sky-panel rounded-xl px-4 py-3 text-xs">
              <span className="text-[11px] text-slate-400 block">Moon &amp; Viewing Window</span>
              <span className="mt-0.5 font-display text-sm font-semibold text-white block truncate">
                {skyData.moon.phaseName} ({skyData.moon.illuminationPct}%)
              </span>
              <span className="font-mono text-[11px] text-emerald-300 truncate block">
                {skyData.bestWindowLabel}
              </span>
            </div>

            <div className="sky-panel rounded-xl px-4 py-3 text-xs">
              <span className="text-[11px] text-slate-400 block">Visible Overhead Right Now</span>
              <span className="mt-0.5 font-display text-sm font-semibold text-white block tabular-nums">
                {liveSkySummary.visibleTotal} Targets Above Horizon
              </span>
              <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                {liveSkySummary.nakedEyeCount} Naked Eye · {liveSkySummary.opticsCount} Optical
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSubTab('asteroids')}
              className="sky-panel rounded-xl px-4 py-3 text-left text-xs hover:border-amber-400/40 transition"
            >
              <span className="text-[11px] text-slate-400 block">Showers &amp; Near-Earth Feed</span>
              <span className="mt-0.5 font-display text-sm font-semibold text-amber-200 block tabular-nums">
                {liveSkySummary.activeShowers} Active Showers
              </span>
              <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                {neowsData?.live
                  ? `${neowsData.count ?? neowsData.asteroids.length} NASA Flybys Today ->`
                  : 'Open Asteroids & Meteors ->'}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            <div className="sky-panel rounded-2xl p-4 lg:col-span-8 space-y-3">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center rounded-lg border border-white/15 bg-slate-950/90 p-0.5 mr-1">
                  <button
                    onClick={() => setSkyViewMode('3d')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                      skyViewMode === '3d' ? 'bg-sky-500/30 text-sky-100' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    3D Dome
                  </button>
                  <button
                    onClick={() => setSkyViewMode('2d')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                      skyViewMode === '2d' ? 'bg-sky-500/30 text-sky-100' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    2D Chart
                  </button>
                </div>

                <button
                  onClick={() => setShowConstellations((v) => !v)}
                  className={`rounded-lg px-2.5 py-1.5 font-medium border ${
                    showConstellations
                      ? 'border-indigo-400/40 bg-indigo-500/20 text-indigo-100'
                      : 'border-white/10 bg-white/5 text-slate-400'
                  }`}
                >
                  Constellations
                </button>
                <button
                  onClick={() => setShowGrid((v) => !v)}
                  className={`rounded-lg px-2.5 py-1.5 font-medium border ${
                    showGrid
                      ? 'border-sky-400/40 bg-sky-500/20 text-sky-100'
                      : 'border-white/10 bg-white/5 text-slate-400'
                  }`}
                >
                  Alt/Az Grid
                </button>
                <button
                  onClick={() => setShowDeepSky((v) => !v)}
                  className={`rounded-lg px-2.5 py-1.5 font-medium border ${
                    showDeepSky
                      ? 'border-violet-400/40 bg-violet-500/20 text-violet-100'
                      : 'border-white/10 bg-white/5 text-slate-400'
                  }`}
                >
                  Deep Sky
                </button>
                <button
                  onClick={() => setShowRadiants((v) => !v)}
                  className={`rounded-lg px-2.5 py-1.5 font-medium border ${
                    showRadiants
                      ? 'border-amber-400/40 bg-amber-500/20 text-amber-100'
                      : 'border-white/10 bg-white/5 text-slate-400'
                  }`}
                >
                  Meteor Radiants
                </button>
                <button
                  onClick={() => setShowAsteroids((v) => !v)}
                  className={`rounded-lg px-2.5 py-1.5 font-medium border ${
                    showAsteroids
                      ? 'border-orange-400/40 bg-orange-500/20 text-orange-100'
                      : 'border-white/10 bg-white/5 text-slate-400'
                  }`}
                >
                  Asteroids
                </button>
                <button
                  onClick={() => setShowFovReticle((v) => !v)}
                  className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium border ${
                    showFovReticle
                      ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-100'
                      : 'border-white/10 bg-white/5 text-slate-400 hover:text-white'
                  }`}
                  title={`Toggle True FOV Ring (${gearMetrics.summaryLabel})`}
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  <span>FOV Ring</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleArCompass}
                  className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium border ${
                    arEnabled
                      ? 'border-cyan-400/50 bg-cyan-500/25 text-cyan-100'
                      : 'border-white/10 bg-white/5 text-slate-400 hover:text-white'
                  }`}
                  title="Point-and-Identify AR mode synced to device compass/gyroscope"
                >
                  <Navigation className="h-3.5 w-3.5" />
                  <span>{arEnabled ? 'AR Live' : 'AR Compass'}</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    if (skyViewMode === '3d') setSky3dZoomReq({ action: 'out', seq: Date.now() });
                    else setZoom((z) => Math.max(0.75, z - 0.2));
                  }}
                  aria-label="Zoom out sky map"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => {
                    if (skyViewMode === '3d') setSky3dZoomReq({ action: 'in', seq: Date.now() });
                    else setZoom((z) => Math.min(2.6, z + 0.2));
                  }}
                  aria-label="Zoom in sky map"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => {
                    if (skyViewMode === '3d') {
                      setSky3dZoomReq({ action: 'reset', seq: Date.now() });
                    } else {
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                    }
                  }}
                  className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
                >
                  Reset View
                </button>
              </div>
            </div>

            {arStatusMsg && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                <span>{arStatusMsg}</span>
                <button type="button" onClick={() => setArStatusMsg(null)} className="text-amber-300 hover:text-white">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* 3D Celestial Sphere (default) OR 2D Stereographic Chart */}
            {skyViewMode === '3d' ? (
              <InteractiveSky3D
                bodies={skyData.bodies}
                stars={projectedStars}
                meteorShowers={meteorShowers}
                asteroids={catalogAsteroids}
                sunAltitudeDeg={skyData.sunAltitudeDeg}
                selectedKey={selectedKey3D}
                focusRequest={sky3dFocus}
                zoomRequest={sky3dZoomReq}
                showConstellations={showConstellations}
                showGrid={showGrid}
                showDeepSky={showDeepSky}
                showRadiants={showRadiants}
                showAsteroids={showAsteroids}
                showFovReticle={showFovReticle}
                equipmentProfile={equipmentProfile}
                arEnabled={arEnabled}
                arOrientation={arOrientation}
                obsTimeLabel={obsTime.toLocaleString()}
                onSelectTarget={handle3DSelect}
                onFallbackTo2D={() => setSkyViewMode('2d')}
              />
            ) : (
              <div className="relative rounded-xl overflow-hidden border border-white/10">
                <canvas
                  ref={skyCanvasRef}
                  onClick={handleCanvasClick}
                  onDoubleClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  onPointerDown={(e) => {
                    dragRef.current = {
                      active: true,
                      x: e.clientX - pan.x,
                      y: e.clientY - pan.y,
                      startX: e.clientX,
                      startY: e.clientY,
                      moved: false,
                    };
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // ignore
                    }
                  }}
                  onPointerMove={(e) => {
                    if (!dragRef.current.active) return;
                    if (Math.hypot(e.clientX - dragRef.current.startX, e.clientY - dragRef.current.startY) > 6) {
                      dragRef.current.moved = true;
                    }
                    pendingPanRef.current = { x: e.clientX - dragRef.current.x, y: e.clientY - dragRef.current.y };
                    if (!panRafRef.current) {
                      panRafRef.current = requestAnimationFrame(() => {
                        panRafRef.current = 0;
                        if (pendingPanRef.current) setPan(pendingPanRef.current);
                      });
                    }
                  }}
                  onPointerUp={(e) => {
                    dragRef.current.active = false;
                    try {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    } catch {
                      // ignore
                    }
                  }}
                  onPointerCancel={() => {
                    dragRef.current.active = false;
                  }}
                  className="h-[330px] sm:h-[500px] w-full touch-none cursor-grab active:cursor-grabbing block"
                />
                <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg bg-slate-950/90 px-3 py-1.5 font-mono text-[11px] text-slate-300 tabular-nums">
                  {obsTime.toLocaleString()} · Sun Alt {skyData.sunAltitudeDeg}°
                </div>
              </div>
            )}

            {/* Time Scrubber */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
              <div className="flex items-center gap-1.5 text-slate-300">
                <Clock className="h-3.5 w-3.5 text-sky-400" />
                <span>Observation Time:</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: '-6h', hrs: -6 },
                  { label: '-1h', hrs: -1 },
                  { label: 'Now', hrs: 0 },
                  { label: '+1h', hrs: 1 },
                  { label: '+4h', hrs: 4 },
                  { label: '+12h', hrs: 12 },
                ].map((step) => (
                  <button
                    key={step.label}
                    onClick={() =>
                      setObsTime((prev) =>
                        step.hrs === 0 ? new Date() : new Date(prev.getTime() + step.hrs * 3600_000),
                      )
                    }
                    className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 font-mono text-[11px] text-slate-200 hover:border-sky-400/40"
                  >
                    {step.label}
                  </button>
                ))}
              </div>
            </div>
            {/* Planets Photo Strip in Interactive Sky Map */}
            <div className="pt-2 border-t border-white/10 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-white">Planets &amp; Moon (NASA Full-Disk Photos)</span>
                <span className="text-[11px] text-slate-400">Tap a planet to inspect</span>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
                {planetsData.map((p) => {
                  const skyMatch = planetCatalogItems.find((b) => b.name === p.name);
                  const isActive =
                    p.name === 'Earth' ? false : selectedBody?.name === p.name;
                  return (
                    <button
                      key={p.name}
                      onClick={() => {
                        if (skyMatch) {
                          setSelectedTarget({ kind: 'body', body: skyMatch });
                          setSky3dFocus({ altDeg: skyMatch.altitudeDeg, azDeg: skyMatch.azimuthDeg, seq: Date.now() });
                        } else {
                          setSelectedPlanetName('Earth');
                          setSubTab('solarsystem');
                        }
                      }}
                      className={`group flex flex-col items-center gap-1.5 rounded-xl border p-2 text-center ${
                        isActive
                          ? 'border-sky-400/60 bg-sky-500/15'
                          : 'border-white/10 bg-slate-950/60 hover:border-sky-400/35 hover:bg-white/5'
                      }`}
                    >
                      <div className="h-12 w-12 rounded-lg bg-black overflow-hidden flex items-center justify-center border border-white/10">
                        <img
                          src={p.image}
                          alt={p.name}
                          className="h-full w-full object-contain group-hover:scale-105"
                        />
                      </div>
                      <span className="text-[11px] font-medium text-slate-200 leading-tight">{p.name}</span>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                        {skyMatch ? (skyMatch.altitudeDeg > 0 ? `${skyMatch.altitudeDeg}°` : 'Below') : 'Home'}
                      </span>
                    </button>
                  );
                })}
                {(() => {
                  const moonMatch = planetCatalogItems.find((b) => b.id === 'moon');
                  if (!moonMatch) return null;
                  const isMoonActive = selectedBody?.id === 'moon';
                  return (
                    <button
                      onClick={() => {
                        setSelectedTarget({ kind: 'body', body: moonMatch });
                        setSky3dFocus({ altDeg: moonMatch.altitudeDeg, azDeg: moonMatch.azimuthDeg, seq: Date.now() });
                      }}
                      className={`group flex flex-col items-center gap-1.5 rounded-xl border p-2 text-center ${
                        isMoonActive
                          ? 'border-sky-400/60 bg-sky-500/15'
                          : 'border-white/10 bg-slate-950/60 hover:border-sky-400/35 hover:bg-white/5'
                      }`}
                    >
                      <div className="h-12 w-12 rounded-lg bg-black overflow-hidden flex items-center justify-center border border-white/10">
                        <img
                          src={moonMatch.image}
                          alt={moonMatch.name}
                          className="h-full w-full object-contain group-hover:scale-105"
                        />
                      </div>
                      <span className="text-[11px] font-medium text-slate-200 leading-tight">Moon</span>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                        {moonMatch.altitudeDeg > 0 ? `${moonMatch.altitudeDeg}°` : 'Below'}
                      </span>
                    </button>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Right Inspection & Categorized Sky Catalog Panel */}
          <div className="space-y-4 lg:col-span-4">
            {resolvedSelectedTarget?.kind === 'body' && (() => {
              const b = resolvedSelectedTarget.body;
              const isLiked = followedObjects.includes(b.name);
              const altPct = Math.max(0, Math.min(100, Math.round((Math.max(0, b.altitudeDeg) / 90) * 100)));
              return (
                <div className="sky-panel rounded-2xl p-5 space-y-3">
                  {b.image && (
                    <div className="h-44 w-full rounded-xl bg-black border border-white/10 overflow-hidden flex items-center justify-center">
                      <img
                        src={b.image}
                        alt={b.name}
                        referrerPolicy="no-referrer"
                        className={`h-full w-full ${
                          b.category === 'Planet' || b.category === 'Moon'
                            ? 'object-contain p-1'
                            : 'object-cover'
                        }`}
                      />
                    </div>
                  )}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] text-sky-300 uppercase">
                        {b.category} · {b.constellation}
                      </p>
                      <h2 className="font-display text-lg font-bold text-white truncate">{b.name}</h2>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSkyViewMode('3d');
                          setSky3dFocus({ altDeg: b.altitudeDeg, azDeg: b.azimuthDeg, seq: Date.now() });
                        }}
                        className="rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-500/25 whitespace-nowrap"
                      >
                        Focus 3D
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleFollow(b.name)}
                        className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium border whitespace-nowrap ${
                          isLiked
                            ? 'border-rose-400/50 bg-rose-500/20 text-rose-100'
                            : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-rose-400 text-rose-300' : ''}`} />
                        <span>{isLiked ? 'Liked' : 'Like'}</span>
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{b.summary}</p>
                  <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-slate-950/65 p-3 text-xs font-mono tabular-nums">
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Altitude / Compass</span>
                      <span className="text-white">
                        {b.altitudeDeg}° / {b.azimuthDeg}° {azToCompass(b.azimuthDeg)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">RA / Dec</span>
                      <span className="text-white">
                        {b.raHours}h / {b.decDeg}°
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Magnitude / Dist</span>
                      <span className="text-white">
                        {b.magnitude} · {b.distanceLabel}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Target Visibility</span>
                      <span className="text-sky-300">{b.objectVisibilityPct}%</span>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-white/10">
                      <div className="flex items-center justify-between text-[11px] font-sans mb-1">
                        <span className="text-slate-400">Sky Sector: {elevationQualityLabel(b.altitudeDeg)}</span>
                        <span className="font-mono text-sky-300">{altPct}% zenith</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                        <div className="h-full rounded-full bg-sky-400" style={{ width: `${altPct}%` }} />
                      </div>
                    </div>
                  </div>

                  {/* Naked Eye vs Telescope Minimum Zoom Level + Personal Gear Check */}
                  {(() => {
                    const gearCheck = evaluateGearSuitability(b.magnitude, b.category, equipmentProfile);
                    return (
                      <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 font-semibold text-white">
                            <Telescope className="h-3.5 w-3.5 text-sky-300" />
                            <span>Viewing Optics: {b.optics.method}</span>
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-sky-200">
                            {b.optics.minTelescopeZoom}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-200 leading-snug">{b.optics.briefNote}</p>
                        <p className={`font-mono text-[10.5px] ${gearCheck.fitsGear ? 'text-emerald-300' : 'text-amber-300'}`}>
                          Your Gear ({equipmentProfile?.name ?? 'Default'}): {gearCheck.verdict}
                        </p>
                        <p className="font-mono text-[10px] text-slate-400">
                          Recommended: {b.optics.recommendedAperture} · Best Window: {skyData.bestWindowLabel}
                        </p>
                      </div>
                    );
                  })()}

                  {/* Official NASA Reference Physical Fact Sheet */}
                  {b.nasaFact && (
                    <div className="rounded-xl border border-white/10 bg-slate-950/65 p-3 space-y-1.5 text-[11px]">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-emerald-300">
                        {b.nasaFact.sourceCitation}
                      </p>
                      {isPlanetFactSheet(b.nasaFact) ? (
                        <div className="grid grid-cols-2 gap-1.5 font-mono text-slate-200 tabular-nums">
                          <span>Diam: {b.nasaFact.equatorialDiameterKm.toLocaleString()} km</span>
                          <span>Gravity: {b.nasaFact.surfaceGravityMs2} m/s²</span>
                          <span>Orbital Period: {b.nasaFact.orbitalPeriodDays} d</span>
                          <span>Moons: {b.nasaFact.confirmedMoons}</span>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-1.5 font-mono text-slate-200 tabular-nums">
                          <span>ID: {b.nasaFact.ngcDesignation}</span>
                          <span>Span: {b.nasaFact.angularSizeArcmin}</span>
                          <span className="col-span-2 font-sans text-slate-300">{b.nasaFact.objectClass}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {resolvedSelectedTarget?.kind === 'asteroid' && (() => {
              const ast = resolvedSelectedTarget.asteroid;
              return (
                <div className="sky-panel rounded-2xl p-5 space-y-3 border border-orange-400/35">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] text-amber-300 uppercase">
                        {ast.spectralType} · {ast.orbitalFamily}
                      </p>
                      <h2 className="font-display text-lg font-bold text-white truncate">{ast.designation}</h2>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSkyViewMode('3d');
                          setShowAsteroids(true);
                          setSky3dFocus({ altDeg: ast.altitudeDeg, azDeg: ast.azimuthDeg, seq: Date.now() });
                        }}
                        className="rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/25 whitespace-nowrap"
                      >
                        Focus 3D
                      </button>
                      <button
                        type="button"
                        onClick={() => setSubTab('asteroids')}
                        className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/25 whitespace-nowrap"
                      >
                        Full Guide
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">{ast.summary}</p>
                  <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-slate-950/75 p-3 text-xs font-mono tabular-nums">
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Diameter / Density</span>
                      <span className="text-white">{ast.diameterKm} · {ast.densityGcm3} g/cm³</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Orbit / Rotation</span>
                      <span className="text-white">{ast.orbitAuRange} · {ast.rotationHours}h</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Sky Alt / Compass</span>
                      <span className="text-amber-300">
                        {ast.altitudeDeg}° / {ast.azimuthDeg}° {azToCompass(ast.azimuthDeg)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Sector</span>
                      <span className="text-white font-sans">{elevationQualityLabel(ast.altitudeDeg)}</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 p-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">Optics: {ast.opticsMethod}</span>
                      <span className="font-mono text-[11px] text-sky-200">{ast.minTelescopeZoom}</span>
                    </div>
                    <p className="text-[11px] text-slate-200">{ast.opticsNote}</p>
                    <p className="font-mono text-[10px] text-emerald-300 pt-1">
                      Mission: {ast.nasaMission}
                    </p>
                  </div>
                </div>
              );
            })()}

            {resolvedSelectedTarget?.kind === 'meteor' && (() => {
              const ms = resolvedSelectedTarget.meteor;
              return (
                <div className="sky-panel rounded-2xl p-5 space-y-3 border border-amber-400/35">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] text-amber-300 uppercase">
                        Meteor Shower · {ms.iauCode} ({ms.status})
                      </p>
                      <h2 className="font-display text-lg font-bold text-white truncate">{ms.name}</h2>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSkyViewMode('3d');
                          setShowRadiants(true);
                          setSky3dFocus({ altDeg: ms.altitudeDeg, azDeg: ms.azimuthDeg, seq: Date.now() });
                        }}
                        className="rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/25 whitespace-nowrap"
                      >
                        Focus 3D
                      </button>
                      <button
                        type="button"
                        onClick={() => setSubTab('asteroids')}
                        className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/25 whitespace-nowrap"
                      >
                        All Showers
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">{ms.summary}</p>
                  <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-slate-950/75 p-3 text-xs font-mono tabular-nums">
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Active / Peak</span>
                      <span className="text-white">{ms.activeWindow} (Peak {ms.peakDateLabel})</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Expected ZHR / Speed</span>
                      <span className="text-amber-300">{ms.zhr} · {ms.entryVelocityKms} km/s</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Radiant Alt / Compass</span>
                      <span className="text-sky-300">
                        {ms.altitudeDeg}° / {ms.azimuthDeg}° {azToCompass(ms.azimuthDeg)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Parent Body</span>
                      <span className="text-white font-sans">{ms.parentBody}</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-3 space-y-1 text-xs">
                    <p className="font-semibold text-white">{ms.minTelescopeZoom}</p>
                    <p className="text-[11px] text-slate-200">{ms.opticsNote}</p>
                    <p className="font-mono text-[10px] text-slate-300">Moon Impact: {ms.moonInterference}</p>
                  </div>
                </div>
              );
            })()}

            {resolvedSelectedTarget?.kind === 'star' && (() => {
              const st = resolvedSelectedTarget.star;
              const isLiked = followedObjects.includes(st.name);
              return (
                <div className="sky-panel rounded-2xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] text-sky-300 uppercase">
                        Star · Spectral Class {st.spectral}
                      </p>
                      <h2 className="font-display text-lg font-bold text-white truncate">{st.name}</h2>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSkyViewMode('3d');
                          setSky3dFocus({ altDeg: st.altitudeDeg, azDeg: st.azimuthDeg, seq: Date.now() });
                        }}
                        className="rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-500/25 whitespace-nowrap"
                      >
                        Focus 3D
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleFollow(st.name)}
                        className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium border whitespace-nowrap ${
                          isLiked
                            ? 'border-rose-400/50 bg-rose-500/20 text-rose-100'
                            : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-rose-400 text-rose-300' : ''}`} />
                        <span>{isLiked ? 'Liked' : 'Like'}</span>
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{decodeSpectralClass(st.spectral)}</p>
                  <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-slate-950/70 p-3 text-xs font-mono tabular-nums">
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Constellation</span>
                      <span className="text-white font-sans">{st.constellation}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Visual Magnitude</span>
                      <span className="text-sky-300">{st.mag}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Altitude / Compass</span>
                      <span className="text-white">
                        {st.altitudeDeg}° / {st.azimuthDeg}° {azToCompass(st.azimuthDeg)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Optics</span>
                      <span className="text-emerald-300 font-sans">Naked Eye Visible (1x)</span>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-white/10 font-sans text-[11px] text-slate-300">
                      Sky Sector: {elevationQualityLabel(st.altitudeDeg)}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="sky-panel rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-950/85 p-1 border border-white/10">
                {([
                  { id: 'all', label: 'All' },
                  { id: 'forgear', label: 'For My Gear' },
                  { id: 'planets', label: 'Planets' },
                  { id: 'deepsky', label: 'M1–M110' },
                  { id: 'asteroids', label: 'Asteroids' },
                  { id: 'meteors', label: 'Meteors' },
                  { id: 'liked', label: 'Liked' },
                ] as const).map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setCatalogFilter(tab.id)}
                    className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-medium whitespace-nowrap ${
                      catalogFilter === tab.id ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Filter 110 Messier objects, planets, asteroids..."
                  className="w-full rounded-xl border border-white/15 bg-slate-950/75 py-2 pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
              </div>
              <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                {filteredCatalog.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => {
                        setSelectedTarget({ kind: 'body', body: b });
                        setSky3dFocus({ altDeg: b.altitudeDeg, azDeg: b.azimuthDeg, seq: Date.now() });
                      }}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs ${
                        resolvedSelectedTarget?.kind === 'body' && resolvedSelectedTarget.body.id === b.id
                          ? 'bg-sky-500/20 border border-sky-400/40 text-white'
                          : 'bg-slate-950/50 border border-white/5 text-slate-300 hover:bg-white/5'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {b.image && (
                          <img
                            src={b.image}
                            alt={b.name}
                            className="h-7 w-7 rounded-md bg-black object-contain shrink-0 border border-white/10"
                          />
                        )}
                        <div className="min-w-0">
                          <span className="truncate font-medium block">{b.name}</span>
                          <span className="truncate font-mono text-[10px] text-sky-300/90 block">
                            {b.optics.minTelescopeZoom}
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 shrink-0 ml-2 tabular-nums">
                        {b.altitudeDeg > 0 ? `${b.altitudeDeg}°` : 'Below'}
                      </span>
                    </button>
                  ))}

                  {(catalogFilter === 'all' || catalogFilter === 'asteroids') &&
                    filteredAsteroids.map((ast) => (
                      <button
                        key={ast.id}
                        onClick={() => {
                          setShowAsteroids(true);
                          setSelectedTarget({ kind: 'asteroid', asteroid: ast });
                          setSky3dFocus({ altDeg: ast.altitudeDeg, azDeg: ast.azimuthDeg, seq: Date.now() });
                        }}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs ${
                          resolvedSelectedTarget?.kind === 'asteroid' && resolvedSelectedTarget.asteroid.id === ast.id
                            ? 'bg-orange-500/20 border border-orange-400/40 text-white'
                            : 'bg-slate-950/50 border border-white/5 text-slate-300 hover:bg-white/5'
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="truncate font-medium block text-amber-200">{ast.name} · {ast.spectralType}</span>
                          <span className="truncate font-mono text-[10px] text-slate-400 block">
                            {ast.orbitalFamily} · {ast.minTelescopeZoom}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-amber-300 shrink-0 ml-2 tabular-nums">
                          {ast.altitudeDeg > 0 ? `${ast.altitudeDeg}°` : 'Below'}
                        </span>
                      </button>
                    ))}

                  {(catalogFilter === 'all' || catalogFilter === 'meteors') &&
                    filteredMeteorShowers.map((ms) => (
                      <button
                        key={ms.id}
                        onClick={() => {
                          setShowRadiants(true);
                          setSelectedTarget({ kind: 'meteor', meteor: ms });
                          setSky3dFocus({ altDeg: ms.altitudeDeg, azDeg: ms.azimuthDeg, seq: Date.now() });
                        }}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs ${
                          resolvedSelectedTarget?.kind === 'meteor' && resolvedSelectedTarget.meteor.id === ms.id
                            ? 'bg-amber-500/20 border border-amber-400/40 text-white'
                            : 'bg-slate-950/50 border border-white/5 text-slate-300 hover:bg-white/5'
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="truncate font-medium block text-sky-200">{ms.name} Shower ({ms.status})</span>
                          <span className="truncate font-mono text-[10px] text-slate-400 block">
                            Peak {ms.peakDateLabel} · ZHR {ms.zhr}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-sky-300 shrink-0 ml-2 tabular-nums">
                          {ms.altitudeDeg > 0 ? `${ms.altitudeDeg}°` : 'Below'}
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            </div>
          </div>

          <StarClusterTrackerCard
            location={location}
            observations={observations}
            selectedClusterId={resolvedSelectedTarget?.kind === 'body' ? resolvedSelectedTarget.body.id : null}
            onFocusCluster={(cluster) => {
              const match = skyData.bodies.find((b) => b.id === cluster.entry.id);
              setShowDeepSky(true);
              setSkyViewMode('3d');
              if (match) {
                setSelectedTarget({ kind: 'body', body: match });
                setSky3dFocus({ altDeg: match.altitudeDeg, azDeg: match.azimuthDeg, seq: Date.now() });
              } else {
                setSky3dFocus({ altDeg: cluster.altitudeDeg, azDeg: cluster.azimuthDeg, seq: Date.now() });
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            actionLabel="Focus 3D"
          />
        </div>
      )}

      {/* SOLAR SYSTEM 3D TAB WITH INTERACTIVE ORBITAL TIME-LAPSE & PLANETARY ALIGNMENTS */}
      {subTab === 'solarsystem' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="sky-panel rounded-2xl p-4 lg:col-span-8 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                Heliocentric 3D Orrery + Ceres &amp; Pluto (JPL Ephemeris ·{' '}
                <strong ref={solarDateTextRef} className="font-mono text-sky-200 tabular-nums">
                  {solarSimDate.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })}
                </strong>
                )
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => orreryZoomActionRef.current?.('out')}
                  aria-label="Zoom out solar system"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => orreryZoomActionRef.current?.('in')}
                  aria-label="Zoom in solar system"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => orreryZoomActionRef.current?.('reset')}
                  className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
                >
                  Reset View
                </button>
              </div>
            </div>

            <div ref={orreryRef} className="h-[330px] sm:h-[440px] w-full touch-none rounded-xl overflow-hidden bg-[#040712]" />

            {/* Orbital Time-Lapse Transport Bar & Planetary Alignments */}
            <div className="rounded-xl border border-white/10 bg-slate-950/75 p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (orreryPlaying) {
                        setOrreryPlaying(false);
                        setSolarSimDate(new Date(solarSimTimeRef.current));
                      } else {
                        setOrreryPlaying(true);
                      }
                    }}
                    className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-semibold whitespace-nowrap ${
                      orreryPlaying
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-100'
                        : 'border-sky-400/45 bg-sky-500/20 text-sky-100'
                    }`}
                  >
                    {orreryPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    <span>{orreryPlaying ? 'Pause Time-Lapse' : 'Play Orbital Time-Lapse'}</span>
                  </button>

                  <div className="flex items-center gap-1 rounded-lg bg-black/50 p-0.5 border border-white/10">
                    {[
                      { label: '-1 mo/s', val: -30 },
                      { label: '1 d/s', val: 1 },
                      { label: '1 wk/s', val: 7 },
                      { label: '1 mo/s', val: 30 },
                      { label: '3 mo/s', val: 90 },
                    ].map((spd) => (
                      <button
                        key={spd.label}
                        type="button"
                        onClick={() => {
                          setOrrerySpeedDaysPerSec(spd.val);
                          setOrreryPlaying(true);
                        }}
                        className={`rounded-md px-2 py-1 font-mono text-[10.5px] ${
                          orrerySpeedDaysPerSec === spd.val && orreryPlaying
                            ? 'bg-sky-500/30 text-sky-100'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {spd.label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    solarSimTimeRef.current = now.getTime();
                    setOrreryPlaying(false);
                    setSolarSimDate(now);
                  }}
                  className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1.5 font-mono text-[11px] text-slate-300 hover:text-white"
                >
                  Today
                </button>
              </div>

              {solarMilestones.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2">
                  <span className="text-[11px] text-slate-400 mr-1">Jump to Alignment:</span>
                  {solarMilestones.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        solarSimTimeRef.current = m.date.getTime();
                        setOrreryPlaying(false);
                        setSolarSimDate(m.date);
                        setSelectedPlanetName(m.focusPlanet);
                      }}
                      className="rounded-lg border border-violet-400/30 bg-violet-500/10 px-2.5 py-1 text-[11px] text-violet-200 hover:border-violet-400/60"
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="sky-panel rounded-2xl p-5 lg:col-span-4 space-y-4">
            <h2 className="font-display text-lg font-semibold text-white">Planetary Telemetry</h2>
            <div className="flex flex-wrap gap-1.5">
              {planetsData.map((p) => (
                <button
                  key={p.name}
                  onClick={() => setSelectedPlanetName(p.name)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                    selectedPlanetName === p.name
                      ? 'bg-sky-500/25 text-sky-100 border border-sky-400/40'
                      : 'bg-white/5 text-slate-300 border border-white/10 hover:bg-white/10'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>

            {selectedPlanetInfo && (() => {
              const fact = NASA_PLANETARY_FACT_SHEETS[selectedPlanetInfo.name.toLowerCase()];
              const skyMatch = skyData.bodies.find((b) => b.name === selectedPlanetInfo.name);
              return (
                <div className="rounded-xl border border-white/10 bg-slate-950/65 p-4 space-y-3 text-xs">
                  <div className="h-44 w-full rounded-xl bg-black border border-white/10 overflow-hidden flex items-center justify-center">
                    <img
                      src={selectedPlanetInfo.image}
                      alt={selectedPlanetInfo.name}
                      className="h-full w-full object-contain p-1"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="h-4 w-4 rounded-full shrink-0"
                        style={{ backgroundColor: selectedPlanetInfo.color }}
                      />
                      <span className="font-display text-base font-bold text-white">
                        {selectedPlanetInfo.name}
                      </span>
                    </div>
                    {skyMatch && (
                      <span className="rounded-md bg-sky-500/15 border border-sky-400/30 px-2 py-0.5 font-mono text-[10px] text-sky-200">
                        {skyMatch.optics.minTelescopeZoom}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono tabular-nums pt-1">
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Heliocentric Dist</span>
                      <span className="text-white">{selectedPlanetInfo.distAu} AU</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-sans text-[11px]">Orbital Period</span>
                      <span className="text-white">{selectedPlanetInfo.periodDays} days</span>
                    </div>
                    {fact && (
                      <>
                        <div>
                          <span className="text-slate-400 block font-sans text-[11px]">Equatorial Diam (NASA)</span>
                          <span className="text-sky-300">{fact.equatorialDiameterKm.toLocaleString()} km</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block font-sans text-[11px]">Gravity / Moons</span>
                          <span className="text-white">{fact.surfaceGravityMs2} m/s² · {fact.confirmedMoons}</span>
                        </div>
                      </>
                    )}
                  </div>
                  {skyMatch && (
                    <p className="rounded-lg border border-sky-400/20 bg-sky-500/10 p-2 text-[11px] text-sky-100 leading-snug">
                      {skyMatch.optics.briefNote}
                    </p>
                  )}
                  <p className="text-slate-300 leading-relaxed pt-0.5">
                    {selectedPlanetInfo.name === 'Earth'
                      ? 'Our home planet rendered with deep midnight-navy oceans, golden continental city-lights, and twilight atmospheric rim.'
                      : skyMatch?.summary ?? 'Orbiting the Sun along the ecliptic plane.'}
                  </p>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ASTEROIDS, SPECTRAL TYPES & METEOR SHOWERS ENCYCLOPEDIA TAB */}
      {subTab === 'asteroids' && (
        <div className="space-y-6">
          {/* Spectral Classification (SMASSII / Tholen) */}
          <section className="sky-panel rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Layers className="h-5 w-5 text-amber-300" />
                <div>
                  <h2 className="font-display text-lg font-semibold text-white">
                    Asteroid Spectral Types (NASA SMASSII Classification)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Mineralogical taxonomy determined by reflectance spectroscopy, surface albedo, and radar density
                  </p>
                </div>
              </div>
              <span className="font-mono text-[11px] text-amber-300">C · S · M · V · D/P · E Classes</span>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
              {ASTEROID_SPECTRAL_TYPES.map((sp) => (
                <div
                  key={sp.id}
                  className="rounded-xl border border-white/10 bg-slate-950/75 p-4 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3.5 w-3.5 rounded-full shrink-0 border border-white/25"
                        style={{ backgroundColor: sp.colorHex }}
                      />
                      <h3 className="font-display text-sm font-bold text-white">
                        {sp.code} — {sp.name}
                      </h3>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-black/40 p-2 font-mono text-[10.5px] text-slate-300 tabular-nums">
                    <span>Share: {sp.fractionOfKnown}</span>
                    <span>Albedo: {sp.albedoRange}</span>
                    <span>Density: {sp.typicalDensityGcm3}</span>
                    <span>Region: {sp.parentRegion}</span>
                  </div>
                  <p className="text-slate-200 leading-relaxed text-[11.5px]">{sp.composition}</p>
                  <p className="text-slate-400 leading-relaxed text-[11px]">{sp.scientificSignificance}</p>
                  <p className="font-mono text-[10px] text-sky-300">
                    Examples: {sp.exampleAsteroids.join(', ')}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Orbital Families (Main Belt, Apollo, Aten, Amor, Atira, PHA, Trojans, Centaurs) */}
          <section className="sky-panel rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Orbital Dynamical Families (NASA CNEOS Groups)
              </h2>
              <p className="text-xs text-slate-400">
                Orbital geometry, semi-major axis limits, Earth-crossing classifications, and Planetary Defense hazard rules
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {ASTEROID_ORBITAL_FAMILIES.map((fam) => (
                <div key={fam.id} className="rounded-xl border border-white/10 bg-slate-950/75 p-4 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-white">{fam.name}</h3>
                    <span
                      className={`rounded-md border px-2 py-0.5 font-mono text-[10px] ${
                        fam.earthCrossing
                          ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                          : 'border-white/15 bg-white/5 text-slate-300'
                      }`}
                    >
                      {fam.abbreviation} · {fam.earthCrossing ? 'Earth-Crossing' : 'Non-Crossing'}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-sky-300">{fam.orbitalBounds}</p>
                  <p className="text-slate-200 text-[11.5px] leading-relaxed">{fam.populationNotes}</p>
                  <p className="text-slate-400 text-[11px]">{fam.hazardCriteria}</p>
                  <p className="font-mono text-[10px] text-emerald-300">Notable: {fam.examples.join(', ')}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Notable NASA Spacecraft-Visited & Observable Asteroids + Locate in 3D Sky */}
          <section className="sky-panel rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Notable NASA Mission Asteroids &amp; Live Earth Approaches Today
                </h2>
                <p className="text-xs text-slate-400">
                  Physical dimensions, rotation periods, NASA spacecraft missions, and exact minimum telescope zoom levels
                </p>
              </div>
              <span className="font-mono text-[11px] text-emerald-300">
                {neowsData?.live ? `${neowsData.count ?? neowsData.asteroids.length} NeoWs Earth Approaches Today` : 'Loading live NeoWs...'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {filteredAsteroids.map((ast) => (
                <div key={ast.id} className="rounded-xl border border-white/10 bg-slate-950/75 p-4 text-xs space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-display text-sm font-bold text-white">{ast.designation}</h3>
                        {ast.isPotentiallyHazardous && (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                            PHA
                          </span>
                        )}
                      </div>
                      <p className="font-mono text-[11px] text-amber-300">
                        {ast.spectralType} · {ast.orbitalFamily}
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        setSubTab('skymap');
                        setShowAsteroids(true);
                        setSelectedTarget({ kind: 'asteroid', asteroid: ast });
                        setSky3dFocus({ altDeg: ast.altitudeDeg, azDeg: ast.azimuthDeg, seq: Date.now() });
                      }}
                      className="rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/25 whitespace-nowrap"
                    >
                      Focus in 3D Sky
                    </button>
                  </div>

                  <p className="text-slate-200 text-[11.5px] leading-relaxed">{ast.summary}</p>

                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-slate-300 tabular-nums">
                    <span>Diam: {ast.diameterKm}</span>
                    <span>Spin: {ast.rotationHours} hrs</span>
                    <span>Albedo: {ast.albedo}</span>
                    <span>Sky Alt: {ast.altitudeDeg}° (Az {ast.azimuthDeg}°)</span>
                  </div>

                  <div className="rounded-lg border border-sky-400/20 bg-sky-500/10 p-2.5 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2 font-semibold text-white">
                      <span>{ast.opticsMethod}</span>
                      <span className="font-mono text-sky-200">{ast.minTelescopeZoom}</span>
                    </div>
                    <p className="text-slate-200">{ast.opticsNote}</p>
                    <p className="font-mono text-[10px] text-emerald-300">{ast.nasaMission}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Major IAU / NASA Meteor Showers Guide */}
          <section className="sky-panel rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Major Annual Meteor Showers (NASA / IAU Meteor Data Center)
              </h2>
              <p className="text-xs text-slate-400">
                Parent comets/asteroids, entry speeds, peak rates (ZHR), and live local radiant altitude from {location.city}
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {filteredMeteorShowers.map((ms) => (
                <div key={ms.id} className="rounded-xl border border-white/10 bg-slate-950/75 p-4 text-xs space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-display text-sm font-bold text-white">{ms.name}</h3>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            ms.status === 'Peak Tonight'
                              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                              : ms.status === 'Active Window'
                                ? 'border-amber-400/45 bg-amber-500/20 text-amber-200'
                                : 'border-white/15 bg-white/5 text-slate-300'
                          }`}
                        >
                          {ms.status}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-sky-300">
                        {ms.iauCode} · Parent: {ms.parentBody} ({ms.parentType})
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        setSubTab('skymap');
                        setShowRadiants(true);
                        setSelectedTarget({ kind: 'meteor', meteor: ms });
                        setSky3dFocus({ altDeg: ms.altitudeDeg, azDeg: ms.azimuthDeg, seq: Date.now() });
                      }}
                      className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/25 whitespace-nowrap"
                    >
                      Radiant in 3D Sky
                    </button>
                  </div>

                  <p className="text-slate-200 text-[11.5px] leading-relaxed">{ms.summary}</p>

                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-slate-300 tabular-nums">
                    <span>Window: {ms.activeWindow}</span>
                    <span>Peak: {ms.peakDateLabel}</span>
                    <span>Rate: {ms.zhr}</span>
                    <span>Speed: {ms.entryVelocityKms} km/s</span>
                    <span>Radiant: {ms.altitudeDeg}° alt · Az {ms.azimuthDeg}°</span>
                    <span>Moon: {ms.moonInterference}</span>
                  </div>

                  <p className="rounded-lg border border-emerald-400/20 bg-emerald-500/10 px-2.5 py-2 text-[11px] text-emerald-100">
                    {ms.minTelescopeZoom} — {ms.opticsNote}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Live Bright Comets (IAU Minor Planet Center) */}
          <section className="sky-panel rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base sm:text-lg font-semibold text-white">
                  Live Observable Comets (IAU Minor Planet Center)
                </h2>
                <p className="text-xs text-slate-400">
                  Real two-body heliocentric ephemerides propagated from current MPC Soft00Cmt orbital elements for {location.city}
                </p>
              </div>
              <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                {loadingComets ? 'Loading MPC elements…' : `${liveComets.length} comets (mag ≤ 16.5)`}
              </span>
            </div>

            {liveComets.length === 0 ? (
              <p className="text-xs text-slate-400">
                {loadingComets
                  ? 'Fetching live comet orbital elements from the Minor Planet Center…'
                  : 'Live MPC comet ephemeris feed is temporarily unavailable.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400">
                      <th className="py-2 pr-3 font-medium">Comet</th>
                      <th className="py-2 px-3 font-medium">Est. Mag</th>
                      <th className="py-2 px-3 font-medium">RA / Dec (J2000)</th>
                      <th className="py-2 px-3 font-medium">Alt / Az</th>
                      <th className="py-2 px-3 font-medium">Earth / Sun Dist</th>
                      <th className="py-2 pl-3 font-medium">Elongation / Safety</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                    {liveComets.map((c) => (
                      <tr key={c.id} className="hover:bg-white/5">
                        <td className="py-2.5 pr-3 font-sans font-semibold text-white">{c.name}</td>
                        <td className="py-2.5 px-3 text-sky-300">{c.estimatedMag.toFixed(1)}</td>
                        <td className="py-2.5 px-3 text-slate-200">
                          {formatRaHours(c.raHours)} · {formatDecDeg(c.decDeg)}
                        </td>
                        <td className={`py-2.5 px-3 ${c.visibleNow ? 'text-emerald-300' : 'text-slate-400'}`}>
                          {c.altitudeDeg.toFixed(1)}° / {c.azimuthDeg}°
                        </td>
                        <td className="py-2.5 px-3 text-slate-300">
                          {c.earthDistAu.toFixed(2)} / {c.sunDistAu.toFixed(2)} AU
                        </td>
                        <td className="py-2.5 pl-3 font-sans">
                          {c.solarSafe ? (
                            <span className={c.visibleNow ? 'text-emerald-300' : 'text-slate-400'}>
                              {c.elongationDeg}° from Sun{c.visibleNow ? ' · Above horizon' : ''}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-300">
                              <AlertTriangle className="h-3 w-3" />
                              {c.elongationDeg}° — Solar caution
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* SATELLITE TRACKING & EXACT LOCAL OVERHEAD PASS PREDICTOR TAB */}
      {subTab === 'satellites' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            <div className="sky-panel rounded-2xl p-5 lg:col-span-8 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-lg font-semibold text-white">
                    International Space Station (NORAD 25544)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Live telemetry vs. predicted orbital ground-track arc clearly separated
                  </p>
                </div>
                <button
                  onClick={loadIss}
                  disabled={loadingIss}
                  className="flex items-center gap-2 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3.5 py-2 text-xs font-medium text-sky-100 hover:bg-sky-500/25"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingIss ? 'animate-spin' : ''}`} />
                  <span>Refresh Telemetry</span>
                </button>
              </div>

              {/* Ground track projection SVG */}
              <div className="relative rounded-xl border border-white/10 bg-[#040816] p-4">
                <svg viewBox="0 0 720 360" className="w-full h-auto">
                  {[90, 180, 270].map((y) => (
                    <line key={y} x1={0} y1={y} x2={720} y2={y} stroke="rgba(148,163,184,0.12)" strokeWidth={1} />
                  ))}
                  {[120, 240, 360, 480, 600].map((x) => (
                    <line key={x} x1={x} y1={0} x2={x} y2={360} stroke="rgba(148,163,184,0.12)" strokeWidth={1} />
                  ))}

                  <circle
                    cx={((location.longitude + 180) / 360) * 720}
                    cy={((90 - location.latitude) / 180) * 360}
                    r={5}
                    fill="#a855f7"
                  />
                  <text
                    x={((location.longitude + 180) / 360) * 720 + 8}
                    y={((90 - location.latitude) / 180) * 360 + 4}
                    fill="#d8b4fe"
                    fontSize="11"
                  >
                    {location.city}
                  </text>

                  {iss?.live && iss.latitude !== undefined && iss.longitude !== undefined && (
                    <>
                      <path
                        d={`M ${Array.from({ length: 72 }, (_, idx) => {
                          const lonOffset = -180 + idx * 10;
                          const lon = ((iss.longitude! + lonOffset + 540) % 360) - 180;
                          const phase = ((lon - iss.longitude!) * Math.PI) / 180;
                          const lat = Math.max(-51.6, Math.min(51.6, iss.latitude! * Math.cos(phase) + 25 * Math.sin(phase)));
                          const px = ((lon + 180) / 360) * 720;
                          const py = ((90 - lat) / 180) * 360;
                          return `${px},${py}`;
                        }).join(' L ')}`}
                        fill="none"
                        stroke="rgba(56, 189, 248, 0.28)"
                        strokeDasharray="4 4"
                        strokeWidth={1.2}
                      />
                      <circle
                        cx={((iss.longitude + 180) / 360) * 720}
                        cy={((90 - iss.latitude) / 180) * 360}
                        r={24}
                        fill="rgba(56, 189, 248, 0.12)"
                        stroke="rgba(56, 189, 248, 0.45)"
                      />
                      <circle
                        cx={((iss.longitude + 180) / 360) * 720}
                        cy={((90 - iss.latitude) / 180) * 360}
                        r={6}
                        fill="#38bdf8"
                      />
                      <text
                        x={((iss.longitude + 180) / 360) * 720 + 10}
                        y={((90 - iss.latitude) / 180) * 360 - 8}
                        fill="#bae6fd"
                        fontSize="12"
                        fontWeight="600"
                      >
                        ISS (Live Telemetry)
                      </text>
                    </>
                  )}
                </svg>
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                  <span>Solid dot: Live ISS telemetry · Dashed arc: Approximate 51.6° inclination guide</span>
                  <span className="font-mono">{iss?.source ?? 'Connecting...'}</span>
                </div>
              </div>
            </div>

            <div className="sky-panel rounded-2xl p-5 lg:col-span-4 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Globe className="h-4 w-4 text-sky-400" />
                <span>Orbital Telemetry Readout</span>
              </div>
              {iss?.live ? (
                <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                  <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                    <span className="text-slate-400 font-sans block text-[11px]">Latitude</span>
                    <span className="text-white text-sm">{iss.latitude?.toFixed(3)}°</span>
                  </div>
                  <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                    <span className="text-slate-400 font-sans block text-[11px]">Longitude</span>
                    <span className="text-white text-sm">{iss.longitude?.toFixed(3)}°</span>
                  </div>
                  <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                    <span className="text-slate-400 font-sans block text-[11px]">Altitude</span>
                    <span className="text-sky-300 text-sm">{iss.altitude?.toFixed(1)} km</span>
                  </div>
                  <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                    <span className="text-slate-400 font-sans block text-[11px]">Velocity</span>
                    <span className="text-violet-300 text-sm">{Math.round(iss.velocity ?? 0).toLocaleString()} km/h</span>
                  </div>
                  <div className="col-span-2 rounded-xl bg-slate-950/65 p-3 border border-white/10 font-sans">
                    <span className="text-slate-400 block text-[11px]">Illumination State</span>
                    <span className="text-white capitalize">{iss.visibility}</span>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-amber-300">
                  {iss?.error || 'Fetching live NORAD 25544 telemetry...'}
                </p>
              )}
            </div>
          </div>

          {/* 48-Hour Exact Local Satellite Pass Predictor */}
          <div className="sky-panel rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  Upcoming 48h Visible Satellite Passes Above {location.city}
                </h3>
                <p className="text-xs text-slate-400">
                  Sunlit orbital passes above 12° elevation (ISS, Tiangong, Hubble, NOAA-19, NOAA-20) ·{' '}
                  <span className={tleSource === 'live' ? 'text-emerald-300' : 'text-slate-400'}>
                    {tleSource === 'live' ? 'Live SGP4 TLE (CelesTrak)' : 'Offline orbital estimate'}
                  </span>
                </p>
              </div>
              <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                {satellitePasses.length} Passes Detected
              </span>
            </div>

            {satellitePasses.length === 0 ? (
              <p className="text-xs text-slate-400">
                No sunlit twilight/night passes reach 14° altitude above {location.city} in the next 48 hours.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400">
                      <th className="py-2 pr-3 font-medium">Spacecraft</th>
                      <th className="py-2 px-3 font-medium">Start (Local)</th>
                      <th className="py-2 px-3 font-medium">Max Alt</th>
                      <th className="py-2 px-3 font-medium">Sky Trajectory</th>
                      <th className="py-2 px-3 font-medium">Mag / Duration</th>
                      <th className="py-2 pl-3 font-medium">Sky Alert</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                    {satellitePasses.map((pass) => {
                      const alerted = scheduledPassIds.includes(pass.id);
                      return (
                        <tr key={pass.id} className="hover:bg-white/5">
                          <td className="py-2.5 pr-3 font-sans font-semibold text-white">
                            {pass.satName}
                            <span className="ml-2 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                              #{pass.noradId}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-200">{pass.aosLabel}</td>
                          <td className="py-2.5 px-3 text-sky-300">
                            {pass.maxAltDeg}° ({pass.qualityLabel})
                          </td>
                          <td className="py-2.5 px-3 text-slate-300">
                            {azToCompass(pass.azStartDeg)} ({pass.azStartDeg}°) → {azToCompass(pass.azEndDeg)} ({pass.azEndDeg}°)
                          </td>
                          <td className="py-2.5 px-3 text-emerald-300">
                            {pass.estMag > 0 ? `+${pass.estMag}` : pass.estMag} mag · {Math.round(pass.durationSec / 60)}m
                          </td>
                          <td className="py-2.5 pl-3 font-sans">
                            <button
                              type="button"
                              onClick={() => {
                                setScheduledPassIds((prev) => (prev.includes(pass.id) ? prev : [...prev, pass.id]));
                                onScheduleSatPassAlert?.(pass);
                              }}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                                alerted
                                  ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
                                  : 'border-sky-400/35 bg-sky-500/15 text-sky-100 hover:bg-sky-500/25'
                              }`}
                            >
                              <BellRing className="h-3 w-3" />
                              <span>{alerted ? 'Armed' : 'Notify'}</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* NASA OFFICIAL DATA FEEDS & REFERENCE ARCHIVE TAB */}
      {subTab === 'nasa' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Official NASA Live Feeds &amp; Planetary Reference Archive
              </h2>
              <p className="text-xs text-slate-400">
                Real-time NASA JPL NeoWs / CNEOS close approaches, DONKI Space Weather, and NSSDC Planetary Fact Sheets
              </p>
            </div>
            <button
              onClick={loadNasaFeeds}
              disabled={loadingNasa}
              className="flex items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingNasa ? 'animate-spin' : ''}`} />
              <span>{loadingNasa ? 'Refreshing NASA Feeds...' : 'Refresh NASA Feeds'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            {/* NASA NeoWs / JPL Close-Approach Asteroids */}
            <div className="sky-panel rounded-2xl p-5 lg:col-span-8 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-sky-300" />
                  <h3 className="font-display text-base font-semibold text-white">
                    Near-Earth Objects Passing Earth Today
                  </h3>
                </div>
                <span className="font-mono text-[11px] text-emerald-300">
                  {neowsData?.source || 'Connecting to NASA JPL...'}
                </span>
              </div>

              {neowsData?.live && neowsData.asteroids.length > 0 ? (
                <div className="space-y-2.5">
                  {neowsData.asteroids.map((ast) => (
                    <div
                      key={ast.id}
                      className="rounded-xl border border-white/10 bg-slate-950/65 p-3.5 text-xs space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-display text-sm font-semibold text-white">{ast.name}</span>
                          {ast.isPotentiallyHazardous && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                              <AlertTriangle className="h-3 w-3" />
                              PHA
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                          {ast.minTelescopeZoom}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 font-mono text-[11px] text-slate-300 tabular-nums">
                        <span>Miss: {ast.missDistanceLd} LD ({ast.missDistanceKm.toLocaleString()} km)</span>
                        <span>Vel: {ast.relativeVelocityKms} km/s</span>
                        <span>Diam: ~{ast.estimatedDiameterM} m</span>
                        <span>Est V-Mag: {ast.estimatedVisualMag}</span>
                      </div>
                      <p className="text-[11px] text-slate-400">{ast.opticsNote}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  {neowsData?.error || 'Querying NASA NeoWs & JPL CNEOS close-approach database...'}
                </p>
              )}
            </div>

            {/* NASA DONKI Space Weather */}
            <div className="sky-panel rounded-2xl p-5 lg:col-span-4 space-y-4">
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  NASA DONKI Space Weather
                </h3>
                <p className="text-[11px] font-mono text-sky-300 mt-0.5">
                  {donkiData?.source || 'Checking solar & geomagnetic telemetry...'}
                </p>
              </div>

              {typeof donkiData?.kpIndex === 'number' && (
                <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3 flex items-center justify-between">
                  <span className="text-xs text-slate-300">Planetary Kp Index</span>
                  <span className="font-mono text-lg font-bold text-emerald-300 tabular-nums">
                    Kp {donkiData.kpIndex.toFixed(1)}
                  </span>
                </div>
              )}

              <div className="space-y-2.5">
                {(donkiData?.alerts ?? []).map((al) => (
                  <div key={al.id} className="rounded-xl border border-white/10 bg-slate-950/60 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{al.type}</span>
                      <span className="font-mono text-[10px] text-slate-400">{al.time.slice(0, 16)}</span>
                    </div>
                    <p className="text-slate-300 text-[11px]">{al.summary}</p>
                    <p className="text-sky-300 text-[11px]">{al.opticsImpact}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Official NASA Goddard Planetary Fact Sheet Reference Table */}
          <div className="sky-panel rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-white">
                NASA Goddard Planetary Fact Sheet (NSSDC Official Constants)
              </h3>
              <span className="font-mono text-[11px] text-slate-400">
                Includes Naked Eye vs Minimum Telescope Magnification
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-2 pr-3 font-medium">Body</th>
                    <th className="py-2 px-3 font-medium">Equatorial Diam</th>
                    <th className="py-2 px-3 font-medium">Gravity</th>
                    <th className="py-2 px-3 font-medium">Period (d)</th>
                    <th className="py-2 px-3 font-medium">Eccentricity</th>
                    <th className="py-2 px-3 font-medium">Moons</th>
                    <th className="py-2 pl-3 font-medium">Observing Optics &amp; Min Zoom</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                  {Object.values(NASA_PLANETARY_FACT_SHEETS)
                    .filter((f) => f.id !== 'earth')
                    .map((fact) => {
                      const skyBody = skyData.bodies.find((b) => b.id === fact.id);
                      return (
                        <tr key={fact.id} className="hover:bg-white/5">
                          <td className="py-2 pr-3 font-sans font-semibold text-white">{fact.name}</td>
                          <td className="py-2 px-3 text-slate-200">{fact.equatorialDiameterKm.toLocaleString()} km</td>
                          <td className="py-2 px-3 text-slate-300">{fact.surfaceGravityMs2} m/s²</td>
                          <td className="py-2 px-3 text-slate-300">{fact.orbitalPeriodDays}</td>
                          <td className="py-2 px-3 text-slate-300">{fact.orbitalEccentricity}</td>
                          <td className="py-2 px-3 text-sky-300">{fact.confirmedMoons}</td>
                          <td className="py-2 pl-3 font-sans text-emerald-300">
                            {skyBody?.optics.briefNote || 'Naked eye / telescope dependent'}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === 'framing' && (
        <FramingAndEphemerisView
          location={location}
          bodies={skyData.bodies}
          initialTargetId={selectedBody?.id ?? initialSelectedObjectId}
          equipmentProfile={equipmentProfile}
        />
      )}
    </div>
  );
};
