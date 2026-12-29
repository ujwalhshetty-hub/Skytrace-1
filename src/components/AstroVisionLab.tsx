// src/components/AstroVisionLab.tsx
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Aperture,
  Camera,
  CheckCircle2,
  Columns2,
  Compass,
  Crosshair,
  Eye,
  FlipHorizontal2,
  FlipVertical2,
  Focus,
  Layers,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Scan,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Telescope,
  Upload,
  Video,
  VideoOff,
  Wand2,
  ZoomIn,
} from 'lucide-react';
import * as Astronomy from 'astronomy-engine';
import {
  autoPlateSolveAndAnnotate,
  compressImageForUpload,
  createSampleNightSkyDataUrl,
  generateReconstructedSkyImage,
  stackVideoFrames,
  type FrameStackResult,
  type PlateSolveResult,
} from '../lib/imageReconstruction.ts';
import { postAiJson } from '../lib/aiClient.ts';
import { BRIGHT_STARS, getSkyState, type ObserverLocation, type WeatherSnapshot } from '../lib/astronomy.ts';
import { computeEquipmentMetrics } from '../lib/satellitesAndQuests.ts';
import {
  ALLOWED_BAUD_RATES,
  AlpacaMountClient,
  INITIAL_MOUNT_STATE,
  SerialMountClient,
  appendCacheBuster,
  applyTrackHardwareControl,
  computeFrameSharpness,
  drawOrientedFrame,
  isLikelyTelescopeCamera,
  readTrackHardwareControls,
  validateAlpacaBaseUrl,
  validateHttpStreamUrl,
  type AllowedBaudRate,
  type HardwareCameraControls,
  type LiveFeedSourceKind,
  type MountDirection,
  type OpticalOrientation,
  type ReticleStyle,
  type SlewSpeedPreset,
  type TelescopeMountController,
  type TelescopeMountState,
} from '../lib/telescopeClient.ts';
import {
  TelescopeConnectPanel,
  TelescopeHandControllerBar,
  type GoToTargetOption,
  type NetworkStreamKind,
  type ResolutionPreset,
  type TelescopeConnectTab,
} from './TelescopeConnectPanel.tsx';
import {
  DEFAULT_HISTOGRAM_STRETCH,
  LiveStackSession,
  buildTonightTour,
  compileFramesToVideo,
  computePolarAlignment,
  luckyStackFrames,
  measureCenterOffset,
  pickSupportedRecorderMimeType,
  type CenterOffsetResult,
  type HistogramStretch,
  type LuckyStackResult,
  type SequenceActionKind,
  type SequencerStep,
  type TourFilterKind,
} from '../lib/telescopeImaging.ts';
import {
  BahtinovMaskOverlay,
  PolarScopeOverlay,
  TelescopeToolsDrawer,
  type LiveStackStats,
  type RecordingState,
  type TelescopeToolTab,
  type TimelapseState,
} from './TelescopeToolsDrawer.tsx';
import { downloadBlob, downloadDataUrl } from '../lib/astroCardRenderer.ts';
import { AstroCardModal } from './AstroCardModal.tsx';
import { AstroDarkroomModal } from './AstroDarkroomModal.tsx';
import { decodeFitsToImageData, imageDataToDataUrl } from '../lib/astroProcessing.ts';
import { emitFieldSync, FIELD_HYDRATED_EVENT, SEQUENCER_STORAGE_KEY } from '../lib/fieldSync.ts';
import { analyzeStarField, type FrameDiagnosticsResult } from '../lib/astroDiagnostics.ts';
import type { VoiceTelescopeCommand } from './VoiceCopilot.tsx';
import type { EquipmentProfile, IdentifiedObject, ObservationRecord } from '../types/skytrace.ts';

const BatchStackerModal = lazy(() =>
  import('./BatchStackerModal.tsx').then((m) => ({ default: m.BatchStackerModal })),
);

const TELESCOPE_PREFS_KEY = 'skytrace_telescope_prefs';

interface SavedTelescopePrefs {
  streamUrl: string;
  streamKind: NetworkStreamKind;
  snapshotIntervalSec: number;
  alpacaUrl: string;
  alpacaDeviceNum: number;
  serialProtocol: 'lx200' | 'nexstar';
  serialBaud: AllowedBaudRate;
}

const DEFAULT_TELESCOPE_PREFS: SavedTelescopePrefs = {
  streamUrl: '',
  streamKind: 'stream-mjpeg',
  snapshotIntervalSec: 2,
  alpacaUrl: 'http://localhost:11111',
  alpacaDeviceNum: 0,
  serialProtocol: 'lx200',
  serialBaud: 9600,
};

function loadTelescopePrefs(): SavedTelescopePrefs {
  try {
    const raw = window.localStorage.getItem(TELESCOPE_PREFS_KEY);
    if (!raw) return DEFAULT_TELESCOPE_PREFS;
    const parsed = JSON.parse(raw) as Partial<SavedTelescopePrefs>;
    const streamCheck = typeof parsed.streamUrl === 'string' ? validateHttpStreamUrl(parsed.streamUrl) : null;
    const alpacaCheck = typeof parsed.alpacaUrl === 'string' ? validateAlpacaBaseUrl(parsed.alpacaUrl) : null;
    const kind: NetworkStreamKind =
      parsed.streamKind === 'stream-mjpeg' ||
      parsed.streamKind === 'stream-snapshot' ||
      parsed.streamKind === 'stream-video'
        ? parsed.streamKind
        : 'stream-mjpeg';
    const interval =
      typeof parsed.snapshotIntervalSec === 'number' && [1, 2, 3, 5, 10].includes(parsed.snapshotIntervalSec)
        ? parsed.snapshotIntervalSec
        : 2;
    const devNum =
      typeof parsed.alpacaDeviceNum === 'number' && Number.isInteger(parsed.alpacaDeviceNum)
        ? Math.max(0, Math.min(10, parsed.alpacaDeviceNum))
        : 0;
    const proto: 'lx200' | 'nexstar' = parsed.serialProtocol === 'nexstar' ? 'nexstar' : 'lx200';
    const baud: AllowedBaudRate = ALLOWED_BAUD_RATES.includes(parsed.serialBaud as AllowedBaudRate)
      ? (parsed.serialBaud as AllowedBaudRate)
      : 9600;
    return {
      streamUrl: streamCheck?.ok && streamCheck.url ? streamCheck.url : '',
      streamKind: kind,
      snapshotIntervalSec: interval,
      alpacaUrl: alpacaCheck?.ok && alpacaCheck.url ? alpacaCheck.url : 'http://localhost:11111',
      alpacaDeviceNum: devNum,
      serialProtocol: proto,
      serialBaud: baud,
    };
  } catch {
    return DEFAULT_TELESCOPE_PREFS;
  }
}

const RESOLUTION_DIMENSIONS: Record<ResolutionPreset, { width: number; height: number }> = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '4k': { width: 3840, height: 2160 },
};

const RETICLE_CYCLE: ReticleStyle[] = ['crosshair', 'telrad', 'thirds', 'off'];
const RETICLE_LABEL: Record<ReticleStyle, string> = {
  off: 'Reticle: Off',
  crosshair: 'Reticle: Cross',
  telrad: 'Reticle: Telrad',
  thirds: 'Reticle: Grid',
};

const HW_CONTROL_LABELS: Record<keyof HardwareCameraControls, string> = {
  zoom: 'Sensor Zoom',
  exposureTime: 'Exposure',
  focusDistance: 'Focus',
  brightness: 'Brightness',
  contrast: 'Contrast',
};

interface AstroVisionLabProps {
  location: ObserverLocation;
  weather: WeatherSnapshot | null;
  moonPhase: string;
  moonIlluminationPct: number;
  pendingImage: { dataUrl: string; fileName: string } | null;
  onClearPendingImage: () => void;
  onAutoSaveObservation: (obs: Omit<ObservationRecord, 'id'>) => Promise<void>;
  openLiveSignal?: number;
  onConsumeLiveSignal?: () => void;
  equipmentProfile?: EquipmentProfile | null;
  onRegisterVoiceHandler?: (fn: ((cmd: VoiceTelescopeCommand) => string | Promise<string>) | null) => void;
  onOpenVoiceCopilot?: () => void;
}

interface AstroVisionResult {
  primarySubject: string;
  category: string;
  analysisSummary: string;
  uncertaintyNotes: string;
  reconstructionLimitations: string;
  cloudObscurationPct: number;
  lightPollutionEstimatePct: number;
  identifiedObjects: IdentifiedObject[];
  model?: string;
}

export const AstroVisionLab: React.FC<AstroVisionLabProps> = ({
  location,
  weather,
  moonPhase,
  moonIlluminationPct,
  pendingImage,
  onClearPendingImage,
  onAutoSaveObservation,
  openLiveSignal,
  onConsumeLiveSignal,
  equipmentProfile,
  onRegisterVoiceHandler,
  onOpenVoiceCopilot,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgStreamRef = useRef<HTMLImageElement | null>(null);
  const liveStackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveStackSessionRef = useRef<LiveStackSession | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<BlobPart[]>([]);
  const recordLoopRef = useRef<number | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordBlobUrlRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const liveSectionRef = useRef<HTMLElement | null>(null);
  const mountClientRef = useRef<TelescopeMountController | null>(null);
  const activeMoveDirsRef = useRef<Set<MountDirection>>(new Set());
  const defaultEquipNameRef = useRef(equipmentProfile?.name ?? '');

  const gearMetrics = computeEquipmentMetrics(equipmentProfile);
  const initialPrefs = useMemo(() => loadTelescopePrefs(), []);

  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [reconstructedUrl, setReconstructedUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [equipment, setEquipment] = useState(() => equipmentProfile?.name ?? '');
  const [exposure, setExposure] = useState('');
  const [notes, setNotes] = useState('');
  const [compareMode, setCompareMode] = useState<'side-by-side' | 'slider'>('side-by-side');
  const [sliderPct, setSliderPct] = useState(50);

  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AstroVisionResult | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  // Live Footage & Telescope Connection State
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStreaming, setCameraStreaming] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraPaused, setCameraPaused] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [sourceKind, setSourceKind] = useState<LiveFeedSourceKind>('none');
  const [activeSourceLabel, setActiveSourceLabel] = useState('');
  const [connectPanelOpen, setConnectPanelOpen] = useState(false);
  const [connectTab, setConnectTab] = useState<TelescopeConnectTab>('usb');
  const [scanningDevices, setScanningDevices] = useState(false);
  const [resolutionPreset, setResolutionPreset] = useState<ResolutionPreset>('1080p');

  // Network Stream State (browser-direct)
  const [streamUrl, setStreamUrl] = useState(initialPrefs.streamUrl);
  const [streamKind, setStreamKind] = useState<NetworkStreamKind>(initialPrefs.streamKind);
  const [snapshotIntervalSec, setSnapshotIntervalSec] = useState(initialPrefs.snapshotIntervalSec);
  const [activeStreamSrc, setActiveStreamSrc] = useState('');
  const [activeStreamBaseUrl, setActiveStreamBaseUrl] = useState('');
  const [streamUseCors, setStreamUseCors] = useState(true);
  const [streamCorsRestricted, setStreamCorsRestricted] = useState(false);

  // Optical Orientation, Reticle, Focus Assist & Real UVC Hardware Controls
  const [reticleStyle, setReticleStyle] = useState<ReticleStyle>('crosshair');
  const [orientation, setOrientation] = useState<OpticalOrientation>({ flipH: false, flipV: false, rotateDeg: 0 });
  const [previewZoom, setPreviewZoom] = useState<1 | 2 | 4>(1);
  const [digitalGain, setDigitalGain] = useState(1.0);
  const [liveResolution, setLiveResolution] = useState<string>('');
  const [focusAssist, setFocusAssist] = useState(false);
  const [sharpnessScore, setSharpnessScore] = useState<number | null>(null);
  const [sharpnessPeak, setSharpnessPeak] = useState(0);
  const [hwControls, setHwControls] = useState<HardwareCameraControls>({});

  // GoTo Telescope Mount State (ASCOM Alpaca / Web Serial)
  const [mountState, setMountState] = useState<TelescopeMountState>(INITIAL_MOUNT_STATE);
  const [mountConnecting, setMountConnecting] = useState(false);
  const [mountError, setMountError] = useState<string | null>(null);
  const [alpacaUrl, setAlpacaUrl] = useState(initialPrefs.alpacaUrl);
  const [alpacaDeviceNum, setAlpacaDeviceNum] = useState(initialPrefs.alpacaDeviceNum);
  const [serialProtocol, setSerialProtocol] = useState<'lx200' | 'nexstar'>(initialPrefs.serialProtocol);
  const [serialBaud, setSerialBaud] = useState<AllowedBaudRate>(initialPrefs.serialBaud);
  const [slewSpeed, setSlewSpeed] = useState<SlewSpeedPreset>('center');
  const [syncMountToAr, setSyncMountToAr] = useState(true);

  // Live AR Sky Projection + Multi-Frame Stacker + Astrometric Plate Solving
  const [arOverlay, setArOverlay] = useState(false);
  const [arSensorLive, setArSensorLive] = useState(false);
  const [arCompassNotice, setArCompassNotice] = useState<string | null>(null);
  const [aimAzDeg, setAimAzDeg] = useState(180);
  const [aimAltDeg, setAimAltDeg] = useState(42);
  const [stackingProgress, setStackingProgress] = useState<{ current: number; total: number } | null>(null);
  const [stackMeta, setStackMeta] = useState<FrameStackResult | null>(null);
  const [plateSolving, setPlateSolving] = useState(false);
  const [plateSolveResult, setPlateSolveResult] = useState<PlateSolveResult | null>(null);
  const [showPlateSolveLayer, setShowPlateSolveLayer] = useState(false);

  // Smart Observatory Tools State
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [toolsTab, setToolsTab] = useState<TelescopeToolTab>('live-stack');
  const [shareCardOpen, setShareCardOpen] = useState(false);
  const [darkroomSource, setDarkroomSource] = useState<{ url: string; title: string } | null>(null);
  const [diagnostics, setDiagnostics] = useState<FrameDiagnosticsResult | null>(null);
  const [hfrHistory, setHfrHistory] = useState<number[]>([]);
  const [liveDiagActive, setLiveDiagActive] = useState(false);
  const driftAnchorRef = useRef<{ x: number; y: number } | null>(null);

  const [liveStack, setLiveStack] = useState<LiveStackStats>({
    active: false,
    paused: false,
    frameCount: 0,
    rejectedCount: 0,
    avgShiftPx: 0,
    snrBoostEst: 1,
    elapsedSec: 0,
    hasDarkFrame: false,
    capturingDark: false,
    error: null,
  });
  const [showStackedCanvas, setShowStackedCanvas] = useState(true);
  const [rejectBlurry, setRejectBlurry] = useState(true);
  const [histogram, setHistogram] = useState<number[]>(() => new Array<number>(64).fill(0));
  const [stretch, setStretch] = useState<HistogramStretch>(DEFAULT_HISTOGRAM_STRETCH);

  const [recording, setRecording] = useState<RecordingState>({
    active: false,
    elapsedSec: 0,
    lastUrl: null,
    lastExt: 'webm',
    error: null,
  });
  const [timelapse, setTimelapse] = useState<TimelapseState>({
    running: false,
    intervalSec: 5,
    targetCount: 10,
    frames: [],
    compiling: false,
  });
  const [luckyFrames, setLuckyFrames] = useState<20 | 40 | 60>(40);
  const [luckyKeepPct, setLuckyKeepPct] = useState<20 | 35 | 50>(35);
  const [luckyProgress, setLuckyProgress] = useState<{ phase: 'capturing' | 'stacking'; current: number; total: number } | null>(null);
  const [lastLuckyResult, setLastLuckyResult] = useState<LuckyStackResult | null>(null);

  const [showPolarOverlay, setShowPolarOverlay] = useState(false);
  const [invertPolarScope, setInvertPolarScope] = useState(false);
  const [showBahtinovOverlay, setShowBahtinovOverlay] = useState(false);
  const [polarTick, setPolarTick] = useState(0);
  const [centerInvertEW, setCenterInvertEW] = useState(false);
  const [centerInvertNS, setCenterInvertNS] = useState(false);
  const [centerResult, setCenterResult] = useState<CenterOffsetResult | null>(null);
  const [centerBusy, setCenterBusy] = useState(false);

  const [tourFilter, setTourFilter] = useState<TourFilterKind>('mix');
  const [seqSteps, setSeqSteps] = useState<SequencerStep[]>(() => {
    try {
      const raw = window.localStorage.getItem(SEQUENCER_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as SequencerStep[]).slice(0, 30) : [];
    } catch {
      return [];
    }
  });
  const [autoStepBusy, setAutoStepBusy] = useState(false);
  const [batchStackerOpen, setBatchStackerOpen] = useState(false);
  const seqMountedRef = useRef(false);

  const isImageStream = sourceKind === 'stream-mjpeg' || sourceKind === 'stream-snapshot';
  const isCameraOrUsb = sourceKind === 'camera' || sourceKind === 'usb';
  const isTelescopeFeedActive = sourceKind === 'usb' || sourceKind === 'window' || sourceKind.startsWith('stream-');

  const persistTelescopePrefs = useCallback((patch: Partial<SavedTelescopePrefs>) => {
    try {
      const current = loadTelescopePrefs();
      const merged: SavedTelescopePrefs = { ...current, ...patch };
      window.localStorage.setItem(TELESCOPE_PREFS_KEY, JSON.stringify(merged));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const maybeAutofillEquipment = useCallback((label: string) => {
    const clean = label.trim();
    if (!clean) return;
    setEquipment((prev) => {
      if (!prev.trim() || prev === defaultEquipNameRef.current) {
        return clean;
      }
      return prev;
    });
  }, []);

  useEffect(() => {
    if (equipmentProfile?.name && !equipment) {
      setEquipment(equipmentProfile.name);
      defaultEquipNameRef.current = equipmentProfile.name;
    }
  }, [equipmentProfile?.id]);

  const refreshVideoDevices = useCallback(async () => {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') return [];
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const cams = all.filter((d) => d.kind === 'videoinput');
      setVideoDevices(cams);
      return cams;
    } catch {
      return [];
    }
  }, []);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      if (videoRef.current.getAttribute('src')) {
        videoRef.current.removeAttribute('src');
        videoRef.current.load();
      }
    }
    setActiveStreamSrc('');
    setActiveStreamBaseUrl('');
    setStreamUseCors(true);
    setStreamCorsRestricted(false);
    setSourceKind('none');
    setActiveSourceLabel('');
    setCameraStreaming(false);
    setCameraPaused(false);
    setLiveResolution('');
    setHwControls({});
    setSharpnessScore(null);
    setSharpnessPeak(0);
    setLiveStack((prev) => ({ ...prev, active: false, paused: false }));
    setTimelapse((prev) => ({ ...prev, running: false }));
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
  }, []);

  // Re-attach MediaStream cleanly if the <video> element mounts after state updates
  useEffect(() => {
    if (cameraOpen && !isImageStream && sourceKind !== 'stream-video' && streamRef.current && videoRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
        videoRef.current.play().catch(() => {});
      }
    }
  }, [cameraOpen, isImageStream, sourceKind]);

  // Hot-plug detection for USB eyepieces & capture cards
  useEffect(() => {
    if (connectPanelOpen) {
      void refreshVideoDevices();
    }
  }, [connectPanelOpen, refreshVideoDevices]);

  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md || typeof md.addEventListener !== 'function') return;
    const onChange = () => {
      void refreshVideoDevices();
    };
    md.addEventListener('devicechange', onChange);
    return () => md.removeEventListener('devicechange', onChange);
  }, [refreshVideoDevices]);

  useEffect(() => {
    return () => {
      if (recordLoopRef.current) {
        window.clearInterval(recordLoopRef.current);
        recordLoopRef.current = null;
      }
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.onstop = null;
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (recordStreamRef.current) {
        recordStreamRef.current.getTracks().forEach((t) => t.stop());
        recordStreamRef.current = null;
      }
      if (recordBlobUrlRef.current) {
        URL.revokeObjectURL(recordBlobUrlRef.current);
        recordBlobUrlRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (mountClientRef.current) {
        void mountClientRef.current.disconnect();
        mountClientRef.current = null;
      }
    };
  }, []);

  const startCameraStream = useCallback(
    async (
      overrideFacing?: 'environment' | 'user',
      overrideDeviceId?: string,
      preset: ResolutionPreset = resolutionPreset,
      explicitSourceKind?: 'camera' | 'usb',
    ) => {
      setCameraOpen(true);
      setCameraError(null);
      setCameraStarting(true);
      stopCameraStream();

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setCameraStarting(false);
        setCameraError(
          'Live camera access requires a secure browser context (HTTPS or localhost) with camera support. You can still upload astrophotographs below.',
        );
        return;
      }

      try {
        const targetFacing = overrideFacing ?? facingMode;
        const targetDevice = overrideDeviceId !== undefined ? overrideDeviceId : selectedDeviceId;
        const dims = RESOLUTION_DIMENSIONS[preset] ?? RESOLUTION_DIMENSIONS['1080p'];
        const constraints: MediaStreamConstraints = {
          audio: false,
          video: targetDevice
            ? { deviceId: { exact: targetDevice }, width: { ideal: dims.width }, height: { ideal: dims.height } }
            : { facingMode: { ideal: targetFacing }, width: { ideal: dims.width }, height: { ideal: dims.height } },
        };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        const settings = track?.getSettings?.();
        const label = track?.label || (targetFacing === 'environment' ? 'Rear Camera' : 'Front Camera');
        const resolvedKind: 'camera' | 'usb' =
          explicitSourceKind ?? (isLikelyTelescopeCamera(label) ? 'usb' : 'camera');

        if (track) {
          track.onended = () => {
            if (streamRef.current === stream) {
              stopCameraStream();
              setCameraError('The camera or USB eyepiece was disconnected.');
            }
          };
        }

        setSourceKind(resolvedKind);
        setActiveSourceLabel(label);
        setCameraStreaming(true);
        setCameraPaused(false);
        setHwControls(readTrackHardwareControls(track));

        if (resolvedKind === 'usb') {
          maybeAutofillEquipment(label);
          setConnectPanelOpen(false);
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        if (settings?.width && settings?.height) {
          setLiveResolution(`${settings.width}×${settings.height}`);
        }

        const cams = await refreshVideoDevices();
        if (!targetDevice && settings?.deviceId && cams.some((c) => c.deviceId === settings.deviceId)) {
          setSelectedDeviceId(settings.deviceId);
        }
      } catch (err) {
        const msg =
          err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
            ? 'Camera permission denied. Allow camera access in your browser bar to stream live telescope or night-sky footage.'
            : err instanceof DOMException && err.name === 'NotFoundError'
              ? 'No physical camera or USB telescope eyepiece was detected on this device.'
              : err instanceof DOMException && err.name === 'NotReadableError'
                ? 'That camera or USB eyepiece is currently in use by another app. Close it there or use the App Window tab.'
                : err instanceof Error
                  ? err.message
                  : 'Unable to open live video stream.';
        setCameraError(msg);
        stopCameraStream();
      } finally {
        setCameraStarting(false);
      }
    },
    [facingMode, maybeAutofillEquipment, refreshVideoDevices, resolutionPreset, selectedDeviceId, stopCameraStream],
  );

  const scanUsbDevices = useCallback(async () => {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
      setCameraError('This browser cannot scan USB video devices here.');
      return;
    }
    setScanningDevices(true);
    try {
      let cams = await refreshVideoDevices();
      const missingLabels = cams.length === 0 || cams.every((c) => !c.label);
      if (missingLabels && typeof navigator.mediaDevices.getUserMedia === 'function' && !streamRef.current) {
        try {
          const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          probe.getTracks().forEach((t) => t.stop());
          cams = await refreshVideoDevices();
        } catch {
          // User declined or no device available; keep enumerated list
        }
      }
      const preferred = cams.find((c) => isLikelyTelescopeCamera(c.label));
      if (preferred && !selectedDeviceId) {
        setSelectedDeviceId(preferred.deviceId);
      }
    } finally {
      setScanningDevices(false);
    }
  }, [refreshVideoDevices, selectedDeviceId]);

  const startWindowCapture = useCallback(async () => {
    setCameraOpen(true);
    setCameraError(null);
    setCameraStarting(true);
    stopCameraStream();

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      setCameraStarting(false);
      setCameraError('App window capture is only available in desktop browsers.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      const label = track?.label || 'Telescope App Window';
      if (track) {
        track.onended = () => {
          if (streamRef.current === stream) {
            stopCameraStream();
          }
        };
      }
      setSourceKind('window');
      setActiveSourceLabel(label);
      setCameraStreaming(true);
      setCameraPaused(false);
      setConnectPanelOpen(false);
      const settings = track?.getSettings?.();
      if (settings?.width && settings?.height) {
        setLiveResolution(`${settings.width}×${settings.height}`);
      }
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setCameraOpen(false);
      } else {
        setCameraError(err instanceof Error ? err.message : 'Could not start app window capture.');
      }
      stopCameraStream();
    } finally {
      setCameraStarting(false);
    }
  }, [stopCameraStream]);

  const connectNetworkStream = useCallback(
    (rawUrl: string, kind: NetworkStreamKind, intervalSec: number) => {
      const checked = validateHttpStreamUrl(rawUrl);
      if (!checked.ok || !checked.url) {
        setCameraError(checked.error || 'Enter a valid stream URL.');
        return;
      }
      stopCameraStream();
      persistTelescopePrefs({ streamUrl: checked.url, streamKind: kind, snapshotIntervalSec: intervalSec });
      setStreamUrl(checked.url);
      setStreamKind(kind);
      setSnapshotIntervalSec(intervalSec);
      setCameraOpen(true);
      setCameraError(null);
      setCameraStarting(true);
      setStreamUseCors(true);
      setStreamCorsRestricted(false);
      setSourceKind(kind);
      setActiveStreamBaseUrl(checked.url);
      setActiveStreamSrc(kind === 'stream-snapshot' ? appendCacheBuster(checked.url, Date.now()) : checked.url);
      try {
        const host = new URL(checked.url).host;
        setActiveSourceLabel(`Wi-Fi Stream (${host})`);
      } catch {
        setActiveSourceLabel('Wi-Fi Telescope Stream');
      }
      setConnectPanelOpen(false);
    },
    [persistTelescopePrefs, stopCameraStream],
  );

  // Snapshot polling timer (pauses when tab is hidden or frame is frozen)
  useEffect(() => {
    if (sourceKind !== 'stream-snapshot' || !activeStreamBaseUrl || cameraPaused) return;
    const ms = Math.max(1000, snapshotIntervalSec * 1000);
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setActiveStreamSrc(appendCacheBuster(activeStreamBaseUrl, Date.now()));
    }, ms);
    return () => window.clearInterval(id);
  }, [sourceKind, activeStreamBaseUrl, cameraPaused, snapshotIntervalSec]);

  // Opt-in Focus Assist (~4 Hz center-crop Laplacian variance)
  useEffect(() => {
    if (!focusAssist || !cameraStreaming || cameraPaused) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const el = isImageStream ? imgStreamRef.current : videoRef.current;
      if (!el) return;
      const score = computeFrameSharpness(el);
      if (score === null) {
        setSharpnessScore(null);
        return;
      }
      setSharpnessScore(score);
      setSharpnessPeak((prev) => Math.max(prev, score));
    }, 250);
    return () => window.clearInterval(id);
  }, [focusAssist, cameraStreaming, cameraPaused, isImageStream]);

  // GoTo Mount Connection & Control Handlers
  const disconnectMount = useCallback(async () => {
    activeMoveDirsRef.current.clear();
    const client = mountClientRef.current;
    mountClientRef.current = null;
    if (client) {
      await client.disconnect().catch(() => {});
    }
    setMountState(INITIAL_MOUNT_STATE);
    setMountError(null);
  }, []);

  const connectAlpaca = useCallback(
    async (rawUrl: string, deviceNum: number) => {
      const checked = validateAlpacaBaseUrl(rawUrl);
      if (!checked.ok || !checked.url) {
        setMountError(checked.error || 'Enter a valid Alpaca server address.');
        return;
      }
      await disconnectMount();
      setMountConnecting(true);
      setMountError(null);
      try {
        const client = new AlpacaMountClient(checked.url, deviceNum);
        const state = await client.connect();
        mountClientRef.current = client;
        setMountState(state);
        persistTelescopePrefs({ alpacaUrl: checked.url, alpacaDeviceNum: deviceNum });
        maybeAutofillEquipment(state.name);
      } catch (err) {
        setMountError(err instanceof Error ? err.message : 'Unable to connect to ASCOM Alpaca mount.');
      } finally {
        setMountConnecting(false);
      }
    },
    [disconnectMount, maybeAutofillEquipment, persistTelescopePrefs],
  );

  const connectSerial = useCallback(
    async (protocol: 'lx200' | 'nexstar', baud: AllowedBaudRate) => {
      await disconnectMount();
      setMountConnecting(true);
      setMountError(null);
      try {
        const client = new SerialMountClient(protocol, baud);
        const state = await client.connect();
        mountClientRef.current = client;
        setMountState(state);
        persistTelescopePrefs({ serialProtocol: protocol, serialBaud: baud });
        maybeAutofillEquipment(state.name);
      } catch (err) {
        setMountError(err instanceof Error ? err.message : 'Unable to open telescope serial port.');
      } finally {
        setMountConnecting(false);
      }
    },
    [disconnectMount, maybeAutofillEquipment, persistTelescopePrefs],
  );

  // Poll connected mount state every 2s (paused when tab hidden)
  useEffect(() => {
    if (!mountState.connected || !mountClientRef.current) return;
    let inFlight = false;
    const id = window.setInterval(async () => {
      if (document.hidden || inFlight || !mountClientRef.current) return;
      inFlight = true;
      try {
        const patch = await mountClientRef.current.pollState();
        setMountState((prev) => (prev.connected ? { ...prev, ...patch } : prev));
        setMountError(null);
      } catch (err) {
        setMountError(err instanceof Error ? err.message : 'Lost contact with telescope mount.');
      } finally {
        inFlight = false;
      }
    }, 2000);
    return () => window.clearInterval(id);
  }, [mountState.connected]);

  // Sync AR overlay aim to live GoTo mount coordinates when enabled
  useEffect(() => {
    if (!mountState.connected || !syncMountToAr) return;
    if (mountState.altDeg !== null && mountState.azDeg !== null) {
      setAimAltDeg(Math.max(0, Math.min(90, Math.round(mountState.altDeg))));
      setAimAzDeg(Math.round(((mountState.azDeg % 360) + 360) % 360));
      setArSensorLive(false);
      return;
    }
    if (mountState.raHours !== null && mountState.decDeg !== null) {
      const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
      const hor = Astronomy.Horizon(new Date(), observer, mountState.raHours, mountState.decDeg, 'normal');
      setAimAltDeg(Math.max(0, Math.min(90, Math.round(hor.altitude))));
      setAimAzDeg(Math.round(((hor.azimuth % 360) + 360) % 360));
      setArSensorLive(false);
    }
  }, [
    mountState.connected,
    syncMountToAr,
    mountState.altDeg,
    mountState.azDeg,
    mountState.raHours,
    mountState.decDeg,
    location.latitude,
    location.longitude,
    location.elevation,
  ]);

  const handleMountMoveStart = useCallback(
    async (dir: MountDirection) => {
      if (!mountClientRef.current || activeMoveDirsRef.current.has(dir)) return;
      activeMoveDirsRef.current.add(dir);
      try {
        await mountClientRef.current.startMove(dir, slewSpeed);
        setMountError(null);
      } catch (err) {
        activeMoveDirsRef.current.delete(dir);
        setMountError(err instanceof Error ? err.message : 'Unable to start mount slew.');
      }
    },
    [slewSpeed],
  );

  const handleMountMoveStop = useCallback(async (dir: MountDirection) => {
    if (!mountClientRef.current || !activeMoveDirsRef.current.has(dir)) return;
    activeMoveDirsRef.current.delete(dir);
    try {
      await mountClientRef.current.stopMove(dir);
    } catch (err) {
      setMountError(err instanceof Error ? err.message : 'Unable to stop mount slew.');
    }
  }, []);

  const handleMountAbort = useCallback(async () => {
    activeMoveDirsRef.current.clear();
    if (!mountClientRef.current) return;
    try {
      await mountClientRef.current.abortSlew();
      setMountState((prev) => ({ ...prev, slewing: false }));
      setMountError(null);
    } catch (err) {
      setMountError(err instanceof Error ? err.message : 'Failed to abort slew.');
    }
  }, []);

  const handleMountToggleTracking = useCallback(async (enabled: boolean) => {
    if (!mountClientRef.current) return;
    try {
      await mountClientRef.current.setTracking(enabled);
      setMountState((prev) => ({ ...prev, tracking: enabled }));
      setMountError(null);
    } catch (err) {
      setMountError(err instanceof Error ? err.message : 'Unable to toggle tracking.');
    }
  }, []);

  const handleMountSlewTo = useCallback(
    async (target: GoToTargetOption) => {
      if (!mountClientRef.current) return;
      if (target.id.toLowerCase() === 'sun' || target.name.trim().toLowerCase() === 'sun') {
        setMountError('Slewing directly to the Sun is blocked for eye and sensor safety.');
        return;
      }
      // Block slews within 5 degrees of the Sun's live equatorial position
      const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
      const sunEq = Astronomy.Equator(Astronomy.Body.Sun, new Date(), observer, true, true);
      const ra1 = (target.raHours * 15 * Math.PI) / 180;
      const dec1 = (target.decDeg * Math.PI) / 180;
      const ra2 = (sunEq.ra * 15 * Math.PI) / 180;
      const dec2 = (sunEq.dec * Math.PI) / 180;
      const cosSep = Math.max(
        -1,
        Math.min(1, Math.sin(dec1) * Math.sin(dec2) + Math.cos(dec1) * Math.cos(dec2) * Math.cos(ra1 - ra2)),
      );
      const sepDeg = (Math.acos(cosSep) * 180) / Math.PI;
      if (sepDeg < 5) {
        setMountError(`${target.name} is within 5° of the Sun (${sepDeg.toFixed(1)}°). Slew blocked for safety.`);
        return;
      }
      try {
        setMountError(null);
        setMountState((prev) => ({ ...prev, slewing: true }));
        await mountClientRef.current.slewToRaDec(target.raHours, target.decDeg);
      } catch (err) {
        setMountState((prev) => ({ ...prev, slewing: false }));
        setMountError(err instanceof Error ? err.message : `Unable to slew to ${target.name}.`);
      }
    },
    [location.elevation, location.latitude, location.longitude],
  );

  // Above-horizon GoTo targets (refreshed at most once per minute while mount panel/bar is active)
  const gotoMinuteBucket = Math.floor(mountState.lastUpdatedMs / 60_000);
  const gotoTargets = useMemo<GoToTargetOption[]>(() => {
    if (!mountState.connected && !connectPanelOpen && !toolsDrawerOpen) return [];
    const now = new Date();
    const sky = getSkyState(now, location, weather);
    const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
    const seen = new Set<string>();
    const list: Array<GoToTargetOption & { mag: number; priority: number }> = [];

    for (const b of sky.bodies) {
      if (b.altitudeDeg <= 2) continue;
      if (b.id.toLowerCase() === 'sun' || b.name.trim().toLowerCase() === 'sun') continue;
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      list.push({
        id: b.id,
        name: b.name,
        category: b.category,
        raHours: b.raHours,
        decDeg: b.decDeg,
        altitudeDeg: b.altitudeDeg,
        mag: b.magnitude,
        priority: b.category === 'Moon' || b.category === 'Planet' ? 0 : 1,
      });
    }
    for (const st of BRIGHT_STARS) {
      if (seen.has(st.id)) continue;
      const hor = Astronomy.Horizon(now, observer, st.raHours, st.decDeg, 'normal');
      if (hor.altitude <= 2) continue;
      seen.add(st.id);
      list.push({
        id: st.id,
        name: st.name,
        category: 'Star',
        raHours: st.raHours,
        decDeg: st.decDeg,
        altitudeDeg: hor.altitude,
        mag: st.mag,
        priority: 2,
      });
    }
    return list
      .sort((a, b) => (a.priority !== b.priority ? a.priority - b.priority : a.mag - b.mag))
      .slice(0, 36)
      .map(({ mag: _mag, priority: _priority, ...opt }) => opt);
  }, [
    mountState.connected,
    connectPanelOpen,
    toolsDrawerOpen,
    gotoMinuteBucket,
    location.latitude,
    location.longitude,
    location.elevation,
    weather,
  ]);

  useEffect(() => {
    if (!openLiveSignal) return;
    liveSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (!cameraStreaming && !cameraStarting) {
      void startCameraStream();
    }
    onConsumeLiveSignal?.();
  }, [openLiveSignal]);

  // Live DeviceOrientation listener when AR Overlay is enabled (skipped while synced to a GoTo mount)
  useEffect(() => {
    if (!arOverlay || (mountState.connected && syncMountToAr)) {
      setArSensorLive(false);
      return;
    }
    const handleOrientation = (ev: DeviceOrientationEvent) => {
      const webkitHeading = (ev as unknown as { webkitCompassHeading?: number }).webkitCompassHeading;
      let headingDeg: number | null = null;
      if (typeof webkitHeading === 'number' && Number.isFinite(webkitHeading)) {
        headingDeg = webkitHeading;
      } else if (typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) {
        headingDeg = (360 - ev.alpha) % 360;
      }
      const beta = typeof ev.beta === 'number' && Number.isFinite(ev.beta) ? ev.beta : null;
      if (headingDeg !== null) {
        setAimAzDeg(Math.round(((headingDeg % 360) + 360) % 360));
        setArSensorLive(true);
      }
      if (beta !== null) {
        const mappedAlt = Math.max(-5, Math.min(88, Math.round(90 - beta)));
        setAimAltDeg(mappedAlt);
      }
    };
    window.addEventListener('deviceorientation', handleOrientation);
    return () => window.removeEventListener('deviceorientation', handleOrientation);
  }, [arOverlay, mountState.connected, syncMountToAr]);

  const handleToggleArOverlay = async () => {
    if (arOverlay) {
      setArOverlay(false);
      setArCompassNotice(null);
      return;
    }
    const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
    if (DOE && typeof DOE.requestPermission === 'function') {
      try {
        const res = await DOE.requestPermission();
        if (res !== 'granted') {
          setArCompassNotice('Motion compass denied — use Azimuth/Altitude sliders below to align the AR sky overlay.');
        }
      } catch {
        setArCompassNotice('Use Azimuth/Altitude controls below to align AR overlay if device compass is unavailable.');
      }
    } else if (!('DeviceOrientationEvent' in window)) {
      setArCompassNotice('No hardware compass detected — adjust Azimuth/Altitude below to match camera direction.');
    } else {
      setArCompassNotice(null);
    }
    setArOverlay(true);
  };

  // Real-time projected AR sky targets inside current FOV cone
  const arProjectedTargets = React.useMemo(() => {
    if (!arOverlay) return [];
    const now = new Date();
    const sky = getSkyState(now, location, weather);
    const observer = new Astronomy.Observer(location.latitude, location.longitude, location.elevation || 0);
    const fovW = Math.min(68, Math.max(12, gearMetrics.trueFovDeg > 15 ? gearMetrics.trueFovDeg : 48));
    const fovH = fovW * 0.65;
    const cosAlt = Math.max(0.25, Math.cos((aimAltDeg * Math.PI) / 180));

    const wrapDelta = (d: number) => {
      let x = ((d + 180) % 360 + 360) % 360 - 180;
      if (x < -180) x += 360;
      return x;
    };

    const items: Array<{ id: string; name: string; category: string; mag: number; xPct: number; yPct: number }> = [];
    for (const b of sky.bodies) {
      if (b.altitudeDeg <= 0) continue;
      const dAz = wrapDelta(b.azimuthDeg - aimAzDeg) * cosAlt;
      const dAlt = b.altitudeDeg - aimAltDeg;
      if (Math.abs(dAz) <= fovW * 0.48 && Math.abs(dAlt) <= fovH * 0.48) {
        items.push({
          id: b.id,
          name: b.name,
          category: b.category,
          mag: b.magnitude,
          xPct: 50 + (dAz / fovW) * 100,
          yPct: 50 - (dAlt / fovH) * 100,
        });
      }
    }
    for (const st of BRIGHT_STARS) {
      const hor = Astronomy.Horizon(now, observer, st.raHours, st.decDeg, 'normal');
      if (hor.altitude <= 0) continue;
      const dAz = wrapDelta(hor.azimuth - aimAzDeg) * cosAlt;
      const dAlt = hor.altitude - aimAltDeg;
      if (Math.abs(dAz) <= fovW * 0.48 && Math.abs(dAlt) <= fovH * 0.48) {
        items.push({
          id: st.id,
          name: st.name,
          category: 'Star',
          mag: st.mag,
          xPct: 50 + (dAz / fovW) * 100,
          yPct: 50 - (dAlt / fovH) * 100,
        });
      }
    }
    return items.sort((a, b) => a.mag - b.mag).slice(0, 12);
  }, [arOverlay, location.latitude, location.longitude, location.elevation, weather, aimAzDeg, aimAltDeg, gearMetrics.trueFovDeg]);

  const runAnalysis = async (dataUrl: string, name: string, clearStackStats = true) => {
    setOriginalUrl(dataUrl);
    setReconstructedUrl(null);
    setFileName(name);
    setResult(null);
    setError(null);
    setSavedNotice(false);
    setPlateSolveResult(null);
    setShowPlateSolveLayer(false);
    if (clearStackStats) setStackMeta(null);
    setAnalyzing(true);

    try {
      const prepared = await compressImageForUpload(dataUrl, 1280, 0.85);
      const payload = await postAiJson<{ analysis?: AstroVisionResult; model?: string; error?: string }>(
        '/api/ai/astrovision',
        {
          imageBase64: prepared.dataUrl,
          mimeType: prepared.mimeType,
          locationName: location.label,
          observedAt: new Date().toISOString(),
          equipment: equipment.trim() || undefined,
          exposure: exposure.trim() || undefined,
        },
        { timeoutMs: 65_000, retries: 1, fallbackLabel: 'AstroVision AI' },
      );

      if (!payload.analysis) {
        throw new Error('AstroVision returned an empty analysis.');
      }

      const analysis = { ...payload.analysis, model: payload.model };
      setResult(analysis);

      const { reconstructedDataUrl, compressedOriginalUrl } = await generateReconstructedSkyImage(
        prepared.dataUrl,
        analysis.cloudObscurationPct ?? 25,
        analysis.lightPollutionEstimatePct ?? 25,
        (analysis.identifiedObjects ?? []).map((o) => ({
          name: o.name,
          type: o.type,
          confidence: o.confidence,
          uncertainty: o.uncertainty,
          xPct: o.xPct ?? 50,
          yPct: o.yPct ?? 50,
        })),
      );
      setReconstructedUrl(reconstructedDataUrl);

      // Automatically save every observation to My Observatory (non-blocking if localStorage quota or DB hiccups)
      try {
        await onAutoSaveObservation({
          title: analysis.primarySubject || name || 'Night Sky Capture',
          objectName: analysis.identifiedObjects?.[0]?.name || analysis.primarySubject || 'Night Sky Field',
          objectCategory: analysis.category || 'Astrophotography',
          observedAt: new Date().toISOString(),
          locationName: location.label,
          latitude: location.latitude,
          longitude: location.longitude,
          hideExactLocation: false,
          weatherSummary: weather ? `${weather.temperatureC}°C, ${weather.conditionLabel}` : null,
          cloudCoverPct: weather?.cloudCoverPct ?? null,
          moonPhase,
          moonIlluminationPct,
          equipment: equipment.trim() || null,
          exposureSettings: exposure.trim() || null,
          notes: notes.trim() || null,
          identifiedObjects: analysis.identifiedObjects ?? [],
          analysisSummary: analysis.analysisSummary,
          uncertaintyNotes: analysis.uncertaintyNotes,
          originalImageData: compressedOriginalUrl,
          reconstructedImageData: reconstructedDataUrl,
          isReconstructed: true,
        });
        setSavedNotice(true);
      } catch (saveErr) {
        console.warn('Observation auto-save warning:', saveErr);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setAnalyzing(false);
    }
  };

  useEffect(() => {
    if (pendingImage) {
      const { dataUrl, fileName: pendingName } = pendingImage;
      onClearPendingImage();
      runAnalysis(dataUrl, pendingName);
    }
  }, [pendingImage]);

  const getActiveMediaElement = (): { el: HTMLVideoElement | HTMLImageElement; width: number; height: number } | null => {
    if (isImageStream) {
      const img = imgStreamRef.current;
      if (!img || !img.complete || !img.naturalWidth) return null;
      return { el: img, width: img.naturalWidth, height: img.naturalHeight };
    }
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    return { el: video, width: video.videoWidth, height: video.videoHeight };
  };

  const handleCaptureLiveFrame = () => {
    const active = getActiveMediaElement();
    if (!active) {
      setCameraError('Waiting for the first live frame before capture...');
      return;
    }
    const swapped = orientation.rotateDeg === 90 || orientation.rotateDeg === 270;
    const canvas = document.createElement('canvas');
    canvas.width = swapped ? active.height : active.width;
    canvas.height = swapped ? active.width : active.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (digitalGain > 1.02) {
      ctx.filter = `brightness(${digitalGain.toFixed(2)}) contrast(${(1 + (digitalGain - 1) * 0.2).toFixed(2)})`;
    }
    try {
      drawOrientedFrame(ctx, active.el, canvas.width, canvas.height, orientation);
      const frameUrl = canvas.toDataURL('image/jpeg', 0.9);
      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const prefix = isTelescopeFeedActive ? 'Telescope Capture' : 'Live Sky Capture';
      setCameraError(null);
      void runAnalysis(frameUrl, `${prefix} (${stamp})`);
    } catch {
      setStreamCorsRestricted(true);
      setCameraError(
        'Cannot capture frames from this network stream because its server blocks cross-origin access. Enable CORS on the stream or switch to the App Window tab.',
      );
    }
  };

  const handleBurstStack = async (frameCount: 5 | 10 | 15) => {
    const active = getActiveMediaElement();
    if (!active) {
      setCameraError('Waiting for a live frame before stacking...');
      return;
    }
    setCameraError(null);
    setStackingProgress({ current: 1, total: frameCount });
    try {
      const stacked = await stackVideoFrames(
        active.el,
        frameCount,
        digitalGain,
        (idx, total) => {
          setStackingProgress({ current: idx, total });
        },
        orientation,
      );
      setStackMeta(stacked);
      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const prefix = isTelescopeFeedActive ? 'Telescope' : 'Live';
      await runAnalysis(stacked.stackedDataUrl, `${prefix} ${frameCount}× Stacked Frame (${stamp})`, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Frame stacking failed.';
      if (msg.toLowerCase().includes('cross-origin')) setStreamCorsRestricted(true);
      setCameraError(msg);
    } finally {
      setStackingProgress(null);
    }
  };

  const handleHardwareControlChange = async (key: keyof HardwareCameraControls, value: number) => {
    setHwControls((prev) => {
      const existing = prev[key];
      if (!existing) return prev;
      return { ...prev, [key]: { ...existing, value } };
    });
    const track = streamRef.current?.getVideoTracks()[0];
    await applyTrackHardwareControl(track, key, value);
  };

  // -------------------------------------------------------------------------
  // Smart Observatory Tools Handlers
  // (Live Stack EAA, Video Recording, Time-Lapse, Lucky Imaging, Align, Sequencer, Share Card)
  // -------------------------------------------------------------------------

  useEffect(() => {
    try {
      window.localStorage.setItem(SEQUENCER_STORAGE_KEY, JSON.stringify(seqSteps));
    } catch {
      // ignore
    }
    if (seqMountedRef.current) {
      emitFieldSync({ sequencerSteps: seqSteps });
    } else {
      seqMountedRef.current = true;
    }
  }, [seqSteps]);

  useEffect(() => {
    const onHydrated = () => {
      try {
        const raw = window.localStorage.getItem(SEQUENCER_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          seqMountedRef.current = false;
          setSeqSteps((parsed as SequencerStep[]).slice(0, 30));
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener(FIELD_HYDRATED_EVENT, onHydrated);
    return () => window.removeEventListener(FIELD_HYDRATED_EVENT, onHydrated);
  }, []);

  const getLiveStackSession = () => {
    if (!liveStackSessionRef.current) {
      liveStackSessionRef.current = new LiveStackSession();
    }
    return liveStackSessionRef.current;
  };

  // Cleanup recorder timers & blob URLs on unmount
  useEffect(() => {
    return () => {
      if (recordLoopRef.current) window.clearInterval(recordLoopRef.current);
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (recordStreamRef.current) recordStreamRef.current.getTracks().forEach((t) => t.stop());
      if (recordBlobUrlRef.current) URL.revokeObjectURL(recordBlobUrlRef.current);
    };
  }, []);

  // Re-render stretched live stack canvas immediately when stretch sliders move
  useEffect(() => {
    if (liveStack.frameCount > 0 && showStackedCanvas && liveStackCanvasRef.current && liveStackSessionRef.current) {
      liveStackSessionRef.current.renderStretched(liveStackCanvasRef.current, stretch);
    }
  }, [stretch, showStackedCanvas, liveStack.frameCount]);

  // Continuous live-stacking loop (~2.2 fps accumulation)
  useEffect(() => {
    if (!liveStack.active || liveStack.paused || !cameraStreaming) return;
    let tick = 0;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const active = getActiveMediaElement();
      if (!active) return;
      const session = getLiveStackSession();
      const res = session.addFrame(active.el, orientation, { rejectBlurry, align: true });
      if (res.error) {
        if (res.error.toLowerCase().includes('cross-origin')) setStreamCorsRestricted(true);
        setLiveStack((prev) => ({ ...prev, active: false, paused: false, error: res.error ?? null }));
        return;
      }
      if (res.accepted && liveStackCanvasRef.current && showStackedCanvas) {
        session.renderStretched(liveStackCanvasRef.current, stretch);
      }
      tick++;
      if (res.accepted && (tick % 2 === 1 || res.frameCount <= 3)) {
        setHistogram(session.computeHistogram(64));
      }
      setLiveStack((prev) => ({
        ...prev,
        frameCount: res.frameCount,
        rejectedCount: res.rejectedCount,
        avgShiftPx: res.avgShiftPx,
        snrBoostEst: res.snrBoostEst,
        elapsedSec: res.elapsedSec,
        hasDarkFrame: session.hasDarkFrame,
        error: null,
      }));
    }, 450);
    return () => window.clearInterval(id);
  }, [liveStack.active, liveStack.paused, cameraStreaming, orientation, rejectBlurry, showStackedCanvas, stretch, isImageStream]);

  const handleCaptureDarkFrame = async () => {
    const active = getActiveMediaElement();
    if (!active) return;
    const session = getLiveStackSession();
    setLiveStack((prev) => ({ ...prev, capturingDark: true, error: null }));
    try {
      await session.captureDarkFrame(active.el, orientation, 5);
      setLiveStack((prev) => ({ ...prev, capturingDark: false, hasDarkFrame: true }));
    } catch (err) {
      setLiveStack((prev) => ({
        ...prev,
        capturingDark: false,
        error: err instanceof Error ? err.message : 'Dark frame capture failed.',
      }));
    }
  };

  const handleSendLiveStackToAi = () => {
    const session = liveStackSessionRef.current;
    if (!session || session.count === 0) return;
    const url = session.exportDataUrl(stretch, 'image/jpeg', 0.93);
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setStackMeta({
      stackedDataUrl: url,
      framesStacked: session.count,
      alignedShiftAvgPx: liveStack.avgShiftPx,
      snrBoostEst: liveStack.snrBoostEst,
    });
    void runAnalysis(url, `Live EAA Stack ${session.count}× (${stamp})`, false);
  };

  const handleSaveLiveStackPng = () => {
    const session = liveStackSessionRef.current;
    if (!session || session.count === 0) return;
    const url = session.exportDataUrl(stretch, 'image/png');
    downloadDataUrl(url, `skytrace-livestack-${session.count}x-${Date.now()}.png`);
  };

  const handleOpenLiveStackDarkroom = () => {
    const session = liveStackSessionRef.current;
    if (!session || session.count === 0) return;
    const url = session.exportDataUrl(stretch, 'image/png');
    setDarkroomSource({ url, title: `Live Stack ${session.count}×` });
  };

  const handleRunDiagnostics = useCallback(() => {
    if (cameraStreaming && streamUseCors) {
      const active = getActiveMediaElement();
      if (active) {
        const res = analyzeStarField(active.el, null, driftAnchorRef.current);
        if (!driftAnchorRef.current && res.anchor) {
          driftAnchorRef.current = res.anchor;
        }
        setDiagnostics(res);
        if (res.medianHfrPx !== null) {
          setHfrHistory((prev) => [...prev.slice(-23), res.medianHfrPx as number]);
        }
        return;
      }
    }
    if (originalUrl) {
      const img = new Image();
      img.onload = () => {
        const res = analyzeStarField(img, null, null);
        setDiagnostics(res);
        if (res.medianHfrPx !== null) {
          setHfrHistory((prev) => [...prev.slice(-23), res.medianHfrPx as number]);
        }
      };
      img.src = originalUrl;
    }
  }, [cameraStreaming, streamUseCors, originalUrl]);

  useEffect(() => {
    if (!liveDiagActive || !cameraStreaming || !streamUseCors) return;
    handleRunDiagnostics();
    const id = window.setInterval(handleRunDiagnostics, 1200);
    return () => window.clearInterval(id);
  }, [liveDiagActive, cameraStreaming, streamUseCors, handleRunDiagnostics]);

  // Live Video Recording (oriented canvas + MediaRecorder)
  const handleStartRecording = () => {
    if (typeof MediaRecorder === 'undefined') {
      setRecording((r) => ({ ...r, error: 'Video recording is not supported in this browser.' }));
      return;
    }
    const active = getActiveMediaElement();
    if (!active) {
      setRecording((r) => ({ ...r, error: 'Waiting for live stream frame.' }));
      return;
    }
    const swapped = orientation.rotateDeg === 90 || orientation.rotateDeg === 270;
    const baseW = swapped ? active.height : active.width;
    const baseH = swapped ? active.width : active.height;
    const scale = Math.min(1, 1280 / Math.max(baseW, baseH));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(320, Math.round(baseW * scale));
    canvas.height = Math.max(240, Math.round(baseH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    try {
      const capStream = canvas.captureStream(24);
      const mimeType = pickSupportedRecorderMimeType();
      const recorder = new MediaRecorder(capStream, mimeType ? { mimeType, videoBitsPerSecond: 5_000_000 } : undefined);
      recordChunksRef.current = [];
      recordStreamRef.current = capStream;
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        if (recordLoopRef.current) {
          window.clearInterval(recordLoopRef.current);
          recordLoopRef.current = null;
        }
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        if (recordStreamRef.current) {
          recordStreamRef.current.getTracks().forEach((t) => t.stop());
          recordStreamRef.current = null;
        }
        const usedMime = recorder.mimeType || mimeType || 'video/webm';
        const ext = usedMime.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(recordChunksRef.current, { type: usedMime });
        if (recordBlobUrlRef.current) URL.revokeObjectURL(recordBlobUrlRef.current);
        const url = blob.size > 0 ? URL.createObjectURL(blob) : null;
        recordBlobUrlRef.current = url;
        setRecording((r) => ({ ...r, active: false, lastUrl: url, lastExt: ext }));
      };

      const drawTick = () => {
        try {
          if (showStackedCanvas && liveStackCanvasRef.current && liveStackSessionRef.current && liveStackSessionRef.current.count > 0) {
            ctx.drawImage(liveStackCanvasRef.current, 0, 0, canvas.width, canvas.height);
          } else {
            const cur = getActiveMediaElement();
            if (cur) drawOrientedFrame(ctx, cur.el, canvas.width, canvas.height, orientation);
          }
        } catch {
          recorder.stop();
        }
      };

      drawTick();
      recordLoopRef.current = window.setInterval(drawTick, 42);
      const started = Date.now();
      recordTimerRef.current = window.setInterval(() => {
        setRecording((r) => ({ ...r, elapsedSec: Math.floor((Date.now() - started) / 1000) }));
      }, 500);
      recorder.start(500);
      setRecording((r) => ({ ...r, active: true, elapsedSec: 0, error: null }));
    } catch (err) {
      setRecording((r) => ({
        ...r,
        active: false,
        error: err instanceof Error ? err.message : 'Unable to start video recording.',
      }));
    }
  };

  const handleStopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const handleDownloadRecording = () => {
    if (!recording.lastUrl) return;
    downloadDataUrl(recording.lastUrl, `skytrace-recording-${Date.now()}.${recording.lastExt}`);
  };

  // Time-Lapse Intervalometer
  const captureIntervalFrame = () => {
    const active = getActiveMediaElement();
    if (!active) return null;
    const swapped = orientation.rotateDeg === 90 || orientation.rotateDeg === 270;
    const baseW = swapped ? active.height : active.width;
    const baseH = swapped ? active.width : active.height;
    const scale = Math.min(1, 1080 / Math.max(baseW, baseH));
    const c = document.createElement('canvas');
    c.width = Math.max(240, Math.round(baseW * scale));
    c.height = Math.max(180, Math.round(baseH * scale));
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    try {
      drawOrientedFrame(ctx, active.el, c.width, c.height, orientation);
      return c.toDataURL('image/jpeg', 0.86);
    } catch {
      return null;
    }
  };

  useEffect(() => {
    if (!timelapse.running || !cameraStreaming) return;
    const id = window.setInterval(() => {
      const frame = captureIntervalFrame();
      if (!frame) return;
      setTimelapse((prev) => {
        const next = [...prev.frames, frame];
        return { ...prev, frames: next, running: next.length < prev.targetCount };
      });
    }, timelapse.intervalSec * 1000);
    return () => window.clearInterval(id);
  }, [timelapse.running, timelapse.intervalSec, cameraStreaming, orientation, isImageStream]);

  const handleStartTimelapse = () => {
    const first = captureIntervalFrame();
    setTimelapse((prev) => ({
      ...prev,
      frames: first ? [first] : [],
      running: !first || prev.targetCount > 1,
    }));
  };

  const handleCompileTimelapseVideo = async () => {
    if (timelapse.frames.length < 2) return;
    setTimelapse((p) => ({ ...p, compiling: true }));
    try {
      const blob = await compileFramesToVideo(timelapse.frames, 6);
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      downloadBlob(blob, `skytrace-timelapse-${timelapse.frames.length}frames-${Date.now()}.${ext}`);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Unable to export time-lapse video.');
    } finally {
      setTimelapse((p) => ({ ...p, compiling: false }));
    }
  };

  // Planetary Lucky Imaging
  const handleRunLuckyStack = async (overrideTotal?: 20 | 40 | 60) => {
    const active = getActiveMediaElement();
    if (!active) {
      setCameraError('Waiting for a live frame before running lucky imaging.');
      return;
    }
    const total = overrideTotal ?? luckyFrames;
    setCameraError(null);
    setLuckyProgress({ phase: 'capturing', current: 1, total });
    try {
      const res = await luckyStackFrames(active.el, total, luckyKeepPct, orientation, (phase, current, tot) => {
        setLuckyProgress({ phase, current, total: tot });
      });
      setLastLuckyResult(res);
      setStackMeta({
        stackedDataUrl: res.stackedDataUrl,
        framesStacked: res.framesKept,
        alignedShiftAvgPx: 0,
        snrBoostEst: res.snrBoostEst,
      });
      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      await runAnalysis(res.stackedDataUrl, `Lucky Stack ${res.framesKept}/${res.totalCaptured} (${stamp})`, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lucky imaging failed.';
      if (msg.toLowerCase().includes('cross-origin')) setStreamCorsRestricted(true);
      setCameraError(msg);
    } finally {
      setLuckyProgress(null);
    }
  };

  // Polar alignment clock updates once a minute while displayed
  useEffect(() => {
    if (!showPolarOverlay && !(toolsDrawerOpen && toolsTab === 'align')) return;
    const id = window.setInterval(() => setPolarTick((t) => t + 1), 60_000);
    return () => window.clearInterval(id);
  }, [showPolarOverlay, toolsDrawerOpen, toolsTab]);

  const polarInfo = useMemo(
    () => computePolarAlignment(location.latitude, location.longitude, new Date(), invertPolarScope),
    [location.latitude, location.longitude, invertPolarScope, polarTick],
  );

  // Capture -> Measure -> Auto-Center
  const handleMeasureCenterOffset = (targetName: string) => {
    const active = getActiveMediaElement();
    if (!active) {
      setCameraError('Start a live feed before measuring center offset.');
      return;
    }
    setCenterBusy(true);
    try {
      const ra = mountState.connected && mountState.raHours !== null ? mountState.raHours : 0;
      const dec = mountState.connected && mountState.decDeg !== null ? mountState.decDeg : aimAltDeg;
      const fovW = gearMetrics.trueFovDeg > 0.2 ? gearMetrics.trueFovDeg : 2.0;
      const res = measureCenterOffset(active.el, orientation, ra, dec, targetName, fovW, centerInvertEW, centerInvertNS);
      setCenterResult(res);
    } finally {
      setCenterBusy(false);
    }
  };

  const handleApplyCenterNudge = (raHours: number, decDeg: number, targetName: string) => {
    void handleMountSlewTo({
      id: `center-nudge-${Date.now()}`,
      name: targetName,
      category: 'Centering Nudge',
      raHours,
      decDeg,
      altitudeDeg: aimAltDeg,
    });
  };

  // Guided Session Sequencer helpers
  const runSequencerAction = async (step: SequencerStep) => {
    if (step.action === 'capture') {
      handleCaptureLiveFrame();
    } else if (step.action === 'stack-10') {
      await handleBurstStack(10);
    } else if (step.action === 'lucky-40') {
      await handleRunLuckyStack(40);
    } else if (step.action === 'live-stack') {
      setToolsDrawerOpen(true);
      setToolsTab('live-stack');
      setShowStackedCanvas(true);
      setLiveStack((p) => ({ ...p, active: true, paused: false, error: null }));
    }
  };

  const advanceSequencer = (completedId?: string) => {
    setSeqSteps((prev) => {
      if (prev.length === 0) return prev;
      const curIdx = prev.findIndex((s) => (completedId ? s.id === completedId : s.status === 'active'));
      const nextIdx = curIdx >= 0 ? (curIdx + 1 < prev.length ? curIdx + 1 : -1) : 0;
      return prev.map((s, idx) => {
        if (idx === curIdx) return { ...s, status: 'done' };
        if (idx === nextIdx && s.status !== 'done') return { ...s, status: 'active' };
        return s.status === 'active' ? { ...s, status: 'pending' } : s;
      });
    });
  };

  const handleRunAutoStep = async (step: SequencerStep) => {
    if (!mountState.connected) return;
    setAutoStepBusy(true);
    try {
      await handleMountSlewTo({
        id: step.targetId,
        name: step.name,
        category: step.category,
        raHours: step.raHours,
        decDeg: step.decDeg,
        altitudeDeg: step.altitudeDeg,
      });
      // Wait briefly for mount to settle
      await new Promise((r) => window.setTimeout(r, 3200));
      await runSequencerAction(step);
      if (step.action !== 'live-stack') {
        advanceSequencer(step.id);
      }
    } finally {
      setAutoStepBusy(false);
    }
  };

  // Voice Copilot Command Handler Bridge
  const latestVoiceFnRef = useRef<(cmd: VoiceTelescopeCommand) => Promise<string>>(async () => 'Ready.');
  latestVoiceFnRef.current = async (cmd: VoiceTelescopeCommand): Promise<string> => {
    switch (cmd.type) {
      case 'open-camera':
        liveSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        await startCameraStream();
        return 'Opening live camera viewfinder.';
      case 'stop-camera':
        stopCameraStream();
        setCameraOpen(false);
        return 'Stopped live footage.';
      case 'open-connect':
        liveSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setConnectPanelOpen(true);
        return 'Opened telescope connection setup.';
      case 'freeze':
        if (!cameraStreaming) return 'No live feed is currently running.';
        if (sourceKind === 'stream-snapshot') {
          setCameraPaused(true);
        } else if (videoRef.current) {
          videoRef.current.pause();
          setCameraPaused(true);
        }
        return 'Live frame frozen.';
      case 'resume':
        if (!cameraStreaming) return 'No live feed is currently running.';
        if (sourceKind !== 'stream-snapshot' && videoRef.current) {
          videoRef.current.play().catch(() => {});
        }
        setCameraPaused(false);
        return 'Resumed live feed.';
      case 'capture':
        if (!cameraStreaming) return 'Start a live camera or telescope feed first.';
        handleCaptureLiveFrame();
        return 'Captured live frame and sent it to AstroVision AI.';
      case 'stack':
        if (!cameraStreaming) return 'Start a live feed first to stack frames.';
        void handleBurstStack(cmd.count);
        return `Starting ${cmd.count}-frame aligned burst stack.`;
      case 'live-stack-start':
        if (!cameraStreaming) return 'Start a live feed first to live stack.';
        setToolsDrawerOpen(true);
        setToolsTab('live-stack');
        setShowStackedCanvas(true);
        setLiveStack((p) => ({ ...p, active: true, paused: false, error: null }));
        return 'Continuous live stacking started.';
      case 'live-stack-stop':
        setLiveStack((p) => ({ ...p, active: false, paused: false }));
        return 'Live stacking stopped.';
      case 'lucky-stack':
        if (!cameraStreaming) return 'Start a live feed first for lucky imaging.';
        setToolsDrawerOpen(true);
        setToolsTab('record');
        void handleRunLuckyStack();
        return 'Starting planetary lucky-imaging stack.';
      case 'record-start':
        if (!cameraStreaming) return 'Start a live feed before recording.';
        setToolsDrawerOpen(true);
        setToolsTab('record');
        handleStartRecording();
        return 'Started recording live telescope video.';
      case 'record-stop':
        handleStopRecording();
        return 'Stopped recording. Use Download to save the clip.';
      case 'focus-toggle':
        setFocusAssist((prev) => {
          if (!prev) setSharpnessPeak(0);
          return !prev;
        });
        return focusAssist ? 'Focus assist turned off.' : 'Focus assist enabled.';
      case 'abort-slew':
        if (!mountState.connected) return 'No GoTo mount is connected.';
        await handleMountAbort();
        return 'Mount slew aborted immediately.';
      case 'auto-center':
        if (!cameraStreaming) return 'Start a live feed first to measure center offset.';
        setToolsDrawerOpen(true);
        setToolsTab('align');
        handleMeasureCenterOffset(seqSteps.find((s) => s.status === 'active')?.name || 'Target');
        return 'Captured frame and measured center offset.';
      case 'next-target': {
        if (seqSteps.length === 0) return 'Your tour sequencer is empty. Build tonight’s tour first.';
        advanceSequencer();
        const curIdx = seqSteps.findIndex((s) => s.status === 'active');
        const next = seqSteps[curIdx + 1];
        return next ? `Advanced to ${next.name}.` : 'You reached the end of your tour queue.';
      }
      case 'slew': {
        const q = cmd.targetQuery.toLowerCase();
        if (q === 'sun' || q === 'the sun') {
          return 'Slewing directly to the Sun is blocked for eye and sensor safety.';
        }
        if (!mountState.connected) {
          setConnectPanelOpen(true);
          setConnectTab('mount');
          return 'No GoTo mount is connected yet. I opened the GoTo Mount tab for you.';
        }
        const sky = getSkyState(new Date(), location, weather);
        const matchBody = sky.bodies.find(
          (b) =>
            b.altitudeDeg > 2 &&
            b.id.toLowerCase() !== 'sun' &&
            (b.name.toLowerCase().includes(q) || b.id.toLowerCase() === q),
        );
        const matchStar = !matchBody
          ? gotoTargets.find((t) => t.name.toLowerCase().includes(q) || t.id.toLowerCase() === q)
          : null;
        const chosen: GoToTargetOption | null = matchBody
          ? {
              id: matchBody.id,
              name: matchBody.name,
              category: matchBody.category,
              raHours: matchBody.raHours,
              decDeg: matchBody.decDeg,
              altitudeDeg: matchBody.altitudeDeg,
            }
          : matchStar ?? null;
        if (!chosen) {
          return `Could not find "${cmd.targetQuery}" above the horizon right now.`;
        }
        await handleMountSlewTo(chosen);
        return `Slewing telescope mount to ${chosen.name} at ${Math.round(chosen.altitudeDeg)} degrees altitude.`;
      }
    }
  };

  useEffect(() => {
    if (!onRegisterVoiceHandler) return;
    onRegisterVoiceHandler((cmd) => latestVoiceFnRef.current(cmd));
    return () => onRegisterVoiceHandler(null);
  }, [onRegisterVoiceHandler]);

  const handlePlateSolveCurrent = async () => {
    if (!originalUrl) return;
    setPlateSolving(true);
    setError(null);
    try {
      const solved = await autoPlateSolveAndAnnotate(originalUrl, {
        location,
        observedAtIso: new Date().toISOString(),
        centerAzDeg: aimAzDeg,
        centerAltDeg: aimAltDeg,
        approxFovDeg: gearMetrics.trueFovDeg > 10 ? gearMetrics.trueFovDeg : 48,
      });
      setPlateSolveResult(solved);
      setShowPlateSolveLayer(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto plate-solving failed.');
    } finally {
      setPlateSolving(false);
    }
  };

  const handleFileChange = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (/\.(fits?|fts)$/i.test(file.name)) {
      try {
        setError(null);
        const buf = await file.arrayBuffer();
        const decoded = decodeFitsToImageData(buf, 1400, true);
        const dataUrl = imageDataToDataUrl(decoded.imageData, 'image/jpeg', 0.92);
        if (decoded.header.telescope) maybeAutofillEquipment(decoded.header.telescope);
        if (decoded.header.exposure && !exposure.trim()) setExposure(decoded.header.exposure);
        const label = decoded.header.object ? `${decoded.header.object} (${file.name})` : file.name;
        runAnalysis(dataUrl, label);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to decode FITS image.');
      }
      return;
    }
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        runAnalysis(reader.result, file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">AstroVision — AI Astrophotography Lab</h1>
          <p className="text-xs text-slate-400">
            Live sky/eyepiece footage compartment, photo identification with uncertainty metrics, and clear-sky reconstruction
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (cameraStreaming) {
                stopCameraStream();
                setCameraOpen(false);
              } else {
                startCameraStream();
              }
            }}
            className={`flex min-h-[40px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${
              cameraStreaming
                ? 'border-rose-400/50 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                : 'border-emerald-400/45 bg-emerald-500/15 text-emerald-100 hover:bg-emerald-500/25'
            }`}
          >
            {cameraStreaming ? <VideoOff className="h-4 w-4" /> : <Video className="h-4 w-4" />}
            <span>{cameraStreaming ? 'Stop Live Footage' : 'Live Sky Camera'}</span>
          </button>
          <button
            type="button"
            disabled={analyzing}
            onClick={() => runAnalysis(createSampleNightSkyDataUrl('orion-haze'), 'Sample: Orion Under Light Haze')}
            className="rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:border-sky-400/40 disabled:opacity-45 whitespace-nowrap"
          >
            Sample: Orion
          </button>
          <button
            type="button"
            disabled={analyzing}
            onClick={() => runAnalysis(createSampleNightSkyDataUrl('moon-clouds'), 'Sample: Moon Through Cloud')}
            className="rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:border-sky-400/40 disabled:opacity-45 whitespace-nowrap"
          >
            Sample: Moon
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".fits,.fit,.fts,image/*"
            className="hidden"
            onChange={(e) => {
              void handleFileChange(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={analyzing}
            onClick={() => setBatchStackerOpen(true)}
            title="Offline multi-frame Light/Dark/Flat/Bias calibration & stacking"
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-100 hover:bg-sky-500/25 disabled:opacity-45 whitespace-nowrap"
          >
            <Layers className="h-4 w-4" />
            <span>Batch Stacker</span>
          </button>
          <button
            type="button"
            disabled={analyzing}
            onClick={() => fileInputRef.current?.click()}
            className="flex min-h-[40px] items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-55 whitespace-nowrap"
          >
            <Upload className="h-4 w-4" />
            <span>Upload Photo / FITS</span>
          </button>
        </div>
      </div>

      {/* LIVE FOOTAGE COMPARTMENT — Real-time camera, telescope eyepiece, Wi-Fi stream & GoTo mount */}
      <section ref={liveSectionRef} className="sky-panel rounded-2xl p-4 sm:p-5 space-y-3 border border-emerald-400/30">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/20 border border-emerald-400/35 shrink-0">
              {isTelescopeFeedActive || mountState.connected ? (
                <Telescope className="h-4 w-4 text-emerald-300" />
              ) : (
                <Camera className="h-4 w-4 text-emerald-300" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-sm sm:text-base font-semibold text-white">
                  Live Sky &amp; Telescope Footage
                </h2>
                {cameraStreaming && (
                  <span className="font-mono text-[11px] font-medium text-emerald-300">
                    {cameraPaused ? '· Frozen' : '· Live'}
                  </span>
                )}
                {mountState.connected && (
                  <span className="font-mono text-[11px] text-sky-300">
                    · Mount linked
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Connect a USB eyepiece, Wi-Fi stream, telescope app window, GoTo mount, or device camera and analyze frames with AstroVision AI
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setConnectPanelOpen((v) => !v)}
              aria-expanded={connectPanelOpen}
              className={`flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                connectPanelOpen || isTelescopeFeedActive || mountState.connected
                  ? 'border-sky-400/55 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30'
                  : 'border-white/15 bg-white/5 text-slate-200 hover:border-sky-400/40 hover:bg-white/10'
              }`}
            >
              <Telescope className="h-3.5 w-3.5" />
              <span>Connect Telescope</span>
            </button>
            <button
              type="button"
              onClick={() => setToolsDrawerOpen((v) => !v)}
              aria-expanded={toolsDrawerOpen}
              className={`flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                toolsDrawerOpen || liveStack.active || recording.active || timelapse.running
                  ? 'border-violet-400/55 bg-violet-500/20 text-violet-100 hover:bg-violet-500/30'
                  : 'border-white/15 bg-white/5 text-slate-200 hover:border-violet-400/40 hover:bg-white/10'
              }`}
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>Smart Tools</span>
            </button>
            {onOpenVoiceCopilot && (
              <button
                type="button"
                onClick={onOpenVoiceCopilot}
                title="Hands-Free Voice Copilot"
                aria-label="Open Voice Copilot"
                className="flex min-h-[38px] w-[38px] items-center justify-center rounded-xl border border-white/15 bg-white/5 text-slate-200 hover:border-sky-400/45 hover:bg-white/10"
              >
                <Mic className="h-3.5 w-3.5" />
              </button>
            )}

            {!cameraOpen && !cameraStreaming ? (
              <button
                type="button"
                onClick={() => startCameraStream()}
                className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-500/25 border border-emerald-400/45 px-3.5 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/35 whitespace-nowrap"
              >
                <Video className="h-3.5 w-3.5" />
                <span>Open Camera</span>
              </button>
            ) : (
              <>
                {isCameraOrUsb && videoDevices.length > 1 && (
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedDeviceId(nextId);
                      void startCameraStream(undefined, nextId);
                    }}
                    aria-label="Select camera device"
                    className="min-h-[38px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1.5 text-xs text-slate-200 max-w-[180px]"
                  >
                    {videoDevices.map((d, i) => (
                      <option key={d.deviceId || `cam-${i}`} value={d.deviceId}>
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                )}
                {isCameraOrUsb && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = facingMode === 'environment' ? 'user' : 'environment';
                      setFacingMode(next);
                      setSelectedDeviceId('');
                      void startCameraStream(next, '');
                    }}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10 whitespace-nowrap"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Flip Lens</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const idx = RETICLE_CYCLE.indexOf(reticleStyle);
                    setReticleStyle(RETICLE_CYCLE[(idx + 1) % RETICLE_CYCLE.length]);
                  }}
                  className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs whitespace-nowrap ${
                    reticleStyle !== 'off'
                      ? 'border-sky-400/45 bg-sky-500/20 text-sky-100'
                      : 'border-white/15 bg-white/5 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  <span>{RETICLE_LABEL[reticleStyle]}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleArOverlay}
                  className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs whitespace-nowrap ${
                    arOverlay
                      ? 'border-cyan-400/55 bg-cyan-500/25 text-cyan-100'
                      : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Compass className="h-3.5 w-3.5" />
                  <span>AR Sky Overlay</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopCameraStream();
                    setCameraOpen(false);
                    setCameraError(null);
                  }}
                  className="min-h-[38px] rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                >
                  Close
                </button>
              </>
            )}
          </div>
        </div>

        <TelescopeConnectPanel
          open={connectPanelOpen}
          onClose={() => setConnectPanelOpen(false)}
          activeTab={connectTab}
          onChangeTab={setConnectTab}
          sourceKind={sourceKind}
          activeSourceLabel={activeSourceLabel}
          videoDevices={videoDevices}
          selectedDeviceId={selectedDeviceId}
          scanningDevices={scanningDevices}
          resolutionPreset={resolutionPreset}
          onChangeResolutionPreset={setResolutionPreset}
          onScanUsbDevices={() => void scanUsbDevices()}
          onConnectUsbDevice={(deviceId, preset) => {
            setSelectedDeviceId(deviceId);
            setResolutionPreset(preset);
            void startCameraStream(undefined, deviceId, preset, 'usb');
          }}
          streamUrl={streamUrl}
          onChangeStreamUrl={setStreamUrl}
          streamKind={streamKind}
          onChangeStreamKind={setStreamKind}
          snapshotIntervalSec={snapshotIntervalSec}
          onChangeSnapshotIntervalSec={setSnapshotIntervalSec}
          onConnectNetworkStream={connectNetworkStream}
          onStartWindowCapture={() => void startWindowCapture()}
          onDisconnectFeed={() => {
            stopCameraStream();
            setCameraOpen(false);
            setCameraError(null);
          }}
          mountState={mountState}
          mountConnecting={mountConnecting}
          mountError={mountError}
          alpacaUrl={alpacaUrl}
          onChangeAlpacaUrl={setAlpacaUrl}
          alpacaDeviceNum={alpacaDeviceNum}
          onChangeAlpacaDeviceNum={setAlpacaDeviceNum}
          serialProtocol={serialProtocol}
          onChangeSerialProtocol={setSerialProtocol}
          serialBaud={serialBaud}
          onChangeSerialBaud={setSerialBaud}
          onConnectAlpaca={(url, num) => void connectAlpaca(url, num)}
          onConnectSerial={(proto, baud) => void connectSerial(proto, baud)}
          onDisconnectMount={() => void disconnectMount()}
          syncMountToAr={syncMountToAr}
          onToggleSyncMountToAr={setSyncMountToAr}
          opticsSummary={gearMetrics.summaryLabel}
        />

        {(cameraOpen || cameraStreaming || cameraError) && (
          <div className="space-y-3 pt-1">
            {(() => {
              const mediaTransform = `scale(${previewZoom}) rotate(${orientation.rotateDeg}deg) scaleX(${orientation.flipH ? -1 : 1}) scaleY(${orientation.flipV ? -1 : 1})`;
              const mediaFilter =
                digitalGain > 1.02
                  ? `brightness(${digitalGain.toFixed(2)}) contrast(${(1 + (digitalGain - 1) * 0.2).toFixed(2)})`
                  : undefined;
              const isRotated =
                orientation.flipH || orientation.flipV || orientation.rotateDeg !== 0;

              return (
                <div className="relative overflow-hidden rounded-xl border border-white/15 bg-[#03050d] min-h-[260px] sm:min-h-[340px] flex items-center justify-center">
                  {isImageStream ? (
                    activeStreamSrc ? (
                      <img
                        key={`img-stream-${streamUseCors ? 'cors' : 'nocors'}`}
                        ref={imgStreamRef}
                        src={activeStreamSrc}
                        crossOrigin={streamUseCors ? 'anonymous' : undefined}
                        alt="Live telescope network stream"
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          setCameraStreaming(true);
                          setCameraStarting(false);
                          setCameraError(null);
                          if (img.naturalWidth && img.naturalHeight) {
                            setLiveResolution(`${img.naturalWidth}×${img.naturalHeight}`);
                          }
                        }}
                        onError={() => {
                          if (streamUseCors && activeStreamBaseUrl) {
                            setStreamUseCors(false);
                            setStreamCorsRestricted(true);
                            setActiveStreamSrc(
                              sourceKind === 'stream-snapshot'
                                ? appendCacheBuster(activeStreamBaseUrl, Date.now())
                                : activeStreamBaseUrl,
                            );
                            return;
                          }
                          if (!cameraStreaming) {
                            setCameraStarting(false);
                            setCameraError(
                              'Could not load the network stream. Verify the URL and that your telescope is on the same network, or use the App Window tab if blocked by HTTPS mixed-content.',
                            );
                          }
                        }}
                        style={{ transform: mediaTransform, filter: mediaFilter }}
                        className={`w-full max-h-[420px] object-contain transition-transform duration-150 ${
                          cameraStreaming ? 'block' : 'hidden'
                        }`}
                      />
                    ) : null
                  ) : (
                    <video
                      key={sourceKind === 'stream-video' ? `vid-net-${streamUseCors ? 'cors' : 'nocors'}` : 'vid-local'}
                      ref={videoRef}
                      src={sourceKind === 'stream-video' ? activeStreamSrc || undefined : undefined}
                      crossOrigin={sourceKind === 'stream-video' && streamUseCors ? 'anonymous' : undefined}
                      autoPlay
                      playsInline
                      muted
                      onLoadedData={(e) => {
                        if (sourceKind !== 'stream-video') return;
                        const vid = e.currentTarget;
                        vid.play().catch(() => {});
                        setCameraStreaming(true);
                        setCameraStarting(false);
                        setCameraError(null);
                        if (vid.videoWidth && vid.videoHeight) {
                          setLiveResolution(`${vid.videoWidth}×${vid.videoHeight}`);
                        }
                      }}
                      onError={() => {
                        if (sourceKind !== 'stream-video' || !activeStreamBaseUrl) return;
                        if (streamUseCors) {
                          setStreamUseCors(false);
                          setStreamCorsRestricted(true);
                          return;
                        }
                        setCameraStarting(false);
                        setCameraStreaming(false);
                        setCameraError(
                          'Could not play the video stream URL. Confirm the address, codec support, and network reachability, or try App Window capture.',
                        );
                      }}
                      style={{ transform: mediaTransform, filter: mediaFilter }}
                      className={`w-full max-h-[420px] object-contain transition-transform duration-150 ${
                        cameraStreaming ? 'block' : 'hidden'
                      }`}
                    />
                  )}

                  {/* Live Stacked Stretched Canvas Overlay (EAA Mode) */}
                  <canvas
                    ref={liveStackCanvasRef}
                    style={{ transform: `scale(${previewZoom})` }}
                    className={`pointer-events-none absolute inset-0 m-auto h-full w-full max-h-[420px] object-contain transition-transform duration-150 ${
                      cameraStreaming && showStackedCanvas && liveStack.frameCount > 0 ? 'block' : 'hidden'
                    }`}
                  />

                  {/* Optical Alignment Reticle Overlay */}
                  {cameraStreaming && reticleStyle === 'crosshair' && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="h-28 w-28 rounded-full border border-sky-400/50 flex items-center justify-center">
                        <div className="h-2 w-2 rounded-full bg-sky-300/80" />
                      </div>
                      <div className="absolute inset-x-0 top-1/2 h-px bg-sky-400/20" />
                      <div className="absolute inset-y-0 left-1/2 w-px bg-sky-400/20" />
                    </div>
                  )}

                  {cameraStreaming && reticleStyle === 'telrad' && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="h-56 w-56 rounded-full border border-rose-400/45 flex items-center justify-center">
                        <div className="h-28 w-28 rounded-full border border-rose-400/55 flex items-center justify-center">
                          <div className="h-8 w-8 rounded-full border border-rose-400/75 flex items-center justify-center">
                            <div className="h-1 w-1 rounded-full bg-rose-300" />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {cameraStreaming && reticleStyle === 'thirds' && (
                    <div className="pointer-events-none absolute inset-0">
                      <div className="absolute inset-y-0 left-1/3 w-px bg-white/15" />
                      <div className="absolute inset-y-0 left-2/3 w-px bg-white/15" />
                      <div className="absolute inset-x-0 top-1/3 h-px bg-white/15" />
                      <div className="absolute inset-x-0 top-2/3 h-px bg-white/15" />
                    </div>
                  )}

                  {cameraStreaming && showPolarOverlay && (
                    <PolarScopeOverlay info={polarInfo} inverted={invertPolarScope} />
                  )}

                  {cameraStreaming && showBahtinovOverlay && <BahtinovMaskOverlay />}

                  {/* Focus Assist Center Patch & Sharpness Readout */}
                  {cameraStreaming && focusAssist && (
                    <>
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div className="h-[40%] aspect-square border border-dashed border-amber-300/70 rounded-sm" />
                      </div>
                      <div className="absolute top-3 right-3 rounded-lg bg-slate-950/85 border border-white/15 px-3 py-2 text-[11px] font-mono tabular-nums space-y-1 min-w-[155px]">
                        <div className="flex items-center justify-between gap-2 text-amber-200">
                          <span>Sharpness</span>
                          <span className="font-semibold">
                            {sharpnessScore !== null ? sharpnessScore.toFixed(1) : streamCorsRestricted ? 'Blocked' : '—'}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full bg-amber-400 transition-all duration-150"
                            style={{
                              width: `${Math.min(
                                100,
                                sharpnessScore !== null && sharpnessPeak > 0 ? (sharpnessScore / sharpnessPeak) * 100 : 0,
                              )}%`,
                            }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                          <span>Peak {sharpnessPeak.toFixed(1)}</span>
                          <button
                            type="button"
                            onClick={() => setSharpnessPeak(sharpnessScore ?? 0)}
                            className="text-sky-300 hover:text-sky-200"
                          >
                            Reset
                          </button>
                        </div>
                      </div>
                    </>
                  )}

                  {/* Live AR Sky Targets Projection Layer */}
                  {cameraStreaming && arOverlay && (
                    <div className="pointer-events-none absolute inset-0 overflow-hidden">
                      {arProjectedTargets.map((t) => (
                        <div
                          key={t.id}
                          style={{ left: `${t.xPct}%`, top: `${t.yPct}%` }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
                        >
                          <div className="h-5 w-5 rounded-full border border-cyan-300/85 bg-cyan-400/10 flex items-center justify-center">
                            <div className="h-1.5 w-1.5 rounded-full bg-cyan-300" />
                          </div>
                          <span className="mt-0.5 rounded bg-slate-950/85 border border-cyan-400/35 px-1.5 py-0.5 font-mono text-[10px] text-cyan-200 whitespace-nowrap">
                            {t.name} ({t.mag.toFixed(1)}m)
                          </span>
                        </div>
                      ))}
                      <div className="absolute top-3 left-3 rounded-lg bg-slate-950/85 border border-cyan-400/35 px-2.5 py-1 font-mono text-[10px] text-cyan-200 tabular-nums">
                        AR AIM · AZ {aimAzDeg}° · ALT {aimAltDeg}° ·{' '}
                        {mountState.connected && syncMountToAr
                          ? 'MOUNT SYNCED'
                          : arSensorLive
                            ? 'COMPASS LIVE'
                            : 'MANUAL AIM'}{' '}
                        · {arProjectedTargets.length} IN VIEW
                      </div>
                    </div>
                  )}

                  {/* Quiet bottom-left feed HUD */}
                  {cameraStreaming && (
                    <div className="pointer-events-none absolute bottom-3 left-3 rounded-md bg-black/75 px-2.5 py-1 font-mono text-[11px] text-slate-200 tabular-nums max-w-[85%] truncate">
                      {activeSourceLabel || 'Live Feed'}
                      {liveResolution ? ` · ${liveResolution}` : ''}
                      {previewZoom > 1 ? ` · ${previewZoom}×` : ''}
                      {isRotated
                        ? ` · ${[
                            orientation.flipH ? 'Flip H' : '',
                            orientation.flipV ? 'Flip V' : '',
                            orientation.rotateDeg ? `${orientation.rotateDeg}°` : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}`
                        : ''}
                      {streamCorsRestricted ? ' · View only (CORS)' : ''}
                    </div>
                  )}

                  {stackingProgress && (
                    <div className="pointer-events-none absolute inset-0 bg-slate-950/70 flex flex-col items-center justify-center gap-2 text-xs text-cyan-100">
                      <Loader2 className="h-6 w-6 animate-spin text-cyan-400" />
                      <span className="font-mono font-semibold">
                        Aligning &amp; Stacking Frame {stackingProgress.current} / {stackingProgress.total}...
                      </span>
                    </div>
                  )}

                  {cameraStarting && (
                    <div className="flex flex-col items-center gap-2 text-xs text-slate-300 p-8">
                      <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
                      <span>Connecting live optical feed...</span>
                    </div>
                  )}

                  {!cameraStarting && !cameraStreaming && cameraError && (
                    <div className="max-w-md p-6 text-center space-y-3">
                      <AlertTriangle className="mx-auto h-8 w-8 text-amber-300" />
                      <p className="text-xs text-slate-200 leading-relaxed">{cameraError}</p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConnectPanelOpen(true)}
                          className="rounded-lg border border-sky-400/40 bg-sky-500/20 px-3.5 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-500/30"
                        >
                          Open Telescope Setup
                        </button>
                        <button
                          type="button"
                          onClick={() => void startCameraStream()}
                          className="rounded-lg border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
                        >
                          Retry Camera
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {cameraStreaming && cameraError && (
              <p className="flex items-start gap-2 text-xs text-amber-300 px-1 leading-relaxed">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{cameraError}</span>
              </p>
            )}

            {cameraStreaming && (
              <div className="space-y-2.5 border-t border-white/10 pt-3 text-xs">
                {/* Optical orientation, zoom, focus & gain row */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOrientation((o) => ({ ...o, flipH: !o.flipH }))}
                      aria-pressed={orientation.flipH}
                      title="Mirror horizontally (refractor star diagonal)"
                      className={`flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                        orientation.flipH
                          ? 'border-sky-400/50 bg-sky-500/20 text-sky-100'
                          : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <FlipHorizontal2 className="h-3.5 w-3.5" />
                      <span>Flip H</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrientation((o) => ({ ...o, flipV: !o.flipV }))}
                      aria-pressed={orientation.flipV}
                      title="Invert vertically (Newtonian reflector)"
                      className={`flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                        orientation.flipV
                          ? 'border-sky-400/50 bg-sky-500/20 text-sky-100'
                          : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <FlipVertical2 className="h-3.5 w-3.5" />
                      <span>Flip V</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setOrientation((o) => ({
                          ...o,
                          rotateDeg: (((o.rotateDeg + 90) % 360) as 0 | 90 | 180 | 270),
                        }))
                      }
                      title="Rotate preview and capture 90° clockwise"
                      className={`flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                        orientation.rotateDeg !== 0
                          ? 'border-sky-400/50 bg-sky-500/20 text-sky-100'
                          : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>{orientation.rotateDeg ? `${orientation.rotateDeg}°` : 'Rotate'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewZoom((z) => (z === 1 ? 2 : z === 2 ? 4 : 1))}
                      title="Digital preview zoom (helps framing and focus)"
                      className={`flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap tabular-nums ${
                        previewZoom > 1
                          ? 'border-sky-400/50 bg-sky-500/20 text-sky-100'
                          : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                      <span>{previewZoom}×</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFocusAssist((prev) => {
                          if (!prev) setSharpnessPeak(0);
                          return !prev;
                        });
                      }}
                      aria-pressed={focusAssist}
                      title="Measure center-frame sharpness to dial in telescope focus"
                      className={`flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                        focusAssist
                          ? 'border-amber-400/55 bg-amber-500/20 text-amber-100'
                          : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <Focus className="h-3.5 w-3.5" />
                      <span>Focus Assist</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2.5 min-w-[200px]">
                    <span className="text-[11px] text-slate-300 whitespace-nowrap">Boost:</span>
                    <input
                      type="range"
                      min={1}
                      max={2.4}
                      step={0.1}
                      value={digitalGain}
                      onChange={(e) => setDigitalGain(Number(e.target.value))}
                      aria-label="Digital night gain"
                      className="w-28 sm:w-36 accent-emerald-400"
                    />
                    <span className="font-mono text-[11px] text-emerald-300 tabular-nums w-8">
                      {digitalGain.toFixed(1)}×
                    </span>
                  </div>
                </div>

                {/* Capture, Freeze & Burst Stack actions */}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={sourceKind === 'stream-mjpeg'}
                    title={
                      sourceKind === 'stream-mjpeg'
                        ? 'Freeze is available for camera, window, video URL, and snapshot feeds'
                        : undefined
                    }
                    onClick={() => {
                      if (sourceKind === 'stream-snapshot') {
                        setCameraPaused((p) => !p);
                        return;
                      }
                      const vid = videoRef.current;
                      if (!vid) return;
                      if (cameraPaused) {
                        vid.play().catch(() => {});
                        setCameraPaused(false);
                      } else {
                        vid.pause();
                        setCameraPaused(true);
                      }
                    }}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40 whitespace-nowrap"
                  >
                    {cameraPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    <span>{cameraPaused ? 'Resume Feed' : 'Freeze Frame'}</span>
                  </button>

                  <div className="flex items-center gap-1 rounded-lg border border-violet-400/35 bg-violet-500/10 p-0.5">
                    <Layers className="ml-1.5 h-3.5 w-3.5 text-violet-300 shrink-0" />
                    {([5, 10, 15] as const).map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        disabled={analyzing || Boolean(stackingProgress) || streamCorsRestricted}
                        onClick={() => void handleBurstStack(cnt)}
                        title={
                          streamCorsRestricted
                            ? 'Blocked by cross-origin restriction on this stream'
                            : `Capture, star-align & stack ${cnt} live frames`
                        }
                        className="rounded-md px-2 py-1.5 font-mono text-[11px] font-semibold text-violet-100 hover:bg-violet-500/25 disabled:opacity-45"
                      >
                        Stack {cnt}×
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={analyzing || Boolean(stackingProgress) || streamCorsRestricted}
                    onClick={handleCaptureLiveFrame}
                    title={streamCorsRestricted ? 'Blocked by cross-origin restriction on this stream' : undefined}
                    className="flex min-h-[38px] items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-sky-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Aperture className="h-4 w-4" />
                    <span>Capture &amp; Analyze</span>
                  </button>
                </div>

                {/* Real Hardware UVC Camera Sensor Sliders (only rendered for supported controls) */}
                {isCameraOrUsb && Object.keys(hwControls).length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/10 pt-2.5 text-[11px] text-slate-300">
                    {(Object.keys(hwControls) as Array<keyof HardwareCameraControls>).map((key) => {
                      const ctrl = hwControls[key];
                      if (!ctrl) return null;
                      return (
                        <label key={key} className="flex items-center gap-2">
                          <span className="text-slate-400">{HW_CONTROL_LABELS[key]}</span>
                          <input
                            type="range"
                            min={ctrl.min}
                            max={ctrl.max}
                            step={ctrl.step}
                            value={ctrl.value}
                            onChange={(e) => void handleHardwareControlChange(key, Number(e.target.value))}
                            className="w-24 accent-sky-400"
                          />
                        </label>
                      );
                    })}
                  </div>
                )}

                {arOverlay && (
                  <div className="flex flex-wrap items-center gap-4 border-t border-white/10 pt-2.5 text-[11px] text-cyan-200">
                    {mountState.connected && syncMountToAr ? (
                      <span>
                        AR aim is synced automatically to {mountState.name} (Az {aimAzDeg}° · Alt {aimAltDeg}°).
                      </span>
                    ) : (
                      <>
                        <span className="font-semibold">AR Aim Calibration:</span>
                        <label className="flex items-center gap-2">
                          <span className="text-slate-400">Azimuth</span>
                          <input
                            type="range"
                            min={0}
                            max={359}
                            value={aimAzDeg}
                            onChange={(e) => {
                              setAimAzDeg(Number(e.target.value));
                              setArSensorLive(false);
                            }}
                            className="w-28 accent-cyan-400"
                          />
                          <span className="font-mono tabular-nums w-9">{aimAzDeg}°</span>
                        </label>
                        <label className="flex items-center gap-2">
                          <span className="text-slate-400">Altitude</span>
                          <input
                            type="range"
                            min={5}
                            max={88}
                            value={aimAltDeg}
                            onChange={(e) => {
                              setAimAltDeg(Number(e.target.value));
                              setArSensorLive(false);
                            }}
                            className="w-24 accent-cyan-400"
                          />
                          <span className="font-mono tabular-nums w-8">{aimAltDeg}°</span>
                        </label>
                        {arCompassNotice && <span className="text-amber-300">{arCompassNotice}</span>}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {!cameraOpen && !cameraStreaming && !cameraError && !connectPanelOpen && (
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs">
            <p className="text-slate-300 leading-relaxed max-w-2xl">
              Stream from a USB eyepiece, Wi-Fi telescope camera, or desktop capture app (SharpCap, ASIStudio, N.I.N.A.), or link a GoTo mount for live coordinates and AR sky alignment.
            </p>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConnectPanelOpen(true)}
                className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap"
              >
                <Telescope className="h-3.5 w-3.5" />
                <span>Connect Telescope</span>
              </button>
              <button
                type="button"
                onClick={() => void startCameraStream()}
                className="min-h-[38px] rounded-xl border border-emerald-400/45 bg-emerald-500/20 px-3.5 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30 whitespace-nowrap"
              >
                Start Camera
              </button>
            </div>
          </div>
        )}

        <TelescopeToolsDrawer
          open={toolsDrawerOpen}
          activeTab={toolsTab}
          onChangeTab={setToolsTab}
          streaming={cameraStreaming}
          corsRestricted={streamCorsRestricted}
          mountState={mountState}
          gotoTargets={gotoTargets}
          liveStack={liveStack}
          showStackedCanvas={showStackedCanvas}
          onToggleShowStackedCanvas={setShowStackedCanvas}
          rejectBlurry={rejectBlurry}
          onToggleRejectBlurry={setRejectBlurry}
          histogram={histogram}
          stretch={stretch}
          onChangeStretch={setStretch}
          onAutoStretch={() => {
            if (liveStackSessionRef.current) {
              setStretch(liveStackSessionRef.current.autoStretchParams());
            }
          }}
          onStartLiveStack={() => {
            setShowStackedCanvas(true);
            setLiveStack((p) => ({ ...p, active: true, paused: false, error: null }));
          }}
          onPauseResumeLiveStack={() => setLiveStack((p) => ({ ...p, paused: !p.paused }))}
          onStopLiveStack={() => setLiveStack((p) => ({ ...p, active: false, paused: false }))}
          onResetLiveStack={() => {
            liveStackSessionRef.current?.reset();
            setHistogram(new Array<number>(64).fill(0));
            setLiveStack((p) => ({
              ...p,
              frameCount: 0,
              rejectedCount: 0,
              avgShiftPx: 0,
              snrBoostEst: 1,
              elapsedSec: 0,
              error: null,
            }));
          }}
          onCaptureDarkFrame={() => void handleCaptureDarkFrame()}
          onClearDarkFrame={() => {
            liveStackSessionRef.current?.clearDarkFrame();
            setLiveStack((p) => ({ ...p, hasDarkFrame: false }));
          }}
          onSendLiveStackToAi={handleSendLiveStackToAi}
          onSaveLiveStackPng={handleSaveLiveStackPng}
          onOpenLiveStackDarkroom={handleOpenLiveStackDarkroom}
          recording={recording}
          onStartRecording={handleStartRecording}
          onStopRecording={handleStopRecording}
          onDownloadRecording={handleDownloadRecording}
          timelapse={timelapse}
          onChangeTimelapseInterval={(sec) => setTimelapse((p) => ({ ...p, intervalSec: sec }))}
          onChangeTimelapseCount={(count) => setTimelapse((p) => ({ ...p, targetCount: count }))}
          onStartTimelapse={handleStartTimelapse}
          onStopTimelapse={() => setTimelapse((p) => ({ ...p, running: false }))}
          onClearTimelapse={() => setTimelapse((p) => ({ ...p, frames: [] }))}
          onCompileTimelapseVideo={() => void handleCompileTimelapseVideo()}
          onAnalyzeDataUrl={(dataUrl, label) => void runAnalysis(dataUrl, label)}
          luckyFrames={luckyFrames}
          onChangeLuckyFrames={setLuckyFrames}
          luckyKeepPct={luckyKeepPct}
          onChangeLuckyKeepPct={setLuckyKeepPct}
          luckyProgress={luckyProgress}
          lastLuckyResult={lastLuckyResult}
          onRunLuckyStack={() => void handleRunLuckyStack()}
          polarInfo={polarInfo}
          showPolarOverlay={showPolarOverlay}
          onTogglePolarOverlay={() => setShowPolarOverlay((v) => !v)}
          invertPolarScope={invertPolarScope}
          onToggleInvertPolarScope={() => setInvertPolarScope((v) => !v)}
          showBahtinovOverlay={showBahtinovOverlay}
          onToggleBahtinovOverlay={() => setShowBahtinovOverlay((v) => !v)}
          centerInvertEW={centerInvertEW}
          onToggleCenterInvertEW={() => setCenterInvertEW((v) => !v)}
          centerInvertNS={centerInvertNS}
          onToggleCenterInvertNS={() => setCenterInvertNS((v) => !v)}
          centerResult={centerResult}
          centerBusy={centerBusy}
          onMeasureCenterOffset={handleMeasureCenterOffset}
          onApplyCenterNudge={handleApplyCenterNudge}
          onOpenMountConnect={() => {
            setConnectPanelOpen(true);
            setConnectTab('mount');
          }}
          tourFilter={tourFilter}
          onChangeTourFilter={setTourFilter}
          steps={seqSteps}
          onBuildTour={(f) => setSeqSteps(buildTonightTour(location, weather, f, 6))}
          onAddStep={(t) => {
            const next: SequencerStep = {
              id: `seq-${t.id}-${Date.now()}`,
              targetId: t.id,
              name: t.name,
              category: t.category,
              raHours: t.raHours,
              decDeg: t.decDeg,
              altitudeDeg: Math.round(t.altitudeDeg),
              magnitude: 0,
              moonSepDeg: 90,
              action: t.category === 'Planet' || t.category === 'Moon' ? 'lucky-40' : 'stack-10',
              status: seqSteps.length === 0 ? 'active' : 'pending',
              note: `${t.category} · ${Math.round(t.altitudeDeg)}° alt`,
            };
            setSeqSteps((prev) => [...prev, next]);
          }}
          onRemoveStep={(id) => setSeqSteps((prev) => prev.filter((s) => s.id !== id))}
          onMoveStep={(id, dir) =>
            setSeqSteps((prev) => {
              const idx = prev.findIndex((s) => s.id === id);
              const nextIdx = idx + dir;
              if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev;
              const copy = [...prev];
              const [item] = copy.splice(idx, 1);
              copy.splice(nextIdx, 0, item);
              return copy;
            })
          }
          onChangeStepAction={(id, action: SequenceActionKind) =>
            setSeqSteps((prev) => prev.map((s) => (s.id === id ? { ...s, action } : s)))
          }
          onSetActiveStep={(id) =>
            setSeqSteps((prev) =>
              prev.map((s) => ({ ...s, status: s.id === id ? 'active' : s.status === 'active' ? 'pending' : s.status })),
            )
          }
          onToggleStepDone={(id) =>
            setSeqSteps((prev) =>
              prev.map((s) => (s.id === id ? { ...s, status: s.status === 'done' ? 'pending' : 'done' } : s)),
            )
          }
          onRunStepSlew={(step) =>
            void handleMountSlewTo({
              id: step.targetId,
              name: step.name,
              category: step.category,
              raHours: step.raHours,
              decDeg: step.decDeg,
              altitudeDeg: step.altitudeDeg,
            })
          }
          onRunStepAction={(step) => void runSequencerAction(step)}
          onRunAutoStep={(step) => void handleRunAutoStep(step)}
          autoStepBusy={autoStepBusy}
          diagnostics={diagnostics}
          hfrHistory={hfrHistory}
          liveDiagActive={liveDiagActive}
          onRunDiagnostics={handleRunDiagnostics}
          onToggleLiveDiagnostics={() => setLiveDiagActive((v) => !v)}
          onResetDriftAnchor={() => {
            driftAnchorRef.current = diagnostics?.anchor ?? null;
            setDiagnostics((d) => (d ? { ...d, driftDxPx: 0, driftDyPx: 0, driftTotalPx: 0 } : d));
          }}
          hasCapturedImage={Boolean(originalUrl)}
          onOpenCapturedDarkroom={
            originalUrl
              ? () => setDarkroomSource({ url: originalUrl, title: result?.primarySubject || fileName || 'Night Sky Capture' })
              : undefined
          }
          defaultFRatio={
            equipmentProfile && equipmentProfile.apertureMm > 0
              ? equipmentProfile.focalLengthMm / equipmentProfile.apertureMm
              : 6
          }
        />

        <TelescopeHandControllerBar
          mountState={mountState}
          mountError={mountError}
          slewSpeed={slewSpeed}
          onChangeSlewSpeed={setSlewSpeed}
          onMoveStart={(dir) => void handleMountMoveStart(dir)}
          onMoveStop={(dir) => void handleMountMoveStop(dir)}
          onAbortSlew={() => void handleMountAbort()}
          onToggleTracking={(enabled) => void handleMountToggleTracking(enabled)}
          syncMountToAr={syncMountToAr}
          onToggleSyncMountToAr={setSyncMountToAr}
          onDisconnectMount={() => void disconnectMount()}
          targets={gotoTargets}
          onSlewToTarget={(t) => void handleMountSlewTo(t)}
        />
      </section>

      {/* Optional real camera/telescope metadata (never fabricated) */}
      <div className="sky-panel rounded-2xl p-4 grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
        <div>
          <label className="block text-slate-400 mb-1">Telescope / Lens (Optional)</label>
          <input
            type="text"
            value={equipment}
            onChange={(e) => setEquipment(e.target.value)}
            placeholder="e.g. 80mm APO Refractor or 24mm f/1.8"
            className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white placeholder:text-slate-600"
          />
        </div>
        <div>
          <label className="block text-slate-400 mb-1">Exposure Settings (Optional)</label>
          <input
            type="text"
            value={exposure}
            onChange={(e) => setExposure(e.target.value)}
            placeholder="e.g. 20s · ISO 1600 · f/2.8"
            className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white placeholder:text-slate-600"
          />
        </div>
        <div>
          <label className="block text-slate-400 mb-1">Observer Notes (Optional)</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Seeing notes, filter used..."
            className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-white placeholder:text-slate-600"
          />
        </div>
      </div>

      {/* Upload / Sample Launchpad when no image yet */}
      {!originalUrl && (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFileChange(e.dataTransfer.files);
          }}
          className="sky-panel rounded-2xl border-dashed border-sky-400/30 p-8 text-center space-y-4"
        >
          <Sparkles className="mx-auto h-9 w-9 text-sky-300" />
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              Drop an astronomy photo or capture from your live feed above
            </h2>
            <p className="mt-1 text-xs text-slate-400 max-w-xl mx-auto">
              AstroVision keeps your original photograph untouched on the left and generates an explicitly labeled simulated clear-sky reconstruction on the right.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              onClick={() =>
                runAnalysis(createSampleNightSkyDataUrl('orion-haze'), 'Sample: Orion Under Light Haze')
              }
              className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs text-slate-200 hover:border-sky-400/40"
            >
              Try Sample: Orion + Haze
            </button>
            <button
              onClick={() =>
                runAnalysis(createSampleNightSkyDataUrl('moon-clouds'), 'Sample: Moon Through Cloud')
              }
              className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs text-slate-200 hover:border-sky-400/40"
            >
              Try Sample: Moon + Thin Cloud
            </button>
            <button
              onClick={() =>
                runAnalysis(createSampleNightSkyDataUrl('milky-way'), 'Sample: Deep Starfield')
              }
              className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs text-slate-200 hover:border-sky-400/40"
            >
              Try Sample: Starfield
            </button>
          </div>
        </div>
      )}

      {/* Side-by-Side & Interactive Split-Slider Comparison */}
      {originalUrl && (
        <div className="sky-panel rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                {fileName || 'Astrophotography Comparison'}
              </h2>
              <p className="text-xs text-slate-400">
                Original camera frame preserved unmodified alongside AI-generated clear-sky reconstruction
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={plateSolving || analyzing}
                onClick={handlePlateSolveCurrent}
                className="flex items-center gap-1.5 rounded-xl border border-cyan-400/45 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-45 whitespace-nowrap"
              >
                {plateSolving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Scan className="h-3.5 w-3.5" />}
                <span>Auto Plate-Solve &amp; RA/Dec Grid</span>
              </button>

              {plateSolveResult && (
                <button
                  type="button"
                  onClick={() => setShowPlateSolveLayer((v) => !v)}
                  className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                    showPlateSolveLayer
                      ? 'border-cyan-300/60 bg-cyan-500/25 text-white'
                      : 'border-white/15 bg-white/5 text-slate-300'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>{showPlateSolveLayer ? 'Showing Solved Grid' : 'Show Raw Original'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  setDarkroomSource({
                    url: originalUrl,
                    title: result?.primarySubject || fileName || 'Night Sky Capture',
                  })
                }
                className="flex items-center gap-1.5 rounded-xl border border-violet-400/45 bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-100 hover:bg-violet-500/25 whitespace-nowrap"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Darkroom</span>
              </button>

              <button
                type="button"
                onClick={() => setShareCardOpen(true)}
                className="flex items-center gap-1.5 rounded-xl border border-sky-400/45 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/25 whitespace-nowrap"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>Share Card</span>
              </button>

              <div className="flex items-center gap-1 rounded-xl bg-slate-950/80 p-1 border border-white/10">
                <button
                  onClick={() => setCompareMode('side-by-side')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    compareMode === 'side-by-side' ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Columns2 className="h-3.5 w-3.5" />
                  <span>Side-by-Side</span>
                </button>
                <button
                  onClick={() => setCompareMode('slider')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    compareMode === 'slider' ? 'bg-violet-500/25 text-violet-100' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Split Slider</span>
                </button>
              </div>
            </div>
          </div>

          {(stackMeta || plateSolveResult) && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-cyan-400/25 bg-slate-950/75 px-3.5 py-2 font-mono text-[11px] text-cyan-100 tabular-nums">
              {stackMeta && (
                <span>
                  STACKED {stackMeta.framesStacked}× FRAMES · AVG ALIGN SHIFT {stackMeta.alignedShiftAvgPx}px · SNR GAIN ~{stackMeta.snrBoostEst}×
                </span>
              )}
              {plateSolveResult && (
                <span>
                  <span className={plateSolveResult.solveMethod === 'blind-triangle' ? 'text-emerald-300 font-semibold' : 'text-sky-300'}>
                    {plateSolveResult.solveMethod === 'blind-triangle' ? 'BLIND TRIANGLE MATCH' : 'AIM-ASSISTED EST.'}
                  </span>
                  {' · '}RA {plateSolveResult.raFormatted} · DEC {plateSolveResult.decFormatted}
                  {plateSolveResult.solvedFovDeg ? ` · FOV ${plateSolveResult.solvedFovDeg.toFixed(1)}°` : ''}
                  {plateSolveResult.solveMethod === 'blind-triangle' && plateSolveResult.rmsErrorDeg !== undefined
                    ? ` · RMS ${plateSolveResult.rmsErrorDeg}°`
                    : ''}
                  {' · '}{plateSolveResult.solvedStarsCount} STARS · {plateSolveResult.matchedObjects.length} MATCHES
                </span>
              )}
            </div>
          )}

          {compareMode === 'side-by-side' ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-slate-950/75 overflow-hidden">
                <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/10 text-xs">
                  <span className="font-semibold text-white">
                    {showPlateSolveLayer && plateSolveResult ? 'PLATE-SOLVED ASTROMETRIC OVERLAY' : 'ORIGINAL IMAGE'}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {showPlateSolveLayer && plateSolveResult ? `${plateSolveResult.raFormatted} · ${plateSolveResult.decFormatted}` : 'Unmodified Source'}
                  </span>
                </div>
                <img
                  src={showPlateSolveLayer && plateSolveResult ? plateSolveResult.annotatedDataUrl : originalUrl}
                  alt="Original uploaded astronomy photograph"
                  referrerPolicy="no-referrer"
                  className="w-full max-h-[380px] object-contain bg-black"
                />
              </div>

              <div className="rounded-xl border border-violet-400/30 bg-slate-950/75 overflow-hidden">
                <div className="flex items-center justify-between px-3.5 py-2 border-b border-violet-400/20 text-xs">
                  <span className="font-semibold text-violet-200">RECONSTRUCTED IMAGE</span>
                  <span className="font-mono text-[11px] text-violet-300">
                    AI-Generated Clear-Sky Simulation
                  </span>
                </div>
                {reconstructedUrl ? (
                  <img
                    src={reconstructedUrl}
                    alt="AI-generated clear-sky reconstruction"
                    referrerPolicy="no-referrer"
                    className="w-full max-h-[380px] object-contain bg-black"
                  />
                ) : (
                  <div className="flex h-[320px] items-center justify-center text-xs text-slate-400">
                    {analyzing ? (
                      <span className="flex items-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                        Processing clear-sky reconstruction...
                      </span>
                    ) : (
                      'Awaiting reconstruction output'
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div
                onPointerDown={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
                  setSliderPct(Math.round(pct));
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                }}
                onPointerMove={(e) => {
                  if (e.buttons !== 1 && e.pointerType === 'mouse') return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
                  setSliderPct(Math.round(pct));
                }}
                className="relative mx-auto max-w-3xl overflow-hidden rounded-xl border border-white/15 bg-black touch-none cursor-ew-resize select-none"
              >
                <img
                  src={reconstructedUrl || originalUrl}
                  alt="Reconstructed sky view"
                  referrerPolicy="no-referrer"
                  className="pointer-events-none block w-full max-h-[420px] object-contain"
                />
                <div
                  className="pointer-events-none absolute inset-0 overflow-hidden"
                  style={{ clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }}
                >
                  <img
                    src={originalUrl}
                    alt="Original sky view"
                    referrerPolicy="no-referrer"
                    className="block h-full w-full max-h-[420px] object-contain bg-black"
                  />
                </div>
                <div
                  className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.8)]"
                  style={{ left: `${sliderPct}%` }}
                />
                <div className="pointer-events-none absolute top-3 left-3 rounded bg-black/75 px-2 py-1 text-[11px] font-semibold text-white">
                  Original
                </div>
                <div className="pointer-events-none absolute top-3 right-3 rounded bg-violet-950/85 px-2 py-1 text-[11px] font-semibold text-violet-200">
                  AI-Generated Reconstruction
                </div>
              </div>
              <div className="mx-auto flex max-w-3xl items-center gap-3 text-xs text-slate-300">
                <span>Original</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={sliderPct}
                  onChange={(e) => setSliderPct(Number(e.target.value))}
                  aria-label="Comparison split slider"
                  className="flex-1 accent-sky-400"
                />
                <span>Reconstructed</span>
              </div>
            </div>
          )}

          {savedNotice && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>Observation automatically logged to My Observatory with weather, lunar, and comparison records.</span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>
      )}

      {/* Scientific Analysis & Identified Objects */}
      {result && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="sky-panel rounded-2xl p-5 lg:col-span-7 space-y-4">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-xs text-sky-300 uppercase">Identified Objects</p>
                {result.model && (
                  <span className="font-mono text-[10px] text-cyan-300 border border-cyan-400/25 bg-cyan-500/10 rounded px-2 py-0.5">
                    {result.model}
                  </span>
                )}
              </div>
              <h3 className="font-display text-lg font-semibold text-white mt-0.5">
                {result.primarySubject} ({result.category})
              </h3>
              <p className="mt-2 text-xs text-slate-200 leading-relaxed">{result.analysisSummary}</p>
            </div>

            <div className="space-y-2.5">
              {result.identifiedObjects.map((obj, idx) => (
                <div
                  key={`${obj.name}-${idx}`}
                  className="rounded-xl border border-white/10 bg-slate-950/65 p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">
                      {obj.name} <span className="text-slate-400 font-normal">· {obj.type}</span>
                    </span>
                    <span className="font-mono font-semibold text-sky-300 tabular-nums">
                      {obj.confidence}% confidence
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Uncertainty: {obj.uncertainty}
                    {obj.coordinates ? ` · Est. Sky Coords: ${obj.coordinates}` : ''}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="sky-panel rounded-2xl p-5 lg:col-span-5 space-y-4 text-xs">
            <h3 className="font-display text-base font-semibold text-white">
              Processing & Scientific Limitations
            </h3>
            <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
              <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                <span className="text-slate-400 font-sans block text-[11px]">Est. Cloud Obscuration</span>
                <span className="text-white text-lg font-semibold">{result.cloudObscurationPct}%</span>
              </div>
              <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                <span className="text-slate-400 font-sans block text-[11px]">Skyglow / Haze</span>
                <span className="text-violet-300 text-lg font-semibold">{result.lightPollutionEstimatePct}%</span>
              </div>
            </div>
            <div className="rounded-xl border border-amber-400/20 bg-amber-500/10 p-3.5 text-amber-100 space-y-1.5">
              <p className="font-semibold">Uncertainty Assessment</p>
              <p className="text-[11px] leading-relaxed text-amber-100/90">{result.uncertaintyNotes}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-slate-950/65 p-3.5 text-slate-300 space-y-1.5">
              <p className="font-semibold text-white">Reconstruction Disclosure</p>
              <p className="text-[11px] leading-relaxed">{result.reconstructionLimitations}</p>
            </div>
          </div>
        </div>
      )}
      {shareCardOpen && originalUrl && (
        <AstroCardModal
          open={shareCardOpen}
          onClose={() => setShareCardOpen(false)}
          data={{
            imageDataUrl: originalUrl,
            title: result?.primarySubject || fileName || 'Night Sky Capture',
            objectName: result?.identifiedObjects?.[0]?.name || result?.primarySubject || fileName || 'Night Sky Field',
            category: result?.category || 'Astrophotography',
            observedAt: `${new Date().toISOString().slice(0, 16)}:00.000Z`,
            locationName: location.city || location.label,
            equipment: equipment.trim() || null,
            exposure: exposure.trim() || null,
            stackLabel: stackMeta ? `${stackMeta.framesStacked}× stack` : null,
            raDec: plateSolveResult ? `${plateSolveResult.raFormatted} · ${plateSolveResult.decFormatted}` : null,
            notes: notes.trim() || null,
          }}
          layers={[
            { id: 'orig', label: 'Original', dataUrl: originalUrl },
            ...(reconstructedUrl ? [{ id: 'recon', label: 'Reconstructed', dataUrl: reconstructedUrl }] : []),
            ...(plateSolveResult ? [{ id: 'solved', label: 'Plate-Solved', dataUrl: plateSolveResult.annotatedDataUrl }] : []),
          ]}
        />
      )}
      {darkroomSource && (
        <AstroDarkroomModal
          open={Boolean(darkroomSource)}
          onClose={() => setDarkroomSource(null)}
          imageUrl={darkroomSource.url}
          metadata={{
            title: darkroomSource.title,
            objectName: result?.identifiedObjects?.[0]?.name || result?.primarySubject || darkroomSource.title,
            observedAt: `${new Date().toISOString().slice(0, 19)}Z`,
            equipment: equipment.trim() || null,
            exposure: exposure.trim() || null,
            raDeg: plateSolveResult ? plateSolveResult.centerRaHours * 15 : mountState.connected && mountState.raHours !== null ? mountState.raHours * 15 : null,
            decDeg: plateSolveResult ? plateSolveResult.centerDecDeg : mountState.connected ? mountState.decDeg : null,
            siteLat: location.latitude,
            siteLon: location.longitude,
            notes: notes.trim() || null,
          }}
          onApplyProcessed={(dataUrl) => {
            setReconstructedUrl(dataUrl);
            setCompareMode('slider');
          }}
          onAnalyzeProcessed={(dataUrl, label) => {
            void runAnalysis(dataUrl, label);
          }}
        />
      )}
      {batchStackerOpen && (
        <Suspense fallback={null}>
          <BatchStackerModal
            open={batchStackerOpen}
            onClose={() => setBatchStackerOpen(false)}
            onOpenInDarkroom={(dataUrl, title) => setDarkroomSource({ url: dataUrl, title })}
            onAnalyzeResult={(dataUrl, title) => {
              void runAnalysis(dataUrl, title);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
