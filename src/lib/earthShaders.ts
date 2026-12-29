// src/lib/earthShaders.ts
// Physically inspired GLSL shaders for ultra-realistic, patch-free 3D globe rendering:
// 1. Earth surface: 4K snow-patch-free summer Blue Marble day, crisp pinpoint night lights,
//    multi-scale 4K terrain relief normals, shoreline turquoise shelf depth grading,
//    silky glare-free ocean reflection, soft highlight rolloff (no clipped white patches),
//    optional polar-faded wispy cloud shadows, and crisp cobalt Rayleigh limb scatter.
// 2. Optional satellite clouds: wispy translucent high-altitude clouds with polar artifact fade.
// 3. Tight orbital Rayleigh atmosphere halo (royal azure, zero milky white ring).

export const EARTH_SURFACE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vLocalNormal;

  void main() {
    vUv = uv;
    vLocalNormal = normalize(normal);
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

export const EARTH_SURFACE_FRAGMENT = /* glsl */ `
  uniform sampler2D uDayMap;
  uniform sampler2D uNightMap;
  uniform sampler2D uBumpMap;
  uniform sampler2D uWaterMap;
  uniform sampler2D uCloudsMap;
  uniform vec3 uSunDir;
  uniform float uCloudOffset;
  uniform float uCloudOpacity;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vLocalNormal;

  void main() {
    vec3 Nbase = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    vec3 dayCol = texture2D(uDayMap, vUv).rgb;
    vec3 nightCol = texture2D(uNightMap, vUv).rgb;
    float waterRaw = texture2D(uWaterMap, vUv).r;
    float waterMask = smoothstep(0.22, 0.78, waterRaw);

    float tx = 1.0 / 2048.0;
    float ty = 1.0 / 1024.0;

    float reliefElev = texture2D(uBumpMap, vUv).r;
    float hR = texture2D(uBumpMap, vec2(fract(vUv.x + tx), vUv.y)).r;
    float hU = texture2D(uBumpMap, vec2(vUv.x, clamp(vUv.y + ty, 0.0, 1.0))).r;

    float gradX = (hR - reliefElev) * 1.35;
    float gradY = (hU - reliefElev) * 1.35;

    vec3 upAxis = vec3(0.0, 1.0, 0.0);
    vec3 rawT = cross(upAxis, Nbase);
    float lenT = length(rawT);
    vec3 N = Nbase;
    if (lenT > 0.002) {
      vec3 T = rawT / lenT;
      vec3 B = normalize(cross(Nbase, T));
      float landScale = (1.0 - waterMask * 0.92) * 3.8;
      N = normalize(Nbase - T * (gradX * landScale) - B * (gradY * landScale));
    }

    vec3 oceanColor = vec3(0.010, 0.052, 0.160);
    if (waterRaw > 0.14) {
      float wN = texture2D(uWaterMap, vec2(vUv.x, clamp(vUv.y + 0.0045, 0.0, 1.0))).r;
      float wS = texture2D(uWaterMap, vec2(vUv.x, clamp(vUv.y - 0.0045, 0.0, 1.0))).r;
      float wE = texture2D(uWaterMap, vec2(fract(vUv.x + 0.0025), vUv.y)).r;
      float wW = texture2D(uWaterMap, vec2(fract(vUv.x - 0.0025), vUv.y)).r;
      float nearLand = 1.0 - clamp((wN + wS + wE + wW) * 0.25, 0.0, 1.0);
      float shallowFactor = clamp(nearLand * 0.75, 0.0, 1.0);

      float absLat = abs(vLocalNormal.y);
      vec3 abyssOcean = mix(vec3(0.007, 0.042, 0.145), vec3(0.010, 0.056, 0.165), smoothstep(0.0, 0.65, absLat));
      vec3 midOcean = vec3(0.015, 0.088, 0.245);
      vec3 shallowTurquoise = vec3(0.032, 0.235, 0.365);
      oceanColor = mix(abyssOcean, midOcean, smoothstep(0.0, 0.55, shallowFactor) * 0.65);
      oceanColor = mix(oceanColor, shallowTurquoise, smoothstep(0.08, 0.72, shallowFactor) * 0.58);
      oceanColor = mix(oceanColor, dayCol * vec3(0.65, 0.85, 1.08), 0.16);
    }

    float lum = dot(dayCol, vec3(0.299, 0.587, 0.114));
    vec3 satLand = mix(vec3(lum), dayCol, 1.18);
    float iceMask = smoothstep(0.42, 0.82, lum);
    vec3 naturalIce = mix(dayCol, vec3(0.50, 0.58, 0.68), 0.18) * 0.72;
    vec3 landColor = mix(satLand * vec3(1.02, 1.01, 0.94), naturalIce, iceMask * 0.78);
    landColor = landColor / (vec3(1.0) + landColor * 0.42) * 1.24;
    landColor *= mix(0.94, 1.06, clamp(reliefElev * 1.2, 0.0, 1.0));

    vec3 albedo = mix(landColor, oceanColor, waterMask);

    float polarFade = smoothstep(0.0, 0.14, min(vUv.y, 1.0 - vUv.y));
    float shadowOffset = 0.0022;
    float cloudShadowU = fract(vUv.x - uCloudOffset - L.x * shadowOffset);
    float cloudShadowV = clamp(vUv.y - L.y * shadowOffset * 0.5, 0.0, 1.0);
    float cSample = texture2D(uCloudsMap, vec2(cloudShadowU, cloudShadowV)).r;
    float cloudShadow = smoothstep(0.32, 0.92, cSample) * uCloudOpacity * polarFade;

    float ndlBase = dot(Nbase, L);
    float ndlBump = dot(N, L);
    float ndotv = clamp(dot(Nbase, V), 0.0, 1.0);

    vec3 H = normalize(L + V);
    float ndh = max(0.0, dot(Nbase, H));
    float specSun = pow(ndh, 110.0) * 0.18 + pow(ndh, 18.0) * 0.045;
    float fresnel = pow(max(0.0, 1.0 - ndotv), 4.2);
    vec3 skyReflect = vec3(0.08, 0.28, 0.62) * fresnel * 0.36;

    // Authentic continuous physical day/night terminator based on exact Sun vector
    float dayMask = smoothstep(-0.12, 0.18, ndlBase);
    float twilightBand = smoothstep(-0.20, 0.0, ndlBase) * (1.0 - smoothstep(0.0, 0.20, ndlBase));

    float cityPeak = max(0.0, (nightCol.r * 0.52 + nightCol.g * 0.42 + nightCol.b * 0.06) - max(0.0, nightCol.b - nightCol.r) * 1.15);
    float cityMask = smoothstep(0.08, 0.36, cityPeak);
    vec3 cleanCityGlow = mix(vec3(1.0, 0.66, 0.28), vec3(1.0, 0.90, 0.64), cityMask) * cityPeak * (1.8 + 2.8 * cityMask);

    // Daylit hemisphere
    float diff = max(0.24, clamp(ndlBump * 0.78 + 0.32, 0.0, 1.02));
    float shadowFactor = 1.0 - cloudShadow * 0.22;
    vec3 sunLight = vec3(1.02, 0.99, 0.95);
    vec3 ambientFill = vec3(0.05, 0.09, 0.16);
    vec3 daySide = albedo * (ambientFill + sunLight * diff * shadowFactor);
    daySide += waterMask * (vec3(0.68, 0.84, 1.0) * specSun * shadowFactor * smoothstep(-0.05, 0.35, ndlBase) + skyReflect);
    daySide += vec3(0.92, 0.42, 0.16) * twilightBand * albedo * 0.75;

    // Night hemisphere with warm city lights
    vec3 nightSide = albedo * vec3(0.04, 0.07, 0.14) * 0.6 + cleanCityGlow * (1.0 - cloudShadow * 0.35);

    vec3 col = mix(nightSide, daySide, dayMask);

    // Subtle atmospheric Rayleigh scattering rim halo
    float limb = pow(max(0.0, 1.0 - ndotv), 3.6);
    vec3 limbCol = mix(vec3(0.04, 0.14, 0.42), vec3(0.18, 0.50, 0.95), dayMask);
    limbCol = mix(limbCol, vec3(0.94, 0.48, 0.20), twilightBand * 0.80);
    col += limbCol * limb * (0.16 + 0.38 * dayMask + 0.20 * twilightBand);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const EARTH_CLOUDS_VERTEX = /* glsl */ `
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

export const EARTH_CLOUDS_FRAGMENT = /* glsl */ `
  uniform sampler2D uCloudsMap;
  uniform vec3 uSunDir;
  uniform float uOpacity;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);

    float polarFade = smoothstep(0.0, 0.16, min(vUv.y, 1.0 - vUv.y));
    float raw = texture2D(uCloudsMap, vUv).r;
    float alpha = smoothstep(0.32, 0.96, raw) * uOpacity * polarFade;
    if (alpha < 0.01) discard;

    float ndl = dot(N, L);
    float day = smoothstep(-0.18, 0.28, ndl);
    float twi = smoothstep(-0.26, 0.0, ndl) * (1.0 - smoothstep(0.0, 0.22, ndl));
    vec3 dayCol = vec3(0.86, 0.90, 0.96) * (0.40 + 0.58 * max(0.0, ndl));
    vec3 nightCol = vec3(0.02, 0.05, 0.12);
    vec3 col = mix(nightCol, dayCol, day) + vec3(0.86, 0.44, 0.20) * twi * 0.40;
    alpha *= mix(0.15, 1.0, day);

    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    alpha *= smoothstep(0.0, 0.18, ndotv) * 0.90 + 0.10;

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const EARTH_OUTER_ATMO_VERTEX = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const EARTH_OUTER_ATMO_FRAGMENT = /* glsl */ `
  uniform vec3 uSunDir;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    float viewDot = clamp(0.62 - dot(N, V), 0.0, 1.0);
    float glow = pow(max(0.0001, viewDot), 4.6);
    float sunFactor = smoothstep(-0.30, 0.45, dot(N, L));
    float twilight = smoothstep(-0.32, 0.0, dot(N, L)) * (1.0 - smoothstep(0.0, 0.28, dot(N, L)));

    vec3 blueDay = mix(vec3(0.08, 0.32, 0.88), vec3(0.30, 0.64, 0.98), glow);
    vec3 nightBlue = vec3(0.04, 0.14, 0.42);
    vec3 col = mix(nightBlue, blueDay, sunFactor);
    col = mix(col, vec3(0.95, 0.50, 0.20), twilight * 0.60);
    float strength = glow * (0.20 + 0.78 * sunFactor + 0.26 * twilight);

    gl_FragColor = vec4(col * strength, clamp(strength * 0.88, 0.0, 0.85));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
