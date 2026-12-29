// src/components/MessierTrackerCard.tsx
// Interactive Messier 110 completion matrix synced with logged observations,
// plus CSV/JSON observation logbook export helpers.
import React, { useEffect, useMemo, useState } from 'react';
import * as Astronomy from 'astronomy-engine';
import { Check, Compass, Download } from 'lucide-react';
import { MESSIER_110_CATALOG, type MessierEntry } from '../lib/messierCatalog.ts';
import type { ObserverLocation } from '../lib/astronomy.ts';
import type { ObservationRecord } from '../types/skytrace.ts';
import { downloadBlob } from '../lib/astroCardRenderer.ts';
import { emitFieldSync, FIELD_HYDRATED_EVENT, MESSIER_STORAGE_KEY } from '../lib/fieldSync.ts';

interface MessierTrackerCardProps {
  observations: ObservationRecord[];
  location: ObserverLocation;
  onInspectTarget?: (id: string) => void;
}

type TrackerFilter = 'all' | 'logged' | 'remaining' | 'up-now';

function extractMessierIdsFromText(text: string): string[] {
  const matches = text.toUpperCase().match(/\bM\s?([1-9]|[1-9][0-9]|10[0-9]|110)\b/g);
  if (!matches) return [];
  return matches.map((m) => `m${m.replace(/[^0-9]/g, '')}`);
}

function csvEscape(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  // Neutralize spreadsheet formula prefixes
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function exportObservationsCsv(observations: ObservationRecord[]): void {
  const header = [
    'Observed At (UTC)',
    'Title',
    'Object',
    'Category',
    'Location',
    'Cloud Cover (%)',
    'Moon Phase',
    'Moon Illumination (%)',
    'Equipment',
    'Exposure',
    'Notes',
  ];
  const rows = observations.map((o) => [
    o.observedAt,
    o.title,
    o.objectName,
    o.objectCategory,
    o.hideExactLocation ? 'Hidden' : o.locationName ?? '',
    o.cloudCoverPct ?? '',
    o.moonPhase ?? '',
    o.moonIlluminationPct ?? '',
    o.equipment ?? '',
    o.exposureSettings ?? '',
    o.notes ?? '',
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `skytrace-logbook-${new Date().toISOString().slice(0, 10)}.csv`);
}

export function exportObservationsJson(observations: ObservationRecord[]): void {
  const cleaned = observations.map((o) => ({
    observedAt: o.observedAt,
    title: o.title,
    objectName: o.objectName,
    objectCategory: o.objectCategory,
    locationName: o.hideExactLocation ? null : o.locationName,
    latitude: o.hideExactLocation ? null : o.latitude,
    longitude: o.hideExactLocation ? null : o.longitude,
    weatherSummary: o.weatherSummary,
    cloudCoverPct: o.cloudCoverPct,
    moonPhase: o.moonPhase,
    moonIlluminationPct: o.moonIlluminationPct,
    equipment: o.equipment,
    exposureSettings: o.exposureSettings,
    notes: o.notes,
    identifiedObjects: o.identifiedObjects,
  }));
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), count: cleaned.length, observations: cleaned }, null, 2)], {
    type: 'application/json',
  });
  downloadBlob(blob, `skytrace-logbook-${new Date().toISOString().slice(0, 10)}.json`);
}

export const MessierTrackerCard: React.FC<MessierTrackerCardProps> = ({
  observations,
  location,
  onInspectTarget,
}) => {
  const [filter, setFilter] = useState<TrackerFilter>('all');
  const [selected, setSelected] = useState<MessierEntry | null>(null);
  const readStoredManual = (): string[] => {
    try {
      const raw = window.localStorage.getItem(MESSIER_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };
  const [manualIds, setManualIds] = useState<string[]>(readStoredManual);

  useEffect(() => {
    const onHydrated = () => setManualIds(readStoredManual());
    window.addEventListener(FIELD_HYDRATED_EVENT, onHydrated);
    return () => window.removeEventListener(FIELD_HYDRATED_EVENT, onHydrated);
  }, []);

  const loggedIds = useMemo(() => {
    const set = new Set<string>();
    for (const o of observations) {
      const blob = `${o.title} ${o.objectName} ${o.identifiedObjects.map((i) => i.name).join(' ')}`;
      for (const id of extractMessierIdsFromText(blob)) set.add(id);
      const lower = blob.toLowerCase();
      for (const m of MESSIER_110_CATALOG) {
        if (m.name.length >= 5 && lower.includes(m.name.toLowerCase())) {
          set.add(m.id);
        }
      }
    }
    return set;
  }, [observations]);

  const manualSet = useMemo(() => new Set(manualIds), [manualIds]);

  const upNowMap = useMemo(() => {
    const map = new Map<string, number>();
    const now = new Date();
    const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
    for (const m of MESSIER_110_CATALOG) {
      const hor = Astronomy.Horizon(now, observer, m.raHours, m.decDeg, 'normal');
      map.set(m.id, Math.round(hor.altitude));
    }
    return map;
  }, [location.latitude, location.longitude, location.elevation]);

  const toggleManual = (id: string) => {
    setManualIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        window.localStorage.setItem(MESSIER_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      emitFieldSync({ messierCheckedIds: next });
      return next;
    });
  };

  const completedCount = MESSIER_110_CATALOG.filter((m) => loggedIds.has(m.id) || manualSet.has(m.id)).length;
  const pct = Math.round((completedCount / MESSIER_110_CATALOG.length) * 100);

  return (
    <section className="sky-panel rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-sm sm:text-base font-semibold text-white">
            Messier 110 Catalog Tracker
          </h2>
          <p className="mt-0.5 font-mono text-xs text-slate-400 tabular-nums">
            {completedCount} / 110 observed ({pct}%) · Auto-synced with your saved logbook
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-slate-950/80 p-1 text-xs">
          {(
            [
              ['all', 'All'],
              ['up-now', 'Up Now'],
              ['logged', 'Observed'],
              ['remaining', 'Remaining'],
            ] as Array<[TrackerFilter, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`min-h-[30px] rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                filter === id ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
        <div className="h-full bg-sky-400 transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </div>

      {/* 110-cell matrix */}
      <div className="grid grid-cols-10 sm:grid-cols-11 md:grid-cols-[repeat(22,minmax(0,1fr))] gap-1">
        {MESSIER_110_CATALOG.map((m) => {
          const isLogged = loggedIds.has(m.id);
          const isDone = isLogged || manualSet.has(m.id);
          const alt = upNowMap.get(m.id) ?? -90;
          const isUp = alt >= 10;
          const dimmed =
            (filter === 'logged' && !isDone) ||
            (filter === 'remaining' && isDone) ||
            (filter === 'up-now' && !isUp);
          const isSel = selected?.id === m.id;
          return (
            <button
              key={m.id}
              type="button"
              title={`M${m.mNum} ${m.name} (${m.category}) · mag ${m.magnitude} · Alt ${alt}°${isDone ? ' · Observed' : ''}`}
              onClick={() => setSelected(m)}
              className={`flex h-7 items-center justify-center rounded font-mono text-[10px] tabular-nums border transition-opacity ${
                dimmed ? 'opacity-20' : 'opacity-100'
              } ${
                isSel
                  ? 'border-white ring-1 ring-white/60'
                  : isDone
                    ? 'border-emerald-400/55 bg-emerald-500/25 text-emerald-100'
                    : isUp
                      ? 'border-sky-400/35 bg-sky-500/10 text-sky-200 hover:bg-sky-500/25'
                      : 'border-white/10 bg-slate-950/60 text-slate-400 hover:border-white/25'
              }`}
            >
              {m.mNum}
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs">
          <div className="space-y-0.5">
            <p className="font-semibold text-white">
              M{selected.mNum} — {selected.name}
            </p>
            <p className="font-mono text-[11px] text-slate-400 tabular-nums">
              {selected.category} · {selected.constellation} · mag {selected.magnitude} · Alt {upNowMap.get(selected.id) ?? 0}°
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!loggedIds.has(selected.id) && (
              <button
                type="button"
                onClick={() => toggleManual(selected.id)}
                className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-400/45 bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-100 hover:bg-emerald-500/25"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{manualSet.has(selected.id) ? 'Marked Observed' : 'Mark Observed'}</span>
              </button>
            )}
            {onInspectTarget && (
              <button
                type="button"
                onClick={() => onInspectTarget(selected.id)}
                className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/15 px-3 py-1 text-xs font-medium text-sky-100 hover:bg-sky-500/25"
              >
                <Compass className="h-3.5 w-3.5" />
                <span>Locate in Sky Explorer</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-[11px] text-slate-400">
        <span>Green = observed · Blue = currently ≥ 10° altitude · Click any tile to inspect or check off</span>
        {observations.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => exportObservationsCsv(observations)}
              className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
            >
              <Download className="h-3 w-3" />
              <span>Export CSV</span>
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => exportObservationsJson(observations)}
              className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
            >
              <Download className="h-3 w-3" />
              <span>Export JSON</span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
