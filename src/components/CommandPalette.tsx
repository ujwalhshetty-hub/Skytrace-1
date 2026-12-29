// src/components/CommandPalette.tsx
// Global keyboard-driven command & celestial catalog palette (Ctrl/Cmd + K).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Compass,
  Eye,
  Grid2x2,
  Home,
  LineChart,
  Lock,
  Mic,
  Search,
  Settings,
  Sparkles,
  Telescope,
  Video,
  X,
} from 'lucide-react';
import type { CelestialBodyState } from '../lib/astronomy.ts';
import type { NavTab } from '../types/skytrace.ts';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  bodies: CelestialBodyState[];
  nightVision: boolean;
  wakeLockActive: boolean;
  onNavigate: (tab: NavTab) => void;
  onSelectObject: (id: string) => void;
  onOpenFramingFor: (id?: string) => void;
  onToggleNightVision: () => void;
  onToggleWakeLock: () => void;
  onOpenVoiceCopilot: () => void;
  onOpenLiveFeed: () => void;
  onOpenAssistant: () => void;
}

interface PaletteEntry {
  id: string;
  group: 'Action' | 'Navigate' | 'Celestial';
  title: string;
  subtitle: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  bodies,
  nightVision,
  wakeLockActive,
  onNavigate,
  onSelectObject,
  onOpenFramingFor,
  onToggleNightVision,
  onToggleWakeLock,
  onOpenVoiceCopilot,
  onOpenLiveFeed,
  onOpenAssistant,
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIdx(0);
    window.setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const actions: PaletteEntry[] = [
      {
        id: 'act-live',
        group: 'Action',
        title: 'Open Live Telescope / Camera Feed',
        subtitle: 'Jump to AstroVision and launch live capture',
        keywords: 'camera video live telescope eyepiece stream',
        icon: Video,
        run: onOpenLiveFeed,
      },
      {
        id: 'act-framing',
        group: 'Action',
        title: 'Open Framing, Mosaic & Transit Planner',
        subtitle: '24h altitude curves, FOV simulator & Galilean moons',
        keywords: 'fov mosaic transit meridian altitude planner frame',
        icon: Grid2x2,
        run: () => onOpenFramingFor(),
      },
      {
        id: 'act-nv',
        group: 'Action',
        title: nightVision ? 'Turn Off Red Night-Vision Mode' : 'Turn On Red Night-Vision Mode',
        subtitle: 'Preserve dark-adapted eyesight (shortcut: N)',
        keywords: 'red night vision dark eyes filter',
        icon: Eye,
        run: onToggleNightVision,
      },
      {
        id: 'act-wake',
        group: 'Action',
        title: wakeLockActive ? 'Release Screen Wake Lock' : 'Keep Screen Awake (Field Mode)',
        subtitle: 'Prevent screen sleep during live stacking or time-lapse',
        keywords: 'wake lock screen sleep stay awake field',
        icon: Lock,
        run: onToggleWakeLock,
      },
      {
        id: 'act-voice',
        group: 'Action',
        title: 'Open Hands-Free Voice Copilot',
        subtitle: 'Control SkyTrace & ask Gemini by voice',
        keywords: 'mic microphone voice speech copilot',
        icon: Mic,
        run: onOpenVoiceCopilot,
      },
      {
        id: 'act-ai',
        group: 'Action',
        title: 'Open SkyTrace AI Assistant',
        subtitle: 'Ask astronomy or equipment questions',
        keywords: 'ai gemini chat assistant question',
        icon: Sparkles,
        run: onOpenAssistant,
      },
    ];

    const nav: PaletteEntry[] = [
      { id: 'nav-home', group: 'Navigate', title: 'Home Dashboard', subtitle: 'Tonight’s sky & dark-sky planner', keywords: 'home dashboard weather', icon: Home, run: () => onNavigate('home') },
      { id: 'nav-exp', group: 'Navigate', title: 'Sky Explorer', subtitle: '3D planetarium, Solar System, satellites & framing', keywords: 'sky map 3d solar system explorer', icon: Compass, run: () => onNavigate('explorer') },
      { id: 'nav-av', group: 'Navigate', title: 'AstroVision Lab', subtitle: 'Live stacking, Darkroom, plate solving & analysis', keywords: 'astrovision darkroom stack fits plate solve', icon: Telescope, run: () => onNavigate('astrovision') },
      { id: 'nav-res', group: 'Navigate', title: 'Research Lab', subtitle: 'Light curves, exoplanets & spectroscopy', keywords: 'research lab science exoplanet', icon: LineChart, run: () => onNavigate('research') },
      { id: 'nav-cal', group: 'Navigate', title: 'Cosmic Calendar', subtitle: 'Eclipses, oppositions & meteor showers', keywords: 'calendar events timeline eclipse', icon: Calendar, run: () => onNavigate('calendar') },
      { id: 'nav-obs', group: 'Navigate', title: 'My Observatory', subtitle: 'Saved observations, Messier 110 & logbook export', keywords: 'observatory logbook messier saved photos', icon: Sparkles, run: () => onNavigate('observatory') },
      { id: 'nav-set', group: 'Navigate', title: 'Settings', subtitle: 'Equipment, notifications & account', keywords: 'settings gear profile equipment', icon: Settings, run: () => onNavigate('settings') },
    ];

    const celestial: PaletteEntry[] = bodies
      .filter((b) => b.id.toLowerCase() !== 'sun')
      .map((b) => ({
        id: `obj-${b.id}`,
        group: 'Celestial',
        title: b.name,
        subtitle: `${b.category} · ${b.visibleNow ? `Up now (${Math.round(b.altitudeDeg)}°)` : `Below horizon (${Math.round(b.altitudeDeg)}°)`} · mag ${b.magnitude.toFixed(1)}`,
        keywords: `${b.id} ${b.name} ${b.category} ${b.constellation}`.toLowerCase(),
        icon: Compass,
        run: () => onSelectObject(b.id),
      }));

    return [...actions, ...nav, ...celestial];
  }, [
    bodies,
    nightVision,
    wakeLockActive,
    onNavigate,
    onSelectObject,
    onOpenFramingFor,
    onToggleNightVision,
    onToggleWakeLock,
    onOpenVoiceCopilot,
    onOpenLiveFeed,
    onOpenAssistant,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries.slice(0, 14);
    const terms = q.split(/\s+/).filter(Boolean);
    return entries
      .filter((e) => {
        const hay = `${e.title} ${e.subtitle} ${e.keywords}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 18);
  }, [entries, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const execute = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    onClose();
    entry.run();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[80] flex items-start justify-center bg-black/78 px-4 pt-[12vh]"
    >
      <div className="w-full max-w-xl overflow-hidden rounded-xl border border-slate-700/80 bg-[#080B14] shadow-2xl">
        <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-3">
          <Search className="h-4 w-4 text-sky-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(filtered[activeIdx]);
              }
            }}
            placeholder="Jump to M31, Jupiter, Darkroom, Framing, Night Vision…"
            className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[54vh] overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-slate-400">
              No matching commands or celestial targets.
            </p>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === activeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => execute(item)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                    active ? 'bg-sky-500/20 text-white' : 'text-slate-200 hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-sky-300' : 'text-slate-400'}`} />
                    <div className="min-w-0">
                      <p className="truncate text-xs sm:text-sm font-medium">{item.title}</p>
                      <p className="truncate font-mono text-[11px] text-slate-400 tabular-nums">{item.subtitle}</p>
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-500 shrink-0">{item.group}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-[#05070E] px-4 py-2 font-mono text-[10.5px] text-slate-500">
          <span>↑↓ select · Enter open · Esc close</span>
          <span>Shortcuts: Ctrl/⌘K search · N night vision</span>
        </div>
      </div>
    </div>
  );
};
