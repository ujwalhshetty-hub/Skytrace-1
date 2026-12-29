// src/lib/astroCardRenderer.ts
// Generates crisp, downloadable PNG astrophotography poster cards using Canvas 2D.

export type AstroCardTheme = 'deep-space' | 'obsidian-gold' | 'observatory-red' | 'gallery-light';
export type AstroCardAspect = 'portrait' | 'landscape';

export interface AstroCardData {
  imageDataUrl: string;
  title: string;
  objectName: string;
  category?: string | null;
  observedAt?: string | null;
  locationName?: string | null;
  equipment?: string | null;
  exposure?: string | null;
  stackLabel?: string | null;
  raDec?: string | null;
  notes?: string | null;
}

export interface AstroCardOptions {
  theme: AstroCardTheme;
  aspect: AstroCardAspect;
  showLocation: boolean;
  showCoordinates: boolean;
  showNotes: boolean;
  cropToFill: boolean;
}

interface ThemePalette {
  bgTop: string;
  bgBottom: string;
  frameBg: string;
  frameBorder: string;
  title: string;
  subtitle: string;
  metaLabel: string;
  metaValue: string;
  divider: string;
  accent: string;
}

const PALETTES: Record<AstroCardTheme, ThemePalette> = {
  'deep-space': {
    bgTop: '#070d1f',
    bgBottom: '#03060f',
    frameBg: '#010207',
    frameBorder: 'rgba(148, 184, 255, 0.24)',
    title: '#f8fafc',
    subtitle: '#7dd3fc',
    metaLabel: '#94a3b8',
    metaValue: '#e2e8f0',
    divider: 'rgba(255, 255, 255, 0.14)',
    accent: '#38bdf8',
  },
  'obsidian-gold': {
    bgTop: '#111014',
    bgBottom: '#070709',
    frameBg: '#000000',
    frameBorder: 'rgba(245, 208, 130, 0.28)',
    title: '#faf5eb',
    subtitle: '#e6c27a',
    metaLabel: '#a8a29e',
    metaValue: '#f5f5f4',
    divider: 'rgba(230, 194, 122, 0.2)',
    accent: '#e6c27a',
  },
  'observatory-red': {
    bgTop: '#160406',
    bgBottom: '#080102',
    frameBg: '#020000',
    frameBorder: 'rgba(248, 113, 113, 0.3)',
    title: '#fee2e2',
    subtitle: '#f87171',
    metaLabel: '#b91c1c',
    metaValue: '#fecaca',
    divider: 'rgba(248, 113, 113, 0.2)',
    accent: '#ef4444',
  },
  'gallery-light': {
    bgTop: '#f8fafc',
    bgBottom: '#eef2f6',
    frameBg: '#0b0f1a',
    frameBorder: 'rgba(15, 23, 42, 0.14)',
    title: '#0f172a',
    subtitle: '#0369a1',
    metaLabel: '#64748b',
    metaValue: '#1e293b',
    divider: 'rgba(15, 23, 42, 0.14)',
    accent: '#0284c7',
  },
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unable to load image for card export.'));
    img.src = src;
  });
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 3 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

export async function renderAstroCard(data: AstroCardData, options: AstroCardOptions): Promise<string> {
  const img = await loadImage(data.imageDataUrl);
  const pal = PALETTES[options.theme];
  const isPortrait = options.aspect === 'portrait';
  const W = isPortrait ? 1200 : 1600;
  const H = isPortrait ? 1500 : 1000;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, W * 0.4, H);
  grad.addColorStop(0, pal.bgTop);
  grad.addColorStop(1, pal.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Subtle outer hairline border
  ctx.strokeStyle = pal.divider;
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 28, 28, W - 56, H - 56, 20);
  ctx.stroke();

  const pad = 72;
  const footerH = isPortrait ? 310 : 220;
  const imgBoxX = pad;
  const imgBoxY = pad;
  const imgBoxW = W - pad * 2;
  const imgBoxH = H - pad * 2 - footerH;

  // Photo matte frame
  ctx.fillStyle = pal.frameBg;
  drawRoundedRect(ctx, imgBoxX, imgBoxY, imgBoxW, imgBoxH, 16);
  ctx.fill();

  ctx.save();
  drawRoundedRect(ctx, imgBoxX, imgBoxY, imgBoxW, imgBoxH, 16);
  ctx.clip();

  const iw = img.naturalWidth || 1;
  const ih = img.naturalHeight || 1;
  const scale = options.cropToFill
    ? Math.max(imgBoxW / iw, imgBoxH / ih)
    : Math.min(imgBoxW / iw, imgBoxH / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = imgBoxX + (imgBoxW - dw) / 2;
  const dy = imgBoxY + (imgBoxH - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();

  ctx.strokeStyle = pal.frameBorder;
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, imgBoxX, imgBoxY, imgBoxW, imgBoxH, 16);
  ctx.stroke();

  // Footer typography
  const textTop = imgBoxY + imgBoxH + (isPortrait ? 48 : 34);
  const leftX = pad;
  const rightX = W - pad;
  const maxTitleW = W - pad * 2 - 220;

  const eyebrow = [data.category || 'Astrophotography', data.objectName && data.objectName !== data.title ? data.objectName : '']
    .filter(Boolean)
    .join('  ·  ')
    .toUpperCase();
  ctx.fillStyle = pal.subtitle;
  ctx.font = '600 20px "JetBrains Mono", ui-monospace, monospace';
  ctx.textBaseline = 'top';
  ctx.fillText(truncateText(ctx, eyebrow, maxTitleW), leftX, textTop);

  ctx.fillStyle = pal.title;
  ctx.font = isPortrait
    ? '700 46px "Outfit", system-ui, sans-serif'
    : '700 40px "Outfit", system-ui, sans-serif';
  ctx.fillText(truncateText(ctx, data.title || data.objectName || 'Night Sky Capture', maxTitleW), leftX, textTop + 34);

  // Subtle SKYTRΛCE wordmark on right
  ctx.textAlign = 'right';
  ctx.fillStyle = pal.title;
  ctx.font = '700 22px "Outfit", system-ui, sans-serif';
  ctx.fillText('SKYTRΛCE', rightX, textTop + 4);
  ctx.fillStyle = pal.metaLabel;
  ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText('OBSERVATORY', rightX, textTop + 32);
  ctx.textAlign = 'left';

  // Hairline rule
  const ruleY = textTop + (isPortrait ? 104 : 92);
  ctx.strokeStyle = pal.divider;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftX, ruleY);
  ctx.lineTo(rightX, ruleY);
  ctx.stroke();

  // Metadata strip
  const metaItems: Array<{ label: string; value: string }> = [];
  if (data.observedAt) {
    const dt = new Date(data.observedAt);
    if (!Number.isNaN(dt.getTime())) {
      metaItems.push({
        label: 'DATE',
        value: dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }),
      });
    }
  }
  if (options.showLocation && data.locationName) {
    metaItems.push({ label: 'SITE', value: data.locationName });
  }
  if (data.equipment) {
    metaItems.push({ label: 'OPTICS', value: data.equipment });
  }
  const captureSpec = [data.stackLabel, data.exposure].filter(Boolean).join(' · ');
  if (captureSpec) {
    metaItems.push({ label: 'CAPTURE', value: captureSpec });
  }
  if (options.showCoordinates && data.raDec) {
    metaItems.push({ label: 'RA / DEC', value: data.raDec });
  }

  const shown = metaItems.slice(0, isPortrait ? 4 : 5);
  const cols = Math.max(1, shown.length);
  const colW = (rightX - leftX) / cols;
  const metaY = ruleY + 24;
  shown.forEach((item, idx) => {
    const cx = leftX + idx * colW;
    ctx.fillStyle = pal.metaLabel;
    ctx.font = '600 14px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(item.label, cx, metaY);
    ctx.fillStyle = pal.metaValue;
    ctx.font = '500 20px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, item.value, colW - 22), cx, metaY + 24);
  });

  // Optional notes line
  if (options.showNotes && data.notes && data.notes.trim()) {
    ctx.fillStyle = pal.metaLabel;
    ctx.font = 'italic 18px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, `“${data.notes.trim()}”`, rightX - leftX), leftX, metaY + 78);
  }

  return canvas.toDataURL('image/png');
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function dataUrlToFile(dataUrl: string, filename: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], filename.replace(/[^a-zA-Z0-9._-]+/g, '_'), { type: blob.type || 'image/png' });
}
