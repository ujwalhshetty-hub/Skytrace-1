// src/components/InteractiveSky3D.tsx
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  CONSTELLATION_LINES,
  type CatalogAsteroidLiveState,
  type CelestialBodyState,
  type MeteorShowerLiveState,
  type StarEntry,
} from '../lib/astronomy.ts';
import { acquireSafeWebGLContext } from '../lib/webglSafety.ts';
import { computeEquipmentMetrics } from '../lib/satellitesAndQuests.ts';
import type { EquipmentProfile } from '../types/skytrace.ts';

export type Sky3DTargetSelection =
  | { kind: 'body'; id: string }
  | { kind: 'star'; id: string }
  | { kind: 'meteor'; id: string }
  | { kind: 'asteroid'; id: string };

export type SkyStarProjected = StarEntry & {
  altitudeDeg: number;
  azimuthDeg: number;
};

interface InteractiveSky3DProps {
  bodies: CelestialBodyState[];
  stars: SkyStarProjected[];
  meteorShowers: MeteorShowerLiveState[];
  asteroids: CatalogAsteroidLiveState[];
  sunAltitudeDeg: number;
  selectedKey: string | null; // e.g. "body:jupiter" | "meteor:ms-geminids" | "asteroid:ast-vesta" | "star:sirius"
  focusRequest: { altDeg: number; azDeg: number; seq: number } | null;
  zoomRequest: { action: 'in' | 'out' | 'reset'; seq: number } | null;
  showConstellations: boolean;
  showGrid: boolean;
  showDeepSky: boolean;
  showRadiants: boolean;
  showAsteroids: boolean;
  showFovReticle?: boolean;
  equipmentProfile?: EquipmentProfile | null;
  arEnabled?: boolean;
  arOrientation?: { altDeg: number; azDeg: number } | null;
  obsTimeLabel: string;
  onSelectTarget: (selection: Sky3DTargetSelection) => void;
  onFallbackTo2D: () => void;
}

interface HoveredInfo {
  title: string;
  subtitle: string;
  altDeg: number;
  azDeg: number;
  optics: string;
  screenX: number;
  screenY: number;
}

const SKY_R = 45;
const CAM_ORBIT_R = 0.25;

// Pre-allocated math helpers at module scope (zero per-frame GC churn)
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _quatFocus = new THREE.Quaternion();
const _axisTmp = new THREE.Vector3();
const _raycaster = new THREE.Raycaster();
const _pointerNdc = new THREE.Vector2();

function altAzToVec3(altDeg: number, azDeg: number, radius = SKY_R, out = new THREE.Vector3()): THREE.Vector3 {
  const altRad = THREE.MathUtils.degToRad(altDeg);
  const azRad = THREE.MathUtils.degToRad(azDeg);
  const cosAlt = Math.cos(altRad);
  return out.set(
    radius * cosAlt * Math.sin(azRad), // East = +X
    radius * Math.sin(altRad),         // Zenith = +Y
    -radius * cosAlt * Math.cos(azRad), // North = -Z
  );
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function createSkyDomeTexture(sunAltitudeDeg: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  const isTwilight = sunAltitudeDeg > -14 && sunAltitudeDeg <= 2;
  const isDay = sunAltitudeDeg > 2;

  const grad = ctx.createLinearGradient(0, 0, 0, c.height);
  if (isDay) {
    grad.addColorStop(0, '#091836');
    grad.addColorStop(0.45, '#123163');
    grad.addColorStop(0.55, '#1c4478');
    grad.addColorStop(1, '#040711');
  } else if (isTwilight) {
    grad.addColorStop(0, '#030612');
    grad.addColorStop(0.42, '#0a1430');
    grad.addColorStop(0.51, '#1e2c58');
    grad.addColorStop(0.56, '#050814');
    grad.addColorStop(1, '#02040a');
  } else {
    grad.addColorStop(0, '#02040c');
    grad.addColorStop(0.44, '#050b1c');
    grad.addColorStop(0.52, '#0b1636');
    grad.addColorStop(0.58, '#040610');
    grad.addColorStop(1, '#020308');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);

  // Subtle ambient galactic dust wash across upper hemisphere
  for (let i = 0; i < 16; i++) {
    const u = i / 16;
    const x = u * c.width;
    const y = c.height * (0.24 + 0.14 * Math.sin(u * Math.PI * 2 + 0.8));
    const r = 46;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(79, 114, 224, 0.095)');
    g.addColorStop(1, 'rgba(2, 4, 12, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Faint background field stars baked into dome for depth without raycasting overhead
  for (let i = 0; i < 600; i++) {
    const x = (((i * 7919 + 31) % 10000) / 10000) * c.width;
    const y = (((i * 3571 + 17) % 10000) / 10000) * (c.height * 0.5);
    const alpha = 0.18 + ((i * 1997) % 100) / 240;
    ctx.fillStyle = `rgba(226, 232, 240, ${alpha.toFixed(2)})`;
    ctx.fillRect(x, y, 1, 1);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGlowSpriteTexture(innerColor: string, outerColor: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.28, innerColor);
  g.addColorStop(0.65, outerColor);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRadiantTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  const cx = 48;
  const cy = 48;
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 18, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * 12, cy + Math.sin(ang) * 12);
    ctx.lineTo(cx + Math.cos(ang) * 38, cy + Math.sin(ang) * 38);
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(56, 189, 248, 0.85)' : 'rgba(251, 191, 36, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTextBadgeTexture(text: string, color = '#7dd3fc', borderColor?: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  if (borderColor) {
    ctx.fillStyle = 'rgba(6, 11, 28, 0.82)';
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 2;
    drawRoundedRectPath(ctx, 12, 10, 232, 44, 14);
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = color;
  ctx.font = '700 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getDsoCutoutSpanDeg(body: CelestialBodyState): number {
  const n = body.name.toLowerCase();
  if (n.includes('m31') || n.includes('andromeda') || n.includes('m45') || n.includes('pleiades')) return 3.2;
  if (n.includes('m42') || n.includes('orion') || n.includes('m8') || n.includes('lagoon') || n.includes('m7')) return 2.2;
  if (body.category === 'Cluster') return 1.6;
  if (body.category === 'Nebula') return 1.4;
  return 0.9;
}

function angularSeparationDeg(alt1: number, az1: number, alt2: number, az2: number): number {
  const a1 = THREE.MathUtils.degToRad(alt1);
  const a2 = THREE.MathUtils.degToRad(alt2);
  const dz = THREE.MathUtils.degToRad(az1 - az2);
  const cosD = THREE.MathUtils.clamp(
    Math.sin(a1) * Math.sin(a2) + Math.cos(a1) * Math.cos(a2) * Math.cos(dz),
    -1,
    1,
  );
  return THREE.MathUtils.radToDeg(Math.acos(cosD));
}

function loadFeatheredSurveyTexture(url: string, signal: AbortSignal): Promise<THREE.CanvasTexture> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const onAbort = () => {
      img.onload = null;
      img.onerror = null;
      reject(new DOMException('Aborted', 'AbortError'));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    img.onload = () => {
      signal.removeEventListener('abort', onAbort);
      const size = 512;
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const ctx = c.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable'));
        return;
      }
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(img, 0, 0, size, size);

      // Feather edges smoothly into circular astrophotography aperture so cutout blends natively into night dome
      ctx.globalCompositeOperation = 'destination-in';
      const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.24, size / 2, size / 2, size * 0.5);
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      grad.addColorStop(0.68, 'rgba(255, 255, 255, 0.94)');
      grad.addColorStop(0.88, 'rgba(255, 255, 255, 0.42)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'source-over';

      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      resolve(tex);
    };
    img.onerror = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Failed to load sky cutout image'));
    };
    img.src = url;
  });
}

export const InteractiveSky3D: React.FC<InteractiveSky3DProps> = ({
  bodies,
  stars,
  meteorShowers,
  asteroids,
  sunAltitudeDeg,
  selectedKey,
  focusRequest,
  zoomRequest,
  showConstellations,
  showGrid,
  showDeepSky,
  showRadiants,
  showAsteroids,
  showFovReticle = false,
  equipmentProfile,
  arEnabled = false,
  arOrientation = null,
  obsTimeLabel,
  onSelectTarget,
  onFallbackTo2D,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<HoveredInfo | null>(null);
  const [cameraTelemetry, setCameraTelemetry] = useState<{ alt: number; az: number; fov: number }>({
    alt: 25,
    az: 180,
    fov: 62,
  });
  const eqMetrics = computeEquipmentMetrics(equipmentProfile);

  // Latest callbacks & state refs for persistent WebGL loop without scene teardown
  const onSelectTargetRef = useRef(onSelectTarget);
  onSelectTargetRef.current = onSelectTarget;
  const onFallbackRef = useRef(onFallbackTo2D);
  onFallbackRef.current = onFallbackTo2D;

  const gridGroupRef = useRef<THREE.Group | null>(null);
  const constellationGroupRef = useRef<THREE.Group | null>(null);
  const dynamicGroupRef = useRef<THREE.Group | null>(null);
  const domeMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const domeTexRef = useRef<THREE.CanvasTexture | null>(null);
  const domeMaxAnisoRef = useRef<number>(4);
  const twilightBand = sunAltitudeDeg > 2 ? 'day' : sunAltitudeDeg > -14 ? 'twilight' : 'night';
  const selectionRingRef = useRef<THREE.Mesh | null>(null);
  const targetPositionsRef = useRef<Map<string, THREE.Vector3>>(new Map());
  const badgeTexCacheRef = useRef<Map<string, THREE.CanvasTexture>>(new Map());
  const hitMeshesRef = useRef<THREE.Object3D[]>([]);
  const dynamicDisposablesRef = useRef<Array<{ dispose: () => void }>>([]);

  const [surveyEnabled, setSurveyEnabled] = useState(true);
  const [surveyTileStatus, setSurveyTileStatus] = useState<{ label: string; state: 'idle' | 'loading' | 'ready' | 'error' }>({
    label: '',
    state: 'idle',
  });
  const surveyEnabledRef = useRef(true);
  surveyEnabledRef.current = surveyEnabled;
  const surveyPlaneRef = useRef<THREE.Mesh | null>(null);
  const surveyMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const surveyReticleRef = useRef<THREE.LineLoop | null>(null);
  const surveyReticleMatRef = useRef<THREE.LineBasicMaterial | null>(null);
  const surveyTexCacheRef = useRef<Map<string, THREE.CanvasTexture>>(new Map());
  const surveyActiveUrlRef = useRef<string | null>(null);

  const desiredFovRef = useRef(62);
  const focusCamDirRef = useRef<THREE.Vector3 | null>(null);
  const isSoftwareGlRef = useRef(false);
  const wakeLoopRef = useRef<() => void>(() => {});

  const skyPropsRef = useRef({
    bodies,
    stars,
    meteorShowers,
    asteroids,
    selectedKey,
    showConstellations,
    showGrid,
    showDeepSky,
    showRadiants,
    showAsteroids,
  });
  skyPropsRef.current = {
    bodies,
    stars,
    meteorShowers,
    asteroids,
    selectedKey,
    showConstellations,
    showGrid,
    showDeepSky,
    showRadiants,
    showAsteroids,
  };

  // Sync grid visibility instantly (zero rebuild)
  useEffect(() => {
    if (gridGroupRef.current) {
      gridGroupRef.current.visible = showGrid;
      wakeLoopRef.current();
    }
  }, [showGrid]);

  // Sync constellation visibility instantly (zero rebuild)
  useEffect(() => {
    if (constellationGroupRef.current) {
      constellationGroupRef.current.visible = showConstellations;
      wakeLoopRef.current();
    }
  }, [showConstellations]);

  // Move selection halo ring in O(1) without rebuilding markers or textures
  useEffect(() => {
    const ring = selectionRingRef.current;
    if (!ring) return;
    if (selectedKey && targetPositionsRef.current.has(selectedKey)) {
      const p = targetPositionsRef.current.get(selectedKey)!;
      ring.position.copy(p);
      ring.lookAt(0, 0, 0);
      ring.visible = true;
    } else {
      ring.visible = false;
    }
    wakeLoopRef.current();
  }, [selectedKey]);

  // Smooth zoom button triggers
  useEffect(() => {
    if (!zoomRequest) return;
    if (zoomRequest.action === 'in') {
      desiredFovRef.current = Math.max(22, desiredFovRef.current - 12);
    } else if (zoomRequest.action === 'out') {
      desiredFovRef.current = Math.min(92, desiredFovRef.current + 12);
    } else {
      desiredFovRef.current = 62;
      // Default view: South at +25° elevation
      focusCamDirRef.current = altAzToVec3(25, 180, 1, new THREE.Vector3()).multiplyScalar(-1).normalize();
    }
    wakeLoopRef.current();
  }, [zoomRequest]);

  // Smooth great-circle focus onto searched or clicked celestial target
  useEffect(() => {
    if (!focusRequest) return;
    const clampedAlt = Math.max(-10, Math.min(86, focusRequest.altDeg));
    const lookDir = altAzToVec3(clampedAlt, focusRequest.azDeg, 1, new THREE.Vector3()).normalize();
    focusCamDirRef.current = lookDir.multiplyScalar(-1);
    wakeLoopRef.current();
  }, [focusRequest]);

  // Live AR Compass orientation sync when enabled on mobile/tablet sensors
  useEffect(() => {
    if (!arEnabled || !arOrientation) return;
    const clampedAlt = Math.max(-10, Math.min(86, arOrientation.altDeg));
    const lookDir = altAzToVec3(clampedAlt, arOrientation.azDeg, 1, new THREE.Vector3()).normalize();
    focusCamDirRef.current = lookDir.multiplyScalar(-1);
    wakeLoopRef.current();
  }, [arEnabled, arOrientation]);

  // Rebuild dynamic celestial markers only when positions or layer filters change (selection ring moves in O(1))
  const rebuildSkyMarkersRef = useRef<() => void>(() => {});
  useEffect(() => {
    rebuildSkyMarkersRef.current();
    wakeLoopRef.current();
  }, [bodies, stars, meteorShowers, asteroids, showDeepSky, showRadiants, showAsteroids]);

  // Initialize Three.js Celestial Dome once per twilight state
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let disposed = false;
    let frameId = 0;
    let loopRunning = false;

    const getCachedBadgeTex = (text: string, color: string, borderColor?: string): THREE.CanvasTexture => {
      const cacheKey = `${text}|${color}|${borderColor ?? ''}`;
      const existing = badgeTexCacheRef.current.get(cacheKey);
      if (existing) return existing;
      const created = createTextBadgeTexture(text, color, borderColor);
      badgeTexCacheRef.current.set(cacheKey, created);
      return created;
    };

    try {
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 480;
      const webglCanvas = document.createElement('canvas');
      const acquired = acquireSafeWebGLContext(webglCanvas);
      if (!acquired) {
        onFallbackRef.current();
        return;
      }

      const { gl, isSoftwareGl } = acquired;
      isSoftwareGlRef.current = isSoftwareGl;

      renderer = new THREE.WebGLRenderer({
        canvas: webglCanvas,
        context: gl,
        antialias: !isSoftwareGl && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent),
        powerPreference: 'default',
      });

      const triggerFallback = () => {
        loopRunning = false;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        if (!disposed) {
          onFallbackRef.current();
        }
      };

      renderer.debug.onShaderError = () => triggerFallback();
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(w, h);
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.touchAction = 'none';
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x02040c);

      const camera = new THREE.PerspectiveCamera(desiredFovRef.current, w / h, 0.05, 160);
      // Initial camera orientation: looking South at +25° elevation
      altAzToVec3(25, 180, CAM_ORBIT_R, _vecA);
      camera.position.copy(_vecA).multiplyScalar(-1);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 0, 0);
      controls.enablePan = false;
      controls.enableZoom = false;
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.085;
      controls.rotateSpeed = -0.45; // smooth natural sky-drag direction
      controls.minDistance = CAM_ORBIT_R;
      controls.maxDistance = CAM_ORBIT_R;
      // Camera sits opposite the sky target: phi = pi/2 is horizon (0°), phi = pi is Zenith (+90°)!
      controls.minPolarAngle = Math.PI * 0.44; // -10.8° slightly below horizon max
      controls.maxPolarAngle = Math.PI * 0.985; // +87.3° right up to Zenith!

      const staticDisposables: Array<{ dispose: () => void }> = [];

      // 1. Sky Dome
      const domeTex = createSkyDomeTexture(sunAltitudeDeg);
      const maxAniso = renderer.capabilities.getMaxAnisotropy?.() ?? 4;
      domeMaxAnisoRef.current = Math.min(4, maxAniso);
      domeTex.anisotropy = domeMaxAnisoRef.current;
      domeTexRef.current = domeTex;
      const domeGeo = new THREE.SphereGeometry(54, 40, 28);
      const domeMat = new THREE.MeshBasicMaterial({ map: domeTex, side: THREE.BackSide, depthWrite: false });
      domeMatRef.current = domeMat;
      scene.add(new THREE.Mesh(domeGeo, domeMat));
      staticDisposables.push(domeGeo, domeMat);

      // 2. Ground Horizon Disk + Glowing Azimuth Horizon Ring
      const groundGeo = new THREE.CircleGeometry(SKY_R + 1.5, 64);
      groundGeo.rotateX(-Math.PI / 2);
      const groundMat = new THREE.MeshBasicMaterial({
        color: 0x040712,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
      });
      const groundMesh = new THREE.Mesh(groundGeo, groundMat);
      groundMesh.position.y = -0.25;
      scene.add(groundMesh);

      const horizonRingGeo = new THREE.RingGeometry(SKY_R - 0.14, SKY_R + 0.14, 96);
      horizonRingGeo.rotateX(-Math.PI / 2);
      const horizonRingMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
      });
      scene.add(new THREE.Mesh(horizonRingGeo, horizonRingMat));
      staticDisposables.push(groundGeo, groundMat, horizonRingGeo, horizonRingMat);

      // 3. Cardinal Compass Markers (N, NE, E, SE, S, SW, W, NW)
      const cardinals: Array<[string, number, boolean]> = [
        ['N', 0, true],
        ['NE', 45, false],
        ['E', 90, true],
        ['SE', 135, false],
        ['S', 180, true],
        ['SW', 225, false],
        ['W', 270, true],
        ['NW', 315, false],
      ];
      for (const [label, az, major] of cardinals) {
        const tex = getCachedBadgeTex(
          label,
          major ? '#7dd3fc' : '#94a3b8',
          major ? 'rgba(56,189,248,0.55)' : undefined,
        );
        const sMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
        const sprite = new THREE.Sprite(sMat);
        altAzToVec3(2.2, az, SKY_R - 1.2, sprite.position);
        sprite.scale.set(major ? 5.2 : 3.8, major ? 1.4 : 1.05, 1);
        scene.add(sprite);
        staticDisposables.push(sMat);
      }

      // 4. Alt/Az Wireframe Grid Group (15°, 30°, 60° altitude rings + 45° azimuth meridians)
      const gridGroup = new THREE.Group();
      gridGroup.visible = skyPropsRef.current.showGrid;
      gridGroupRef.current = gridGroup;
      const gridMat = new THREE.LineBasicMaterial({
        color: 0x6366f1,
        transparent: true,
        opacity: 0.22,
      });
      staticDisposables.push(gridMat);

      for (const alt of [15, 30, 60]) {
        const pts: THREE.Vector3[] = [];
        for (let az = 0; az <= 360; az += 5) {
          pts.push(altAzToVec3(alt, az, SKY_R - 0.3, new THREE.Vector3()));
        }
        const g = new THREE.BufferGeometry().setFromPoints(pts);
        gridGroup.add(new THREE.Line(g, gridMat));
        staticDisposables.push(g);
      }
      for (let az = 0; az < 360; az += 45) {
        const pts: THREE.Vector3[] = [];
        for (let alt = 0; alt <= 90; alt += 5) {
          pts.push(altAzToVec3(alt, az, SKY_R - 0.3, new THREE.Vector3()));
        }
        const g = new THREE.BufferGeometry().setFromPoints(pts);
        gridGroup.add(new THREE.Line(g, gridMat));
        staticDisposables.push(g);
      }
      scene.add(gridGroup);

      // Shared Sprite Textures
      const starTex = createGlowSpriteTexture('#ffffff', 'rgba(147, 197, 253, 0.35)');
      const planetTex = createGlowSpriteTexture('#7dd3fc', 'rgba(56, 189, 248, 0.42)');
      const dsoTex = createGlowSpriteTexture('#d8b4fe', 'rgba(168, 85, 247, 0.45)');
      const astTex = createGlowSpriteTexture('#fcd34d', 'rgba(245, 158, 11, 0.4)');
      const radiantTex = createRadiantTexture();
      staticDisposables.push(starTex, planetTex, dsoTex, astTex, radiantTex);

      const constellationGroup = new THREE.Group();
      constellationGroupRef.current = constellationGroup;
      scene.add(constellationGroup);

      const dynamicGroup = new THREE.Group();
      dynamicGroupRef.current = dynamicGroup;
      scene.add(dynamicGroup);

      // Highlight Selection Ring (repositioned in O(1) on selection changes)
      const selRingGeo = new THREE.RingGeometry(1.18, 1.54, 40);
      const selRingMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
      });
      const selRingMesh = new THREE.Mesh(selRingGeo, selRingMat);
      selRingMesh.visible = false;
      selectionRingRef.current = selRingMesh;
      scene.add(selRingMesh);
      staticDisposables.push(selRingGeo, selRingMat);

      const hitGeo = new THREE.SphereGeometry(1.85, 8, 6);
      const hitMat = new THREE.MeshBasicMaterial({ visible: false });
      staticDisposables.push(hitGeo, hitMat);

      // 5. Real CDS DSS2 Deep-Sky Survey Projection Patch + Optical Reticle (blossoms seamlessly on zoom-in)
      const surveyGeo = new THREE.PlaneGeometry(1, 1);
      const surveyMat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const surveyMesh = new THREE.Mesh(surveyGeo, surveyMat);
      surveyMesh.visible = false;
      surveyPlaneRef.current = surveyMesh;
      surveyMatRef.current = surveyMat;
      scene.add(surveyMesh);

      const retPts: THREE.Vector3[] = [];
      for (let i = 0; i < 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        retPts.push(new THREE.Vector3(Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0.02));
      }
      const surveyReticleGeo = new THREE.BufferGeometry().setFromPoints(retPts);
      const surveyReticleMat = new THREE.LineBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const surveyReticle = new THREE.LineLoop(surveyReticleGeo, surveyReticleMat);
      surveyReticle.visible = false;
      surveyReticleRef.current = surveyReticle;
      surveyReticleMatRef.current = surveyReticleMat;
      surveyMesh.add(surveyReticle);
      staticDisposables.push(surveyGeo, surveyMat, surveyReticleGeo, surveyReticleMat);

      // Rebuild Celestial Sky Objects cleanly (without touching selection ring or regenerating cached textures)
      const rebuildMarkers = () => {
        dynamicDisposablesRef.current.forEach((d) => d.dispose());
        dynamicDisposablesRef.current = [];
        constellationGroup.clear();
        dynamicGroup.clear();
        hitMeshesRef.current = [];
        targetPositionsRef.current.clear();

        const {
          bodies: curBodies,
          stars: curStars,
          meteorShowers: curMeteors,
          asteroids: curAsteroids,
          selectedKey: curSelKey,
          showConstellations: curConst,
          showDeepSky: curDso,
          showRadiants: curRad,
          showAsteroids: curAst,
        } = skyPropsRef.current;

        constellationGroup.visible = curConst;

        // A. Constellation Stick Figures
        const starById = new Map(curStars.map((s) => [s.id, s]));
        const linePositions: number[] = [];
        for (const c of CONSTELLATION_LINES) {
          for (const [aId, bId] of c.pairs) {
            const sa = starById.get(aId);
            const sb = starById.get(bId);
            if (!sa || !sb) continue;
            if (sa.altitudeDeg < -8 && sb.altitudeDeg < -8) continue;
            altAzToVec3(sa.altitudeDeg, sa.azimuthDeg, SKY_R - 0.5, _vecA);
            altAzToVec3(sb.altitudeDeg, sb.azimuthDeg, SKY_R - 0.5, _vecB);
            linePositions.push(_vecA.x, _vecA.y, _vecA.z, _vecB.x, _vecB.y, _vecB.z);
          }
        }
        if (linePositions.length > 0) {
          const cGeo = new THREE.BufferGeometry();
          cGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
          const cMat = new THREE.LineBasicMaterial({ color: 0x818cf8, transparent: true, opacity: 0.45 });
          constellationGroup.add(new THREE.LineSegments(cGeo, cMat));
          dynamicDisposablesRef.current.push(cGeo, cMat);
        }

        // B. Bright Stars
        for (const star of curStars) {
          if (star.altitudeDeg < -2) continue;
          const pos = altAzToVec3(star.altitudeDeg, star.azimuthDeg, SKY_R - 0.7, new THREE.Vector3());
          targetPositionsRef.current.set(`star:${star.id}`, pos);

          const sz = Math.max(0.85, 1.9 - star.mag * 0.35);
          const sMat = new THREE.SpriteMaterial({
            map: starTex,
            color: star.color,
            transparent: true,
            opacity: star.altitudeDeg >= 0 ? 0.96 : 0.35,
            depthWrite: false,
          });
          const sp = new THREE.Sprite(sMat);
          sp.position.copy(pos);
          sp.scale.set(sz, sz, 1);
          dynamicGroup.add(sp);
          dynamicDisposablesRef.current.push(sMat);

          if (star.mag < 1.3) {
            const lblTex = getCachedBadgeTex(star.name, '#e2e8f0');
            const lMat = new THREE.SpriteMaterial({ map: lblTex, transparent: true, opacity: 0.82, depthWrite: false });
            const lbl = new THREE.Sprite(lMat);
            lbl.position.copy(pos).add(_vecA.set(0, 1.1, 0));
            lbl.scale.set(4.0, 1.0, 1);
            dynamicGroup.add(lbl);
            dynamicDisposablesRef.current.push(lMat);
          }

          const hit = new THREE.Mesh(hitGeo, hitMat);
          hit.position.copy(pos);
          hit.userData = {
            selection: { kind: 'star', id: star.id } as Sky3DTargetSelection,
            hover: {
              title: `${star.name} (${star.spectral})`,
              subtitle: `Star · ${star.constellation} · Mag ${star.mag}`,
              altDeg: star.altitudeDeg,
              azDeg: star.azimuthDeg,
              optics: star.mag <= 4.5 ? 'Naked Eye Visible (1x)' : 'Binoculars / Telescope',
            },
          };
          dynamicGroup.add(hit);
          hitMeshesRef.current.push(hit);
        }

        // C. Planets, Moon, and Deep-Sky Objects (M1–M110)
        for (const body of curBodies) {
          const isDso = body.category === 'Galaxy' || body.category === 'Nebula' || body.category === 'Cluster';
          if (isDso && !curDso) continue;
          if (body.altitudeDeg < -3) continue;

          const pos = altAzToVec3(body.altitudeDeg, body.azimuthDeg, SKY_R - 1.4, new THREE.Vector3());
          targetPositionsRef.current.set(`body:${body.id}`, pos);

          const isSelectedBody = curSelKey === `body:${body.id}`;
          const spMat = new THREE.SpriteMaterial({
            map: isDso ? dsoTex : planetTex,
            color: body.category === 'Moon' ? 0xf8fafc : isDso ? (isSelectedBody ? 0xf0abfc : 0xc084fc) : 0x38bdf8,
            transparent: true,
            opacity: body.altitudeDeg >= 0 ? (isDso && body.magnitude > 7.2 && !isSelectedBody ? 0.68 : 0.98) : 0.3,
            depthWrite: false,
          });
          const sp = new THREE.Sprite(spMat);
          const sc = body.category === 'Moon' ? 2.8 : isDso ? (body.magnitude <= 6.2 || isSelectedBody ? 2.0 : 1.35) : 2.3;
          sp.position.copy(pos);
          sp.scale.set(sc, sc, 1);
          dynamicGroup.add(sp);
          dynamicDisposablesRef.current.push(spMat);

          // Render floating badge labels for Planets/Moon, bright Messier (mag <= 6.2), or currently selected target
          const showBadge = !isDso || body.magnitude <= 6.2 || isSelectedBody;
          if (showBadge) {
            const mCodeMatch = body.name.match(/\((M\d+)\)/);
            const badgeText = isDso && mCodeMatch ? `${mCodeMatch[1]} · ${body.name.split(' (')[0].slice(0, 14)}` : body.name.split(' (')[0];
            const lblTex = getCachedBadgeTex(
              badgeText,
              isDso ? '#e9d5ff' : '#e0f2fe',
              isDso ? 'rgba(168,85,247,0.4)' : 'rgba(56,189,248,0.42)',
            );
            const lMat = new THREE.SpriteMaterial({ map: lblTex, transparent: true, depthWrite: false });
            const lbl = new THREE.Sprite(lMat);
            lbl.position.copy(pos).add(_vecA.set(0, 1.5, 0));
            lbl.scale.set(5.2, 1.3, 1);
            dynamicGroup.add(lbl);
            dynamicDisposablesRef.current.push(lMat);
          }

          const hit = new THREE.Mesh(hitGeo, hitMat);
          hit.position.copy(pos);
          hit.userData = {
            selection: { kind: 'body', id: body.id } as Sky3DTargetSelection,
            hover: {
              title: body.name,
              subtitle: `${body.category} · Mag ${body.magnitude} · ${body.objectVisibilityPct}% vis`,
              altDeg: body.altitudeDeg,
              azDeg: body.azimuthDeg,
              optics: body.optics.minTelescopeZoom,
            },
          };
          dynamicGroup.add(hit);
          hitMeshesRef.current.push(hit);
        }

        // D. Meteor Shower Radiants
        if (curRad) {
          for (const ms of curMeteors) {
            if (ms.altitudeDeg < -5) continue;
            const pos = altAzToVec3(ms.altitudeDeg, ms.azimuthDeg, SKY_R - 2.0, new THREE.Vector3());
            targetPositionsRef.current.set(`meteor:${ms.id}`, pos);

            const rMat = new THREE.SpriteMaterial({
              map: radiantTex,
              transparent: true,
              opacity: ms.status === 'Upcoming' ? 0.58 : 0.96,
              depthWrite: false,
            });
            const rsp = new THREE.Sprite(rMat);
            rsp.position.copy(pos);
            rsp.scale.set(2.8, 2.8, 1);
            dynamicGroup.add(rsp);
            dynamicDisposablesRef.current.push(rMat);

            const lblTex = getCachedBadgeTex(`${ms.name} Radiant`, '#fde68a', 'rgba(251, 191, 36, 0.42)');
            const lMat = new THREE.SpriteMaterial({ map: lblTex, transparent: true, depthWrite: false });
            const lbl = new THREE.Sprite(lMat);
            lbl.position.copy(pos).add(_vecA.set(0, 1.6, 0));
            lbl.scale.set(6.0, 1.45, 1);
            dynamicGroup.add(lbl);
            dynamicDisposablesRef.current.push(lMat);

            const hit = new THREE.Mesh(hitGeo, hitMat);
            hit.position.copy(pos);
            hit.userData = {
              selection: { kind: 'meteor', id: ms.id } as Sky3DTargetSelection,
              hover: {
                title: `${ms.name} Meteor Radiant`,
                subtitle: `${ms.status} · ZHR ${ms.zhr} · ${ms.entryVelocityKms} km/s`,
                altDeg: ms.altitudeDeg,
                azDeg: ms.azimuthDeg,
                optics: 'Naked Eye (1x Wide Sky · No Telescope)',
              },
            };
            dynamicGroup.add(hit);
            hitMeshesRef.current.push(hit);
          }
        }

        // E. Catalog Asteroids
        if (curAst) {
          for (const ast of curAsteroids) {
            if (ast.altitudeDeg < -3) continue;
            const pos = altAzToVec3(ast.altitudeDeg, ast.azimuthDeg, SKY_R - 1.8, new THREE.Vector3());
            targetPositionsRef.current.set(`asteroid:${ast.id}`, pos);

            const aMat = new THREE.SpriteMaterial({
              map: astTex,
              color: 0xfbbf24,
              transparent: true,
              opacity: ast.aboveHorizon ? 0.92 : 0.4,
              depthWrite: false,
            });
            const asp = new THREE.Sprite(aMat);
            asp.position.copy(pos);
            asp.scale.set(1.9, 1.9, 1);
            dynamicGroup.add(asp);
            dynamicDisposablesRef.current.push(aMat);

            const lblTex = getCachedBadgeTex(ast.name, '#fed7aa', 'rgba(251, 146, 60, 0.36)');
            const lMat = new THREE.SpriteMaterial({ map: lblTex, transparent: true, depthWrite: false });
            const lbl = new THREE.Sprite(lMat);
            lbl.position.copy(pos).add(_vecA.set(0, 1.35, 0));
            lbl.scale.set(5.2, 1.25, 1);
            dynamicGroup.add(lbl);
            dynamicDisposablesRef.current.push(lMat);

            const hit = new THREE.Mesh(hitGeo, hitMat);
            hit.position.copy(pos);
            hit.userData = {
              selection: { kind: 'asteroid', id: ast.id } as Sky3DTargetSelection,
              hover: {
                title: ast.name,
                subtitle: `${ast.spectralType} · ${ast.orbitalFamily}`,
                altDeg: ast.altitudeDeg,
                azDeg: ast.azimuthDeg,
                optics: ast.minTelescopeZoom,
              },
            };
            dynamicGroup.add(hit);
            hitMeshesRef.current.push(hit);
          }
        }

        // Reposition selection halo immediately after marker rebuild
        if (curSelKey && targetPositionsRef.current.has(curSelKey)) {
          selRingMesh.position.copy(targetPositionsRef.current.get(curSelKey)!);
          selRingMesh.lookAt(0, 0, 0);
          selRingMesh.visible = true;
        } else {
          selRingMesh.visible = false;
        }
      };

      rebuildSkyMarkersRef.current = rebuildMarkers;
      rebuildMarkers();

      // Pointer / Ctrl+Wheel / Pinch interaction
      let pointerDownPos = { x: 0, y: 0 };
      let lastHoverMs = 0;
      let pinchDist = 0;
      const canvas = renderer.domElement;

      const updateMouseNdc = (clientX: number, clientY: number) => {
        const rect = canvas.getBoundingClientRect();
        _pointerNdc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        _pointerNdc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
        return rect;
      };

      const onPointerDown = (e: PointerEvent) => {
        pointerDownPos = { x: e.clientX, y: e.clientY };
        wakeLoop();
      };

      const onPointerMove = (e: PointerEvent) => {
        if (e.buttons !== 0) wakeLoop();
        if (e.pointerType === 'touch') return;
        const now = performance.now();
        if (now - lastHoverMs < 60) return;
        lastHoverMs = now;
        const rect = updateMouseNdc(e.clientX, e.clientY);
        _raycaster.setFromCamera(_pointerNdc, camera);
        const hits = _raycaster.intersectObjects(hitMeshesRef.current, false);
        if (hits.length > 0 && hits[0].object.userData?.hover) {
          const info = hits[0].object.userData.hover;
          const nextX = Math.min(rect.width - 190, Math.max(12, e.clientX - rect.left + 12));
          const nextY = Math.max(12, e.clientY - rect.top - 16);
          if (canvas.style.cursor !== 'pointer') canvas.style.cursor = 'pointer';
          setHovered((prev) =>
            prev &&
            prev.title === info.title &&
            Math.abs(prev.screenX - nextX) < 4 &&
            Math.abs(prev.screenY - nextY) < 4
              ? prev
              : { ...info, screenX: nextX, screenY: nextY },
          );
        } else {
          if (canvas.style.cursor !== 'grab') canvas.style.cursor = 'grab';
          setHovered((prev) => (prev === null ? prev : null));
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
        if (moved > 7) return;
        updateMouseNdc(e.clientX, e.clientY);
        _raycaster.setFromCamera(_pointerNdc, camera);
        const hits = _raycaster.intersectObjects(hitMeshesRef.current, false);
        if (hits.length > 0 && hits[0].object.userData?.selection) {
          onSelectTargetRef.current(hits[0].object.userData.selection);
        }
      };

      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        desiredFovRef.current = THREE.MathUtils.clamp(desiredFovRef.current + e.deltaY * 0.05, 22, 92);
        wakeLoop();
      };

      const onTouchStart = (e: TouchEvent) => {
        wakeLoop();
        if (e.touches.length === 2) {
          pinchDist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY,
          );
        }
      };
      const onTouchMove = (e: TouchEvent) => {
        wakeLoop();
        if (e.touches.length === 2) {
          e.preventDefault();
          e.stopPropagation();
          const next = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY,
          );
          if (pinchDist > 0) {
            desiredFovRef.current = THREE.MathUtils.clamp(desiredFovRef.current * (pinchDist / next), 22, 92);
          }
          pinchDist = next;
        }
      };
      const onTouchEnd = () => {
        pinchDist = 0;
      };

      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      canvas.addEventListener('touchstart', onTouchStart, { passive: true });
      canvas.addEventListener('touchmove', onTouchMove, { passive: false });
      canvas.addEventListener('touchend', onTouchEnd);

      const onContextLost = (e: Event) => {
        e.preventDefault();
        triggerFallback();
      };
      canvas.addEventListener('webglcontextlost', onContextLost, false);

      let resizeTimer = 0;
      const onResize = () => {
        clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => {
          if (!container || !renderer || disposed) return;
          const nw = container.clientWidth || 720;
          const nh = container.clientHeight || 480;
          camera.aspect = nw / nh;
          camera.updateProjectionMatrix();
          renderer.setSize(nw, nh);
          wakeLoop();
        }, 80);
      };
      window.addEventListener('resize', onResize);

      const afterDraw = (cb: () => void) => {
        const wgl = renderer?.getContext() as WebGL2RenderingContext | undefined;
        if (!wgl || wgl.isContextLost() || typeof wgl.fenceSync !== 'function') {
          frameId = window.setTimeout(cb, 75);
          return;
        }
        const sync = wgl.fenceSync(wgl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (!sync) {
          frameId = window.setTimeout(cb, 75);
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
            frameId = window.setTimeout(cb, 75);
          }
        };
        frameId = window.setTimeout(poll, 5);
      };

      let lastTelemetryUpdate = 0;
      let prevTime = performance.now();
      let idleFrames = 0;
      const _prevCamPos = new THREE.Vector3();

      const wakeLoop = () => {
        idleFrames = 0;
        if (disposed || loopRunning) return;
        loopRunning = true;
        prevTime = performance.now();
        if (isSoftwareGl) tick(performance.now());
        else frameId = requestAnimationFrame(tick);
      };
      wakeLoopRef.current = wakeLoop;

      const cancelFocus = () => {
        focusCamDirRef.current = null;
        wakeLoop();
      };
      controls.addEventListener('start', cancelFocus);
      controls.addEventListener('change', wakeLoop);

      const tick = (nowMs: number) => {
        if (disposed) return;
        if (gl.isContextLost()) {
          triggerFallback();
          return;
        }
        if (document.hidden) {
          loopRunning = false;
          return;
        }

        const dt = Math.min(0.05, Math.max(0.001, (nowMs - prevTime) / 1000));
        prevTime = nowMs;

        _prevCamPos.copy(camera.position);

        // Smooth FOV zoom
        const fovDiff = Math.abs(camera.fov - desiredFovRef.current);
        if (fovDiff > 0.03) {
          camera.fov = THREE.MathUtils.damp(camera.fov, desiredFovRef.current, 11, dt);
          camera.updateProjectionMatrix();
        }

        // Smooth spherical great-circle slerp onto searched/clicked target (no zero-crossing NaN)
        if (focusCamDirRef.current) {
          _vecA.copy(camera.position).normalize();
          _vecB.copy(focusCamDirRef.current).normalize();
          const dot = THREE.MathUtils.clamp(_vecA.dot(_vecB), -1, 1);
          const angle = Math.acos(dot);
          if (angle < 0.006) {
            camera.position.copy(_vecB).multiplyScalar(CAM_ORBIT_R);
            focusCamDirRef.current = null;
          } else {
            const step = angle * (1 - Math.exp(-8.5 * dt));
            _axisTmp.crossVectors(_vecA, _vecB);
            if (_axisTmp.lengthSq() < 1e-8) {
              _axisTmp.set(0, 1, 0);
            } else {
              _axisTmp.normalize();
            }
            _quatFocus.setFromAxisAngle(_axisTmp, step);
            _vecC.copy(_vecA).applyQuaternion(_quatFocus).multiplyScalar(CAM_ORBIT_R);
            camera.position.copy(_vecC);
          }
        }

        controls.update();

        // Telemetry readout throttled to <= 8Hz when moving
        if (nowMs - lastTelemetryUpdate > 140) {
          lastTelemetryUpdate = nowMs;
          _vecA.copy(camera.position).multiplyScalar(-1).normalize();
          const altDeg = Math.round(THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(_vecA.y, -1, 1))));
          const azRad = Math.atan2(_vecA.x, -_vecA.z);
          const azDeg = Math.round(((THREE.MathUtils.radToDeg(azRad) % 360) + 360) % 360);
          const fovInt = Math.round(camera.fov);
          setCameraTelemetry((prev) =>
            prev.alt === altDeg && prev.az === azDeg && prev.fov === fovInt
              ? prev
              : { alt: altDeg, az: azDeg, fov: fovInt },
          );
        }

        try {
          renderer!.render(scene, camera);
        } catch {
          triggerFallback();
          return;
        }

        const movedCam = camera.position.distanceToSquared(_prevCamPos) > 1e-9;
        if (movedCam || fovDiff > 0.03 || focusCamDirRef.current) {
          idleFrames = 0;
        } else {
          idleFrames++;
        }

        // Sleep cleanly once camera damping and focus animations come to rest
        if (idleFrames >= 12) {
          loopRunning = false;
          return;
        }

        if (isSoftwareGl) afterDraw(() => tick(performance.now()));
        else frameId = requestAnimationFrame(tick);
      };

      const onVisibilityChange = () => {
        if (!document.hidden) wakeLoop();
      };
      document.addEventListener('visibilitychange', onVisibilityChange);

      wakeLoop();

      return () => {
        disposed = true;
        loopRunning = false;
        wakeLoopRef.current = () => {};
        clearTimeout(resizeTimer);
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('resize', onResize);
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('wheel', onWheel);
        canvas.removeEventListener('touchstart', onTouchStart);
        canvas.removeEventListener('touchmove', onTouchMove);
        canvas.removeEventListener('touchend', onTouchEnd);
        canvas.removeEventListener('webglcontextlost', onContextLost);
        controls.removeEventListener('start', cancelFocus);
        controls.removeEventListener('change', wakeLoop);
        controls.dispose();
        dynamicDisposablesRef.current.forEach((d) => d.dispose());
        dynamicDisposablesRef.current = [];
        badgeTexCacheRef.current.forEach((tex) => tex.dispose());
        badgeTexCacheRef.current.clear();
        domeMatRef.current = null;
        domeTexRef.current?.dispose();
        domeTexRef.current = null;
        surveyPlaneRef.current = null;
        surveyMatRef.current = null;
        surveyReticleRef.current = null;
        surveyReticleMatRef.current = null;
        surveyTexCacheRef.current.forEach((tex) => tex.dispose());
        surveyTexCacheRef.current.clear();
        staticDisposables.forEach((d) => d.dispose());
        renderer?.dispose();
      };
    } catch {
      renderer?.dispose();
      onFallbackRef.current();
    }
  }, []);

  // Active Deep-Sky Object candidate for real DSS2 cutout overlay
  const activeDsoCandidate = React.useMemo(() => {
    if (!showDeepSky || !surveyEnabled) return null;
    const dsoBodies = bodies.filter(
      (b) => (b.category === 'Galaxy' || b.category === 'Nebula' || b.category === 'Cluster') && b.altitudeDeg >= -1,
    );
    if (dsoBodies.length === 0) return null;

    if (selectedKey?.startsWith('body:')) {
      const selId = selectedKey.slice(5);
      const selDso = dsoBodies.find((b) => b.id === selId);
      if (selDso) {
        const sep = angularSeparationDeg(selDso.altitudeDeg, selDso.azimuthDeg, cameraTelemetry.alt, cameraTelemetry.az);
        if (cameraTelemetry.fov <= 48 || sep < 28) {
          return selDso;
        }
      }
    }

    if (cameraTelemetry.fov > 46) return null;
    let best: CelestialBodyState | null = null;
    let bestSep = 16;
    for (const dso of dsoBodies) {
      const sep = angularSeparationDeg(dso.altitudeDeg, dso.azimuthDeg, cameraTelemetry.alt, cameraTelemetry.az);
      if (sep < bestSep) {
        bestSep = sep;
        best = dso;
      }
    }
    return best;
  }, [bodies, selectedKey, showDeepSky, surveyEnabled, cameraTelemetry.alt, cameraTelemetry.az, cameraTelemetry.fov]);

  // Stream & project feathered DSS2 telescope cutout onto the 3D Sky Dome when zoomed in (camera FOV <= 46°)
  useEffect(() => {
    const plane = surveyPlaneRef.current;
    const mat = surveyMatRef.current;
    const reticle = surveyReticleRef.current;
    const retMat = surveyReticleMatRef.current;
    if (!plane || !mat || !reticle || !retMat) return;

    const shouldDisplay = Boolean(activeDsoCandidate && surveyEnabled && cameraTelemetry.fov <= 46);
    if (!activeDsoCandidate || !shouldDisplay) {
      surveyActiveUrlRef.current = null;
      plane.visible = false;
      reticle.visible = false;
      mat.opacity = 0;
      retMat.opacity = 0;
      setSurveyTileStatus((prev) => (prev.state === 'idle' ? prev : { label: '', state: 'idle' }));
      wakeLoopRef.current();
      return;
    }

    const dso = activeDsoCandidate;
    const raDeg = ((dso.raHours * 15) % 360 + 360) % 360;
    const decDeg = Math.max(-89.9, Math.min(89.9, dso.decDeg));
    const spanDeg = getDsoCutoutSpanDeg(dso);
    const url = `/api/sky-cutout?ra=${raDeg.toFixed(4)}&dec=${decDeg.toFixed(4)}&fov=${spanDeg.toFixed(2)}&survey=dss2`;
    surveyActiveUrlRef.current = url;

    altAzToVec3(dso.altitudeDeg, dso.azimuthDeg, SKY_R - 0.95, plane.position);
    plane.lookAt(0, 0, 0);
    // Project a crisp visible telescopic field (~5.8° to ~7.5° angular patch on dome)
    const visualSpanDeg = Math.max(5.2, Math.min(8.2, spanDeg * 2.4 + 3.2));
    const patchSize = 2 * (SKY_R - 0.95) * Math.tan(THREE.MathUtils.degToRad(visualSpanDeg) / 2);
    plane.scale.set(patchSize, patchSize, 1);

    const zoomStrength = THREE.MathUtils.clamp((48 - cameraTelemetry.fov) / 14, 0.25, 0.95);
    const applyReadyTexture = (tex: THREE.CanvasTexture) => {
      mat.map = tex;
      mat.opacity = zoomStrength;
      mat.needsUpdate = true;
      retMat.opacity = Math.min(0.65, zoomStrength * 0.65);
      plane.visible = true;
      reticle.visible = true;
      wakeLoopRef.current();
    };

    const cached = surveyTexCacheRef.current.get(url);
    if (cached) {
      applyReadyTexture(cached);
      setSurveyTileStatus({ label: `${dso.name.split(' (')[0]} (${spanDeg.toFixed(1)}° DSS2)`, state: 'ready' });
      return;
    }

    const controller = new AbortController();
    setSurveyTileStatus({ label: dso.name.split(' (')[0], state: 'loading' });

    loadFeatheredSurveyTexture(url, controller.signal)
      .then((tex) => {
        if (controller.signal.aborted) {
          tex.dispose();
          return;
        }
        const cache = surveyTexCacheRef.current;
        if (cache.size >= 10) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey) {
            cache.get(oldestKey)?.dispose();
            cache.delete(oldestKey);
          }
        }
        cache.set(url, tex);
        if (surveyActiveUrlRef.current === url) {
          applyReadyTexture(tex);
          setSurveyTileStatus({ label: `${dso.name.split(' (')[0]} (${spanDeg.toFixed(1)}° DSS2)`, state: 'ready' });
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (surveyActiveUrlRef.current === url) {
          plane.visible = false;
          reticle.visible = false;
          setSurveyTileStatus({ label: dso.name.split(' (')[0], state: 'error' });
        }
      });

    return () => {
      controller.abort();
    };
  }, [activeDsoCandidate, surveyEnabled, cameraTelemetry.fov]);

  // Swap sky dome texture only when twilight band changes (never tears down WebGL on time scrubs)
  useEffect(() => {
    const mat = domeMatRef.current;
    if (!mat) return;
    const nextTex = createSkyDomeTexture(sunAltitudeDeg);
    nextTex.anisotropy = domeMaxAnisoRef.current;
    const prevTex = domeTexRef.current;
    mat.map = nextTex;
    mat.needsUpdate = true;
    domeTexRef.current = nextTex;
    if (prevTex && prevTex !== nextTex) prevTex.dispose();
    wakeLoopRef.current();
  }, [twilightBand]);

  const reticleSizePx = Math.max(22, Math.min(280, Math.round((eqMetrics.trueFovDeg / Math.max(15, cameraTelemetry.fov)) * 420)));

  return (
    <div className="relative h-[330px] sm:h-[500px] w-full overflow-hidden rounded-xl border border-white/10 bg-[#02040c]">
      <div ref={containerRef} className="h-full w-full touch-none cursor-grab active:cursor-grabbing" />

      {/* Precision Eyepiece / Binocular True FOV Circle Reticle Overlay */}
      {showFovReticle && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div
            className="relative rounded-full border border-emerald-400/75 shadow-[0_0_16px_rgba(16,185,129,0.22)] flex items-center justify-center transition-[width,height] duration-150"
            style={{ width: reticleSizePx, height: reticleSizePx }}
          >
            <div className="h-2 w-2 rounded-full border border-emerald-300/80" />
            <div className="absolute -bottom-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-[#040817]/92 px-2 py-0.5 font-mono text-[10px] text-emerald-300 border border-emerald-400/35 tabular-nums">
              {eqMetrics.magnification}× · {eqMetrics.trueFovDeg}° FOV
            </div>
          </div>
        </div>
      )}

      {/* Crisp Top-Left 3D Look Telemetry HUD */}
      <div className="pointer-events-none absolute top-3 left-3 rounded-lg border border-white/12 bg-[#050a1e]/88 px-3 py-1.5 font-mono text-[11px] text-slate-200 tabular-nums">
        {arEnabled ? 'AR Compass Live' : '3D Sky View'} · Az {cameraTelemetry.az}° · Alt {cameraTelemetry.alt}° · FOV {cameraTelemetry.fov}°
      </div>

      {/* Top-Right Deep-Sky DSS2 Survey Projection Controls (zero backdrop-blur) */}
      {showDeepSky && (
        <div className="absolute top-3 right-3 z-10 flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-1.5">
            {activeDsoCandidate && cameraTelemetry.fov > 46 && surveyEnabled && (
              <button
                type="button"
                onClick={() => {
                  const clampedAlt = Math.max(-10, Math.min(86, activeDsoCandidate.altitudeDeg));
                  focusCamDirRef.current = altAzToVec3(clampedAlt, activeDsoCandidate.azimuthDeg, 1, new THREE.Vector3()).multiplyScalar(-1);
                  desiredFovRef.current = 30;
                  wakeLoopRef.current();
                }}
                className="rounded-lg border border-fuchsia-400/50 bg-[#050a1e]/92 px-2.5 py-1 text-[10.5px] font-semibold text-fuchsia-200 hover:bg-fuchsia-500/20 shadow-lg"
                title="Zoom into the 3D Sky Dome to overlay a real DSS2 survey photograph"
              >
                Zoom to DSS2 · {activeDsoCandidate.name.split(' (')[0]}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSurveyEnabled((v) => !v)}
              className={`rounded-lg border px-2.5 py-1 font-mono text-[10.5px] transition shadow-lg ${
                surveyEnabled
                  ? 'border-purple-400/50 bg-[#050a1e]/90 text-purple-200 hover:bg-purple-500/20'
                  : 'border-white/15 bg-[#050a1e]/85 text-slate-400 hover:text-slate-200'
              }`}
              title="Automatically overlay real CDS DSS2 all-sky cutouts when zoomed into deep-sky objects"
            >
              DSS2 Tiles: {surveyEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
          {surveyEnabled && surveyTileStatus.state !== 'idle' && (
            <div className="pointer-events-none rounded-md border border-purple-400/35 bg-[#050a1e]/90 px-2 py-0.5 font-mono text-[10px] text-purple-200">
              {surveyTileStatus.state === 'loading'
                ? `Streaming DSS2: ${surveyTileStatus.label}…`
                : surveyTileStatus.state === 'ready'
                  ? `DSS2 Projection · ${surveyTileStatus.label}`
                  : `DSS2 Unavailable: ${surveyTileStatus.label}`}
            </div>
          )}
        </div>
      )}

      {/* Bottom-Left Time & Control Hint */}
      <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg border border-white/12 bg-[#050a1e]/88 px-3 py-1.5 font-mono text-[10px] sm:text-[11px] text-slate-300 tabular-nums">
        {obsTimeLabel} · Sun Alt {sunAltitudeDeg}° ·{' '}
        {arEnabled ? 'Move device to sweep sky' : 'Drag to Look Up/Around · +/− or Ctrl+Scroll to Zoom'}
      </div>

      {/* Hover Tooltip */}
      {hovered && (
        <div
          className="pointer-events-none absolute z-20 w-56 rounded-xl border border-sky-400/45 bg-[#060c22]/94 p-2.5 text-xs shadow-xl"
          style={{ left: hovered.screenX, top: hovered.screenY }}
        >
          <p className="font-semibold text-white truncate">{hovered.title}</p>
          <p className="text-[11px] text-slate-300 truncate">{hovered.subtitle}</p>
          <p className="mt-1 font-mono text-[10px] text-sky-300 tabular-nums">
            Alt {hovered.altDeg}° · Az {hovered.azDeg}°
          </p>
          <p className="mt-0.5 text-[10px] text-emerald-300 truncate">{hovered.optics}</p>
        </div>
      )}
    </div>
  );
};
