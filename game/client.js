import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  config,
  courseOffset,
  setup as setupLogic,
  applyAction,
} from './logic.js';

// Local 3D Pirate Ship GLB model
const PIRATE_SHIP_GLB_URL = '../Pirate_Ship.glb';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const elVelocity = $('velocity');
const elGates = $('gates');
const elCondition = $('condition');
const elTime = $('time');
const elProgress = $('progress');
const elJumpStatus = $('jump-status');
const elMessage = $('message');
const elBoostBadge = $('boost-badge');
const elMenu = $('menu');
const elHeading = $('heading');
const elDesc = $('description');
const elStart = $('start');
const elRestart = $('restart');
const elPause = $('pause');
const elSound = $('sound');

// UI / App state
let uiState = 'title';
let gameState = setupLogic({ tick: 0 }, ['player-1']);
let tickAccum = 0;
let lastTime = performance.now();
let clockSec = 0;
let shake = 0;
let lightningFlash = 0;
let nextLightning = 5.0;
let noteUntil = 0;
let lastEventId = 0;
let muted = true;
let audioCtx = null;
let wasAirborne = false;

const keys = new Set();
const pointer = { down: false, id: null, nx: 0 };

// --- Procedural Web Audio SFX ---
function wakeAudio() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
}

function playTone(freq = 440, dur = 0.14, type = 'sine', vol = 0.05, endFreq = freq * 0.65) {
  if (muted || !audioCtx || audioCtx.state !== 'running') return;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  const now = audioCtx.currentTime;
  o.type = type;
  o.frequency.setValueAtTime(freq, now);
  o.frequency.exponentialRampToValueAtTime(Math.max(35, endFreq), now + dur);
  g.gain.setValueAtTime(vol, now);
  g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  o.connect(g);
  g.connect(audioCtx.destination);
  o.onended = () => {
    o.disconnect();
    g.disconnect();
  };
  o.start(now);
  o.stop(now + dur + 0.02);
}

function showNotice(text, seconds = 1.6, toneClass = '') {
  elMessage.textContent = text;
  elMessage.className = 'flash-note show' + (toneClass ? ' ' + toneClass : '');
  noteUntil = clockSec + seconds;
}

// --- Deterministic Hash for Sculpted Procedural Geometry ---
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function fbm3(x, y, z) {
  let v = 0;
  let a = 0.5;
  for (let i = 0; i < 3; i++) {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = x - ix, fy = y - iy, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const uz = fz * fz * (3 - 2 * fz);
    const n000 = hash3(ix, iy, iz), n100 = hash3(ix + 1, iy, iz);
    const n010 = hash3(ix, iy + 1, iz), n110 = hash3(ix + 1, iy + 1, iz);
    const n001 = hash3(ix, iy, iz + 1), n101 = hash3(ix + 1, iy, iz + 1);
    const n011 = hash3(ix, iy + 1, iz + 1), n111 = hash3(ix + 1, iy + 1, iz + 1);
    const nx00 = n000 + (n100 - n000) * ux;
    const nx10 = n010 + (n110 - n010) * ux;
    const nx01 = n001 + (n101 - n001) * ux;
    const nx11 = n011 + (n111 - n011) * ux;
    const nxy0 = nx00 + (nx10 - nx00) * uy;
    const nxy1 = nx01 + (nx11 - nx01) * uy;
    v += a * (nxy0 + (nxy1 - nxy0) * uz);
    x *= 2.05; y *= 2.05; z *= 2.05;
    a *= 0.5;
  }
  return v;
}

// --- High-Fidelity Three.js Renderer ---
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x1b2938, 0.0046);

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / Math.max(1, window.innerHeight),
  0.2,
  600
);
camera.position.set(0, 7.2, 15.5);

// --- Cinematic Storm-Sunset Sky Dome (Custom GLSL) ---
const SUN_DIR = new THREE.Vector3(0.22, 0.16, -0.96).normalize();

const skyUniforms = {
  uTime: { value: 0 },
  uSunDir: { value: SUN_DIR.clone() },
  uLightning: { value: 0 },
};

const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  uniforms: skyUniforms,
  vertexShader: /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform vec3 uSunDir;
    uniform float uLightning;
    varying vec3 vDir;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
                 mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.0, a = 0.5;
      mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
      for (int i = 0; i < 5; i++) {
        v += a * noise(p);
        p = rot * p * 2.04;
        a *= 0.5;
      }
      return v;
    }

    void main() {
      vec3 d = normalize(vDir);
      float elev = clamp(d.y, 0.0, 1.0);

      // Rich storm-sunset sky gradient: deep indigo zenith -> slate storm blue -> warm amber horizon
      vec3 zenith = vec3(0.055, 0.095, 0.175);
      vec3 midSky = vec3(0.145, 0.225, 0.325);
      vec3 horizon = vec3(0.46, 0.36, 0.31);
      vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.24, elev));
      col = mix(col, zenith, smoothstep(0.18, 0.72, elev));

      // Warm golden-amber sunset break behind the archipelago
      float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
      col += vec3(1.0, 0.58, 0.26) * pow(sunAmt, 5.0) * 0.55;
      col += vec3(1.0, 0.84, 0.58) * pow(sunAmt, 42.0) * 0.95;
      col += vec3(1.0, 0.96, 0.86) * smoothstep(0.996, 0.9992, sunAmt) * 1.6;

      // Volumetric layered storm clouds projected on sky dome
      if (d.y > 0.01) {
        vec2 cloudUV = d.xz / (d.y + 0.22) * 1.45;
        float c1 = fbm(cloudUV + vec2(uTime * 0.018, -uTime * 0.012));
        float c2 = fbm(cloudUV * 2.2 - vec2(uTime * 0.025, uTime * 0.01));
        float cloudMask = smoothstep(0.38, 0.78, c1 * 0.7 + c2 * 0.3) * smoothstep(0.01, 0.14, d.y);

        // Dark storm cloud belly with fiery golden-rimmed edges facing the sun
        vec3 cloudDark = vec3(0.075, 0.105, 0.155);
        vec3 cloudLit = mix(vec3(0.48, 0.44, 0.46), vec3(1.0, 0.68, 0.38), pow(sunAmt, 2.2));
        float rim = smoothstep(0.35, 0.72, c2) * (0.35 + pow(sunAmt, 2.0) * 0.9);
        vec3 cloudCol = mix(cloudDark, cloudLit, clamp(rim, 0.0, 1.0));

        // Lightning flash illuminating storm cloud tops
        cloudCol += vec3(0.55, 0.72, 0.98) * uLightning * smoothstep(0.45, 0.85, c1) * 1.4;
        col = mix(col, cloudCol, cloudMask * 0.86);
      }

      // Horizon atmospheric mist blend
      float mist = smoothstep(0.14, -0.04, d.y);
      vec3 fogBase = mix(vec3(0.12, 0.18, 0.25), vec3(0.36, 0.29, 0.27), pow(sunAmt, 2.5));
      col = mix(col, fogBase, mist * 0.78);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

const skyDome = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 20), skyMat);
scene.add(skyDome);

// Bake real PMREM IBL environment from our storm-sunset sky dome for crisp metallic/glass reflections
const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();
{
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), skyMat));
  const envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;
}

// --- Cinematic Three-Point + Hemisphere Storm Lighting ---
const hemiLight = new THREE.HemisphereLight(0x88b4d8, 0x1d262e, 1.15);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xffcf96, 3.2);
sunLight.position.set(16, 26, -34);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 110;
const sb = 22;
sunLight.shadow.camera.left = -sb;
sunLight.shadow.camera.right = sb;
sunLight.shadow.camera.top = sb;
sunLight.shadow.camera.bottom = -sb;
sunLight.shadow.bias = -0.0004;
sunLight.shadow.normalBias = 0.025;
scene.add(sunLight);

const keyBackLight = new THREE.DirectionalLight(0x8fc3eb, 1.55);
keyBackLight.position.set(-18, 16, 24);
scene.add(keyBackLight);

const warmAccentLight = new THREE.DirectionalLight(0xffae66, 0.95);
warmAccentLight.position.set(20, 10, 14);
scene.add(warmAccentLight);

// --- AAA-Style PBR Storm Ocean Shader (Analytic Normals, Fresnel, SSS, Sun Glitter) ---
const oceanUniforms = {
  uTime: { value: 0 },
  uScrollZ: { value: 0 },
  uShipX: { value: 0 },
  uBoost: { value: 0 },
  uLightning: { value: 0 },
  uSunDir: { value: SUN_DIR.clone() },
};

const oceanMat = new THREE.ShaderMaterial({
  uniforms: oceanUniforms,
  vertexShader: /* glsl */ `
    uniform float uTime;
    uniform float uScrollZ;
    varying vec3 vWorldPos;
    varying float vWave;

    float waveH(vec2 p, float t) {
      float h = 0.0;
      h += sin(p.x * 0.13 + p.y * 0.08 + t * 2.0) * 0.44;
      h += sin(p.y * 0.17 - p.x * 0.09 - t * 2.5) * 0.34;
      h += cos(p.x * 0.29 - p.y * 0.23 + t * 1.7) * 0.16;
      return h;
    }

    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vec2 worldScroll = vec2(wp.x, wp.z - uScrollZ);
      float h = waveH(worldScroll, uTime);
      wp.y += h;
      vWorldPos = wp.xyz;
      vWave = h;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform float uScrollZ;
    uniform float uShipX;
    uniform float uBoost;
    uniform float uLightning;
    uniform vec3 uSunDir;

    varying vec3 vWorldPos;
    varying float vWave;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
                 mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.0, a = 0.5;
      mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = rot * p * 2.05;
        a *= 0.5;
      }
      return v;
    }

    float evalOcean(vec2 p, float t) {
      float h = 0.0;
      h += sin(p.x * 0.13 + p.y * 0.08 + t * 2.0) * 0.44;
      h += sin(p.y * 0.17 - p.x * 0.09 - t * 2.5) * 0.34;
      h += fbm(p * 0.24 + vec2(t * 0.45, -t * 0.38)) * 0.42;
      h += fbm(p * 0.95 - vec2(t * 0.9, t * 0.7)) * 0.11;
      return h;
    }

    void main() {
      vec2 p = vec2(vWorldPos.x, vWorldPos.z - uScrollZ);
      float eps = 0.28;
      float hC = evalOcean(p, uTime);
      float hX = evalOcean(p + vec2(eps, 0.0), uTime);
      float hZ = evalOcean(p + vec2(0.0, eps), uTime);
      vec3 N = normalize(vec3(hC - hX, eps * 1.45, hC - hZ));

      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 L = normalize(uSunDir);

      // Schlick Fresnel
      float NoV = max(dot(N, V), 0.0);
      float fresnel = 0.025 + 0.975 * pow(1.0 - NoV, 4.4);

      // Deep ocean absorption + emerald-teal subsurface scattering on wave crests
      float crest = clamp((vWave + 0.52) * 0.95, 0.0, 1.0);
      vec3 deepCol = vec3(0.018, 0.072, 0.125);
      vec3 sssCol = vec3(0.055, 0.33, 0.37);
      float backLit = pow(max(dot(V, -L + N * 0.45), 0.0), 3.0);
      vec3 waterCol = mix(deepCol, sssCol, clamp(crest * 0.55 + backLit * crest * 0.55, 0.0, 1.0));

      // Sky reflection matching the golden-indigo storm sunset dome
      vec3 R = reflect(-V, N);
      float rElev = clamp(R.y, 0.0, 1.0);
      float rSun = max(dot(normalize(R), L), 0.0);
      vec3 skyRefl = mix(vec3(0.34, 0.31, 0.32), vec3(0.09, 0.16, 0.26), pow(rElev, 0.55));
      skyRefl += vec3(1.0, 0.64, 0.32) * pow(rSun, 5.0) * 0.55;

      // Crisp golden sun specular glitter across capillary ripples
      vec3 H = normalize(L + V);
      float specBroad = pow(max(dot(N, H), 0.0), 56.0) * 0.42;
      float specSharp = pow(max(dot(N, H), 0.0), 320.0) * 2.8;
      vec3 sunSpec = vec3(1.0, 0.82, 0.56) * (specBroad + specSharp);

      vec3 col = mix(waterCol, skyRefl, clamp(fresnel * 0.9, 0.0, 0.92)) + sunSpec;

      // Crisp sea-foam whitecaps only on sharp turbulent wave peaks
      float foamTex = fbm(p * 0.72 + vec2(uTime * 0.3, -uTime * 0.6));
      float whitecap = smoothstep(0.66, 0.95, crest * 0.7 + foamTex * 0.55) * smoothstep(0.45, 0.82, foamTex);
      col = mix(col, vec3(0.84, 0.91, 0.93), whitecap * 0.52);

      // Detailed ship V-wake, stern churn & bow splash collar
      float dx = abs(vWorldPos.x - uShipX);
      float dz = vWorldPos.z;
      float wakeMask = smoothstep(-2.4, 1.2, dz) * smoothstep(28.0, 2.5, dz);
      float vDist = abs(dx - (0.9 + max(0.0, dz) * 0.21));
      float vFoam = smoothstep(1.15, 0.0, vDist) * wakeMask * smoothstep(0.32, 0.72, foamTex + 0.15);
      float centerChurn = smoothstep(1.35, 0.0, dx) * smoothstep(-1.5, 1.0, dz) * smoothstep(16.0, 1.5, dz) * smoothstep(0.38, 0.75, foamTex);
      float bowCollar = smoothstep(2.4, 0.4, length(vec2(dx * 0.9, (dz + 2.4) * 0.6))) * smoothstep(0.35, 0.7, foamTex);
      float totalWake = clamp((vFoam * 0.85 + centerChurn * 0.65 + bowCollar * 0.75) * (0.78 + uBoost * 0.35), 0.0, 0.92);
      vec3 wakeTint = mix(vec3(0.88, 0.95, 0.97), vec3(1.0, 0.89, 0.62), uBoost * 0.75);
      col = mix(col, wakeTint, totalWake);

      // Lightning illumination
      col += vec3(0.24, 0.35, 0.52) * uLightning * (0.35 + fresnel * 0.65);

      // Seamless atmospheric fog into horizon sunset mist
      float dist = length(cameraPosition - vWorldPos);
      float fogF = 1.0 - exp(-pow(dist * 0.0046, 1.75));
      vec3 fogCol = mix(vec3(0.11, 0.16, 0.22), vec3(0.32, 0.25, 0.24), pow(max(dot(-V, L), 0.0), 3.0));
      col = mix(col, fogCol + vec3(0.18, 0.24, 0.34) * uLightning, clamp(fogF, 0.0, 1.0));

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

const oceanGeo = new THREE.PlaneGeometry(460, 480, 128, 128);
oceanGeo.rotateX(-Math.PI / 2);
const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
oceanMesh.position.set(0, -0.35, -165);
scene.add(oceanMesh);

// --- Procedural PBR Texture Helpers for Pirate_Ship.glb ---
function createWoodPBR(seed = 1) {
  const sz = 256;
  const cCol = document.createElement('canvas');
  cCol.width = sz; cCol.height = sz;
  const ctx = cCol.getContext('2d');
  const img = ctx.createImageData(sz, sz);

  const cNorm = document.createElement('canvas');
  cNorm.width = sz; cNorm.height = sz;
  const nCtx = cNorm.getContext('2d');
  const nImg = nCtx.createImageData(sz, sz);

  const hBuf = new Float32Array(sz * sz);
  const planks = 6;
  const ph = sz / planks;

  for (let y = 0; y < sz; y++) {
    const pIdx = Math.floor(y / ph);
    const ly = (y % ph) / ph;
    const seam = Math.min(ly, 1 - ly) < 0.04 ? Math.min(ly, 1 - ly) / 0.04 : 1.0;
    const tone = 0.88 + ((pIdx * 37 + seed * 13) % 10) * 0.022;
    for (let x = 0; x < sz; x++) {
      const grain = Math.sin((y * 0.38 + Math.sin(x * 0.04 + pIdx) * 3.5) * 1.1) * 0.5 + 0.5;
      const lum = Math.max(0.3, Math.min(1.12, tone * (0.86 + grain * 0.26) * (0.55 + seam * 0.45)));
      const idx = (y * sz + x) * 4;
      img.data[idx] = Math.round(lum * 238);
      img.data[idx + 1] = Math.round(lum * 230);
      img.data[idx + 2] = Math.round(lum * 220);
      img.data[idx + 3] = 255;
      hBuf[y * sz + x] = grain * seam;
    }
  }
  ctx.putImageData(img, 0, 0);

  const at = (x, y) => hBuf[((y + sz) % sz) * sz + ((x + sz) % sz)];
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 2.2;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 2.2;
      const len = Math.hypot(dx, dy, 1);
      const idx = (y * sz + x) * 4;
      nImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const map = new THREE.CanvasTexture(cCol);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2.5, 2.5);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const normalMap = new THREE.CanvasTexture(cNorm);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(2.5, 2.5);
  normalMap.anisotropy = 8;

  return { map, normalMap };
}

function createGlowTex(innerHex, outerHex) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, innerHex);
  g.addColorStop(0.32, outerHex);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function createGateNumberTexture(numStr) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 64);
  ctx.fillStyle = 'rgba(8, 28, 36, 0.72)';
  ctx.beginPath();
  ctx.roundRect(14, 8, 100, 48, 12);
  ctx.fill();
  ctx.strokeStyle = '#7bf5cf';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#e8fff6';
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numStr, 64, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const woodPBR = createWoodPBR(7);
const amberGlowTex = createGlowTex('rgba(255,244,205,1)', 'rgba(255,154,48,0.45)');
const emeraldGlowTex = createGlowTex('rgba(225,255,245,1)', 'rgba(72,245,195,0.42)');
const spraySpriteTex = createGlowTex('rgba(235,250,255,0.9)', 'rgba(180,230,245,0.28)');

// --- Player 3D Pirate Ship Pivot + GLB ---
const shipPivot = new THREE.Group();
scene.add(shipPivot);

const lanternLight = new THREE.PointLight(0xffaa44, 6.2, 18, 1.5);
lanternLight.position.set(0, 2.3, 3.1);
shipPivot.add(lanternLight);

// Soft amber halo sprites behind the stern lanterns
for (const lx of [-0.75, 0.75]) {
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: amberGlowTex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  halo.position.set(lx, 1.85, 2.75);
  halo.scale.set(1.5, 1.5, 1.5);
  shipPivot.add(halo);
}

function createFallbackPirateShip() {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x4b2a19, roughness: 0.72 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x8a5b35, roughness: 0.78 });
  const sailMat = new THREE.MeshStandardMaterial({ color: 0x181b24, roughness: 0.85, side: THREE.DoubleSide });
  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.1, 6.2), hullMat);
  hull.position.y = 0.35;
  g.add(hull);
  for (const zPos of [-1.2, 1.1]) {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 5.0, 8), deckMat);
    mast.position.set(0, 3.4, zPos);
    g.add(mast);
    const sail = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.2), sailMat);
    sail.position.set(0, 3.6, zPos - 0.16);
    g.add(sail);
  }
  return g;
}

const fallbackShip = createFallbackPirateShip();
shipPivot.add(fallbackShip);

let pirateFlagsNode = null;

if (PIRATE_SHIP_GLB_URL) {
  const loader = new GLTFLoader();
  loader.load(
    PIRATE_SHIP_GLB_URL,
    (gltf) => {
      const model = gltf.scene;
      model.rotation.y = Math.PI / 2;
      model.scale.setScalar(0.46);
      model.position.set(0, 0.32, 0.25);

      model.traverse((obj) => {
        if (obj.name === 'Flags') pirateFlagsNode = obj;
        if (!obj.isMesh) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m || !m.isMeshStandardMaterial) continue;
          const nm = (m.name || '').toLowerCase();
          if (nm === 'gold' || nm === 'highlight') {
            m.metalness = 0.88;
            m.roughness = 0.24;
            m.envMapIntensity = 1.9;
          } else if (nm === 'iron') {
            m.metalness = 0.84;
            m.roughness = 0.38;
            m.envMapIntensity = 1.5;
          } else if (nm === 'lamp') {
            m.emissive = new THREE.Color(0xffb84d);
            m.emissiveIntensity = 3.2;
          } else if (nm === 'window') {
            m.roughness = 0.08;
            m.metalness = 0.22;
            m.envMapIntensity = 2.2;
            m.emissive = new THREE.Color(0xff9c36);
            m.emissiveIntensity = 0.55;
          } else if (['keel', 'walnut', 'oak', 'warm', 'deck', 'decklight', 'deckalt'].includes(nm)) {
            if (obj.geometry && obj.geometry.attributes.uv) {
              m.map = woodPBR.map;
              m.normalMap = woodPBR.normalMap;
              m.normalScale = new THREE.Vector2(0.85, 0.85);
            }
            m.roughness = 0.68;
            m.envMapIntensity = 1.05;
          } else if (nm === 'sail' || nm === 'sailback') {
            m.roughness = 0.86;
            m.envMapIntensity = 0.75;
          }
          m.needsUpdate = true;
        }
      });

      shipPivot.remove(fallbackShip);
      shipPivot.add(model);
    },
    undefined,
    (err) => {
      console.warn('Pirate_Ship.glb load fallback active:', err);
    }
  );
}

// --- Sculpted High-Craft 3D Course Objects ---
const worldGroup = new THREE.Group();
scene.add(worldGroup);

const gateMeshes = new Map();
const hazardMeshes = new Map();

// Sculpted rock geometry helper (organic jagged basalt with vertex colors: dark wet base -> slate -> moss)
function createSculptedRockGeometry(radius, height, seed, isIsland = false) {
  const geo = new THREE.IcosahedronGeometry(radius, isIsland ? 3 : 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ny = (y / radius) * 0.5 + 0.5; // 0 at bottom, 1 at top
    const n = fbm3(x * 0.25 + seed, y * 0.28 + seed * 1.7, z * 0.25 - seed);
    const ridge = Math.abs(fbm3(x * 0.5 - seed, y * 0.4, z * 0.5 + seed) - 0.5) * 2.0;

    // Taper toward peak + carve rugged crags
    const taper = isIsland ? Math.pow(Math.max(0.08, 1.0 - ny * 0.78), 0.72) : Math.max(0.2, 1.0 - ny * 0.65);
    const scaleXZ = taper * (0.78 + n * 0.65 + ridge * 0.28);
    x *= scaleXZ;
    z *= scaleXZ;

    if (y < 0) {
      y *= 0.28; // flatten underwater base
    } else {
      y = (y / radius) * height * (0.65 + n * 0.55);
    }
    pos.setXYZ(i, x, y, z);

    // Vertex color strata: dark wet basalt waterline -> storm granite -> misty moss crown
    const hNorm = Math.max(0, Math.min(1, y / Math.max(1, height)));
    let r, g, b;
    if (hNorm < 0.18) {
      // Wet dark volcanic basalt near waves
      r = 0.08; g = 0.11; b = 0.14;
    } else if (isIsland && hNorm > 0.52 && n > 0.44) {
      // Stormy highland pine/moss cap
      r = 0.11; g = 0.23; b = 0.18;
    } else {
      // Layered weathered sea cliff rock catching sunset warmth on higher faces
      const warm = hNorm * 0.12;
      r = 0.18 + n * 0.14 + warm;
      g = 0.21 + n * 0.13 + warm * 0.6;
      b = 0.25 + n * 0.12;
    }
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

const sculptedRockMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.78,
  metalness: 0.08,
  flatShading: true,
});

const wetReefMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.34,
  metalness: 0.15,
  flatShading: true,
});

const surfFoamMat = new THREE.MeshBasicMaterial({
  color: 0xd4f7f5,
  transparent: true,
  opacity: 0.52,
  side: THREE.DoubleSide,
});

// Sculpted Curling Ocean Swell Jump Ramp (replaces ugly flat cyan cylinder!)
const swellShaderMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  uniforms: {
    uTime: oceanUniforms.uTime,
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying float vH;
    void main() {
      vUv = uv;
      vH = position.y;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    varying vec2 vUv;
    varying float vH;
    void main() {
      // Smooth translucent turquoise wave body fading seamlessly into ocean at base, bright frothy crest at top
      float crest = smoothstep(0.55, 0.96, vUv.y);
      float baseFade = smoothstep(0.0, 0.24, vUv.y);
      float edgeFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
      float ripple = sin(vUv.x * 26.0 + uTime * 5.0) * 0.5 + 0.5;
      vec3 bodyCol = mix(vec3(0.04, 0.36, 0.44), vec3(0.28, 0.86, 0.84), vUv.y);
      vec3 foamCol = vec3(0.92, 1.0, 0.99);
      vec3 col = mix(bodyCol, foamCol, clamp(crest * (0.75 + ripple * 0.35), 0.0, 1.0));
      float alpha = baseFade * edgeFade * (0.62 + crest * 0.34);
      gl_FragColor = vec4(col, alpha);
    }
  `,
});

function createSwellRampMesh() {
  const g = new THREE.Group();
  // Build a gracefully curved breaking wave ramp (higher crest curling forward)
  const geo = new THREE.PlaneGeometry(8.2, 4.6, 20, 10);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const yOrig = pos.getY(i); // -2.3..+2.3
    const t = (yOrig + 2.3) / 4.6; // 0 (front base) -> 1 (top curling crest)
    const arch = Math.cos((x / 4.1) * Math.PI * 0.5);
    const y = Math.pow(t, 1.45) * 2.45 * (0.55 + 0.45 * arch);
    const z = (0.5 - t) * 5.2 + Math.pow(t, 3.0) * 1.1; // curls slightly toward ship
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  const wave = new THREE.Mesh(geo, swellShaderMat);
  g.add(wave);

  // Subtle glowing wind-updraft halo sprite at the wave lip
  const glow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: emeraldGlowTex,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  glow.position.set(0, 2.2, -1.2);
  glow.scale.set(6.5, 2.2, 1);
  g.add(glow);

  return g;
}

function createReefClusterMesh(seed) {
  const g = new THREE.Group();
  const spire1 = new THREE.Mesh(createSculptedRockGeometry(2.3, 4.4, seed, false), wetReefMat);
  spire1.position.set(0, 0.2, 0);
  spire1.castShadow = true;

  const spire2 = new THREE.Mesh(createSculptedRockGeometry(1.6, 2.7, seed + 19, false), wetReefMat);
  spire2.position.set(1.9, 0.1, 0.8);

  const spire3 = new THREE.Mesh(createSculptedRockGeometry(1.3, 2.1, seed + 41, false), wetReefMat);
  spire3.position.set(-1.6, 0.05, -0.7);

  const surf = new THREE.Mesh(new THREE.RingGeometry(2.6, 4.3, 24), surfFoamMat);
  surf.rotation.x = -Math.PI / 2;
  surf.position.y = 0.08;

  g.add(spire1, spire2, spire3, surf);
  g.userData = { surf };
  return g;
}

const stoneTowerMat = new THREE.MeshStandardMaterial({
  color: 0x3b4852,
  roughness: 0.84,
  flatShading: true,
});
const timberMat = new THREE.MeshStandardMaterial({
  color: 0x4d311f,
  roughness: 0.78,
});
const pennantMat = new THREE.MeshStandardMaterial({
  color: 0x9e2422,
  roughness: 0.75,
  side: THREE.DoubleSide,
});
const gateEnergyMat = new THREE.MeshBasicMaterial({
  color: 0x7bf5cf,
  transparent: true,
  opacity: 0.88,
  fog: false,
});
const gatePassedEnergyMat = new THREE.MeshBasicMaterial({
  color: 0xf5c86e,
  transparent: true,
  opacity: 0.42,
  fog: false,
});

function createGateMesh(obj) {
  const g = new THREE.Group();
  const halfW = (0.48 - obj.index * 0.022) * config.channelHalfWidth;

  for (const side of [-1, 1]) {
    const x = side * halfW;
    // Weathered stone sea-tower base
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.45, 3.2, 8), stoneTowerMat);
    base.position.set(x, 1.4, 0);
    // Tapered timber-and-stone beacon column
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.88, 8.6, 8), stoneTowerMat);
    tower.position.set(x, 7.2, 0);
    // Wooden brazier gallery crown
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.72, 0.85, 8), timberMat);
    crown.position.set(x, 11.6, 0);
    // Glowing emerald-gold beacon flame orb + halo sprite
    const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 1), gateEnergyMat.clone());
    orb.position.set(x, 12.8, 0);
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: emeraldGlowTex,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    halo.position.set(x, 12.8, 0);
    halo.scale.set(5.5, 5.5, 1);

    // Fluttering red pirate pennant
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.9), pennantMat);
    flag.position.set(x + side * 1.4, 10.6, 0);

    g.add(base, tower, crown, orb, halo, flag);
  }

  // Curved glowing arch spanning between the twin storm beacons
  const archCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-halfW, 12.2, 0),
    new THREE.Vector3(0, 14.8, 0),
    new THREE.Vector3(halfW, 12.2, 0)
  );
  const archMesh = new THREE.Mesh(new THREE.TubeGeometry(archCurve, 24, 0.22, 8, false), gateEnergyMat.clone());
  g.add(archMesh);

  // Floating gate number badge (01..08)
  const numSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: createGateNumberTexture(`0${obj.index + 1}`),
      transparent: true,
      fog: false,
    })
  );
  numSprite.position.set(0, 15.8, 0);
  numSprite.scale.set(4.6, 2.3, 1);
  g.add(numSprite);

  // Shimmering water-level gate line
  const waterLine = new THREE.Mesh(
    new THREE.PlaneGeometry(halfW * 2, 1.6),
    new THREE.MeshBasicMaterial({
      color: 0x6bffd2,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      fog: false,
    })
  );
  waterLine.rotation.x = -Math.PI / 2;
  waterLine.position.y = 0.08;
  g.add(waterLine);

  g.userData = { archMesh };
  return g;
}

function createArchipelagoIsland(idx) {
  const g = new THREE.Group();
  const seed = idx * 17.3 + 5.1;
  const mainR = 9 + ((idx * 5) % 9);
  const mainH = 14 + ((idx * 11) % 22);

  // Main craggy peak
  const peak = new THREE.Mesh(createSculptedRockGeometry(mainR, mainH, seed, true), sculptedRockMat);
  peak.position.y = -0.5;
  g.add(peak);

  // Secondary shoulder crag for authentic island silhouette
  const subR = mainR * 0.64;
  const subH = mainH * 0.58;
  const sub = new THREE.Mesh(createSculptedRockGeometry(subR, subH, seed + 31, true), sculptedRockMat);
  sub.position.set(mainR * 0.55 * (idx % 2 === 0 ? 1 : -1), -0.6, mainR * 0.28);
  g.add(sub);

  // Coastal sea-stack outcrop
  const stack = new THREE.Mesh(createSculptedRockGeometry(mainR * 0.34, mainH * 0.42, seed + 73, false), wetReefMat);
  stack.position.set(-mainR * 0.65 * (idx % 2 === 0 ? 1 : -1), -0.4, -mainR * 0.35);
  g.add(stack);

  // Occasional distant warm lighthouse lantern on every 4th island
  if (idx % 4 === 1) {
    const beacon = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: amberGlowTex,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    beacon.position.set(0, mainH * 0.92, 0);
    beacon.scale.set(5.2, 5.2, 1);
    g.add(beacon);
  }

  return g;
}

function rebuildCourseVisuals() {
  while (worldGroup.children.length > 0) {
    worldGroup.remove(worldGroup.children[0]);
  }
  gateMeshes.clear();
  hazardMeshes.clear();

  for (const o of gameState.objects) {
    if (o.kind === 'gate') {
      const m = createGateMesh(o);
      worldGroup.add(m);
      gateMeshes.set(o.id, m);
    } else if (o.kind === 'rock') {
      const m = createReefClusterMesh(o.id * 11.7);
      worldGroup.add(m);
      hazardMeshes.set(o.id, m);
    } else {
      const m = createSwellRampMesh();
      worldGroup.add(m);
      hazardMeshes.set(o.id, m);
    }
  }

  for (let i = 0; i < 34; i++) {
    const zCourse = 36 + i * 38;
    const side = i % 2 === 0 ? -1 : 1;
    const island = createArchipelagoIsland(i);
    island.userData = {
      isIsland: true,
      zCourse,
      side,
      offset: config.channelHalfWidth + 17 + (i % 4) * 6.5,
    };
    worldGroup.add(island);
  }
}

// --- 3D Dynamic Bow Spray, Landing Splash & Storm Rain ---
const sprayCount = 110;
const sprayPositions = new Float32Array(sprayCount * 3);
const sprayVel = Array.from({ length: sprayCount }, () => ({ vx: 0, vy: 0, vz: 0, life: 0 }));
const sprayGeo = new THREE.BufferGeometry();
sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPositions, 3));
const sprayMat = new THREE.PointsMaterial({
  map: spraySpriteTex,
  color: 0xe6fbff,
  size: 1.15,
  transparent: true,
  opacity: 0.72,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});
const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
scene.add(sprayPoints);

let sprayCursor = 0;
function emitSpray(x, y, z, count, spread = 2.8, upSpeed = 4.5) {
  for (let i = 0; i < count; i++) {
    const idx = sprayCursor;
    sprayCursor = (sprayCursor + 1) % sprayCount;
    sprayPositions[idx * 3] = x + (Math.random() - 0.5) * 1.4;
    sprayPositions[idx * 3 + 1] = y + Math.random() * 0.4;
    sprayPositions[idx * 3 + 2] = z + (Math.random() - 0.5) * 1.2;
    sprayVel[idx].vx = (Math.random() - 0.5) * spread;
    sprayVel[idx].vy = upSpeed * (0.5 + Math.random() * 0.7);
    sprayVel[idx].vz = 4 + Math.random() * 8;
    sprayVel[idx].life = 0.45 + Math.random() * 0.45;
  }
}

const rainCount = 260;
const rainPos = new Float32Array(rainCount * 3);
for (let i = 0; i < rainCount; i++) {
  rainPos[i * 3] = (Math.random() - 0.5) * 76;
  rainPos[i * 3 + 1] = Math.random() * 28;
  rainPos[i * 3 + 2] = (Math.random() - 0.5) * 70 - 14;
}
const rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rainMat = new THREE.PointsMaterial({
  color: 0xc2def0,
  size: 0.16,
  transparent: true,
  opacity: 0.34,
  depthWrite: false,
});
const rainPoints = new THREE.Points(rainGeo, rainMat);
scene.add(rainPoints);

// --- HUD & State Sync ---
function updateHUD() {
  const p = gameState.players[gameState.selfId];
  elVelocity.textContent = `${Math.round(p.speed * 2.7)} kn`;
  elGates.textContent = `${gameState.passed} / ${config.totalGates}`;
  elCondition.textContent = `${Math.max(0, Math.ceil(p.hull))}%`;
  elTime.textContent = `${Math.max(0, Math.ceil(gameState.timer))}s`;

  elCondition.parentElement.classList.toggle('warn', p.hull <= 30);
  elTime.parentElement.classList.toggle('warn', gameState.timer <= 12);

  const pct = Math.max(0, Math.min(100, (p.z / config.courseLength) * 100));
  elProgress.style.width = `${pct.toFixed(1)}%`;

  elBoostBadge.hidden = !(uiState === 'playing' && p.boost > 0);
  elJumpStatus.textContent =
    p.jump > 0.05
      ? '船体腾空中！'
      : p.jumpCooldown > 0
      ? `跳浪冷却 ${p.jumpCooldown.toFixed(1)}s`
      : '空格跳浪就绪';
}

function showOverlay(mode, title, desc, primaryLabel) {
  uiState = mode;
  document.body.dataset.state = mode;
  elMenu.className = 'overlay' + (mode === 'paused' ? ' paused' : mode === 'ended' ? ' ended' : '');
  elMenu.hidden = false;
  elHeading.textContent = title;
  elDesc.textContent = desc;
  elStart.textContent = primaryLabel;
  elRestart.hidden = mode !== 'paused';
}

function startGame() {
  wakeAudio();
  gameState = setupLogic({ tick: 0 }, ['player-1']);
  tickAccum = 0;
  lastEventId = 0;
  shake = 0;
  wasAirborne = false;
  keys.clear();
  pointer.down = false;
  rebuildCourseVisuals();
  uiState = 'playing';
  document.body.dataset.state = 'playing';
  elMenu.hidden = true;
  elPause.textContent = 'Ⅱ';
  updateHUD();
  showNotice('8 个检查点 · 跃过浪尖获取乘风加速！', 2.2);
  playTone(320, 0.22, 'sine', 0.05, 640);
}

function pauseGame() {
  if (uiState === 'playing') {
    keys.clear();
    pointer.down = false;
    elPause.textContent = '▶';
    showOverlay('paused', '风暴暂歇', '海盗船已抛锚待命，准备好随时继续航行。', '继续航行 →');
  } else if (uiState === 'paused') {
    resumeGame();
  }
}

function resumeGame() {
  if (uiState !== 'paused') return;
  uiState = 'playing';
  document.body.dataset.state = 'playing';
  elMenu.hidden = true;
  elPause.textContent = 'Ⅱ';
  lastTime = performance.now();
}

function triggerJump() {
  if (uiState !== 'playing') return;
  const ctx = { tick: gameState.tick };
  applyAction(gameState, gameState.selfId, { type: 'jump' }, ctx);
}

function handleGameEvents() {
  const p = gameState.players[gameState.selfId];
  const shipX = p.lane * config.channelHalfWidth;

  for (const ev of gameState.events) {
    if (ev.id <= lastEventId) continue;
    lastEventId = ev.id;

    if (ev.kind === 'jump') {
      emitSpray(shipX, 0.2, -1.5, 18, 6.5, 6.5);
      showNotice('乘浪跃起！', 0.65);
      playTone(260, 0.2, 'triangle', 0.045, 620);
    } else if (ev.kind === 'wave_boost') {
      emitSpray(shipX, 1.2, 0, 26, 8.0, 7.0);
      showNotice('⚡ 跃浪加速 +BOOST', 1.2, 'gold');
      playTone(760, 0.18, 'sine', 0.055, 1220);
    } else if (ev.kind === 'gate_pass') {
      showNotice(`通过检查点 ${ev.gate} / 8  ·  +3s`, 1.3);
      playTone(620, 0.22, 'sine', 0.06, 980);
    } else if (ev.kind === 'gate_miss') {
      showNotice(`错过检查点 ${ev.gate}  ·  -4s`, 1.3, 'warn');
      playTone(150, 0.18, 'triangle', 0.05, 95);
    } else if (ev.kind === 'reef_hit') {
      shake = 0.85;
      emitSpray(shipX, 0.5, -2.0, 28, 9.5, 7.5);
      showNotice('暗礁撞击！船体 -24', 1.2, 'warn');
      playTone(95, 0.24, 'sawtooth', 0.05, 45);
    } else if (ev.kind === 'swell_hit') {
      shake = 0.42;
      emitSpray(shipX, 0.4, -1.5, 16, 6.5, 5.5);
      showNotice('巨浪拍击！船体 -9', 1.0, 'warn');
      playTone(130, 0.16, 'triangle', 0.04, 70);
    } else if (ev.kind === 'win') {
      playTone(520, 0.35, 'sine', 0.06, 1040);
      showOverlay(
        'ended',
        '风暴已被甩在身后！',
        `成功通过 ${gameState.passed} / 8 个检查点 · 剩余船体 ${Math.round(p.hull)}% · 剩余时间 ${Math.ceil(gameState.timer)} 秒 · 总分 ${gameState.score}。`,
        '再战风暴 →'
      );
    } else if (ev.kind === 'loss') {
      playTone(210, 0.45, 'triangle', 0.06, 85);
      const msg =
        ev.reason === 'hull'
          ? '海盗船在暗礁与巨浪中损毁。提前转向避开黑色暗礁，遇到发光浪尖及时按空格跃起！'
          : ev.reason === 'timeout'
          ? '潮汐倒计时耗尽！尽量穿过每一个绿色检查点获取 +3 秒奖励，并利用跳浪加速。'
          : `仅通过 ${gameState.passed} / 8 个检查点（至少需要 6 个才能晋级）。急弯前可按 S 稍作减速。`;
      showOverlay('ended', '航程中断', msg, '重新起航 →');
    }
  }
}

// --- Input Bindings ---
elStart.addEventListener('click', () => (uiState === 'paused' ? resumeGame() : startGame()));
elRestart.addEventListener('click', startGame);
elPause.addEventListener('click', pauseGame);
elSound.addEventListener('click', () => {
  wakeAudio();
  muted = !muted;
  elSound.textContent = muted ? '♫ 关' : '♫ 开';
  elSound.setAttribute('aria-pressed', String(!muted));
  if (!muted) playTone(660, 0.12, 'sine', 0.04, 880);
});

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k) && e.target.tagName !== 'BUTTON') {
    e.preventDefault();
  }
  if (e.repeat) return;
  wakeAudio();

  if (k === 'p' || k === 'escape') {
    if (uiState === 'playing' || uiState === 'paused') pauseGame();
    return;
  }
  if (k === 'r') {
    startGame();
    return;
  }
  if ((uiState === 'title' || uiState === 'ended') && (k === 'enter' || k === ' ')) {
    if (e.target.tagName !== 'BUTTON') startGame();
    return;
  }
  keys.add(k);
  if (k === ' ') triggerJump();
});

window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

canvas.addEventListener('pointerdown', (e) => {
  wakeAudio();
  pointer.down = true;
  pointer.id = e.pointerId;
  pointer.nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2.4;
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (!pointer.down || pointer.id !== e.pointerId) return;
  pointer.nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2.4;
});

function endPointer(e) {
  if (pointer.id !== e.pointerId) return;
  pointer.down = false;
  pointer.id = null;
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

function bindTouchBtn(id, keyName, isJump = false) {
  const btn = $(id);
  if (!btn) return;
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    wakeAudio();
    if (isJump) triggerJump();
    else keys.add(keyName);
  });
  const release = () => {
    if (!isJump) keys.delete(keyName);
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
}
bindTouchBtn('left', 'a');
bindTouchBtn('right', 'd');
bindTouchBtn('jump', ' ', true);

window.addEventListener('blur', () => {
  keys.clear();
  pointer.down = false;
  if (uiState === 'playing') pauseGame();
});

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = Math.max(1, window.innerHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
});

// Authoritative studio / playtest hook
window.__omGame = {
  start: startGame,
  pause: pauseGame,
  resume: resumeGame,
  state: () => ({
    selfId: gameState.selfId,
    players: gameState.players,
    phase: uiState,
    assetsReady: 16,
    score: gameState.score,
    passed: gameState.passed,
  }),
};

rebuildCourseVisuals();
updateHUD();

// --- Main Render & Fixed-Step Loop ---
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  clockSec += dt;

  if (uiState === 'playing') {
    const p = gameState.players[gameState.selfId];
    let steer =
      Number(keys.has('d') || keys.has('arrowright')) -
      Number(keys.has('a') || keys.has('arrowleft'));
    if (pointer.down && steer === 0) {
      const targetLane = Math.max(-1, Math.min(1, pointer.nx));
      steer = Math.max(-1, Math.min(1, (targetLane - p.lane) * 2.5));
    }
    const throttle =
      Number(keys.has('w') || keys.has('arrowup')) -
      Number(keys.has('s') || keys.has('arrowdown'));

    tickAccum += dt;
    while (tickAccum >= config.dt && uiState === 'playing') {
      tickAccum -= config.dt;
      const nextTick = gameState.tick + 1;
      applyAction(gameState, gameState.selfId, { type: 'input', steer, throttle }, { tick: nextTick });
      applyAction(gameState, null, { type: 'tick' }, { tick: nextTick });
      handleGameEvents();
    }
    updateHUD();
  }

  if (clockSec > noteUntil) {
    elMessage.classList.remove('show');
  }

  if (clockSec > nextLightning) {
    lightningFlash = 0.85;
    nextLightning = clockSec + 6.0 + Math.random() * 7.0;
  }
  lightningFlash = Math.max(0, lightningFlash - dt * 2.8);
  shake *= Math.exp(-dt * 9);

  const p = gameState.players[gameState.selfId];
  const shipWorldX = p.lane * config.channelHalfWidth;
  const courseCenter = courseOffset(p.z);

  skyUniforms.uTime.value = clockSec;
  skyUniforms.uLightning.value = lightningFlash;

  oceanUniforms.uTime.value = clockSec;
  oceanUniforms.uScrollZ.value = p.z * 2.4;
  oceanUniforms.uShipX.value = shipWorldX;
  oceanUniforms.uBoost.value = p.boost > 0 ? 1.0 : 0.0;
  oceanUniforms.uLightning.value = lightningFlash;

  const jumpHeight = Math.sin(p.jump * Math.PI) * 4.4;
  const isAirborne = p.jump > 0.06;
  if (wasAirborne && !isAirborne && uiState === 'playing') {
    emitSpray(shipWorldX, 0.15, -1.0, 22, 8.5, 6.0);
  }
  wasAirborne = isAirborne;

  // Continuous bow spray when slicing through water
  if (uiState === 'playing' && !isAirborne && Math.random() < 0.55) {
    emitSpray(shipWorldX + (Math.random() > 0.5 ? 0.9 : -0.9), 0.15, -2.6, 1, 3.2, 3.2);
  }

  const bob = Math.sin(clockSec * 3.6) * 0.22;
  shipPivot.position.set(shipWorldX, bob + jumpHeight, 0);

  const targetRoll = -p.steer * 0.24 + Math.sin(clockSec * 2.1) * 0.04;
  shipPivot.rotation.z += (targetRoll - shipPivot.rotation.z) * Math.min(1, dt * 8);
  const targetPitch = isAirborne ? Math.cos(p.jump * Math.PI) * 0.34 : Math.sin(clockSec * 3.1) * 0.045;
  shipPivot.rotation.x += (targetPitch - shipPivot.rotation.x) * Math.min(1, dt * 8);
  shipPivot.rotation.y = -p.steer * 0.14;

  shipPivot.visible = p.invuln <= 0 || Math.sin(clockSec * 36) > 0;
  if (pirateFlagsNode) {
    pirateFlagsNode.rotation.y = Math.sin(clockSec * 6.5) * 0.09;
  }

  lanternLight.intensity = 5.6 + Math.sin(clockSec * 11) * 0.7 + (p.boost > 0 ? 2.5 : 0);

  // Update 3D spray droplets
  for (let i = 0; i < sprayCount; i++) {
    const v = sprayVel[i];
    if (v.life <= 0) {
      sprayPositions[i * 3 + 1] = -99;
      continue;
    }
    v.life -= dt;
    v.vy -= 12.5 * dt;
    sprayPositions[i * 3] += v.vx * dt;
    sprayPositions[i * 3 + 1] += v.vy * dt;
    sprayPositions[i * 3 + 2] += v.vz * dt;
  }
  sprayGeo.attributes.position.needsUpdate = true;
  sprayMat.color.setHex(p.boost > 0 ? 0xffe8a6 : 0xe6fbff);

  // Position gates, reefs, swells & islands
  for (const o of gameState.objects) {
    const dz = (o.z - p.z) * 2.4;
    const relX = (o.lane + courseOffset(o.z) - courseCenter) * config.channelHalfWidth;
    const mesh = o.kind === 'gate' ? gateMeshes.get(o.id) : hazardMeshes.get(o.id);
    if (!mesh) continue;

    const inRange = dz > -36 && dz < 360;
    mesh.visible = inRange;
    if (!inRange) continue;

    mesh.position.set(relX, 0, -dz);
    if (o.kind === 'gate' && o.done && o.passed) {
      mesh.userData.archMesh.material = gatePassedEnergyMat;
    } else if (o.kind === 'rock' && mesh.userData.surf) {
      const pulse = 1.0 + Math.sin(clockSec * 3.5 + o.id) * 0.09;
      mesh.userData.surf.scale.set(pulse, pulse, 1);
    }
  }

  for (const child of worldGroup.children) {
    if (!child.userData.isIsland) continue;
    const dz = (child.userData.zCourse - p.z) * 2.4;
    const inRange = dz > -55 && dz < 420;
    child.visible = inRange;
    if (!inRange) continue;
    const curveX = (courseOffset(child.userData.zCourse) - courseCenter) * config.channelHalfWidth;
    child.position.set(curveX + child.userData.side * child.userData.offset, -0.5, -dz);
  }

  // Animate storm rain
  const rp = rainGeo.attributes.position;
  for (let i = 0; i < rainCount; i++) {
    let y = rp.getY(i) - dt * 28;
    let z = rp.getZ(i) + dt * (uiState === 'playing' ? p.speed * 0.9 : 14);
    if (y < 0) y = 28;
    if (z > 24) z = -48;
    rp.setXYZ(i, rp.getX(i), y, z);
  }
  rp.needsUpdate = true;

  // Dynamic chase camera
  if (uiState === 'title') {
    const orbitX = Math.sin(clockSec * 0.3) * 8.2;
    camera.position.set(orbitX, 5.1, 12.2);
    camera.lookAt(0, 2.5, -5);
  } else {
    const targetFov = p.boost > 0 ? 59 : 50;
    if (Math.abs(camera.fov - targetFov) > 0.1) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6);
      camera.updateProjectionMatrix();
    }
    const shakeX = shake > 0.01 ? (Math.random() - 0.5) * shake : 0;
    const shakeY = shake > 0.01 ? (Math.random() - 0.5) * shake : 0;
    const camX = shipWorldX * 0.72 + shakeX;
    const camY = 5.9 + jumpHeight * 0.35 + shakeY;
    const camZ = 14.0 + (p.boost > 0 ? 1.8 : 0);
    camera.position.lerp(new THREE.Vector3(camX, camY, camZ), Math.min(1, dt * 7));
    camera.lookAt(shipWorldX * 0.84, 2.3 + jumpHeight * 0.25, -28);
  }

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
