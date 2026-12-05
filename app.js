import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import {
  buildShipPBRPalette,
  enhanceShipMaterial,
  applyMaterialDetailMode,
  ensureMeshUVs,
  createGlowSpriteTexture,
} from './textures.js';
import { createOcean } from './ocean.js';

const viewport = document.getElementById('viewport');
const loaderEl = document.getElementById('loader');
const loaderText = document.getElementById('loader-text');
const statMeshes = document.getElementById('stat-meshes');
const statTris = document.getElementById('stat-tris');
const statFps = document.getElementById('stat-fps');

// Camera presets around the ship (ship spans X:[-6.5, 8.4], Y:[-1.6, 10.6], Z:[-3.2, 3.2])
const POSES = {
  hero: { pos: [12.5, 8.2, 18.8], target: [0.3, 3.6, 0.0] },
  side: { pos: [0.4, 4.4, 22.8], target: [0.4, 3.8, 0.0] },
  bow: { pos: [14.8, 4.8, 7.6], target: [1.6, 3.4, 0.0] },
  stern: { pos: [-14.2, 5.8, 11.4], target: [-2.6, 2.5, 0.0] },
  deck: { pos: [3.2, 3.9, 5.2], target: [-2.2, 1.8, 0.0] },
  top: { pos: [0.4, 25.5, 0.08], target: [0.4, 3.2, 0.0] },
};

// Lighting & environment presets
const ENVS = {
  dusk: {
    sky: { turbidity: 8.5, rayleigh: 2.8, mieCoefficient: 0.008, mieDirectionalG: 0.86, elevation: 9, azimuth: 142 },
    sunColor: 0xffc78a,
    sunIntensity: 3.3,
    hemiSky: 0x8ea8cf,
    hemiGround: 0x3b2c25,
    hemiIntensity: 1.05,
    fillColor: 0x6f95c4,
    fillIntensity: 1.15,
    rimColor: 0xffb36c,
    rimIntensity: 0.85,
    fogColor: 0x383a4a,
    fogDensity: 0.0062,
    ocean: {
      deep: 0x061928,
      shallow: 0x164154,
      sky: 0x3a496b,
      horizon: 0x73565e,
      sun: 0xffc27e,
    },
    exposure: 1.12,
    bloomStrength: 0.24,
    lanternBoost: 1.15,
    showOcean: true,
    useStudioEnv: false,
  },
  daylight: {
    sky: { turbidity: 4.0, rayleigh: 1.4, mieCoefficient: 0.004, mieDirectionalG: 0.8, elevation: 34, azimuth: 128 },
    sunColor: 0xfff5e4,
    sunIntensity: 3.6,
    hemiSky: 0xbcd8f8,
    hemiGround: 0x5c4f42,
    hemiIntensity: 1.25,
    fillColor: 0x8ec0ec,
    fillIntensity: 1.05,
    rimColor: 0xfff0d4,
    rimIntensity: 0.55,
    fogColor: 0x8db2cf,
    fogDensity: 0.0038,
    ocean: {
      deep: 0x052842,
      shallow: 0x0e5e7a,
      sky: 0x5d94c7,
      horizon: 0xa4c4db,
      sun: 0xfff3d6,
    },
    exposure: 1.04,
    bloomStrength: 0.14,
    lanternBoost: 0.55,
    showOcean: true,
    useStudioEnv: false,
  },
  moonlight: {
    sky: { turbidity: 10.0, rayleigh: 0.45, mieCoefficient: 0.004, mieDirectionalG: 0.72, elevation: 6, azimuth: -135 },
    sunColor: 0x9ec0f2,
    sunIntensity: 1.9,
    hemiSky: 0x304a73,
    hemiGround: 0x101622,
    hemiIntensity: 0.85,
    fillColor: 0x3f6496,
    fillIntensity: 0.75,
    rimColor: 0x7ca7e8,
    rimIntensity: 0.95,
    fogColor: 0x0e1828,
    fogDensity: 0.0075,
    ocean: {
      deep: 0x020a14,
      shallow: 0x071f33,
      sky: 0x10223b,
      horizon: 0x182b44,
      sun: 0xb7d4ff,
    },
    exposure: 1.18,
    bloomStrength: 0.36,
    lanternBoost: 1.85,
    showOcean: true,
    useStudioEnv: false,
  },
  studio: {
    sky: null,
    sunColor: 0xfff4e2,
    sunIntensity: 2.8,
    hemiSky: 0xdce6f5,
    hemiGround: 0x453930,
    hemiIntensity: 1.15,
    fillColor: 0xaec5e3,
    fillIntensity: 1.25,
    rimColor: 0xf5d6a8,
    rimIntensity: 0.85,
    fogColor: 0x18202c,
    fogDensity: 0.003,
    ocean: null,
    exposure: 1.16,
    bloomStrength: 0.16,
    lanternBoost: 0.95,
    showOcean: false,
    useStudioEnv: true,
  },
};

// State
const state = {
  env: 'dusk',
  detailMaterials: true,
  oceanMotion: true,
  bloom: true,
  wireframe: false,
  autoOrbit: false,
  ultraShadow: false,
};

// Renderer
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(viewport.clientWidth, viewport.clientHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
viewport.appendChild(renderer.domElement);

// Scene & Camera
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x383a4a, 0.0062);

const camera = new THREE.PerspectiveCamera(
  38,
  viewport.clientWidth / Math.max(1, viewport.clientHeight),
  0.08,
  400
);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 2.6;
controls.maxDistance = 48;
controls.maxPolarAngle = Math.PI * 0.495;
controls.autoRotateSpeed = 0.55;

// Post-processing
const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(viewport.clientWidth, viewport.clientHeight),
  0.24,
  0.55,
  0.88
);
composer.addPass(bloomPass);

const outputPass = new OutputPass();
composer.addPass(outputPass);

// Procedural Sky & PMREM Environment
const pmremGenerator = new THREE.PMREMGenerator(renderer);
pmremGenerator.compileEquirectangularShader();

const sky = new Sky();
sky.scale.setScalar(260);
scene.add(sky);

const studioEnvTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
let currentSkyEnvRT = null;

// Lights
const hemiLight = new THREE.HemisphereLight(0x8ea8cf, 0x3b2c25, 1.05);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xffc78a, 3.3);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 60;
const shadowBound = 13.5;
sunLight.shadow.camera.left = -shadowBound;
sunLight.shadow.camera.right = shadowBound;
sunLight.shadow.camera.top = shadowBound;
sunLight.shadow.camera.bottom = -shadowBound;
sunLight.shadow.bias = -0.00035;
sunLight.shadow.normalBias = 0.025;
scene.add(sunLight);

const fillLight = new THREE.DirectionalLight(0x6f95c4, 1.15);
fillLight.position.set(-14, 9, -12);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xffb36c, 0.85);
rimLight.position.set(-16, 6, 12);
scene.add(rimLight);

// Studio shadow catcher floor (only visible in Studio mode)
const studioFloor = new THREE.Mesh(
  new THREE.CircleGeometry(28, 64),
  new THREE.ShadowMaterial({ opacity: 0.34 })
);
studioFloor.rotation.x = -Math.PI / 2;
studioFloor.position.y = -1.64;
studioFloor.receiveShadow = true;
studioFloor.visible = false;
scene.add(studioFloor);

// Animated Ocean
const ocean = createOcean();
scene.add(ocean.mesh);

// Ambient Sea Spray / Warm Ember Particles
function createAtmosphereParticles() {
  const count = 220;
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 34;
    positions[i * 3 + 1] = -0.2 + Math.random() * 11.5;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 24;
    phases[i] = Math.random() * Math.PI * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  const mat = new THREE.PointsMaterial({
    color: 0xffe4bc,
    size: 0.09,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.userData.phases = phases;
  return pts;
}

const particles = createAtmosphereParticles();
scene.add(particles);

// Ship container (for smooth ocean buoyancy rocking)
const shipPivot = new THREE.Group();
scene.add(shipPivot);

const enhancedMaterials = new Set();
const lanternLights = [];
const lanternSprites = [];
let flagsGroup = null;

// Build PBR procedural texture library
const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
const pbrPalette = buildShipPBRPalette(maxAniso);
const glowSpriteTex = createGlowSpriteTexture(128);

// Apply environment preset
function applyEnvironment(envKey) {
  state.env = envKey;
  const cfg = ENVS[envKey];

  // Update chip UI
  document.querySelectorAll('[data-env]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.env === envKey));
  });

  if (cfg.useStudioEnv) {
    sky.visible = false;
    scene.background = new THREE.Color(0x18202c);
    scene.environment = studioEnvTex;
    sunLight.position.set(14, 22, 16);
    studioFloor.visible = true;
    controls.maxPolarAngle = Math.PI * 0.62;
  } else {
    sky.visible = true;
    scene.background = null;
    studioFloor.visible = false;
    controls.maxPolarAngle = Math.PI * 0.495;

    const u = sky.material.uniforms;
    u.turbidity.value = cfg.sky.turbidity;
    u.rayleigh.value = cfg.sky.rayleigh;
    u.mieCoefficient.value = cfg.sky.mieCoefficient;
    u.mieDirectionalG.value = cfg.sky.mieDirectionalG;

    const phi = THREE.MathUtils.degToRad(90 - cfg.sky.elevation);
    const theta = THREE.MathUtils.degToRad(cfg.sky.azimuth);
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
    u.sunPosition.value.copy(sunDir);

    sunLight.position.copy(sunDir).multiplyScalar(28);
    if (sunLight.position.y < 6) sunLight.position.y = 6; // Keep crisp shadow projection angle

    // Generate live IBL environment from Sky so gold/iron/glass reflect the real sky
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(100);
    envSky.material.uniforms.turbidity.value = cfg.sky.turbidity;
    envSky.material.uniforms.rayleigh.value = cfg.sky.rayleigh;
    envSky.material.uniforms.mieCoefficient.value = cfg.sky.mieCoefficient;
    envSky.material.uniforms.mieDirectionalG.value = cfg.sky.mieDirectionalG;
    envSky.material.uniforms.sunPosition.value.copy(sunDir);
    envScene.add(envSky);

    if (currentSkyEnvRT) currentSkyEnvRT.dispose();
    currentSkyEnvRT = pmremGenerator.fromScene(envScene, 0.04);
    scene.environment = currentSkyEnvRT.texture;

    if (cfg.ocean) {
      ocean.uniforms.uSunDir.value.copy(sunDir);
      ocean.uniforms.uSunColor.value.setHex(cfg.ocean.sun);
      ocean.uniforms.uDeepColor.value.setHex(cfg.ocean.deep);
      ocean.uniforms.uShallowColor.value.setHex(cfg.ocean.shallow);
      ocean.uniforms.uSkyColor.value.setHex(cfg.ocean.sky);
      ocean.uniforms.uHorizonColor.value.setHex(cfg.ocean.horizon);
      ocean.uniforms.uFogDensity.value = cfg.fogDensity * 1.1;
    }
  }

  sunLight.color.setHex(cfg.sunColor);
  sunLight.intensity = cfg.sunIntensity;
  hemiLight.color.setHex(cfg.hemiSky);
  hemiLight.groundColor.setHex(cfg.hemiGround);
  hemiLight.intensity = cfg.hemiIntensity;
  fillLight.color.setHex(cfg.fillColor);
  fillLight.intensity = cfg.fillIntensity;
  rimLight.color.setHex(cfg.rimColor);
  rimLight.intensity = cfg.rimIntensity;

  scene.fog.color.setHex(cfg.fogColor);
  scene.fog.density = cfg.fogDensity;

  renderer.toneMappingExposure = cfg.exposure;
  bloomPass.strength = state.bloom ? cfg.bloomStrength : 0;

  ocean.mesh.visible = cfg.showOcean && state.oceanMotion;
  particles.visible = cfg.showOcean && state.oceanMotion;
  particles.material.color.setHex(envKey === 'moonlight' ? 0x9ec8ff : 0xffe4bc);

  // Adjust lantern brightness per time-of-day
  for (const item of lanternLights) {
    item.baseIntensity = item.defaultIntensity * cfg.lanternBoost;
  }
  for (const sprite of lanternSprites) {
    sprite.material.opacity = Math.min(0.95, 0.55 * cfg.lanternBoost);
  }
}

// Smooth camera fly-to transition
let camAnim = null;
function setPose(poseKey, instant = false) {
  const pose = POSES[poseKey];
  if (!pose) return;

  document.querySelectorAll('[data-pose]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.pose === poseKey));
  });

  const aspectAdjust = Math.max(1, 0.92 / camera.aspect);
  const targetVec = new THREE.Vector3(...pose.target);
  const posVec = new THREE.Vector3(...pose.pos)
    .sub(targetVec)
    .multiplyScalar(aspectAdjust)
    .add(targetVec);

  if (instant) {
    camera.position.copy(posVec);
    controls.target.copy(targetVec);
    controls.update();
    camAnim = null;
  } else {
    camAnim = {
      startPos: camera.position.clone(),
      endPos: posVec,
      startTarget: controls.target.clone(),
      endTarget: targetVec,
      progress: 0,
      duration: 0.72,
    };
  }
}

controls.addEventListener('start', () => {
  camAnim = null;
  document.querySelectorAll('[data-pose]').forEach((btn) => {
    btn.setAttribute('aria-pressed', 'false');
  });
});

// Load Pirate_Ship.glb
const gltfLoader = new GLTFLoader();
loaderText.textContent = '正在载入高精度双桅海盗船模型与 PBR 材质…';

gltfLoader.load(
  './Pirate_Ship.glb',
  (gltf) => {
    const model = gltf.scene;
    shipPivot.add(model);

    let meshCount = 0;
    let triCount = 0;

    model.updateMatrixWorld(true);

    model.traverse((obj) => {
      if (obj.name === 'Flags') {
        flagsGroup = obj;
      }

      if (obj.isMesh) {
        meshCount++;
        const geom = obj.geometry;
        if (geom) {
          ensureMeshUVs(geom, 0.7);
          if (geom.index) {
            triCount += Math.floor(geom.index.count / 3);
          } else if (geom.attributes.position) {
            triCount += Math.floor(geom.attributes.position.count / 3);
          }
        }

        obj.castShadow = true;
        obj.receiveShadow = true;

        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat) continue;
          enhanceShipMaterial(mat, pbrPalette);
          enhancedMaterials.add(mat);

          // Attach real point lights + glow halos to stern lantern glazing
          if ((mat.name || '').toLowerCase() === 'lamp') {
            const box = new THREE.Box3().setFromObject(obj);
            const center = box.getCenter(new THREE.Vector3());

            const pt = new THREE.PointLight(0xffa43c, 3.2, 9.5, 1.7);
            pt.position.copy(center);
            shipPivot.add(pt);
            lanternLights.push({
              light: pt,
              defaultIntensity: 3.2,
              baseIntensity: 3.2,
              phase: Math.random() * 10,
            });

            const spMat = new THREE.SpriteMaterial({
              map: glowSpriteTex,
              color: 0xffc068,
              transparent: true,
              opacity: 0.65,
              depthWrite: false,
              blending: THREE.AdditiveBlending,
            });
            const sprite = new THREE.Sprite(spMat);
            sprite.position.copy(center);
            sprite.scale.set(1.15, 1.15, 1.15);
            shipPivot.add(sprite);
            lanternSprites.push(sprite);
          }
        }
      }
    });

    // Subtle warm interior stern cabin glow
    const cabinLight = new THREE.PointLight(0xff9c38, 1.8, 7.5, 1.8);
    cabinLight.position.set(-5.2, 1.5, 0);
    shipPivot.add(cabinLight);
    lanternLights.push({
      light: cabinLight,
      defaultIntensity: 1.8,
      baseIntensity: 1.8,
      phase: 2.3,
    });

    if (statMeshes) statMeshes.textContent = meshCount.toLocaleString();
    if (statTris) statTris.textContent = triCount.toLocaleString();

    applyEnvironment('dusk');
    setPose('hero', true);

    loaderEl.classList.add('hidden');
    document.documentElement.dataset.ready = 'true';
  },
  (evt) => {
    if (evt.total > 0) {
      const pct = Math.round((evt.loaded / evt.total) * 100);
      loaderText.textContent = `正在载入双桅海盗船 (${pct}%)…`;
    }
  },
  (err) => {
    console.error('Failed to load Pirate_Ship.glb:', err);
    loaderText.textContent = '模型载入失败，请检查控制台日志。';
  }
);

// UI bindings
document.querySelectorAll('[data-pose]').forEach((btn) => {
  btn.addEventListener('click', () => setPose(btn.dataset.pose, false));
});

document.querySelectorAll('[data-env]').forEach((btn) => {
  btn.addEventListener('click', () => applyEnvironment(btn.dataset.env));
});

const toggleDetail = document.getElementById('toggle-detail');
toggleDetail?.addEventListener('change', (e) => {
  state.detailMaterials = e.target.checked;
  for (const mat of enhancedMaterials) {
    applyMaterialDetailMode(mat, state.detailMaterials);
  }
});

const toggleOcean = document.getElementById('toggle-ocean');
toggleOcean?.addEventListener('change', (e) => {
  state.oceanMotion = e.target.checked;
  const cfg = ENVS[state.env];
  ocean.mesh.visible = cfg.showOcean && state.oceanMotion;
  particles.visible = cfg.showOcean && state.oceanMotion;
  if (!state.oceanMotion) {
    shipPivot.position.set(0, 0, 0);
    shipPivot.rotation.set(0, 0, 0);
  }
});

const toggleBloom = document.getElementById('toggle-bloom');
toggleBloom?.addEventListener('change', (e) => {
  state.bloom = e.target.checked;
  bloomPass.strength = state.bloom ? ENVS[state.env].bloomStrength : 0;
});

const toggleShadow = document.getElementById('toggle-shadow');
toggleShadow?.addEventListener('change', (e) => {
  state.ultraShadow = e.target.checked;
  const sz = state.ultraShadow ? 4096 : 2048;
  sunLight.shadow.mapSize.set(sz, sz);
  if (sunLight.shadow.map) {
    sunLight.shadow.map.dispose();
    sunLight.shadow.map = null;
  }
});

const toggleWireframe = document.getElementById('toggle-wireframe');
toggleWireframe?.addEventListener('change', (e) => {
  state.wireframe = e.target.checked;
  for (const mat of enhancedMaterials) {
    mat.wireframe = state.wireframe;
  }
});

const toggleAutoOrbit = document.getElementById('toggle-orbit');
toggleAutoOrbit?.addEventListener('change', (e) => {
  state.autoOrbit = e.target.checked;
  controls.autoRotate = state.autoOrbit;
});

const panelToggle = document.getElementById('panel-toggle');
const envPanel = document.getElementById('env-panel');
panelToggle?.addEventListener('click', () => {
  envPanel.classList.toggle('collapsed');
});

// Resize handling
function handleResize() {
  const w = viewport.clientWidth;
  const h = Math.max(1, viewport.clientHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.setSize(w, h);
}
window.addEventListener('resize', handleResize);

// Animation loop
const clock = new THREE.Clock();
let fpsFrames = 0;
let fpsAccum = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  // FPS counter
  fpsFrames++;
  fpsAccum += dt;
  if (fpsAccum >= 0.5) {
    if (statFps) statFps.textContent = String(Math.round(fpsFrames / fpsAccum));
    fpsFrames = 0;
    fpsAccum = 0;
  }

  // Smooth camera transition
  if (camAnim) {
    camAnim.progress = Math.min(1, camAnim.progress + dt / camAnim.duration);
    const t = 1 - Math.pow(1 - camAnim.progress, 3);
    camera.position.lerpVectors(camAnim.startPos, camAnim.endPos, t);
    controls.target.lerpVectors(camAnim.startTarget, camAnim.endTarget, t);
    if (camAnim.progress >= 1) camAnim = null;
  }

  // Ocean waves & gentle buoyant rocking
  if (state.oceanMotion && ENVS[state.env].showOcean) {
    ocean.uniforms.uTime.value = elapsed;
    shipPivot.position.y = Math.sin(elapsed * 1.1) * 0.08 + Math.sin(elapsed * 0.72) * 0.04;
    shipPivot.rotation.z = Math.sin(elapsed * 0.85) * 0.016;
    shipPivot.rotation.x = Math.cos(elapsed * 0.68) * 0.014;

    // Drift subtle atmospheric particles
    const posAttr = particles.geometry.attributes.position;
    const phases = particles.userData.phases;
    for (let i = 0; i < phases.length; i++) {
      let x = posAttr.getX(i) - dt * 0.65;
      let y = posAttr.getY(i) + Math.sin(elapsed * 1.2 + phases[i]) * dt * 0.12;
      if (x < -17) x = 17;
      if (y > 11.5) y = 0.2;
      posAttr.setXYZ(i, x, y, posAttr.getZ(i));
    }
    posAttr.needsUpdate = true;
  }

  // Subtle flag breeze
  if (flagsGroup && state.oceanMotion) {
    flagsGroup.rotation.y = Math.sin(elapsed * 3.1) * 0.035;
  }

  // Warm flickering candlelight in stern lanterns
  for (const item of lanternLights) {
    const flicker =
      1.0 +
      Math.sin(elapsed * 6.4 + item.phase) * 0.07 +
      Math.sin(elapsed * 13.7 + item.phase * 1.7) * 0.04;
    item.light.intensity = item.baseIntensity * flicker;
  }

  controls.update();

  if (state.bloom) {
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

animate();
