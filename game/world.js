import * as THREE from 'three';
import { createGateNumberTexture } from './materials.js';

function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function fbm3(x, y, z, octaves = 4) {
  let v = 0;
  let a = 0.5;
  for (let i = 0; i < octaves; i++) {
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
    x *= 2.04; y *= 2.04; z *= 2.04;
    a *= 0.5;
  }
  return v;
}

/**
 * Smooth-shaded, high-subdivision volcanic basalt cliff / reef geometry
 * with terraced strata, ridged crags, proper cylindrical UVs for PBR cliff normal maps,
 * and rich vertex color stratification.
 */
function createSculptedBasaltGeometry(radius, height, seed, detail = 3, isIsland = false) {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ang = Math.atan2(z, x);
    const ny = (y / radius) * 0.5 + 0.5; // 0 bottom .. 1 top

    const n = fbm3(x * 0.16 + seed, y * 0.2 + seed * 1.7, z * 0.16 - seed, 4);
    const ridge = 1.0 - Math.abs(fbm3(x * 0.34 - seed, y * 0.25, z * 0.34 + seed, 3) * 2.0 - 1.0);
    // Volcanic strata terracing
    const terrace = Math.sin(ny * 14.0 + n * 3.2) * 0.065;

    const taper = isIsland
      ? Math.pow(Math.max(0.06, 1.0 - ny * 0.8), 0.72)
      : Math.pow(Math.max(0.12, 1.0 - ny * 0.74), 0.85);

    const cragXZ = taper * (0.76 + n * 0.54 + ridge * 0.34 + terrace);
    x *= cragXZ;
    z *= cragXZ;

    if (y < 0) {
      y *= 0.32;
    } else {
      const peakLift = isIsland ? (0.58 + n * 0.52 + ridge * 0.22) : (0.62 + n * 0.45 + ridge * 0.25);
      y = (y / radius) * height * peakLift;
    }
    pos.setXYZ(i, x, y, z);

    // Clean cylindrical + height UVs so 512px cliff normal/albedo maps tile crisply
    uvs[i * 2] = (ang / (Math.PI * 2) + 0.5) * (isIsland ? 3.5 : 2.0);
    uvs[i * 2 + 1] = y / Math.max(4, height) * (isIsland ? 2.8 : 1.8);

    // Vertex color modulation (multiplied with PBR cliff albedo)
    const hNorm = Math.max(0, Math.min(1, y / Math.max(1, height)));
    let r, g, b;
    if (hNorm < 0.14) {
      // Wet dark obsidian basalt splash zone
      r = 0.24; g = 0.29; b = 0.34;
    } else if (isIsland && hNorm > 0.44 && n > 0.43) {
      // Deep Nordic highland moss & heather
      const mossMix = Math.min(1, (hNorm - 0.44) * 2.6);
      r = 0.46 - mossMix * 0.22;
      g = 0.52 + mossMix * 0.04;
      b = 0.48 - mossMix * 0.16;
    } else {
      // Weathered storm-slate cliff catching warm golden sunset on upper crags
      const sunWarm = hNorm * 0.18;
      r = 0.52 + n * 0.26 + sunWarm;
      g = 0.54 + n * 0.24 + sunWarm * 0.55;
      b = 0.60 + n * 0.22;
    }
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Animated crashing surf ring shader (replaces flat cyan RingGeometry).
 * Produces radially pulsing frothy cellular whitewater breaking around islands & reefs.
 */
function createSurfCollarMaterial(foamMap, timeUniform) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: timeUniform,
      uFoamMap: { value: foamMap },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uFoamMap;
      varying vec2 vUv;

      void main() {
        // vUv.x = radial angle, vUv.y = 0 (inner rock edge) -> 1 (outer ocean fade)
        float rad = vUv.y;
        float wave1 = sin(rad * 12.0 - uTime * 3.4) * 0.5 + 0.5;
        float wave2 = sin(rad * 7.5 - uTime * 2.1 + 1.8) * 0.5 + 0.5;

        vec2 fUV1 = vec2(vUv.x * 5.0, rad * 2.2 - uTime * 0.35);
        vec2 fUV2 = vec2(vUv.x * 9.0 + 0.3, rad * 3.5 - uTime * 0.52);
        float foam = texture2D(uFoamMap, fUV1).r * 0.65 + texture2D(uFoamMap, fUV2).r * 0.55;

        float innerFade = smoothstep(0.0, 0.16, rad);
        float outerFade = smoothstep(1.0, 0.25, rad);
        float pulseMask = mix(0.45, 1.0, wave1 * 0.65 + wave2 * 0.35);

        float alpha = innerFade * outerFade * smoothstep(0.28, 0.78, foam * pulseMask + (1.0 - rad) * 0.26);
        vec3 col = mix(vec3(0.42, 0.76, 0.80), vec3(0.95, 0.96, 0.94), smoothstep(0.35, 0.85, foam));

        gl_FragColor = vec4(col, alpha * 0.82);
      }
    `,
  });
}

function createSurfRingGeometry(innerR, outerR, segs = 40) {
  const geo = new THREE.RingGeometry(innerR, outerR, segs, 4);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r = Math.hypot(x, y);
    const ang = Math.atan2(y, x) / (Math.PI * 2) + 0.5;
    const radNorm = Math.max(0, Math.min(1, (r - innerR) / Math.max(0.01, outerR - innerR)));
    uv.setXY(i, ang, radNorm);
  }
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/**
 * 3D Volumetric Breaking Wave Ramp Shader:
 * Backlit emerald-turquoise subsurface scattering + flowing streaks + lacy cresting foam.
 */
function createBreakingWaveMaterial(foamMap, timeUniform, sunDir) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: timeUniform,
      uFoamMap: { value: foamMap },
      uSunDir: { value: sunDir.clone() },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vUv = uv;
        vec3 pos = position;
        // Subtle organic crest ripple
        pos.y += sin(pos.x * 1.1 + uTime * 4.5) * 0.08 * smoothstep(0.3, 1.0, uv.y);
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uFoamMap;
      uniform vec3 uSunDir;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        float sss = pow(max(dot(V, normalize(-L + N * 0.4)), 0.0), 2.5);

        // Scrolling water flow streaks rushing up the wave face
        float f1 = texture2D(uFoamMap, vec2(vUv.x * 2.6, vUv.y * 1.8 - uTime * 0.85)).r;
        float f2 = texture2D(uFoamMap, vec2(vUv.x * 5.2 + 0.2, vUv.y * 3.0 - uTime * 1.35)).r;
        float foamTex = f1 * 0.6 + f2 * 0.55;

        float crestZone = smoothstep(0.56, 0.96, vUv.y);
        float baseFade = smoothstep(0.0, 0.20, vUv.y);
        float sideFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);

        // Deep emerald base -> glowing backlit jade middle -> frothy sunlit whitewater lip
        vec3 deepCol = vec3(0.025, 0.22, 0.29);
        vec3 jadeCol = vec3(0.09, 0.62, 0.64);
        vec3 sunlitSss = vec3(0.32, 0.92, 0.84);
        vec3 waterCol = mix(deepCol, jadeCol, smoothstep(0.1, 0.78, vUv.y));
        waterCol = mix(waterCol, sunlitSss, clamp(sss * 0.55 + fresnel * 0.35, 0.0, 0.85));

        float foamMask = clamp(crestZone * smoothstep(0.24, 0.72, foamTex + 0.22) + f1 * 0.18 * vUv.y, 0.0, 1.0);
        vec3 foamCol = vec3(0.95, 0.99, 0.98);
        vec3 col = mix(waterCol, foamCol, foamMask);

        // Crisp sun highlight on curling lip
        vec3 H = normalize(L + V);
        col += vec3(1.0, 0.88, 0.68) * pow(max(dot(N, H), 0.0), 42.0) * 0.45;

        float alpha = baseFade * sideFade * (0.72 + foamMask * 0.26);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Animated volumetric fire brazier shader for checkpoint watchtowers.
 */
function createBrazierFlameMaterial(timeUniform) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: timeUniform,
      uTint: { value: new THREE.Color(0x52ffca) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float sway = sin(uTime * 8.5 + pos.y * 4.0) * 0.16 * uv.y;
        float swayZ = cos(uTime * 7.2 + pos.y * 3.5) * 0.12 * uv.y;
        pos.x += sway;
        pos.z += swayZ;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uTint;
      varying vec2 vUv;
      void main() {
        float x = (vUv.x - 0.5) * 2.0;
        float y = vUv.y;
        float flicker = sin(y * 12.0 - uTime * 14.0 + x * 4.0) * 0.12;
        float width = max(0.05, (1.0 - y * 0.92) * 0.85);
        float shape = smoothstep(width, 0.0, abs(x + flicker)) * smoothstep(0.0, 0.18, y) * smoothstep(1.0, 0.35, y);
        vec3 core = mix(uTint, vec3(1.0, 0.98, 0.9), smoothstep(0.3, 0.85, shape) * (1.0 - y * 0.5));
        gl_FragColor = vec4(core * 1.4, shape * 0.92);
      }
    `,
  });
}

/**
 * Animated billowing tattered pirate pennant material (vertex wind wave).
 */
function createBillowingPennantMaterial(pennantMap, timeUniform) {
  return new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    alphaTest: 0.25,
    uniforms: {
      uTime: timeUniform,
      uMap: { value: pennantMap },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying float vShade;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float w = uv.x; // 0 at flagpole, 1 at fluttering tail
        float wave = sin(w * 7.5 - uTime * 7.8) * 0.32 * w + sin(w * 14.0 - uTime * 11.2) * 0.11 * w;
        pos.z += wave;
        pos.y += cos(w * 6.0 - uTime * 6.5) * 0.08 * w;
        vShade = 0.82 + 0.18 * cos(w * 7.5 - uTime * 7.8);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying float vShade;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.25) discard;
        gl_FragColor = vec4(tex.rgb * vShade, tex.a);
      }
    `,
  });
}

/**
 * Animated flowing wind-stream energy arch shader for checkpoint gates.
 */
function createGateWindArchMaterial(timeUniform, colorHex) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: timeUniform,
      uColor: { value: new THREE.Color(colorHex) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float stream = sin(vUv.x * 24.0 - uTime * 6.5) * 0.5 + 0.5;
        float core = sin(vUv.y * 3.14159);
        float alpha = (0.45 + 0.48 * stream) * core;
        vec3 col = mix(uColor, vec3(1.0, 0.99, 0.94), stream * 0.35);
        gl_FragColor = vec4(col * 1.25, alpha * 0.82);
      }
    `,
  });
}

/**
 * Small 3D Nordic storm-pine tree cluster for island ridges.
 */
function createPineTreeMesh(pineMat, timberMat, scale = 1) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * scale, 0.2 * scale, 1.4 * scale, 6), timberMat);
  trunk.position.y = 0.7 * scale;
  g.add(trunk);

  const tiers = [
    { y: 1.55, r: 1.05, h: 1.65 },
    { y: 2.45, r: 0.82, h: 1.5 },
    { y: 3.25, r: 0.56, h: 1.3 },
  ];
  for (const t of tiers) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(t.r * scale, t.h * scale, 7), pineMat);
    cone.position.y = t.y * scale;
    g.add(cone);
  }
  return g;
}

export function createWorldFactory(materials, timeUniform, sunDir, config) {
  const surfMat = createSurfCollarMaterial(materials.cellularFoamMap, timeUniform);
  const breakingWaveMat = createBreakingWaveMaterial(materials.cellularFoamMap, timeUniform, sunDir);
  const pennantMat = createBillowingPennantMaterial(materials.pennantMap, timeUniform);
  const activeArchMat = createGateWindArchMaterial(timeUniform, 0x5df7c8);
  const passedArchMat = createGateWindArchMaterial(timeUniform, 0xf7c96a);

  const lanternBeamMat = new THREE.MeshBasicMaterial({
    color: 0xffd78c,
    transparent: true,
    opacity: 0.14,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Reusable shared geometries for performance
  const buoyGeo = new THREE.OctahedronGeometry(0.45, 1);
  const buoyMat = new THREE.MeshStandardMaterial({
    color: 0x4ef5c2,
    emissive: 0x2de0a8,
    emissiveIntensity: 1.8,
    roughness: 0.3,
  });

  function createSwellRampMesh() {
    const g = new THREE.Group();

    // Sculpt a 3D curling breaking ocean wave with front face + curled crest lip
    const geo = new THREE.PlaneGeometry(8.6, 5.4, 28, 16);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const yOrig = pos.getY(i); // -2.7..+2.7
      const t = (yOrig + 2.7) / 5.4; // 0 (base) -> 1 (curling barrel lip)
      const arch = Math.cos((x / 4.3) * Math.PI * 0.5);
      const y = Math.pow(t, 1.35) * 2.65 * (0.48 + 0.52 * arch) - Math.max(0, t - 0.84) * 1.45;
      const z = (0.5 - t) * 5.8 + Math.pow(t, 2.8) * 1.55;
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    const waveMesh = new THREE.Mesh(geo, breakingWaveMat);
    g.add(waveMesh);

    // Secondary frothy lip mist halo
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: materials.emeraldGlowTex,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    glow.position.set(0, 2.35, -1.1);
    glow.scale.set(7.4, 2.1, 1);
    g.add(glow);

    return g;
  }

  function createReefClusterMesh(seed) {
    const g = new THREE.Group();

    const spire1 = new THREE.Mesh(createSculptedBasaltGeometry(2.35, 4.7, seed, 3, false), materials.wetReefMat);
    spire1.position.set(0, 0.12, 0);
    spire1.castShadow = true;
    spire1.receiveShadow = true;

    const spire2 = new THREE.Mesh(createSculptedBasaltGeometry(1.65, 2.9, seed + 19, 2, false), materials.wetReefMat);
    spire2.position.set(1.95, 0.04, 0.85);
    spire2.rotation.y = 1.1;
    spire2.castShadow = true;

    const spire3 = new THREE.Mesh(createSculptedBasaltGeometry(1.35, 2.25, seed + 41, 2, false), materials.wetReefMat);
    spire3.position.set(-1.7, 0.0, -0.75);
    spire3.rotation.y = 2.4;

    const boulder = new THREE.Mesh(createSculptedBasaltGeometry(0.95, 1.25, seed + 63, 2, false), materials.wetReefMat);
    boulder.position.set(0.65, -0.05, -1.55);

    const surf = new THREE.Mesh(createSurfRingGeometry(2.1, 4.9, 36), surfMat);
    surf.position.y = 0.06;

    g.add(spire1, spire2, spire3, boulder, surf);
    g.userData = { surf };
    return g;
  }

  function createGateMesh(obj) {
    const g = new THREE.Group();
    const halfW = (0.48 - obj.index * 0.022) * config.channelHalfWidth;
    const flameMats = [];

    for (const side of [-1, 1]) {
      const x = side * halfW;

      // Stepped sea-wall stone plinth + octagonal masonry watchtower
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.85, 2.6, 8), materials.stoneTowerMat);
      plinth.position.set(x, 1.1, 0);
      plinth.castShadow = true;
      plinth.receiveShadow = true;

      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 1.15, 8.8, 8), materials.stoneTowerMat);
      tower.position.set(x, 6.7, 0);
      tower.castShadow = true;
      tower.receiveShadow = true;

      // Wrought-iron reinforcement bands around the stone shaft
      for (const bandY of [4.2, 7.6, 10.6]) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(bandY > 9 ? 0.8 : 0.96, 0.08, 6, 16), materials.wroughtIronMat);
        band.rotation.x = Math.PI / 2;
        band.position.set(x, bandY, 0);
        g.add(band);
      }

      // Timber lookout gallery deck + corbel brackets
      const gallery = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 0.96, 0.9, 8), materials.agedTimberMat);
      gallery.position.set(x, 11.35, 0);

      // Wrought-iron fire brazier basket
      const brazierBase = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.56, 0.72, 8), materials.wroughtIronMat);
      brazierBase.position.set(x, 12.15, 0);

      // Crossed volumetric flame planes inside brazier
      const flameMat = createBrazierFlameMaterial(timeUniform);
      flameMats.push(flameMat);
      const flameGeo = new THREE.PlaneGeometry(1.75, 2.5, 4, 8);
      const f1 = new THREE.Mesh(flameGeo, flameMat);
      f1.position.set(x, 13.4, 0);
      const f2 = new THREE.Mesh(flameGeo, flameMat);
      f2.position.set(x, 13.4, 0);
      f2.rotation.y = Math.PI / 2;

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: materials.emeraldGlowTex,
          transparent: true,
          opacity: 0.78,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      );
      halo.position.set(x, 13.2, 0);
      halo.scale.set(6.2, 6.2, 1);

      // Billowing tattered crimson/gold pirate pennant on horizontal yardarm
      const yardarm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 3.1, 6), materials.agedTimberMat);
      yardarm.rotation.z = Math.PI / 2;
      yardarm.position.set(x + side * 1.5, 10.65, 0);

      const flagGeo = new THREE.PlaneGeometry(2.9, 1.35, 12, 4);
      const flag = new THREE.Mesh(flagGeo, pennantMat);
      flag.position.set(x + side * 1.75, 9.95, 0);
      if (side < 0) flag.scale.x = -1;

      // Crashing surf ring around each stone tower base
      const towerSurf = new THREE.Mesh(createSurfRingGeometry(1.65, 3.4, 24), surfMat);
      towerSurf.position.set(x, 0.06, 0);

      g.add(plinth, tower, gallery, brazierBase, f1, f2, halo, yardarm, flag, towerSurf);
    }

    // Flowing wind-stream arch + draped iron catenary chain between twin towers
    const archCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-halfW, 12.6, 0),
      new THREE.Vector3(0, 15.6, 0),
      new THREE.Vector3(halfW, 12.6, 0)
    );
    const archMesh = new THREE.Mesh(new THREE.TubeGeometry(archCurve, 32, 0.24, 8, false), activeArchMat);
    g.add(archMesh);

    const chainCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-halfW + 0.6, 11.1, 0),
      new THREE.Vector3(0, 9.8, 0),
      new THREE.Vector3(halfW - 0.6, 11.1, 0)
    );
    const chainMesh = new THREE.Mesh(new THREE.TubeGeometry(chainCurve, 20, 0.075, 6, false), materials.wroughtIronMat);
    g.add(chainMesh);

    // Floating nautical plaque badge (01..08)
    const numSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createGateNumberTexture(`0${obj.index + 1}`),
        transparent: true,
        fog: false,
      })
    );
    numSprite.position.set(0, 16.5, 0);
    numSprite.scale.set(4.8, 2.4, 1);
    g.add(numSprite);

    // Floating illuminated water buoys along the checkpoint line
    const buoyCount = 5;
    for (let b = 1; b <= buoyCount; b++) {
      const frac = b / (buoyCount + 1);
      const bx = -halfW + halfW * 2 * frac;
      const buoy = new THREE.Mesh(buoyGeo, buoyMat);
      buoy.position.set(bx, 0.12, 0);
      g.add(buoy);
    }

    g.userData = { archMesh, flameMats, passedArchMat };
    return g;
  }

  function createArchipelagoIsland(idx) {
    const g = new THREE.Group();
    const seed = idx * 17.3 + 5.1;
    const mainR = 10 + ((idx * 5) % 9);
    const mainH = 15 + ((idx * 11) % 24);
    const sideSign = idx % 2 === 0 ? 1 : -1;

    // Main smooth-shaded high-detail volcanic cliff peak
    const peak = new THREE.Mesh(createSculptedBasaltGeometry(mainR, mainH, seed, 3, true), materials.islandRockMat);
    peak.position.y = -0.6;
    peak.receiveShadow = true;
    g.add(peak);

    // Secondary ridge shoulder crag
    const subR = mainR * 0.66;
    const subH = mainH * 0.56;
    const sub = new THREE.Mesh(createSculptedBasaltGeometry(subR, subH, seed + 31, 2, true), materials.islandRockMat);
    sub.position.set(mainR * 0.56 * sideSign, -0.7, mainR * 0.28);
    g.add(sub);

    // Wet coastal basalt sea-stack outcrop
    const stack = new THREE.Mesh(createSculptedBasaltGeometry(mainR * 0.36, mainH * 0.4, seed + 73, 2, false), materials.wetReefMat);
    stack.position.set(-mainR * 0.68 * sideSign, -0.4, -mainR * 0.35);
    g.add(stack);

    // Crashing surf collar hugging the island coastline
    const surf = new THREE.Mesh(createSurfRingGeometry(mainR * 0.78, mainR * 1.48, 44), surfMat);
    surf.position.y = 0.08;
    g.add(surf);

    // 3D Nordic pine clusters perched on mossy mid-upper ledges
    const treeCount = 4 + (idx % 4);
    for (let t = 0; t < treeCount; t++) {
      const ang = (t / treeCount) * Math.PI * 2 + seed;
      const dist = mainR * (0.28 + (t % 3) * 0.14);
      const tree = createPineTreeMesh(materials.pineFoliageMat, materials.agedTimberMat, 0.75 + (t % 3) * 0.25);
      tree.position.set(
        Math.cos(ang) * dist,
        mainH * (0.24 + (1 - dist / mainR) * 0.28),
        Math.sin(ang) * dist
      );
      tree.rotation.z = (hash3(idx, t, 1) - 0.5) * 0.18;
      g.add(tree);
    }

    // Coastal stone lighthouse with warm lantern + rotating volumetric light beam on every 3rd island
    let beamPivot = null;
    if (idx % 3 === 1) {
      const lhX = mainR * 0.38 * sideSign;
      const lhZ = mainR * 0.18;
      const lhY = subH * 0.72;

      const lhTower = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.05, 5.2, 8), materials.stoneTowerMat);
      lhTower.position.set(lhX, lhY + 2.4, lhZ);
      const lhRoof = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.4, 8), materials.wroughtIronMat);
      lhRoof.position.set(lhX, lhY + 5.7, lhZ);

      const beacon = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: materials.amberGlowTex,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      );
      beacon.position.set(lhX, lhY + 4.9, lhZ);
      beacon.scale.set(5.5, 5.5, 1);

      beamPivot = new THREE.Group();
      beamPivot.position.set(lhX, lhY + 4.9, lhZ);
      const beamGeo = new THREE.ConeGeometry(4.2, 24, 12, 1, true);
      beamGeo.translate(0, -12, 0);
      beamGeo.rotateX(Math.PI / 2);
      const beamMesh = new THREE.Mesh(beamGeo, lanternBeamMat);
      beamPivot.add(beamMesh);

      g.add(lhTower, lhRoof, beacon, beamPivot);
    }

    g.userData = { beamPivot };
    return g;
  }

  /**
   * Subtle flock of storm petrels gliding across the archipelago sky.
   */
  function createSeabirdFlock(count = 14) {
    const group = new THREE.Group();
    const wingMat = new THREE.MeshBasicMaterial({
      color: 0x131b24,
      side: THREE.DoubleSide,
    });
    const wingGeo = new THREE.PlaneGeometry(0.75, 0.22);
    const birds = [];

    for (let i = 0; i < count; i++) {
      const b = new THREE.Group();
      const left = new THREE.Mesh(wingGeo, wingMat);
      left.position.x = -0.35;
      const right = new THREE.Mesh(wingGeo, wingMat);
      right.position.x = 0.35;
      b.add(left, right);
      group.add(b);
      birds.push({
        group: b,
        left,
        right,
        phase: i * 1.37,
        radius: 16 + (i % 5) * 7,
        height: 11 + (i % 4) * 4.5,
        zBase: -28 - (i % 6) * 22,
        speed: 0.35 + (i % 4) * 0.12,
      });
    }

    function update(t) {
      for (const b of birds) {
        const a = t * b.speed + b.phase;
        b.group.position.set(
          Math.cos(a) * b.radius,
          b.height + Math.sin(a * 2.1) * 1.4,
          b.zBase + Math.sin(a) * 14
        );
        b.group.rotation.y = -a;
        const flap = Math.sin(t * 7.5 + b.phase * 3.0) * 0.55;
        b.left.rotation.z = flap;
        b.right.rotation.z = -flap;
      }
    }

    return { group, update };
  }

  return {
    createSwellRampMesh,
    createReefClusterMesh,
    createGateMesh,
    createArchipelagoIsland,
    createSeabirdFlock,
    passedArchMat,
  };
}
