import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  config,
  courseOffset,
  setup as setupLogic,
  applyAction,
} from './logic.js';
import {
  buildShipPBRPalette,
  enhanceShipMaterial,
  ensureMeshUVs,
} from '../textures.js';
import { buildGameMaterials } from './materials.js';
import { createStormOcean } from './ocean.js';
import { createWorldFactory } from './world.js';
import {
  createStormSkyDome,
  createStormRainSystem,
  createSeaSpraySystem,
  createPostProcessing,
} from './weather.js';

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
let boostVisual = 0;
let lightningFlash = 0;
let nextLightning = 5.5;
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
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x182534, 0.0042);

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / Math.max(1, window.innerHeight),
  0.2,
  650
);
camera.position.set(0, 7.2, 15.5);

// --- Cinematic Storm-Sunset Sky Dome + Real PMREM IBL ---
const SUN_DIR = new THREE.Vector3(0.24, 0.15, -0.96).normalize();
const skyDome = createStormSkyDome(SUN_DIR);
scene.add(skyDome.mesh);

const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();
{
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), skyDome.material));
  const envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;
}

// --- Cinematic Three-Point + Hemisphere Storm Lighting ---
const hemiLight = new THREE.HemisphereLight(0x88b4d8, 0x1a242c, 1.15);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xffc98e, 3.3);
sunLight.position.set(18, 24, -36);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 110;
const sb = 22;
sunLight.shadow.camera.left = -sb;
sunLight.shadow.camera.right = sb;
sunLight.shadow.camera.top = sb;
sunLight.shadow.camera.bottom = -sb;
sunLight.shadow.bias = -0.00035;
sunLight.shadow.normalBias = 0.024;
scene.add(sunLight);

const keyBackLight = new THREE.DirectionalLight(0x8ac0eb, 1.6);
keyBackLight.position.set(-18, 16, 24);
scene.add(keyBackLight);

const warmAccentLight = new THREE.DirectionalLight(0xffa95e, 0.92);
warmAccentLight.position.set(20, 10, 14);
scene.add(warmAccentLight);

// --- Procedural PBR Materials, Storm Ocean, Weather & Post-Processing ---
const gameMaterials = buildGameMaterials(renderer);
const shipPBRPalette = buildShipPBRPalette(renderer);

const ocean = createStormOcean(gameMaterials, SUN_DIR);
scene.add(ocean.mesh);

const worldFactory = createWorldFactory(
  gameMaterials,
  ocean.uniforms.uTime,
  SUN_DIR,
  config
);

const rainSystem = createStormRainSystem(380);
scene.add(rainSystem.mesh);

const spraySystem = createSeaSpraySystem(gameMaterials.sprayCloudTex, 200);
scene.add(spraySystem.points);

const seabirds = worldFactory.createSeabirdFlock(14);
scene.add(seabirds.group);

const postFX = createPostProcessing(renderer, scene, camera);

// --- Player 3D Pirate Ship Pivot + Full PBR GLB ---
const shipPivot = new THREE.Group();
scene.add(shipPivot);

const lanternLight = new THREE.PointLight(0xffaa44, 6.2, 18, 1.5);
lanternLight.position.set(0, 2.3, 3.1);
shipPivot.add(lanternLight);

// Soft amber halo sprites behind the stern lanterns
for (const lx of [-0.75, 0.75]) {
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: gameMaterials.amberGlowTex,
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

      const enhancedSet = new Set();
      model.traverse((obj) => {
        if (obj.name === 'Flags') pirateFlagsNode = obj;
        if (!obj.isMesh) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        ensureMeshUVs(obj);
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m || !m.isMeshStandardMaterial || enhancedSet.has(m)) continue;
          enhancedSet.add(m);
          enhanceShipMaterial(m, shipPBRPalette);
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

function rebuildCourseVisuals() {
  while (worldGroup.children.length > 0) {
    worldGroup.remove(worldGroup.children[0]);
  }
  gateMeshes.clear();
  hazardMeshes.clear();

  for (const o of gameState.objects) {
    if (o.kind === 'gate') {
      const m = worldFactory.createGateMesh(o);
      worldGroup.add(m);
      gateMeshes.set(o.id, m);
    } else if (o.kind === 'rock') {
      const m = worldFactory.createReefClusterMesh(o.id * 11.7);
      worldGroup.add(m);
      hazardMeshes.set(o.id, m);
    } else {
      const m = worldFactory.createSwellRampMesh();
      worldGroup.add(m);
      hazardMeshes.set(o.id, m);
    }
  }

  for (let i = 0; i < 34; i++) {
    const zCourse = 36 + i * 38;
    const side = i % 2 === 0 ? -1 : 1;
    const island = worldFactory.createArchipelagoIsland(i);
    island.userData = {
      ...island.userData,
      isIsland: true,
      zCourse,
      side,
      offset: config.channelHalfWidth + 18 + (i % 4) * 6.5,
    };
    worldGroup.add(island);
  }
}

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
  boostVisual = 0;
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
      spraySystem.emit(shipX, 0.25, -1.6, 22, 6.8, 6.2, 2.8);
      showNotice('乘浪跃起！', 0.65);
      playTone(260, 0.2, 'triangle', 0.045, 620);
    } else if (ev.kind === 'wave_boost') {
      spraySystem.emit(shipX, 1.2, 0, 30, 8.2, 7.0, 3.2);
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
      spraySystem.emit(shipX, 0.5, -2.0, 34, 9.8, 7.6, 3.4);
      showNotice('暗礁撞击！船体 -24', 1.2, 'warn');
      playTone(95, 0.24, 'sawtooth', 0.05, 45);
    } else if (ev.kind === 'swell_hit') {
      shake = 0.42;
      spraySystem.emit(shipX, 0.4, -1.5, 20, 6.8, 5.8, 2.8);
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
  postFX.setSize(w, h);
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

const camTargetVec = new THREE.Vector3();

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
    nextLightning = clockSec + 6.5 + Math.random() * 7.5;
  }
  lightningFlash = Math.max(0, lightningFlash - dt * 2.8);
  shake *= Math.exp(-dt * 9);

  const p = gameState.players[gameState.selfId];
  const shipWorldX = p.lane * config.channelHalfWidth;
  const courseCenter = courseOffset(p.z);
  const targetBoost = p.boost > 0 ? 1.0 : 0.0;
  boostVisual += (targetBoost - boostVisual) * Math.min(1, dt * 6);

  skyDome.uniforms.uTime.value = clockSec;
  skyDome.uniforms.uLightning.value = lightningFlash;

  ocean.uniforms.uTime.value = clockSec;
  ocean.uniforms.uScrollZ.value = p.z * 2.4;
  ocean.uniforms.uShipX.value = shipWorldX;
  ocean.uniforms.uShipSpeed.value = p.speed;
  ocean.uniforms.uBoost.value = boostVisual;
  ocean.uniforms.uLightning.value = lightningFlash;

  const jumpHeight = Math.sin(p.jump * Math.PI) * 4.4;
  const isAirborne = p.jump > 0.06;
  if (wasAirborne && !isAirborne && uiState === 'playing') {
    spraySystem.emit(shipWorldX, 0.2, -1.0, 26, 8.8, 6.2, 3.1);
  }
  wasAirborne = isAirborne;

  // Continuous billowing bow spray mist when slicing through waves
  if (uiState === 'playing' && !isAirborne && Math.random() < 0.72) {
    const side = Math.random() > 0.5 ? 1.05 : -1.05;
    spraySystem.emit(shipWorldX + side, 0.18, -2.55, 1, 3.6, 3.0, 2.2);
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

  lanternLight.intensity = 5.6 + Math.sin(clockSec * 11) * 0.7 + boostVisual * 2.5;

  // Update 3D spray cloudlets, stretched storm rain & soaring seabirds
  spraySystem.update(dt, boostVisual > 0.2);
  rainSystem.update(dt, p.speed, uiState === 'playing', lightningFlash);
  seabirds.update(clockSec);

  // Position gates, reefs, breaking swells & archipelago islands
  for (const o of gameState.objects) {
    const dz = (o.z - p.z) * 2.4;
    const relX = (o.lane + courseOffset(o.z) - courseCenter) * config.channelHalfWidth;
    const mesh = o.kind === 'gate' ? gateMeshes.get(o.id) : hazardMeshes.get(o.id);
    if (!mesh) continue;

    const inRange = dz > -36 && dz < 370;
    mesh.visible = inRange;
    if (!inRange) continue;

    mesh.position.set(relX, 0, -dz);
    if (o.kind === 'gate' && o.done && o.passed && !mesh.userData.markedPassed) {
      mesh.userData.markedPassed = true;
      mesh.userData.archMesh.material = worldFactory.passedArchMat;
      if (mesh.userData.flameMats) {
        for (const fm of mesh.userData.flameMats) {
          fm.uniforms.uTint.value.setHex(0xffc966);
        }
      }
    }
  }

  for (const child of worldGroup.children) {
    if (!child.userData.isIsland) continue;
    const dz = (child.userData.zCourse - p.z) * 2.4;
    const inRange = dz > -55 && dz < 440;
    child.visible = inRange;
    if (!inRange) continue;
    const curveX = (courseOffset(child.userData.zCourse) - courseCenter) * config.channelHalfWidth;
    child.position.set(curveX + child.userData.side * child.userData.offset, -0.5, -dz);
    if (child.userData.beamPivot) {
      child.userData.beamPivot.rotation.y += dt * 0.65;
    }
  }

  // Dynamic chase camera
  if (uiState === 'title') {
    const orbitX = Math.sin(clockSec * 0.3) * 8.2;
    camera.position.set(orbitX, 5.1, 12.2);
    camera.lookAt(0, 2.5, -5);
  } else {
    const targetFov = 50 + boostVisual * 9;
    if (Math.abs(camera.fov - targetFov) > 0.08) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6);
      camera.updateProjectionMatrix();
    }
    const shakeX = shake > 0.01 ? (Math.random() - 0.5) * shake : 0;
    const shakeY = shake > 0.01 ? (Math.random() - 0.5) * shake : 0;
    const camX = shipWorldX * 0.72 + shakeX;
    const camY = 5.9 + jumpHeight * 0.35 + shakeY;
    const camZ = 14.0 + boostVisual * 1.8;
    camTargetVec.set(camX, camY, camZ);
    camera.position.lerp(camTargetVec, Math.min(1, dt * 7));
    camera.lookAt(shipWorldX * 0.84, 2.3 + jumpHeight * 0.25, -28);
  }

  postFX.update(clockSec, boostVisual, lightningFlash);
  postFX.composer.render();
}

requestAnimationFrame(animate);
