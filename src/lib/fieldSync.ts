// src/lib/fieldSync.ts
// LocalStorage + signed-in account sync bridge for Messier checklist,
// Tour Sequencer queue, custom Darkroom presets, and custom 360-degree horizon mask.
import type { DarkroomSettings } from './astroProcessing.ts';
import type { SequencerStep } from './telescopeImaging.ts';

export const MESSIER_STORAGE_KEY = 'skytrace_messier_checked_v1';
export const SEQUENCER_STORAGE_KEY = 'skytrace_sequencer_steps';
export const DARKROOM_PRESETS_KEY = 'skytrace_darkroom_presets_v1';
export const CUSTOM_HORIZON_KEY = 'skytrace_custom_horizon_v1';
export const FIELD_SYNC_EVENT = 'skytrace-sync-field-data';
export const FIELD_HYDRATED_EVENT = 'skytrace-field-hydrated';

export interface SavedDarkroomPreset {
  id: string;
  label: string;
  settings: DarkroomSettings;
}

export interface FieldSyncPayload {
  messierCheckedIds?: string[];
  sequencerSteps?: SequencerStep[];
  darkroomPresets?: SavedDarkroomPreset[];
  customHorizon?: number[];
}

export const HORIZON_AZIMUTHS = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330] as const;
export const HORIZON_LABELS = ['N', '30°', '60°', 'E', '120°', '150°', 'S', '210°', '240°', 'W', '300°', '330°'] as const;

export const DEFAULT_HORIZON: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

export const HORIZON_PRESETS: Array<{ id: string; label: string; values: number[] }> = [
  { id: 'flat', label: 'Flat 0°', values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'open', label: 'Open Yard 10°', values: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10] },
  { id: 'suburban', label: 'Suburban Trees', values: [22, 20, 18, 16, 18, 22, 25, 24, 20, 18, 22, 24] },
  { id: 'balcony-s', label: 'South Balcony', values: [75, 70, 55, 25, 12, 8, 8, 10, 18, 45, 70, 75] },
];

export function loadCustomHorizon(): number[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_HORIZON_KEY);
    if (!raw) return [...DEFAULT_HORIZON];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_HORIZON];
    return Array.from({ length: 12 }, (_, i) => Math.max(0, Math.min(80, Math.round(Number(parsed[i]) || 0))));
  } catch {
    return [...DEFAULT_HORIZON];
  }
}

export function saveCustomHorizon(values: number[]): void {
  const clean = Array.from({ length: 12 }, (_, i) => Math.max(0, Math.min(80, Math.round(Number(values[i]) || 0))));
  try {
    window.localStorage.setItem(CUSTOM_HORIZON_KEY, JSON.stringify(clean));
  } catch {
    // ignore
  }
  emitFieldSync({ customHorizon: clean });
}

/** Linearly interpolate local obstruction altitude (deg) for any azimuth (0..360°). */
export function horizonAltitudeAtAz(horizon: number[], azDeg: number): number {
  const norm = ((azDeg % 360) + 360) % 360;
  const f = norm / 30;
  const i0 = Math.floor(f) % 12;
  const i1 = (i0 + 1) % 12;
  const t = f - Math.floor(f);
  const v0 = horizon[i0] ?? 0;
  const v1 = horizon[i1] ?? 0;
  return v0 + (v1 - v0) * t;
}

export function loadCustomDarkroomPresets(): SavedDarkroomPreset[] {
  try {
    const raw = window.localStorage.getItem(DARKROOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is SavedDarkroomPreset => Boolean(p && typeof p.id === 'string' && typeof p.label === 'string' && p.settings && typeof p.settings === 'object'))
      .slice(0, 20);
  } catch {
    return [];
  }
}

export function saveCustomDarkroomPresets(presets: SavedDarkroomPreset[]): void {
  const clean = presets.slice(0, 20);
  try {
    window.localStorage.setItem(DARKROOM_PRESETS_KEY, JSON.stringify(clean));
  } catch {
    // ignore
  }
  emitFieldSync({ darkroomPresets: clean });
}

export function emitFieldSync(payload: FieldSyncPayload): void {
  try {
    window.dispatchEvent(new CustomEvent<FieldSyncPayload>(FIELD_SYNC_EVENT, { detail: payload }));
  } catch {
    // ignore
  }
}
