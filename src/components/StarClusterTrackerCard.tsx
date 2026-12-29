// src/components/StarClusterTrackerCard.tsx
// Dedicated tracker for Open & Globular Star Clusters with live upper-meridian transit countdown timers.
import React, { useEffect, useMemo, useState } from 'react';
import { Check, Compass, Crosshair, Search, Sparkles, Timer, X } from 'lucide-react';
import type { ObserverLocation } from '../lib/astronomy.ts';
import type { ObservationRecord } from '../types/skytrace.ts';
import {
  azToCompassShort,
  computeClusterTransitMetrics,
  extractObservedClusterIds,
  formatCountdownHms,
  formatCountdownMmSs,
  STAR_CLUSTER_CATALOG,
  type ClusterTransitMetrics,
} from '../lib/starClusters.ts';
import { emitFieldSync, FIELD_HYDRATED_EVENT, MESSIER_STORAGE_KEY } from '../lib/fieldSync.ts';

interface StarClusterTrackerCardProps {
  location: ObserverLocation;
  observations?: ObservationRecord[];
  selectedClusterId?: string | null;
  onFocusCluster?: (cluster: ClusterTransitMetrics) => void;
  actionLabel?: string;
}

type ClusterFilter = 'all' | 'open' | 'globular' | 'up-now';
type ClusterSort = 'transit' | 'altitude' | 'magnitude';

const EXTENDED_CLUSTER_CHECKED_KEY = 'skytrace_cluster_checked_v1';
const SIDEREAL_DAY_MS = 86164.0905 * 1000;

function readIdsFromStorage(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export const StarClusterTrackerCard: React.FC<StarClusterTrackerCardProps> = ({
  location,
  observations = [],
  selectedClusterId = null,
  onFocusCluster,
  actionLabel = 'Focus 3D',
}) => {
  const [filter, setFilter] = useState<ClusterFilter>('all');
  const [sortBy, setSortBy] = useState<ClusterSort>('transit');
  const [searchQuery, setSearchQuery] = useState('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [messierManualIds, setMessierManualIds] = useState<string[]>(() =>
    readIdsFromStorage(MESSIER_STORAGE_KEY),
  );
  const [extraManualIds, setExtraManualIds] = useState<string[]>(() =>
    readIdsFromStorage(EXTENDED_CLUSTER_CHECKED_KEY),
  );

  // 1-second live tick for transit countdown timers
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Sync manual completion state if MessierTrackerCard or cloud sync modifies localStorage
  useEffect(() => {
    const onHydrated = () => {
      setMessierManualIds(readIdsFromStorage(MESSIER_STORAGE_KEY));
      setExtraManualIds(readIdsFromStorage(EXTENDED_CLUSTER_CHECKED_KEY));
    };
    window.addEventListener(FIELD_HYDRATED_EVENT, onHydrated);
    return () => window.removeEventListener(FIELD_HYDRATED_EVENT, onHydrated);
  }, []);

  // Recompute astronomical coordinates & transit predictions every 30s or on location change
  const sampleBucket = Math.floor(nowMs / 30_000);
  const metricsSnapshot = useMemo(() => {
    const sampleTime = new Date(sampleBucket * 30_000);
    return {
      computedAtMs: sampleTime.getTime(),
      rows: computeClusterTransitMetrics(sampleTime, location),
    };
  }, [sampleBucket, location]);

  const loggedIds = useMemo(() => extractObservedClusterIds(observations), [observations]);

  const observedSet = useMemo(() => {
    const set = new Set<string>(loggedIds);
    for (const id of messierManualIds) set.add(id);
    for (const id of extraManualIds) set.add(id);
    return set;
  }, [loggedIds, messierManualIds, extraManualIds]);

  const toggleManualObserved = (clusterId: string) => {
    if (loggedIds.has(clusterId)) return;
    if (/^m\d+$/.test(clusterId)) {
      setMessierManualIds((prev) => {
        const next = prev.includes(clusterId) ? prev.filter((x) => x !== clusterId) : [...prev, clusterId];
        try {
          window.localStorage.setItem(MESSIER_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        emitFieldSync({ messierCheckedIds: next });
        return next;
      });
    } else {
      setExtraManualIds((prev) => {
        const next = prev.includes(clusterId) ? prev.filter((x) => x !== clusterId) : [...prev, clusterId];
        try {
          window.localStorage.setItem(EXTENDED_CLUSTER_CHECKED_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    }
  };

  // Summary counts & next overall meridian transit
  const summary = useMemo(() => {
    const rows = metricsSnapshot.rows;
    let openTotal = 0;
    let openUp = 0;
    let globularTotal = 0;
    let globularUp = 0;
    let observedTotal = 0;
    let nextTransitRow: ClusterTransitMetrics | null = null;
    let bestEtaMs = Infinity;

    for (const row of rows) {
      if (row.entry.clusterClass === 'Open') {
        openTotal += 1;
        if (row.altitudeDeg >= 10) openUp += 1;
      } else {
        globularTotal += 1;
        if (row.altitudeDeg >= 10) globularUp += 1;
      }
      if (observedSet.has(row.entry.id)) observedTotal += 1;

      if (row.transitState === 'transiting') {
        const absDelta = Math.abs(row.windowDeltaSec * 1000);
        if (bestEtaMs > -1e9 + absDelta) {
          bestEtaMs = -1e9 + absDelta;
          nextTransitRow = row;
        }
      } else if (row.nextTransitMs !== null) {
        let eta = row.nextTransitMs - nowMs;
        if (eta < 0) eta += SIDEREAL_DAY_MS;
        if (eta < bestEtaMs) {
          bestEtaMs = eta;
          nextTransitRow = row;
        }
      }
    }

    return {
      total: rows.length,
      openTotal,
      openUp,
      globularTotal,
      globularUp,
      observedTotal,
      nextTransitRow,
    };
  }, [metricsSnapshot.rows, observedSet, nowMs]);

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = metricsSnapshot.rows.filter((row) => {
      if (filter === 'open' && row.entry.clusterClass !== 'Open') return false;
      if (filter === 'globular' && row.entry.clusterClass !== 'Globular') return false;
      if (filter === 'up-now' && row.altitudeDeg <= 5) return false;
      if (!q) return true;
      return (
        row.entry.name.toLowerCase().includes(q) ||
        row.entry.designation.toLowerCase().includes(q) ||
        row.entry.ngc.toLowerCase().includes(q) ||
        row.entry.constellation.toLowerCase().includes(q) ||
        row.entry.clusterClass.toLowerCase().includes(q)
      );
    });

    return filtered.sort((a, b) => {
      if (sortBy === 'altitude') {
        return b.altitudeDeg - a.altitudeDeg;
      }
      if (sortBy === 'magnitude') {
        return a.entry.magnitude - b.entry.magnitude;
      }
      // Sort by soonest upper meridian transit (transiting now first, then upcoming, never-rises last)
      const rank = (m: ClusterTransitMetrics) => {
        if (m.transitState === 'never-rises' || m.nextTransitMs === null) return 9e15;
        if (m.transitState === 'transiting') {
          return -1e12 + Math.abs(m.windowDeltaSec);
        }
        let eta = m.nextTransitMs - nowMs;
        if (eta < 0) eta += SIDEREAL_DAY_MS;
        return eta;
      };
      return rank(a) - rank(b);
    });
  }, [metricsSnapshot.rows, filter, sortBy, searchQuery, nowMs]);

  const renderLiveCountdown = (m: ClusterTransitMetrics) => {
    if (m.transitState === 'never-rises' || m.nextTransitMs === null) {
      return {
        primary: 'Below Horizon',
        secondary: `Peak ${m.peakAltDeg}° at ${Math.round(location.latitude)}° lat`,
        tone: 'text-slate-500',
        isLivePeak: false,
      };
    }

    if (m.transitState === 'transiting') {
      const exactMeridianMs = metricsSnapshot.computedAtMs - m.windowDeltaSec * 1000;
      const diffSec = Math.round((nowMs - exactMeridianMs) / 1000);
      if (Math.abs(diffSec) <= 600) {
        return {
          primary: diffSec <= 0 ? `T-${formatCountdownMmSs(-diffSec)}` : `T+${formatCountdownMmSs(diffSec)}`,
          secondary: diffSec <= 0 ? `Culminating · Peak ${m.peakAltDeg}°` : `Meridian Peak · ${m.peakAltDeg}°`,
          tone: 'text-amber-300',
          isLivePeak: true,
        };
      }
    }

    let remainingMs = m.nextTransitMs - nowMs;
    if (remainingMs < 0) remainingMs += SIDEREAL_DAY_MS;

    return {
      primary: formatCountdownHms(remainingMs),
      secondary: `Transit ${m.transitLocalLabel} · Peak ${m.peakAltDeg}°`,
      tone: m.isUpNow ? 'text-sky-300' : 'text-slate-300',
      isLivePeak: false,
    };
  };

  const featuredTransit = summary.nextTransitRow;
  const featuredCountdown = featuredTransit ? renderLiveCountdown(featuredTransit) : null;

  return (
    <section className="sky-panel rounded-2xl p-4 sm:p-5 space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Timer className="h-4 w-4 text-sky-400 shrink-0" />
            <h2 className="font-display text-base sm:text-lg font-semibold text-white">
              Open &amp; Globular Star Cluster Tracker
            </h2>
          </div>
          <p className="font-mono text-[11px] text-slate-400 tabular-nums">
            {STAR_CLUSTER_CATALOG.length} cataloged clusters · Live meridian transit countdowns for {location.city}
          </p>
        </div>

        {/* Category Filter Tabs (Interactive) */}
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-slate-950/85 p-1 text-xs">
          {(
            [
              { id: 'all', label: `All (${summary.total})` },
              { id: 'open', label: `Open (${summary.openTotal})` },
              { id: 'globular', label: `Globular (${summary.globularTotal})` },
              { id: 'up-now', label: 'Up Now' },
            ] as Array<{ id: ClusterFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[30px] rounded-lg px-2.5 py-1 font-medium whitespace-nowrap transition-colors ${
                filter === tab.id ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Telemetry Summary Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-white/10 bg-slate-950/75 px-3.5 py-3 flex items-center justify-between gap-2 lg:col-span-2">
          <div className="min-w-0">
            <span className="text-[11px] text-slate-400 block">Next Meridian Transit</span>
            {featuredTransit && featuredCountdown ? (
              <>
                <span className="font-display text-sm font-semibold text-white block truncate mt-0.5">
                  {featuredTransit.entry.designation} · {featuredTransit.entry.name.split(' (')[0]}
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums block truncate">
                  {featuredTransit.entry.clusterClass} · {featuredTransit.entry.constellation} · {featuredCountdown.secondary}
                </span>
              </>
            ) : (
              <span className="text-xs text-slate-400">Calculating transit window…</span>
            )}
          </div>
          {featuredTransit && featuredCountdown && (
            <div className="text-right shrink-0 space-y-1">
              <div className={`font-mono text-base sm:text-lg font-bold tabular-nums ${featuredCountdown.tone}`}>
                {featuredCountdown.primary}
              </div>
              {onFocusCluster && (
                <button
                  type="button"
                  onClick={() => onFocusCluster(featuredTransit)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300 hover:text-sky-200"
                >
                  <Crosshair className="h-3 w-3" />
                  <span>{actionLabel}</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/10 bg-slate-950/75 px-3.5 py-3">
          <span className="text-[11px] text-slate-400 block">Open Clusters (≥10° Alt)</span>
          <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-lg font-bold text-cyan-300">{summary.openUp}</span>
            <span className="text-xs text-slate-400">/ {summary.openTotal} visible</span>
          </div>
          <span className="text-[11px] text-slate-400 block mt-0.5">Loose young stellar associations</span>
        </div>

        <div className="rounded-xl border border-white/10 bg-slate-950/75 px-3.5 py-3">
          <span className="text-[11px] text-slate-400 block">Globular Clusters (≥10° Alt)</span>
          <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-lg font-bold text-amber-300">{summary.globularUp}</span>
            <span className="text-xs text-slate-400">/ {summary.globularTotal} visible</span>
          </div>
          <span className="font-mono text-[11px] text-emerald-300 tabular-nums block mt-0.5">
            {summary.observedTotal} observed logged
          </span>
        </div>
      </div>

      {/* Search & Sort Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-[210px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter clusters (Pleiades, M13, Omega Centauri, NGC 869, Hercules...)"
            className="w-full rounded-xl border border-white/15 bg-slate-950/80 py-1.5 pl-8 pr-8 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear cluster search"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-2 text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-slate-950/80 p-1 text-[11px]">
          <span className="px-2 text-slate-400">Sort:</span>
          {(
            [
              { id: 'transit', label: 'Next Transit' },
              { id: 'altitude', label: 'Altitude' },
              { id: 'magnitude', label: 'Brightness' },
            ] as Array<{ id: ClusterSort; label: string }>
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSortBy(s.id)}
              className={`rounded-lg px-2.5 py-1 font-medium whitespace-nowrap transition-colors ${
                sortBy === s.id ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable 2-Column Cluster Tracking Grid */}
      {filteredAndSorted.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
          No open or globular clusters match the active filter above.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 max-h-[470px] overflow-y-auto pr-1">
          {filteredAndSorted.map((m) => {
            const countdown = renderLiveCountdown(m);
            const isSelected = selectedClusterId === m.entry.id;
            const isObserved = observedSet.has(m.entry.id);
            const isExpanded = expandedId === m.entry.id;
            const peakPositive = Math.max(1, m.peakAltDeg);
            const altRatio = m.altitudeDeg > 0 ? Math.min(100, Math.round((m.altitudeDeg / peakPositive) * 100)) : 0;

            return (
              <div
                key={m.entry.id}
                className={`rounded-xl border p-3.5 transition-colors space-y-2.5 ${
                  isSelected
                    ? 'border-sky-400/60 bg-sky-500/10'
                    : countdown.isLivePeak
                      ? 'border-amber-400/45 bg-slate-950/85'
                      : 'border-white/10 bg-slate-950/65 hover:border-white/25'
                }`}
              >
                {/* Top Row: Designation & Name + Live Transit Countdown */}
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : m.entry.id)}
                    className="min-w-0 text-left flex-1 focus:outline-none"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          m.entry.clusterClass === 'Open' ? 'bg-cyan-400' : 'bg-amber-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="font-mono text-[11px] font-semibold text-slate-300 shrink-0">
                        {m.entry.designation}
                      </span>
                      <span className="font-display text-sm font-semibold text-white truncate">
                        {m.entry.name.replace(/\s*\(M\d+\)$/i, '')}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400 truncate">
                      {m.entry.clusterClass} Cluster · {m.entry.constellation} · Mag {m.entry.magnitude} · {m.entry.angularSize}
                    </p>
                  </button>

                  <div className="text-right shrink-0">
                    <div className={`font-mono text-sm sm:text-base font-bold tabular-nums leading-tight ${countdown.tone}`}>
                      {countdown.primary}
                    </div>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums block">
                      {countdown.secondary}
                    </span>
                  </div>
                </div>

                {/* Live Horizon-to-Meridian Arc Meter */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between font-mono text-[10.5px] tabular-nums">
                    <span className={m.isUpNow ? 'text-emerald-300' : 'text-slate-500'}>
                      {m.phaseLabel} · Alt {m.altitudeDeg}° · {m.azimuthDeg}° {azToCompassShort(m.azimuthDeg)}
                    </span>
                    <span className="text-slate-400">
                      {m.isCircumpolar ? 'Circumpolar' : `${m.entry.distanceLabel}`}
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full transition-[width] duration-300 ${
                        countdown.isLivePeak
                          ? 'bg-amber-400'
                          : m.entry.clusterClass === 'Open'
                            ? 'bg-cyan-400'
                            : 'bg-sky-400'
                      }`}
                      style={{ width: `${altRatio}%` }}
                    />
                  </div>
                </div>

                {isExpanded && (
                  <p className="text-[11px] text-slate-300 leading-relaxed border-t border-white/10 pt-2">
                    {m.entry.ngc} · {m.entry.summary}
                  </p>
                )}

                {/* Action Row */}
                <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => toggleManualObserved(m.entry.id)}
                    disabled={loggedIds.has(m.entry.id)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-medium transition-colors ${
                      isObserved
                        ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <Check className="h-3 w-3" />
                    <span>{loggedIds.has(m.entry.id) ? 'Logged' : isObserved ? 'Observed' : 'Mark Observed'}</span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : m.entry.id)}
                      className="text-slate-400 hover:text-slate-200"
                    >
                      {isExpanded ? 'Hide info' : 'Details'}
                    </button>
                    {onFocusCluster && (
                      <button
                        type="button"
                        onClick={() => onFocusCluster(m)}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 font-medium text-sky-100 hover:bg-sky-500/25"
                      >
                        <Compass className="h-3 w-3" />
                        <span>{actionLabel}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Footer Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-cyan-400" aria-hidden="true" />
            <span>Open Cluster ({summary.openTotal})</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-400" aria-hidden="true" />
            <span>Globular Cluster ({summary.globularTotal})</span>
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-slate-400">
          <Sparkles className="h-3 w-3 text-sky-400" />
          <span>Upper meridian transit occurs when object reaches peak altitude due North/South</span>
        </span>
      </div>
    </section>
  );
};
