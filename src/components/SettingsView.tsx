// src/components/SettingsView.tsx
import React from 'react';
import {
  Bell,
  BellRing,
  CheckCircle2,
  Film,
  LogIn,
  LogOut,
  MapPin,
  Send,
  Shield,
  Smartphone,
  Telescope,
} from 'lucide-react';
import type { ObserverLocation } from '../lib/astronomy.ts';
import { computeEquipmentMetrics, EQUIPMENT_PRESETS } from '../lib/satellitesAndQuests.ts';
import type { EquipmentProfile, NotificationSettings } from '../types/skytrace.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface SettingsViewProps {
  user: { uid: string; email: string | null; displayName: string | null } | null;
  onSignIn: () => void;
  onSignOut: () => void;
  location: ObserverLocation;
  onChangeLocation: () => void;
  locationPrivacy: 'exact' | 'city' | 'hidden';
  onChangeLocationPrivacy: (p: 'exact' | 'city' | 'hidden') => void;
  notificationPrefs: NotificationSettings;
  onChangeNotificationPrefs: (prefs: NotificationSettings) => void;
  equipmentProfile: EquipmentProfile;
  onChangeEquipmentProfile: (eq: EquipmentProfile) => void;
  followedObjects: string[];
  onToggleFollow: (name: string) => void;
  onReplayIntro: () => void;
}

const NOTIF_CATEGORIES = [
  { id: 'meteor_showers', label: 'Upcoming Meteor Showers' },
  { id: 'clear_sky', label: 'Clear-Sky Observation Windows' },
  { id: 'planets', label: 'Planetary Visibility Peaks' },
  { id: 'eclipses', label: 'Lunar & Solar Eclipses' },
  { id: 'iss_passes', label: 'ISS Orbital Telemetry Alerts' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  onSignIn,
  onSignOut,
  location,
  onChangeLocation,
  locationPrivacy,
  onChangeLocationPrivacy,
  notificationPrefs,
  onChangeNotificationPrefs,
  equipmentProfile,
  onChangeEquipmentProfile,
  followedObjects,
  onToggleFollow,
  onReplayIntro,
}) => {
  const [pushStatus, setPushStatus] = React.useState<string>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  );
  const [pushNotice, setPushNotice] = React.useState<string | null>(null);

  const gearMetrics = computeEquipmentMetrics(equipmentProfile);

  const toggleCategory = (id: string) => {
    const exists = notificationPrefs.categories.includes(id);
    onChangeNotificationPrefs({
      ...notificationPrefs,
      categories: exists
        ? notificationPrefs.categories.filter((c) => c !== id)
        : [...notificationPrefs.categories, id],
    });
  };

  const handleEnablePush = async () => {
    setPushNotice(null);
    if (typeof Notification === 'undefined') {
      setPushStatus('unsupported');
      setPushNotice('System browser notifications are not supported in this browser environment.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setPushStatus(perm);
      onChangeNotificationPrefs({
        ...notificationPrefs,
        enabled: perm === 'granted' ? true : notificationPrefs.enabled,
        pushEnabled: perm === 'granted',
      });
      setPushNotice(
        perm === 'granted'
          ? 'Browser push alerts enabled and synced to your observatory preferences.'
          : 'Notification permission was denied in browser settings.',
      );
    } catch {
      setPushNotice('Unable to request notification permission right now.');
    }
  };

  const handleSendTestPush = async () => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      setPushNotice('Grant browser notification permission first before sending a test alert.');
      return;
    }
    const title = `SkyTrace Test Alert · ${location.city}`;
    const body = `Clear-sky telemetry active for ${equipmentProfile.name} (${gearMetrics.summaryLabel}).`;
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, {
            body,
            icon: '/pwa-192x192.png',
            tag: 'skytrace-test-alert',
          });
          setPushNotice('Service worker push notification dispatched.');
          return;
        }
      }
      new Notification(title, { body });
      setPushNotice('Browser desktop sky alert dispatched.');
    } catch {
      setPushNotice('Alert triggered (check OS/browser Do Not Disturb if banner was suppressed).');
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-white">Observatory Settings</h1>
        <p className="text-xs text-slate-400">
          Manage Cloud SQL observatory sync, smart astronomical notifications, privacy, and mobile PWA installation
        </p>
      </div>

      {/* Account & Cloud Sync */}
      <div className="sky-panel rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-white">Observatory Account & PostgreSQL Sync</h2>
          <p className="text-xs text-slate-400">
            {user
              ? `Signed in as ${user.displayName || user.email} — observations and research reports sync automatically.`
              : 'Sign in with Google to synchronize My Observatory records, preferences, and research reports across devices.'}
          </p>
        </div>
        {user ? (
          <button
            onClick={onSignOut}
            className="flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        ) : (
          <button
            onClick={onSignIn}
            className="flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:brightness-110"
          >
            <LogIn className="h-4 w-4" />
            <span>Sign In with Google</span>
          </button>
        )}
      </div>

      {/* Location & Privacy */}
      <div className="sky-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <MapPin className="h-4 w-4 text-sky-400" />
            <div>
              <h2 className="font-display text-base font-semibold text-white">Observatory Site & Privacy</h2>
              <p className="text-xs text-slate-400">
                Active site: {location.label}{' '}
                <span className="font-mono text-sky-300 tabular-nums">
                  ({location.latitude.toFixed(6)}°, {location.longitude.toFixed(6)}°
                  {location.accuracyMeters ? ` · ±${location.accuracyMeters}m` : ''})
                </span>
              </p>
            </div>
          </div>
          <button
            onClick={onChangeLocation}
            className="rounded-xl border border-sky-400/35 bg-sky-500/15 px-4 py-2 text-xs font-medium text-sky-100 hover:bg-sky-500/25"
          >
            Change Location
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <Shield className="h-4 w-4 text-violet-300" />
            <span>Observation Log Location Privacy</span>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-slate-950/80 p-1">
            {(['city', 'exact', 'hidden'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => onChangeLocationPrivacy(mode)}
                className={`rounded-md px-3 py-1.5 capitalize transition ${
                  locationPrivacy === mode ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-white'
                }`}
              >
                {mode === 'city' ? 'City Only' : mode === 'exact' ? 'Exact Coordinates' : 'Hidden'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Telescope & Binocular Gear Profile */}
      <div className="sky-panel rounded-2xl p-5 space-y-4 border border-sky-400/20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Telescope className="h-4 w-4 text-sky-400" />
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Telescope &amp; Binocular Gear Profile
              </h2>
              <p className="text-xs text-slate-400">
                Powers the True FOV reticle ring in 3D Sky Dome, gear-matched object filters, and AstroVision equipment metadata
              </p>
            </div>
          </div>
          <span className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-3 py-1 font-mono text-[11px] font-semibold text-sky-200 tabular-nums">
            {equipmentProfile.name}
          </span>
        </div>

        {/* 1-Tap Presets */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-5 text-xs">
          {EQUIPMENT_PRESETS.map((preset) => {
            const active = equipmentProfile.id === preset.id;
            const pm = computeEquipmentMetrics(preset);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChangeEquipmentProfile({ ...preset })}
                className={`rounded-xl border p-2.5 text-left transition ${
                  active
                    ? 'border-sky-400/60 bg-sky-500/20 text-white'
                    : 'border-white/10 bg-slate-950/60 text-slate-300 hover:border-white/25'
                }`}
              >
                <p className="font-semibold text-[11px] leading-snug">{preset.name}</p>
                <p className="mt-1 font-mono text-[10px] text-sky-300 tabular-nums">
                  {pm.magnification}× · {pm.trueFovDeg}° FOV
                </p>
              </button>
            );
          })}
        </div>

        {/* Fine-Grained Optical Rig Calibration */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 text-xs">
          <div>
            <label className="block text-slate-400 mb-1">Aperture (mm)</label>
            <input
              type="number"
              min={7}
              max={600}
              value={equipmentProfile.apertureMm}
              onChange={(e) =>
                onChangeEquipmentProfile({
                  ...equipmentProfile,
                  id: 'custom',
                  name: `Custom ${Number(e.target.value) || 80}mm Setup`,
                  type: Number(e.target.value) <= 10 ? 'naked-eye' : equipmentProfile.type === 'naked-eye' ? 'telescope' : equipmentProfile.type,
                  apertureMm: Math.max(7, Math.min(600, Number(e.target.value) || 80)),
                })
              }
              className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Focal Length (mm)</label>
            <input
              type="number"
              min={15}
              max={5000}
              value={equipmentProfile.focalLengthMm}
              onChange={(e) =>
                onChangeEquipmentProfile({
                  ...equipmentProfile,
                  id: 'custom',
                  focalLengthMm: Math.max(15, Math.min(5000, Number(e.target.value) || 480)),
                })
              }
              className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Eyepiece (mm)</label>
            <input
              type="number"
              min={2}
              max={55}
              value={equipmentProfile.eyepieceMm}
              onChange={(e) =>
                onChangeEquipmentProfile({
                  ...equipmentProfile,
                  id: 'custom',
                  eyepieceMm: Math.max(2, Math.min(55, Number(e.target.value) || 20)),
                })
              }
              className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Barlow Lens</label>
            <select
              value={equipmentProfile.barlowMultiplier}
              onChange={(e) =>
                onChangeEquipmentProfile({
                  ...equipmentProfile,
                  id: 'custom',
                  barlowMultiplier: Number(e.target.value) as 1 | 2 | 3,
                })
              }
              className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white font-mono"
            >
              <option value={1}>1× (None)</option>
              <option value={2}>2× Barlow</option>
              <option value={3}>3× Barlow</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Eyepiece AFOV (°)</label>
            <input
              type="number"
              min={30}
              max={110}
              value={equipmentProfile.apparentFovDeg}
              onChange={(e) =>
                onChangeEquipmentProfile({
                  ...equipmentProfile,
                  id: 'custom',
                  apparentFovDeg: Math.max(30, Math.min(110, Number(e.target.value) || 52)),
                })
              }
              className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white font-mono tabular-nums"
            />
          </div>
        </div>

        {/* Live Calculated Optical Performance */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 rounded-xl border border-white/10 bg-slate-950/70 p-3 font-mono text-xs tabular-nums">
          <div>
            <span className="font-sans text-[10px] text-slate-400 block">Magnification</span>
            <span className="text-sky-300 font-semibold">{gearMetrics.magnification}×</span>
          </div>
          <div>
            <span className="font-sans text-[10px] text-slate-400 block">True Sky FOV</span>
            <span className="text-cyan-300 font-semibold">{gearMetrics.trueFovDeg}°</span>
          </div>
          <div>
            <span className="font-sans text-[10px] text-slate-400 block">Limiting Mag</span>
            <span className="text-emerald-300 font-semibold">{gearMetrics.limitingMag} mag</span>
          </div>
          <div>
            <span className="font-sans text-[10px] text-slate-400 block">Exit Pupil / Light Gain</span>
            <span className="text-violet-300 font-semibold">
              {gearMetrics.exitPupilMm}mm · {gearMetrics.lightGatheringRatio}× eye
            </span>
          </div>
        </div>
      </div>

      {/* Smart Notifications */}
      <div className="sky-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="h-4 w-4 text-violet-300" />
            <div>
              <h2 className="font-display text-base font-semibold text-white">Smart Astronomical Notifications</h2>
              <p className="text-xs text-slate-400">
                Configure alert categories, browser push delivery, quiet hours, and followed celestial objects
              </p>
            </div>
          </div>

          <button
            onClick={() =>
              onChangeNotificationPrefs({ ...notificationPrefs, enabled: !notificationPrefs.enabled })
            }
            className={`rounded-xl px-4 py-2 text-xs font-semibold border transition ${
              notificationPrefs.enabled
                ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-100'
                : 'border-white/15 bg-white/5 text-slate-400'
            }`}
          >
            {notificationPrefs.enabled ? 'Alerts Enabled' : 'Alerts Paused'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
          {NOTIF_CATEGORIES.map((cat) => {
            const active = notificationPrefs.categories.includes(cat.id);
            return (
              <button
                key={cat.id}
                onClick={() => toggleCategory(cat.id)}
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
                  active
                    ? 'border-sky-400/40 bg-sky-500/15 text-sky-100'
                    : 'border-white/10 bg-slate-950/60 text-slate-400'
                }`}
              >
                <span>{cat.label}</span>
                <span className="font-mono text-[11px]">{active ? 'ON' : 'OFF'}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs pt-1">
          <div>
            <label className="block text-slate-400 mb-1">Quiet Hours Start</label>
            <input
              type="time"
              value={notificationPrefs.quietStart}
              onChange={(e) =>
                onChangeNotificationPrefs({ ...notificationPrefs, quietStart: e.target.value })
              }
              className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Quiet Hours End</label>
            <input
              type="time"
              value={notificationPrefs.quietEnd}
              onChange={(e) =>
                onChangeNotificationPrefs({ ...notificationPrefs, quietEnd: e.target.value })
              }
              className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Frequency</label>
            <select
              value={notificationPrefs.frequency}
              onChange={(e) =>
                onChangeNotificationPrefs({
                  ...notificationPrefs,
                  frequency: e.target.value as NotificationSettings['frequency'],
                })
              }
              className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white"
            >
              <option value="realtime">Realtime Windows</option>
              <option value="daily">Daily Briefing</option>
              <option value="weekly">Weekly Summary</option>
            </select>
          </div>
        </div>

        {/* Browser / PWA Push Notification Delivery */}
        <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3.5 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-cyan-300" />
              <div>
                <p className="font-semibold text-white">System Browser &amp; ISS Pass Push Alerts</p>
                <p className="text-[11px] text-slate-400">
                  Status:{' '}
                  <span className="font-mono text-cyan-300 uppercase">
                    {pushStatus === 'granted' && notificationPrefs.pushEnabled
                      ? 'Active & Armed'
                      : pushStatus === 'granted'
                        ? 'Permission Granted'
                        : pushStatus}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleEnablePush}
                className="flex items-center gap-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/20 px-3 py-1.5 font-semibold text-cyan-100 hover:bg-cyan-500/30"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {pushStatus === 'granted'
                    ? notificationPrefs.pushEnabled
                      ? 'Push Enabled'
                      : 'Arm Push Alerts'
                    : 'Enable Push Notifications'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleSendTestPush}
                className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-slate-200 hover:bg-white/10"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send Test Alert</span>
              </button>
            </div>
          </div>
          {pushNotice && <p className="text-[11px] text-emerald-300">{pushNotice}</p>}
        </div>

        {followedObjects.length > 0 && (
          <div className="border-t border-white/10 pt-3">
            <p className="text-xs font-medium text-slate-300 mb-2">Followed Celestial Objects</p>
            <div className="flex flex-wrap gap-2">
              {followedObjects.map((name) => (
                <button
                  key={name}
                  onClick={() => onToggleFollow(name)}
                  className="rounded-lg border border-violet-400/35 bg-violet-500/15 px-3 py-1 text-xs text-violet-100 hover:bg-rose-500/20"
                >
                  {name} ×
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Mobile PWA & Intro Replay */}
      <div className="sky-panel rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Smartphone className="h-4 w-4 text-sky-400" />
          <div>
            <h2 className="font-display text-base font-semibold text-white">Mobile App (PWA) & Intro</h2>
            <p className="text-xs text-slate-400">
              Install SkyTrace for offline star catalog support and landscape phone ergonomics
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <PWAInstallButton compact />
          <button
            onClick={onReplayIntro}
            className="flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            <Film className="h-4 w-4 text-violet-300" />
            <span>Replay Space Intro</span>
          </button>
        </div>
      </div>
    </div>
  );
};
