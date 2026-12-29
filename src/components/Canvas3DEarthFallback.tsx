// src/components/Canvas3DEarthFallback.tsx
// Interactive 3D-projected spherical Earth & cosmic intro renderer using pure 2D Canvas.
// Activates seamlessly with zero errors when browser/device WebGL is unavailable or lost.

import React, { useEffect, useRef } from 'react';
import { feature } from 'topojson-client';
import countries50m from 'world-atlas/countries-50m.json';
import { WORLD_CITIES_INDEX } from '../lib/worldCities.ts';

interface LandPoly3D {
  coords: Float32Array; // [x0, y0, z0, x1, y1, z1, ...]
  count: number;
  cx: number;
  cy: number;
  cz: number;
}

let cachedLandPolys: LandPoly3D[] | null = null;
let cachedCities: Float32Array | null = null;

function llToUnit(latDeg: number, lonDeg: number): [number, number, number] {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const cl = Math.cos(lat);
  return [cl * Math.sin(lon), Math.sin(lat), cl * Math.cos(lon)];
}

function getCachedEarthVectors() {
  if (cachedLandPolys && cachedCities) {
    return { landPolys: cachedLandPolys, cities: cachedCities };
  }

  const topo = countries50m as unknown as Parameters<typeof feature>[0];
  const countriesObj = (countries50m as unknown as { objects: { countries: Parameters<typeof feature>[1] } }).objects
    .countries;
  const geo = feature(topo, countriesObj);

  const polys: LandPoly3D[] = [];
  const pushRing = (ring: number[][]) => {
    if (ring.length < 4) return;
    const step = ring.length > 60 ? 3 : ring.length > 18 ? 2 : 1;
    const pts: number[] = [];
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (let i = 0; i < ring.length; i += step) {
      const [lon, lat] = ring[i];
      const [ux, uy, uz] = llToUnit(lat, lon);
      pts.push(ux, uy, uz);
      sx += ux;
      sy += uy;
      sz += uz;
    }
    const count = pts.length / 3;
    if (count >= 3) {
      const len = Math.hypot(sx, sy, sz) || 1;
      polys.push({
        coords: new Float32Array(pts),
        count,
        cx: sx / len,
        cy: sy / len,
        cz: sz / len,
      });
    }
  };

  if ('features' in geo) {
    for (const f of geo.features) {
      const g = f.geometry as { type: string; coordinates: unknown };
      if (!g) continue;
      if (g.type === 'Polygon') {
        for (const r of g.coordinates as number[][][]) pushRing(r);
      } else if (g.type === 'MultiPolygon') {
        for (const poly of g.coordinates as number[][][][]) {
          for (const r of poly) pushRing(r);
        }
      }
    }
  }

  const cityArr = new Float32Array(WORLD_CITIES_INDEX.length * 3);
  for (let i = 0; i < WORLD_CITIES_INDEX.length; i++) {
    const [ux, uy, uz] = llToUnit(WORLD_CITIES_INDEX[i].latitude, WORLD_CITIES_INDEX[i].longitude);
    cityArr[i * 3] = ux;
    cityArr[i * 3 + 1] = uy;
    cityArr[i * 3 + 2] = uz;
  }

  cachedLandPolys = polys;
  cachedCities = cityArr;
  return { landPolys: cachedLandPolys, cities: cachedCities };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

export interface Canvas3DEarthFallbackProps {
  phaseRef: React.MutableRefObject<{
    stage: 'intro' | 'transforming' | 'globe' | 'diving';
    transformStartedAt: number;
    introFinished: boolean;
  }>;
  targetLatLonRef: React.MutableRefObject<{ lat: number; lon: number; hasTarget: boolean }>;
  emblemRef: React.RefObject<HTMLDivElement | null>;
  progressBarRef: React.RefObject<HTMLDivElement | null>;
  onPhaseSync: (next: 'intro' | 'transforming' | 'globe' | 'diving') => void;
  onIntroComplete: () => void;
  onDiveCompleteRef: React.MutableRefObject<{ active: boolean; startedAt: number; onComplete?: () => void }>;
}

const INTRO_DURATION_SEC = 7.4;
const TRANSFORM_DURATION_SEC = 1.15;

export const Canvas3DEarthFallback: React.FC<Canvas3DEarthFallbackProps> = ({
  phaseRef,
  targetLatLonRef,
  emblemRef,
  progressBarRef,
  onPhaseSync,
  onIntroComplete,
  onDiveCompleteRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onPhaseSyncRef = useRef(onPhaseSync);
  onPhaseSyncRef.current = onPhaseSync;
  const onIntroCompleteRef = useRef(onIntroComplete);
  onIntroCompleteRef.current = onIntroComplete;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { landPolys, cities } = getCachedEarthVectors();

    // Load photorealistic Moon asset for upper-right orbital sky
    const moonImg = new Image();
    let moonImgLoaded = false;
    moonImg.onload = () => {
      moonImgLoaded = true;
    };
    moonImg.src = '/assets/planets/moon.jpg';

    // Camera spherical orientation (facing Mediterranean / Nile / Levant / Middle East orbital twilight arc)
    let yaw = -(34 * Math.PI) / 180;
    let pitch = 0.42;
    let userZoom = 1.0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let userInteracted = false;
    let lastTargetKey = '';

    const onDown = (e: PointerEvent) => {
      if (phaseRef.current.stage !== 'globe') return;
      dragging = true;
      userInteracted = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture?.(e.pointerId);
    };

    const onMove = (e: PointerEvent) => {
      if (!dragging || phaseRef.current.stage !== 'globe') return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      yaw += dx * 0.0065;
      pitch = Math.max(-1.2, Math.min(1.2, pitch + dy * 0.0055));
    };

    const onUp = (e: PointerEvent) => {
      dragging = false;
      try {
        canvas.releasePointerCapture?.(e.pointerId);
      } catch {
        // ignore
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (phaseRef.current.stage !== 'globe') return;
      e.preventDefault();
      userZoom = Math.max(0.75, Math.min(2.1, userZoom - e.deltaY * 0.001));
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const introStartMs = performance.now();
    let lastFrameMs = introStartMs;
    let frameId = 0;
    let disposed = false;

    const render = (nowMs: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const pw = Math.round(w * dpr);
      const ph = Math.round(h * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }

      const st = phaseRef.current.stage;

      if (targetLatLonRef.current.hasTarget) {
        const key = `${targetLatLonRef.current.lat.toFixed(4)},${targetLatLonRef.current.lon.toFixed(4)}`;
        if (key !== lastTargetKey) {
          lastTargetKey = key;
          userInteracted = false;
        }
        if (!userInteracted || st === 'diving') {
          const targetYaw = -(targetLatLonRef.current.lon * Math.PI) / 180;
          const targetPitch = (targetLatLonRef.current.lat * Math.PI) / 180;
          let dYaw = targetYaw - yaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          yaw += dYaw * Math.min(1, 5.5 * dt);
          pitch += (targetPitch - pitch) * Math.min(1, 5.5 * dt);
        }
      } else if (st === 'globe' && !userInteracted && !dragging) {
        yaw += 0.12 * dt;
      }

      // Compute Earth radius, vertical center, & spiral galaxy opacity
      const baseGlobeR = Math.min(w * 0.28, h * 0.34) * userZoom;
      const horizonR = Math.max(w, h) * 0.72;
      const introStartCy = h + horizonR * 0.52; // Curved Earth horizon already clearly visible in bottom ~48% from frame 1
      const introEndCy = h + horizonR * 0.42;

      let earthCx = w * 0.5;
      let earthCy = h * 0.48;
      let earthR = baseGlobeR;
      let galaxyAlpha = 0;

      if (st === 'intro') {
        const t = (nowMs - introStartMs) / 1000;
        if (progressBarRef.current) {
          progressBarRef.current.style.transform = `scaleX(${Math.min(1, t / INTRO_DURATION_SEC).toFixed(4)})`;
        }
        // Galaxy shines brightly immediately at t=0 above the curved Earth horizon, then gently yields to the emblem & pull-back
        galaxyAlpha = (0.78 + 0.22 * smoothstep(0.0, 0.8, t)) * (1 - smoothstep(3.8, 6.2, t));
        const horizonLift = smoothstep(0.2, 5.6, t);
        earthR = horizonR * (0.86 + 0.14 * horizonLift);
        earthCy = introStartCy + (introEndCy - introStartCy) * horizonLift;
        yaw += 0.1 * dt;

        if (emblemRef.current) {
          const lIn = smoothstep(2.4, 3.6, t);
          const lOut = 1 - smoothstep(6.5, 7.25, t);
          emblemRef.current.style.opacity = (lIn * lOut).toFixed(4);
          emblemRef.current.style.transform = `translate3d(0,0,0) scale(${(0.93 + lIn * 0.07).toFixed(4)})`;
        }

        if (t >= INTRO_DURATION_SEC && !phaseRef.current.introFinished) {
          phaseRef.current.introFinished = true;
          phaseRef.current.stage = 'transforming';
          phaseRef.current.transformStartedAt = nowMs;
          onPhaseSyncRef.current('transforming');
        }
      } else if (st === 'transforming') {
        if (emblemRef.current) {
          emblemRef.current.style.opacity = Math.max(
            0,
            1 - (nowMs - phaseRef.current.transformStartedAt) / 380,
          ).toFixed(4);
        }
        const p = Math.min(1, (nowMs - phaseRef.current.transformStartedAt) / (TRANSFORM_DURATION_SEC * 1000));
        const ease = easeOutCubic(p);
        earthR = horizonR + (baseGlobeR - horizonR) * ease;
        earthCy = introEndCy + (h * 0.48 - introEndCy) * ease;

        if (p >= 1) {
          phaseRef.current.stage = 'globe';
          onPhaseSyncRef.current('globe');
          onIntroCompleteRef.current();
        }
      } else if (st === 'diving' || onDiveCompleteRef.current.active) {
        const elapsed = Math.min(1, (nowMs - onDiveCompleteRef.current.startedAt) / 1100);
        const ease = elapsed < 0.5 ? 4 * elapsed * elapsed * elapsed : 1 - Math.pow(-2 * elapsed + 2, 3) / 2;
        earthR = baseGlobeR * (1 + ease * 2.8);
        earthCy = h * 0.48 + ease * h * 0.35;
        if (elapsed >= 1) {
          onDiveCompleteRef.current.active = false;
          const cb = onDiveCompleteRef.current.onComplete;
          onDiveCompleteRef.current.onComplete = undefined;
          if (cb) cb();
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // 1. Deep Cosmic Sky + Subtle Milky Way Band + Sparse Faint Distant Pinpoint Stars
      ctx.fillStyle = '#010308';
      ctx.fillRect(0, 0, w, h);

      const bandGrad = ctx.createLinearGradient(0, h * 0.08, w, h * 0.88);
      bandGrad.addColorStop(0, 'rgba(30, 58, 138, 0.03)');
      bandGrad.addColorStop(0.42, 'rgba(67, 56, 202, 0.14)');
      bandGrad.addColorStop(0.56, 'rgba(56, 189, 248, 0.10)');
      bandGrad.addColorStop(1, 'rgba(1, 3, 8, 0)');
      ctx.fillStyle = bandGrad;
      ctx.fillRect(0, 0, w, h);

      for (let i = 0; i < 120; i++) {
        const sx = ((i * 7919 + 13) % 10000) / 10000 * w;
        const sy = ((i * 6271 + 29) % 10000) / 10000 * h;
        const b = 0.16 + ((i * 1997) % 100) / 280;
        ctx.fillStyle =
          i % 7 === 0
            ? `rgba(147,197,253,${b.toFixed(2)})`
            : i % 11 === 0
              ? `rgba(253,230,138,${b.toFixed(2)})`
              : `rgba(226,232,240,${b.toFixed(2)})`;
        const sz = i % 29 === 0 ? 1.1 : 0.65;
        ctx.fillRect(sx, sy, sz, sz);
      }

      // Subtle periodic shooting star in deep space
      if (st === 'globe' || st === 'transforming') {
        const meteorCycle = (nowMs / 1000) % 11.5;
        if (meteorCycle < 1.3) {
          const p = meteorCycle / 1.3;
          const mx0 = w * 0.18 + p * w * 0.14;
          const my0 = h * 0.16 + p * h * 0.08;
          const alpha = Math.sin(p * Math.PI) * 0.72;
          const mg = ctx.createLinearGradient(mx0 - 38, my0 - 21, mx0, my0);
          mg.addColorStop(0, 'rgba(147,197,253,0)');
          mg.addColorStop(1, `rgba(224,242,254,${alpha.toFixed(2)})`);
          ctx.strokeStyle = mg;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(mx0 - 38, my0 - 21);
          ctx.lineTo(mx0, my0);
          ctx.stroke();
        }
      }

      // 1b. Photorealistic Full Moon floating in upper-right cosmic sky (matches Earth reference video)
      if (st === 'globe' || st === 'transforming') {
        const mx = w * 0.80;
        const my = h * 0.21;
        const mr = Math.max(22, Math.min(w, h) * 0.068);
        const moonHalo = ctx.createRadialGradient(mx, my, mr * 0.65, mx, my, mr * 2.2);
        moonHalo.addColorStop(0, 'rgba(219, 234, 254, 0.34)');
        moonHalo.addColorStop(0.55, 'rgba(147, 197, 253, 0.10)');
        moonHalo.addColorStop(1, 'rgba(1, 3, 8, 0)');
        ctx.fillStyle = moonHalo;
        ctx.beginPath();
        ctx.arc(mx, my, mr * 2.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.beginPath();
        ctx.arc(mx, my, mr, 0, Math.PI * 2);
        ctx.clip();
        if (moonImgLoaded) {
          ctx.drawImage(moonImg, mx - mr, my - mr, mr * 2, mr * 2);
        } else {
          const mg = ctx.createRadialGradient(mx - mr * 0.28, my - mr * 0.25, mr * 0.1, mx, my, mr);
          mg.addColorStop(0, '#eef2f7');
          mg.addColorStop(0.7, '#9aa4b2');
          mg.addColorStop(1, '#3c4352');
          ctx.fillStyle = mg;
          ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
        }
        // Subtle right-edge terminator shading
        const mShade = ctx.createLinearGradient(mx - mr, my - mr * 0.4, mx + mr, my + mr * 0.5);
        mShade.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
        mShade.addColorStop(0.68, 'rgba(15, 23, 42, 0)');
        mShade.addColorStop(1, 'rgba(2, 6, 18, 0.46)');
        ctx.fillStyle = mShade;
        ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
        ctx.restore();
      }

      // 2. Scene 1 Spiral Galaxy above Earth's curved horizon
      if (galaxyAlpha > 0.01) {
        ctx.save();
        ctx.translate(w * 0.5, h * 0.31);
        ctx.rotate((nowMs * 0.00024) % (Math.PI * 2));
        ctx.scale(1.45, 0.68);
        const gr = Math.min(w, h) * 0.36;
        const galGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, gr);
        galGrad.addColorStop(0, `rgba(255, 240, 204, ${(0.96 * galaxyAlpha).toFixed(3)})`);
        galGrad.addColorStop(0.16, `rgba(96, 165, 250, ${(0.72 * galaxyAlpha).toFixed(3)})`);
        galGrad.addColorStop(0.48, `rgba(139, 92, 246, ${(0.38 * galaxyAlpha).toFixed(3)})`);
        galGrad.addColorStop(1, 'rgba(2, 4, 11, 0)');
        ctx.fillStyle = galGrad;
        ctx.beginPath();
        ctx.arc(0, 0, gr, 0, Math.PI * 2);
        ctx.fill();

        for (let arm = 0; arm < 2; arm++) {
          ctx.beginPath();
          for (let step = 2; step < 48; step++) {
            const frac = step / 48;
            const ang = arm * Math.PI + frac * 4.4;
            const rad = frac * gr * 0.88;
            const px = Math.cos(ang) * rad;
            const py = Math.sin(ang) * rad;
            if (step === 2) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.strokeStyle = `rgba(125, 211, 252, ${(0.36 * galaxyAlpha).toFixed(3)})`;
          ctx.lineWidth = Math.max(5, gr * 0.1);
          ctx.lineCap = 'round';
          ctx.stroke();

          ctx.strokeStyle = `rgba(167, 139, 250, ${(0.22 * galaxyAlpha).toFixed(3)})`;
          ctx.lineWidth = Math.max(10, gr * 0.18);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 3. Orbital Twilight Sunrise 3D Earth (deep midnight-navy, dense golden cities, wispy silver-blue clouds, horizon sunrise)
      if (earthR > 4 && earthCy - earthR < h + 60) {
        // Outer orbital pale Rayleigh sky-blue / indigo horizon glow
        const haloGrad = ctx.createRadialGradient(
          earthCx,
          earthCy,
          earthR * 0.94,
          earthCx,
          earthCy,
          earthR * 1.18,
        );
        haloGrad.addColorStop(0, 'rgba(186, 230, 253, 0.84)');
        haloGrad.addColorStop(0.28, 'rgba(96, 165, 250, 0.44)');
        haloGrad.addColorStop(0.68, 'rgba(37, 99, 235, 0.14)');
        haloGrad.addColorStop(1, 'rgba(2, 4, 11, 0)');
        ctx.fillStyle = haloGrad;
        ctx.beginPath();
        ctx.arc(earthCx, earthCy, earthR * 1.18, 0, Math.PI * 2);
        ctx.fill();

        // Orbital Sunrise Starburst Flare peeking over upper curved horizon
        if (st !== 'intro') {
          const sunX = earthCx - earthR * 0.28;
          const sunY = earthCy - earthR * 0.96;
          const sunR = earthR * 0.85;
          const sunGrad = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, sunR);
          sunGrad.addColorStop(0, 'rgba(255, 254, 246, 0.98)');
          sunGrad.addColorStop(0.11, 'rgba(254, 242, 200, 0.9)');
          sunGrad.addColorStop(0.25, 'rgba(244, 178, 198, 0.48)');
          sunGrad.addColorStop(0.45, 'rgba(186, 122, 248, 0.22)');
          sunGrad.addColorStop(1, 'rgba(2, 4, 11, 0)');
          ctx.fillStyle = sunGrad;
          ctx.beginPath();
          ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
          ctx.fill();

          // Subtle diffraction starburst rays
          ctx.save();
          ctx.translate(sunX, sunY);
          const rayCount = 22;
          for (let i = 0; i < rayCount; i++) {
            const angle = (i / rayCount) * Math.PI * 2 + (i % 3) * 0.06;
            const isMajor = i % 3 === 0 || i % 5 === 0;
            const len = sunR * (isMajor ? 0.96 : 0.62);
            const wRay = isMajor ? 2.2 : 1.0;
            ctx.save();
            ctx.rotate(angle);
            const rg = ctx.createLinearGradient(0, 0, len, 0);
            rg.addColorStop(0, isMajor ? 'rgba(255, 252, 240, 0.68)' : 'rgba(254, 232, 200, 0.34)');
            rg.addColorStop(0.35, 'rgba(232, 168, 240, 0.16)');
            rg.addColorStop(1, 'rgba(2, 4, 11, 0)');
            ctx.fillStyle = rg;
            ctx.beginPath();
            ctx.moveTo(0, -wRay);
            ctx.lineTo(len, 0);
            ctx.lineTo(0, wRay);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          }
          ctx.restore();
        }

        ctx.save();
        ctx.beginPath();
        ctx.arc(earthCx, earthCy, earthR, 0, Math.PI * 2);
        ctx.clip();

        // Vivid Google-Earth Daylight Sapphire Oceans
        const oceanGrad = ctx.createRadialGradient(
          earthCx - earthR * 0.28,
          earthCy - earthR * 0.34,
          earthR * 0.08,
          earthCx,
          earthCy,
          earthR * 1.15,
        );
        oceanGrad.addColorStop(0, '#2a7ab8');
        oceanGrad.addColorStop(0.32, '#145392');
        oceanGrad.addColorStop(0.68, '#0b3266');
        oceanGrad.addColorStop(1, '#06193b');
        ctx.fillStyle = oceanGrad;
        ctx.fillRect(earthCx - earthR, earthCy - earthR, earthR * 2, earthR * 2);

        const cy = Math.cos(yaw);
        const sy = Math.sin(yaw);
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);

        // Projected 3D continents with sunlit natural olive/emerald tone & turquoise coastal shelf
        const landGrad = ctx.createLinearGradient(
          earthCx - earthR * 0.4,
          earthCy - earthR * 0.85,
          earthCx + earthR * 0.4,
          earthCy + earthR * 0.85,
        );
        landGrad.addColorStop(0, '#dce7ef');
        landGrad.addColorStop(0.18, '#557d4d');
        landGrad.addColorStop(0.45, '#7c8b55');
        landGrad.addColorStop(0.62, '#a89267');
        landGrad.addColorStop(0.84, '#4e7147');
        landGrad.addColorStop(1, '#dce7ef');
        ctx.fillStyle = landGrad;
        ctx.strokeStyle = 'rgba(103, 232, 249, 0.32)';
        ctx.lineWidth = Math.max(0.85, earthR * 0.005);

        for (let pIdx = 0; pIdx < landPolys.length; pIdx++) {
          const poly = landPolys[pIdx];
          const czRot = poly.cy * sp + (poly.cx * sy + poly.cz * cy) * cp;
          if (czRot < -0.45) continue;

          const coords = poly.coords;
          const cnt = poly.count;
          let visibleCount = 0;
          ctx.beginPath();
          for (let i = 0; i < cnt; i++) {
            const vx = coords[i * 3];
            const vy = coords[i * 3 + 1];
            const vz = coords[i * 3 + 2];
            const x1 = vx * cy - vz * sy;
            const z1 = vx * sy + vz * cy;
            const y2 = vy * cp - z1 * sp;
            const z2 = vy * sp + z1 * cp;
            if (z2 > -0.06) visibleCount++;
            let px = x1;
            let py = -y2;
            if (z2 < 0) {
              const norm = Math.hypot(px, py) || 1;
              px /= norm;
              py /= norm;
            }
            const sx = earthCx + px * earthR;
            const syScreen = earthCy + py * earthR;
            if (i === 0) ctx.moveTo(sx, syScreen);
            else ctx.lineTo(sx, syScreen);
          }
          if (visibleCount >= 2) {
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
        }

        // Subtle urban pins for major cities
        const visibleCityPts: Array<{ x: number; y: number; z: number }> = [];
        for (let i = 0; i < cities.length; i += 3) {
          const vx = cities[i];
          const vy = cities[i + 1];
          const vz = cities[i + 2];
          const x1 = vx * cy - vz * sy;
          const z1 = vx * sy + vz * cy;
          const y2 = vy * cp - z1 * sp;
          const z2 = vy * sp + z1 * cp;
          if (z2 <= 0.05) continue;
          const sx = earthCx + x1 * earthR;
          const syScreen = earthCy - y2 * earthR;
          visibleCityPts.push({ x: sx, y: syScreen, z: z2 });
        }

        for (let i = 0; i < visibleCityPts.length; i++) {
          const pt = visibleCityPts[i];
          const r = Math.max(0.9, earthR * 0.0045) * (0.55 + 0.45 * pt.z);
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255, 250, 224, ${(0.58 * pt.z).toFixed(2)})`;
          ctx.fill();
        }

        // Wispy Translucent Silver-Blue Clouds drifting gently above the night lights
        const cloudShift = (nowMs * 0.00004) % (Math.PI * 2);
        const stormCenters = [
          { lat: 24, lon: 52 + (cloudShift * 180) / Math.PI, r: 0.25 },
          { lat: 42, lon: 18 + (cloudShift * 180) / Math.PI, r: 0.24 },
          { lat: 14, lon: 84 + (cloudShift * 180) / Math.PI, r: 0.2 },
          { lat: 36, lon: -32 + (cloudShift * 180) / Math.PI, r: 0.22 },
        ];
        for (const storm of stormCenters) {
          const [ux, uy, uz] = llToUnit(storm.lat, storm.lon);
          const x1 = ux * cy - uz * sy;
          const z1 = ux * sy + uz * cy;
          const y2 = uy * cp - z1 * sp;
          const z2 = uy * sp + z1 * cp;
          if (z2 <= 0.14) continue;
          const sx = earthCx + x1 * earthR;
          const syScreen = earthCy - y2 * earthR;
          const sr = earthR * storm.r * (0.65 + 0.35 * z2);

          const cGrad = ctx.createRadialGradient(sx, syScreen, sr * 0.06, sx, syScreen, sr);
          cGrad.addColorStop(0, 'rgba(219, 234, 254, 0.18)');
          cGrad.addColorStop(0.32, 'rgba(226, 238, 255, 0.38)');
          cGrad.addColorStop(0.7, 'rgba(191, 219, 254, 0.16)');
          cGrad.addColorStop(1, 'rgba(191, 219, 254, 0)');
          ctx.fillStyle = cGrad;
          ctx.beginPath();
          ctx.arc(sx, syScreen, sr, 0, Math.PI * 2);
          ctx.fill();

          ctx.save();
          ctx.translate(sx, syScreen);
          for (let arm = 0; arm < 2; arm++) {
            ctx.beginPath();
            for (let sStep = 2; sStep < 18; sStep++) {
              const frac = sStep / 18;
              const ang = arm * Math.PI + frac * 3.6 + nowMs * 0.0001;
              const rad = frac * sr * 0.92;
              const px = Math.cos(ang) * rad;
              const py = Math.sin(ang) * rad * (0.62 + 0.38 * z2);
              if (sStep === 2) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.strokeStyle = 'rgba(226, 240, 255, 0.28)';
            ctx.lineWidth = Math.max(2, sr * 0.13);
            ctx.lineCap = 'round';
            ctx.stroke();
          }
          ctx.restore();
        }

        // Cool upper-horizon atmospheric wash + deep twilight lower vignette
        const horizonWash = ctx.createLinearGradient(
          earthCx - earthR * 0.25,
          earthCy - earthR,
          earthCx + earthR * 0.15,
          earthCy + earthR * 0.85,
        );
        horizonWash.addColorStop(0.0, 'rgba(191, 219, 254, 0.26)');
        horizonWash.addColorStop(0.28, 'rgba(59, 130, 246, 0.08)');
        horizonWash.addColorStop(0.65, 'rgba(2, 6, 20, 0.18)');
        horizonWash.addColorStop(1.0, 'rgba(2, 4, 12, 0.56)');
        ctx.fillStyle = horizonWash;
        ctx.fillRect(earthCx - earthR, earthCy - earthR, earthR * 2, earthR * 2);

        // Inner atmospheric sky-blue Rayleigh limb glow
        const innerRim = ctx.createRadialGradient(
          earthCx,
          earthCy,
          earthR * 0.74,
          earthCx,
          earthCy,
          earthR,
        );
        innerRim.addColorStop(0, 'rgba(125, 211, 252, 0)');
        innerRim.addColorStop(0.84, 'rgba(96, 165, 250, 0.28)');
        innerRim.addColorStop(1, 'rgba(219, 234, 254, 0.74)');
        ctx.fillStyle = innerRim;
        ctx.fillRect(earthCx - earthR, earthCy - earthR, earthR * 2, earthR * 2);

        // Selected location beacon on 3D surface
        if (targetLatLonRef.current.hasTarget && st !== 'intro') {
          const [ux, uy, uz] = llToUnit(targetLatLonRef.current.lat, targetLatLonRef.current.lon);
          const x1 = ux * cy - uz * sy;
          const z1 = ux * sy + uz * cy;
          const y2 = uy * cp - z1 * sp;
          const z2 = uy * sp + z1 * cp;
          if (z2 > 0.02) {
            const bx = earthCx + x1 * earthR;
            const by = earthCy - y2 * earthR;
            const pulse = 1 + 0.4 * Math.sin(nowMs * 0.005);
            ctx.beginPath();
            ctx.arc(bx, by, 7 * pulse, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.92)';
            ctx.lineWidth = 1.6;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(bx, by, 3.8, 0, Math.PI * 2);
            ctx.fillStyle = '#38bdf8';
            ctx.fill();
          }
        }

        ctx.restore();
      }

      ctx.restore();
      frameId = requestAnimationFrame(render);
    };

    frameId = requestAnimationFrame(render);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 h-full w-full touch-none cursor-grab active:cursor-grabbing"
    />
  );
};
