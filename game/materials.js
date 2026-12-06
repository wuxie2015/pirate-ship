import * as THREE from 'three';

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

function makeTileableNoise(seed, grid = 32) {
  const rand = mulberry32(seed);
  const data = new Float32Array(grid * grid);
  for (let i = 0; i < data.length; i++) data[i] = rand();

  return function sample(u, v) {
    const x = (((u % 1) + 1) % 1) * grid;
    const y = (((v % 1) + 1) % 1) * grid;
    const x0 = Math.floor(x) % grid;
    const y0 = Math.floor(y) % grid;
    const x1 = (x0 + 1) % grid;
    const y1 = (y0 + 1) % grid;
    const fx = x - Math.floor(x);
    const fy = y - Math.floor(y);
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const n00 = data[y0 * grid + x0];
    const n10 = data[y0 * grid + x1];
    const n01 = data[y1 * grid + x0];
    const n11 = data[y1 * grid + x1];
    const nx0 = n00 + (n10 - n00) * ux;
    const nx1 = n01 + (n11 - n01) * ux;
    return nx0 + (nx1 - nx0) * uy;
  };
}

function fbmTile(n1, n2, n3, n4, u, v) {
  return (
    n1(u, v) * 0.5 +
    n2(u * 2, v * 2) * 0.25 +
    n3(u * 4, v * 4) * 0.14 +
    n4(u * 8, v * 8) * 0.07
  ) / 0.96;
}

function heightToNormalCanvas(hBuf, size, strength = 2.4) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const at = (x, y) => hBuf[((y + size) % size) * size + ((x + size) % size)];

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
  return c;
}

function makeTex(canvas, { srgb = true, repeat = [1, 1], aniso = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = aniso;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Seamless multi-octave capillary water normal map (512x512).
 * Sampled at two scrolling UV scales in ocean.js for crisp sparkling ripples.
 */
function createOceanNormalMap(maxAniso) {
  const size = 512;
  const n1 = makeTileableNoise(101, 8);
  const n2 = makeTileableNoise(202, 16);
  const n3 = makeTileableNoise(303, 32);
  const n4 = makeTileableNoise(404, 64);
  const hBuf = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Combine directional capillary wavelets with multi-octave FBM
      const w1 = Math.sin((u * 6 + v * 2) * Math.PI * 2) * 0.14;
      const w2 = Math.sin((u * 4 - v * 5) * Math.PI * 2) * 0.11;
      const w3 = Math.cos((u * 11 + v * 9) * Math.PI * 2) * 0.05;
      const f = fbmTile(n1, n2, n3, n4, u, v);
      const ridge = 1.0 - Math.abs(n3(u * 3, v * 3) * 2 - 1);
      hBuf[y * size + x] = f * 0.62 + ridge * 0.18 + w1 + w2 + w3;
    }
  }
  const cNorm = heightToNormalCanvas(hBuf, size, 2.8);
  return makeTex(cNorm, { srgb: false, repeat: [1, 1], aniso: maxAniso });
}

/**
 * Seamless lacy cellular sea-foam texture (256x256).
 * Uses tileable Voronoi cellular ridges + FBM wisps so foam looks frothy & web-like, not blurry.
 */
function createCellularFoamMap(maxAniso) {
  const size = 256;
  const cells = 12;
  const rand = mulberry32(777);
  const pts = [];
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      pts.push([cx + 0.15 + rand() * 0.7, cy + 0.15 + rand() * 0.7]);
    }
  }
  const n1 = makeTileableNoise(711, 16);
  const n2 = makeTileableNoise(733, 32);

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const py = v * cells;
    const cy0 = Math.floor(py);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const px = u * cells;
      const cx0 = Math.floor(px);

      let d1 = 99;
      let d2 = 99;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const ncx = (cx0 + ox + cells) % cells;
          const ncy = (cy0 + oy + cells) % cells;
          const p = pts[ncy * cells + ncx];
          const dx = p[0] + (cx0 + ox - ncx) - px;
          const dy = p[1] + (cy0 + oy - ncy) - py;
          const dist = Math.hypot(dx, dy);
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
          } else if (dist < d2) {
            d2 = dist;
          }
        }
      }

      // Thin web-like bubble edges where d2 - d1 is small
      const edge = 1.0 - Math.min(1, (d2 - d1) * 2.9);
      const web = Math.pow(Math.max(0, edge), 1.45);
      const wisp = n1(u * 2, v * 2) * 0.6 + n2(u * 4, v * 4) * 0.4;
      const val = Math.min(1, Math.max(0, web * 0.78 + wisp * 0.46 - 0.12));

      const idx = (y * size + x) * 4;
      const b = Math.round(val * 255);
      d[idx] = b;
      d[idx + 1] = b;
      d[idx + 2] = b;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return makeTex(c, { srgb: false, repeat: [1, 1], aniso: maxAniso });
}

/**
 * Seamless Volcanic Basalt Cliff PBR (albedo + normal + roughness).
 * Layered horizontal sedimentary/volcanic strata, vertical cracks, and subtle lichen highlights.
 */
function createBasaltCliffPBR(maxAniso, wet = false) {
  const size = 256;
  const seed = wet ? 911 : 511;
  const n1 = makeTileableNoise(seed, 8);
  const n2 = makeTileableNoise(seed + 17, 16);
  const n3 = makeTileableNoise(seed + 37, 32);
  const n4 = makeTileableNoise(seed + 59, 64);

  const cAlb = document.createElement('canvas');
  cAlb.width = size;
  cAlb.height = size;
  const ctxA = cAlb.getContext('2d');
  const imgA = ctxA.createImageData(size, size);

  const cRough = document.createElement('canvas');
  cRough.width = size;
  cRough.height = size;
  const ctxR = cRough.getContext('2d');
  const imgR = ctxR.createImageData(size, size);

  const hBuf = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = n1(u, v) * 0.14;
      // Horizontal basalt strata + vertical columnar fractures
      const strata = Math.sin((v * 9 + warp * 5) * Math.PI * 2) * 0.5 + 0.5;
      const crack = 1.0 - Math.pow(Math.abs(n2(u * 2.5 + warp, v * 1.2) * 2 - 1), 0.35);
      const detail = fbmTile(n1, n2, n3, n4, u, v);
      const h = Math.max(0, Math.min(1, detail * 0.55 + strata * 0.25 + (1 - crack) * 0.25));
      hBuf[y * size + x] = h;

      const idx = (y * size + x) * 4;
      const base = wet ? 0.42 + h * 0.38 : 0.62 + h * 0.36;
      const crevice = 1.0 - crack * 0.38;
      // Slight salt/barnacle speckles on wet reefs
      const speck = wet && n4(u * 6, v * 6) > 0.82 ? 0.22 : 0;

      imgA.data[idx] = Math.round(Math.min(1, (base * crevice + speck)) * 228);
      imgA.data[idx + 1] = Math.round(Math.min(1, (base * crevice + speck)) * 234);
      imgA.data[idx + 2] = Math.round(Math.min(1, (base * crevice + speck)) * 242);
      imgA.data[idx + 3] = 255;

      const rVal = wet
        ? Math.max(0.16, Math.min(0.65, 0.26 + (1 - h) * 0.22 + speck * 0.8))
        : Math.max(0.55, Math.min(0.96, 0.72 + (1 - h) * 0.2));
      const rb = Math.round(rVal * 255);
      imgR.data[idx] = rb;
      imgR.data[idx + 1] = rb;
      imgR.data[idx + 2] = rb;
      imgR.data[idx + 3] = 255;
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxR.putImageData(imgR, 0, 0);

  const cNorm = heightToNormalCanvas(hBuf, size, wet ? 3.2 : 2.8);
  const rep = wet ? [3, 3] : [4, 4];
  return {
    map: makeTex(cAlb, { srgb: true, repeat: rep, aniso: maxAniso }),
    normalMap: makeTex(cNorm, { srgb: false, repeat: rep, aniso: maxAniso }),
    roughnessMap: makeTex(cRough, { srgb: false, repeat: rep, aniso: maxAniso }),
  };
}

/**
 * Weathered Sea-Fortress Stone Masonry PBR (for checkpoint watchtowers & lighthouses).
 */
function createStoneMasonryPBR(maxAniso) {
  const size = 256;
  const n1 = makeTileableNoise(801, 16);
  const n2 = makeTileableNoise(809, 32);
  const n3 = makeTileableNoise(821, 64);

  const cAlb = document.createElement('canvas');
  cAlb.width = size;
  cAlb.height = size;
  const ctxA = cAlb.getContext('2d');
  const imgA = ctxA.createImageData(size, size);

  const hBuf = new Float32Array(size * size);
  const rows = 8;
  const cols = 4;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * rows);
    const rv = (v * rows) % 1;
    const xOff = (row % 2) * 0.5;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cu = ((u * cols + xOff) % 1);
      const colIdx = Math.floor((u * cols + xOff)) % cols;

      const mortarV = Math.min(rv, 1 - rv) < 0.08 ? Math.min(rv, 1 - rv) / 0.08 : 1;
      const mortarU = Math.min(cu, 1 - cu) < 0.045 ? Math.min(cu, 1 - cu) / 0.045 : 1;
      const mortar = Math.min(mortarV, mortarU);

      const blockTone = 0.78 + (((row * 17 + colIdx * 31) % 9) / 9) * 0.24;
      const grain = n1(u * 2, v * 2) * 0.5 + n2(u * 4, v * 4) * 0.35 + n3(u * 8, v * 8) * 0.15;
      const moss = Math.max(0, n1(u * 1.5, v * 1.5) - 0.58) * 1.6;

      const h = (0.3 + grain * 0.65) * (0.25 + mortar * 0.75);
      hBuf[y * size + x] = h;

      const lum = blockTone * (0.72 + grain * 0.32) * (0.45 + mortar * 0.55);
      const idx = (y * size + x) * 4;
      imgA.data[idx] = Math.round(Math.min(1, lum * (1 - moss * 0.35)) * 126);
      imgA.data[idx + 1] = Math.round(Math.min(1, lum * (1 + moss * 0.22)) * 136);
      imgA.data[idx + 2] = Math.round(Math.min(1, lum * (1 - moss * 0.25)) * 144);
      imgA.data[idx + 3] = 255;
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  const cNorm = heightToNormalCanvas(hBuf, size, 3.0);

  return {
    map: makeTex(cAlb, { srgb: true, repeat: [2, 3], aniso: maxAniso }),
    normalMap: makeTex(cNorm, { srgb: false, repeat: [2, 3], aniso: maxAniso }),
  };
}

/**
 * Tattered Crimson & Gold Pirate Pennant Texture (with alpha frayed tail).
 */
function createPiratePennantTexture(maxAniso) {
  const w = 256;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  // Swallowtail pirate pennant shape
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, 12);
  ctx.lineTo(w - 8, 22);
  ctx.lineTo(w - 58, h * 0.5);
  ctx.lineTo(w - 14, h - 20);
  ctx.lineTo(0, h - 12);
  ctx.closePath();
  ctx.clip();

  // Weathered crimson-burgundy cloth gradient
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#7c1718');
  grad.addColorStop(0.55, '#a82220');
  grad.addColorStop(1, '#5a1112');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Gold woven trim stripes top & bottom
  ctx.fillStyle = '#d9a441';
  ctx.fillRect(0, 18, w, 6);
  ctx.fillRect(0, h - 24, w, 6);

  // Woven cloth texture lines
  ctx.strokeStyle = 'rgba(0,0,0,0.16)';
  ctx.lineWidth = 1;
  for (let y = 0; y < h; y += 4) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Stylized nautical compass rose / skull emblem
  ctx.save();
  ctx.translate(78, h * 0.5);
  ctx.fillStyle = '#f2d99b';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const r = i % 2 === 0 ? 24 : 9;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#7c1718';
  ctx.beginPath();
  ctx.arc(0, 0, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Organic multi-puff sea-mist / spray cloudlet sprite texture.
 * Looks like real billowing ocean spray droplets instead of flat glowing dots.
 */
function createSprayCloudletTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const rand = mulberry32(4242);
  const puffs = [
    { x: 64, y: 64, r: 42, a: 0.42 },
    { x: 48, y: 58, r: 30, a: 0.34 },
    { x: 80, y: 60, r: 28, a: 0.32 },
    { x: 62, y: 46, r: 26, a: 0.3 },
    { x: 60, y: 78, r: 27, a: 0.28 },
  ];
  for (let i = 0; i < 10; i++) {
    const ang = rand() * Math.PI * 2;
    const dist = 12 + rand() * 24;
    puffs.push({
      x: 64 + Math.cos(ang) * dist,
      y: 64 + Math.sin(ang) * dist,
      r: 10 + rand() * 14,
      a: 0.16 + rand() * 0.16,
    });
  }

  for (const p of puffs) {
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
    g.addColorStop(0, `rgba(255,255,255,${p.a})`);
    g.addColorStop(0.55, `rgba(232,248,255,${p.a * 0.45})`);
    g.addColorStop(1, 'rgba(220,242,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createGlowSpriteTex(innerRgba, midRgba) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, innerRgba);
  g.addColorStop(0.28, midRgba);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createGateNumberTexture(numStr) {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 80;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 160, 80);

  // Brass-rimmed nautical plaque
  ctx.fillStyle = 'rgba(7, 22, 30, 0.84)';
  ctx.beginPath();
  ctx.roundRect(14, 10, 132, 60, 12);
  ctx.fill();

  const border = ctx.createLinearGradient(14, 10, 146, 70);
  border.addColorStop(0, '#7bf5cf');
  border.addColorStop(0.5, '#f4c76b');
  border.addColorStop(1, '#7bf5cf');
  ctx.strokeStyle = border;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#effffa';
  ctx.font = '800 34px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numStr, 80, 42);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildGameMaterials(renderer) {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const oceanNormalMap = createOceanNormalMap(maxAniso);
  const cellularFoamMap = createCellularFoamMap(maxAniso);
  const basaltCliffPBR = createBasaltCliffPBR(maxAniso, false);
  const wetReefPBR = createBasaltCliffPBR(maxAniso, true);
  const masonryPBR = createStoneMasonryPBR(maxAniso);
  const pennantMap = createPiratePennantTexture(maxAniso);
  const sprayCloudTex = createSprayCloudletTexture();
  const amberGlowTex = createGlowSpriteTex('rgba(255,244,210,0.95)', 'rgba(255,152,48,0.38)');
  const emeraldGlowTex = createGlowSpriteTex('rgba(225,255,245,0.92)', 'rgba(66,240,190,0.35)');

  const islandRockMat = new THREE.MeshStandardMaterial({
    map: basaltCliffPBR.map,
    normalMap: basaltCliffPBR.normalMap,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughnessMap: basaltCliffPBR.roughnessMap,
    roughness: 0.88,
    metalness: 0.06,
    vertexColors: true,
    envMapIntensity: 0.85,
  });

  const wetReefMat = new THREE.MeshStandardMaterial({
    map: wetReefPBR.map,
    normalMap: wetReefPBR.normalMap,
    normalScale: new THREE.Vector2(1.75, 1.75),
    roughnessMap: wetReefPBR.roughnessMap,
    roughness: 0.32,
    metalness: 0.14,
    vertexColors: true,
    envMapIntensity: 1.45,
  });

  const stoneTowerMat = new THREE.MeshStandardMaterial({
    map: masonryPBR.map,
    normalMap: masonryPBR.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughness: 0.86,
    metalness: 0.05,
    envMapIntensity: 0.9,
  });

  const agedTimberMat = new THREE.MeshStandardMaterial({
    color: 0x4c301d,
    roughness: 0.82,
    metalness: 0.04,
    envMapIntensity: 0.8,
  });

  const wroughtIronMat = new THREE.MeshStandardMaterial({
    color: 0x262a30,
    roughness: 0.42,
    metalness: 0.86,
    envMapIntensity: 1.5,
  });

  const pineFoliageMat = new THREE.MeshStandardMaterial({
    color: 0x162b22,
    roughness: 0.9,
    metalness: 0.02,
    envMapIntensity: 0.65,
  });

  return {
    oceanNormalMap,
    cellularFoamMap,
    pennantMap,
    sprayCloudTex,
    amberGlowTex,
    emeraldGlowTex,
    islandRockMat,
    wetReefMat,
    stoneTowerMat,
    agedTimberMat,
    wroughtIronMat,
    pineFoliageMat,
  };
}
