// src/lib/sunShaders.ts
// Physically inspired GLSL shaders for a realistic animated 3D Sun:
// 1. Photosphere: 3D spherical plasma turbulence, dual-scale convection granulation,
//    sunspot umbra/penumbra clusters, solar limb darkening, and chromospheric rim spicules.
// 2. Chromosphere & Prominences shell: crackling magnetic plasma arcs along the limb.
// 3. Volumetric Corona Billboard: animated equatorial helmet streamers, polar plumes,
//    and smooth inverse-square falloff into deep space (zero square edges).
// 4. Sunlight Shafts / God-rays: delicate translucent solar beam cone from Sun toward Earth.
// 5. Realistic Moon Surface: equirectangular lunar albedo with crisp solar terminator,
//    micro-crater bump contrast, Lommel-Seeliger-like regolith shading, and subtle blue Earthshine.

const GLSL_NOISE_3D = /* glsl */ `
  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float noise3D(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);

    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);

    float nxy0 = mix(nx00, nx10, f.y);
    float nxy1 = mix(nx01, nx11, f.y);
    return mix(nxy0, nxy1, f.z);
  }

  float fbm3D(vec3 p) {
    float v = 0.0;
    float a = 0.54;
    for (int i = 0; i < 3; i++) {
      v += a * noise3D(p);
      p = p * 2.04 + vec3(1.7, 9.2, 4.3);
      a *= 0.5;
    }
    return v;
  }

  float fbm3D2(vec3 p) {
    return 0.62 * noise3D(p) + 0.34 * noise3D(p * 2.06 + vec3(3.1, 7.4, 2.9));
  }
`;

export const SUN_PHOTOSPHERE_VERTEX = /* glsl */ `
  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const SUN_PHOTOSPHERE_FRAGMENT = /* glsl */ `
  uniform float uTime;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_NOISE_3D}

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);

    // Slow differential solar rotation & churning convection warp
    float t = uTime * 0.085;
    vec3 p = vLocalDir * 3.4;
    float w1 = fbm3D2(p + vec3(t, 0.0, -t * 0.6));
    float w2 = fbm3D2(p + vec3(-t * 0.7, t * 0.8, 3.1));
    vec3 warp = vec3(w1, w2, 0.5 * (w1 - w2) + 0.5);

    // Supergranulation & active plasma filaments
    float macro = fbm3D(p * 1.45 + warp * 1.35 + vec3(0.0, t * 0.35, 0.0));
    float gran = fbm3D(vLocalDir * 11.5 + warp * 1.15 - vec3(t * 0.45, 0.0, t * 0.25));
    float fineCells = noise3D(vLocalDir * 24.0 + warp * 1.4 + vec3(t * 0.8));

    // Active bright faculae ridges + dark convection lanes
    float ridge = pow(max(0.0001, 1.0 - abs(macro * 2.0 - 1.0)), 3.0);
    float plasma = clamp(macro * 0.52 + gran * 0.34 + fineCells * 0.14 + ridge * 0.18, 0.0, 1.25);

    // Subtle realistic sunspot groups near solar mid-latitudes
    float latBand = exp(-pow(abs(vLocalDir.y) - 0.22, 2.0) / 0.055);
    float spotNoise = fbm3D2(vLocalDir * 4.2 + vec3(12.3, 4.1, 7.8) + warp * 0.22);
    float penumbra = smoothstep(0.67, 0.74, spotNoise) * latBand;
    float umbra = smoothstep(0.735, 0.79, spotNoise) * latBand;

    // Realistic blackbody solar palette + physical limb darkening
    vec3 cCrimson = vec3(0.62, 0.11, 0.015);
    vec3 cOrange = vec3(0.98, 0.38, 0.045);
    vec3 cGold = vec3(1.00, 0.74, 0.22);
    vec3 cCoreWhite = vec3(1.00, 0.96, 0.82);

    vec3 col = mix(cCrimson, cOrange, smoothstep(0.18, 0.52, plasma));
    col = mix(col, cGold, smoothstep(0.45, 0.78, plasma));
    col = mix(col, cCoreWhite, smoothstep(0.72, 1.05, plasma));

    // Apply sunspots (dark reddish-brown umbra & amber penumbra)
    col = mix(col, vec3(0.32, 0.08, 0.012), penumbra * 0.62);
    col = mix(col, vec3(0.06, 0.018, 0.005), umbra * 0.84);

    // Eddington-style solar limb darkening (center incandescent, edge fiery amber-red)
    float limbDark = pow(max(0.0001, ndotv), 0.48);
    vec3 limbTint = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.98, 0.92), limbDark);
    col *= (0.48 + 0.88 * limbDark) * limbTint;

    // Bright boiling chromospheric spicule rim flare
    float rim = pow(max(0.0, 1.0 - ndotv), 3.6);
    float spicule = 0.65 + 0.55 * noise3D(vLocalDir * 18.0 + vec3(uTime * 0.35, -uTime * 0.25, 0.0));
    col += vec3(1.0, 0.42, 0.09) * rim * spicule * 0.85;

    // Incandescent core boost for natural ACES Filmic bloom rolloff
    col *= 1.38;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const SUN_CHROMOSPHERE_VERTEX = /* glsl */ `
  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const SUN_CHROMOSPHERE_FRAGMENT = /* glsl */ `
  uniform float uTime;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_NOISE_3D}

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    // BackSide shell: dot(N, V) is negative on far center, approaches 0 at edge
    float edge = clamp(1.0 - abs(dot(N, V)), 0.0, 1.0);
    float shellGlow = pow(max(0.0001, edge), 2.8);

    float prom = fbm3D2(vLocalDir * 7.5 + vec3(uTime * 0.22, -uTime * 0.16, uTime * 0.12));
    float flareMask = smoothstep(0.32, 0.85, prom);

    vec3 innerCol = vec3(1.0, 0.56, 0.14);
    vec3 outerCol = vec3(0.95, 0.22, 0.03);
    vec3 col = mix(outerCol, innerCol, shellGlow) * (0.65 + 1.15 * flareMask);
    float alpha = shellGlow * (0.35 + 0.55 * flareMask);

    gl_FragColor = vec4(col * alpha * 1.45, clamp(alpha, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const SUN_CORONA_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv * 2.0 - 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const SUN_CORONA_FRAGMENT = /* glsl */ `
  uniform float uTime;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    float r = length(vUv);
    if (r >= 1.0) discard;

    float ang = atan(vUv.y, vUv.x);
    float t = uTime * 0.06;

    // Seamless circular angular coords (zero seam at -PI / +PI!)
    vec2 angDir = vec2(cos(ang), sin(ang));
    float streamA = noise2D(angDir * 3.8 + vec2(t, -t * 0.4));
    float streamB = noise2D(angDir * 8.5 + vec2(-t * 0.7, t * 0.9) + r * 1.4);
    float fineRays = noise2D(angDir * 17.0 + vec2(t * 0.3, -t * 0.5));

    // Equatorial helmet streamers stronger than polar plumes (like real solar eclipses!)
    float eqWeight = 0.58 + 0.42 * pow(abs(angDir.x), 1.6);
    float streamers = (0.42 + streamA * 0.55 + streamB * 0.38 + fineRays * 0.22) * eqWeight;

    // Soft exponential radial falloff reaching 0 strictly before quad boundary
    float edgeFade = smoothstep(1.0, 0.28, r);
    float innerGlow = exp(-r * 6.2) * 1.35;
    float midCorona = exp(-r * 3.3) * streamers * 0.85;
    float outerVeil = exp(-r * 1.9) * (0.28 + streamA * 0.24) * 0.42;

    // Subtle delicate optical diffraction cross-spikes (cinematic space telescope look)
    float spikeH = exp(-abs(vUv.y) * 58.0) * exp(-abs(vUv.x) * 3.4) * 0.26;
    float spikeV = exp(-abs(vUv.x) * 58.0) * exp(-abs(vUv.y) * 4.2) * 0.16;

    vec3 cWhite = vec3(1.0, 0.96, 0.86);
    vec3 cAmber = vec3(1.0, 0.68, 0.26);
    vec3 cDeep = vec3(0.95, 0.34, 0.08);
    vec3 col = cWhite * innerGlow + mix(cDeep, cAmber, exp(-r * 2.2)) * midCorona + cAmber * outerVeil + vec3(1.0, 0.90, 0.72) * (spikeH + spikeV);
    col *= edgeFade;

    float alpha = clamp((innerGlow + midCorona + outerVeil + spikeH + spikeV) * edgeFade, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Subtle volumetric sunlight shafts radiating from the distant Sun toward Earth. */
export const SUN_BEAM_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const SUN_BEAM_FRAGMENT = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    // vUv.y: 1.0 at Sun end -> 0.0 toward Earth end
    // vUv.x: 0.0..1.0 across width
    float along = clamp(vUv.y, 0.0, 1.0);
    float across = abs(vUv.x - 0.5) * 2.0;

    float radialFalloff = pow(max(0.0, 1.0 - across), 2.4);
    float distFade = smoothstep(0.0, 0.35, along) * smoothstep(1.0, 0.78, along);
    float shimmer = 0.78 + 0.22 * sin(vUv.x * 26.0 + uTime * 0.35) * cos(vUv.x * 13.0 - uTime * 0.22);

    float intensity = radialFalloff * distFade * shimmer * 0.14;
    vec3 col = mix(vec3(0.82, 0.90, 1.0), vec3(1.0, 0.86, 0.58), along);
    gl_FragColor = vec4(col * intensity, intensity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const MOON_SURFACE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/** Physically inspired lunar regolith shader: Lommel-Seeliger-like shading, sharp crater terminator & soft Earthshine. */
export const MOON_SURFACE_FRAGMENT = /* glsl */ `
  uniform sampler2D uMoonMap;
  uniform vec3 uSunDir;
  uniform vec3 uEarthDir;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vec3 Nbase = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 E = normalize(uEarthDir);

    vec3 albedo = texture2D(uMoonMap, vUv).rgb;

    // Subtle micro-crater relief computed from albedo luminance gradient (no external bump needed)
    float tx = 1.0 / 1024.0;
    float ty = 1.0 / 512.0;
    float lumL = dot(texture2D(uMoonMap, vec2(fract(vUv.x - tx), vUv.y)).rgb, vec3(0.333));
    float lumR = dot(texture2D(uMoonMap, vec2(fract(vUv.x + tx), vUv.y)).rgb, vec3(0.333));
    float lumD = dot(texture2D(uMoonMap, vec2(vUv.x, clamp(vUv.y - ty, 0.0, 1.0))).rgb, vec3(0.333));
    float lumU = dot(texture2D(uMoonMap, vec2(vUv.x, clamp(vUv.y + ty, 0.0, 1.0))).rgb, vec3(0.333));

    vec3 rawT = cross(vec3(0.0, 1.0, 0.0), Nbase);
    float lenT = length(rawT);
    vec3 N = Nbase;
    if (lenT > 0.002) {
      vec3 T = rawT / lenT;
      vec3 B = normalize(cross(Nbase, T));
      N = normalize(Nbase - T * ((lumR - lumL) * 2.2) - B * ((lumU - lumD) * 2.2));
    }

    // Crisp authentic sunlight terminator (dusty regolith has very little atmosphere!)
    float ndl = dot(N, L);
    float ndlBase = dot(Nbase, L);
    float sunLit = smoothstep(-0.04, 0.06, ndlBase) * (0.28 + 0.92 * pow(max(0.0, ndl), 0.72));
    vec3 sunColor = albedo * vec3(1.04, 1.01, 0.96) * sunLit * 1.18;

    // Faint blue Earthshine illuminating the dark lunar hemisphere
    float earthFacing = max(0.0, dot(Nbase, E));
    vec3 earthShine = albedo * vec3(0.14, 0.24, 0.44) * (0.14 + 0.22 * earthFacing);

    // Subtle dusty contrast (deep basaltic maria vs bright highlands)
    vec3 col = sunColor + earthShine;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
