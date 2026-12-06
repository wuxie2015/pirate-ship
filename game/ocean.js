import * as THREE from 'three';

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uScrollZ;

  varying vec3 vWorldPos;
  varying vec3 vGeomNormal;
  varying float vCrest;
  varying vec2 vWorldScroll;

  // Gerstner wave helper: returns vec3(dx, dy, dz) and accumulates tangent/binormal
  void addGerstner(
    vec2 p,
    vec2 dir,
    float steepness,
    float wavelength,
    float speed,
    float t,
    inout vec3 disp,
    inout vec3 tangent,
    inout vec3 binormal
  ) {
    float k = 6.2831853 / wavelength;
    float c = sqrt(9.8 / k) * speed;
    vec2 d = normalize(dir);
    float f = k * (dot(d, p) - c * t);
    float a = steepness / k;

    float sinF = sin(f);
    float cosF = cos(f);

    disp.x += d.x * (a * cosF);
    disp.y += a * sinF;
    disp.z += d.y * (a * cosF);

    float wa = k * a;
    tangent += vec3(
      -d.x * d.x * (wa * sinF),
      d.x * (wa * cosF),
      -d.x * d.y * (wa * sinF)
    );
    binormal += vec3(
      -d.x * d.y * (wa * sinF),
      d.y * (wa * cosF),
      -d.y * d.y * (wa * sinF)
    );
  }

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec2 worldScroll = vec2(wp.x, wp.z - uScrollZ);

    // Attenuate vertical displacement slightly near far horizon for clean skyline
    float camDist = length(wp.xz - vec2(0.0, 14.0));
    float farAtten = 1.0 - smoothstep(140.0, 320.0, camDist) * 0.65;

    vec3 disp = vec3(0.0);
    vec3 tangent = vec3(1.0, 0.0, 0.0);
    vec3 binormal = vec3(0.0, 0.0, 1.0);

    addGerstner(worldScroll, vec2(0.75, 0.66), 0.16 * farAtten, 34.0, 1.05, uTime, disp, tangent, binormal);
    addGerstner(worldScroll, vec2(-0.52, 0.85), 0.13 * farAtten, 21.0, 1.15, uTime, disp, tangent, binormal);
    addGerstner(worldScroll, vec2(0.92, -0.38), 0.09 * farAtten, 13.5, 1.25, uTime, disp, tangent, binormal);
    addGerstner(worldScroll, vec2(-0.34, -0.94), 0.06 * farAtten, 8.2, 1.35, uTime, disp, tangent, binormal);

    wp.xyz += disp;
    vWorldPos = wp.xyz;
    vGeomNormal = normalize(cross(binormal, tangent));
    vCrest = clamp((disp.y + 0.72) * 0.68, 0.0, 1.0);
    vWorldScroll = worldScroll + disp.xz;

    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uScrollZ;
  uniform float uShipX;
  uniform float uShipSpeed;
  uniform float uBoost;
  uniform float uLightning;
  uniform vec3 uSunDir;
  uniform sampler2D uNormalMap;
  uniform sampler2D uFoamMap;

  varying vec3 vWorldPos;
  varying vec3 vGeomNormal;
  varying float vCrest;
  varying vec2 vWorldScroll;

  // GGX normal distribution for crisp dancing sun glints without blown-out white strips
  float ggxD(float NoH, float roughness) {
    float a = roughness * roughness;
    float a2 = a * a;
    float d = (NoH * NoH) * (a2 - 1.0) + 1.0;
    return a2 / max(3.14159265 * d * d, 0.0001);
  }

  vec3 sampleRippleNormal(vec2 uv) {
    vec3 n = texture2D(uNormalMap, uv).rgb * 2.0 - 1.0;
    return vec3(n.x, n.z, n.y);
  }

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    float dist = length(cameraPosition - vWorldPos);

    // Dual-scale scrolling capillary normal maps + distance anti-aliasing attenuation
    vec2 p = vWorldScroll;
    vec2 uv1 = p * 0.036 + vec2(uTime * 0.022, -uTime * 0.031);
    vec2 uv2 = p * 0.095 + vec2(-uTime * 0.044, uTime * 0.036);
    vec2 uv3 = p * 0.21 + vec2(uTime * 0.068, uTime * 0.052);

    vec3 n1 = sampleRippleNormal(uv1);
    vec3 n2 = sampleRippleNormal(uv2);
    vec3 n3 = sampleRippleNormal(uv3);

    float nearDetail = 1.0 - smoothstep(25.0, 180.0, dist);
    float microDetail = 1.0 - smoothstep(10.0, 85.0, dist);

    vec3 detailN = vec3(
      n1.x * 0.48 + n2.x * 0.34 * nearDetail + n3.x * 0.18 * microDetail,
      1.0,
      n1.z * 0.48 + n2.z * 0.34 * nearDetail + n3.z * 0.18 * microDetail
    );

    // Blend geometric Gerstner normal with multi-scale capillary ripples
    vec3 N = normalize(vGeomNormal + vec3(detailN.x, 0.0, detailN.z) * 0.52);

    // Schlick Fresnel (water IOR ~ 1.333 => F0 = 0.02)
    float NoV = max(dot(N, V), 0.001);
    float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 4.8);

    // Deep maritime absorption + backlit emerald-jade subsurface scattering on wave crests
    vec3 deepWater = vec3(0.012, 0.052, 0.092);
    vec3 midWater = vec3(0.022, 0.135, 0.185);
    vec3 sssEmerald = vec3(0.055, 0.42, 0.41);

    float sssForward = pow(max(dot(V, normalize(-L + N * 0.55)), 0.0), 3.6);
    float sssFactor = clamp(vCrest * 0.42 + sssForward * vCrest * 0.78, 0.0, 1.0);
    vec3 waterBody = mix(deepWater, midWater, vCrest * 0.55);
    waterBody = mix(waterBody, sssEmerald, sssFactor * 0.65);

    // Cloud-aware storm-sunset sky reflection
    vec3 R = reflect(-V, N);
    float rElev = clamp(R.y, 0.0, 1.0);
    float rSun = max(dot(normalize(R), L), 0.0);
    vec3 reflHorizon = vec3(0.38, 0.28, 0.24);
    vec3 reflZenith = vec3(0.065, 0.115, 0.20);
    vec3 skyRefl = mix(reflHorizon, reflZenith, pow(rElev, 0.52));

    // Reflect dramatic storm cloud bands & golden cloud-edge lighting
    float cloudBand = texture2D(uFoamMap, R.xz / (rElev + 0.35) * 0.18 + vec2(uTime * 0.006, 0.0)).r;
    skyRefl = mix(skyRefl, vec3(0.06, 0.085, 0.13), smoothstep(0.32, 0.76, cloudBand) * 0.45);
    skyRefl += vec3(1.0, 0.60, 0.26) * pow(rSun, 6.0) * 0.52;
    skyRefl += vec3(1.0, 0.84, 0.56) * pow(rSun, 36.0) * 0.45;

    // Physically based GGX sun sparkle (two roughness lobes: crisp glints + subtle sheen)
    vec3 H = normalize(L + V);
    float NoH = max(dot(N, H), 0.0);
    float NoL = max(dot(N, L), 0.0);
    float specSharp = ggxD(NoH, 0.055) * 0.042 * (0.35 + 0.65 * NoL);
    float specSheen = ggxD(NoH, 0.24) * 0.065 * NoL;
    vec3 sunSpec = vec3(1.0, 0.78, 0.48) * min(specSharp + specSheen, 2.2);

    vec3 col = mix(waterBody, skyRefl, clamp(fresnel * 0.9, 0.0, 0.94)) + sunSpec;

    // Cellular lacy sea-foam textures (dual-scale scrolling)
    float foamA = texture2D(uFoamMap, p * 0.14 + vec2(uTime * 0.03, -uTime * 0.045)).r;
    float foamB = texture2D(uFoamMap, p * 0.31 + vec2(-uTime * 0.05, uTime * 0.035)).r;
    float lacyFoam = clamp(foamA * 0.65 + foamB * 0.52, 0.0, 1.0);

    // Open-ocean whitecaps on sharp Gerstner wave crests
    float steepness = 1.0 - clamp(vGeomNormal.y, 0.0, 1.0);
    float whitecapMask = smoothstep(0.62, 0.96, vCrest * 0.75 + steepness * 2.2);
    float whitecap = smoothstep(0.36, 0.76, lacyFoam) * whitecapMask * 0.68;

    // --- Detailed Ship Kelvin V-Wake, Aerated Stern Boil & Bow Wave Collar ---
    float dx = abs(vWorldPos.x - uShipX);
    float dz = vWorldPos.z; // Ship is at z = 0; positive dz is trailing behind stern

    // Scrolling wake UV so foam visibly streams backward behind the ship
    vec2 wakeUV1 = vec2((vWorldPos.x - uShipX) * 0.26, (dz - uScrollZ * 0.65) * 0.18);
    vec2 wakeUV2 = vec2((vWorldPos.x - uShipX) * 0.55, (dz - uScrollZ * 0.85) * 0.38);
    float wakeFoam = texture2D(uFoamMap, wakeUV1).r * 0.65 + texture2D(uFoamMap, wakeUV2).r * 0.55;

    float wakeLen = 34.0 + uBoost * 12.0;
    float wakeFade = smoothstep(-2.8, 0.8, dz) * smoothstep(wakeLen, 1.8, dz);

    // Diverging Kelvin V-arm wave ridges (19.5° half-angle approx)
    float armX = 1.1 + max(0.0, dz) * 0.24;
    float vDist = abs(dx - armX);
    float vArmRidge = smoothstep(1.35 + dz * 0.035, 0.0, vDist) * wakeFade;
    float vArmFoam = vArmRidge * smoothstep(0.28, 0.78, wakeFoam + 0.12);

    // Secondary inner divergent wavelets
    float innerArm = smoothstep(0.95, 0.0, abs(dx - armX * 0.62)) * wakeFade * 0.55;

    // Turbulent aerated turquoise-white stern boil right behind the rudder
    float sternBoil = smoothstep(1.65 + dz * 0.05, 0.0, dx)
      * smoothstep(-1.0, 1.4, dz)
      * smoothstep(22.0, 2.2, dz);
    float aeratedTint = sternBoil * 0.55;

    // Crisp bow wave collar breaking on either side of the prow (z ~ -2.6)
    float bowDist = length(vec2(dx * 0.88, (dz + 2.55) * 0.58));
    float bowCollar = smoothstep(2.2, 0.45, bowDist) * smoothstep(0.25, 0.72, wakeFoam + 0.18);

    // Aerated emerald-cyan underwater bubble glow inside the wake before surface foam
    vec3 aeratedWater = mix(vec3(0.09, 0.46, 0.52), vec3(0.22, 0.68, 0.66), uBoost * 0.5);
    col = mix(col, aeratedWater, clamp(aeratedTint * (0.75 + uBoost * 0.25), 0.0, 0.65));

    float totalWakeFoam = clamp(
      (vArmFoam * 0.92 + innerArm * smoothstep(0.35, 0.8, wakeFoam) + sternBoil * smoothstep(0.32, 0.78, wakeFoam) * 0.82 + bowCollar * 0.85)
      * (0.82 + uBoost * 0.35),
      0.0,
      0.95
    );

    // Sun-tinted realistic sea-foam (warm golden-cream highlights, cool slate shadows)
    vec3 foamLit = mix(vec3(0.72, 0.82, 0.88), vec3(1.0, 0.93, 0.84), 0.45 + 0.45 * NoL);
    vec3 boostFoam = mix(foamLit, vec3(1.0, 0.91, 0.66), uBoost * 0.65);

    col = mix(col, foamLit, whitecap);
    col = mix(col, boostFoam, totalWakeFoam);

    // Storm lightning illumination on ocean surface
    col += vec3(0.26, 0.38, 0.58) * uLightning * (0.28 + fresnel * 0.72);

    // Seamless atmospheric horizon mist matching sky dome scattering
    float fogFactor = 1.0 - exp(-pow(dist * 0.0044, 1.72));
    float viewSun = max(dot(-V, L), 0.0);
    vec3 fogCol = mix(vec3(0.095, 0.145, 0.21), vec3(0.36, 0.26, 0.22), pow(viewSun, 2.6));
    col = mix(col, fogCol + vec3(0.20, 0.28, 0.40) * uLightning, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createStormOcean(materials, sunDir) {
  const uniforms = {
    uTime: { value: 0 },
    uScrollZ: { value: 0 },
    uShipX: { value: 0 },
    uShipSpeed: { value: 30 },
    uBoost: { value: 0 },
    uLightning: { value: 0 },
    uSunDir: { value: sunDir.clone() },
    uNormalMap: { value: materials.oceanNormalMap },
    uFoamMap: { value: materials.cellularFoamMap },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
  });

  // High-resolution ocean plane for smooth Gerstner crests
  const geometry = new THREE.PlaneGeometry(520, 540, 144, 144);
  geometry.rotateX(-Math.PI / 2);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(0, -0.38, -175);
  mesh.receiveShadow = true;

  return { mesh, uniforms };
}
