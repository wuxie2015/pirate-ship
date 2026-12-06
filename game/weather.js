import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Physically inspired Storm-Sunset Sky Dome with:
 * - Crisp solar disc + Mie atmospheric corona (no giant blown-out white circle!)
 * - Multi-layer parallax storm clouds with silver-golden Henyey-Greenstein sunlit linings
 * - Volumetric crepuscular sun shafts (god-rays) streaming through cloud breaks
 * - Storm lightning cloud-belly illumination
 */
export function createStormSkyDome(sunDir) {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone() },
    uLightning: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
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
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p = rot * p * 2.03;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        vec3 L = normalize(uSunDir);
        float elev = clamp(d.y, 0.0, 1.0);
        float sunDot = max(dot(d, L), 0.0);

        // Deep stormy twilight Rayleigh gradient
        vec3 zenith = vec3(0.038, 0.072, 0.145);
        vec3 midSky = vec3(0.115, 0.185, 0.275);
        vec3 horizonCool = vec3(0.24, 0.25, 0.29);
        vec3 horizonWarm = vec3(0.62, 0.34, 0.20);

        vec3 horizon = mix(horizonCool, horizonWarm, pow(sunDot, 2.2));
        vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.22, elev));
        col = mix(col, zenith, smoothstep(0.16, 0.70, elev));

        // Realistic Mie atmospheric sunset glow + crisp compact solar disc
        col += vec3(0.95, 0.48, 0.18) * pow(sunDot, 5.5) * 0.45;
        col += vec3(1.0, 0.74, 0.42) * pow(sunDot, 38.0) * 0.55;
        float sunDisc = smoothstep(0.99915, 0.99975, sunDot);
        col += vec3(1.45, 1.25, 0.92) * sunDisc;

        // Multi-layer volumetric parallax storm clouds + crepuscular god-rays
        if (d.y > 0.005) {
          vec2 uvHigh = d.xz / (d.y + 0.28) * 1.15;
          vec2 uvLow = d.xz / (d.y + 0.16) * 1.65;

          float highStratus = fbm(uvHigh + vec2(uTime * 0.008, -uTime * 0.006));
          float lowCumulus = fbm(uvLow + vec2(uTime * 0.016, -uTime * 0.012));
          float detail = fbm(uvLow * 2.35 - vec2(uTime * 0.022, uTime * 0.014));

          float cloudDensity = smoothstep(0.36, 0.78, lowCumulus * 0.65 + detail * 0.35);
          float horizonMask = smoothstep(0.005, 0.13, d.y);
          float cloudAlpha = clamp((cloudDensity * 0.85 + smoothstep(0.45, 0.82, highStratus) * 0.25) * horizonMask, 0.0, 0.94);

          // Henyey-Greenstein forward scattering along sunlit cloud edges
          float silverLining = pow(sunDot, 4.5) * smoothstep(0.28, 0.74, detail) * (1.0 - cloudDensity * 0.52);
          vec3 cloudShadow = vec3(0.055, 0.08, 0.125);
          vec3 cloudMid = vec3(0.22, 0.23, 0.28);
          vec3 cloudGold = vec3(1.0, 0.62, 0.30);

          vec3 cloudCol = mix(cloudShadow, cloudMid, smoothstep(0.3, 0.75, detail));
          cloudCol = mix(cloudCol, cloudGold, clamp(silverLining * 1.45 + pow(sunDot, 3.0) * 0.32, 0.0, 0.95));

          // Lightning flash illuminating storm cloud tops
          cloudCol += vec3(0.55, 0.74, 1.0) * uLightning * smoothstep(0.42, 0.85, lowCumulus) * 1.6;

          col = mix(col, cloudCol, cloudAlpha);

          // Subtle crepuscular sun shafts (god-rays) radiating from sun azimuth
          vec2 rayVec = normalize(d.xz - L.xz * (d.y / max(0.08, L.y)) + 0.0001);
          float rayAngle = atan(rayVec.y, rayVec.x);
          float rays = sin(rayAngle * 11.0 + uTime * 0.18) * 0.5 + 0.5;
          rays *= sin(rayAngle * 19.0 - uTime * 0.12) * 0.5 + 0.5;
          float rayMask = pow(sunDot, 4.0) * smoothstep(0.35, 0.02, elev) * (1.0 - cloudAlpha * 0.65);
          col += vec3(1.0, 0.68, 0.36) * rays * rayMask * 0.22;
        }

        // Seamless horizon haze matching ocean fog color
        float mist = smoothstep(0.13, -0.03, d.y);
        vec3 fogBase = mix(vec3(0.095, 0.145, 0.21), vec3(0.36, 0.26, 0.22), pow(sunDot, 2.6));
        col = mix(col, fogBase + vec3(0.18, 0.26, 0.38) * uLightning, mist * 0.88);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(440, 40, 24), material);
  return { mesh, material, uniforms };
}

/**
 * 3D Wind-Slanted Stretched Storm Rain Streaks (InstancedMesh).
 * Replaces flat grey PointsMaterial squares with crisp, motion-blurred rain streaks.
 */
export function createStormRainSystem(count = 360) {
  const geo = new THREE.PlaneGeometry(0.038, 1.35);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xcbe4f5,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });

  const inst = new THREE.InstancedMesh(geo, mat, count);
  inst.frustumCulled = false;

  const drops = Array.from({ length: count }, () => ({
    x: (Math.random() - 0.5) * 68,
    y: Math.random() * 26,
    z: (Math.random() - 0.5) * 68 - 10,
    speed: 26 + Math.random() * 14,
    scaleY: 0.75 + Math.random() * 0.75,
  }));

  const dummy = new THREE.Object3D();

  function update(dt, shipSpeed, playing, lightning) {
    mat.opacity = 0.2 + lightning * 0.22;
    const forwardSpeed = playing ? shipSpeed * 0.85 : 14;
    for (let i = 0; i < count; i++) {
      const d = drops[i];
      d.y -= d.speed * dt;
      d.x -= 4.5 * dt; // Storm crosswind slant
      d.z += forwardSpeed * dt;
      if (d.y < -0.5) {
        d.y = 24 + Math.random() * 4;
        d.x = (Math.random() - 0.5) * 68;
      }
      if (d.z > 22) {
        d.z = -46 - Math.random() * 8;
      }
      dummy.position.set(d.x, d.y, d.z);
      dummy.rotation.set(0.18, 0, -0.16);
      dummy.scale.set(1, d.scaleY, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  }

  return { mesh: inst, update };
}

/**
 * Billowing Sea-Mist, Bow Spray & Splash Cloudlet Particle System.
 * Custom ShaderMaterial with per-particle size, rotation, alpha lifecycle, and soft cloudlet sprites.
 */
export function createSeaSpraySystem(sprayCloudTex, count = 180) {
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const alphas = new Float32Array(count);
  const rotations = new Float32Array(count);

  const particles = Array.from({ length: count }, () => ({
    vx: 0,
    vy: 0,
    vz: 0,
    life: 0,
    maxLife: 1,
    baseSize: 1.5,
    rotSpeed: 0,
  }));

  for (let i = 0; i < count; i++) {
    positions[i * 3 + 1] = -99;
    sizes[i] = 0;
    alphas[i] = 0;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
  geo.setAttribute('aRot', new THREE.BufferAttribute(rotations, 1));

  const uniforms = {
    uMap: { value: sprayCloudTex },
    uTint: { value: new THREE.Color(0xe6f4fa) },
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
  };

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      attribute float aRot;
      uniform float uPixelRatio;
      varying float vAlpha;
      varying float vRot;

      void main() {
        vAlpha = aAlpha;
        vRot = aRot;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize * uPixelRatio * (260.0 / max(1.0, -mvPos.z)), 0.0, 128.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uTint;
      varying float vAlpha;
      varying float vRot;

      void main() {
        if (vAlpha <= 0.005) discard;
        vec2 centered = gl_PointCoord - 0.5;
        float c = cos(vRot), s = sin(vRot);
        vec2 uv = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c) + 0.5;
        vec4 tex = texture2D(uMap, uv);
        float a = tex.a * vAlpha;
        if (a <= 0.01) discard;
        gl_FragColor = vec4(tex.rgb * uTint, a);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  let cursor = 0;

  function emit(x, y, z, n, spread = 3.2, upSpeed = 4.2, baseSize = 2.4) {
    for (let i = 0; i < n; i++) {
      const idx = cursor;
      cursor = (cursor + 1) % count;
      positions[idx * 3] = x + (Math.random() - 0.5) * 1.5;
      positions[idx * 3 + 1] = y + Math.random() * 0.45;
      positions[idx * 3 + 2] = z + (Math.random() - 0.5) * 1.3;

      const p = particles[idx];
      p.vx = (Math.random() - 0.5) * spread;
      p.vy = upSpeed * (0.45 + Math.random() * 0.75);
      p.vz = 5.5 + Math.random() * 9.5;
      p.maxLife = 0.55 + Math.random() * 0.55;
      p.life = p.maxLife;
      p.baseSize = baseSize * (0.7 + Math.random() * 0.7);
      p.rotSpeed = (Math.random() - 0.5) * 2.4;
      rotations[idx] = Math.random() * Math.PI * 2;
    }
  }

  function update(dt, boosted) {
    uniforms.uTint.value.setHex(boosted ? 0xfff0cc : 0xe4f3fa);
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      if (p.life <= 0) {
        alphas[i] = 0;
        positions[i * 3 + 1] = -99;
        continue;
      }
      p.life -= dt;
      const age = 1.0 - Math.max(0, p.life / p.maxLife);
      p.vy -= 11.2 * dt;
      p.vx *= 1.0 - 0.8 * dt;
      positions[i * 3] += p.vx * dt;
      positions[i * 3 + 1] += p.vy * dt;
      positions[i * 3 + 2] += p.vz * dt;
      rotations[i] += p.rotSpeed * dt;

      // Billow larger as mist dissipates, smooth fade-in & fade-out
      sizes[i] = p.baseSize * (0.65 + age * 1.35);
      alphas[i] = Math.sin(age * Math.PI) * 0.62;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    geo.attributes.aAlpha.needsUpdate = true;
    geo.attributes.aRot.needsUpdate = true;
  }

  return { points, emit, update };
}

/**
 * Cinematic Post-Processing Pipeline:
 * - 4x MSAA WebGLRenderTarget for crisp rigging/horizon anti-aliasing
 * - Selective UnrealBloomPass (glowing sun corona, lanterns, fire braziers, boost)
 * - Custom Maritime Film Grade + Vignette + Boost Radial Wind-Chromatic Pass
 * - OutputPass (ACES Filmic + sRGB)
 */
const MaritimeGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uBoost: { value: 0 },
    uLightning: { value: 0 },
    uTime: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uBoost;
    uniform float uLightning;
    uniform float uTime;
    varying vec2 vUv;

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // Subtle radial chromatic fringe only during high-speed wind boost
      float ca = uBoost * 0.0042 * r2;
      vec3 col;
      if (ca > 0.0001) {
        col.r = texture2D(tDiffuse, vUv + centered * ca).r;
        col.g = texture2D(tDiffuse, vUv).g;
        col.b = texture2D(tDiffuse, vUv - centered * ca).b;
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // Subtle cinematic maritime teal-shadow / warm-highlight split toning
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowTint = vec3(0.95, 0.99, 1.04);
      vec3 highTint = vec3(1.04, 1.0, 0.95);
      col *= mix(shadowTint, highTint, smoothstep(0.18, 0.78, luma));

      // Gentle boost speed-edge energy sheen
      if (uBoost > 0.01) {
        float ang = atan(centered.y, centered.x);
        float streak = pow(sin(ang * 24.0 + uTime * 9.0) * 0.5 + 0.5, 4.0);
        col += vec3(0.85, 0.94, 0.98) * streak * smoothstep(0.16, 0.48, r2) * uBoost * 0.08;
      }

      // Soft cinematic lens vignette
      float vig = 1.0 - smoothstep(0.28, 0.78, r2) * 0.34;
      col *= vig;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export function createPostProcessing(renderer, scene, camera) {
  const width = window.innerWidth;
  const height = Math.max(1, window.innerHeight);

  // Use 2x MSAA render target (WebGL2) for crisp rigging/horizon anti-aliasing with smooth frame rates
  const rt = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    samples: renderer.capabilities.isWebGL2 ? 2 : 0,
  });

  const composer = new EffectComposer(renderer, rt);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    0.26, // selective subtle glow
    0.55,
    0.88 // high threshold so only sun, lanterns, fire braziers & boost bloom
  );
  composer.addPass(bloomPass);

  const gradePass = new ShaderPass(MaritimeGradeShader);
  composer.addPass(gradePass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  function setSize(w, h) {
    composer.setSize(w, h);
    bloomPass.setSize(w, h);
  }

  function update(clockSec, boostFactor, lightning) {
    gradePass.uniforms.uTime.value = clockSec;
    gradePass.uniforms.uBoost.value = boostFactor;
    gradePass.uniforms.uLightning.value = lightning;
    bloomPass.strength = 0.24 + boostFactor * 0.12 + lightning * 0.14;
  }

  return { composer, setSize, update };
}
