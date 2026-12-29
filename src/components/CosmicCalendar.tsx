// src/components/CosmicCalendar.tsx
import React, { useEffect, useMemo, useState } from 'react';
import * as Astronomy from 'astronomy-engine';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Globe,
  List,
  Loader2,
  MapPin,
  Moon,
  Sparkles,
} from 'lucide-react';
import {
  getMoonDetails,
  toLocalDateKey,
  type AstronomicalEventItem,
  type ObserverLocation,
} from '../lib/astronomy.ts';

interface CosmicCalendarProps {
  events: AstronomicalEventItem[];
  location: ObserverLocation;
  initialViewMode?: 'timeline' | 'calendar';
  initialSelectedDateKey?: string | null;
}

interface NasaApodData {
  live: boolean;
  source?: string;
  title?: string;
  date?: string;
  explanation?: string;
  url?: string;
  mediaType?: string;
  media_type?: string;
  copyright?: string;
}

interface NasaNeowsAsteroid {
  id: string;
  name: string;
  closeApproachTime?: string;
  missDistanceLd: number;
  estimatedDiameterM: number;
  relativeVelocityKms: number;
  opticsNote: string;
  minTelescopeZoom: string;
}

interface NasaDonkiAlert {
  id: string;
  type: string;
  time?: string;
  summary: string;
  opticsImpact: string;
}

const MONTHS_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function parseNasaDateTime(raw?: string): Date {
  if (!raw || typeof raw !== 'string') return new Date();
  const s = raw.trim();
  // Handle NASA JPL CAD format: "2026-Dec-13 05:14"
  const jplMatch = s.match(/^(\d{4})-([A-Za-z]{3})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (jplMatch) {
    const yr = Number(jplMatch[1]);
    const mon = MONTHS_MAP[jplMatch[2].toLowerCase()];
    const day = Number(jplMatch[3]);
    const hr = jplMatch[4] ? Number(jplMatch[4]) : 12;
    const min = jplMatch[5] ? Number(jplMatch[5]) : 0;
    if (mon !== undefined && Number.isFinite(yr) && Number.isFinite(day)) {
      return new Date(Date.UTC(yr, mon, day, hr, min, 0));
    }
  }
  // Handle ISO or space-separated YYYY-MM-DD HH:MM
  const isoCandidate = /^\d{4}-\d{2}-\d{2}$/.test(s)
    ? `${s}T12:00:00Z`
    : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)
      ? `${s.replace(' ', 'T')}Z`
      : s;
  const parsed = new Date(isoCandidate);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

export const CosmicCalendar: React.FC<CosmicCalendarProps> = ({
  events,
  location,
  initialViewMode,
  initialSelectedDateKey,
}) => {
  const [viewMode, setViewMode] = useState<'timeline' | 'calendar'>(initialViewMode ?? 'timeline');
  const [category, setCategory] = useState<string>('All');
  const [apod, setApod] = useState<NasaApodData | null>(null);
  const [nasaEvents, setNasaEvents] = useState<AstronomicalEventItem[]>([]);
  const [loadingNasa, setLoadingNasa] = useState<boolean>(true);

  const todayKey = toLocalDateKey(new Date());
  const [selectedDateKey, setSelectedDateKey] = useState<string>(initialSelectedDateKey || todayKey);
  const [monthCursor, setMonthCursor] = useState<Date>(() => {
    if (initialSelectedDateKey && /^\d{4}-\d{2}-\d{2}$/.test(initialSelectedDateKey)) {
      const [y, m] = initialSelectedDateKey.split('-').map(Number);
      return new Date(y, m - 1, 1);
    }
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  useEffect(() => {
    if (initialViewMode) setViewMode(initialViewMode);
  }, [initialViewMode]);

  useEffect(() => {
    if (initialSelectedDateKey && /^\d{4}-\d{2}-\d{2}$/.test(initialSelectedDateKey)) {
      setSelectedDateKey(initialSelectedDateKey);
      const [y, m] = initialSelectedDateKey.split('-').map(Number);
      setMonthCursor(new Date(y, m - 1, 1));
    }
  }, [initialSelectedDateKey]);

  useEffect(() => {
    let active = true;
    setLoadingNasa(true);

    fetch('/api/nasa/apod')
      .then((r) => (r.ok ? r.text() : ''))
      .then((raw) => {
        if (!active || !raw) return;
        const d = JSON.parse(raw) as NasaApodData;
        if (d?.live) setApod(d);
      })
      .catch(() => {
        // non-blocking
      });

    Promise.allSettled([
      fetch('/api/nasa/neows').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/nasa/donki').then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([neoRes, donkiRes]) => {
        if (!active) return;
        const liveItems: AstronomicalEventItem[] = [];

        if (neoRes.status === 'fulfilled' && neoRes.value?.live && Array.isArray(neoRes.value.asteroids)) {
          for (const ast of (neoRes.value.asteroids as NasaNeowsAsteroid[]).slice(0, 4)) {
            const safeDate = parseNasaDateTime(ast.closeApproachTime);
            liveItems.push({
              id: `nasa-neo-${ast.id}`,
              title: `NASA NEO Flyby: ${ast.name}`,
              category: 'Planetary',
              globalUtcIso: safeDate.toISOString(),
              localDateLabel: safeDate.toLocaleDateString([], { month: 'short', day: 'numeric', weekday: 'short' }),
              localTimeLabel: safeDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              localVisibilityLabel: `Miss ${ast.missDistanceLd} LD (~${ast.estimatedDiameterM}m) · ${ast.minTelescopeZoom}`,
              localAltitudeDeg: null,
              observingNotes: `${ast.opticsNote} Velocity: ${ast.relativeVelocityKms} km/s.`,
              summary: `Official ${neoRes.value.source || 'NASA JPL NeoWs'} orbital close-approach record.`,
            });
          }
        }

        if (donkiRes.status === 'fulfilled' && donkiRes.value?.live && Array.isArray(donkiRes.value.alerts)) {
          for (const al of (donkiRes.value.alerts as NasaDonkiAlert[]).slice(0, 2)) {
            const safeDate = parseNasaDateTime(al.time);
            liveItems.push({
              id: `nasa-donki-${al.id}`,
              title: `NASA Space Weather: ${al.type}`,
              category: 'Planetary',
              globalUtcIso: safeDate.toISOString(),
              localDateLabel: safeDate.toLocaleDateString([], { month: 'short', day: 'numeric', weekday: 'short' }),
              localTimeLabel: safeDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              localVisibilityLabel: al.summary,
              localAltitudeDeg: null,
              observingNotes: al.opticsImpact,
              summary: `Official ${donkiRes.value.source || 'NASA DONKI Space Weather'} bulletin.`,
            });
          }
        }

        setNasaEvents(liveItems);
      })
      .finally(() => {
        if (active) setLoadingNasa(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const combinedEvents = useMemo(
    () =>
      [...nasaEvents, ...events].sort(
        (a, b) => new Date(a.globalUtcIso).getTime() - new Date(b.globalUtcIso).getTime(),
      ),
    [nasaEvents, events],
  );

  const categories = ['All', 'NASA Live', 'Meteor Shower', 'Moon Phase', 'Eclipse', 'Planetary'];

  const filtered = useMemo(() => {
    if (category === 'All') return combinedEvents;
    if (category === 'NASA Live') return nasaEvents;
    return combinedEvents.filter((e) => e.category === category);
  }, [combinedEvents, nasaEvents, category]);

  // Index events by LOCAL calendar date key (YYYY-MM-DD) so events always land on exact local dates
  const eventsByLocalDay = useMemo(() => {
    const map = new Map<string, AstronomicalEventItem[]>();
    for (const ev of filtered) {
      const evDate = new Date(ev.globalUtcIso);
      if (Number.isNaN(evDate.getTime())) continue;
      const k = toLocalDateKey(evDate);
      const list = map.get(k);
      if (list) list.push(ev);
      else map.set(k, [ev]);
    }
    return map;
  }, [filtered]);

  // Full 42-cell month matrix for current monthCursor
  const monthGridCells = useMemo(() => {
    const year = monthCursor.getFullYear();
    const month = monthCursor.getMonth();
    const firstOfMonth = new Date(year, month, 1, 12, 0, 0);
    const startWeekday = firstOfMonth.getDay();
    const gridStart = new Date(year, month, 1 - startWeekday, 12, 0, 0);

    return Array.from({ length: 42 }, (_, idx) => {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + idx);
      const key = toLocalDateKey(d);
      const inCurrentMonth = d.getMonth() === month;
      const dayEvents = eventsByLocalDay.get(key) ?? [];
      return { date: d, key, inCurrentMonth, dayEvents };
    });
  }, [monthCursor, eventsByLocalDay]);

  const selectedDayInfo = useMemo(() => {
    const [y, m, d] = selectedDateKey.split('-').map(Number);
    const dateObj = new Date(y, (m || 1) - 1, d || 1, 21, 0, 0);
    const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
    const moon = getMoonDetails(dateObj, observer);
    const dayEvents = eventsByLocalDay.get(selectedDateKey) ?? [];
    return { dateObj, moon, dayEvents };
  }, [selectedDateKey, location, eventsByLocalDay]);

  const monthLabel = monthCursor.toLocaleDateString([], { month: 'long', year: 'numeric' });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Cosmic Calendar</h1>
          <p className="text-xs text-slate-400">
            Global astronomical ephemeris &amp; live NASA events matched to {location.label}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-slate-950/80 p-1 border border-white/10">
          <button
            type="button"
            onClick={() => setViewMode('timeline')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              viewMode === 'timeline' ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-white'
            }`}
          >
            <List className="h-3.5 w-3.5" />
            <span>Timeline</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('calendar')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              viewMode === 'calendar' ? 'bg-violet-500/25 text-violet-100' : 'text-slate-400 hover:text-white'
            }`}
          >
            <CalendarIcon className="h-3.5 w-3.5" />
            <span>Calendar Grid</span>
          </button>
        </div>
      </div>

      {/* Live NASA Astronomy Picture of the Day */}
      {apod?.live && apod.title && (
        <div className="sky-panel rounded-2xl p-4 flex flex-col gap-4 sm:flex-row sm:items-center">
          {(apod.mediaType ?? apod.media_type) === 'image' &&
            typeof apod.url === 'string' &&
            apod.url.startsWith('https://') && (
            <img
              src={apod.url}
              alt={apod.title}
              referrerPolicy="no-referrer"
              className="h-28 w-full sm:w-44 rounded-xl object-cover border border-white/10 shrink-0"
            />
          )}
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2 text-[11px] font-mono text-sky-300">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>{(apod.source || 'NASA ASTRONOMY PICTURE OF THE DAY').toUpperCase()} · {apod.date}</span>
            </div>
            <h2 className="font-display text-base font-semibold text-white">{apod.title}</h2>
            <p className="text-xs text-slate-300 line-clamp-2 leading-relaxed">{apod.explanation}</p>
            {apod.copyright && (
              <p className="text-[11px] text-slate-400">Credit: {apod.copyright}</p>
            )}
          </div>
        </div>
      )}

      {/* Category Filter */}
      <div className="flex flex-wrap items-center gap-2">
        {categories.map((cat) => (
          <button
            type="button"
            key={cat}
            onClick={() => setCategory(cat)}
            className={`rounded-xl px-3.5 py-2 text-xs font-medium border transition ${
              category === cat
                ? 'border-sky-400/50 bg-sky-500/20 text-sky-100'
                : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {viewMode === 'timeline' ? (
        filtered.length > 0 ? (
          <div className="space-y-3">
            {filtered.map((ev) => (
              <div
                key={ev.id}
                className="sky-panel rounded-2xl p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span className="font-mono text-sky-300">{ev.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{ev.localDateLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{ev.localTimeLabel}</span>
                  </div>
                  <h2 className="font-display text-lg font-semibold text-white">{ev.title}</h2>
                  <p className="text-xs text-slate-300">{ev.observingNotes}</p>
                </div>

                <div className="rounded-xl border border-white/10 bg-slate-950/65 p-3.5 text-xs sm:w-80 shrink-0 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-sky-300 font-medium">
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    <span>Local Visibility ({location.city})</span>
                  </div>
                  <p className="text-slate-200">{ev.localVisibilityLabel}</p>
                  <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400 pt-1">
                    <Globe className="h-3 w-3 shrink-0" />
                    <span>Global UTC: {new Date(ev.globalUtcIso).toUTCString().slice(0, 22)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="sky-panel rounded-2xl p-6 text-center space-y-3">
            {category === 'NASA Live' && loadingNasa ? (
              <div className="flex items-center justify-center gap-2 text-xs text-sky-300">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading live NASA JPL &amp; Space Weather calendar feeds...</span>
              </div>
            ) : (
              <>
                <p className="text-sm font-medium text-white">No events in "{category}" for this window</p>
                <p className="text-xs text-slate-400">Try selecting "All" to view all moon phases, meteor showers, eclipses, and NASA flybys.</p>
                <button
                  type="button"
                  onClick={() => setCategory('All')}
                  className="rounded-xl border border-sky-400/40 bg-sky-500/20 px-4 py-2 text-xs font-medium text-sky-100 hover:bg-sky-500/30"
                >
                  Show All Events
                </button>
              </>
            )}
          </div>
        )
      ) : (
        <div className="space-y-4">
          <div className="sky-panel rounded-2xl p-4 space-y-3">
            {/* Interactive Month Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-lg font-semibold text-white">{monthLabel}</h2>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    setMonthCursor(new Date(now.getFullYear(), now.getMonth(), 1));
                    setSelectedDateKey(toLocalDateKey(now));
                  }}
                  className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-white/10"
                >
                  Today
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setMonthCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))
                  }
                  aria-label="Previous month"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-200 hover:bg-white/15"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setMonthCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))
                  }
                  aria-label="Next month"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-200 hover:bg-white/15"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <div className="grid grid-cols-7 gap-1.5 min-w-[540px] text-center text-xs font-mono text-slate-400 pb-1.5">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5 min-w-[540px]">
                {monthGridCells.map((cell) => {
                  const isToday = cell.key === todayKey;
                  const isSelected = cell.key === selectedDateKey;
                  return (
                    <button
                      type="button"
                      key={cell.key}
                      onClick={() => setSelectedDateKey(cell.key)}
                      className={`min-h-[82px] rounded-xl border p-2 text-left text-xs transition flex flex-col justify-between ${
                        isSelected
                          ? 'border-sky-400 bg-sky-500/20 shadow-[0_0_16px_rgba(56,189,248,0.25)]'
                          : isToday
                            ? 'border-violet-400/50 bg-violet-500/10 hover:border-sky-400/50'
                            : cell.inCurrentMonth
                              ? 'border-white/10 bg-slate-950/60 hover:border-white/25'
                              : 'border-white/5 bg-slate-950/30 opacity-45 hover:opacity-75'
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            isSelected || isToday ? 'font-bold text-white' : 'text-slate-300'
                          }`}
                        >
                          {cell.date.getDate()}
                        </span>
                        {cell.dayEvents.length > 0 && (
                          <span className="h-1.5 w-1.5 rounded-full bg-sky-400 shrink-0" />
                        )}
                      </div>
                      <div className="mt-1 space-y-1 w-full">
                        {cell.dayEvents.slice(0, 2).map((ev) => (
                          <div
                            key={ev.id}
                            className="truncate rounded bg-violet-500/25 px-1.5 py-0.5 text-[10px] text-violet-100"
                          >
                            {ev.title}
                          </div>
                        ))}
                        {cell.dayEvents.length > 2 && (
                          <span className="block font-mono text-[9.5px] text-sky-300">
                            +{cell.dayEvents.length - 2} more
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Interactive Selected Day Panel */}
          <div className="sky-panel rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <p className="font-mono text-[11px] text-sky-300 uppercase">Selected Date Schedule</p>
                <h3 className="font-display text-lg font-semibold text-white">
                  {selectedDayInfo.dateObj.toLocaleDateString([], {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </h3>
              </div>
              <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-xs">
                <Moon className="h-4 w-4 text-violet-300" />
                <div>
                  <p className="font-medium text-white">{selectedDayInfo.moon.phaseName}</p>
                  <p className="font-mono text-[10.5px] text-slate-400 tabular-nums">
                    {selectedDayInfo.moon.illuminationPct}% illuminated · Naked eye (20x+ for craters)
                  </p>
                </div>
              </div>
            </div>

            {selectedDayInfo.dayEvents.length > 0 ? (
              <div className="space-y-2.5">
                {selectedDayInfo.dayEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-white/10 bg-slate-950/65 p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-[11px] font-mono text-sky-300">
                        <span>{ev.category}</span>
                        <span>·</span>
                        <span>{ev.localTimeLabel}</span>
                      </div>
                      <p className="font-display text-base font-semibold text-white">{ev.title}</p>
                      <p className="text-xs text-slate-300">{ev.observingNotes}</p>
                    </div>
                    <div className="text-xs text-slate-300 sm:text-right shrink-0">
                      <p className="text-sky-200">{ev.localVisibilityLabel}</p>
                      <p className="font-mono text-[10.5px] text-slate-400 mt-0.5">
                        UTC: {new Date(ev.globalUtcIso).toUTCString().slice(0, 22)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
                <p>
                  No special peak event on this date — bright planets and deep-sky objects remain visible after sunset based on Sky Explorer altitudes.
                </p>
                {filtered.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextEv = filtered[0];
                      const nextDate = new Date(nextEv.globalUtcIso);
                      setSelectedDateKey(toLocalDateKey(nextDate));
                      setMonthCursor(new Date(nextDate.getFullYear(), nextDate.getMonth(), 1));
                    }}
                    className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-3 py-1.5 font-medium text-sky-200 hover:bg-sky-500/25"
                  >
                    Jump to Next Event
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
