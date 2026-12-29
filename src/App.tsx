// src/App.tsx
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Bell,
  Calendar,
  ChevronDown,
  ChevronLeft,
  Cloud,
  Compass,
  Eye,
  FlaskConical,
  Home,
  LogIn,
  MapPin,
  Mic,
  Moon,
  RotateCw,
  Search,
  Settings,
  Sparkles,
  Sun,
  Telescope,
  UserCircle2,
  Video,
  X,
} from 'lucide-react';
import {
  getSkyState,
  getUpcomingEvents,
  type ObserverLocation,
  type WeatherSnapshot,
  weatherCodeToLabel,
} from './lib/astronomy.ts';
import {
  DEFAULT_EQUIPMENT_PROFILE,
  evaluateObservingQuests,
  predictSatellitePasses,
  type PredictedSatellitePass,
} from './lib/satellitesAndQuests.ts';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase.ts';
import type {
  EquipmentProfile,
  NavTab,
  NotificationSettings,
  ObservationRecord,
  ResearchNoteRecord,
} from './types/skytrace.ts';
import { CosmicEntryStage } from './components/CosmicEntryStage.tsx';
import { SkyTraceEmblem } from './components/SkyTraceEmblem.tsx';
import { HomeDashboard } from './components/HomeDashboard.tsx';
import {
  CUSTOM_HORIZON_KEY,
  DARKROOM_PRESETS_KEY,
  FIELD_HYDRATED_EVENT,
  FIELD_SYNC_EVENT,
  MESSIER_STORAGE_KEY,
  SEQUENCER_STORAGE_KEY,
  type FieldSyncPayload,
} from './lib/fieldSync.ts';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import type { VoiceTelescopeCommand } from './components/VoiceCopilot.tsx';

const SkyExplorer = lazy(() =>
  import('./components/SkyExplorer.tsx').then((m) => ({ default: m.SkyExplorer })),
);
const AstroVisionLab = lazy(() =>
  import('./components/AstroVisionLab.tsx').then((m) => ({ default: m.AstroVisionLab })),
);
const ResearchLab = lazy(() =>
  import('./components/ResearchLab.tsx').then((m) => ({ default: m.ResearchLab })),
);
const CosmicCalendar = lazy(() =>
  import('./components/CosmicCalendar.tsx').then((m) => ({ default: m.CosmicCalendar })),
);
const MyObservatory = lazy(() =>
  import('./components/MyObservatory.tsx').then((m) => ({ default: m.MyObservatory })),
);
const SettingsView = lazy(() =>
  import('./components/SettingsView.tsx').then((m) => ({ default: m.SettingsView })),
);
const SkyTraceAssistant = lazy(() =>
  import('./components/SkyTraceAssistant.tsx').then((m) => ({ default: m.SkyTraceAssistant })),
);
const VoiceCopilot = lazy(() =>
  import('./components/VoiceCopilot.tsx').then((m) => ({ default: m.VoiceCopilot })),
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette.tsx').then((m) => ({ default: m.CommandPalette })),
);

type AppStage = 'intro' | 'onboarding' | 'dashboard';

const DEFAULT_NOTIF_PREFS: NotificationSettings = {
  enabled: true,
  quietStart: '23:00',
  quietEnd: '06:00',
  frequency: 'daily',
  categories: ['meteor_showers', 'clear_sky', 'planets', 'eclipses', 'iss_passes'],
  pushEnabled: false,
  equipmentProfile: DEFAULT_EQUIPMENT_PROFILE,
  completedQuestIds: [],
};

function parseSavedNotifPrefs(): NotificationSettings {
  try {
    const raw = localStorage.getItem('skytrace_notif_prefs');
    if (!raw) return DEFAULT_NOTIF_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationSettings> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_NOTIF_PREFS;
    return {
      ...DEFAULT_NOTIF_PREFS,
      ...parsed,
      categories: Array.isArray(parsed.categories) ? parsed.categories : DEFAULT_NOTIF_PREFS.categories,
      equipmentProfile: parsed.equipmentProfile?.apertureMm ? parsed.equipmentProfile : DEFAULT_EQUIPMENT_PROFILE,
      completedQuestIds: Array.isArray(parsed.completedQuestIds) ? parsed.completedQuestIds : [],
    };
  } catch {
    return DEFAULT_NOTIF_PREFS;
  }
}

function isWithinQuietHours(now: Date, quietStart: string, quietEnd: string): boolean {
  const toMins = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map((n) => Number(n) || 0);
    return h * 60 + m;
  };
  const cur = now.getHours() * 60 + now.getMinutes();
  const s = toMins(quietStart || '23:00');
  const e = toMins(quietEnd || '06:00');
  if (s === e) return false;
  return s < e ? cur >= s && cur < e : cur >= s || cur < e;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; shortLabel: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Home', shortLabel: 'Home', icon: Home },
  { id: 'explorer', label: 'Sky Explorer', shortLabel: 'Explore', icon: Compass },
  { id: 'astrovision', label: 'AstroVision', shortLabel: 'Vision', icon: Sparkles },
  { id: 'research', label: 'AI Research Lab', shortLabel: 'Research', icon: FlaskConical },
  { id: 'calendar', label: 'Cosmic Calendar', shortLabel: 'Calendar', icon: Calendar },
  { id: 'observatory', label: 'My Observatory', shortLabel: 'Journal', icon: Telescope },
];

function parseSavedLocation(): ObserverLocation | null {
  try {
    const raw = localStorage.getItem('skytrace_location');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ObserverLocation> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.label !== 'string' ||
      !Number.isFinite(parsed.latitude) ||
      !Number.isFinite(parsed.longitude) ||
      (parsed.latitude as number) < -90 ||
      (parsed.latitude as number) > 90 ||
      (parsed.longitude as number) < -180 ||
      (parsed.longitude as number) > 180
    ) {
      localStorage.removeItem('skytrace_location');
      return null;
    }
    return {
      label: parsed.label,
      city: typeof parsed.city === 'string' && parsed.city ? parsed.city : parsed.label.split(',')[0] || 'Observatory',
      country: typeof parsed.country === 'string' ? parsed.country : '',
      latitude: parsed.latitude as number,
      longitude: parsed.longitude as number,
      elevation: Number.isFinite(parsed.elevation) ? (parsed.elevation as number) : 0,
      timezone: typeof parsed.timezone === 'string' ? parsed.timezone : undefined,
      accuracyMeters: Number.isFinite(parsed.accuracyMeters) ? (parsed.accuracyMeters as number) : undefined,
      authorizedByUser: Boolean(parsed.authorizedByUser),
      source:
        parsed.source === 'browser-gps' ||
        parsed.source === 'search' ||
        parsed.source === 'manual' ||
        parsed.source === 'globe-preset'
          ? parsed.source
          : 'search',
    };
  } catch {
    try {
      localStorage.removeItem('skytrace_location');
    } catch {
      // ignore storage errors
    }
    return null;
  }
}

function parseSavedObservations(): ObservationRecord[] {
  try {
    const raw = localStorage.getItem('skytrace_observations');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      localStorage.removeItem('skytrace_observations');
      return [];
    }
    return parsed.filter(
      (item): item is ObservationRecord =>
        Boolean(item) &&
        typeof item === 'object' &&
        (typeof item.id === 'string' || typeof item.id === 'number') &&
        typeof item.title === 'string',
    );
  } catch {
    try {
      localStorage.removeItem('skytrace_observations');
    } catch {
      // ignore
    }
    return [];
  }
}

function parseSavedResearchNotes(): ResearchNoteRecord[] {
  try {
    const raw = localStorage.getItem('skytrace_research_notes');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      localStorage.removeItem('skytrace_research_notes');
      return [];
    }
    return parsed.filter(
      (n): n is ResearchNoteRecord =>
        Boolean(n) &&
        typeof n === 'object' &&
        (typeof n.id === 'string' || typeof n.id === 'number') &&
        typeof n.targetId === 'string',
    );
  } catch {
    return [];
  }
}

function parseSavedFollowedObjects(): string[] {
  try {
    const raw = localStorage.getItem('skytrace_followed_objects');
    if (!raw) return ['Saturn', 'Andromeda Galaxy (M31)'];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
    return ['Saturn', 'Andromeda Galaxy (M31)'];
  } catch {
    return ['Saturn', 'Andromeda Galaxy (M31)'];
  }
}

class TabErrorBoundary extends React.Component<
  { tabKey: string; children: React.ReactNode },
  { hasError: boolean; message: string; lastTab: string }
> {
  constructor(props: { tabKey: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', lastTab: props.tabKey };
  }

  static getDerivedStateFromProps(
    props: { tabKey: string },
    state: { hasError: boolean; lastTab: string },
  ) {
    if (props.tabKey !== state.lastTab) {
      return { hasError: false, message: '', lastTab: props.tabKey };
    }
    return null;
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Unexpected display interruption.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="sky-panel rounded-2xl p-6 text-center space-y-3 my-4">
          <p className="font-display text-lg font-semibold text-white">View Recovered Safely</p>
          <p className="text-xs text-slate-300">{this.state.message}</p>
          <button
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Reload View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [stage, setStage] = useState<AppStage>('intro');
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [fbUser, setFbUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [location, setLocation] = useState<ObserverLocation | null>(parseSavedLocation);
  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);

  const [observations, setObservations] = useState<ObservationRecord[]>(parseSavedObservations);
  const [researchNotes, setResearchNotes] = useState<ResearchNoteRecord[]>(parseSavedResearchNotes);
  const [followedObjects, setFollowedObjects] = useState<string[]>(parseSavedFollowedObjects);
  const [liveCameraSignal, setLiveCameraSignal] = useState(0);
  const [locationPrivacy, setLocationPrivacy] = useState<'exact' | 'city' | 'hidden'>('city');
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationSettings>(parseSavedNotifPrefs);
  const [alertStatusNotice, setAlertStatusNotice] = useState<string | null>(null);

  const [showNotifPanel, setShowNotifPanel] = useState(false);
  const [showAssistantModal, setShowAssistantModal] = useState(false);
  const [voiceCopilotOpen, setVoiceCopilotOpen] = useState(false);
  const [nightVision, setNightVision] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('skytrace_night_vision') === 'true';
    } catch {
      return false;
    }
  });
  const voiceHandlerRef = useRef<((cmd: VoiceTelescopeCommand) => string | Promise<string>) | null>(null);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('night-vision-mode', nightVision);
    try {
      window.localStorage.setItem('skytrace_night_vision', String(nightVision));
    } catch {
      // ignore
    }
  }, [nightVision]);

  const handleRegisterVoiceHandler = useCallback(
    (fn: ((cmd: VoiceTelescopeCommand) => string | Promise<string>) | null) => {
      voiceHandlerRef.current = fn;
    },
    [],
  );

  const handleRunVoiceTelescopeCommand = useCallback(async (cmd: VoiceTelescopeCommand): Promise<string> => {
    const getHandler = () => voiceHandlerRef.current;
    const immediate = getHandler();
    if (immediate) {
      return await immediate(cmd);
    }
    setActiveTab('astrovision');
    if (cmd.type === 'open-camera') {
      setLiveCameraSignal((s) => s + 1);
      return 'Switched to AstroVision and opening live camera.';
    }
    // Wait briefly for AstroVisionLab to mount and register its handler
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => window.setTimeout(r, 80));
      const mounted = getHandler();
      if (mounted) {
        return await mounted(cmd);
      }
    }
    return 'Switched to AstroVision. Connect your telescope or camera and repeat the command.';
  }, []);
  const [explorerObjectId, setExplorerObjectId] = useState<string | null>(null);
  const [explorerSubTab, setExplorerSubTab] = useState<'skymap' | 'framing' | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockSentinelRef = useRef<{ release: () => Promise<void> } | null>(null);
  const wakeLockWantedRef = useRef(false);

  const acquireWakeLock = useCallback(async () => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void>; addEventListener?: (e: string, cb: () => void) => void }> };
    };
    if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
      wakeLockWantedRef.current = false;
      setWakeLockActive(false);
      return;
    }
    try {
      const sentinel = await nav.wakeLock.request('screen');
      wakeLockSentinelRef.current = sentinel;
      setWakeLockActive(true);
      sentinel.addEventListener?.('release', () => {
        if (wakeLockSentinelRef.current === sentinel) {
          wakeLockSentinelRef.current = null;
          setWakeLockActive(false);
        }
      });
    } catch {
      wakeLockWantedRef.current = false;
      setWakeLockActive(false);
    }
  }, []);

  const toggleWakeLock = useCallback(async () => {
    if (wakeLockWantedRef.current || wakeLockSentinelRef.current) {
      wakeLockWantedRef.current = false;
      if (wakeLockSentinelRef.current) {
        try {
          await wakeLockSentinelRef.current.release();
        } catch {
          // ignore
        }
        wakeLockSentinelRef.current = null;
      }
      setWakeLockActive(false);
      return;
    }
    wakeLockWantedRef.current = true;
    await acquireWakeLock();
  }, [acquireWakeLock]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible' && wakeLockWantedRef.current && !wakeLockSentinelRef.current) {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [acquireWakeLock]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      } else if (!inField && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'n') {
        setNightVision((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [calendarFocus, setCalendarFocus] = useState<{ mode: 'timeline' | 'calendar'; dateKey: string | null }>({
    mode: 'timeline',
    dateKey: null,
  });
  const [pendingAstroImage, setPendingAstroImage] = useState<{ dataUrl: string; fileName: string } | null>(null);
  const [selectedObservation, setSelectedObservation] = useState<ObservationRecord | null>(null);

  // Landscape orientation lock & portrait detection
  const [isPortraitPhone, setIsPortraitPhone] = useState(false);
  const [bypassPortraitOverlay, setBypassPortraitOverlay] = useState(false);

  useEffect(() => {
    const checkOrientation = () => {
      const portrait = window.innerHeight > window.innerWidth && window.innerWidth < 768;
      setIsPortraitPhone(portrait);
    };
    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);

    // Attempt native landscape lock when supported (e.g. Android PWA / Capacitor)
    try {
      const ori = window.screen?.orientation as unknown as { lock?: (mode: string) => Promise<void> };
      if (ori && typeof ori.lock === 'function') {
        ori.lock('landscape').catch(() => {
          // Browsers require fullscreen/installed PWA for orientation.lock; safely ignored otherwise
        });
      }
    } catch {
      // ignore
    }

    return () => {
      window.removeEventListener('resize', checkOrientation);
      window.removeEventListener('orientationchange', checkOrientation);
    };
  }, []);

  // Firebase Auth listener & Cloud SQL PostgreSQL hydration
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);
      if (!user) return;
      try {
        const [meRes, obsRes, notesRes] = await Promise.all([
          authFetch('/api/me'),
          authFetch('/api/observations'),
          authFetch('/api/research-notes'),
        ]);
        if (meRes.ok) {
          const { user: dbUser } = await meRes.json();
          if (dbUser?.locationPrivacy) setLocationPrivacy(dbUser.locationPrivacy);
          if (Array.isArray(dbUser?.followedObjects) && dbUser.followedObjects.length > 0) {
            setFollowedObjects(dbUser.followedObjects);
          }
          if (dbUser?.notificationPrefs) {
            const prefs = dbUser.notificationPrefs;
            setNotificationPrefs((prev) => {
              const merged: NotificationSettings = {
                ...DEFAULT_NOTIF_PREFS,
                ...prev,
                ...prefs,
                equipmentProfile:
                  prefs.equipmentProfile?.apertureMm
                    ? prefs.equipmentProfile
                    : prev.equipmentProfile ?? DEFAULT_EQUIPMENT_PROFILE,
                completedQuestIds: Array.isArray(prefs.completedQuestIds)
                  ? Array.from(new Set([...(prev.completedQuestIds ?? []), ...prefs.completedQuestIds]))
                  : prev.completedQuestIds ?? [],
              };
              try {
                localStorage.setItem('skytrace_notif_prefs', JSON.stringify(merged));
              } catch {
                // ignore
              }
              return merged;
            });
            try {
              let hydratedAny = false;
              if (Array.isArray(prefs.messierCheckedIds)) {
                let localIds: string[] = [];
                try {
                  const raw = localStorage.getItem(MESSIER_STORAGE_KEY);
                  const parsed = raw ? JSON.parse(raw) : [];
                  if (Array.isArray(parsed)) {
                    localIds = parsed.filter((x: unknown): x is string => typeof x === 'string');
                  }
                } catch {
                  // ignore
                }
                const union = Array.from(
                  new Set([
                    ...localIds,
                    ...prefs.messierCheckedIds.filter((x: unknown): x is string => typeof x === 'string'),
                  ]),
                );
                localStorage.setItem(MESSIER_STORAGE_KEY, JSON.stringify(union));
                hydratedAny = true;
              }
              if (Array.isArray(prefs.sequencerSteps)) {
                localStorage.setItem(SEQUENCER_STORAGE_KEY, JSON.stringify(prefs.sequencerSteps));
                hydratedAny = true;
              }
              if (Array.isArray(prefs.darkroomPresets)) {
                localStorage.setItem(DARKROOM_PRESETS_KEY, JSON.stringify(prefs.darkroomPresets));
                hydratedAny = true;
              }
              if (Array.isArray(prefs.customHorizon) && prefs.customHorizon.length === 12) {
                localStorage.setItem(CUSTOM_HORIZON_KEY, JSON.stringify(prefs.customHorizon));
                hydratedAny = true;
              }
              if (hydratedAny) {
                window.dispatchEvent(new Event(FIELD_HYDRATED_EVENT));
              }
            } catch {
              // ignore storage errors
            }
          }
          if (dbUser?.selectedLocationName && Number.isFinite(dbUser.selectedLat) && Number.isFinite(dbUser.selectedLon)) {
            const dbLoc: ObserverLocation = {
              label: dbUser.selectedLocationName,
              city: dbUser.selectedLocationName.split(',')[0],
              country: '',
              latitude: dbUser.selectedLat,
              longitude: dbUser.selectedLon,
              elevation: 0,
              authorizedByUser: true,
              source: 'search',
            };
            setLocation((prev) => prev ?? dbLoc);
          }
        }
        if (obsRes.ok) {
          const { observations: dbObs } = await obsRes.json();
          if (Array.isArray(dbObs)) setObservations(dbObs);
        }
        if (notesRes.ok) {
          const { notes } = await notesRes.json();
          if (Array.isArray(notes)) setResearchNotes(notes);
        }
      } catch (err) {
        console.error('Cloud observatory sync error:', err);
      }
    });
    return () => unsub();
  }, []);

  const refreshWeather = async (loc: ObserverLocation) => {
    try {
      const res = await fetch(`/api/weather?lat=${loc.latitude}&lon=${loc.longitude}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.live && data.current) {
        const hourly = (data.hourly?.time ?? []).slice(0, 24).map((t: string, idx: number) => ({
          timeIso: t,
          hourLabel: new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          cloudCoverPct: data.hourly.cloud_cover?.[idx] ?? 0,
          cloudLowPct: data.hourly.cloud_cover_low?.[idx] ?? 0,
          cloudMidPct: data.hourly.cloud_cover_mid?.[idx] ?? 0,
          cloudHighPct: data.hourly.cloud_cover_high?.[idx] ?? 0,
          humidityPct: data.hourly.relative_humidity_2m?.[idx] ?? 50,
          rainProbPct: data.hourly.precipitation_probability?.[idx] ?? 0,
          tempC: data.hourly.temperature_2m?.[idx] ?? 15,
          visibilityMeters: data.hourly.visibility?.[idx] ?? 10000,
          jetStreamKmh:
            typeof data.hourly.wind_speed_250hPa?.[idx] === 'number'
              ? data.hourly.wind_speed_250hPa[idx]
              : null,
        }));
        const currentHourKey =
          typeof data.current.time === 'string' ? data.current.time.slice(0, 13) : '';
        const currentHourly =
          (currentHourKey
            ? hourly.find((h: { timeIso: string }) => h.timeIso.startsWith(currentHourKey))
            : undefined) ?? hourly[0];
        setWeather({
          live: true,
          source: data.source,
          timezone: data.timezone,
          temperatureC: data.current.temperature_2m,
          humidityPct: data.current.relative_humidity_2m,
          rainProbPct: data.current.precipitation_probability,
          cloudCoverPct: data.current.cloud_cover,
          windKmh: data.current.wind_speed_10m,
          visibilityMeters: data.current.visibility,
          jetStreamKmh: currentHourly?.jetStreamKmh ?? null,
          conditionLabel: weatherCodeToLabel(data.current.weather_code),
          hourly,
        });
      }
    } catch {
      // preserve existing state
    }
  };

  const activeLocation: ObserverLocation = location ?? {
    label: 'Mauna Kea, Hawaii, USA',
    city: 'Mauna Kea',
    country: 'United States',
    latitude: 19.8207,
    longitude: -155.4681,
    elevation: 4207,
    authorizedByUser: false,
    source: 'globe-preset',
  };

  useEffect(() => {
    if (stage === 'dashboard' && !weather) {
      refreshWeather(activeLocation);
    }
  }, [stage, activeLocation.latitude, activeLocation.longitude]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (showNotifPanel && notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setShowNotifPanel(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowNotifPanel(false);
        setShowAssistantModal(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showNotifPanel]);

  const equipmentProfile: EquipmentProfile = notificationPrefs.equipmentProfile ?? DEFAULT_EQUIPMENT_PROFILE;
  const completedQuestIds = notificationPrefs.completedQuestIds ?? [];

  const skyState = useMemo(
    () => getSkyState(new Date(), activeLocation, weather),
    [activeLocation, weather],
  );
  const upcomingEvents = useMemo(
    () => getUpcomingEvents(new Date(), activeLocation, 180),
    [activeLocation],
  );
  const predictedSatPasses = useMemo(
    () => predictSatellitePasses(activeLocation, new Date(), 48),
    [activeLocation.latitude, activeLocation.longitude],
  );
  const observingQuests = useMemo(
    () =>
      evaluateObservingQuests({
        observations,
        followedObjects,
        equipmentProfile,
        manualClaimedIds: completedQuestIds,
      }),
    [observations, followedObjects, equipmentProfile, completedQuestIds],
  );
  const completedQuestsCount = observingQuests.filter((q) => q.completed).length;

  const activeAlerts = useMemo(() => {
    if (!notificationPrefs.enabled) return [];
    const alerts: Array<{ id: string; title: string; detail: string; category: string }> = [];
    if (notificationPrefs.categories.includes('clear_sky') && skyState.skyClarityPct >= 60) {
      alerts.push({
        id: 'clear-sky-now',
        title: `Clear-Sky Window Active (${skyState.skyClarityPct}% clarity)`,
        detail: `Best observing window: ${skyState.bestWindowLabel} at ${activeLocation.city}.`,
        category: 'Clear Sky',
      });
    }
    if (notificationPrefs.categories.includes('iss_passes') && predictedSatPasses.length > 0) {
      const imminent = predictedSatPasses[0];
      alerts.push({
        id: `sat-${imminent.id}`,
        title: `${imminent.satName} Overhead Pass (${imminent.maxAltDeg}° peak)`,
        detail: `${imminent.aosLabel} · Peak ${imminent.maxLabel} (${imminent.qualityLabel}, ${imminent.estMag.toFixed(1)} mag).`,
        category: 'ISS Pass',
      });
    }
    for (const objName of followedObjects) {
      const match = skyState.bodies.find((b) => b.name === objName && b.visibleNow);
      if (match) {
        alerts.push({
          id: `follow-${match.id}`,
          title: `${match.name} Visible Now`,
          detail: `Currently at ${match.altitudeDeg}° altitude (${match.objectVisibilityPct}% target visibility).`,
          category: 'Followed Target',
        });
      }
    }
    if (notificationPrefs.categories.includes('meteor_showers')) {
      const nextShower = upcomingEvents.find((e) => e.category === 'Meteor Shower');
      if (nextShower) {
        alerts.push({
          id: nextShower.id,
          title: nextShower.title,
          detail: `${nextShower.localDateLabel} · ${nextShower.localVisibilityLabel}`,
          category: 'Meteor Shower',
        });
      }
    }
    return alerts;
  }, [notificationPrefs, skyState, upcomingEvents, followedObjects, activeLocation.city, predictedSatPasses]);

  // Quiet-hours-aware background push dispatcher for imminent satellite passes & clear sky
  useEffect(() => {
    if (
      !notificationPrefs.enabled ||
      !notificationPrefs.pushEnabled ||
      typeof Notification === 'undefined' ||
      Notification.permission !== 'granted'
    ) {
      return;
    }

    const checkAndDispatch = async () => {
      const now = new Date();
      if (isWithinQuietHours(now, notificationPrefs.quietStart, notificationPrefs.quietEnd)) return;

      const imminentSat = notificationPrefs.categories.includes('iss_passes')
        ? predictedSatPasses.find((p) => p.minutesUntilStart >= 0 && p.minutesUntilStart <= 45)
        : undefined;

      const fireNotification = async (key: string, title: string, body: string) => {
        try {
          if (sessionStorage.getItem(key)) return;
          sessionStorage.setItem(key, '1');
        } catch {
          // ignore storage errors
        }
        try {
          if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.ready;
            if (reg && typeof reg.showNotification === 'function') {
              await reg.showNotification(title, { body, icon: '/pwa-192x192.png', tag: key });
              return;
            }
          }
          new Notification(title, { body });
        } catch {
          // ignore
        }
      };

      if (imminentSat) {
        await fireNotification(
          `skytrace-push-${imminentSat.id}`,
          `${imminentSat.satName} Pass in ${imminentSat.minutesUntilStart} min`,
          `Peak ${imminentSat.maxAltDeg}° at ${imminentSat.maxLabel} · ${imminentSat.estMag.toFixed(1)} mag over ${activeLocation.city}.`,
        );
      } else if (notificationPrefs.categories.includes('clear_sky') && skyState.skyClarityPct >= 75) {
        await fireNotification(
          `skytrace-clear-${new Date().toDateString()}`,
          `Clear Sky Alert (${skyState.skyClarityPct}% clarity)`,
          `Peak window ${skyState.bestWindowLabel} at ${activeLocation.city}.`,
        );
      }
    };

    checkAndDispatch();
    const timer = window.setInterval(checkAndDispatch, 60_000);
    return () => window.clearInterval(timer);
  }, [notificationPrefs, predictedSatPasses, skyState.skyClarityPct, skyState.bestWindowLabel, activeLocation.city]);

  const handleConfirmLocation = async (loc: ObserverLocation, fetchedWeather: WeatherSnapshot | null) => {
    setLocation(loc);
    try {
      localStorage.setItem('skytrace_location', JSON.stringify(loc));
    } catch {
      // ignore storage quota/restriction errors
    }
    if (loc.source === 'browser-gps') {
      setLocationPrivacy('exact');
    }
    if (fetchedWeather) setWeather(fetchedWeather);
    else refreshWeather(loc);
    setStage('dashboard');

    if (auth.currentUser) {
      try {
        await authFetch('/api/me', {
          method: 'PATCH',
          body: JSON.stringify({
            selectedLocationName: loc.label,
            selectedLat: loc.latitude,
            selectedLon: loc.longitude,
            ...(loc.source === 'browser-gps' ? { locationPrivacy: 'exact' } : {}),
          }),
        });
      } catch {
        // non-blocking
      }
    }
  };

  const handleSaveObservation = async (input: Omit<ObservationRecord, 'id'>) => {
    const privacyApplied: Omit<ObservationRecord, 'id'> = {
      ...input,
      hideExactLocation: locationPrivacy !== 'exact',
      locationName:
        locationPrivacy === 'hidden'
          ? 'Private Observatory'
          : locationPrivacy === 'city'
            ? activeLocation.city
            : activeLocation.label,
      latitude: locationPrivacy === 'exact' ? input.latitude : null,
      longitude: locationPrivacy === 'exact' ? input.longitude : null,
    };

    if (auth.currentUser) {
      try {
        const res = await authFetch('/api/observations', {
          method: 'POST',
          body: JSON.stringify(privacyApplied),
        });
        if (res.ok) {
          const { observation } = await res.json();
          setObservations((prev) => [observation, ...prev]);
          return;
        }
      } catch (err) {
        console.error('Failed cloud observation save, falling back to local cache:', err);
      }
    }

    const localRecord: ObservationRecord = {
      ...privacyApplied,
      id: `local-${Date.now()}`,
      syncedToCloud: false,
    };
    setObservations((prev) => {
      const next = [localRecord, ...prev].slice(0, 40);
      try {
        localStorage.setItem('skytrace_observations', JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  };

  const handleDeleteObservation = async (id: string | number) => {
    if (typeof id === 'number' && auth.currentUser) {
      try {
        await authFetch(`/api/observations/${id}`, { method: 'DELETE' });
      } catch (err) {
        console.error('Delete error:', err);
      }
    }
    setObservations((prev) => {
      const next = prev.filter((o) => o.id !== id);
      try {
        localStorage.setItem('skytrace_observations', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSaveResearchNote = async (note: {
    datasetName: string;
    targetId: string;
    anomalyScore: number;
    findingsSummary: string;
    citations: string[];
  }) => {
    if (auth.currentUser) {
      try {
        const res = await authFetch('/api/research-notes', {
          method: 'POST',
          body: JSON.stringify(note),
        });
        if (res.ok) {
          const { note: saved } = await res.json();
          setResearchNotes((prev) => [saved, ...prev]);
          return;
        }
      } catch (err) {
        console.error('Research note save error:', err);
      }
    }
    const localNote: ResearchNoteRecord = {
      ...note,
      id: `local-note-${Date.now()}`,
      createdAt: new Date().toISOString(),
    };
    setResearchNotes((prev) => {
      const next = [localNote, ...prev].slice(0, 30);
      try {
        localStorage.setItem('skytrace_research_notes', JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  };

  const syncUserPatch = async (patch: Record<string, unknown>) => {
    if (!auth.currentUser) return;
    try {
      await authFetch('/api/me', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
    } catch {
      // non-blocking
    }
  };

  const notifPrefsRef = useRef(notificationPrefs);
  useEffect(() => {
    notifPrefsRef.current = notificationPrefs;
  }, [notificationPrefs]);

  useEffect(() => {
    let pending: FieldSyncPayload = {};
    let timer: number | null = null;
    const onFieldSync = (ev: Event) => {
      const detail = (ev as CustomEvent<FieldSyncPayload>).detail;
      if (!detail || typeof detail !== 'object') return;
      pending = { ...pending, ...detail };
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const batch = pending;
        pending = {};
        timer = null;
        const next: NotificationSettings = {
          ...notifPrefsRef.current,
          ...(batch.messierCheckedIds !== undefined
            ? { messierCheckedIds: batch.messierCheckedIds }
            : {}),
          ...(batch.sequencerSteps !== undefined
            ? {
                sequencerSteps:
                  batch.sequencerSteps as unknown as NotificationSettings['sequencerSteps'],
              }
            : {}),
          ...(batch.darkroomPresets !== undefined
            ? {
                darkroomPresets:
                  batch.darkroomPresets as unknown as NotificationSettings['darkroomPresets'],
              }
            : {}),
          ...(batch.customHorizon !== undefined ? { customHorizon: batch.customHorizon } : {}),
        };
        notifPrefsRef.current = next;
        setNotificationPrefs(next);
        try {
          localStorage.setItem('skytrace_notif_prefs', JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        void syncUserPatch({ notificationPrefs: next });
      }, 900);
    };
    window.addEventListener(FIELD_SYNC_EVENT, onFieldSync);
    return () => {
      window.removeEventListener(FIELD_SYNC_EVENT, onFieldSync);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  const persistNotificationPrefs = (next: NotificationSettings) => {
    notifPrefsRef.current = next;
    setNotificationPrefs(next);
    try {
      localStorage.setItem('skytrace_notif_prefs', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    syncUserPatch({ notificationPrefs: next });
  };

  const handleChangeEquipmentProfile = (eq: EquipmentProfile) => {
    persistNotificationPrefs({
      ...notificationPrefs,
      equipmentProfile: eq,
    });
  };

  const handleToggleClaimQuest = (questId: string) => {
    const cur = notificationPrefs.completedQuestIds ?? [];
    const nextIds = cur.includes(questId) ? cur.filter((id) => id !== questId) : [...cur, questId];
    persistNotificationPrefs({
      ...notificationPrefs,
      completedQuestIds: nextIds,
    });
  };

  const alertNoticeTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (alertNoticeTimerRef.current) {
        window.clearTimeout(alertNoticeTimerRef.current);
        alertNoticeTimerRef.current = null;
      }
    };
  }, []);

  const handleScheduleSatPassAlert = async (pass: PredictedSatellitePass) => {
    const nextCategories = notificationPrefs.categories.includes('iss_passes')
      ? notificationPrefs.categories
      : [...notificationPrefs.categories, 'iss_passes'];
    let pushGranted = typeof Notification !== 'undefined' && Notification.permission === 'granted';
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission();
        pushGranted = perm === 'granted';
      } catch {
        // ignore
      }
    }
    persistNotificationPrefs({
      ...notificationPrefs,
      enabled: true,
      pushEnabled: pushGranted || Boolean(notificationPrefs.pushEnabled),
      categories: nextCategories,
    });
    setAlertStatusNotice(
      `Pass alert armed for ${pass.satName} (${pass.maxLabel}, ${pass.maxAltDeg}° peak${pushGranted ? ' · push active' : ''}).`,
    );
    if (alertNoticeTimerRef.current) window.clearTimeout(alertNoticeTimerRef.current);
    alertNoticeTimerRef.current = window.setTimeout(() => {
      alertNoticeTimerRef.current = null;
      setAlertStatusNotice(null);
    }, 5000);
    if (pushGranted && typeof Notification !== 'undefined') {
      try {
        new Notification(`Alert Armed: ${pass.satName}`, {
          body: `${pass.aosLabel} · Peak ${pass.maxAltDeg}° at ${pass.maxLabel} over ${activeLocation.city}.`,
        });
      } catch {
        // ignore
      }
    }
  };

  const handleToggleFollow = (name: string) => {
    const next = followedObjects.includes(name)
      ? followedObjects.filter((n) => n !== name)
      : [...followedObjects, name];
    setFollowedObjects(next);
    try {
      localStorage.setItem('skytrace_followed_objects', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    syncUserPatch({ followedObjects: next });
  };

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In cancelled.');
    }
  };

  // Stage 1 & 2: Earth Sunrise Photo & SkyTrace Logo Intro -> Smooth Cross-Fade -> Interactive 3D Earth Location Selection
  if (stage === 'intro' || stage === 'onboarding') {
    return (
      <CosmicEntryStage
        mode={stage}
        onIntroComplete={() => setStage('onboarding')}
        initialLocation={location}
        onConfirmLocation={handleConfirmLocation}
      />
    );
  }

  // Stage 3: Main SkyTrace Landscape Observatory Platform
  return (
    <div className="relative min-h-screen w-full bg-[#040610] text-slate-100 flex flex-row overflow-x-clip">
      {/* Full-Viewport Deep Space Earth Horizon & Galaxy Backdrop (matching SkyTrace reference screenshot) */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden transform-gpu">
        <img
          src="/src/assets/images/skytrace_hero_horizon_1797070060737.jpg"
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover object-[50%_26%] opacity-85"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#040611]/90 via-[#050a1c]/35 to-[#040611]/75" />
        <div className="absolute inset-0 bg-gradient-to-b from-[#040611]/55 via-transparent to-[#03050e]/92" />
      </div>

      {/* Landscape-first Prompt Overlay on Portrait Phones (dismissible, never breaks portrait) */}
      {isPortraitPhone && !bypassPortraitOverlay && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#040610]/96 p-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-sky-400/40 bg-sky-500/15">
            <RotateCw className="h-8 w-8 text-sky-300" />
          </div>
          <h2 className="mt-5 font-display text-xl font-bold text-white">
            Rotate to Landscape Mode
          </h2>
          <p className="mt-2 max-w-xs text-xs text-slate-300 leading-relaxed">
            SkyTrace is designed as a widescreen landscape observatory for star maps, Earth horizon views, and side-by-side astrophotography analysis.
          </p>
          <button
            onClick={() => setBypassPortraitOverlay(true)}
            className="mt-6 rounded-xl border border-white/15 bg-white/10 px-5 py-2.5 text-xs font-medium text-slate-200 hover:bg-white/15"
          >
            Continue in Portrait Anyway
          </button>
        </div>
      )}

      {/* LEFT SIDEBAR — Compact icon rail slid left by default; expands smoothly when clicking logo */}
      <aside
        className={`relative z-20 flex flex-col justify-between border-r border-white/[0.08] bg-[#040713]/94 py-4 shrink-0 sticky top-0 h-screen max-sm:hidden transition-[width] duration-200 ease-out overflow-hidden ${
          sidebarOpen ? 'w-56 px-3' : 'w-[70px] px-2'
        }`}
      >
        <div className="space-y-5">
          {/* SkyTrace Emblem & Toggle */}
          <div className="relative flex flex-col items-center">
            <button
              onClick={() => setSidebarOpen((open) => !open)}
              aria-expanded={sidebarOpen}
              aria-label={sidebarOpen ? 'Collapse navigation menu' : 'Expand SkyTrace navigation menu'}
              title={sidebarOpen ? 'Collapse menu' : 'Click to open SkyTrace menu'}
              className="group flex flex-col items-center text-center w-full pt-1 focus:outline-none"
            >
              <div className="transition-transform duration-200 group-hover:scale-105">
                <SkyTraceEmblem size={sidebarOpen ? 46 : 40} />
              </div>
              {sidebarOpen && (
                <>
                  <span className="mt-1.5 font-display text-xl font-bold tracking-wide text-white leading-none">
                    SkyTrace
                  </span>
                  <span className="mt-1 text-[10px] tracking-[0.12em] text-slate-300/80 whitespace-nowrap">
                    Explore · Discover · Understand
                  </span>
                </>
              )}
            </button>
            {sidebarOpen && (
              <button
                onClick={() => setSidebarOpen(false)}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                className="absolute right-0 top-1 flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <nav aria-label="Primary Navigation" className="space-y-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  title={item.label}
                  aria-label={item.label}
                  className={`flex min-h-[42px] w-full items-center rounded-xl py-2 text-xs lg:text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
                    sidebarOpen ? 'justify-start gap-3 px-3.5' : 'justify-center px-0'
                  } ${
                    active
                      ? 'bg-gradient-to-r from-[#2c82ff]/90 via-[#4b63ff]/80 to-[#6d42ff]/65 text-white border border-sky-300/65 shadow-[0_0_24px_rgba(56,189,248,0.45)]'
                      : 'text-slate-300/90 hover:bg-white/5 hover:text-white border border-transparent'
                  }`}
                >
                  <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
                  {sidebarOpen && <span>{item.label}</span>}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Spiral Accent + Settings Icon/Card */}
        <div className="space-y-2.5 pt-2">
          <div
            className={`relative mx-auto overflow-hidden rounded-full opacity-60 pointer-events-none transition-[width,height] duration-200 ${
              sidebarOpen ? 'h-14 w-24' : 'h-10 w-10'
            }`}
          >
            <img
              src="/src/assets/images/andromeda_galaxy_card_1797070061911.jpg"
              alt=""
              decoding="async"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#040713] via-transparent to-[#040713]" />
          </div>

          <button
            onClick={() => setActiveTab('settings')}
            title="Settings"
            aria-label="Settings"
            className={`flex min-h-[42px] w-full items-center rounded-xl py-2 text-xs lg:text-sm font-medium border transition ${
              sidebarOpen ? 'justify-start gap-3 px-3.5' : 'justify-center px-0'
            } ${
              activeTab === 'settings'
                ? 'border-sky-400/60 bg-sky-500/25 text-white'
                : 'border-white/15 bg-[#0a0f24]/80 text-slate-300 hover:border-white/30 hover:text-white'
            }`}
          >
            <Settings className="h-[18px] w-[18px] shrink-0 text-slate-300" />
            {sidebarOpen && <span>Settings</span>}
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT AREA */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0 pb-24 sm:pb-6">
        {/* TOP FLOATING PILL BAR (Location, Weather, Moon Phase, Install, Bell, Profile) */}
        <header className="px-4 pt-3 pb-1.5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <button
                onClick={() => setStage('onboarding')}
                className="sky-pill flex min-h-[38px] items-center gap-2 rounded-2xl px-3.5 py-1.5 text-slate-100 hover:border-sky-400/50 transition max-w-[270px]"
                title={`Coordinates: ${activeLocation.latitude.toFixed(6)}°, ${activeLocation.longitude.toFixed(6)}° — click to change`}
              >
                <MapPin className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                <div className="min-w-0 text-left leading-tight">
                  <p className="truncate font-medium">{activeLocation.label}</p>
                  {activeLocation.source === 'browser-gps' && (
                    <p className="truncate font-mono text-[10px] text-sky-300 tabular-nums">
                      {activeLocation.latitude.toFixed(5)}°, {activeLocation.longitude.toFixed(5)}°
                      {activeLocation.accuracyMeters ? ` · ±${activeLocation.accuracyMeters}m` : ''}
                    </p>
                  )}
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              </button>

              <div className="sky-pill hidden sm:flex min-h-[38px] items-center gap-2 rounded-2xl px-3.5 py-1.5 text-slate-200">
                <Cloud className="h-4 w-4 text-sky-300 shrink-0" />
                <div className="leading-tight">
                  <p className="font-mono text-xs font-semibold text-white tabular-nums">
                    {weather && weather.temperatureC !== null ? `${weather.temperatureC}°C` : '--°C'}
                  </p>
                  <p className="text-[10px] text-slate-300">
                    {weather?.conditionLabel ?? 'Weather offline'}
                  </p>
                </div>
              </div>

              <div className="sky-pill hidden sm:flex min-h-[38px] items-center gap-2 rounded-2xl px-3.5 py-1.5 text-slate-200">
                <Moon className="h-4 w-4 text-slate-200 shrink-0" />
                <div className="leading-tight">
                  <p className="text-[11px] font-medium text-white">{skyState.moon.phaseName}</p>
                  <p className="font-mono text-[10px] text-slate-300 tabular-nums">
                    {skyState.moon.illuminationPct}%
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                aria-label="Open command palette"
                title="Quick Search & Commands (Ctrl/⌘K)"
                className="sky-pill flex h-10 items-center gap-1.5 rounded-full px-3 text-xs text-slate-200 hover:border-sky-400/50 whitespace-nowrap shrink-0"
              >
                <Search className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                <span className="hidden xl:inline font-mono text-[10.5px] text-slate-400">⌘K</span>
              </button>
              <button
                type="button"
                onClick={() => void toggleWakeLock()}
                aria-pressed={wakeLockActive}
                aria-label={wakeLockActive ? 'Release screen wake lock' : 'Keep screen awake for field observing'}
                title={wakeLockActive ? 'Screen Wake Lock: ON (won’t sleep)' : 'Keep Screen Awake (field observing)'}
                className={`sky-pill hidden sm:flex h-10 w-10 items-center justify-center rounded-full transition ${
                  wakeLockActive
                    ? 'border-amber-400/80 text-amber-300'
                    : 'text-slate-200 hover:border-amber-400/50 hover:text-amber-200'
                }`}
              >
                <Sun className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setNightVision((v) => !v)}
                aria-pressed={nightVision}
                aria-label={nightVision ? 'Turn off red night-vision mode' : 'Turn on red night-vision mode'}
                title={nightVision ? 'Red night-vision mode: ON' : 'Red night-vision mode (preserves dark eyesight)'}
                className={`sky-pill flex h-10 w-10 items-center justify-center rounded-full transition ${
                  nightVision
                    ? 'border-rose-400/80 text-rose-300'
                    : 'text-slate-200 hover:border-rose-400/50 hover:text-rose-200'
                }`}
              >
                <Eye className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setVoiceCopilotOpen((v) => !v)}
                aria-pressed={voiceCopilotOpen}
                aria-label="Toggle hands-free Voice Copilot"
                title="Hands-Free Voice Copilot"
                className={`sky-pill flex h-10 w-10 items-center justify-center rounded-full transition ${
                  voiceCopilotOpen
                    ? 'border-sky-400/80 text-sky-200'
                    : 'text-slate-200 hover:border-sky-400/50'
                }`}
              >
                <Mic className="h-4 w-4" />
              </button>
              <button
                onClick={() => {
                  setLiveCameraSignal((s) => s + 1);
                  setActiveTab('astrovision');
                }}
                title="Open Live Sky / Telescope Eyepiece Footage"
                className="sky-pill flex h-10 items-center gap-1.5 rounded-full border-emerald-400/40 px-3 text-xs font-semibold text-emerald-200 hover:border-emerald-400/70 whitespace-nowrap shrink-0"
              >
                <Video className="h-3.5 w-3.5 text-emerald-300 shrink-0" />
                <span className="hidden md:inline">Live Feed</span>
              </button>
              <PWAInstallButton compact />
              <div className="relative" ref={notifContainerRef}>
                <button
                  onClick={() => setShowNotifPanel((v) => !v)}
                  aria-label="Notifications"
                  className="sky-pill relative flex h-10 w-10 items-center justify-center rounded-full text-slate-200 hover:border-sky-400/50"
                >
                  <Bell className="h-4 w-4" />
                  {activeAlerts.length > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-400 px-1 font-mono text-[10px] font-bold text-slate-950">
                      {activeAlerts.length}
                    </span>
                  )}
                </button>

                {showNotifPanel && (
                  <div className="sky-panel absolute right-0 mt-2 w-80 rounded-2xl p-4 z-50 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-display text-sm font-semibold text-white">Sky Alerts</span>
                      <button onClick={() => setShowNotifPanel(false)} className="text-slate-400 hover:text-white">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    {activeAlerts.length === 0 ? (
                      <p className="text-xs text-slate-400">No active sky alerts right now.</p>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {activeAlerts.map((a) => (
                          <div key={a.id} className="rounded-xl bg-slate-950/75 p-2.5 border border-white/10 text-xs">
                            <p className="font-semibold text-sky-200">{a.title}</p>
                            <p className="mt-0.5 text-[11px] text-slate-400">{a.detail}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    <button
                      onClick={() => {
                        setShowNotifPanel(false);
                        setActiveTab('settings');
                      }}
                      className="w-full rounded-lg bg-white/5 py-1.5 text-xs text-sky-300 hover:bg-white/10"
                    >
                      Configure Notification Rules
                    </button>
                  </div>
                )}
              </div>

              {fbUser ? (
                <button
                  onClick={() => setActiveTab('settings')}
                  title={fbUser.displayName || fbUser.email || 'Profile'}
                  className="sky-pill flex h-10 items-center gap-2 rounded-full px-3 text-xs font-medium text-white hover:border-sky-400/50 whitespace-nowrap shrink-0"
                >
                  <UserCircle2 className="h-5 w-5 text-sky-300 shrink-0" />
                  <span className="hidden lg:inline max-w-[110px] truncate">
                    {fbUser.displayName || fbUser.email}
                  </span>
                </button>
              ) : (
                <button
                  onClick={handleSignIn}
                  className="sky-pill flex h-10 items-center gap-2 rounded-full px-3.5 text-xs font-semibold text-sky-100 hover:border-sky-400/60 whitespace-nowrap shrink-0"
                >
                  <LogIn className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                  <span>Sign In</span>
                </button>
              )}
            </div>
          </div>

          {authError && <p className="mt-1.5 text-xs text-amber-300">{authError}</p>}
          {alertStatusNotice && (
            <p className="mt-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 py-1.5 text-xs text-cyan-100">
              {alertStatusNotice}
            </p>
          )}
        </header>

        {/* ACTIVE TAB VIEW */}
        <main className="flex-1 px-4 py-1.5 sm:px-5 w-full">
          <TabErrorBoundary tabKey={activeTab}>
            <Suspense
              fallback={
                <div className="sky-panel rounded-2xl p-8 text-center text-xs text-slate-400 my-4">
                  Loading module…
                </div>
              }
            >
            <div key={activeTab} className="animate-view-enter">
              {activeTab === 'home' && (
              <HomeDashboard
                userName={fbUser?.displayName ?? null}
                location={activeLocation}
                weather={weather}
                skyState={skyState}
                events={upcomingEvents}
                observations={observations}
                onNavigate={(tab) => {
                  if (tab === 'calendar') {
                    setCalendarFocus({ mode: 'timeline', dateKey: null });
                  }
                  setActiveTab(tab);
                }}
                onOpenCalendarDay={(dateKey) => {
                  setCalendarFocus({ mode: 'calendar', dateKey });
                  setActiveTab('calendar');
                }}
                onSelectExploreObject={(objId) => {
                  setExplorerObjectId(objId);
                  setActiveTab('explorer');
                }}
                onDropAstrophoto={(dataUrl, fileName) => {
                  setPendingAstroImage({ dataUrl, fileName });
                  setActiveTab('astrovision');
                }}
                onOpenObservation={(obs) => {
                  setSelectedObservation(obs);
                  setActiveTab('observatory');
                }}
                onOpenAssistant={() => setShowAssistantModal(true)}
                onOpenLiveCamera={() => {
                  setLiveCameraSignal((s) => s + 1);
                  setActiveTab('astrovision');
                }}
                followedCount={followedObjects.length}
                equipmentProfile={equipmentProfile}
                nextSatPass={predictedSatPasses[0] ?? null}
                questsCompletedCount={completedQuestsCount}
                questsTotalCount={observingQuests.length}
              />
            )}

            {activeTab === 'explorer' && (
              <SkyExplorer
                location={activeLocation}
                weather={weather}
                initialSelectedObjectId={explorerObjectId}
                initialSubTab={explorerSubTab}
                followedObjects={followedObjects}
                onToggleFollow={handleToggleFollow}
                equipmentProfile={equipmentProfile}
                observations={observations}
                onScheduleSatPassAlert={handleScheduleSatPassAlert}
              />
            )}

            {activeTab === 'astrovision' && (
              <AstroVisionLab
                location={activeLocation}
                weather={weather}
                moonPhase={skyState.moon.phaseName}
                moonIlluminationPct={skyState.moon.illuminationPct}
                pendingImage={pendingAstroImage}
                onClearPendingImage={() => setPendingAstroImage(null)}
                onAutoSaveObservation={handleSaveObservation}
                openLiveSignal={liveCameraSignal}
                onConsumeLiveSignal={() => setLiveCameraSignal(0)}
                equipmentProfile={equipmentProfile}
                onRegisterVoiceHandler={handleRegisterVoiceHandler}
                onOpenVoiceCopilot={() => setVoiceCopilotOpen(true)}
              />
            )}

            {activeTab === 'research' && (
              <ResearchLab
                isSignedIn={Boolean(fbUser)}
                savedNotes={researchNotes}
                onSaveResearchNote={handleSaveResearchNote}
              />
            )}

            {activeTab === 'calendar' && (
              <CosmicCalendar
                events={upcomingEvents}
                location={activeLocation}
                initialViewMode={calendarFocus.mode}
                initialSelectedDateKey={calendarFocus.dateKey}
              />
            )}

            {activeTab === 'observatory' && (
              <MyObservatory
                observations={observations}
                location={activeLocation}
                weather={weather}
                moonPhase={skyState.moon.phaseName}
                moonIlluminationPct={skyState.moon.illuminationPct}
                locationPrivacy={locationPrivacy}
                onChangeLocationPrivacy={(p) => {
                  setLocationPrivacy(p);
                  syncUserPatch({ locationPrivacy: p });
                }}
                onAddManualObservation={handleSaveObservation}
                onDeleteObservation={handleDeleteObservation}
                selectedObservation={selectedObservation}
                onSelectObservation={setSelectedObservation}
                followedObjects={followedObjects}
                onToggleFollow={handleToggleFollow}
                onInspectTarget={(targetNameOrId) => {
                  const match = skyState.bodies.find(
                    (b) => b.name === targetNameOrId || b.id === targetNameOrId,
                  );
                  if (match) setExplorerObjectId(match.id);
                  setExplorerSubTab('skymap');
                  setActiveTab('explorer');
                }}
                equipmentProfile={equipmentProfile}
                completedQuestIds={completedQuestIds}
                onToggleClaimQuest={handleToggleClaimQuest}
                onNavigateTab={(tab) => setActiveTab(tab)}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                user={
                  fbUser
                    ? { uid: fbUser.uid, email: fbUser.email, displayName: fbUser.displayName }
                    : null
                }
                onSignIn={handleSignIn}
                onSignOut={() => logOut()}
                location={activeLocation}
                onChangeLocation={() => setStage('onboarding')}
                locationPrivacy={locationPrivacy}
                onChangeLocationPrivacy={(p) => {
                  setLocationPrivacy(p);
                  syncUserPatch({ locationPrivacy: p });
                }}
                notificationPrefs={notificationPrefs}
                onChangeNotificationPrefs={persistNotificationPrefs}
                equipmentProfile={equipmentProfile}
                onChangeEquipmentProfile={handleChangeEquipmentProfile}
                followedObjects={followedObjects}
                onToggleFollow={handleToggleFollow}
                onReplayIntro={() => setStage('intro')}
              />
            )}
            </div>
            </Suspense>
          </TabErrorBoundary>
        </main>
      </div>

      {/* SkyTrace AI Assistant Modal (triggered from Home AI Card) */}
      {showAssistantModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAssistantModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4"
        >
          <div className="animate-view-enter relative w-full max-w-2xl">
            <button
              onClick={() => setShowAssistantModal(false)}
              aria-label="Close SkyTrace AI Assistant"
              className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-slate-300 hover:bg-white/20 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
            <Suspense
              fallback={
                <div className="sky-panel rounded-2xl p-8 text-center text-xs text-slate-400">
                  Loading assistant…
                </div>
              }
            >
              <SkyTraceAssistant
                location={activeLocation}
                weather={weather}
                moonPhase={skyState.moon.phaseName}
                moonIlluminationPct={skyState.moon.illuminationPct}
                visibleHighlights={skyState.bodies
                  .filter((b) => b.visibleNow)
                  .slice(0, 5)
                  .map((v) => `${v.name} (${v.altitudeDeg}° alt)`)}
              />
            </Suspense>
          </div>
        </div>
      )}

      {/* Portrait Fallback Bottom Navigation (hidden in landscape & desktop where left sidebar is shown) */}
      <nav
        aria-label="Mobile Navigation"
        className="fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t border-white/10 bg-[#050816]/96 px-1 py-1 sm:hidden overflow-x-auto"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              aria-label={item.label}
              className={`flex min-h-[42px] min-w-[44px] flex-1 flex-col items-center justify-center rounded-xl px-1.5 py-1 transition ${
                active ? 'text-sky-300 bg-sky-500/15' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="mt-0.5 text-[9.5px] font-medium whitespace-nowrap">{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          onClick={() => setActiveTab('settings')}
          aria-label="Settings"
          className={`flex min-h-[42px] min-w-[44px] flex-1 flex-col items-center justify-center rounded-xl px-1.5 py-1 transition ${
            activeTab === 'settings' ? 'text-violet-300 bg-violet-500/15' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Settings className="h-4 w-4" />
          <span className="mt-0.5 text-[9.5px] font-medium whitespace-nowrap">Settings</span>
        </button>
      </nav>

      {voiceCopilotOpen && (
        <Suspense fallback={null}>
          <VoiceCopilot
            open={voiceCopilotOpen}
            onClose={() => setVoiceCopilotOpen(false)}
            nightVision={nightVision}
            onSetNightVision={setNightVision}
            onNavigateTab={setActiveTab}
            onRunTelescopeCommand={handleRunVoiceTelescopeCommand}
            context={{
              locationName: activeLocation.label,
              weatherSummary: weather ? `${weather.temperatureC}°C, ${weather.conditionLabel}` : undefined,
              cloudCoverPct: weather?.cloudCoverPct ?? undefined,
              moonPhase: skyState.moon.phaseName,
              moonIlluminationPct: skyState.moon.illuminationPct,
              visibleHighlights: skyState.bodies
                .filter((b) => b.visibleNow)
                .slice(0, 6)
                .map((v) => `${v.name} (${v.altitudeDeg}° alt)`),
            }}
          />
        </Suspense>
      )}

      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            bodies={skyState.bodies}
            nightVision={nightVision}
            wakeLockActive={wakeLockActive}
            onNavigate={(tab) => {
              if (tab === 'explorer') setExplorerSubTab('skymap');
              setActiveTab(tab);
            }}
            onSelectObject={(id) => {
              setExplorerObjectId(id);
              setExplorerSubTab('skymap');
              setActiveTab('explorer');
            }}
            onOpenFramingFor={(id) => {
              if (id) setExplorerObjectId(id);
              setExplorerSubTab('framing');
              setActiveTab('explorer');
            }}
            onToggleNightVision={() => setNightVision((v) => !v)}
            onToggleWakeLock={() => void toggleWakeLock()}
            onOpenVoiceCopilot={() => setVoiceCopilotOpen(true)}
            onOpenLiveFeed={() => {
              setLiveCameraSignal((s) => s + 1);
              setActiveTab('astrovision');
            }}
            onOpenAssistant={() => setShowAssistantModal(true)}
          />
        </Suspense>
      )}

      {nightVision && (
        <>
          <div className="night-vision-backdrop" aria-hidden="true" />
          <div className="night-vision-tint" aria-hidden="true" />
        </>
      )}

      <OfflineIndicator />
    </div>
  );
}
