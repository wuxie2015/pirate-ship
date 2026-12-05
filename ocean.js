import * as THREE from 'three';

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uWaveScale;
  varying vec3 vWorldPos;
  varying float vWaveHeight;

  float waveHeight(vec2 p, float t) {
    float h = 0.0;
    h += sin(p.x * 0.24 + t * 1.15 + p.y * 0.12) * 0.14;
    h += sin(p.x * -0.17 + p.y * 0.31 + t * 0.92) * 0.10;
    h += sin(p.x * 0.52 - p.y * 0.43 + t * 1.65) * 0.045;
    h += cos(p.x * 0.85 + p.y * 0.72 - t * 2.1) * 0.02;
    return h * uWaveScale;
  }

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    // Dampen waves slightly right at the hull for cleaner waterline contact
    vec2 hullUV = vec2(worldPos.x / 6.8, worldPos.z / 2.9);
    float hullDist = length(hullUV);
    float damp = smoothstep(0.6, 1.5, hullDist) * 0.55 + 0.45;
    float h = waveHeight(worldPos.xz, uTime) * damp;
    worldPos.y += h;
    vWorldPos = worldPos.xyz;
    vWaveHeight = h;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uWaveScale;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uSkyColor;
  uniform vec3 uHorizonColor;
  uniform float uFogDensity;

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  // Procedural multi-octave capillary ripple normal
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = rot * p * 2.03;
      a *= 0.5;
    }
    return v;
  }

  float evalHeight(vec2 p, float t) {
    float h = 0.0;
    h += sin(p.x * 0.24 + t * 1.15 + p.y * 0.12) * 0.14;
    h += sin(p.x * -0.17 + p.y * 0.31 + t * 0.92) * 0.10;
    h += sin(p.x * 0.52 - p.y * 0.43 + t * 1.65) * 0.045;
    h += fbm(p * 0.38 + vec2(t * 0.35, -t * 0.22)) * 0.11;
    h += fbm(p * 1.45 - vec2(t * 0.72, t * 0.48)) * 0.032;
    return h * uWaveScale;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float eps = 0.18;
    float hC = evalHeight(p, uTime);
    float hX = evalHeight(p + vec2(eps, 0.0), uTime);
    float hZ = evalHeight(p + vec2(0.0, eps), uTime);
    vec3 N = normalize(vec3(hC - hX, eps * 1.35, hC - hZ));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Schlick Fresnel
    float NoV = max(dot(N, V), 0.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 4.6);

    // Water body + subsurface scatter near wave crests
    float crest = clamp((vWaveHeight + 0.16) * 2.2, 0.0, 1.0);
    vec3 waterBody = mix(uDeepColor, uShallowColor, crest * 0.55 + 0.15);

    // Sky reflection
    vec3 R = reflect(-V, N);
    float reflElev = clamp(R.y * 0.8 + 0.2, 0.0, 1.0);
    vec3 skyRefl = mix(uHorizonColor, uSkyColor, pow(reflElev, 0.7));

    // Crisp sun specular glitter + broader sheen
    vec3 H = normalize(L + V);
    float specBroad = pow(max(dot(N, H), 0.0), 48.0) * 0.35;
    float specSharp = pow(max(dot(N, H), 0.0), 340.0) * 2.4;
    vec3 specular = uSunColor * (specBroad + specSharp);

    vec3 color = mix(waterBody, skyRefl, clamp(fresnel * 0.92, 0.0, 0.95)) + specular;

    // Hull waterline foam ring + trailing wake
    vec2 hullNorm = vec2((p.x - 0.1) / 6.35, p.y / 2.38);
    float hullR = length(hullNorm);
    float foamNoise = fbm(p * 1.35 + vec2(-uTime * 0.8, uTime * 0.25));

    // Tight waterline foam collar
    float collar = smoothstep(1.22, 0.96, hullR) * smoothstep(0.62, 0.95, hullR);
    collar *= smoothstep(0.32, 0.68, foamNoise + 0.25);

    // Soft wake ripples radiating out from hull & stern
    float wakeWave = sin((hullR - 1.0) * 14.0 - uTime * 3.0) * 0.5 + 0.5;
    float wakeBand = smoothstep(2.4, 1.02, hullR) * smoothstep(0.95, 1.12, hullR);
    float sternBias = smoothstep(2.0, -7.5, p.x) * 0.55 + 0.45;
    float wake = wakeBand * wakeWave * smoothstep(0.42, 0.75, foamNoise) * sternBias * 0.42;

    // Subtle open-ocean whitecap foam on highest wave peaks
    float whitecap = smoothstep(0.19, 0.32, hC) * smoothstep(0.54, 0.78, foamNoise) * 0.26;

    float totalFoam = clamp(collar * 0.78 + wake + whitecap, 0.0, 0.88);
    vec3 foamColor = mix(uHorizonColor, vec3(0.95, 0.96, 0.98), 0.65);
    color = mix(color, foamColor, totalFoam);

    // Horizon distance fog blend
    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 1.8));
    color = mix(color, uHorizonColor, clamp(fogFactor, 0.0, 1.0));

    // Smooth circular edge fade at far horizon
    float edgeFade = smoothstep(145.0, 95.0, length(p));
    gl_FragColor = vec4(color, edgeFade);
  }
`;

export function createOcean() {
  const geometry = new THREE.PlaneGeometry(300, 300, 160, 160);
  geometry.rotateX(-Math.PI / 2);

  const uniforms = {
    uTime: { value: 0 },
    uWaveScale: { value: 1.0 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.3, 0.6).normalize() },
    uSunColor: { value: new THREE.Color(0xffcfa0) },
    uDeepColor: { value: new THREE.Color(0x061b29) },
    uShallowColor: { value: new THREE.Color(0x114458) },
    uSkyColor: { value: new THREE.Color(0x284366) },
    uHorizonColor: { value: new THREE.Color(0x524b5c) },
    uFogDensity: { value: 0.0085 },
  };

  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthWrite: true,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = -0.58;
  mesh.receiveShadow = true;

  return { mesh, uniforms };
}
