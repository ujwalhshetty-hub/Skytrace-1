// src/components/TelescopeConnectPanel.tsx
// Collapsible telescope connection panel (USB/UVC Eyepiece, Wi-Fi/Network Stream,
// App Window Capture, and GoTo Mount via ASCOM Alpaca / Web Serial) plus compact
// inline GoTo hand-controller bar rendered beneath the live viewfinder.
import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Compass,
  Loader2,
  Monitor,
  Navigation,
  OctagonX,
  RefreshCw,
  Telescope,
  Unplug,
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import {
  ALLOWED_BAUD_RATES,
  formatDecDeg,
  formatRaHours,
  isLikelyTelescopeCamera,
  isWebSerialSupported,
  validateAlpacaBaseUrl,
  validateHttpStreamUrl,
  type AllowedBaudRate,
  type LiveFeedSourceKind,
  type MountDirection,
  type SlewSpeedPreset,
  type TelescopeMountState,
} from '../lib/telescopeClient.ts';

export type TelescopeConnectTab = 'usb' | 'wifi' | 'window' | 'mount';
export type NetworkStreamKind = 'stream-mjpeg' | 'stream-snapshot' | 'stream-video';
export type ResolutionPreset = '720p' | '1080p' | '4k';

export interface GoToTargetOption {
  id: string;
  name: string;
  category: string;
  raHours: number;
  decDeg: number;
  altitudeDeg: number;
}

interface TelescopeConnectPanelProps {
  open: boolean;
  onClose: () => void;
  activeTab: TelescopeConnectTab;
  onChangeTab: (tab: TelescopeConnectTab) => void;
  sourceKind: LiveFeedSourceKind;
  activeSourceLabel: string;
  // USB Eyepiece
  videoDevices: MediaDeviceInfo[];
  selectedDeviceId: string;
  scanningDevices: boolean;
  resolutionPreset: ResolutionPreset;
  onChangeResolutionPreset: (preset: ResolutionPreset) => void;
  onScanUsbDevices: () => void;
  onConnectUsbDevice: (deviceId: string, preset: ResolutionPreset) => void;
  // Wi-Fi / Network Stream
  streamUrl: string;
  onChangeStreamUrl: (url: string) => void;
  streamKind: NetworkStreamKind;
  onChangeStreamKind: (kind: NetworkStreamKind) => void;
  snapshotIntervalSec: number;
  onChangeSnapshotIntervalSec: (sec: number) => void;
  onConnectNetworkStream: (url: string, kind: NetworkStreamKind, intervalSec: number) => void;
  // App Window Capture
  onStartWindowCapture: () => void;
  // Disconnect active video source
  onDisconnectFeed: () => void;
  // GoTo Mount
  mountState: TelescopeMountState;
  mountConnecting: boolean;
  mountError: string | null;
  alpacaUrl: string;
  onChangeAlpacaUrl: (url: string) => void;
  alpacaDeviceNum: number;
  onChangeAlpacaDeviceNum: (num: number) => void;
  serialProtocol: 'lx200' | 'nexstar';
  onChangeSerialProtocol: (proto: 'lx200' | 'nexstar') => void;
  serialBaud: AllowedBaudRate;
  onChangeSerialBaud: (baud: AllowedBaudRate) => void;
  onConnectAlpaca: (url: string, deviceNum: number) => void;
  onConnectSerial: (protocol: 'lx200' | 'nexstar', baud: AllowedBaudRate) => void;
  onDisconnectMount: () => void;
  syncMountToAr: boolean;
  onToggleSyncMountToAr: (enabled: boolean) => void;
  // Active optics summary line
  opticsSummary: string;
}

const CONNECT_TABS: Array<{ id: TelescopeConnectTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'usb', label: 'USB Eyepiece', icon: Usb },
  { id: 'wifi', label: 'Wi-Fi Stream', icon: Wifi },
  { id: 'window', label: 'App Window', icon: Monitor },
  { id: 'mount', label: 'GoTo Mount', icon: Telescope },
];

export const TelescopeConnectPanel: React.FC<TelescopeConnectPanelProps> = ({
  open,
  onClose,
  activeTab,
  onChangeTab,
  sourceKind,
  activeSourceLabel,
  videoDevices,
  selectedDeviceId,
  scanningDevices,
  resolutionPreset,
  onChangeResolutionPreset,
  onScanUsbDevices,
  onConnectUsbDevice,
  streamUrl,
  onChangeStreamUrl,
  streamKind,
  onChangeStreamKind,
  snapshotIntervalSec,
  onChangeSnapshotIntervalSec,
  onConnectNetworkStream,
  onStartWindowCapture,
  onDisconnectFeed,
  mountState,
  mountConnecting,
  mountError,
  alpacaUrl,
  onChangeAlpacaUrl,
  alpacaDeviceNum,
  onChangeAlpacaDeviceNum,
  serialProtocol,
  onChangeSerialProtocol,
  serialBaud,
  onChangeSerialBaud,
  onConnectAlpaca,
  onConnectSerial,
  onDisconnectMount,
  syncMountToAr,
  onToggleSyncMountToAr,
  opticsSummary,
}) => {
  const [pickedDeviceId, setPickedDeviceId] = useState(selectedDeviceId);
  const [streamValidationError, setStreamValidationError] = useState<string | null>(null);
  const [mountTabMode, setMountTabMode] = useState<'alpaca' | 'serial'>('alpaca');

  const sortedDevices = useMemo(() => {
    return [...videoDevices].sort((a, b) => {
      const aScope = isLikelyTelescopeCamera(a.label) ? 1 : 0;
      const bScope = isLikelyTelescopeCamera(b.label) ? 1 : 0;
      return bScope - aScope;
    });
  }, [videoDevices]);

  const effectiveDeviceId = useMemo(() => {
    if (pickedDeviceId && sortedDevices.some((d) => d.deviceId === pickedDeviceId)) return pickedDeviceId;
    if (selectedDeviceId && sortedDevices.some((d) => d.deviceId === selectedDeviceId)) return selectedDeviceId;
    return sortedDevices[0]?.deviceId ?? '';
  }, [pickedDeviceId, selectedDeviceId, sortedDevices]);

  const streamCheck = useMemo(() => {
    if (!streamUrl.trim()) return null;
    return validateHttpStreamUrl(streamUrl);
  }, [streamUrl]);

  const alpacaCheck = useMemo(() => {
    if (!alpacaUrl.trim()) return null;
    return validateAlpacaBaseUrl(alpacaUrl);
  }, [alpacaUrl]);

  const canDisplayMedia =
    typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  const serialSupported = isWebSerialSupported();

  if (!open) return null;

  const handleSubmitStream = (e: React.FormEvent) => {
    e.preventDefault();
    const checked = validateHttpStreamUrl(streamUrl);
    if (!checked.ok || !checked.url) {
      setStreamValidationError(checked.error || 'Enter a valid stream URL.');
      return;
    }
    setStreamValidationError(null);
    onConnectNetworkStream(checked.url, streamKind, snapshotIntervalSec);
  };

  return (
    <div className="border-t border-white/10 pt-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-white">Connect a Telescope</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {opticsSummary}
            {sourceKind !== 'none' && activeSourceLabel ? (
              <>
                <span aria-hidden="true"> · </span>
                <span className="text-emerald-300">Feed: {activeSourceLabel}</span>
              </>
            ) : null}
            {mountState.connected ? (
              <>
                <span aria-hidden="true"> · </span>
                <span className="text-sky-300">Mount: {mountState.name}</span>
              </>
            ) : null}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close telescope connection panel"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-400"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Segmented connection method tabs */}
      <div
        role="tablist"
        aria-label="Telescope connection method"
        className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-950/85 p-1 border border-white/10"
      >
        {CONNECT_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChangeTab(tab.id)}
              className={`flex min-h-[38px] flex-1 items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-sky-400 ${
                active
                  ? 'bg-sky-500/25 text-white'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. USB / HDMI Eyepiece Camera */}
      {activeTab === 'usb' && (
        <div className="space-y-3 text-xs">
          <p className="text-slate-300 leading-relaxed">
            Plug in a USB digital eyepiece (UVC mode such as SVBONY SV105/205, NexImage, StarShoot), a DSLR/mirrorless camera via HDMI-to-USB capture card, or mount your phone to the eyepiece.
          </p>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-12 items-end">
            <div className="md:col-span-6 space-y-1">
              <label htmlFor="telescope-usb-select" className="block text-[11px] font-medium text-slate-300">
                Detected Video Input
              </label>
              <select
                id="telescope-usb-select"
                value={effectiveDeviceId}
                onChange={(e) => setPickedDeviceId(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 text-xs text-white focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                {sortedDevices.length === 0 ? (
                  <option value="">No cameras listed yet — click Scan USB Devices</option>
                ) : (
                  sortedDevices.map((d, idx) => {
                    const label = d.label || `Video Input ${idx + 1} (grant permission to read name)`;
                    const tagged = isLikelyTelescopeCamera(d.label) ? `${label} — Telescope / Capture` : label;
                    return (
                      <option key={d.deviceId || `dev-${idx}`} value={d.deviceId}>
                        {tagged}
                      </option>
                    );
                  })
                )}
              </select>
            </div>

            <div className="md:col-span-2 space-y-1">
              <label htmlFor="telescope-res-select" className="block text-[11px] font-medium text-slate-300">
                Resolution
              </label>
              <select
                id="telescope-res-select"
                value={resolutionPreset}
                onChange={(e) => onChangeResolutionPreset(e.target.value as ResolutionPreset)}
                className="w-full min-h-[40px] rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 text-xs text-white focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                <option value="720p">1280×720</option>
                <option value="1080p">1920×1080</option>
                <option value="4k">3840×2160</option>
              </select>
            </div>

            <div className="md:col-span-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={scanningDevices}
                onClick={onScanUsbDevices}
                className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${scanningDevices ? 'animate-spin' : ''}`} />
                <span>Scan Devices</span>
              </button>
              <button
                type="button"
                onClick={() => onConnectUsbDevice(effectiveDeviceId, resolutionPreset)}
                className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 whitespace-nowrap"
              >
                <Usb className="h-3.5 w-3.5" />
                <span>Connect Eyepiece</span>
              </button>
            </div>
          </div>

          <p className="text-[11px] text-slate-400">
            Using a cooled or proprietary astro camera (ZWO/QHY SDK-only)? Open SharpCap, ASIStudio, or N.I.N.A. and switch to the App Window tab.
          </p>
        </div>
      )}

      {/* 2. Wi-Fi / Network Stream */}
      {activeTab === 'wifi' && (
        <form onSubmit={handleSubmitStream} className="space-y-3 text-xs">
          <p className="text-slate-300 leading-relaxed">
            Connect directly from your browser to a Wi-Fi eyepiece, Raspberry Pi Astroberry / AllSky camera, or local IP stream (for example <span className="font-mono text-slate-200">http://192.168.1.50:8080/video</span>). Stream traffic stays on your local network and is never routed through our server.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-slate-400">Stream type:</span>
            <div className="flex items-center gap-1 rounded-lg bg-slate-950/85 p-0.5 border border-white/10">
              {(
                [
                  { id: 'stream-mjpeg', label: 'MJPEG Live' },
                  { id: 'stream-snapshot', label: 'Snapshot Poll' },
                  { id: 'stream-video', label: 'Video URL' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeStreamKind(opt.id)}
                  className={`rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                    streamKind === opt.id ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {streamKind === 'stream-snapshot' && (
              <label className="flex items-center gap-2 text-[11px] text-slate-300 ml-1">
                <span>Refresh</span>
                <select
                  value={snapshotIntervalSec}
                  onChange={(e) => onChangeSnapshotIntervalSec(Number(e.target.value))}
                  className="rounded-md border border-white/15 bg-slate-950/90 px-2 py-1 text-xs text-white"
                >
                  {[1, 2, 3, 5, 10].map((s) => (
                    <option key={s} value={s}>
                      Every {s}s
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="url"
              value={streamUrl}
              onChange={(e) => {
                onChangeStreamUrl(e.target.value);
                setStreamValidationError(null);
              }}
              placeholder={
                streamKind === 'stream-snapshot'
                  ? 'https://allsky.local/current/image.jpg'
                  : streamKind === 'stream-video'
                    ? 'https://192.168.1.50:8080/stream.mp4'
                    : 'http://192.168.1.50:8080/video'
              }
              aria-label="Telescope network stream URL"
              className="flex-1 min-h-[40px] rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-sky-400"
            />
            <button
              type="submit"
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 whitespace-nowrap"
            >
              <Wifi className="h-3.5 w-3.5" />
              <span>Connect Stream</span>
            </button>
          </div>

          {streamValidationError && (
            <p className="flex items-center gap-1.5 text-[11px] text-rose-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{streamValidationError}</span>
            </p>
          )}

          {streamCheck?.ok && streamCheck.isMixedContent && (
            <p className="flex items-start gap-1.5 text-[11px] text-amber-300 leading-relaxed">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>
                This page runs over HTTPS while your stream uses HTTP on a local IP. Some browsers block mixed-content streams; if it fails to load, use HTTPS, localhost, or the App Window tab.
              </span>
            </p>
          )}
        </form>
      )}

      {/* 3. App Window / Screen Capture */}
      {activeTab === 'window' && (
        <div className="space-y-3 text-xs">
          <p className="text-slate-300 leading-relaxed">
            Stream a live window from SharpCap, ZWO ASIStudio, N.I.N.A., FireCapture, a Seestar or DWARF companion app, or Stellarium straight into the viewfinder. Supports frame flipping, focus assist, burst stacking, and Gemini AstroVision AI analysis without camera driver limits or cross-origin restrictions.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!canDisplayMedia}
              onClick={onStartWindowCapture}
              className="flex min-h-[40px] items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45 whitespace-nowrap"
            >
              <Monitor className="h-4 w-4" />
              <span>Share Telescope Window</span>
            </button>
            {!canDisplayMedia && (
              <span className="text-[11px] text-amber-300">
                Window capture is only supported in desktop browsers (Chrome, Edge, Firefox, Safari on macOS).
              </span>
            )}
          </div>
        </div>
      )}

      {/* 4. GoTo Mount Control (ASCOM Alpaca / Web Serial) */}
      {activeTab === 'mount' && (
        <div className="space-y-3 text-xs">
          <p className="text-slate-300 leading-relaxed">
            Link a motorized GoTo mount to read live coordinates, sync the AR sky overlay to where your telescope points, nudge N/S/E/W, and slew to above-horizon targets. Works alongside any live video source above.
          </p>

          {mountState.connected ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
              <div className="space-y-1">
                <p className="flex items-center gap-2 font-semibold text-white">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>{mountState.name}</span>
                  <span className="font-mono text-[11px] font-normal text-slate-400">
                    {mountState.protocol?.toUpperCase()}
                  </span>
                </p>
                <p className="font-mono text-[11px] text-sky-200 tabular-nums">
                  RA {formatRaHours(mountState.raHours)} · Dec {formatDecDeg(mountState.decDeg)}
                  {mountState.altDeg !== null && mountState.azDeg !== null
                    ? ` · Alt ${mountState.altDeg.toFixed(1)}° · Az ${mountState.azDeg.toFixed(1)}°`
                    : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncMountToAr}
                    onChange={(e) => onToggleSyncMountToAr(e.target.checked)}
                    className="h-4 w-4 accent-sky-400"
                  />
                  <span>Sync to AR Overlay</span>
                </label>
                <button
                  type="button"
                  onClick={onDisconnectMount}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/25"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  <span>Disconnect Mount</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-1 rounded-lg bg-slate-950/85 p-0.5 border border-white/10 w-fit">
                <button
                  type="button"
                  onClick={() => setMountTabMode('alpaca')}
                  className={`rounded-md px-3 py-1.5 text-[11px] font-medium transition-colors ${
                    mountTabMode === 'alpaca' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  ASCOM Alpaca (Wi-Fi / LAN)
                </button>
                <button
                  type="button"
                  onClick={() => setMountTabMode('serial')}
                  className={`rounded-md px-3 py-1.5 text-[11px] font-medium transition-colors ${
                    mountTabMode === 'serial' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  USB Serial (LX200 / NexStar)
                </button>
              </div>

              {mountTabMode === 'alpaca' ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
                    <div className="sm:col-span-7 space-y-1">
                      <label htmlFor="alpaca-url-input" className="block text-[11px] font-medium text-slate-300">
                        Alpaca Bridge Address
                      </label>
                      <input
                        id="alpaca-url-input"
                        type="url"
                        value={alpacaUrl}
                        onChange={(e) => onChangeAlpacaUrl(e.target.value)}
                        placeholder="http://localhost:11111"
                        className="w-full min-h-[40px] rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-sky-400"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label htmlFor="alpaca-dev-input" className="block text-[11px] font-medium text-slate-300">
                        Device #
                      </label>
                      <input
                        id="alpaca-dev-input"
                        type="number"
                        min={0}
                        max={10}
                        value={alpacaDeviceNum}
                        onChange={(e) => onChangeAlpacaDeviceNum(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
                        className="w-full min-h-[40px] rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 font-mono text-xs text-white focus-visible:outline-2 focus-visible:outline-sky-400"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <button
                        type="button"
                        disabled={mountConnecting}
                        onClick={() => onConnectAlpaca(alpacaUrl, alpacaDeviceNum)}
                        className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-55 whitespace-nowrap"
                      >
                        {mountConnecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Telescope className="h-3.5 w-3.5" />}
                        <span>{mountConnecting ? 'Connecting...' : 'Connect Mount'}</span>
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Compatible with ASCOM Remote, N.I.N.A., INDI-Alpaca, Indigo, SynScan, CPWI, and Seestar Alpaca bridges. Ensure CORS is allowed on the bridge.
                  </p>
                  {alpacaCheck?.ok && alpacaCheck.isMixedContent && (
                    <p className="flex items-start gap-1.5 text-[11px] text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>
                        Connecting from HTTPS to a non-localhost HTTP Alpaca address may be blocked by your browser. Run the bridge on localhost or behind HTTPS.
                      </span>
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
                    <div className="sm:col-span-5 space-y-1">
                      <label htmlFor="serial-proto-select" className="block text-[11px] font-medium text-slate-300">
                        Mount Protocol
                      </label>
                      <select
                        id="serial-proto-select"
                        value={serialProtocol}
                        onChange={(e) => onChangeSerialProtocol(e.target.value as 'lx200' | 'nexstar')}
                        className="w-full min-h-[40px] rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 text-xs text-white"
                      >
                        <option value="lx200">Meade LX200 / OnStep / iOptron</option>
                        <option value="nexstar">Celestron NexStar</option>
                      </select>
                    </div>
                    <div className="sm:col-span-3 space-y-1">
                      <label htmlFor="serial-baud-select" className="block text-[11px] font-medium text-slate-300">
                        Baud Rate
                      </label>
                      <select
                        id="serial-baud-select"
                        value={serialBaud}
                        onChange={(e) => onChangeSerialBaud(Number(e.target.value) as AllowedBaudRate)}
                        className="w-full min-h-[40px] rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 font-mono text-xs text-white"
                      >
                        {ALLOWED_BAUD_RATES.map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <button
                        type="button"
                        disabled={!serialSupported || mountConnecting}
                        onClick={() => onConnectSerial(serialProtocol, serialBaud)}
                        className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-45 whitespace-nowrap"
                      >
                        {mountConnecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Usb className="h-3.5 w-3.5" />}
                        <span>{mountConnecting ? 'Opening Port...' : 'Select Serial Port'}</span>
                      </button>
                    </div>
                  </div>
                  {!serialSupported && (
                    <p className="text-[11px] text-amber-300">
                      Web Serial requires desktop Chrome or Edge. On mobile or Safari/Firefox, use ASCOM Alpaca instead.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {mountError && (
            <p className="flex items-start gap-1.5 text-[11px] text-rose-300 leading-relaxed">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>{mountError}</span>
            </p>
          )}
        </div>
      )}

      {sourceKind !== 'none' && activeTab !== 'mount' && (
        <div className="flex justify-end border-t border-white/10 pt-2.5">
          <button
            type="button"
            onClick={onDisconnectFeed}
            className="flex items-center gap-1.5 text-xs text-rose-300 hover:text-rose-200"
          >
            <Unplug className="h-3.5 w-3.5" />
            <span>Disconnect current video feed</span>
          </button>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Compact Inline Hand-Controller Bar (visible whenever a GoTo mount is linked)
// ---------------------------------------------------------------------------
interface TelescopeHandControllerBarProps {
  mountState: TelescopeMountState;
  mountError: string | null;
  slewSpeed: SlewSpeedPreset;
  onChangeSlewSpeed: (speed: SlewSpeedPreset) => void;
  onMoveStart: (dir: MountDirection) => void;
  onMoveStop: (dir: MountDirection) => void;
  onAbortSlew: () => void;
  onToggleTracking: (enabled: boolean) => void;
  syncMountToAr: boolean;
  onToggleSyncMountToAr: (enabled: boolean) => void;
  onDisconnectMount: () => void;
  targets: GoToTargetOption[];
  onSlewToTarget: (target: GoToTargetOption) => void;
}

export const TelescopeHandControllerBar: React.FC<TelescopeHandControllerBarProps> = ({
  mountState,
  mountError,
  slewSpeed,
  onChangeSlewSpeed,
  onMoveStart,
  onMoveStop,
  onAbortSlew,
  onToggleTracking,
  syncMountToAr,
  onToggleSyncMountToAr,
  onDisconnectMount,
  targets,
  onSlewToTarget,
}) => {
  const [selectedTargetId, setSelectedTargetId] = useState(targets[0]?.id ?? '');

  if (!mountState.connected) return null;

  const activeTarget = targets.find((t) => t.id === selectedTargetId) ?? targets[0] ?? null;

  const makePadProps = (dir: MountDirection, label: string) => ({
    type: 'button' as const,
    'aria-label': `Slew mount ${label}`,
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      onMoveStart(dir);
    },
    onPointerUp: () => onMoveStop(dir),
    onPointerCancel: () => onMoveStop(dir),
    onLostPointerCapture: () => onMoveStop(dir),
    className:
      'flex h-10 w-10 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-200 hover:bg-sky-500/20 hover:border-sky-400/45 active:bg-sky-500/35 touch-none select-none',
  });

  return (
    <div className="border-t border-white/10 pt-3 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Live coordinates & tracking */}
        <div className="space-y-1.5 min-w-[220px]">
          <div className="flex flex-wrap items-center gap-2 text-slate-200">
            <Telescope className="h-3.5 w-3.5 text-sky-300 shrink-0" />
            <span className="font-semibold text-white">{mountState.name}</span>
            {mountState.slewing && <span className="font-mono text-[11px] text-amber-300">· Slewing</span>}
          </div>
          <p className="font-mono text-[11px] text-sky-200 tabular-nums">
            RA {formatRaHours(mountState.raHours)} · Dec {formatDecDeg(mountState.decDeg)}
            {mountState.altDeg !== null && mountState.azDeg !== null
              ? ` · Alt ${mountState.altDeg.toFixed(1)}° · Az ${mountState.azDeg.toFixed(1)}°`
              : ''}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onToggleTracking(!mountState.tracking)}
              className={`font-medium ${mountState.tracking ? 'text-emerald-300' : 'text-slate-400 hover:text-slate-200'}`}
            >
              {mountState.tracking ? 'Tracking On' : 'Tracking Off'}
            </button>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onToggleSyncMountToAr(!syncMountToAr)}
              className={`inline-flex items-center gap-1 font-medium ${
                syncMountToAr ? 'text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Compass className="h-3 w-3" />
              <span>{syncMountToAr ? 'AR Synced' : 'Sync AR'}</span>
            </button>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={onDisconnectMount}
              className="text-rose-300 hover:text-rose-200"
            >
              Disconnect
            </button>
          </div>
        </div>

        {/* N / S / E / W Hand Pad + Speed */}
        <div className="flex items-center gap-3">
          <div className="grid grid-cols-3 gap-1" role="group" aria-label="Telescope directional slew controls">
            <div />
            <button {...makePadProps('N', 'North')}>
              <ArrowUp className="h-4 w-4" />
            </button>
            <div />
            <button {...makePadProps('W', 'West')}>
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onAbortSlew}
              aria-label="Stop telescope slew"
              title="Abort slew immediately"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-rose-400/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/35"
            >
              <OctagonX className="h-4 w-4" />
            </button>
            <button {...makePadProps('E', 'East')}>
              <ArrowRight className="h-4 w-4" />
            </button>
            <div />
            <button {...makePadProps('S', 'South')}>
              <ArrowDown className="h-4 w-4" />
            </button>
            <div />
          </div>

          <div className="flex flex-col gap-1">
            {(['guide', 'center', 'find', 'slew'] as const).map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => onChangeSlewSpeed(spd)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize text-left transition-colors ${
                  slewSpeed === spd ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                {spd}
              </button>
            ))}
          </div>
        </div>

        {/* GoTo above-horizon target */}
        <div className="space-y-1 min-w-[230px] flex-1 max-w-xs">
          <label htmlFor="goto-target-select" className="block text-[11px] text-slate-400">
            GoTo Target (above horizon, Sun excluded)
          </label>
          <div className="flex items-center gap-2">
            <select
              id="goto-target-select"
              value={activeTarget?.id ?? ''}
              onChange={(e) => setSelectedTargetId(e.target.value)}
              className="flex-1 min-h-[38px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1.5 text-xs text-white truncate"
            >
              {targets.length === 0 ? (
                <option value="">No catalog targets above horizon</option>
              ) : (
                targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({Math.round(t.altitudeDeg)}° alt)
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={!activeTarget}
              onClick={() => activeTarget && onSlewToTarget(activeTarget)}
              className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-45 whitespace-nowrap"
            >
              <Navigation className="h-3.5 w-3.5" />
              <span>Slew</span>
            </button>
          </div>
        </div>
      </div>

      {mountError && (
        <p className="flex items-center gap-1.5 text-[11px] text-rose-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{mountError}</span>
        </p>
      )}
    </div>
  );
};
