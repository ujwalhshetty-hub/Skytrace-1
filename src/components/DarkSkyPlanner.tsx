// src/components/DarkSkyPlanner.tsx
// Clear-sky hourly window scorer (real Open-Meteo hourly forecast + real Sun/Moon
// altitudes via astronomy-engine), Bortle 1-9 sky-quality guide, and on-demand
// 4-direction nearby clear-sky check calling existing /api/weather.
import React, { useEffect, useMemo, useState } from 'react';
import * as Astronomy from 'astronomy-engine';
import { Cloud, Compass, Droplets, Eye, Loader2, Moon, RefreshCw, Sparkles, Wind } from 'lucide-react';
import type { ObserverLocation, WeatherSnapshot } from '../lib/astronomy.ts';
import {
  classifyDewRisk,
  computeDewPointC,
  computeLocalSiderealTime,
  formatHms,
} from '../lib/astroDiagnostics.ts';

interface DarkSkyPlannerProps {
  location: ObserverLocation;
  weather: WeatherSnapshot | null;
  moonIlluminationPct: number;
}

const BORTLE_STORAGE_KEY = 'skytrace_bortle_class';

const BORTLE_GUIDE: Array<{ cls: number; label: string; nelm: string; sqm: string; tip: string }> = [
  { cls: 1, label: 'Excellent Dark Sky', nelm: '7.6–8.0', sqm: '21.9+', tip: 'Faintest galaxies, zodiacal band, airglow visible.' },
  { cls: 2, label: 'Truly Dark Site', nelm: '7.1–7.5', sqm: '21.7', tip: 'Rich Milky Way detail, M33 naked-eye, weak nebulae.' },
  { cls: 3, label: 'Rural Sky', nelm: '6.6–7.0', sqm: '21.4', tip: 'Great for galaxies, reflection nebulae, faint Messier.' },
  { cls: 4, label: 'Rural / Suburban', nelm: '6.1–6.5', sqm: '20.8', tip: 'All Messier objects in a small scope; ideal weekend trip.' },
  { cls: 5, label: 'Suburban Sky', nelm: '5.6–6.0', sqm: '19.8', tip: 'Emission nebulae (stacking), clusters, bright galaxies.' },
  { cls: 6, label: 'Bright Suburban', nelm: '5.1–5.5', sqm: '19.2', tip: 'Open/globular clusters, M42, M31 core, planets, Moon.' },
  { cls: 7, label: 'Suburban / Urban', nelm: '4.6–5.0', sqm: '18.5', tip: 'Bright clusters, double stars, live-stacking bright DSOs.' },
  { cls: 8, label: 'City Sky', nelm: '4.1–4.5', sqm: '18.0', tip: 'Moon, planets, bright stars; narrowband/short stacks.' },
  { cls: 9, label: 'Inner-City Sky', nelm: '≤ 4.0', sqm: '< 17.5', tip: 'Moon, Jupiter, Saturn, Mars, Venus, Pleiades, Orion core.' },
];

interface HourlySlot {
  timeIso: string;
  label: string;
  cloudPct: number;
  cloudLowPct: number;
  cloudMidPct: number;
  cloudHighPct: number;
  humidityPct: number;
  tempC: number;
  dewSpreadC: number;
  moonUp: boolean;
  sunAltDeg: number;
  score: number;
}

interface CompassSpot {
  id: string;
  label: string;
  distanceKm: number;
  lat: number;
  lon: number;
  cloudPct: number | null;
  humidityPct: number | null;
  visibilityKm: number | null;
  tempC: number | null;
  score: number;
}

function offsetLatLon(lat: number, lon: number, bearingDeg: number, distanceKm: number): { lat: number; lon: number } {
  const R = 6371;
  const br = (bearingDeg * Math.PI) / 180;
  const d = distanceKm / R;
  const lat1 = (lat * Math.PI) / 180;
  const lon1 = (lon * Math.PI) / 180;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
  const lon2 = lon1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return {
    lat: Math.max(-89, Math.min(89, (lat2 * 180) / Math.PI)),
    lon: ((((lon2 * 180) / Math.PI) + 540) % 360) - 180,
  };
}

function computeSkyScore(cloudPct: number, humidityPct: number, moonPenalty: number, visibilityKm: number | null): number {
  const cloudScore = Math.max(0, 100 - cloudPct);
  const humidScore = Math.max(0, 100 - Math.max(0, humidityPct - 35) * 1.15);
  const visScore = visibilityKm !== null ? Math.min(100, (visibilityKm / 24) * 100) : 70;
  const raw = cloudScore * 0.56 + humidScore * 0.14 + visScore * 0.1 + (100 - moonPenalty) * 0.2;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

const ObservatoryClockCell: React.FC<{ latitude: number; longitude: number; elevation: number }> = React.memo(
  ({ latitude, longitude, elevation }) => {
    const [clockTick, setClockTick] = useState(() => Date.now());

    useEffect(() => {
      const id = window.setInterval(() => {
        if (!document.hidden) setClockTick(Date.now());
      }, 1000);
      return () => window.clearInterval(id);
    }, []);

    const liveClock = useMemo(() => {
      const now = new Date(clockTick);
      const lst = formatHms(computeLocalSiderealTime(now, longitude));
      const utc = now.toISOString().slice(11, 19);
      const observer = new Astronomy.Observer(latitude, longitude, elevation || 0);
      const sunEq = Astronomy.Equator(Astronomy.Body.Sun, now, observer, true, true);
      const sunHor = Astronomy.Horizon(now, observer, sunEq.ra, sunEq.dec, 'normal');
      const sunAlt = Math.round(sunHor.altitude * 10) / 10;
      const skyPhase =
        sunAlt <= -18
          ? 'Astronomical dark'
          : sunAlt <= -12
            ? 'Astro twilight'
            : sunAlt <= -6
              ? 'Nautical twilight'
              : sunAlt <= 0
                ? 'Civil twilight'
                : 'Daylight';
      return { lst, utc, sunAlt, skyPhase };
    }, [clockTick, latitude, longitude, elevation]);

    return (
      <div className="space-y-0.5">
        <p className="text-[11px] text-slate-400">Observatory Clock</p>
        <p className="font-mono text-white tabular-nums">
          LST <span className="text-sky-300">{liveClock.lst}</span>
          <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
          UTC {liveClock.utc}
        </p>
        <p className="font-mono text-[10.5px] text-slate-400 tabular-nums">
          Sun {liveClock.sunAlt}° · {liveClock.skyPhase}
        </p>
      </div>
    );
  },
);

export const DarkSkyPlanner: React.FC<DarkSkyPlannerProps> = ({ location, weather, moonIlluminationPct }) => {
  const [bortle, setBortle] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(BORTLE_STORAGE_KEY));
      if (Number.isInteger(saved) && saved >= 1 && saved <= 9) return saved;
    } catch {
      // ignore
    }
    return 5;
  });
  const [radiusKm, setRadiusKm] = useState<25 | 50 | 100>(50);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [spots, setSpots] = useState<CompassSpot[] | null>(null);
  const [aurora, setAurora] = useState<{
    live: boolean;
    kp: number | null;
    probabilityPct: number | null;
    neededKp?: number;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/aurora?lat=${location.latitude.toFixed(3)}&lon=${location.longitude.toFixed(3)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) setAurora(data);
      })
      .catch(() => {
        if (!cancelled) setAurora({ live: false, kp: null, probabilityPct: null });
      });
    return () => {
      cancelled = true;
    };
  }, [location.latitude, location.longitude]);

  const jetSeeing = useMemo(() => {
    const kmh = weather?.jetStreamKmh;
    if (typeof kmh !== 'number' || !Number.isFinite(kmh)) return null;
    const rounded = Math.round(kmh);
    if (rounded < 65) return { kmh: rounded, label: 'Excellent (~1–1.5″)', tone: 'text-emerald-300', hint: 'Calm 250 hPa jet stream — prime for planetary & lunar detail.' };
    if (rounded < 105) return { kmh: rounded, label: 'Good (~2″)', tone: 'text-sky-300', hint: 'Steady upper air suitable for deep-sky and moderate magnification.' };
    if (rounded < 145) return { kmh: rounded, label: 'Fair (~3″)', tone: 'text-amber-300', hint: 'Moderate turbulence aloft — fine for widefield & DSO stacking.' };
    return { kmh: rounded, label: 'Poor (>4″)', tone: 'text-rose-300', hint: 'Strong jet stream overhead — stars will shimmer; stick to widefield.' };
  }, [weather?.jetStreamKmh]);

  const dewStats = useMemo(() => {
    if (weather?.temperatureC === null || weather?.temperatureC === undefined || weather?.humidityPct === null || weather?.humidityPct === undefined) {
      return null;
    }
    const dewPointC = computeDewPointC(weather.temperatureC, weather.humidityPct);
    const spreadC = Math.round((weather.temperatureC - dewPointC) * 10) / 10;
    return { dewPointC, spreadC, ...classifyDewRisk(spreadC, weather.temperatureC) };
  }, [weather?.temperatureC, weather?.humidityPct]);

  const bortleInfo = BORTLE_GUIDE[bortle - 1] ?? BORTLE_GUIDE[4];

  const handleChangeBortle = (next: number) => {
    setBortle(next);
    try {
      window.localStorage.setItem(BORTLE_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }
  };

  const hourlySlots = useMemo<HourlySlot[]>(() => {
    if (!weather?.hourly?.length) return [];
    const now = Date.now();
    const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
    const future: HourlySlot[] = [];

    for (const h of weather.hourly) {
      const dt = new Date(h.timeIso);
      if (Number.isNaN(dt.getTime()) || dt.getTime() < now - 30 * 60_000) continue;
      if (future.length >= 24) break;
      const sunEq = Astronomy.Equator(Astronomy.Body.Sun, dt, observer, true, true);
      const sunHor = Astronomy.Horizon(dt, observer, sunEq.ra, sunEq.dec, 'normal');
      const moonEq = Astronomy.Equator(Astronomy.Body.Moon, dt, observer, true, true);
      const moonHor = Astronomy.Horizon(dt, observer, moonEq.ra, moonEq.dec, 'normal');
      const moonUp = moonHor.altitude > 0;
      const moonPenalty = moonUp ? Math.min(90, moonIlluminationPct * Math.min(1, moonHor.altitude / 35) * 0.85) : 0;
      const visKm = typeof h.visibilityMeters === 'number' ? h.visibilityMeters / 1000 : null;
      future.push({
        timeIso: h.timeIso,
        label: h.hourLabel,
        cloudPct: Math.round(h.cloudCoverPct),
        cloudLowPct: Math.round(h.cloudLowPct ?? 0),
        cloudMidPct: Math.round(h.cloudMidPct ?? 0),
        cloudHighPct: Math.round(h.cloudHighPct ?? 0),
        humidityPct: Math.round(h.humidityPct),
        tempC: Math.round(h.tempC),
        dewSpreadC: Math.round((h.tempC - computeDewPointC(h.tempC, h.humidityPct)) * 10) / 10,
        moonUp,
        sunAltDeg: sunHor.altitude,
        score: computeSkyScore(h.cloudCoverPct, h.humidityPct, moonPenalty, visKm),
      });
    }

    const night = future.filter((s) => s.sunAltDeg <= -6);
    return (night.length >= 3 ? night : future).slice(0, 12);
  }, [weather, location.latitude, location.longitude, location.elevation, moonIlluminationPct]);

  const peakSlot = useMemo(() => {
    if (!hourlySlots.length) return null;
    return [...hourlySlots].sort((a, b) => b.score - a.score)[0];
  }, [hourlySlots]);

  const handleScanNearby = async () => {
    setScanning(true);
    setScanError(null);
    const targets = [
      { id: 'here', label: `${location.city || 'Here'} (Current)`, distanceKm: 0, lat: location.latitude, lon: location.longitude },
      { id: 'N', label: `North`, distanceKm: radiusKm, ...offsetLatLon(location.latitude, location.longitude, 0, radiusKm) },
      { id: 'E', label: `East`, distanceKm: radiusKm, ...offsetLatLon(location.latitude, location.longitude, 90, radiusKm) },
      { id: 'S', label: `South`, distanceKm: radiusKm, ...offsetLatLon(location.latitude, location.longitude, 180, radiusKm) },
      { id: 'W', label: `West`, distanceKm: radiusKm, ...offsetLatLon(location.latitude, location.longitude, 270, radiusKm) },
    ];
    try {
      const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
      const now = new Date();
      const moonEq = Astronomy.Equator(Astronomy.Body.Moon, now, observer, true, true);
      const moonHor = Astronomy.Horizon(now, observer, moonEq.ra, moonEq.dec, 'normal');
      const moonPenalty = moonHor.altitude > 0 ? Math.min(80, moonIlluminationPct * 0.7) : 0;

      const results = await Promise.all(
        targets.map(async (t): Promise<CompassSpot> => {
          const res = await fetch(`/api/weather?lat=${t.lat.toFixed(4)}&lon=${t.lon.toFixed(4)}`);
          if (!res.ok) throw new Error('Weather lookup failed.');
          const json = (await res.json()) as {
            live?: boolean;
            current?: {
              cloud_cover?: number;
              relative_humidity_2m?: number;
              visibility?: number;
              temperature_2m?: number;
            };
          };
          const cloud = typeof json.current?.cloud_cover === 'number' ? Math.round(json.current.cloud_cover) : null;
          const hum = typeof json.current?.relative_humidity_2m === 'number' ? Math.round(json.current.relative_humidity_2m) : null;
          const visKm = typeof json.current?.visibility === 'number' ? Math.round((json.current.visibility / 1000) * 10) / 10 : null;
          const tempC = typeof json.current?.temperature_2m === 'number' ? Math.round(json.current.temperature_2m) : null;
          const score = cloud !== null ? computeSkyScore(cloud, hum ?? 60, moonPenalty, visKm) : 0;
          return { ...t, cloudPct: cloud, humidityPct: hum, visibilityKm: visKm, tempC, score };
        }),
      );
      results.sort((a, b) => b.score - a.score);
      setSpots(results);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Unable to scan nearby cloud cover right now.');
    } finally {
      setScanning(false);
    }
  };

  return (
    <section className="sky-panel rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-sm sm:text-base font-semibold text-white">
            <Sparkles className="h-4 w-4 text-sky-300" />
            <span>Dark-Sky &amp; Clear-Window Planner</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            {peakSlot
              ? `Best upcoming window at ${peakSlot.label} · Score ${peakSlot.score}/100 · ${peakSlot.cloudPct}% clouds · ${
                  peakSlot.moonUp ? `Moon up (${moonIlluminationPct}%)` : 'Moon below horizon'
                }`
              : 'Hourly observing clarity combining live cloud cover, humidity, visibility, and Moon altitude'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={radiusKm}
            onChange={(e) => setRadiusKm(Number(e.target.value) as 25 | 50 | 100)}
            aria-label="Nearby scan distance"
            className="min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1 text-xs text-slate-200"
          >
            <option value={25}>25 km radius</option>
            <option value={50}>50 km radius</option>
            <option value={100}>100 km radius</option>
          </select>
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleScanNearby()}
            className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-500/25 disabled:opacity-50 whitespace-nowrap"
          >
            {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Compass className="h-3.5 w-3.5" />}
            <span>{spots ? 'Rescan 4 Directions' : 'Scan Clearer Skies Nearby'}</span>
          </button>
        </div>
      </div>

      {/* Real-time Observatory Atmosphere & Sidereal Clock Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 border-t border-white/10 pt-3 text-xs">
        <ObservatoryClockCell
          latitude={location.latitude}
          longitude={location.longitude}
          elevation={location.elevation || 0}
        />

        <div className="space-y-0.5">
          <p className="flex items-center gap-1 text-[11px] text-slate-400">
            <Droplets className="h-3 w-3 text-cyan-300" />
            <span>Dew Point &amp; Optics Risk</span>
          </p>
          {dewStats ? (
            <>
              <p className="font-mono text-white tabular-nums">
                {dewStats.dewPointC}°C
                <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                ΔT {dewStats.spreadC}°C
                <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                <span
                  className={
                    dewStats.level === 'High' || dewStats.level === 'Frost Risk'
                      ? 'text-amber-300'
                      : dewStats.level === 'Moderate'
                        ? 'text-sky-300'
                        : 'text-emerald-300'
                  }
                >
                  {dewStats.level}
                </span>
              </p>
              <p className="text-[10.5px] text-slate-400">{dewStats.guidance}</p>
            </>
          ) : (
            <p className="text-slate-500">Awaiting live temperature &amp; humidity</p>
          )}
        </div>

        <div className="space-y-0.5">
          <p className="flex items-center gap-1 text-[11px] text-slate-400">
            <Wind className="h-3 w-3 text-sky-300" />
            <span>Surface Wind &amp; Guiding Stability</span>
          </p>
          {weather?.windKmh !== null && weather?.windKmh !== undefined ? (
            <>
              <p className="font-mono text-white tabular-nums">
                {Math.round(weather.windKmh)} km/h
                <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                <span
                  className={
                    weather.windKmh >= 24
                      ? 'text-amber-300'
                      : weather.windKmh >= 14
                        ? 'text-sky-300'
                        : 'text-emerald-300'
                  }
                >
                  {weather.windKmh >= 24 ? 'Gusty / shake' : weather.windKmh >= 14 ? 'Breezy' : 'Calm'}
                </span>
              </p>
              <p className="text-[10.5px] text-slate-400">
                {weather.windKmh >= 24
                  ? 'Use short subs, shelter mount, or prefer widefield/planetary.'
                  : weather.windKmh >= 14
                    ? 'Long focal lengths may need shorter subs or wind shelter.'
                    : 'Steady air for long-exposure tracking and guiding.'}
              </p>
            </>
          ) : (
            <p className="text-slate-500">Awaiting live wind speed</p>
          )}
        </div>

        <div className="space-y-0.5">
          <p className="flex items-center gap-1 text-[11px] text-slate-400">
            <Eye className="h-3 w-3 text-violet-300" />
            <span>Jet Stream &amp; Seeing</span>
          </p>
          {jetSeeing ? (
            <>
              <p className="font-mono text-white tabular-nums">
                {jetSeeing.kmh} km/h
                <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                <span className={jetSeeing.tone}>{jetSeeing.label}</span>
              </p>
              <p className="text-[10.5px] text-slate-400">{jetSeeing.hint}</p>
            </>
          ) : (
            <p className="text-slate-500">Awaiting 250 hPa jet stream data</p>
          )}
        </div>

        <div className="space-y-0.5">
          <p className="flex items-center gap-1 text-[11px] text-slate-400">
            <Sparkles className="h-3 w-3 text-emerald-300" />
            <span>Aurora Forecast (NOAA)</span>
          </p>
          {aurora?.live && aurora.kp !== null ? (
            <>
              <p className="font-mono text-white tabular-nums">
                Kp {aurora.kp.toFixed(1)}
                {aurora.probabilityPct !== null ? (
                  <>
                    <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                    <span>{aurora.probabilityPct}%</span>
                  </>
                ) : null}
                <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                <span
                  className={
                    aurora.kp >= (aurora.neededKp ?? 7) || (aurora.probabilityPct ?? 0) >= 20
                      ? 'text-emerald-300'
                      : aurora.kp >= 5
                        ? 'text-amber-300'
                        : 'text-slate-300'
                  }
                >
                  {aurora.kp >= (aurora.neededKp ?? 7) || (aurora.probabilityPct ?? 0) >= 20
                    ? 'Possible'
                    : aurora.kp >= 5
                      ? 'Storming aloft'
                      : 'Quiet'}
                </span>
              </p>
              <p className="text-[10.5px] text-slate-400">
                Typical threshold at {Math.abs(location.latitude).toFixed(0)}° lat: Kp {aurora.neededKp ?? 7}+
              </p>
            </>
          ) : (
            <p className="text-slate-500">{aurora ? 'NOAA aurora feed unavailable' : 'Checking NOAA OVATION…'}</p>
          )}
        </div>
      </div>

      {/* Hourly Dark-Sky Score Strip */}
      {hourlySlots.length > 0 && (
        <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-12 gap-2 text-center">
          {hourlySlots.map((slot) => {
            const isPeak = peakSlot?.timeIso === slot.timeIso;
            const barColor =
              slot.score >= 75 ? 'bg-emerald-400' : slot.score >= 45 ? 'bg-sky-400' : 'bg-slate-600';
            return (
              <div
                key={slot.timeIso}
                className={`rounded-lg border px-2 py-2 space-y-1.5 ${
                  isPeak ? 'border-emerald-400/50 bg-emerald-500/10' : 'border-white/10 bg-slate-950/60'
                }`}
              >
                <p className="font-mono text-[10px] text-slate-300 tabular-nums">{slot.label}</p>
                <div className="mx-auto h-10 w-2.5 overflow-hidden rounded-full bg-white/10 flex items-end">
                  <div className={`w-full rounded-full ${barColor}`} style={{ height: `${Math.max(8, slot.score)}%` }} />
                </div>
                <p className={`font-mono text-[11px] font-semibold tabular-nums ${isPeak ? 'text-emerald-200' : 'text-white'}`}>
                  {slot.score}
                </p>
                <p className="flex items-center justify-center gap-0.5 font-mono text-[9.5px] text-slate-400 tabular-nums">
                  <Cloud className="h-2.5 w-2.5" />
                  <span>{slot.cloudPct}%</span>
                </p>
                {/* Low / Mid / High cloud deck micro-bars */}
                <div
                  className="mx-auto flex h-1.5 w-full max-w-[44px] gap-0.5"
                  title={`Cloud layers — Low: ${slot.cloudLowPct}% · Mid: ${slot.cloudMidPct}% · High: ${slot.cloudHighPct}% · Dew margin: ${slot.dewSpreadC}°C`}
                >
                  <span className="flex-1 rounded-sm bg-white/10 overflow-hidden">
                    <span className="block h-full bg-slate-400" style={{ width: `${slot.cloudLowPct}%` }} />
                  </span>
                  <span className="flex-1 rounded-sm bg-white/10 overflow-hidden">
                    <span className="block h-full bg-sky-400/75" style={{ width: `${slot.cloudMidPct}%` }} />
                  </span>
                  <span className="flex-1 rounded-sm bg-white/10 overflow-hidden">
                    <span className="block h-full bg-indigo-300/70" style={{ width: `${slot.cloudHighPct}%` }} />
                  </span>
                </div>
                <p className="flex items-center justify-center text-[9px] text-slate-500" title={slot.moonUp ? 'Moon above horizon' : 'Moon down'}>
                  <Moon className={`h-2.5 w-2.5 ${slot.moonUp ? 'text-amber-300/80' : 'text-slate-600'}`} />
                </p>
              </div>
            );
          })}
        </div>
      )}

      {/* Nearby 4-Direction Clear-Sky Comparison */}
      {scanError && <p className="text-xs text-rose-300">{scanError}</p>}
      {spots && (
        <div className="border-t border-white/10 pt-3 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Live cloud-cover comparison ({radiusKm} km from {location.city || 'current site'})</span>
            <button
              type="button"
              onClick={() => void handleScanNearby()}
              className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Refresh</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
            {spots.map((s, idx) => (
              <div
                key={s.id}
                className={`rounded-lg border px-3 py-2 space-y-0.5 ${
                  idx === 0 ? 'border-emerald-400/45 bg-emerald-500/10' : 'border-white/10 bg-slate-950/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white truncate">
                    {s.label}
                    {s.distanceKm > 0 ? ` ${s.distanceKm} km` : ''}
                  </span>
                  <span className={`font-mono text-[11px] font-semibold tabular-nums ${idx === 0 ? 'text-emerald-300' : 'text-slate-300'}`}>
                    {s.score}
                  </span>
                </div>
                <p className="font-mono text-[10.5px] text-slate-400 tabular-nums">
                  {s.cloudPct !== null ? `${s.cloudPct}% cloud` : '--'}
                  {s.humidityPct !== null ? ` · ${s.humidityPct}% RH` : ''}
                  {s.visibilityKm !== null ? ` · ${s.visibilityKm} km vis` : ''}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bortle Light-Pollution Reference */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="bortle-select" className="text-slate-400">
            Your Site Light Pollution:
          </label>
          <select
            id="bortle-select"
            value={bortle}
            onChange={(e) => handleChangeBortle(Number(e.target.value))}
            className="min-h-[34px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1 text-xs text-white"
          >
            {BORTLE_GUIDE.map((b) => (
              <option key={b.cls} value={b.cls}>
                Bortle {b.cls} — {b.label}
              </option>
            ))}
          </select>
        </div>
        <p className="text-[11px] text-slate-300 leading-relaxed">
          <span className="font-mono text-sky-300 tabular-nums">NELM {bortleInfo.nelm} · SQM ~{bortleInfo.sqm}</span>
          <span aria-hidden="true"> · </span>
          <span>{bortleInfo.tip}</span>
        </p>
      </div>
    </section>
  );
};
