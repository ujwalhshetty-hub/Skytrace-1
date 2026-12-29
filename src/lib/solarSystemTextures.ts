// src/lib/solarSystemTextures.ts
import * as THREE from 'three';

function seededRand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function finalizeColorTexture(canvas: HTMLCanvasElement, maxAnisotropy: number, repeatX = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = repeatX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

export function createSunTexture(maxAnisotropy: number): {
  surfaceMap: THREE.CanvasTexture;
  glowMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = seededRand(101);

  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, '#f59e0b');
  base.addColorStop(0.5, '#fbbf24');
  base.addColorStop(1, '#ea580c');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // Solar granulation cells & active bright flares
  for (let i = 0; i < 420; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const r = 4 + rand() * 18;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const hot = rand() > 0.35;
    g.addColorStop(0, hot ? 'rgba(254, 249, 195, 0.55)' : 'rgba(194, 65, 12, 0.42)');
    g.addColorStop(1, 'rgba(251, 146, 60, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft solar glow sprite
  const gc = document.createElement('canvas');
  gc.width = 256;
  gc.height = 256;
  const gctx = gc.getContext('2d')!;
  const rg = gctx.createRadialGradient(128, 128, 10, 128, 128, 128);
  rg.addColorStop(0, 'rgba(255, 251, 235, 0.95)');
  rg.addColorStop(0.24, 'rgba(253, 224, 71, 0.65)');
  rg.addColorStop(0.55, 'rgba(249, 115, 22, 0.22)');
  rg.addColorStop(1, 'rgba(249, 115, 22, 0)');
  gctx.fillStyle = rg;
  gctx.fillRect(0, 0, 256, 256);

  return {
    surfaceMap: finalizeColorTexture(c, maxAnisotropy, true),
    glowMap: finalizeColorTexture(gc, 1, false),
  };
}

export function createPlanetSurfaceTexture(name: string, maxAnisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = seededRand(name.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17));

  if (name === 'Mercury') {
    ctx.fillStyle = '#7c7670';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 180; i++) {
      const x = rand() * w;
      const y = rand() * h;
      const r = 3 + rand() * 18;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(182, 166, 146, 0.26)' : 'rgba(65, 60, 56, 0.34)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      if (rand() > 0.65) {
        ctx.strokeStyle = 'rgba(226, 220, 210, 0.28)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  } else if (name === 'Venus') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#c78c46');
    grad.addColorStop(0.3, '#ecc47d');
    grad.addColorStop(0.5, '#f5d79b');
    grad.addColorStop(0.75, '#d79e54');
    grad.addColorStop(1, '#b57838');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    for (let y = 0; y < h; y += 5) {
      ctx.strokeStyle = rand() > 0.5 ? 'rgba(255, 244, 214, 0.2)' : 'rgba(138, 82, 26, 0.22)';
      ctx.lineWidth = 4 + rand() * 7;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 24) {
        const dy = Math.sin((x / w) * Math.PI * 4 + y * 0.05) * 6;
        if (x === 0) ctx.moveTo(x, y + dy);
        else ctx.lineTo(x, y + dy);
      }
      ctx.stroke();
    }
  } else if (name === 'Earth') {
    // Twilight Blue Marble + Golden City-Light Earth matching uploaded orbital horizon photo
    const ocean = ctx.createLinearGradient(0, 0, 0, h);
    ocean.addColorStop(0, '#071535');
    ocean.addColorStop(0.25, '#0b2458');
    ocean.addColorStop(0.5, '#0d3170');
    ocean.addColorStop(0.75, '#0b2458');
    ocean.addColorStop(1, '#071535');
    ctx.fillStyle = ocean;
    ctx.fillRect(0, 0, w, h);

    const drawContinent = (cx: number, cy: number, rx: number, ry: number, tilt: number) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tilt);
      ctx.fillStyle = '#183354';
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // Golden city-light networks along coastline & metro corridors
      for (let k = 0; k < 55; k++) {
        const ang = rand() * Math.PI * 2;
        const rad = 0.25 + rand() * 0.72;
        const lx = Math.cos(ang) * rx * rad;
        const ly = Math.sin(ang) * ry * rad;
        const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, 4.5);
        glow.addColorStop(0, 'rgba(255, 232, 163, 0.95)');
        glow.addColorStop(0.4, 'rgba(251, 146, 60, 0.45)');
        glow.addColorStop(1, 'rgba(251, 146, 60, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lx, ly, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    // Eurasia, Africa, Americas, Australia silhouettes
    drawContinent(290, 82, 86, 36, -0.08);
    drawContinent(275, 146, 38, 42, 0.15);
    drawContinent(122, 88, 52, 34, -0.2);
    drawContinent(145, 166, 30, 44, 0.25);
    drawContinent(408, 174, 30, 22, -0.1);

    // Polar ice & silver-blue cloud wisps
    ctx.fillStyle = 'rgba(224, 242, 254, 0.52)';
    ctx.fillRect(0, 0, w, 12);
    ctx.fillRect(0, h - 12, w, 12);

    for (let i = 0; i < 45; i++) {
      const cx = rand() * w;
      const cy = 22 + rand() * (h - 44);
      const crx = 18 + rand() * 44;
      const cry = 4 + rand() * 10;
      ctx.fillStyle = 'rgba(224, 242, 254, 0.22)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, crx, cry, (rand() - 0.5) * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (name === 'Mars') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#f1f5f9');
    grad.addColorStop(0.08, '#b8522e');
    grad.addColorStop(0.5, '#d16a3f');
    grad.addColorStop(0.92, '#a34625');
    grad.addColorStop(1, '#f1f5f9');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Basaltic maria & canyon scar
    for (let i = 0; i < 65; i++) {
      ctx.fillStyle = rand() > 0.45 ? 'rgba(92, 34, 18, 0.34)' : 'rgba(244, 162, 114, 0.25)';
      ctx.beginPath();
      ctx.ellipse(rand() * w, 24 + rand() * (h - 48), 10 + rand() * 32, 6 + rand() * 18, rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Valles Marineris
    ctx.strokeStyle = 'rgba(69, 24, 12, 0.65)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(190, 134);
    ctx.quadraticCurveTo(255, 142, 325, 129);
    ctx.stroke();
  } else if (name === 'Jupiter') {
    const bands = [
      '#9b7f67', '#e7d4ba', '#b8764c', '#f2e4ce', '#c96f3c',
      '#efe1cc', '#a4643f', '#e7d1b4', '#b48863', '#8b735d',
    ];
    const bandH = h / bands.length;
    bands.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(0, i * bandH, w, bandH + 1);
    });
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255, 247, 237, 0.22)' : 'rgba(124, 45, 18, 0.18)';
      ctx.beginPath();
      ctx.ellipse(rand() * w, 18 + rand() * (h - 36), 14 + rand() * 38, 3 + rand() * 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Great Red Spot
    const grs = ctx.createRadialGradient(310, 164, 2, 310, 164, 24);
    grs.addColorStop(0, '#c2410c');
    grs.addColorStop(0.65, '#ea580c');
    grs.addColorStop(1, 'rgba(234, 88, 12, 0)');
    ctx.fillStyle = grs;
    ctx.beginPath();
    ctx.ellipse(310, 164, 26, 15, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (name === 'Saturn') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#a39878');
    grad.addColorStop(0.22, '#e8d7a7');
    grad.addColorStop(0.42, '#f5e8c2');
    grad.addColorStop(0.56, '#d9bf86');
    grad.addColorStop(0.78, '#eddcb0');
    grad.addColorStop(1, '#968b6d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    for (let y = 16; y < h - 16; y += 7) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255, 251, 235, 0.16)' : 'rgba(133, 108, 63, 0.14)';
      ctx.fillRect(0, y, w, 3);
    }
  } else if (name === 'Uranus') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#bdf4fa');
    grad.addColorStop(0.5, '#7ee0ec');
    grad.addColorStop(1, '#a5ecf5');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(236, 254, 255, 0.25)';
    ctx.fillRect(0, h * 0.42, w, h * 0.16);
  } else {
    // Neptune
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#1e3a8a');
    grad.addColorStop(0.3, '#2563eb');
    grad.addColorStop(0.55, '#3b82f6');
    grad.addColorStop(0.8, '#1d4ed8');
    grad.addColorStop(1, '#172554');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < 18; i++) {
      ctx.fillStyle = 'rgba(191, 219, 254, 0.35)';
      ctx.fillRect(rand() * w, 30 + rand() * (h - 60), 28 + rand() * 55, 2.5);
    }
    ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.beginPath();
    ctx.ellipse(270, 138, 22, 12, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  return finalizeColorTexture(c, maxAnisotropy, true);
}

export function createSaturnRingTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 16;
  const ctx = c.getContext('2d')!;

  const g = ctx.createLinearGradient(0, 0, 512, 0);
  // u=0 inner C-ring -> Cassini Division (~0.62) -> outer A-ring
  g.addColorStop(0.0, 'rgba(180, 165, 135, 0.0)');
  g.addColorStop(0.12, 'rgba(190, 172, 140, 0.28)');
  g.addColorStop(0.28, 'rgba(240, 220, 178, 0.85)');
  g.addColorStop(0.45, 'rgba(250, 235, 198, 0.94)');
  g.addColorStop(0.58, 'rgba(215, 194, 152, 0.72)');
  g.addColorStop(0.62, 'rgba(25, 25, 35, 0.12)'); // Cassini Division
  g.addColorStop(0.67, 'rgba(25, 25, 35, 0.12)');
  g.addColorStop(0.71, 'rgba(228, 210, 175, 0.75)');
  g.addColorStop(0.88, 'rgba(205, 188, 156, 0.62)');
  g.addColorStop(0.95, 'rgba(175, 162, 138, 0.3)');
  g.addColorStop(1.0, 'rgba(175, 162, 138, 0.0)');

  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 16);

  return finalizeColorTexture(c, maxAnisotropy, false);
}

/**
 * Assign radial UV.x = (r - innerR) / (outerR - innerR) so concentric planetary ring textures wrap 360 deg.
 */
export function applyRadialRingUVs(geo: THREE.RingGeometry, innerR: number, outerR: number): void {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const span = Math.max(0.0001, outerR - innerR);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r = Math.hypot(x, y);
    const u = Math.max(0, Math.min(1, (r - innerR) / span));
    uv.setXY(i, u, 0.5);
  }
  uv.needsUpdate = true;
}
