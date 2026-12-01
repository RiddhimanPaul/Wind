import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { mulberry32 } from '../gfx/noise';

/** Low drifting mist: a few stacked noise layers hugging the water. */
export function createMist(shared: Shared) {
  const group = new THREE.Group();
  const layers = [0.5, 1.4, 2.6, 4.0];
  const mats: THREE.ShaderMaterial[] = [];
  layers.forEach((y, i) => {
    const geo = new THREE.PlaneGeometry(600, 600, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        uLayer: { value: i },
        uOpacity: { value: 0.12 - i * 0.02 },
        uMistShade: { value: new THREE.Color('#163e40') },
        uMistLit: { value: new THREE.Color('#e2ee8a') },
        uFocus: { value: new THREE.Vector2() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main(){
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        ${COMMON_GLSL}
        uniform float uLayer, uOpacity;
        uniform vec3 uMistShade, uMistLit;
        varying vec3 vWorld;
        void main(){
          vec2 xz = vWorld.xz;
          vec2 drift = uTime * vec2(0.25 + uLayer * 0.12, 0.08) ;
          // smooth wisps stretched along the wind (no blocky texture noise)
          vec2 wd = normalize(uWindDir);
          vec2 p = xz + drift;
          vec2 sp = vec2(dot(p, wd) * 0.35, dot(p, vec2(-wd.y, wd.x)));
          float n = 0.5 + gnoise(sp * 0.03 + uLayer * 7.1) * 0.7 + gnoise(sp * 0.09 + uLayer * 3.3) * 0.3;
          float a = smoothstep(0.45, 0.85, n) * uOpacity;
          // the wind trail tears holes in the mist too
          vec2 tuv = (xz - uTrailCenter) / uTrailSize + 0.5;
          float tin = step(0.0, tuv.x) * step(tuv.x, 1.0) * step(0.0, tuv.y) * step(tuv.y, 1.0);
          a *= 1.0 - texture2D(tTrail, tuv).a * tin;
          float d = length(vWorld - cameraPosition);
          a *= smoothstep(4.0, 14.0, d);
          float lit = groundLit(vWorld);
          vec3 col = mix(uMistShade, uMistLit, lit * 0.85);
          col = applyFog(col, vWorld);
          gl_FragColor = vec4(col, a * mix(0.12, 0.5, lit));
        }`,
      transparent: true,
      depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.y = y;
    m.renderOrder = 5 + i;
    m.frustumCulled = false;
    group.add(m);
    mats.push(mat);
  });
  return {
    group,
    setFocus(x: number, z: number) {
      group.children.forEach((c) => { c.position.x = x; c.position.z = z; });
    },
    materials: mats,
  };
}

/**
 * God rays: thin additive sheets slanting down along the sun. Each sheet is
 * only visible where it lands in a canopy light pool, so rays and pools agree.
 */
export function createRays(shared: Shared, count = 70, tile = 90) {
  const rnd = mulberry32(4242);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const inst = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) inst.set([rnd() * tile, rnd() * tile, rnd(), rnd()], i * 4);
  geo.setAttribute('aInst', new THREE.InstancedBufferAttribute(inst, 4));
  geo.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uCenter: { value: new THREE.Vector2() },
      uTile: { value: tile },
      uRayCol: { value: new THREE.Color('#e9f29a') },
      uStrength: { value: 0.085 },
    },
    vertexShader: /* glsl */ `
      ${COMMON_GLSL}
      attribute vec4 aInst;
      uniform vec2 uCenter;
      uniform float uTile;
      varying vec2 vUv;
      varying float vLit;
      varying float vSeed;
      void main(){
        vec2 local = aInst.xy;
        vec2 xz = local + uTile * floor((uCenter - local) / uTile + 0.5);
        vec3 base = vec3(xz.x, 0.0, xz.y);
        float lit = groundLit(base);
        float dc = length(xz - uCenter) / (uTile * 0.5);
        lit *= 1.0 - smoothstep(0.6, 1.0, dc);
        float len = 26.0 / max(uSunDir.y, 0.2);
        vec3 axis = uSunDir;
        vec3 mid = base + axis * len * 0.5;
        vec3 side = normalize(cross(axis, normalize(mid - cameraPosition)));
        float w = mix(0.8, 3.2, aInst.z) * step(0.6, lit);
        vec3 wp = base + axis * len * position.y + side * position.x * w;
        vUv = position.xy;
        vLit = lit;
        vSeed = aInst.w;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uRayCol;
      uniform float uStrength;
      uniform float uTime;
      uniform sampler2D tNoise;
      varying vec2 vUv;
      varying float vLit;
      varying float vSeed;
      void main(){
        float across = 1.0 - abs(vUv.x);
        float a = smoothstep(0.0, 0.8, across);
        a *= smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
        float streak = texture2D(tNoise, vec2(vUv.x * 0.15 + vSeed, vUv.y * 0.05 + uTime * 0.004)).g;
        a *= 0.6 + streak * 0.8;
        a *= (0.8 + 0.2 * sin(uTime * 0.6 + vSeed * 20.0));
        gl_FragColor = vec4(uRayCol * a * uStrength * vLit, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return { mesh, material: mat };
}

/**
 * Goal 2: a thick bank of mist hiding the way home. Dense stacked layers in a
 * disc; the gust tears holes in it (trail alpha) and `uAmount` burns it off.
 */
export function createMistBank(shared: Shared, x: number, z: number, r: number) {
  const group = new THREE.Group();
  const mats: THREE.ShaderMaterial[] = [];
  const heights = [0.6, 1.6, 2.8, 4.2, 6.0, 8.0];
  heights.forEach((y, i) => {
    const geo = new THREE.PlaneGeometry(r * 3.4, r * 3.4, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        uLayer: { value: i },
        uAmount: { value: 1 },
        uBank: { value: new THREE.Vector3(x, z, r) },
        uShadeC: { value: new THREE.Color('#1f4644') },
        uLitC: { value: new THREE.Color('#e4efb0') },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: /* glsl */ `
        ${COMMON_GLSL}
        uniform float uLayer, uAmount;
        uniform vec3 uBank, uShadeC, uLitC;
        varying vec3 vWorld;
        void main(){
          vec2 xz = vWorld.xz;
          vec2 drift = uTime * vec2(0.18 + uLayer * 0.05, 0.06);
          float n = 0.5 + gnoise((xz + drift) * 0.06 + uLayer * 5.3) * 0.7 + gnoise((xz - drift) * 0.16 + uLayer * 2.1) * 0.35;
          float d = length(xz - uBank.xy) / uBank.z + gnoise(xz * 0.05 + uLayer) * 0.25;
          float disc = 1.0 - smoothstep(0.45, 0.95, d / max(uAmount, 0.001) * mix(1.0, 0.6, uAmount));
          float a = smoothstep(0.3, 0.85, n) * disc * (0.6 - uLayer * 0.05) * smoothstep(0.0, 0.25, uAmount);
          vec2 tuv = (xz - uTrailCenter) / uTrailSize + 0.5;
          float tin = step(0.0, tuv.x) * step(tuv.x, 1.0) * step(0.0, tuv.y) * step(tuv.y, 1.0);
          a *= 1.0 - texture2D(tTrail, tuv).a * tin * 0.9;
          float lit = groundLit(vWorld);
          // luminous where light catches the wisps, teal in the shade
          vec3 col = mix(uShadeC, uLitC, smoothstep(0.35, 1.0, n) * 0.45 + lit * 0.5);
          gl_FragColor = vec4(col, a);
        }`,
      transparent: true,
      depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.renderOrder = 20 + i;
    group.add(m);
    mats.push(mat);
  });
  return {
    group,
    set amount(v: number) { mats.forEach((m) => (m.uniforms.uAmount.value = v)); group.visible = v > 0.01; },
  };
}
