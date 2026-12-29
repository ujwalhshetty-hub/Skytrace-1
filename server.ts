import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  createObservationForUser,
  createResearchNoteForUser,
  deleteObservationForUid,
  getOrCreateUser,
  listObservationsForUid,
  listResearchNotesForUid,
  updateUserPreferences,
} from './src/db/repository.ts';
import { normalizeCityQuery, searchLocalWorldCities } from './src/lib/worldCities.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 30_000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getThinkingConfigForModel(model: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite') {
  return {
    thinkingLevel: model === 'gemini-3.5-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
  };
}

function extractGeminiErrorMessage(error: unknown, fallback: string): string {
  if (!error) return fallback;
  const rawMsg =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : String(error);
  const trimmed = rawMsg.trim();
  if (!trimmed || trimmed === '[object Object]') return fallback;
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as { error?: { message?: string }; message?: string };
      const nested = obj.error?.message || obj.message;
      if (nested && typeof nested === 'string') return nested;
    } catch {
      // ignore
    }
  }
  return trimmed;
}

function isQuotaOrRateLimitError(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('429')
  );
}

async function generateWithModelFallback<T>(
  label: string,
  fn: (model: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite') => Promise<T>,
  preferFastFirst = false,
): Promise<{ result: T; model: string }> {
  const fastChain: Array<{ id: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite'; maxAttempts: number; timeoutMs: number }> = [
    { id: 'gemini-3.5-flash-lite', maxAttempts: 1, timeoutMs: 18_000 },
    { id: 'gemini-4-hydrogen', maxAttempts: 1, timeoutMs: 20_000 },
    { id: 'gemini-3.5-flash-lite', maxAttempts: 1, timeoutMs: 18_000 },
  ];
  const deepChain: Array<{ id: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite'; maxAttempts: number; timeoutMs: number }> = [
    { id: 'gemini-4-hydrogen', maxAttempts: 1, timeoutMs: 22_000 },
    { id: 'gemini-3.5-flash-lite', maxAttempts: 2, timeoutMs: 18_000 },
  ];
  const models = preferFastFirst ? fastChain : deepChain;
  let lastErr: unknown;

  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const { id: model, maxAttempts, timeoutMs } = models[mIdx];
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const result = await Promise.race([
          fn(model),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`${label} timed out.`)), timeoutMs),
          ),
        ]);
        return { result, model };
      } catch (err) {
        lastErr = err;
        const msg = extractGeminiErrorMessage(err, '');
        const lower = msg.toLowerCase();
        if (isQuotaOrRateLimitError(msg)) {
          break;
        }
        const isTransient =
          lower.includes('timed out') ||
          lower.includes('timeout') ||
          lower.includes('deadline') ||
          lower.includes('abort') ||
          lower.includes('high demand') ||
          lower.includes('overloaded') ||
          lower.includes('temporary') ||
          lower.includes('try again') ||
          lower.includes('504') ||
          lower.includes('503') ||
          lower.includes('502') ||
          lower.includes('500') ||
          lower.includes('gateway') ||
          lower.includes('internal') ||
          lower.includes('unavailable') ||
          lower.includes('fetch failed') ||
          lower.includes('econn') ||
          lower.includes('socket') ||
          lower.includes('network') ||
          lower.includes('reset');
        if (attempt >= maxAttempts) {
          if (isTransient && mIdx < models.length - 1) {
            break;
          }
          throw err;
        }
        if (!isTransient) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }
  throw lastErr;
}

function sendAiError(res: express.Response, error: unknown, fallback: string) {
  const raw = extractGeminiErrorMessage(error, fallback);
  if (raw.includes('not configured in server secrets')) {
    res.status(503).json({ error: raw });
    return;
  }
  if (isQuotaOrRateLimitError(raw)) {
    res.status(429).json({
      error:
        'Daily Gemini API free-tier request limit reached. Please add or select a billing-enabled API key in Settings > Secrets, or try again once the quota resets.',
    });
    return;
  }
  res.status(500).json({ error: raw });
}

function parseGeminiJson<T>(raw: string | undefined, label: string): T {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw new Error(`${label} returned an empty response.`);
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        // Attempt trailing-comma cleanup
        const repaired = cleaned
          .slice(start, end + 1)
          .replace(/,\s*([}\]])/g, '$1');
        return JSON.parse(repaired) as T;
      }
    }
    throw new Error(`${label} returned malformed structured JSON.`);
  }
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? '').trim()).filter(Boolean);
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 8000, headers?: Record<string, string>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

interface IssTelemetryPayload {
  live: boolean;
  source: string;
  latitude: number;
  longitude: number;
  altitude: number;
  velocity: number;
  visibility: string;
  footprint: number;
  timestamp: number;
}

interface ApodPayload {
  live: boolean;
  source: string;
  title: string;
  explanation: string;
  url: string;
  hdurl?: string;
  media_type: string;
  mediaType: string;
  date: string;
  copyright?: string;
}

let issCache: { fetchedAt: number; payload: IssTelemetryPayload } | null = null;
let apodCache: { fetchedAt: number; payload: ApodPayload; isFallbackSource: boolean } | null = null;
const weatherCache = new Map<string, { fetchedAt: number; payload: Record<string, unknown> }>();
const neowsCache = new Map<string, { fetchedAt: number; payload: Record<string, unknown> }>();
let donkiCache: { fetchedAt: number; payload: Record<string, unknown> } | null = null;
let exoplanetCache: { fetchedAt: number; payload: Record<string, unknown> } | null = null;
let auroraCache: { fetchedAt: number; kp: number | null; kpTime: string | null; grid: Array<[number, number, number]> } | null = null;
let tleCache: { fetchedAt: number; satellites: Array<{ noradId: number; name: string; line1: string; line2: string }> } | null = null;
let cometsCache: { fetchedAt: number; comets: Array<Record<string, unknown>> } | null = null;
const skyCutoutCache = new Map<string, { fetchedAt: number; contentType: string; bytes: Buffer }>();

const ALLOWED_RASTER_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

const SAFE_IMAGE_DATA_URI_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const SENSITIVE_BLUEPRINT_PATH_RE =
  /^\/(?:\.env.*|\.git.*|package(?:-lock)?\.json|bun\.lockb?|tsconfig\.json|vite\.config\.ts|drizzle\.config\.ts|server\.ts|metadata\.json|src\/(?:db|middleware)\/.*|src\/lib\/firebase-admin\.ts)|\.map$/i;

function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function createIpRateLimiter(windowMs: number, maxRequests: number): express.RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req, res, next) => {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const existing = hits.get(ip);
    if (!existing || now >= existing.resetAt) {
      if (hits.size >= 2000) {
        const oldestKey = hits.keys().next().value;
        if (oldestKey) hits.delete(oldestKey);
      }
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (existing.count >= maxRequests) {
      const retrySec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment and try again.' });
      return;
    }
    existing.count += 1;
    next();
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers compatible with AI Studio iframe embedding & Google Sign-In popups
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });

  // Never serve server files, database schemas, configs, dotfiles, or sourcemaps over HTTP
  app.use((req, res, next) => {
    let decodedPath = req.path;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      res.status(400).end();
      return;
    }
    const normalizedPath = path.posix.normalize(decodedPath);
    const isViteDevCache = !isProd && /^\/node_modules\/\.vite(?:\/|$)/.test(normalizedPath);
    if (
      normalizedPath.includes('..') ||
      (!isViteDevCache && normalizedPath.split('/').some((seg) => seg.startsWith('.'))) ||
      SENSITIVE_BLUEPRINT_PATH_RE.test(normalizedPath)
    ) {
      res.status(404).end();
      return;
    }
    next();
  });

  // Strict per-route JSON payload limits (16mb reserved strictly for image upload/observation routes)
  const smallJsonParser = express.json({ limit: '256kb' });
  const mediaJsonParser = express.json({ limit: '16mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/ai/astrovision' || req.path === '/api/observations') {
      mediaJsonParser(req, res, next);
    } else {
      smallJsonParser(req, res, next);
    }
  });

  const aiRateLimit = createIpRateLimiter(60_000, 25);
  const accountRateLimit = createIpRateLimiter(60_000, 60);
  const publicFeedRateLimit = createIpRateLimiter(60_000, 120);

  app.use('/api/ai', aiRateLimit);
  app.use(['/api/me', '/api/observations', '/api/research-notes'], accountRateLimit);
  app.use('/api', publicFeedRateLimit);

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'skytrace', timestamp: new Date().toISOString() });
  });

  // Global multi-source city / town / observatory geocoding (Curated Alias Index + Open-Meteo + OpenStreetMap Nominatim)
  app.get('/api/geocode', async (req, res) => {
    const rawQuery = String(req.query.q ?? '').trim().slice(0, 120);
    if (rawQuery.length < 2) {
      res.json({ results: [] });
      return;
    }

    const normalizedQuery = normalizeCityQuery(rawQuery);
    const localMatches = [
      ...searchLocalWorldCities(rawQuery),
      ...(normalizedQuery !== rawQuery ? searchLocalWorldCities(normalizedQuery) : []),
    ];

    interface GeoResultItem {
      id: number;
      name: string;
      region: string;
      country: string;
      label: string;
      latitude: number;
      longitude: number;
      elevation: number;
      timezone: string;
      population: number;
    }

    const queriesToFetch = Array.from(new Set([rawQuery, normalizedQuery]));

    const openMeteoPromises = queriesToFetch.map((q) =>
      fetchJsonWithTimeout(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=12&language=en&format=json`,
        5500,
      ),
    );

    const nominatimPromise = fetchJsonWithTimeout(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(normalizedQuery)}&format=jsonv2&addressdetails=1&limit=10`,
      5500,
      { 'User-Agent': 'SkyTrace-Observatory/1.0' },
    );

    const [omSettled, nomSettled] = await Promise.all([
      Promise.allSettled(openMeteoPromises),
      Promise.allSettled([nominatimPromise]),
    ]);

    const combined: GeoResultItem[] = localMatches.map((c) => ({
      id: c.id,
      name: c.name,
      region: c.region,
      country: c.country,
      label: c.label,
      latitude: c.latitude,
      longitude: c.longitude,
      elevation: c.elevation,
      timezone: c.timezone,
      population: 1000000,
    }));

    for (const outcome of omSettled) {
      if (outcome.status === 'fulfilled') {
        const data = outcome.value as {
          results?: Array<{
            id: number;
            name: string;
            latitude: number;
            longitude: number;
            elevation?: number;
            country?: string;
            admin1?: string;
            timezone?: string;
            population?: number;
          }>;
        };
        for (const r of data.results ?? []) {
          combined.push({
            id: r.id,
            name: r.name,
            region: r.admin1 ?? '',
            country: r.country ?? '',
            label: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
            latitude: r.latitude,
            longitude: r.longitude,
            elevation: r.elevation ?? 0,
            timezone: r.timezone ?? 'UTC',
            population: r.population ?? 0,
          });
        }
      }
    }

    if (nomSettled[0]?.status === 'fulfilled') {
      const nomItems = nomSettled[0].value as Array<{
        place_id: number;
        name?: string;
        display_name: string;
        lat: string;
        lon: string;
        address?: {
          city?: string;
          town?: string;
          village?: string;
          county?: string;
          state_district?: string;
          state?: string;
          country?: string;
        };
      }>;
      if (Array.isArray(nomItems)) {
        for (const item of nomItems) {
          const lat = Number(item.lat);
          const lon = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const city =
            item.address?.city ||
            item.address?.town ||
            item.address?.village ||
            item.address?.county ||
            item.name ||
            item.display_name.split(',')[0];
          const region = item.address?.state || item.address?.state_district || '';
          const country = item.address?.country || '';
          combined.push({
            id: item.place_id + 10_000_000,
            name: city,
            region,
            country,
            label: [city, region, country].filter(Boolean).join(', ') || item.display_name,
            latitude: lat,
            longitude: lon,
            elevation: 0,
            timezone: 'UTC',
            population: 0,
          });
        }
      }
    }

    // Deduplicate nearby identical places (~5km) preserving curated & Open-Meteo order
    const deduped: GeoResultItem[] = [];
    for (const item of combined) {
      const existsNearby = deduped.some(
        (d) =>
          Math.abs(d.latitude - item.latitude) < 0.06 &&
          Math.abs(d.longitude - item.longitude) < 0.06 &&
          d.name.toLowerCase().slice(0, 4) === item.name.toLowerCase().slice(0, 4),
      );
      if (!existsNearby) deduped.push(item);
      if (deduped.length >= 16) break;
    }

    res.json({ results: deduped, source: 'SkyTrace Global Geocoding (Open-Meteo + OpenStreetMap)' });
  });

  // High-precision reverse lookup for browser GPS coordinates via Nominatim
  app.get('/api/reverse-geocode', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      res.status(400).json({ error: 'Valid latitude (-90..90) and longitude (-180..180) are required.' });
      return;
    }
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&lat=${lat}&lon=${lon}`;
      const data = (await fetchJsonWithTimeout(url, 5500, {
        'User-Agent': 'SkyTrace-Observatory/1.0',
      })) as {
        address?: {
          neighbourhood?: string;
          suburb?: string;
          city_district?: string;
          city?: string;
          town?: string;
          village?: string;
          state_district?: string;
          state?: string;
          country?: string;
        };
        display_name?: string;
      };
      const locality =
        data.address?.neighbourhood ||
        data.address?.suburb ||
        data.address?.city_district;
      const city =
        data.address?.city ||
        data.address?.town ||
        data.address?.village ||
        data.address?.state_district ||
        data.address?.state;
      const country = data.address?.country ?? '';
      const parts = [locality && locality !== city ? locality : null, city, country].filter(Boolean);
      const label = parts.length > 0 ? parts.join(', ') : `${lat.toFixed(6)}°, ${lon.toFixed(6)}°`;
      res.json({ label, city: city ?? label, locality: locality ?? '', country });
    } catch {
      res.json({
        label: `${lat.toFixed(6)}°, ${lon.toFixed(6)}°`,
        city: 'Precise Coordinates',
        locality: '',
        country: '',
      });
    }
  });

  // Real local weather & cloud cover via Open-Meteo Forecast API
  app.get('/api/weather', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      res.status(400).json({ error: 'Valid latitude and longitude are required.' });
      return;
    }
    const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    const cachedWeather = weatherCache.get(cacheKey);
    if (cachedWeather && Date.now() - cachedWeather.fetchedAt < 120_000) {
      res.json(cachedWeather.payload);
      return;
    }

    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&current=temperature_2m,relative_humidity_2m,precipitation_probability,weather_code,cloud_cover,wind_speed_10m,visibility` +
        `&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,weather_code,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,wind_speed_250hPa` +
        `&forecast_days=2&timezone=auto`;
      const data = (await fetchJsonWithTimeout(url, 9000)) as {
        timezone?: string;
        current?: {
          time: string;
          temperature_2m: number;
          relative_humidity_2m: number;
          precipitation_probability: number;
          weather_code: number;
          cloud_cover: number;
          wind_speed_10m: number;
          visibility: number;
        };
        hourly?: {
          time: string[];
          temperature_2m: number[];
          relative_humidity_2m: number[];
          precipitation_probability: number[];
          weather_code: number[];
          cloud_cover: number[];
          cloud_cover_low: number[];
          cloud_cover_mid: number[];
          cloud_cover_high: number[];
          visibility: number[];
          wind_speed_250hPa?: number[];
        };
      };

      const payload = {
        live: true,
        source: 'Open-Meteo Meteorological Forecast',
        timezone: data.timezone ?? 'UTC',
        current: data.current,
        hourly: data.hourly,
      };
      if (weatherCache.size >= 80) {
        const oldestKey = weatherCache.keys().next().value;
        if (oldestKey) weatherCache.delete(oldestKey);
      }
      weatherCache.set(cacheKey, { fetchedAt: Date.now(), payload });
      res.json(payload);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Timeout';
      console.warn('Weather API transient warning:', msg);
      if (cachedWeather) {
        res.json(cachedWeather.payload);
        return;
      }
      res.status(200).json({
        live: false,
        error: 'Live meteorological feed temporarily unreachable.',
      });
    }
  });

  // CDS HiPS2FITS real all-sky survey cutout (strictly allowlisted host & bounded coordinates)
  const ALLOWED_SURVEYS: Record<string, string> = {
    dss2: 'CDS/P/DSS2/color',
    '2mass': 'CDS/P/2MASS/color',
    panstarrs: 'CDS/P/PanSTARRS/DR1/color-z-zg-g',
  };

  app.get('/api/sky-cutout', async (req, res) => {
    const ra = Number(req.query.ra);
    const dec = Number(req.query.dec);
    const fov = Number(req.query.fov);
    const surveyKey = String(req.query.survey ?? 'dss2').toLowerCase();
    const hips = ALLOWED_SURVEYS[surveyKey];

    if (
      !hips ||
      !Number.isFinite(ra) ||
      !Number.isFinite(dec) ||
      !Number.isFinite(fov) ||
      ra < 0 ||
      ra > 360 ||
      dec < -90 ||
      dec > 90 ||
      fov < 0.08 ||
      fov > 12
    ) {
      res.status(400).json({ error: 'Valid ra (0-360), dec (-90..90), fov (0.08-12), and survey are required.' });
      return;
    }

    const cacheKey = `${surveyKey}:${ra.toFixed(3)}:${dec.toFixed(3)}:${fov.toFixed(2)}`;
    const cached = skyCutoutCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 30 * 60_000) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(cached.bytes);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Sky survey timeout')), 12_000);
    try {
      const params = new URLSearchParams({
        hips,
        ra: ra.toFixed(5),
        dec: dec.toFixed(5),
        fov: fov.toFixed(4),
        width: '512',
        height: '512',
        projection: 'TAN',
        format: 'jpg',
      });
      const upstream = await fetch(`https://alasky.cds.unistra.fr/hips-image-services/hips2fits?${params.toString()}`, {
        signal: controller.signal,
        headers: { 'User-Agent': 'SkyTrace-Observatory/1.0' },
      });
      if (!upstream.ok) {
        res.status(502).json({ error: `Sky survey returned HTTP ${upstream.status}` });
        return;
      }
      const contentType = upstream.headers.get('content-type') || '';
      if (!contentType.startsWith('image/jpeg') && !contentType.startsWith('image/png')) {
        res.status(502).json({ error: 'Unexpected sky survey response format.' });
        return;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 2.5 * 1024 * 1024) {
        res.status(502).json({ error: 'Sky survey image exceeded size bounds.' });
        return;
      }
      if (skyCutoutCache.size >= 40) {
        const oldestKey = skyCutoutCache.keys().next().value;
        if (oldestKey) skyCutoutCache.delete(oldestKey);
      }
      skyCutoutCache.set(cacheKey, { fetchedAt: Date.now(), contentType, bytes: buf });
      res.setHeader('Content-Type', contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch {
      res.status(502).json({ error: 'All-sky survey service temporarily unreachable.' });
    } finally {
      clearTimeout(timer);
    }
  });

  // NOAA SWPC live planetary Kp index & OVATION-Prime aurora probability for observer (lat, lon)
  app.get('/api/aurora', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      res.status(400).json({ error: 'Valid latitude and longitude are required.' });
      return;
    }

    const computeProb = (grid: Array<[number, number, number]>) => {
      if (!grid.length) return null;
      const targetLon = ((Math.round(lon) % 360) + 360) % 360;
      const targetLat = Math.max(-90, Math.min(90, Math.round(lat)));
      let bestProb: number | null = null;
      let bestDist = Infinity;
      for (const [gLon, gLat, prob] of grid) {
        const dLon = Math.min(Math.abs(gLon - targetLon), 360 - Math.abs(gLon - targetLon));
        const dLat = Math.abs(gLat - targetLat);
        const d = dLon + dLat;
        if (d < bestDist) {
          bestDist = d;
          bestProb = Number.isFinite(prob) ? Math.max(0, Math.min(100, Math.round(prob))) : 0;
          if (d === 0) break;
        }
      }
      return bestProb;
    };

    try {
      if (!auroraCache || Date.now() - auroraCache.fetchedAt > 10 * 60_000) {
        const [kpData, ovationData] = await Promise.allSettled([
          fetchJsonWithTimeout('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json', 8000),
          fetchJsonWithTimeout('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json', 9000),
        ]);
        let kp: number | null = null;
        let kpTime: string | null = null;
        if (kpData.status === 'fulfilled' && Array.isArray(kpData.value) && kpData.value.length > 0) {
          for (let i = kpData.value.length - 1; i >= 0; i--) {
            const row = kpData.value[i];
            if (Array.isArray(row)) {
              const parsed = Number(row[1]);
              if (Number.isFinite(parsed)) {
                kp = Math.round(parsed * 10) / 10;
                kpTime = typeof row[0] === 'string' ? row[0] : null;
                break;
              }
            } else if (row && typeof row === 'object') {
              const rec = row as Record<string, unknown>;
              const parsed = Number(rec.Kp ?? rec.kp ?? rec.estimated_kp ?? rec.kp_index);
              if (Number.isFinite(parsed)) {
                kp = Math.round(parsed * 10) / 10;
                kpTime = typeof rec.time_tag === 'string' ? rec.time_tag : null;
                break;
              }
            }
          }
        }
        let grid: Array<[number, number, number]> = [];
        if (
          ovationData.status === 'fulfilled' &&
          ovationData.value &&
          typeof ovationData.value === 'object' &&
          Array.isArray((ovationData.value as { coordinates?: unknown }).coordinates)
        ) {
          grid = (ovationData.value as { coordinates: Array<[number, number, number]> }).coordinates;
        }
        if (kp !== null || grid.length > 0) {
          auroraCache = { fetchedAt: Date.now(), kp, kpTime, grid };
        }
      }

      if (!auroraCache) {
        res.json({ live: false, error: 'NOAA aurora feed temporarily unreachable.' });
        return;
      }
      const probabilityPct = computeProb(auroraCache.grid);
      const absLat = Math.abs(lat);
      const kp = auroraCache.kp;
      // Approximate geomagnetic storm visibility threshold by geographic latitude
      const neededKp = Math.max(1, Math.min(9, Math.round((66 - absLat) / 2.6)));
      res.json({
        live: true,
        source: 'NOAA SWPC OVATION-Prime & Planetary K-Index',
        kp,
        kpTime: auroraCache.kpTime,
        probabilityPct,
        neededKp,
      });
    } catch {
      res.json({ live: false, error: 'NOAA aurora feed temporarily unreachable.' });
    }
  });

  // CelesTrak live Two-Line Elements (TLE) for bright satellites (ISS, Tiangong, Hubble, NOAA)
  const TRACKED_NORAD_IDS = [25544, 48274, 20580, 33591, 43013];
  app.get('/api/satellites/tle', async (_req, res) => {
    if (tleCache && Date.now() - tleCache.fetchedAt < 6 * 3600_000) {
      res.json({ live: true, source: 'CelesTrak NORAD GP/TLE', satellites: tleCache.satellites });
      return;
    }
    try {
      const results = await Promise.allSettled(
        TRACKED_NORAD_IDS.map(async (catnr) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(new Error('TLE timeout')), 7000);
          try {
            const upstream = await fetch(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${catnr}&FORMAT=TLE`, {
              signal: controller.signal,
              headers: { 'User-Agent': 'SkyTrace-Observatory/1.0' },
            });
            if (!upstream.ok) return null;
            const text = (await upstream.text()).trim();
            const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            if (lines.length < 3 || !lines[1].startsWith('1 ') || !lines[2].startsWith('2 ')) return null;
            return { noradId: catnr, name: lines[0].slice(0, 48), line1: lines[1], line2: lines[2] };
          } finally {
            clearTimeout(timer);
          }
        }),
      );
      const satellites = results
        .filter((r): r is PromiseFulfilledResult<{ noradId: number; name: string; line1: string; line2: string } | null> => r.status === 'fulfilled')
        .map((r) => r.value)
        .filter((v): v is { noradId: number; name: string; line1: string; line2: string } => v !== null);
      if (satellites.length > 0) {
        tleCache = { fetchedAt: Date.now(), satellites };
        res.json({ live: true, source: 'CelesTrak NORAD GP/TLE', satellites });
        return;
      }
      res.json({ live: false, satellites: [] });
    } catch {
      res.json({ live: false, satellites: [] });
    }
  });

  // Minor Planet Center current observable comet orbital elements (Soft00Cmt.txt)
  app.get('/api/comets', async (_req, res) => {
    if (cometsCache && Date.now() - cometsCache.fetchedAt < 12 * 3600_000) {
      res.json({ live: true, source: 'IAU Minor Planet Center', comets: cometsCache.comets });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('MPC timeout')), 9000);
    try {
      const upstream = await fetch('https://minorplanetcenter.net/iau/Ephemerides/Comets/Soft00Cmt.txt', {
        signal: controller.signal,
        headers: { 'User-Agent': 'SkyTrace-Observatory/1.0' },
      });
      if (!upstream.ok) {
        res.json({ live: false, comets: [] });
        return;
      }
      const text = (await upstream.text()).slice(0, 512_000);
      const nowMs = Date.now();
      const parsed: Array<{ score: number; comet: Record<string, unknown> }> = [];
      for (const line of text.split(/\r?\n/)) {
        if (line.length < 105) continue;
        const year = Number(line.slice(14, 18).trim());
        const month = Number(line.slice(19, 21).trim());
        const day = Number(line.slice(22, 29).trim());
        const q = Number(line.slice(30, 39).trim());
        const e = Number(line.slice(41, 49).trim());
        const argPeri = Number(line.slice(51, 59).trim());
        const node = Number(line.slice(61, 69).trim());
        const incl = Number(line.slice(71, 79).trim());
        const H = Number(line.slice(91, 95).trim());
        const G = Number(line.slice(96, 100).trim());
        const name = line.slice(102, 158).trim();
        if (!name || !Number.isFinite(year) || !Number.isFinite(q) || !Number.isFinite(e) || q <= 0.01) continue;
        const dayInt = Math.floor(day);
        const fracMs = (day - dayInt) * 86_400_000;
        const tpMs = Date.UTC(year, month - 1, dayInt) + fracMs;
        if (!Number.isFinite(tpMs)) continue;
        const perihelionIso = new Date(tpMs).toISOString();
        const absMagH = Number.isFinite(H) ? H : 10;
        const slopeG = Number.isFinite(G) ? G : 4;
        const daysAway = Math.abs(nowMs - tpMs) / 86_400_000;
        // Skip decades-old non-periodic comets when selecting the brightest current candidates
        if (e >= 0.99 && daysAway > 1800) continue;
        const score = absMagH + 2.5 * Math.min(8, Math.max(1, slopeG)) * Math.log10(Math.max(0.25, q)) + daysAway / 140;
        parsed.push({
          score,
          comet: {
            id: `comet-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}`,
            name,
            perihelionIso,
            q,
            e,
            argPeriDeg: argPeri,
            nodeDeg: node,
            inclDeg: incl,
            absMagH,
            slopeG,
          },
        });
      }
      parsed.sort((a, b) => a.score - b.score);
      const comets = parsed.slice(0, 80).map((p) => p.comet);
      if (comets.length > 0) {
        cometsCache = { fetchedAt: Date.now(), comets };
        res.json({ live: true, source: 'IAU Minor Planet Center', comets });
        return;
      }
      res.json({ live: false, comets: [] });
    } catch {
      res.json({ live: false, comets: [] });
    } finally {
      clearTimeout(timer);
    }
  });

  // Live ISS orbital telemetry (WhereTheISS.at + Open Notify fallback + short cache)
  app.get('/api/iss', async (_req, res) => {
    if (issCache && Date.now() - issCache.fetchedAt < 10_000) {
      res.json(issCache.payload);
      return;
    }

    const fetchWhereTheIss = async (): Promise<IssTelemetryPayload> => {
      const data = (await fetchJsonWithTimeout('https://api.wheretheiss.at/v1/satellites/25544', 8500)) as {
        latitude: number;
        longitude: number;
        altitude: number;
        velocity: number;
        visibility: string;
        footprint: number;
        timestamp: number;
      };
      if (!Number.isFinite(data.latitude) || !Number.isFinite(data.longitude)) {
        throw new Error('Invalid coordinates from WhereTheISS.at');
      }
      return {
        live: true,
        source: 'WhereTheISS.at Telemetry (NORAD 25544)',
        latitude: data.latitude,
        longitude: data.longitude,
        altitude: data.altitude,
        velocity: data.velocity,
        visibility: data.visibility,
        footprint: data.footprint,
        timestamp: data.timestamp,
      };
    };

    const fetchOpenNotify = async (): Promise<IssTelemetryPayload> => {
      const data = (await fetchJsonWithTimeout('http://api.open-notify.org/iss-now.json', 8500)) as {
        timestamp: number;
        iss_position?: { latitude: string; longitude: string };
      };
      const lat = Number(data.iss_position?.latitude);
      const lon = Number(data.iss_position?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        throw new Error('Invalid coordinates from Open Notify');
      }
      return {
        live: true,
        source: 'Open Notify Live ISS Telemetry (NORAD 25544)',
        latitude: lat,
        longitude: lon,
        altitude: 420.5,
        velocity: 27580,
        visibility: 'orbital',
        footprint: 4510,
        timestamp: data.timestamp || Math.floor(Date.now() / 1000),
      };
    };

    try {
      const payload = await Promise.any([fetchWhereTheIss(), fetchOpenNotify()]);
      issCache = { fetchedAt: Date.now(), payload };
      res.json(payload);
    } catch {
      if (issCache && Date.now() - issCache.fetchedAt < 300_000) {
        res.json({
          ...issCache.payload,
          source: `${issCache.payload.source} (Cached)`,
        });
        return;
      }
      console.warn('ISS live feeds temporarily unreachable; returning unavailable status.');
      res.status(200).json({
        live: false,
        source: 'Unavailable',
        error: 'Live ISS telemetry feed could not be reached right now.',
      });
    }
  });

  // NASA Astronomy Picture of the Day (with automatic NASA Images Archive fallback when APOD returns 503/429)
  app.get('/api/nasa/apod', async (_req, res) => {
    const cacheTtlMs = apodCache?.isFallbackSource ? 1_800_000 : 10_800_000;
    if (apodCache && Date.now() - apodCache.fetchedAt < cacheTtlMs) {
      res.json(apodCache.payload);
      return;
    }

    try {
      const apiKey = process.env.NASA_API_KEY || 'DEMO_KEY';
      const data = (await fetchJsonWithTimeout(`https://api.nasa.gov/planetary/apod?api_key=${apiKey}`, 3500)) as {
        title: string;
        explanation: string;
        url: string;
        hdurl?: string;
        media_type: string;
        date: string;
        copyright?: string;
      };
      const payload: ApodPayload = {
        live: true,
        source: 'NASA Astronomy Picture of the Day (APOD)',
        title: String(data.title || 'NASA Observation'),
        explanation: String(data.explanation || ''),
        url: isSafeHttpsUrl(data.url) ? data.url : '',
        hdurl: isSafeHttpsUrl(data.hdurl) ? data.hdurl : undefined,
        media_type: String(data.media_type || 'image'),
        mediaType: String(data.media_type || 'image'),
        date: String(data.date || ''),
        copyright: data.copyright ? String(data.copyright) : undefined,
      };
      apodCache = { fetchedAt: Date.now(), payload, isFallbackSource: false };
      res.json(payload);
      return;
    } catch (apodErr) {
      const reason = apodErr instanceof Error ? apodErr.message : 'APOD unreachable';
      console.warn('NASA APOD upstream warning, falling back to NASA Image Library:', reason);
    }

    try {
      const imgData = (await fetchJsonWithTimeout(
        'https://images-api.nasa.gov/search?q=nebula&media_type=image&page_size=24',
        7500,
      )) as {
        collection?: {
          items?: Array<{
            data?: Array<{
              title?: string;
              description?: string;
              date_created?: string;
              center?: string;
              photographer?: string;
            }>;
            links?: Array<{ href?: string; rel?: string }>;
          }>;
        };
      };

      const validItems = (imgData.collection?.items ?? []).filter(
        (item) => item.data?.[0]?.title && item.links?.some((l) => l.href),
      );
      if (validItems.length === 0) {
        throw new Error('NASA Image Library returned no items.');
      }

      const dayIndex = Math.floor(Date.now() / 86_400_000) % validItems.length;
      const chosen = validItems[dayIndex];
      const meta = chosen.data![0];
      const previewLink =
        chosen.links?.find((l) => l.rel === 'preview')?.href || chosen.links![0].href!;

      const payload: ApodPayload = {
        live: true,
        source: 'NASA Image and Video Library Archive',
        title: meta.title || 'NASA Deep Space Observation',
        explanation: (meta.description || '').replace(/<[^>]+>/g, ' ').trim(),
        url: isSafeHttpsUrl(previewLink) ? previewLink : '',
        media_type: 'image',
        mediaType: 'image',
        date: (meta.date_created || new Date().toISOString()).slice(0, 10),
        copyright: meta.photographer || (meta.center ? `NASA / ${meta.center}` : 'NASA'),
      };
      apodCache = { fetchedAt: Date.now(), payload, isFallbackSource: true };
      res.json(payload);
    } catch (fallbackErr) {
      const reason = fallbackErr instanceof Error ? fallbackErr.message : 'Unavailable';
      console.warn('NASA Image archive unavailable:', reason);
      res.status(200).json({
        live: false,
        error: 'NASA image feed temporarily unreachable.',
      });
    }
  });

  // Official NASA Near-Earth Object Close Approaches (NASA NeoWs + JPL CNEOS CAD fallback)
  app.get('/api/nasa/neows', async (_req, res) => {
    const todayKey = new Date().toISOString().slice(0, 10);
    const cached = neowsCache.get(todayKey);
    if (cached && Date.now() - cached.fetchedAt < 10_800_000) {
      res.json(cached.payload);
      return;
    }

    const buildOpticsNote = (vMag: number | null) => {
      if (vMag === null) {
        return {
          method: 'Telescope Required',
          minZoom: 'Research Telescope · 150x+',
          note: 'Not visible to naked eye; deep-sky telescope required.',
        };
      }
      if (vMag <= 6.0) {
        return {
          method: 'Naked Eye',
          minZoom: 'Naked Eye · 15x+ tracks motion',
          note: `Rare bright flyby (mag ~${vMag.toFixed(1)}); visible to naked eye or 15x+ telescope.`,
        };
      }
      if (vMag <= 10.5) {
        return {
          method: 'Telescope Required',
          minZoom: 'Telescope req. · 50x+ min',
          note: `Not visible to naked eye (mag ~${vMag.toFixed(1)}); 50x+ zoom on 100mm+ telescope required.`,
        };
      }
      if (vMag <= 14.5) {
        return {
          method: 'Telescope Required',
          minZoom: 'Telescope req. · 120x+ (200mm+)',
          note: `Not visible to naked eye (mag ~${vMag.toFixed(1)}); 120x+ telescope min with CCD/200mm+ aperture.`,
        };
      }
      return {
        method: 'Telescope Required',
        minZoom: 'Imaging Telescope · 150x+ (300mm+)',
        note: `Not visible to naked eye (mag ~${vMag.toFixed(1)}); deep astrograph / observatory telescope required.`,
      };
    };

    try {
      const apiKey = process.env.NASA_API_KEY || 'DEMO_KEY';
      const url = `https://api.nasa.gov/neo/rest/v1/feed?start_date=${todayKey}&end_date=${todayKey}&api_key=${apiKey}`;
      const data = (await fetchJsonWithTimeout(url, 7500)) as {
        element_count?: number;
        near_earth_objects?: Record<
          string,
          Array<{
            id: string;
            name: string;
            nasa_jpl_url?: string;
            absolute_magnitude_h?: number;
            is_potentially_hazardous_asteroid?: boolean;
            estimated_diameter?: {
              meters?: { estimated_diameter_min?: number; estimated_diameter_max?: number };
            };
            close_approach_data?: Array<{
              close_approach_date_full?: string;
              close_approach_date?: string;
              relative_velocity?: { kilometers_per_second?: string };
              miss_distance?: { lunar?: string; kilometers?: string; astronomical?: string };
            }>;
          }>
        >;
      };

      const rawList = data.near_earth_objects?.[todayKey] ?? [];
      const asteroids = rawList
        .map((neo) => {
          const ca = neo.close_approach_data?.[0];
          const minM = neo.estimated_diameter?.meters?.estimated_diameter_min ?? 0;
          const maxM = neo.estimated_diameter?.meters?.estimated_diameter_max ?? 0;
          const avgDiamM = Math.round((minM + maxM) / 2);
          const distAu = Number(ca?.miss_distance?.astronomical ?? 0.05);
          const hMag = neo.absolute_magnitude_h ?? 24;
          const estVMag = Number((hMag + 5 * Math.log10(Math.max(0.001, distAu))).toFixed(1));
          const optics = buildOpticsNote(estVMag);
          return {
            id: neo.id,
            name: neo.name.replace(/[()]/g, '').trim(),
            closeApproachTime: ca?.close_approach_date_full || ca?.close_approach_date || todayKey,
            missDistanceLd: Number(Number(ca?.miss_distance?.lunar ?? 0).toFixed(2)),
            missDistanceKm: Math.round(Number(ca?.miss_distance?.kilometers ?? 0)),
            relativeVelocityKms: Number(Number(ca?.relative_velocity?.kilometers_per_second ?? 0).toFixed(2)),
            estimatedDiameterM: avgDiamM,
            absoluteMagH: Number(hMag.toFixed(1)),
            estimatedVisualMag: estVMag,
            isPotentiallyHazardous: Boolean(neo.is_potentially_hazardous_asteroid),
            opticsMethod: optics.method,
            minTelescopeZoom: optics.minZoom,
            opticsNote: optics.note,
            jplUrl: neo.nasa_jpl_url,
          };
        })
        .sort((a, b) => a.missDistanceLd - b.missDistanceLd)
        .slice(0, 10);

      const payload = {
        live: true,
        source: 'NASA NeoWs Official Close-Approach Feed',
        date: todayKey,
        count: data.element_count ?? asteroids.length,
        asteroids,
      };
      neowsCache.set(todayKey, { fetchedAt: Date.now(), payload });
      res.json(payload);
      return;
    } catch (neoErr) {
      const reason = neoErr instanceof Error ? neoErr.message : 'NeoWs unavailable';
      console.warn('NASA NeoWs warning, falling back to JPL CNEOS CAD API:', reason);
    }

    try {
      const endDate = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
      const cadUrl = `https://ssd-api.jpl.nasa.gov/cad.api?date-min=${todayKey}&date-max=${endDate}&dist-max=0.05&fullname=true`;
      const cad = (await fetchJsonWithTimeout(cadUrl, 8500)) as {
        count?: string | number;
        fields?: string[];
        data?: string[][];
      };
      const fields = cad.fields ?? [];
      const idxOf = (f: string) => fields.indexOf(f);
      const rows = (cad.data ?? []).slice(0, 10);

      const asteroids = rows.map((row, idx) => {
        const des = row[idxOf('des')] || `NEA-${idx + 1}`;
        const fullname = (row[idxOf('fullname')] || des).replace(/[()]/g, '').trim();
        const cd = row[idxOf('cd')] || todayKey;
        const distAu = Number(row[idxOf('dist')] || 0.02);
        const vRel = Number(row[idxOf('v_rel')] || 0);
        const hMag = Number(row[idxOf('h')] || 24);
        // Standard JPL/CNEOS diameter estimate assuming average 0.14 albedo
        const avgDiamM = Math.round(((1329 / Math.sqrt(0.14)) * Math.pow(10, -0.2 * hMag)) * 1000);
        const estVMag = Number((hMag + 5 * Math.log10(Math.max(0.001, distAu))).toFixed(1));
        const optics = buildOpticsNote(estVMag);
        return {
          id: des,
          name: fullname,
          closeApproachTime: cd,
          missDistanceLd: Number((distAu * 389.17).toFixed(2)),
          missDistanceKm: Math.round(distAu * 149_597_871),
          relativeVelocityKms: Number(vRel.toFixed(2)),
          estimatedDiameterM: Math.max(2, avgDiamM),
          absoluteMagH: Number(hMag.toFixed(1)),
          estimatedVisualMag: estVMag,
          isPotentiallyHazardous: hMag <= 22 && distAu <= 0.05,
          opticsMethod: optics.method,
          minTelescopeZoom: optics.minZoom,
          opticsNote: optics.note,
          jplUrl: `https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=${encodeURIComponent(des)}`,
        };
      });

      const payload = {
        live: true,
        source: 'NASA JPL CNEOS Close-Approach Data API (SSD)',
        date: todayKey,
        count: Number(cad.count ?? asteroids.length),
        asteroids,
      };
      if (neowsCache.size >= 24) {
        const oldestKey = neowsCache.keys().next().value;
        if (oldestKey) neowsCache.delete(oldestKey);
      }
      neowsCache.set(todayKey, { fetchedAt: Date.now(), payload });
      res.json(payload);
    } catch (cadErr) {
      if (cached) {
        res.json(cached.payload);
        return;
      }
      console.warn('NASA JPL CAD unreachable:', cadErr instanceof Error ? cadErr.message : cadErr);
      res.status(200).json({ live: false, asteroids: [], error: 'NASA close-approach feed temporarily unreachable.' });
    }
  });

  // Official NASA DONKI Space Weather + NOAA SWPC Geomagnetic Kp Feed
  app.get('/api/nasa/donki', async (_req, res) => {
    if (donkiCache && Date.now() - donkiCache.fetchedAt < 7_200_000) {
      res.json(donkiCache.payload);
      return;
    }

    const endStr = new Date().toISOString().slice(0, 10);
    const startStr = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    const apiKey = process.env.NASA_API_KEY || 'DEMO_KEY';

    interface SpaceWeatherAlert {
      id: string;
      type: string;
      time: string;
      summary: string;
      opticsImpact: string;
    }
    const alerts: SpaceWeatherAlert[] = [];
    let sourceLabel = 'NASA DONKI Space Weather Database';
    let currentKp: number | null = null;

    try {
      const [flrRes, gstRes] = await Promise.allSettled([
        fetchJsonWithTimeout(`https://api.nasa.gov/DONKI/FLR?startDate=${startStr}&endDate=${endStr}&api_key=${apiKey}`, 6500),
        fetchJsonWithTimeout(`https://api.nasa.gov/DONKI/GST?startDate=${startStr}&endDate=${endStr}&api_key=${apiKey}`, 6500),
      ]);

      if (flrRes.status === 'fulfilled' && Array.isArray(flrRes.value)) {
        for (const flr of flrRes.value.slice(-4).reverse()) {
          const f = flr as { flrID?: string; classType?: string; peakTime?: string; sourceLocation?: string };
          alerts.push({
            id: f.flrID || `flr-${Math.random()}`,
            type: `Solar Flare (${f.classType || 'Active'})`,
            time: f.peakTime || endStr,
            summary: `NASA DONKI flare peak from region ${f.sourceLocation || 'Solar Disk'}.`,
            opticsImpact: 'Daylight H-alpha solar telescope (40x+ with certified solar filter) shows active flare plages.',
          });
        }
      }

      if (gstRes.status === 'fulfilled' && Array.isArray(gstRes.value)) {
        for (const gst of gstRes.value.slice(-3).reverse()) {
          const g = gst as { gstID?: string; startTime?: string; allKpIndex?: Array<{ kpIndex?: number }> };
          const maxKp = Math.max(...(g.allKpIndex ?? []).map((k) => Number(k.kpIndex ?? 0)), 0);
          if (currentKp === null && maxKp > 0) currentKp = maxKp;
          alerts.push({
            id: g.gstID || `gst-${Math.random()}`,
            type: `Geomagnetic Storm (Kp ${maxKp || 'Active'})`,
            time: g.startTime || endStr,
            summary: `NASA DONKI geomagnetic storm disturbance recorded (Kp ${maxKp}).`,
            opticsImpact: maxKp >= 5 ? 'Aurora visible to naked eye (1x) at high/mid latitudes under clear skies.' : 'Polar aurora visible to naked eye at high latitudes.',
          });
        }
      }
    } catch {
      // continue to SWPC check
    }

    try {
      const [kpRes, xrayRes] = await Promise.allSettled([
        fetchJsonWithTimeout('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json', 6500),
        fetchJsonWithTimeout('https://services.swpc.noaa.gov/json/goes/primary/xray-flares-latest.json', 6500),
      ]);

      if (kpRes.status === 'fulfilled' && Array.isArray(kpRes.value) && kpRes.value.length > 0) {
        const lastEntry = kpRes.value[kpRes.value.length - 1] as
          | { time_tag?: string; Kp?: number | string }
          | string[];
        const parsedKp = Array.isArray(lastEntry) ? Number(lastEntry[1]) : Number(lastEntry?.Kp);
        const kpTime = Array.isArray(lastEntry) ? String(lastEntry[0] ?? endStr) : String(lastEntry?.time_tag ?? endStr);
        if (Number.isFinite(parsedKp)) {
          currentKp = parsedKp;
          if (alerts.length === 0) {
            sourceLabel = 'NASA / NOAA SWPC Space Weather Feed';
            alerts.push({
              id: `kp-${kpTime}`,
              type: `Geomagnetic Planetary Index (Kp ${parsedKp.toFixed(1)})`,
              time: kpTime,
              summary:
                parsedKp >= 5
                  ? `Geomagnetic storm threshold reached (Kp ${parsedKp.toFixed(1)}): heightened aurora probability.`
                  : `Quiet geomagnetic field (Kp ${parsedKp.toFixed(1)}): low solar skyglow interference.`,
              opticsImpact:
                parsedKp >= 5
                  ? 'Naked eye (1x) aurora possible at high latitudes; widefield camera recommended.'
                  : 'Clear dark-sky transparency; zero geomagnetic aurora washout for deep-sky telescopes.',
            });
          }
        }
      }

      if (xrayRes.status === 'fulfilled' && Array.isArray(xrayRes.value) && xrayRes.value.length > 0) {
        const latestXray = xrayRes.value[0] as {
          time_tag?: string;
          current_class?: string;
          max_class?: string;
          max_time?: string;
          satellite?: number;
        };
        const flareClass = latestXray.max_class || latestXray.current_class || 'Active';
        const hasFlareAlert = alerts.some((a) => a.type.startsWith('Solar Flare'));
        if (!hasFlareAlert) {
          alerts.push({
            id: `goes-xray-${latestXray.time_tag || endStr}`,
            type: `Solar X-Ray Flare (${flareClass} · GOES-${latestXray.satellite ?? 18})`,
            time: latestXray.max_time || latestXray.time_tag || endStr,
            summary: `Live GOES-${latestXray.satellite ?? 18} X-ray sensor monitored ${flareClass} peak solar flux.`,
            opticsImpact:
              'Never observe Sun with naked eye or unfiltered optics; certified H-alpha solar telescope (40x+ min) reveals active flare regions.',
          });
        }
      }
    } catch {
      // ignore if SWPC fails when DONKI succeeded
    }

    if (alerts.length > 0 || currentKp !== null) {
      const payload = {
        live: true,
        source: sourceLabel,
        kpIndex: currentKp,
        alerts: alerts.slice(0, 6),
      };
      donkiCache = { fetchedAt: Date.now(), payload };
      res.json(payload);
      return;
    }

    if (donkiCache) {
      res.json(donkiCache.payload);
      return;
    }
    res.status(200).json({ live: false, alerts: [], error: 'Space weather feed temporarily unreachable.' });
  });

  // Official NASA Exoplanet Archive (Caltech/IPAC TAP) Confirmed Transiting Exoplanets
  app.get('/api/nasa/exoplanets', async (_req, res) => {
    if (exoplanetCache && Date.now() - exoplanetCache.fetchedAt < 21_600_000) {
      res.json(exoplanetCache.payload);
      return;
    }

    try {
      const tapUrl =
        'https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=' +
        encodeURIComponent(
          'select top 14 pl_name,hostname,discoverymethod,disc_facility,pl_orbper,pl_rade,pl_bmasse,sy_dist,sy_vmag,pl_eqt from pscomppars where tran_flag=1 and sy_vmag is not null and pl_orbper is not null and pl_rade is not null order by sy_vmag asc',
        ) +
        '&format=json';

      const rows = (await fetchJsonWithTimeout(tapUrl, 9000)) as Array<{
        pl_name?: string;
        hostname?: string;
        discoverymethod?: string;
        disc_facility?: string;
        pl_orbper?: number;
        pl_rade?: number;
        pl_bmasse?: number;
        sy_dist?: number;
        sy_vmag?: number;
        pl_eqt?: number;
      }>;

      const exoplanets = rows
        .filter((r) => r.pl_name && r.sy_vmag !== undefined)
        .map((r) => {
          const vMag = Number((r.sy_vmag ?? 10).toFixed(2));
          const hostVisible =
            vMag <= 6.0
              ? { method: 'Naked Eye Host Star', minZoom: 'Naked Eye · 30x+ transit CCD' }
              : vMag <= 9.5
                ? { method: 'Binoculars / Telescope', minZoom: '10x Binoculars · 40x+ telescope min' }
                : { method: 'Telescope Required', minZoom: 'Telescope req. · 60x+ min' };
          return {
            planetName: r.pl_name!,
            hostStar: r.hostname || 'Unknown',
            discoveryMethod: r.discoverymethod || 'Transit',
            facility: r.disc_facility || 'NASA Exoplanet Survey',
            orbitalPeriodDays: Number((r.pl_orbper ?? 0).toFixed(3)),
            radiusEarth: Number((r.pl_rade ?? 0).toFixed(2)),
            massEarth: r.pl_bmasse ? Number(r.pl_bmasse.toFixed(1)) : null,
            distanceLy: r.sy_dist ? Math.round(r.sy_dist * 3.26156) : null,
            hostVMag: vMag,
            eqTempK: r.pl_eqt ? Math.round(r.pl_eqt) : null,
            opticsMethod: hostVisible.method,
            minTelescopeZoom: hostVisible.minZoom,
          };
        });

      const payload = {
        live: true,
        source: 'NASA Exoplanet Archive (Caltech/IPAC TAP)',
        exoplanets,
      };
      exoplanetCache = { fetchedAt: Date.now(), payload };
      res.json(payload);
    } catch (err) {
      if (exoplanetCache) {
        res.json(exoplanetCache.payload);
        return;
      }
      console.warn('NASA Exoplanet Archive unreachable:', err instanceof Error ? err.message : err);
      res.status(200).json({ live: false, exoplanets: [], error: 'NASA Exoplanet Archive temporarily unreachable.' });
    }
  });

  // AstroVision AI Image Analysis (server-side Gemini)
  app.post('/api/ai/astrovision', async (req, res) => {
    try {
      const { imageBase64, mimeType, locationName, observedAt, equipment, exposure } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        locationName?: string;
        observedAt?: string;
        equipment?: string;
        exposure?: string;
      };
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res.status(400).json({ error: 'An image upload is required for AstroVision analysis.' });
        return;
      }
      const cleanBase64 = (imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64).trim();
      if (!cleanBase64 || cleanBase64.length > 15_000_000 || !/^[A-Za-z0-9+/=\s]+$/.test(cleanBase64)) {
        res.status(400).json({ error: 'Invalid or oversized image payload.' });
        return;
      }
      const normalizedMime = typeof mimeType === 'string' ? mimeType.trim().toLowerCase() : '';
      if (normalizedMime && !ALLOWED_RASTER_MIME.has(normalizedMime)) {
        res.status(400).json({ error: 'Unsupported image format. Please upload JPEG, PNG, WebP, GIF, or HEIC.' });
        return;
      }
      const safeMime = normalizedMime || 'image/jpeg';

      const safeLoc = typeof locationName === 'string' ? locationName.trim().slice(0, 140) : '';
      const safeObsAt = typeof observedAt === 'string' ? observedAt.trim().slice(0, 64) : '';
      const safeEquip = typeof equipment === 'string' ? equipment.trim().slice(0, 160) : '';
      const safeExp = typeof exposure === 'string' ? exposure.trim().slice(0, 160) : '';

      const ai = getGeminiClient();
      const prompt = `Analyze this astrophotography / night sky image as a careful astronomical image scientist.
Context provided by observer:
- Location: ${safeLoc || 'Unspecified'}
- Observation time: ${safeObsAt || 'Unspecified'}
- Equipment: ${safeEquip || 'Not provided'}
- Exposure: ${safeExp || 'Not provided'}

Requirements:
1. Identify any genuinely visible astronomical objects (stars, constellations, planets, the Moon, nebulae, galaxies, Milky Way bands, satellites, or atmospheric clouds/light pollution).
2. If the image is NOT a night sky photo or is heavily obscured by clouds/noise, clearly state that in analysisSummary and uncertaintyNotes with lower confidence. Never fabricate detections.
3. For each detected object provide an estimated normalized coordinate xPct (0-100) and yPct (0-100) where it appears in the frame, a confidence score (0-100), and explicit uncertainty.
4. Provide processingGuidance describing cloud/haze level (0-100) and light pollution level (0-100) to inform non-destructive contrast & haze reconstruction, plus strict reconstructionLimitations explaining what simulated clear-sky reconstruction cannot verify.`;

      const { result: response, model: usedModel } = await generateWithModelFallback(
        'AstroVision AI',
        (model) =>
          ai.models.generateContent({
            model,
            contents: {
              parts: [
                { inlineData: { data: cleanBase64, mimeType: safeMime } },
                { text: prompt },
              ],
            },
            config: {
              thinkingConfig: getThinkingConfigForModel(model),
              systemInstruction:
                'You are AstroVision, an empirical astronomical image analysis assistant. Keep summaries concise (2-4 sentences), be scientifically conservative, quantify uncertainty, and never claim simulated details are real camera data.',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  primarySubject: { type: Type.STRING },
                  category: { type: Type.STRING },
                  analysisSummary: { type: Type.STRING },
                  uncertaintyNotes: { type: Type.STRING },
                  reconstructionLimitations: { type: Type.STRING },
                  cloudObscurationPct: { type: Type.INTEGER },
                  lightPollutionEstimatePct: { type: Type.INTEGER },
                  identifiedObjects: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        type: { type: Type.STRING },
                        confidence: { type: Type.INTEGER },
                        uncertainty: { type: Type.STRING },
                        coordinates: { type: Type.STRING },
                        xPct: { type: Type.NUMBER },
                        yPct: { type: Type.NUMBER },
                      },
                      required: ['name', 'type', 'confidence', 'uncertainty', 'xPct', 'yPct'],
                    },
                  },
                },
                required: [
                  'primarySubject',
                  'category',
                  'analysisSummary',
                  'uncertaintyNotes',
                  'reconstructionLimitations',
                  'cloudObscurationPct',
                  'lightPollutionEstimatePct',
                  'identifiedObjects',
                ],
              },
            },
          }),
        true,
      );

      const rawParsed = parseGeminiJson<Record<string, unknown>>(response.text, 'AstroVision');
      const parsed = {
        primarySubject: String(rawParsed.primarySubject ?? 'Night Sky Field'),
        category: String(rawParsed.category ?? 'Astrophotography'),
        analysisSummary: String(rawParsed.analysisSummary ?? ''),
        uncertaintyNotes: String(rawParsed.uncertaintyNotes ?? 'Uncertainty metadata unavailable.'),
        reconstructionLimitations: String(
          rawParsed.reconstructionLimitations ?? 'Simulated contrast enhancement cannot recover data lost behind opaque cloud or sensor saturation.'
        ),
        cloudObscurationPct: Number.isFinite(Number(rawParsed.cloudObscurationPct))
          ? Math.max(0, Math.min(100, Math.round(Number(rawParsed.cloudObscurationPct))))
          : 25,
        lightPollutionEstimatePct: Number.isFinite(Number(rawParsed.lightPollutionEstimatePct))
          ? Math.max(0, Math.min(100, Math.round(Number(rawParsed.lightPollutionEstimatePct))))
          : 25,
        identifiedObjects: Array.isArray(rawParsed.identifiedObjects)
          ? rawParsed.identifiedObjects.map((o) => {
              const obj = (o ?? {}) as Record<string, unknown>;
              return {
                name: String(obj.name ?? 'Unclassified object'),
                type: String(obj.type ?? 'Celestial object'),
                confidence: Number.isFinite(Number(obj.confidence)) ? Number(obj.confidence) : 50,
                uncertainty: String(obj.uncertainty ?? 'Estimated from single-frame visual inspection.'),
                coordinates: obj.coordinates ? String(obj.coordinates) : undefined,
                xPct: Number.isFinite(Number(obj.xPct)) ? Number(obj.xPct) : 50,
                yPct: Number.isFinite(Number(obj.yPct)) ? Number(obj.yPct) : 50,
              };
            })
          : [],
      };
      res.json({ analysis: parsed, model: usedModel });
    } catch (error) {
      console.error('AstroVision AI error:', error);
      sendAiError(res, error, 'AstroVision AI analysis failed.');
    }
  });

  // SkyTrace AI Assistant (server-side Gemini)
  app.post('/api/ai/assistant', async (req, res) => {
    try {
      const { message, level, context, history } = req.body as {
        message?: string;
        level?: 'beginner' | 'observatory' | 'astrophysics';
        context?: {
          locationName?: string;
          weatherSummary?: string;
          cloudCoverPct?: number;
          moonPhase?: string;
          moonIlluminationPct?: number;
          visibleHighlights?: string[];
        };
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      };
      if (!message || typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'A question is required.' });
        return;
      }
      const trimmedMessage = message.trim().slice(0, 4000);
      const safeLevel =
        level === 'astrophysics' || level === 'observatory' || level === 'beginner' ? level : 'beginner';

      const depthGuide =
        safeLevel === 'astrophysics'
          ? 'Use rigorous astrophysical terminology, radiative/orbital equations or scaling laws where relevant, and precise catalog designations.'
          : safeLevel === 'observatory'
            ? 'Balance practical observational astronomy (magnitudes, aperture, angular size, altitude, seeing) with clear physical explanations.'
            : 'Explain clearly for curious newcomers using vivid physical intuition while remaining 100% scientifically accurate.';

      const contextText =
        context && typeof context === 'object'
          ? `\nLive Observer Context:\n- Location: ${String(context.locationName || 'Not set').slice(0, 120)}\n- Local Sky: ${String(context.weatherSummary || 'Unknown').slice(0, 120)}, Cloud cover ${Number.isFinite(Number(context.cloudCoverPct)) ? Number(context.cloudCoverPct) : '--'}%\n- Moon: ${String(context.moonPhase || 'Unknown').slice(0, 60)} (${Number.isFinite(Number(context.moonIlluminationPct)) ? Number(context.moonIlluminationPct) : '--'}% illuminated)\n- Notable objects computed above horizon: ${Array.isArray(context.visibleHighlights) ? context.visibleHighlights.slice(0, 12).map((s) => String(s).slice(0, 80)).join(', ') : 'None specified'}`
          : '';

      const safeHistory = Array.isArray(history)
        ? history
            .filter(
              (h) =>
                h &&
                (h.role === 'user' || h.role === 'assistant') &&
                typeof h.text === 'string' &&
                h.text.trim().length > 0,
            )
            .slice(-6)
        : [];
      const historyText = safeHistory
        .map((h) => `${h.role === 'user' ? 'Observer' : 'SkyTrace AI'}: ${h.text.trim().slice(0, 2000)}`)
        .join('\n');

      const ai = getGeminiClient();
      const { result: response, model: usedModel } = await generateWithModelFallback(
        'SkyTrace AI Assistant',
        (model) =>
          ai.models.generateContent({
            model,
            contents: `${historyText ? `Recent conversation:\n${historyText}\n\n` : ''}Observer question: ${trimmedMessage}`,
            config: {
              thinkingConfig: getThinkingConfigForModel(model),
              systemInstruction: `You are SkyTrace AI, an authoritative astronomy & astrophysics assistant. Keep answers well-structured and concise (under 280 words unless asked for deeper derivations).
${depthGuide}
${contextText}

Scientific Integrity Rules:
- Never fabricate astronomical measurements, dates, or discoveries.
- Clearly distinguish established consensus science from active hypotheses or open research questions.
- Include a brief "Sources & References" section citing real observatories, catalogs, or mission archives (e.g., NASA, ESA, IAU, Gaia DR3, Minor Planet Center, peer-reviewed journals) relevant to the answer.
- If the user asks what they can observe tonight, reference their Live Observer Context honestly, noting any cloud or moonlight constraints.`,
            },
          }),
        safeLevel !== 'astrophysics',
      );

      res.json({ reply: response.text ?? 'Unable to generate a response.', model: usedModel });
    } catch (error) {
      console.error('SkyTrace Assistant error:', error);
      sendAiError(res, error, 'Assistant request failed.');
    }
  });

  // AI Research Lab scientific dataset & light-curve analysis (server-side Gemini)
  app.post('/api/ai/research', async (req, res) => {
    try {
      const { datasetName, targetId, statsSummary, question } = req.body as {
        datasetName?: string;
        targetId?: string;
        statsSummary?: string;
        question?: string;
      };
      if (
        !datasetName ||
        typeof datasetName !== 'string' ||
        !datasetName.trim() ||
        !targetId ||
        typeof targetId !== 'string' ||
        !targetId.trim()
      ) {
        res.status(400).json({ error: 'datasetName and targetId are required.' });
        return;
      }
      const safeDataset = datasetName.trim().slice(0, 160);
      const safeTarget = targetId.trim().slice(0, 160);
      const safeStats = typeof statsSummary === 'string' ? statsSummary.trim().slice(0, 6000) : 'None supplied';
      const safeQuestion =
        typeof question === 'string' && question.trim()
          ? question.trim().slice(0, 2000)
          : 'Analyze the light-curve morphology, potential transit/variability signals, anomaly candidates, and methodological limitations.';

      const ai = getGeminiClient();
      const { result: response, model: usedModel } = await generateWithModelFallback(
        'AI Research Lab',
        (model) =>
          ai.models.generateContent({
            model,
            contents: `Dataset: ${safeDataset}
Target ID: ${safeTarget}
Computed Photometric / Statistical Metrics:
${safeStats || 'None supplied'}

Researcher Prompt: ${safeQuestion}`,
            config: {
              thinkingConfig: getThinkingConfigForModel(model),
              systemInstruction:
                'You are an astrophysics data science co-pilot in the SkyTrace AI Research Lab. Keep analysis clear and concise. Interpret empirical time-series photometry carefully, cite real catalogs/surveys (Kepler, TESS, Gaia, AAVSO, ZTF, OGLE), explicitly list false-positive mechanisms (eclipsing binaries, instrumental systematics, red noise, stellar spots), and NEVER claim an unverified AI pattern is a confirmed discovery.',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  interpretation: { type: Type.STRING },
                  physicalHypotheses: { type: Type.ARRAY, items: { type: Type.STRING } },
                  falsePositiveChecks: { type: Type.ARRAY, items: { type: Type.STRING } },
                  nextResearchQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
                  citations: { type: Type.ARRAY, items: { type: Type.STRING } },
                  limitationsNotice: { type: Type.STRING },
                },
                required: [
                  'interpretation',
                  'physicalHypotheses',
                  'falsePositiveChecks',
                  'nextResearchQuestions',
                  'citations',
                  'limitationsNotice',
                ],
              },
            },
          }),
        true,
      );

      const rawParsed = parseGeminiJson<Record<string, unknown>>(response.text, 'AI Research');
      const parsed = {
        interpretation: String(rawParsed.interpretation ?? 'Statistical interpretation completed.'),
        physicalHypotheses: asStringArray(rawParsed.physicalHypotheses),
        falsePositiveChecks: asStringArray(rawParsed.falsePositiveChecks),
        nextResearchQuestions: asStringArray(rawParsed.nextResearchQuestions),
        citations: asStringArray(rawParsed.citations),
        limitationsNotice: String(
          rawParsed.limitationsNotice ??
            'AI-assisted photometric screening highlights candidate features only and does not replace multi-sector vetting or radial-velocity confirmation.'
        ),
      };
      res.json({ result: parsed, model: usedModel });
    } catch (error) {
      console.error('AI Research Lab error:', error);
      sendAiError(res, error, 'Research analysis failed.');
    }
  });

  // Authenticated PostgreSQL Routes
  app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const displayName = (req.user!.name as string | undefined) ?? null;
      const user = await getOrCreateUser(uid, email, displayName);
      res.json({ user });
    } catch (error) {
      console.error('GET /api/me error:', error);
      res.status(500).json({ error: 'Failed to load profile.' });
    }
  });

  app.patch('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      await getOrCreateUser(uid, email, (req.user!.name as string | undefined) ?? null);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const updates: Parameters<typeof updateUserPreferences>[1] = {};

      if (body.selectedLocationName !== undefined) {
        if (body.selectedLocationName !== null && typeof body.selectedLocationName !== 'string') {
          res.status(400).json({ error: 'Invalid selectedLocationName.' });
          return;
        }
        updates.selectedLocationName =
          typeof body.selectedLocationName === 'string' ? body.selectedLocationName.trim().slice(0, 160) : null;
      }

      if (body.selectedLat !== undefined) {
        if (
          body.selectedLat !== null &&
          (!Number.isFinite(Number(body.selectedLat)) || Number(body.selectedLat) < -90 || Number(body.selectedLat) > 90)
        ) {
          res.status(400).json({ error: 'Invalid selectedLat (-90..90).' });
          return;
        }
        updates.selectedLat = body.selectedLat === null ? null : Number(body.selectedLat);
      }

      if (body.selectedLon !== undefined) {
        if (
          body.selectedLon !== null &&
          (!Number.isFinite(Number(body.selectedLon)) || Number(body.selectedLon) < -180 || Number(body.selectedLon) > 180)
        ) {
          res.status(400).json({ error: 'Invalid selectedLon (-180..180).' });
          return;
        }
        updates.selectedLon = body.selectedLon === null ? null : Number(body.selectedLon);
      }

      if (body.locationPrivacy !== undefined) {
        if (
          body.locationPrivacy !== 'exact' &&
          body.locationPrivacy !== 'city' &&
          body.locationPrivacy !== 'hidden'
        ) {
          res.status(400).json({ error: 'locationPrivacy must be exact, city, or hidden.' });
          return;
        }
        updates.locationPrivacy = body.locationPrivacy;
      }

      if (body.followedObjects !== undefined) {
        if (!Array.isArray(body.followedObjects)) {
          res.status(400).json({ error: 'followedObjects must be an array of target names.' });
          return;
        }
        updates.followedObjects = body.followedObjects
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .map((x) => x.trim().slice(0, 100))
          .slice(0, 250);
      }

      if (body.notificationPrefs !== undefined) {
        const rawPrefs = body.notificationPrefs;
        if (!rawPrefs || typeof rawPrefs !== 'object' || Array.isArray(rawPrefs)) {
          res.status(400).json({ error: 'Invalid notificationPrefs payload.' });
          return;
        }
        if (JSON.stringify(rawPrefs).length > 64_000) {
          res.status(413).json({ error: 'Preferences payload is too large.' });
          return;
        }
        const src = rawPrefs as Record<string, unknown>;
        const safeFreq =
          src.frequency === 'realtime' || src.frequency === 'daily' || src.frequency === 'weekly'
            ? src.frequency
            : 'daily';
        const safePrefs: import('./src/db/schema.ts').NotificationPrefs = {
          enabled: typeof src.enabled === 'boolean' ? src.enabled : true,
          quietStart: typeof src.quietStart === 'string' && /^\d{2}:\d{2}$/.test(src.quietStart) ? src.quietStart : '23:00',
          quietEnd: typeof src.quietEnd === 'string' && /^\d{2}:\d{2}$/.test(src.quietEnd) ? src.quietEnd : '06:00',
          frequency: safeFreq,
          categories: Array.isArray(src.categories)
            ? src.categories.filter((c): c is string => typeof c === 'string').map((c) => c.slice(0, 48)).slice(0, 20)
            : ['meteor_showers', 'clear_sky', 'planets', 'eclipses', 'iss_passes'],
          pushEnabled: typeof src.pushEnabled === 'boolean' ? src.pushEnabled : false,
        };
        if (src.equipmentProfile && typeof src.equipmentProfile === 'object' && !Array.isArray(src.equipmentProfile)) {
          const eq = src.equipmentProfile as Record<string, unknown>;
          const eqType =
            eq.type === 'naked-eye' || eq.type === 'binoculars' || eq.type === 'telescope' ? eq.type : 'telescope';
          const barlow = eq.barlowMultiplier === 1 || eq.barlowMultiplier === 2 || eq.barlowMultiplier === 3 ? eq.barlowMultiplier : 1;
          safePrefs.equipmentProfile = {
            id: typeof eq.id === 'string' ? eq.id.slice(0, 64) : 'custom',
            name: typeof eq.name === 'string' ? eq.name.slice(0, 100) : 'Custom Optics',
            type: eqType,
            apertureMm: Math.max(1, Math.min(2000, Number(eq.apertureMm) || 70)),
            focalLengthMm: Math.max(1, Math.min(10000, Number(eq.focalLengthMm) || 400)),
            eyepieceMm: Math.max(1, Math.min(100, Number(eq.eyepieceMm) || 25)),
            barlowMultiplier: barlow,
            apparentFovDeg: Math.max(20, Math.min(120, Number(eq.apparentFovDeg) || 52)),
          };
        }
        if (Array.isArray(src.completedQuestIds)) {
          safePrefs.completedQuestIds = src.completedQuestIds
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.slice(0, 64))
            .slice(0, 40);
        }
        if (Array.isArray(src.messierCheckedIds)) {
          safePrefs.messierCheckedIds = src.messierCheckedIds
            .filter((x): x is string => typeof x === 'string' && /^m([1-9]|[1-9]\d|10\d|110)$/.test(x))
            .slice(0, 110);
        }
        if (Array.isArray(src.sequencerSteps)) {
          safePrefs.sequencerSteps = src.sequencerSteps
            .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && !Array.isArray(x)))
            .slice(0, 30);
        }
        if (Array.isArray(src.darkroomPresets)) {
          safePrefs.darkroomPresets = src.darkroomPresets
            .filter((x): x is { id: string; label: string; settings: Record<string, number> } =>
              Boolean(x && typeof x === 'object' && !Array.isArray(x)),
            )
            .slice(0, 20);
        }
        if (Array.isArray(src.customHorizon)) {
          const horizon = src.customHorizon
            .slice(0, 12)
            .map((v) => Math.max(0, Math.min(80, Math.round(Number(v) || 0))));
          while (horizon.length < 12) horizon.push(0);
          safePrefs.customHorizon = horizon;
        }
        updates.notificationPrefs = safePrefs;
      }

      const updated = await updateUserPreferences(uid, updates);
      res.json({ user: updated });
    } catch (error) {
      console.error('PATCH /api/me error:', error);
      res.status(500).json({ error: 'Failed to update profile.' });
    }
  });

  app.get('/api/observations', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      await getOrCreateUser(uid, email, (req.user!.name as string | undefined) ?? null);
      const rows = await listObservationsForUid(uid);
      res.json({ observations: rows });
    } catch (error) {
      console.error('GET /api/observations error:', error);
      res.status(500).json({ error: 'Failed to fetch observations.' });
    }
  });

  app.post('/api/observations', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const user = await getOrCreateUser(uid, email, (req.user!.name as string | undefined) ?? null);
      const raw = req.body;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        res.status(400).json({ error: 'Invalid observation payload.' });
        return;
      }
      const body = raw as Record<string, unknown>;
      if (
        typeof body.title !== 'string' ||
        !body.title.trim() ||
        typeof body.objectName !== 'string' ||
        !body.objectName.trim()
      ) {
        res.status(400).json({ error: 'Observation title and objectName are required.' });
        return;
      }

      if (body.observedAt !== undefined) {
        const dt = new Date(String(body.observedAt));
        if (Number.isNaN(dt.getTime())) {
          res.status(400).json({ error: 'Invalid observedAt timestamp.' });
          return;
        }
      }

      const safeImageData = (val: unknown): string | null | undefined => {
        if (val === undefined) return undefined;
        if (val === null || val === '') return null;
        if (typeof val !== 'string' || val.length > 8_000_000 || !SAFE_IMAGE_DATA_URI_RE.test(val)) {
          throw new Error('INVALID_IMAGE_DATA');
        }
        return val;
      };

      let origImg: string | null | undefined;
      let reconImg: string | null | undefined;
      try {
        origImg = safeImageData(body.originalImageData);
        reconImg = safeImageData(body.reconstructedImageData);
      } catch {
        res.status(400).json({ error: 'Observation images must be valid PNG, JPEG, WebP, or GIF base64 data URIs.' });
        return;
      }

      const safeLat =
        body.latitude !== undefined && body.latitude !== null && Number.isFinite(Number(body.latitude))
          ? Math.max(-90, Math.min(90, Number(body.latitude)))
          : null;
      const safeLon =
        body.longitude !== undefined && body.longitude !== null && Number.isFinite(Number(body.longitude))
          ? Math.max(-180, Math.min(180, Number(body.longitude)))
          : null;
      const safeCloud =
        body.cloudCoverPct !== undefined && body.cloudCoverPct !== null && Number.isFinite(Number(body.cloudCoverPct))
          ? Math.max(0, Math.min(100, Math.round(Number(body.cloudCoverPct))))
          : null;
      const safeMoonPct =
        body.moonIlluminationPct !== undefined &&
        body.moonIlluminationPct !== null &&
        Number.isFinite(Number(body.moonIlluminationPct))
          ? Math.max(0, Math.min(100, Math.round(Number(body.moonIlluminationPct))))
          : null;

      const safeIdentified = Array.isArray(body.identifiedObjects)
        ? body.identifiedObjects
            .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && !Array.isArray(x)))
            .slice(0, 50)
            .map((obj) => ({
              name: String(obj.name ?? 'Celestial object').slice(0, 120),
              type: String(obj.type ?? 'Deep Sky').slice(0, 80),
              confidence: Number.isFinite(Number(obj.confidence))
                ? Math.max(0, Math.min(100, Math.round(Number(obj.confidence))))
                : 50,
              uncertainty: String(obj.uncertainty ?? '').slice(0, 240),
              ...(typeof obj.coordinates === 'string' ? { coordinates: obj.coordinates.slice(0, 80) } : {}),
            }))
        : [];

      const created = await createObservationForUser(user.id, {
        title: body.title,
        objectName: body.objectName,
        objectCategory: typeof body.objectCategory === 'string' && body.objectCategory.trim() ? body.objectCategory : 'Visual Observation',
        observedAt: typeof body.observedAt === 'string' ? body.observedAt : undefined,
        locationName: typeof body.locationName === 'string' ? body.locationName : null,
        latitude: safeLat,
        longitude: safeLon,
        hideExactLocation: Boolean(body.hideExactLocation),
        weatherSummary: typeof body.weatherSummary === 'string' ? body.weatherSummary : null,
        cloudCoverPct: safeCloud,
        moonPhase: typeof body.moonPhase === 'string' ? body.moonPhase : null,
        moonIlluminationPct: safeMoonPct,
        equipment: typeof body.equipment === 'string' ? body.equipment : null,
        exposureSettings: typeof body.exposureSettings === 'string' ? body.exposureSettings : null,
        notes: typeof body.notes === 'string' ? body.notes : null,
        identifiedObjects: safeIdentified,
        analysisSummary: typeof body.analysisSummary === 'string' ? body.analysisSummary : null,
        uncertaintyNotes: typeof body.uncertaintyNotes === 'string' ? body.uncertaintyNotes : null,
        originalImageData: origImg,
        reconstructedImageData: reconImg,
        isReconstructed: Boolean(body.isReconstructed),
      });
      res.status(201).json({ observation: created });
    } catch (error) {
      console.error('POST /api/observations error:', error);
      res.status(500).json({ error: 'Failed to save observation.' });
    }
  });

  app.delete('/api/observations/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid observation id.' });
        return;
      }
      const ok = await deleteObservationForUid(req.user!.uid, id);
      if (!ok) {
        res.status(404).json({ error: 'Observation not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error) {
      console.error('DELETE /api/observations error:', error);
      res.status(500).json({ error: 'Failed to delete observation.' });
    }
  });

  app.get('/api/research-notes', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      await getOrCreateUser(uid, req.user!.email ?? '', (req.user!.name as string | undefined) ?? null);
      const notes = await listResearchNotesForUid(uid);
      res.json({ notes });
    } catch (error) {
      console.error('GET /api/research-notes error:', error);
      res.status(500).json({ error: 'Failed to load research notes.' });
    }
  });

  app.post('/api/research-notes', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const user = await getOrCreateUser(uid, req.user!.email ?? '', (req.user!.name as string | undefined) ?? null);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const { datasetName, targetId, anomalyScore, findingsSummary, citations } = body;
      if (
        typeof datasetName !== 'string' ||
        !datasetName.trim() ||
        typeof targetId !== 'string' ||
        !targetId.trim() ||
        typeof findingsSummary !== 'string' ||
        !findingsSummary.trim()
      ) {
        res.status(400).json({ error: 'datasetName, targetId, and findingsSummary are required.' });
        return;
      }
      const safeCitations = Array.isArray(citations)
        ? citations.filter((c): c is string => typeof c === 'string').map((c) => c.trim().slice(0, 300)).slice(0, 30)
        : [];
      const safeAnomaly =
        anomalyScore !== undefined && anomalyScore !== null && Number.isFinite(Number(anomalyScore))
          ? Number(anomalyScore)
          : null;
      const created = await createResearchNoteForUser(user.id, {
        datasetName: datasetName.trim().slice(0, 120),
        targetId: targetId.trim().slice(0, 120),
        anomalyScore: safeAnomaly,
        findingsSummary: findingsSummary.trim().slice(0, 8000),
        citations: safeCitations,
      });
      res.status(201).json({ note: created });
    } catch (error) {
      console.error('POST /api/research-notes error:', error);
      res.status(500).json({ error: 'Failed to save research note.' });
    }
  });

  // Unmatched /api/* endpoints return JSON 404 rather than SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Vite Dev Middleware or Static Production Build
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { dotfiles: 'ignore' }));
    app.get('*', (req, res) => {
      if (/\.(?:js|mjs|css|png|jpe?g|webp|gif|svg|ico|woff2?|json|webmanifest|mp4|webm|map)$/i.test(req.path)) {
        res.status(404).end();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SkyTrace server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
