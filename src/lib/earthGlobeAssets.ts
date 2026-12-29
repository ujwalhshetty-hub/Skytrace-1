// src/lib/earthGlobeAssets.ts
// High-resolution NASA Blue Marble / Black Marble texture loading,
// real astronomical subsolar direction, and razor-sharp vector coastline/border geometry.
import * as THREE from 'three';
import * as Astronomy from 'astronomy-engine';
import { feature, mesh } from 'topojson-client';
import countries50m from 'world-atlas/countries-50m.json';

export const EARTH_ASSET_PATHS = {
  day: '/assets/earth/earth_day.jpg',
  night: '/assets/earth/earth_night.png',
  bump: '/assets/earth/earth_bump.jpg',
  water: '/assets/earth/earth_spec.png',
  clouds: '/assets/earth/earth_clouds.png',
  moon: '/assets/earth/moon_1024.jpg',
} as const;

export interface GlobeLabelCity {
  name: string;
  lat: number;
  lon: number;
  minZoom?: number; // only show when camera distance < minZoom (smaller = closer)
}

export const MAJOR_GLOBE_LABELS: GlobeLabelCity[] = [
  { name: 'New York', lat: 40.71, lon: -74.01 },
  { name: 'London', lat: 51.51, lon: -0.13 },
  { name: 'Paris', lat: 48.86, lon: 2.35, minZoom: 5.1 },
  { name: 'Cairo', lat: 30.04, lon: 31.24 },
  { name: 'Dubai', lat: 25.2, lon: 55.27 },
  { name: 'Mumbai', lat: 19.08, lon: 72.88 },
  { name: 'New Delhi', lat: 28.61, lon: 77.21, minZoom: 5.0 },
  { name: 'Bengaluru', lat: 12.97, lon: 77.59, minZoom: 4.5 },
  { name: 'Singapore', lat: 1.35, lon: 103.82 },
  { name: 'Beijing', lat: 39.9, lon: 116.41 },
  { name: 'Tokyo', lat: 35.68, lon: 139.65 },
  { name: 'Sydney', lat: -33.87, lon: 151.21 },
  { name: 'Los Angeles', lat: 34.05, lon: -118.24 },
  { name: 'Chicago', lat: 41.88, lon: -87.63, minZoom: 4.8 },
  { name: 'Mexico City', lat: 19.43, lon: -99.13 },
  { name: 'Sao Paulo', lat: -23.55, lon: -46.63 },
  { name: 'Buenos Aires', lat: -34.6, lon: -58.38 },
  { name: 'Cape Town', lat: -33.92, lon: 18.42 },
  { name: 'Nairobi', lat: -1.29, lon: 36.82 },
  { name: 'Lagos', lat: 6.52, lon: 3.38, minZoom: 5.2 },
  { name: 'Moscow', lat: 55.76, lon: 37.62 },
  { name: 'Istanbul', lat: 41.01, lon: 28.98, minZoom: 4.9 },
  { name: 'Rome', lat: 41.9, lon: 12.5, minZoom: 4.6 },
  { name: 'Madrid', lat: 40.42, lon: -3.7, minZoom: 4.6 },
  { name: 'Bangkok', lat: 13.76, lon: 100.5, minZoom: 4.8 },
  { name: 'Seoul', lat: 37.57, lon: 126.98, minZoom: 4.7 },
  { name: 'Jakarta', lat: -6.21, lon: 106.85, minZoom: 4.9 },
  { name: 'Honolulu', lat: 21.31, lon: -157.86 },
  { name: 'Reykjavik', lat: 64.15, lon: -21.94, minZoom: 5.0 },
  { name: 'Toronto', lat: 43.65, lon: -79.38, minZoom: 4.6 },
  { name: 'Lima', lat: -12.05, lon: -77.04, minZoom: 4.8 },
  { name: 'Atacama', lat: -24.63, lon: -70.4, minZoom: 4.4 },
  { name: 'Mauna Kea', lat: 19.82, lon: -155.47, minZoom: 4.4 },
];

export function latLonToVec3Globe(
  lat: number,
  lon: number,
  radius: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const phi = (lon + 180) * (Math.PI / 180);
  const theta = (90 - lat) * (Math.PI / 180);
  return out.set(
    -radius * Math.cos(phi) * Math.sin(theta),
    radius * Math.cos(theta),
    radius * Math.sin(phi) * Math.sin(theta),
  );
}

export function vec3ToLatLonGlobe(vec: THREE.Vector3): { lat: number; lon: number } {
  const n = vec.clone().normalize();
  const lat = 90 - Math.acos(Math.max(-1, Math.min(1, n.y))) * (180 / Math.PI);
  // Invert: x = -cos(phi)*sin(theta), z = sin(phi)*sin(theta)
  let phi = Math.atan2(n.z, -n.x);
  if (phi < 0) phi += Math.PI * 2;
  let lon = phi * (180 / Math.PI) - 180;
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;
  return {
    lat: Math.max(-89.9, Math.min(89.9, Number(lat.toFixed(5)))),
    lon: Number(lon.toFixed(5)),
  };
}

/** Real subsolar unit vector in Earth-fixed sphere coordinates for the given UTC date. */
export function getSubsolarDirection(date = new Date(), out = new THREE.Vector3()): THREE.Vector3 {
  const obs = new Astronomy.Observer(0, 0, 0);
  const sunEq = Astronomy.Equator(Astronomy.Body.Sun, date, obs, false, true);
  const gmstHours = Astronomy.SiderealTime(date);
  let subLon = (sunEq.ra - gmstHours) * 15;
  while (subLon > 180) subLon -= 360;
  while (subLon < -180) subLon += 360;
  const subLat = sunEq.dec;
  return latLonToVec3Globe(subLat, subLon, 1, out).normalize();
}

/** Create razor-sharp WebGL LineSegments for coastlines & international borders on the sphere. */
export function createCountryBordersGeometry(radius = 2.004): {
  coastGeometry: THREE.BufferGeometry;
  borderGeometry: THREE.BufferGeometry;
} {
  const topo = countries50m as unknown as Parameters<typeof feature>[0];
  const countriesObj = (countries50m as unknown as { objects: { countries: Parameters<typeof feature>[1] } }).objects
    .countries;

  const pushMultiLine = (
    lines: number[][][],
    target: number[],
    r: number,
  ) => {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      for (let i = 0; i < line.length - 1; i++) {
        const [lon1, lat1] = line[i];
        const [lon2, lat2] = line[i + 1];
        // Skip antimeridian wrap jumps
        if (Math.abs(lon2 - lon1) > 120) continue;
        latLonToVec3Globe(lat1, lon1, r, a);
        latLonToVec3Globe(lat2, lon2, r, b);
        target.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
  };

  const borderVerts: number[] = [];
  const internalBorders = mesh(
    topo,
    countriesObj as unknown as Parameters<typeof mesh>[1],
    (a, b) => a !== b,
  );
  if (internalBorders && internalBorders.type === 'MultiLineString') {
    pushMultiLine(internalBorders.coordinates, borderVerts, radius);
  }

  const coastVerts: number[] = [];
  const outerCoasts = mesh(
    topo,
    countriesObj as unknown as Parameters<typeof mesh>[1],
    (a, b) => a === b,
  );
  if (outerCoasts && outerCoasts.type === 'MultiLineString') {
    pushMultiLine(outerCoasts.coordinates, coastVerts, radius);
  }

  const borderGeometry = new THREE.BufferGeometry();
  borderGeometry.setAttribute('position', new THREE.Float32BufferAttribute(borderVerts, 3));

  const coastGeometry = new THREE.BufferGeometry();
  coastGeometry.setAttribute('position', new THREE.Float32BufferAttribute(coastVerts, 3));

  return { coastGeometry, borderGeometry };
}

/** Crisp 1024×512 procedural daytime fallback used instantly before 4K textures finish decoding. */
export function createInstantFallbackEarthTextures(): {
  dayTex: THREE.CanvasTexture;
  nightTex: THREE.DataTexture;
  bumpTex: THREE.DataTexture;
  waterTex: THREE.DataTexture;
  cloudsTex: THREE.DataTexture;
} {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const ocean = ctx.createLinearGradient(0, 0, 0, h);
  ocean.addColorStop(0.0, '#cfe0f0');
  ocean.addColorStop(0.12, '#1d4d82');
  ocean.addColorStop(0.5, '#0b2b5c');
  ocean.addColorStop(0.88, '#1a4a7f');
  ocean.addColorStop(1.0, '#d7e3ee');
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, w, h);

  const topo = countries50m as unknown as Parameters<typeof feature>[0];
  const countriesObj = (countries50m as unknown as { objects: { countries: Parameters<typeof feature>[1] } }).objects
    .countries;
  const geo = feature(topo, countriesObj);

  const landPath = new Path2D();
  const traceRing = (ring: number[][]) => {
    for (let i = 0; i < ring.length; i++) {
      const [lon, lat] = ring[i];
      const px = ((lon + 180) / 360) * w;
      const py = ((90 - lat) / 180) * h;
      if (i === 0) landPath.moveTo(px, py);
      else landPath.lineTo(px, py);
    }
    landPath.closePath();
  };
  if ('features' in geo) {
    for (const f of geo.features) {
      const g = f.geometry as { type: string; coordinates: unknown };
      if (!g) continue;
      if (g.type === 'Polygon') {
        for (const r of g.coordinates as number[][][]) traceRing(r);
      } else if (g.type === 'MultiPolygon') {
        for (const poly of g.coordinates as number[][][][]) {
          for (const r of poly) traceRing(r);
        }
      }
    }
  }

  const landGrad = ctx.createLinearGradient(0, 0, 0, h);
  landGrad.addColorStop(0.0, '#eef4f8');
  landGrad.addColorStop(0.14, '#7a8a78');
  landGrad.addColorStop(0.28, '#385c36');
  landGrad.addColorStop(0.37, '#9e8860');
  landGrad.addColorStop(0.5, '#2b542c');
  landGrad.addColorStop(0.66, '#7f724f');
  landGrad.addColorStop(0.84, '#4e624c');
  landGrad.addColorStop(1.0, '#edf2f7');
  ctx.fillStyle = landGrad;
  ctx.fill(landPath);

  const dayTex = new THREE.CanvasTexture(c);
  dayTex.colorSpace = THREE.SRGBColorSpace;

  const makeSolid = (r: number, g: number, b: number) => {
    const tex = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
    tex.needsUpdate = true;
    return tex;
  };

  return {
    dayTex,
    nightTex: makeSolid(0, 0, 0),
    bumpTex: makeSolid(128, 128, 128),
    waterTex: makeSolid(0, 0, 0),
    cloudsTex: makeSolid(0, 0, 0),
  };
}
