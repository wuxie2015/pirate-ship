import * as THREE from 'three';

/**
 * Deterministic PRNG for crisp, reproducible procedural PBR textures.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 2D value noise with smooth interpolation for organic wood/fabric/metal detail.
 */
function makeNoise2D(seed, gridSize = 64) {
  const rand = mulberry32(seed);
  const grid = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();

  return function sample(x, y) {
    const gx = ((x % gridSize) + gridSize) % gridSize;
    const gy = ((y % gridSize) + gridSize) % gridSize;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = (x0 + 1) % gridSize;
    const y1 = (y0 + 1) % gridSize;
    const sx = gx - x0;
    const sy = gy - y0;
    const ux = sx * sx * (3 - 2 * sx);
    const uy = sy * sy * (3 - 2 * sy);
    const n00 = grid[y0 * gridSize + x0];
    const n10 = grid[y0 * gridSize + x1];
    const n01 = grid[y1 * gridSize + x0];
    const n11 = grid[y1 * gridSize + x1];
    const nx0 = n00 + (n10 - n00) * ux;
    const nx1 = n01 + (n11 - n01) * ux;
    return nx0 + (nx1 - nx0) * uy;
  };
}

function fbm2D(noise, x, y, octaves = 4) {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += noise(x * freq, y * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return val / norm;
}

/**
 * Converts a grayscale height Float32Array [0..1] into a tangent-space NormalMap CanvasTexture.
 */
function heightToNormalTexture(height, size, strength = 2.0, repeat = [1, 1], maxAniso = 8) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const len = Math.hypot(dx, dy, dz) || 1;

      const idx = (y * size + x) * 4;
      d[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round(((dz / len) * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function makeCanvasTexture(canvas, isSRGB, repeat = [1, 1], maxAniso = 8) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates high-detail wooden planking PBR maps (albedo multiplier, normal, roughness).
 */
function createWoodPBR({
  seed = 101,
  size = 512,
  planks = 6,
  grainContrast = 0.24,
  seamDarkness = 0.42,
  roughBase = 0.72,
  roughVar = 0.16,
  normalStrength = 2.4,
  repeat = [2, 2],
  withTrunnels = true,
  maxAniso = 8,
} = {}) {
  const noise = makeNoise2D(seed, 64);
  const fineNoise = makeNoise2D(seed + 77, 128);
  const rand = mulberry32(seed + 19);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');
  const cImg = cCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  const plankHeight = size / planks;
  const plankOffsets = Array.from({ length: planks }, () => ({
    tone: 0.88 + rand() * 0.24,
    phase: rand() * 40,
    jointX: Math.floor((0.15 + rand() * 0.7) * size),
  }));

  for (let y = 0; y < size; y++) {
    const pIdx = Math.min(planks - 1, Math.floor(y / plankHeight));
    const localY = (y % plankHeight) / plankHeight;
    const pInfo = plankOffsets[pIdx];

    // Plank horizontal caulking seam
    const edgeDist = Math.min(localY, 1 - localY);
    const seamFactor = edgeDist < 0.032 ? edgeDist / 0.032 : 1.0;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;

      // Longitudinal wood grain with subtle knots/waves
      const warp = fbm2D(noise, u * 4 + pInfo.phase, v * 12 + pInfo.phase, 3) * 1.4;
      const rings = Math.sin((v * 34 + warp * 5.2 + pInfo.phase) * Math.PI);
      const fiber = fbm2D(fineNoise, u * 6, v * 48, 3);
      const grain = 0.5 + 0.32 * rings + 0.18 * (fiber - 0.5);

      // Butt joint vertical seam per plank
      const jointDist = Math.abs(x - pInfo.jointX);
      const jointFactor = jointDist < 2 ? jointDist / 2 : 1.0;
      const seam = Math.min(seamFactor, jointFactor);

      // Trunnel (wooden peg / nail) near butt joints
      let peg = 1.0;
      let pegHeight = 0;
      if (withTrunnels && Math.abs(x - (pInfo.jointX + 10)) < 3.5) {
        const dy1 = Math.abs(localY - 0.28) * plankHeight;
        const dy2 = Math.abs(localY - 0.72) * plankHeight;
        const dPeg = Math.min(
          Math.hypot(x - (pInfo.jointX + 10), dy1),
          Math.hypot(x - (pInfo.jointX + 10), dy2)
        );
        if (dPeg < 2.8) {
          peg = 0.62;
          pegHeight = -0.18;
        }
      }

      // Albedo brightness around 1.0 so it multiplies cleanly with material.color
      let lum = pInfo.tone * (1.0 - grainContrast * 0.5 + grain * grainContrast) * peg;
      lum *= 1.0 - seamDarkness * (1.0 - seam);
      lum = Math.max(0.25, Math.min(1.18, lum));

      const idx = (y * size + x) * 4;
      // Subtle warm-cool variation in grain
      cImg.data[idx] = Math.min(255, Math.round(lum * 238));
      cImg.data[idx + 1] = Math.min(255, Math.round(lum * 232));
      cImg.data[idx + 2] = Math.min(255, Math.round(lum * 224));
      cImg.data[idx + 3] = 255;

      const h = (grain * 0.55 + fiber * 0.25) * seam + pegHeight;
      height[y * size + x] = h;

      const rough = Math.max(
        0.2,
        Math.min(0.98, roughBase + (0.5 - grain) * roughVar + (1 - seam) * 0.22)
      );
      const rVal = Math.round(rough * 255);
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: makeCanvasTexture(colorCanvas, true, repeat, maxAniso),
    normalMap: heightToNormalTexture(height, size, normalStrength, repeat, maxAniso),
    roughnessMap: makeCanvasTexture(roughCanvas, false, repeat, maxAniso),
  };
}

/**
 * Generates woven canvas sailcloth PBR maps with panel stitching and salt weathering.
 */
function createSailclothPBR({ seed = 303, size = 512, repeat = [3, 3], maxAniso = 8 } = {}) {
  const noise = makeNoise2D(seed, 64);
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');
  const cImg = cCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;

      // Fine linen cross-weave
      const warp = Math.sin(x * 1.55) * 0.5 + 0.5;
      const weft = Math.sin(y * 1.55) * 0.5 + 0.5;
      const weave = (warp * 0.5 + weft * 0.5) * 0.14;

      // Vertical cloth panel stitch seams every 128px
      const panelEdge = Math.min(x % 128, 128 - (x % 128));
      const stitchLine = panelEdge < 2 ? 0.84 : 1.0;
      const stitchBump = panelEdge < 3 ? 0.25 : 0.0;

      // Subtle weathering / folds
      const weather = fbm2D(noise, u * 6, v * 6, 4);
      const lum = (0.86 + weave + (weather - 0.5) * 0.22) * stitchLine;

      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.min(255, Math.round(lum * 242));
      cImg.data[idx + 1] = Math.min(255, Math.round(lum * 238));
      cImg.data[idx + 2] = Math.min(255, Math.round(lum * 232));
      cImg.data[idx + 3] = 255;

      height[y * size + x] = weave * 2.2 + stitchBump + weather * 0.2;

      const rVal = Math.round(Math.min(0.98, 0.82 + (0.5 - weave) * 0.12) * 255);
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: makeCanvasTexture(colorCanvas, true, repeat, maxAniso),
    normalMap: heightToNormalTexture(height, size, 1.8, repeat, maxAniso),
    roughnessMap: makeCanvasTexture(roughCanvas, false, repeat, maxAniso),
  };
}

/**
 * Generates braided hemp rope PBR maps.
 */
function createRopePBR({ seed = 404, size = 256, repeat = [4, 4], maxAniso = 8 } = {}) {
  const noise = makeNoise2D(seed, 32);
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');
  const cImg = cCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const diag = (x * 0.14 + y * 0.24);
      const twist = Math.sin(diag) * 0.5 + 0.5;
      const micro = fbm2D(noise, x / 16, y / 16, 3);
      const lum = 0.72 + twist * 0.34 + (micro - 0.5) * 0.14;

      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.min(255, Math.round(lum * 240));
      cImg.data[idx + 1] = Math.min(255, Math.round(lum * 232));
      cImg.data[idx + 2] = Math.min(255, Math.round(lum * 218));
      cImg.data[idx + 3] = 255;

      height[y * size + x] = twist * 0.7 + micro * 0.3;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  return {
    map: makeCanvasTexture(colorCanvas, true, repeat, maxAniso),
    normalMap: heightToNormalTexture(height, size, 3.0, repeat, maxAniso),
  };
}

/**
 * Generates hammered/brushed metal PBR maps (for cast iron cannons and antique gold trim).
 */
function createMetalPBR({
  seed = 505,
  size = 256,
  roughBase = 0.4,
  roughVar = 0.22,
  normalStrength = 2.0,
  brushed = false,
  repeat = [2, 2],
  maxAniso = 8,
} = {}) {
  const noise = makeNoise2D(seed, 64);
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');
  const cImg = cCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n = brushed
        ? fbm2D(noise, u * 4, v * 28, 3)
        : fbm2D(noise, u * 14, v * 14, 4);
      const pit = fbm2D(noise, u * 28 + 11, v * 28 + 5, 2);

      const lum = 0.84 + n * 0.22 - (pit < 0.28 ? 0.12 : 0);
      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.min(255, Math.round(lum * 244));
      cImg.data[idx + 1] = Math.min(255, Math.round(lum * 242));
      cImg.data[idx + 2] = Math.min(255, Math.round(lum * 240));
      cImg.data[idx + 3] = 255;

      height[y * size + x] = n * 0.65 + pit * 0.35;

      const rough = Math.max(0.12, Math.min(0.92, roughBase + (0.5 - n) * roughVar));
      const rVal = Math.round(rough * 255);
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: makeCanvasTexture(colorCanvas, true, repeat, maxAniso),
    normalMap: heightToNormalTexture(height, size, normalStrength, repeat, maxAniso),
    roughnessMap: makeCanvasTexture(roughCanvas, false, repeat, maxAniso),
  };
}

/**
 * Generates leaded diamond-mullion glass texture for stern cabin windows.
 */
function createWindowPBR({ size = 256, maxAniso = 8 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Deep reflective teal-amber glass gradient
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#4f6d73');
  grad.addColorStop(0.5, '#7c6f58');
  grad.addColorStop(1, '#3b5159');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Warm interior candlelight glow center
  const rad = ctx.createRadialGradient(size * 0.5, size * 0.55, 10, size * 0.5, size * 0.55, size * 0.55);
  rad.addColorStop(0, 'rgba(255, 198, 108, 0.55)');
  rad.addColorStop(1, 'rgba(20, 32, 36, 0.0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, size, size);

  // Subtle leaded diamond muntins
  ctx.strokeStyle = 'rgba(22, 18, 14, 0.65)';
  ctx.lineWidth = 3;
  const step = 42;
  for (let i = -size; i < size * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i, size);
    ctx.lineTo(i + size, 0);
    ctx.stroke();
  }

  return {
    map: makeCanvasTexture(canvas, true, [2, 2], maxAniso),
  };
}

/**
 * Generates soft radial glow sprite texture for stern lanterns.
 */
export function createGlowSpriteTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 240, 195, 1.0)');
  g.addColorStop(0.22, 'rgba(255, 178, 72, 0.72)');
  g.addColorStop(0.55, 'rgba(255, 118, 28, 0.22)');
  g.addColorStop(1, 'rgba(255, 90, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates clean box-projected UVs for any mesh primitive missing TEXCOORD_0
 * so every single part of the 999-mesh ship displays crisp procedural PBR textures.
 */
export function ensureMeshUVs(geometry, scale = 0.65) {
  if (geometry.attributes.uv) return;
  const pos = geometry.attributes.position;
  if (!pos) return;
  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.attributes.normal;
  const uv = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));

    let u, v;
    if (ny >= nx && ny >= nz) {
      u = x * scale;
      v = z * scale;
    } else if (nx >= ny && nx >= nz) {
      u = z * scale;
      v = y * scale;
    } else {
      u = x * scale;
      v = y * scale;
    }
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * Builds the complete PBR material library for all 19 ship material names.
 */
export function buildShipPBRPalette(maxAniso = 8) {
  const hullWood = createWoodPBR({
    seed: 101,
    planks: 6,
    grainContrast: 0.28,
    seamDarkness: 0.45,
    roughBase: 0.72,
    roughVar: 0.18,
    normalStrength: 2.5,
    repeat: [2.2, 2.2],
    maxAniso,
  });

  const darkWood = createWoodPBR({
    seed: 155,
    planks: 5,
    grainContrast: 0.25,
    seamDarkness: 0.42,
    roughBase: 0.68,
    roughVar: 0.2,
    normalStrength: 2.3,
    repeat: [2, 2],
    maxAniso,
  });

  const deckWood = createWoodPBR({
    seed: 212,
    planks: 8,
    grainContrast: 0.24,
    seamDarkness: 0.52,
    roughBase: 0.76,
    roughVar: 0.15,
    normalStrength: 2.7,
    repeat: [3.0, 3.0],
    withTrunnels: true,
    maxAniso,
  });

  const sailPBR = createSailclothPBR({ seed: 303, repeat: [2.8, 2.8], maxAniso });
  const ropePBR = createRopePBR({ seed: 404, repeat: [5, 5], maxAniso });
  const ironPBR = createMetalPBR({
    seed: 505,
    roughBase: 0.44,
    roughVar: 0.24,
    normalStrength: 2.4,
    brushed: false,
    repeat: [2, 2],
    maxAniso,
  });
  const goldPBR = createMetalPBR({
    seed: 606,
    roughBase: 0.28,
    roughVar: 0.16,
    normalStrength: 1.5,
    brushed: true,
    repeat: [2, 2],
    maxAniso,
  });
  const windowPBR = createWindowPBR({ maxAniso });

  return {
    hullWood,
    darkWood,
    deckWood,
    sailPBR,
    ropePBR,
    ironPBR,
    goldPBR,
    windowPBR,
  };
}

/**
 * Enhances a GLTF material in-place (preserving original settings so user can toggle comparison).
 */
export function enhanceShipMaterial(mat, palette) {
  if (!mat || !mat.isMeshStandardMaterial) return;
  if (mat.userData.originalState) return;

  // Save original flat state for instant Before/After comparison
  mat.userData.originalState = {
    roughness: mat.roughness,
    metalness: mat.metalness,
    envMapIntensity: mat.envMapIntensity ?? 1.0,
    emissive: mat.emissive ? mat.emissive.clone() : new THREE.Color(0x000000),
    emissiveIntensity: mat.emissiveIntensity ?? 1.0,
  };

  const name = (mat.name || '').toLowerCase();
  const enhanced = {};

  if (name === 'keel' || name === 'ebony') {
    Object.assign(enhanced, {
      map: palette.darkWood.map,
      normalMap: palette.darkWood.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: palette.darkWood.roughnessMap,
      roughness: 0.72,
      metalness: 0.04,
      envMapIntensity: 0.9,
    });
  } else if (name === 'walnut' || name === 'oak' || name === 'warm') {
    Object.assign(enhanced, {
      map: palette.hullWood.map,
      normalMap: palette.hullWood.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: palette.hullWood.roughnessMap,
      roughness: 0.74,
      metalness: 0.03,
      envMapIntensity: 0.95,
    });
  } else if (name === 'deck' || name === 'decklight' || name === 'deckalt') {
    Object.assign(enhanced, {
      map: palette.deckWood.map,
      normalMap: palette.deckWood.normalMap,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: palette.deckWood.roughnessMap,
      roughness: 0.78,
      metalness: 0.02,
      envMapIntensity: 0.85,
    });
  } else if (name === 'gold' || name === 'highlight') {
    Object.assign(enhanced, {
      map: palette.goldPBR.map,
      normalMap: palette.goldPBR.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: palette.goldPBR.roughnessMap,
      roughness: 0.3,
      metalness: 0.86,
      envMapIntensity: 1.75,
    });
  } else if (name === 'iron') {
    Object.assign(enhanced, {
      map: palette.ironPBR.map,
      normalMap: palette.ironPBR.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: palette.ironPBR.roughnessMap,
      roughness: 0.45,
      metalness: 0.82,
      envMapIntensity: 1.4,
    });
  } else if (name === 'sail' || name === 'sailback' || name === 'stitch' || name === 'banner') {
    Object.assign(enhanced, {
      map: palette.sailPBR.map,
      normalMap: palette.sailPBR.normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: palette.sailPBR.roughnessMap,
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.65,
    });
  } else if (name === 'rope') {
    Object.assign(enhanced, {
      map: palette.ropePBR.map,
      normalMap: palette.ropePBR.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughness: 0.9,
      metalness: 0.0,
      envMapIntensity: 0.6,
    });
  } else if (name === 'window') {
    Object.assign(enhanced, {
      map: palette.windowPBR.map,
      roughness: 0.1,
      metalness: 0.18,
      envMapIntensity: 2.2,
      emissive: new THREE.Color(0xffa642),
      emissiveIntensity: 0.32,
    });
  } else if (name === 'lamp') {
    Object.assign(enhanced, {
      roughness: 0.2,
      metalness: 0.0,
      emissive: new THREE.Color(0xffb44c),
      emissiveIntensity: 2.6,
      envMapIntensity: 1.0,
    });
  } else if (name === 'ivory') {
    Object.assign(enhanced, {
      map: palette.goldPBR.map,
      normalMap: palette.goldPBR.normalMap,
      normalScale: new THREE.Vector2(0.3, 0.3),
      roughness: 0.48,
      metalness: 0.04,
      envMapIntensity: 1.1,
    });
  }

  mat.userData.enhancedState = enhanced;
  applyMaterialDetailMode(mat, true);
}

export function applyMaterialDetailMode(mat, useDetail) {
  if (!mat || !mat.userData.originalState) return;
  const orig = mat.userData.originalState;
  const enh = mat.userData.enhancedState || {};

  if (useDetail) {
    mat.map = enh.map || null;
    mat.normalMap = enh.normalMap || null;
    if (enh.normalScale) mat.normalScale.copy(enh.normalScale);
    mat.roughnessMap = enh.roughnessMap || null;
    mat.roughness = enh.roughness ?? orig.roughness;
    mat.metalness = enh.metalness ?? orig.metalness;
    mat.envMapIntensity = enh.envMapIntensity ?? orig.envMapIntensity;
    mat.emissive.copy(enh.emissive || orig.emissive);
    mat.emissiveIntensity = enh.emissiveIntensity ?? orig.emissiveIntensity;
  } else {
    mat.map = null;
    mat.normalMap = null;
    mat.roughnessMap = null;
    mat.roughness = orig.roughness;
    mat.metalness = orig.metalness;
    mat.envMapIntensity = orig.envMapIntensity;
    mat.emissive.copy(orig.emissive);
    mat.emissiveIntensity = orig.emissiveIntensity;
  }
  mat.needsUpdate = true;
}
