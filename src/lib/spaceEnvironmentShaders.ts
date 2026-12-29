// src/lib/spaceEnvironmentShaders.ts
// Lightweight, physically inspired GLSL shaders for deep-space & near-Earth phenomena:
// 1. Multi-spectral GPU starfield with soft PSF core falloff & gentle scintillation (zero square blocks).
// 2. Night-side polar Aurora Borealis & Australis magnetic curtain ribbons.
// 3. Tapered ionized meteor streak trails in deep space.

export const STARFIELD_VERTEX = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vTwinkle;

  void main() {
    vColor = aColor;
    // Gentle atmospheric-free slow scintillation on brighter stars only
    float tw = 0.86 + 0.14 * sin(uTime * 1.4 + aPhase * 6.2831);
    vTwinkle = tw;

    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (52.0 / max(10.0, -mvPos.z)), 1.0, 6.5);
    gl_Position = projectionMatrix * mvPos;
  }
`;

export const STARFIELD_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vTwinkle;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Airy-like soft Gaussian pinpoint core + subtle halo
    float core = exp(-r * r * 7.5);
    float halo = exp(-r * r * 2.4) * 0.36;
    float alpha = (core + halo) * vTwinkle;
    vec3 col = mix(vColor, vec3(1.0), core * 0.65);

    gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const AURORA_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vNormalWorld;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const AURORA_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vNormalWorld;

  void main() {
    vec3 posDir = normalize(vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Aurora curtains only glow vividly in Earth's polar night/twilight oval
    float ndl = dot(posDir, L);
    float nightMask = 1.0 - smoothstep(-0.22, 0.14, ndl);
    if (nightMask <= 0.01) discard;

    // vUv.y runs across ribbon height (0 = bottom equatorward edge, 1 = top outer fringe)
    float h = clamp(vUv.y, 0.0, 1.0);
    float vertProfile = smoothstep(0.0, 0.18, h) * pow(max(0.0001, 1.0 - h), 1.9);

    // Seamless circular longitude waves along geomagnetic oval
    float ang = vUv.x * 6.2831853;
    float waveA = 0.5 + 0.5 * sin(ang * 5.0 + uTime * 0.48 + sin(ang * 2.0 - uTime * 0.25) * 1.6);
    float waveB = 0.5 + 0.5 * sin(ang * 11.0 - uTime * 0.72 + cos(ang * 3.0 + uTime * 0.31) * 1.4);
    float fineRays = 0.5 + 0.5 * sin(ang * 24.0 + uTime * 1.05);

    float curtain = (0.28 + 0.52 * waveA + 0.34 * waveB) * (0.65 + 0.35 * fineRays);

    // Vertical altitude color gradient: lower emerald oxygen-557.7nm -> upper violet-magenta N2+
    vec3 cEmerald = vec3(0.14, 0.96, 0.58);
    vec3 cCyan = vec3(0.16, 0.88, 0.84);
    vec3 cViolet = vec3(0.68, 0.28, 0.98);
    vec3 col = mix(cEmerald, cCyan, smoothstep(0.12, 0.55, h));
    col = mix(col, cViolet, smoothstep(0.45, 0.92, h));

    // Grazing view angle boosts limb luminescence slightly
    float grazing = 0.65 + 0.55 * (1.0 - abs(dot(normalize(vNormalWorld), V)));
    float alpha = clamp(vertProfile * curtain * nightMask * grazing * 0.48, 0.0, 0.68);
    if (alpha < 0.005) discard;

    gl_FragColor = vec4(col * alpha * 1.4, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const METEOR_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const METEOR_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    // vUv.x: 0.0 = tail tip, 1.0 = leading incandescent head
    float head = smoothstep(0.86, 1.0, vUv.x);
    float tail = pow(max(0.0001, vUv.x), 2.6);
    float across = abs(vUv.y - 0.5) * 2.0;
    float widthFalloff = exp(-across * across * mix(10.0, 3.5, head));
    float intensity = (tail * 0.72 + head * 1.45) * widthFalloff * uOpacity;
    if (intensity < 0.004) discard;

    vec3 col = mix(uColor, vec3(1.0, 0.98, 0.92), head);
    gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
