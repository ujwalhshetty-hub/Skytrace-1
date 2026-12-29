// src/lib/starClusters.ts
// Unified catalog & real astronomical upper-meridian transit calculations
// for Open Star Clusters and Globular Star Clusters across Messier & Extended NGC catalogs.
import * as Astronomy from 'astronomy-engine';
import { MESSIER_110_CATALOG } from './messierCatalog.ts';
import { EXTENDED_DEEP_SKY_CATALOG } from './extendedCatalog.ts';
import type { ObserverLocation } from './astronomy.ts';
import type { ObservationRecord } from '../types/skytrace.ts';

export type ClusterClass = 'Open' | 'Globular';

export interface StarClusterEntry {
  id: string;
  designation: string;
  ngc: string;
  name: string;
  clusterClass: ClusterClass;
  objectType: string;
  raHours: number;
  decDeg: number;
  magnitude: number;
  angularSize: string;
  constellation: string;
  distanceLabel: string;
  summary: string;
}

export type ClusterTransitState = 'transiting' | 'upcoming-up' | 'upcoming-below' | 'never-rises';

export interface ClusterTransitMetrics {
  entry: StarClusterEntry;
  altitudeDeg: number;
  azimuthDeg: number;
  peakAltDeg: number;
  hourAngleHours: number;
  isCircumpolar: boolean;
  isUpNow: boolean;
  phaseLabel: 'Rising E' | 'Near Meridian' | 'Setting W' | 'Below Horizon';
  transitState: ClusterTransitState;
  nextTransitMs: number | null;
  transitLocalLabel: string;
  windowDeltaSec: number; // < 0 before culmination, >= 0 after culmination when transiting
}

const SIDEREAL_TO_SOLAR = 0.9972695663; // 23h 56m 04.09s / 24h
const TRANSIT_WINDOW_HOURS = 0.1667; // ±10 minutes around upper meridian

function classifyCluster(category: string, objectType: string): ClusterClass | null {
  if (category !== 'Cluster') return null;
  if (/globular/i.test(objectType)) return 'Globular';
  if (/open/i.test(objectType)) return 'Open';
  return null;
}

export const STAR_CLUSTER_CATALOG: StarClusterEntry[] = (() => {
  const seenIds = new Set<string>();
  const items: StarClusterEntry[] = [];

  for (const m of MESSIER_110_CATALOG) {
    const cls = classifyCluster(m.category, m.objectType);
    if (!cls || seenIds.has(m.id)) continue;
    seenIds.add(m.id);
    items.push({
      id: m.id,
      designation: `M${m.mNum}`,
      ngc: m.ngc,
      name: m.name,
      clusterClass: cls,
      objectType: m.objectType,
      raHours: m.raHours,
      decDeg: m.decDeg,
      magnitude: m.magnitude,
      angularSize: m.angularSize,
      constellation: m.constellation,
      distanceLabel: m.distanceLabel,
      summary: m.summary,
    });
  }

  for (const e of EXTENDED_DEEP_SKY_CATALOG) {
    const cls = classifyCluster(e.category, e.objectType);
    if (!cls || seenIds.has(e.id)) continue;
    seenIds.add(e.id);
    items.push({
      id: e.id,
      designation: e.ngc,
      ngc: e.ngc,
      name: e.name,
      clusterClass: cls,
      objectType: e.objectType,
      raHours: e.raHours,
      decDeg: e.decDeg,
      magnitude: e.magnitude,
      angularSize: e.angularSize,
      constellation: e.constellation,
      distanceLabel: e.distanceLabel,
      summary: e.summary,
    });
  }

  return items;
})();

export function azToCompassShort(azDeg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((azDeg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

export function formatCountdownHms(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatCountdownMmSs(absSec: number): string {
  const total = Math.max(0, Math.round(absSec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function extractObservedClusterIds(observations: ObservationRecord[]): Set<string> {
  const set = new Set<string>();
  if (!observations.length) return set;

  for (const o of observations) {
    const blob = `${o.title} ${o.objectName} ${o.identifiedObjects.map((i) => i.name).join(' ')}`;
    const upper = blob.toUpperCase();
    const lower = blob.toLowerCase();

    const mMatches = upper.match(/\bM\s?([1-9]|[1-9][0-9]|10[0-9]|110)\b/g);
    if (mMatches) {
      for (const m of mMatches) {
        set.add(`m${m.replace(/[^0-9]/g, '')}`);
      }
    }

    const ngcMatches = upper.match(/\bNGC\s?([0-9]{1,4})\b/g);
    if (ngcMatches) {
      for (const n of ngcMatches) {
        const digits = n.replace(/[^0-9]/g, '');
        set.add(`ngc${digits}`);
      }
    }

    for (const c of STAR_CLUSTER_CATALOG) {
      if (lower.includes(c.name.toLowerCase()) || upper.includes(c.ngc.toUpperCase())) {
        set.add(c.id);
      }
    }
  }
  return set;
}

export function computeClusterTransitMetrics(
  date: Date,
  location: ObserverLocation,
): ClusterTransitMetrics[] {
  const nowMs = date.getTime();
  const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
  const lstHours = ((Astronomy.SiderealTime(date) + location.longitude / 15) % 24 + 24) % 24;

  return STAR_CLUSTER_CATALOG.map((entry) => {
    const hor = Astronomy.Horizon(date, observer, entry.raHours, entry.decDeg, 'normal');
    const altitudeDeg = Math.round(hor.altitude * 10) / 10;
    const azimuthDeg = Math.round(hor.azimuth * 10) / 10;
    const peakAltDeg = Math.round((90 - Math.abs(location.latitude - entry.decDeg)) * 10) / 10;

    const rawHa = ((lstHours - entry.raHours) % 24 + 24) % 24;
    const hourAngleHours = rawHa > 12 ? rawHa - 24 : rawHa;

    const isCircumpolar =
      location.latitude >= 0
        ? entry.decDeg > 90 - location.latitude
        : entry.decDeg < -90 - location.latitude;

    const isUpNow = altitudeDeg > 0;
    const neverRises = peakAltDeg <= 0;

    let hoursToNextSidereal = ((entry.raHours - lstHours) % 24 + 24) % 24;
    if (hoursToNextSidereal < 1e-4) hoursToNextSidereal = 24;
    const nextTransitMs = neverRises
      ? null
      : nowMs + hoursToNextSidereal * SIDEREAL_TO_SOLAR * 3600_000;

    const transitLocalLabel =
      nextTransitMs === null
        ? 'Never rises'
        : new Date(nextTransitMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const inTransitWindow = !neverRises && Math.abs(hourAngleHours) <= TRANSIT_WINDOW_HOURS;
    const transitState: ClusterTransitState = neverRises
      ? 'never-rises'
      : inTransitWindow
        ? 'transiting'
        : isUpNow
          ? 'upcoming-up'
          : 'upcoming-below';

    const phaseLabel: ClusterTransitMetrics['phaseLabel'] = !isUpNow
      ? 'Below Horizon'
      : inTransitWindow
        ? 'Near Meridian'
        : hourAngleHours < 0
          ? 'Rising E'
          : 'Setting W';

    return {
      entry,
      altitudeDeg,
      azimuthDeg,
      peakAltDeg,
      hourAngleHours,
      isCircumpolar,
      isUpNow,
      phaseLabel,
      transitState,
      nextTransitMs,
      transitLocalLabel,
      windowDeltaSec: Math.round(hourAngleHours * SIDEREAL_TO_SOLAR * 3600),
    };
  });
}
