// src/lib/telescopeClient.ts
// Browser-direct telescope connectivity: USB/UVC detection, validated network
// stream helpers, ASCOM Alpaca REST v1 client, Web Serial (LX200 / NexStar)
// mount controller, and real center-crop sharpness (focus assist) meter.

export type LiveFeedSourceKind =
  | 'none'
  | 'camera'
  | 'usb'
  | 'stream-mjpeg'
  | 'stream-snapshot'
  | 'stream-video'
  | 'window';

export type ReticleStyle = 'off' | 'crosshair' | 'telrad' | 'thirds';

export interface OpticalOrientation {
  flipH: boolean;
  flipV: boolean;
  rotateDeg: 0 | 90 | 180 | 270;
}

export type MountProtocol = 'alpaca' | 'lx200' | 'nexstar';
export type MountDirection = 'N' | 'S' | 'E' | 'W';
export type SlewSpeedPreset = 'guide' | 'center' | 'find' | 'slew';

export interface TelescopeMountState {
  connected: boolean;
  protocol: MountProtocol | null;
  name: string;
  raHours: number | null;
  decDeg: number | null;
  altDeg: number | null;
  azDeg: number | null;
  tracking: boolean;
  slewing: boolean;
  lastUpdatedMs: number;
}

export const INITIAL_MOUNT_STATE: TelescopeMountState = {
  connected: false,
  protocol: null,
  name: '',
  raHours: null,
  decDeg: null,
  altDeg: null,
  azDeg: null,
  tracking: false,
  slewing: false,
  lastUpdatedMs: 0,
};

export const ALLOWED_BAUD_RATES = [9600, 19200, 38400, 57600, 115200] as const;
export type AllowedBaudRate = (typeof ALLOWED_BAUD_RATES)[number];

export interface ValidatedUrlResult {
  ok: boolean;
  url?: string;
  error?: string;
  isMixedContent?: boolean;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function isPageHttps(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'https:';
}

/**
 * Validates a user-entered browser-direct network video/image stream URL.
 * Accepts only http: and https: schemes and rejects embedded credentials.
 */
export function validateHttpStreamUrl(raw: string): ValidatedUrlResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a telescope stream URL (for example http://192.168.1.50:8080/video).' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format. Include http:// or https://.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// stream URLs are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Remove username/password from the URL for security.' };
  }
  if (!parsed.hostname) {
    return { ok: false, error: 'Stream URL must include a valid host or IP address.' };
  }
  const mixed = isPageHttps() && parsed.protocol === 'http:' && !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  return { ok: true, url: parsed.toString(), isMixedContent: mixed };
}

/**
 * Validates an ASCOM Alpaca server base URL (origin only, no query/hash/credentials).
 */
export function validateAlpacaBaseUrl(raw: string): ValidatedUrlResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter the ASCOM Alpaca address (for example http://localhost:11111).' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid Alpaca server URL. Include http:// or https:// and port.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// addresses are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Do not embed credentials inside the Alpaca server URL.' };
  }
  if (!parsed.hostname) {
    return { ok: false, error: 'Alpaca address must include a hostname or IP.' };
  }
  const mixed = isPageHttps() && parsed.protocol === 'http:' && !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  const cleanOrigin = `${parsed.protocol}//${parsed.host}`;
  return { ok: true, url: cleanOrigin, isMixedContent: mixed };
}

/**
 * Appends a numeric cache-buster parameter safely to a validated snapshot URL.
 */
export function appendCacheBuster(validUrl: string, timestampMs: number): string {
  try {
    const u = new URL(validUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return validUrl;
    u.searchParams.set('_st', String(Math.floor(timestampMs)));
    return u.toString();
  } catch {
    return validUrl;
  }
}

const TELESCOPE_CAM_PATTERN =
  /\b(asi|zwo|svbony|sv\d{3}|qhy|touptek|altair|player\s*one|neximage|celestron|meade|orion|starshoot|skyris|mallincam|eyepiece|telescope|astro|hdmi|capture|cam\s*link|uvc|usb\s*video|eos\s*webcam|nikon|sony\s*imaging|elgato)\b/i;

export function isLikelyTelescopeCamera(label: string): boolean {
  return Boolean(label && TELESCOPE_CAM_PATTERN.test(label));
}

export function formatRaHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return '--h --m --s';
  const norm = ((hours % 24) + 24) % 24;
  const h = Math.floor(norm);
  const mFloat = (norm - h) * 60;
  const m = Math.floor(mFloat);
  const s = Math.floor((mFloat - m) * 60);
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

export function formatDecDeg(deg: number | null): string {
  if (deg === null || !Number.isFinite(deg)) return '--° --′ --″';
  const clamped = Math.max(-90, Math.min(90, deg));
  const sign = clamped < 0 ? '−' : '+';
  const abs = Math.abs(clamped);
  const d = Math.floor(abs);
  const mFloat = (abs - d) * 60;
  const m = Math.floor(mFloat);
  const s = Math.floor((mFloat - m) * 60);
  return `${sign}${String(d).padStart(2, '0')}° ${String(m).padStart(2, '0')}′ ${String(s).padStart(2, '0')}″`;
}

// ---------------------------------------------------------------------------
// Hardware UVC Camera Capability Helpers
// ---------------------------------------------------------------------------
export interface HardwareRangeCapability {
  min: number;
  max: number;
  step: number;
  value: number;
}

export interface HardwareCameraControls {
  zoom?: HardwareRangeCapability;
  brightness?: HardwareRangeCapability;
  contrast?: HardwareRangeCapability;
  exposureTime?: HardwareRangeCapability;
  focusDistance?: HardwareRangeCapability;
}

export function readTrackHardwareControls(track: MediaStreamTrack | undefined): HardwareCameraControls {
  if (!track || typeof track.getCapabilities !== 'function') return {};
  try {
    const caps = track.getCapabilities() as Record<string, unknown>;
    const settings = (typeof track.getSettings === 'function' ? track.getSettings() : {}) as Record<string, unknown>;
    const out: HardwareCameraControls = {};
    const keys: Array<keyof HardwareCameraControls> = [
      'zoom',
      'brightness',
      'contrast',
      'exposureTime',
      'focusDistance',
    ];
    for (const key of keys) {
      const cap = caps[key] as { min?: number; max?: number; step?: number } | undefined;
      if (
        cap &&
        typeof cap === 'object' &&
        typeof cap.min === 'number' &&
        typeof cap.max === 'number' &&
        cap.max > cap.min
      ) {
        const cur = typeof settings[key] === 'number' ? (settings[key] as number) : cap.min;
        const step = typeof cap.step === 'number' && cap.step > 0 ? cap.step : (cap.max - cap.min) / 100;
        out[key] = {
          min: cap.min,
          max: cap.max,
          step,
          value: Math.max(cap.min, Math.min(cap.max, cur)),
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export async function applyTrackHardwareControl(
  track: MediaStreamTrack | undefined,
  key: keyof HardwareCameraControls,
  value: number,
): Promise<boolean> {
  if (!track || typeof track.applyConstraints !== 'function' || !Number.isFinite(value)) return false;
  try {
    const constraint: Record<string, unknown> = { [key]: value };
    if (key === 'exposureTime') constraint.exposureMode = 'manual';
    if (key === 'focusDistance') constraint.focusMode = 'manual';
    await track.applyConstraints({ advanced: [constraint as MediaTrackConstraintSet] });
    return true;
  } catch {
    try {
      await track.applyConstraints({ advanced: [{ [key]: value } as MediaTrackConstraintSet] });
      return true;
    } catch {
      return false;
    }
  }
}

// ---------------------------------------------------------------------------
// Optical Orientation Drawing & Sharpness Focus Assist
// ---------------------------------------------------------------------------
export function drawOrientedFrame(
  ctx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLImageElement,
  outW: number,
  outH: number,
  orientation: OpticalOrientation,
): void {
  const { flipH, flipV, rotateDeg } = orientation;
  const swapped = rotateDeg === 90 || rotateDeg === 270;
  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  if (rotateDeg !== 0) {
    ctx.rotate((rotateDeg * Math.PI) / 180);
  }
  ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  if (swapped) {
    ctx.drawImage(source, -outH / 2, -outW / 2, outH, outW);
  } else {
    ctx.drawImage(source, -outW / 2, -outH / 2, outW, outH);
  }
  ctx.restore();
}

let focusCanvas: HTMLCanvasElement | null = null;
let focusCtx: CanvasRenderingContext2D | null = null;

/**
 * Computes a real Laplacian-variance sharpness score (0..100+ scale) from the
 * center crop of a live video or image element to assist critical focusing.
 * Returns null if the element is not ready or CORS-tainted.
 */
export function computeFrameSharpness(
  source: HTMLVideoElement | HTMLImageElement,
  patchSize = 144,
): number | null {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!srcW || !srcH) return null;

  if (!focusCanvas) {
    focusCanvas = document.createElement('canvas');
    focusCtx = focusCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!focusCtx) return null;
  if (focusCanvas.width !== patchSize || focusCanvas.height !== patchSize) {
    focusCanvas.width = patchSize;
    focusCanvas.height = patchSize;
  }

  const cropSize = Math.max(32, Math.min(srcW, srcH) * 0.4);
  const sx = (srcW - cropSize) / 2;
  const sy = (srcH - cropSize) / 2;

  try {
    focusCtx.drawImage(source, sx, sy, cropSize, cropSize, 0, 0, patchSize, patchSize);
    const data = focusCtx.getImageData(0, 0, patchSize, patchSize).data;
    const n = patchSize * patchSize;
    const gray = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      gray[i] = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
    }
    let sum = 0;
    let sumSq = 0;
    let count = 0;
    for (let y = 1; y < patchSize - 1; y++) {
      const row = y * patchSize;
      for (let x = 1; x < patchSize - 1; x++) {
        const idx = row + x;
        const lap = gray[idx - patchSize] + gray[idx + patchSize] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
        sum += lap;
        sumSq += lap * lap;
        count++;
      }
    }
    if (!count) return 0;
    const mean = sum / count;
    const variance = Math.max(0, sumSq / count - mean * mean);
    // Log-compressed perceptual readout so faint stars & lunar edges both read cleanly
    const score = Math.round(Math.log10(1 + variance) * 28 * 10) / 10;
    return Number.isFinite(score) ? score : 0;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Unified Mount Controller Interface
// ---------------------------------------------------------------------------
export interface TelescopeMountController {
  readonly protocol: MountProtocol;
  connect(): Promise<TelescopeMountState>;
  disconnect(): Promise<void>;
  pollState(): Promise<Partial<TelescopeMountState>>;
  setTracking(enabled: boolean): Promise<void>;
  startMove(direction: MountDirection, speed: SlewSpeedPreset): Promise<void>;
  stopMove(direction: MountDirection): Promise<void>;
  abortSlew(): Promise<void>;
  slewToRaDec(raHours: number, decDeg: number): Promise<void>;
}

const ALPACA_RATES_DEG_PER_SEC: Record<SlewSpeedPreset, number> = {
  guide: 0.008, // ~2x sidereal
  center: 0.06, // ~16x sidereal
  find: 0.5,
  slew: 2.0,
};

interface AlpacaResponse<T> {
  Value?: T;
  ErrorNumber?: number;
  ErrorMessage?: string;
}

/**
 * Browser-direct ASCOM Alpaca Device API v1 Telescope client.
 * Works with ASCOM Remote, N.I.N.A., INDI-Alpaca, Indigo, Seestar Alpaca, CPWI, etc.
 */
export class AlpacaMountClient implements TelescopeMountController {
  readonly protocol: MountProtocol = 'alpaca';
  private readonly baseUrl: string;
  private readonly deviceNumber: number;
  private readonly clientId: number;
  private txId = 1;
  private deviceName = 'ASCOM Alpaca Mount';
  private maxAxisRates: [number, number] = [4.0, 4.0];

  constructor(baseUrl: string, deviceNumber = 0) {
    const validated = validateAlpacaBaseUrl(baseUrl);
    if (!validated.ok || !validated.url) {
      throw new Error(validated.error || 'Invalid Alpaca server URL.');
    }
    this.baseUrl = validated.url;
    this.deviceNumber = Number.isInteger(deviceNumber) && deviceNumber >= 0 && deviceNumber <= 10 ? deviceNumber : 0;
    this.clientId = 4100 + (Math.floor(Math.random() * 500) % 500);
  }

  private async request<T>(method: 'GET' | 'PUT', endpoint: string, params?: Record<string, string | number | boolean>): Promise<T> {
    const tx = this.txId++;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const path = `${this.baseUrl}/api/v1/telescope/${this.deviceNumber}/${endpoint}`;
    try {
      let url = path;
      let body: URLSearchParams | undefined;
      if (method === 'GET') {
        const qs = new URLSearchParams({
          ClientID: String(this.clientId),
          ClientTransactionID: String(tx),
        });
        if (params) {
          for (const [k, v] of Object.entries(params)) qs.set(k, String(v));
        }
        url = `${path}?${qs.toString()}`;
      } else {
        body = new URLSearchParams({
          ClientID: String(this.clientId),
          ClientTransactionID: String(tx),
        });
        if (params) {
          for (const [k, v] of Object.entries(params)) body.set(k, String(v));
        }
      }

      const res = await fetch(url, {
        method,
        body,
        headers: method === 'PUT' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Alpaca server returned HTTP ${res.status} on ${endpoint}.`);
      }
      const json = (await res.json()) as AlpacaResponse<T>;
      if (json.ErrorNumber && json.ErrorNumber !== 0) {
        throw new Error(json.ErrorMessage || `Alpaca error #${json.ErrorNumber}`);
      }
      return json.Value as T;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('Timed out reaching ASCOM Alpaca server. Confirm the bridge is running and reachable on your network.');
      }
      if (err instanceof TypeError) {
        throw new Error(
          'Browser could not reach the Alpaca server. Ensure CORS is enabled on the Alpaca bridge and check for HTTPS/HTTP mixed-content blocking.',
        );
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  }

  async connect(): Promise<TelescopeMountState> {
    const already = await this.request<boolean>('GET', 'connected');
    if (!already) {
      await this.request('PUT', 'connected', { Connected: true });
    }
    try {
      const name = await this.request<string>('GET', 'name');
      if (typeof name === 'string' && name.trim()) this.deviceName = name.trim();
    } catch {
      // keep fallback name
    }
    // Probe max axis rates if supported
    for (const axis of [0, 1] as const) {
      try {
        const rates = await this.request<Array<{ Minimum?: number; Maximum?: number }>>('GET', 'axisrates', {
          Axis: axis,
        });
        if (Array.isArray(rates) && rates.length > 0) {
          const max = Math.max(...rates.map((r) => Number(r.Maximum ?? 0)).filter(Number.isFinite));
          if (max > 0) this.maxAxisRates[axis] = max;
        }
      } catch {
        // optional
      }
    }
    const polled = await this.pollState();
    return {
      ...INITIAL_MOUNT_STATE,
      ...polled,
      connected: true,
      protocol: 'alpaca',
      name: this.deviceName,
      lastUpdatedMs: Date.now(),
    };
  }

  async disconnect(): Promise<void> {
    try {
      await this.abortSlew();
    } catch {
      // best effort
    }
  }

  async pollState(): Promise<Partial<TelescopeMountState>> {
    const [ra, dec, alt, az, tracking, slewing] = await Promise.allSettled([
      this.request<number>('GET', 'rightascension'),
      this.request<number>('GET', 'declination'),
      this.request<number>('GET', 'altitude'),
      this.request<number>('GET', 'azimuth'),
      this.request<boolean>('GET', 'tracking'),
      this.request<boolean>('GET', 'slewing'),
    ]);
    return {
      raHours: ra.status === 'fulfilled' && Number.isFinite(ra.value) ? ra.value : null,
      decDeg: dec.status === 'fulfilled' && Number.isFinite(dec.value) ? dec.value : null,
      altDeg: alt.status === 'fulfilled' && Number.isFinite(alt.value) ? alt.value : null,
      azDeg: az.status === 'fulfilled' && Number.isFinite(az.value) ? az.value : null,
      tracking: tracking.status === 'fulfilled' ? Boolean(tracking.value) : false,
      slewing: slewing.status === 'fulfilled' ? Boolean(slewing.value) : false,
      lastUpdatedMs: Date.now(),
    };
  }

  async setTracking(enabled: boolean): Promise<void> {
    await this.request('PUT', 'tracking', { Tracking: enabled });
  }

  async startMove(direction: MountDirection, speed: SlewSpeedPreset): Promise<void> {
    const axis: 0 | 1 = direction === 'E' || direction === 'W' ? 0 : 1;
    const sign = direction === 'N' || direction === 'E' ? 1 : -1;
    const requested = ALPACA_RATES_DEG_PER_SEC[speed];
    const rate = Math.min(this.maxAxisRates[axis], requested) * sign;
    await this.request('PUT', 'moveaxis', { Axis: axis, Rate: rate });
  }

  async stopMove(direction: MountDirection): Promise<void> {
    const axis: 0 | 1 = direction === 'E' || direction === 'W' ? 0 : 1;
    await this.request('PUT', 'moveaxis', { Axis: axis, Rate: 0 });
  }

  async abortSlew(): Promise<void> {
    await this.request('PUT', 'abortslew');
  }

  async slewToRaDec(raHours: number, decDeg: number): Promise<void> {
    if (!Number.isFinite(raHours) || raHours < 0 || raHours >= 24) {
      throw new Error('Right Ascension must be between 0 and 24 hours.');
    }
    if (!Number.isFinite(decDeg) || decDeg < -90 || decDeg > 90) {
      throw new Error('Declination must be between −90° and +90°.');
    }
    await this.setTracking(true).catch(() => {});
    await this.request('PUT', 'slewtocoordinatesasync', {
      RightAscension: raHours,
      Declination: decDeg,
    });
  }
}

// ---------------------------------------------------------------------------
// Minimal Web Serial API Types & Controller (LX200 / OnStep / NexStar)
// ---------------------------------------------------------------------------
export interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}

interface NavigatorWithSerial extends Navigator {
  serial?: {
    requestPort(): Promise<SerialPortLike>;
  };
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof (navigator as NavigatorWithSerial).serial?.requestPort === 'function';
}

function parseLx200Ra(raw: string): number | null {
  const clean = raw.replace(/#/g, '').trim();
  const parts = clean.split(':').map((s) => Number(s));
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return null;
  const h = parts[0];
  const m = parts[1];
  const s = parts[2] ?? 0;
  return h + m / 60 + s / 3600;
}

function parseLx200Dec(raw: string): number | null {
  const clean = raw.replace(/#/g, '').trim();
  const match = clean.match(/^([+-]?)(\d+)[*\xDF:°](\d+)(?:[:'′](\d+(?:\.\d+)?))?/);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const d = Number(match[2]);
  const m = Number(match[3]);
  const s = Number(match[4] ?? 0);
  if (!Number.isFinite(d) || !Number.isFinite(m) || !Number.isFinite(s)) return null;
  return sign * (d + m / 60 + s / 3600);
}

const LX200_SPEED_CMD: Record<SlewSpeedPreset, string> = {
  guide: ':RG#',
  center: ':RC#',
  find: ':RM#',
  slew: ':RS#',
};

const NEXSTAR_SPEED_VAL: Record<SlewSpeedPreset, number> = {
  guide: 2,
  center: 4,
  find: 6,
  slew: 8,
};

export class SerialMountClient implements TelescopeMountController {
  readonly protocol: 'lx200' | 'nexstar';
  private readonly baudRate: AllowedBaudRate;
  private port: SerialPortLike | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();
  private queue: Promise<unknown> = Promise.resolve();
  private deviceName = 'USB Serial Mount';
  private tracking = true;
  private rxBuffer = '';
  private rxWaiter: (() => void) | null = null;
  private reading = false;

  constructor(protocol: 'lx200' | 'nexstar', baudRate: AllowedBaudRate = 9600) {
    this.protocol = protocol;
    this.baudRate = baudRate;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  private startReadLoop(): void {
    if (!this.reader || this.reading) return;
    this.reading = true;
    const reader = this.reader;
    void (async () => {
      try {
        while (this.reading) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.length > 0) {
            this.rxBuffer += this.decoder.decode(value, { stream: true });
            if (this.rxBuffer.length > 2048) {
              this.rxBuffer = this.rxBuffer.slice(-1024);
            }
            if (this.rxWaiter) {
              const notify = this.rxWaiter;
              this.rxWaiter = null;
              notify();
            }
          }
        }
      } catch {
        // stream closed or cancelled on disconnect
      } finally {
        this.reading = false;
        if (this.rxWaiter) {
          const notify = this.rxWaiter;
          this.rxWaiter = null;
          notify();
        }
      }
    })();
  }

  private async writeBytes(bytes: Uint8Array): Promise<void> {
    if (!this.writer) throw new Error('Serial port is not open.');
    await this.writer.write(bytes);
  }

  private async readUntilHash(timeoutMs = 1400): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const idx = this.rxBuffer.indexOf('#');
      if (idx !== -1) {
        const line = this.rxBuffer.slice(0, idx + 1);
        this.rxBuffer = this.rxBuffer.slice(idx + 1);
        return line;
      }
      if (!this.reading) break;
      const remaining = Math.max(20, deadline - Date.now());
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          this.rxWaiter = null;
          resolve();
        }, remaining);
        this.rxWaiter = () => {
          window.clearTimeout(timer);
          resolve();
        };
      });
    }
    const partial = this.rxBuffer;
    this.rxBuffer = '';
    return partial;
  }

  private sendCommand(cmd: string, expectReply: boolean, timeoutMs = 1400): Promise<string> {
    return this.enqueue(async () => {
      if (expectReply) this.rxBuffer = '';
      await this.writeBytes(this.encoder.encode(cmd));
      if (!expectReply) return '';
      return this.readUntilHash(timeoutMs);
    });
  }

  async connect(): Promise<TelescopeMountState> {
    const nav = navigator as NavigatorWithSerial;
    if (!nav.serial?.requestPort) {
      throw new Error('Web Serial is not available in this browser. Use desktop Chrome or Edge, or connect over ASCOM Alpaca.');
    }
    let port: SerialPortLike;
    try {
      port = await nav.serial.requestPort();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        throw new Error('No serial port selected.');
      }
      if (err instanceof DOMException && err.name === 'SecurityError') {
        throw new Error('Serial access is blocked inside this embedded frame. Open the app in its own browser tab or use ASCOM Alpaca.');
      }
      throw err;
    }

    try {
      await port.open({ baudRate: this.baudRate });
      this.port = port;
      this.writer = port.writable?.getWriter() ?? null;
      this.reader = port.readable?.getReader() ?? null;
      this.rxBuffer = '';
      this.startReadLoop();
    } catch (err) {
      await this.disconnect();
      throw new Error(err instanceof Error ? `Failed to open serial port: ${err.message}` : 'Failed to open serial port.');
    }

    const info = port.getInfo?.();
    const vid = info?.usbVendorId ? `0x${info.usbVendorId.toString(16).toUpperCase()}` : '';
    this.deviceName = `${this.protocol === 'lx200' ? 'LX200 / OnStep' : 'Celestron NexStar'} Serial${vid ? ` (${vid})` : ''}`;

    if (this.protocol === 'lx200') {
      try {
        const prod = await this.sendCommand(':GVP#', true, 1000);
        const clean = prod.replace(/#/g, '').trim();
        if (clean && clean.length <= 48) this.deviceName = `${clean} (Serial)`;
      } catch {
        // optional
      }
    }

    const polled = await this.pollState();
    return {
      ...INITIAL_MOUNT_STATE,
      ...polled,
      connected: true,
      protocol: this.protocol,
      name: this.deviceName,
      lastUpdatedMs: Date.now(),
    };
  }

  async disconnect(): Promise<void> {
    try {
      await this.abortSlew();
    } catch {
      // ignore
    }
    this.reading = false;
    this.rxBuffer = '';
    try {
      await this.reader?.cancel();
    } catch {
      // ignore
    }
    try {
      this.reader?.releaseLock();
    } catch {
      // ignore
    }
    try {
      this.writer?.releaseLock();
    } catch {
      // ignore
    }
    try {
      await this.port?.close();
    } catch {
      // ignore
    }
    this.reader = null;
    this.writer = null;
    this.port = null;
  }

  async pollState(): Promise<Partial<TelescopeMountState>> {
    if (this.protocol === 'lx200') {
      const raRaw = await this.sendCommand(':GR#', true, 1000);
      const decRaw = await this.sendCommand(':GD#', true, 1000);
      return {
        raHours: parseLx200Ra(raRaw),
        decDeg: parseLx200Dec(decRaw),
        tracking: this.tracking,
        slewing: false,
        lastUpdatedMs: Date.now(),
      };
    }

    // Celestron NexStar 'E' command -> "XXXX,YYYY#" (16-bit fractional rotations)
    const raw = await this.sendCommand('E', true, 1000);
    const match = raw.match(/([0-9A-Fa-f]{4}),([0-9A-Fa-f]{4})/);
    if (!match) {
      return { tracking: this.tracking, lastUpdatedMs: Date.now() };
    }
    const raFrac = parseInt(match[1], 16) / 65536;
    const decFrac = parseInt(match[2], 16) / 65536;
    const raHours = raFrac * 24;
    let decDeg = decFrac * 360;
    if (decDeg > 180) decDeg -= 360;
    return {
      raHours,
      decDeg: Math.max(-90, Math.min(90, decDeg)),
      tracking: this.tracking,
      slewing: false,
      lastUpdatedMs: Date.now(),
    };
  }

  async setTracking(enabled: boolean): Promise<void> {
    this.tracking = enabled;
    if (this.protocol === 'lx200') {
      await this.sendCommand(enabled ? ':Te#' : ':Td#', false);
    } else {
      // NexStar tracking mode: 0 = Off, 1 = Alt/Az, 2 = EQ North (use 2 as standard)
      await this.sendCommand(`T${String.fromCharCode(enabled ? 2 : 0)}`, true, 800);
    }
  }

  async startMove(direction: MountDirection, speed: SlewSpeedPreset): Promise<void> {
    if (this.protocol === 'lx200') {
      await this.sendCommand(LX200_SPEED_CMD[speed], false);
      await this.sendCommand(`:M${direction.toLowerCase()}#`, false);
      return;
    }
    // NexStar fixed-rate passthrough: P, 2, dev(16=RA/Az, 17=Dec/Alt), dir(36=pos, 37=neg), rate, 0, 0, 0
    const dev = direction === 'E' || direction === 'W' ? 16 : 17;
    const cmdByte = direction === 'N' || direction === 'E' ? 36 : 37;
    const rate = NEXSTAR_SPEED_VAL[speed];
    const packet = new Uint8Array([80, 2, dev, cmdByte, rate, 0, 0, 0]);
    await this.enqueue(async () => {
      await this.writeBytes(packet);
      await this.readUntilHash(600);
    });
  }

  async stopMove(direction: MountDirection): Promise<void> {
    if (this.protocol === 'lx200') {
      await this.sendCommand(`:Q${direction.toLowerCase()}#`, false);
      return;
    }
    const dev = direction === 'E' || direction === 'W' ? 16 : 17;
    const cmdByte = direction === 'N' || direction === 'E' ? 36 : 37;
    const packet = new Uint8Array([80, 2, dev, cmdByte, 0, 0, 0, 0]);
    await this.enqueue(async () => {
      await this.writeBytes(packet);
      await this.readUntilHash(600);
    });
  }

  async abortSlew(): Promise<void> {
    if (!this.writer) return;
    if (this.protocol === 'lx200') {
      await this.sendCommand(':Q#', false);
      return;
    }
    await this.sendCommand('M', true, 600);
    // Also stop both fixed-rate axes
    await this.enqueue(async () => {
      await this.writeBytes(new Uint8Array([80, 2, 16, 36, 0, 0, 0, 0]));
      await this.readUntilHash(400);
      await this.writeBytes(new Uint8Array([80, 2, 17, 36, 0, 0, 0, 0]));
      await this.readUntilHash(400);
    });
  }

  async slewToRaDec(raHours: number, decDeg: number): Promise<void> {
    if (!Number.isFinite(raHours) || raHours < 0 || raHours >= 24) {
      throw new Error('Right Ascension must be between 0 and 24 hours.');
    }
    if (!Number.isFinite(decDeg) || decDeg < -90 || decDeg > 90) {
      throw new Error('Declination must be between −90° and +90°.');
    }
    if (this.protocol === 'lx200') {
      const h = Math.floor(raHours);
      const mF = (raHours - h) * 60;
      const m = Math.floor(mF);
      const s = Math.floor((mF - m) * 60);
      const sign = decDeg < 0 ? '-' : '+';
      const absD = Math.abs(decDeg);
      const d = Math.floor(absD);
      const dmF = (absD - d) * 60;
      const dm = Math.floor(dmF);
      const ds = Math.floor((dmF - dm) * 60);
      await this.sendCommand(`:Sr${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}#`, false);
      await this.sendCommand(`:Sd${sign}${String(d).padStart(2, '0')}*${String(dm).padStart(2, '0')}:${String(ds).padStart(2, '0')}#`, false);
      await this.sendCommand(':MS#', false);
      return;
    }
    const raHex = Math.round(((raHours % 24) / 24) * 65535)
      .toString(16)
      .toUpperCase()
      .padStart(4, '0');
    const normDec = decDeg < 0 ? decDeg + 360 : decDeg;
    const decHex = Math.round((normDec / 360) * 65535)
      .toString(16)
      .toUpperCase()
      .padStart(4, '0');
    await this.sendCommand(`R${raHex},${decHex}`, true, 1200);
  }
}
