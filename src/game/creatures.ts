import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { loft, Section } from './loft';
import { mulberry32 } from '../gfx/noise';
import type { Croc, Firefly, Snag } from './level';

const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);

/** Low, half-submerged crocodile: long snout, ridged back, eyes and nostrils above water. +z forward. */
function crocGeometry() {
  // z, top, bottom, half-width  (water line is y = 0)
  const prof: [number, number, number, number][] = [
    [-2.6, 0.02, -0.04, 0.02], [-2.2, 0.07, -0.1, 0.1], [-1.6, 0.12, -0.18, 0.2], [-0.9, 0.17, -0.25, 0.36],
    [-0.2, 0.19, -0.27, 0.45], [0.5, 0.18, -0.24, 0.4], [0.95, 0.17, -0.16, 0.27], [1.2, 0.2, -0.12, 0.24],
    [1.55, 0.13, -0.1, 0.17], [2.05, 0.09, -0.07, 0.12], [2.35, 0.08, -0.05, 0.1], [2.45, 0.04, -0.03, 0.02],
  ];
  const ctrl: Section[] = prof.map(([z, t, b, w]) => ({ p: V(0, (t + b) / 2, z), ry: (t - b) / 2, rz: w }));
  const body = loft(ctrl, {
    rings: 48, radial: 16, exp: 0.7, ref: new THREE.Vector3(0, 1, 0),
    attrib: (t) => ({ aT: [t] }),
  });
  const parts: THREE.BufferGeometry[] = [body];
  const bump = (x: number, y: number, z: number, s: number, kind: number) => {
    const g = new THREE.IcosahedronGeometry(s, 0);
    g.translate(x, y, z);
    const n = g.attributes.position.count;
    g.setAttribute('aT', new THREE.Float32BufferAttribute(new Array(n).fill(kind), 1));
    g.deleteAttribute('uv');
    parts.push(g);
  };
  // eyes, nostrils, scutes down the back and tail
  bump(0.12, 0.24, 1.22, 0.075, 2); bump(-0.12, 0.24, 1.22, 0.075, 2);
  bump(0.05, 0.11, 2.35, 0.035, 3); bump(-0.05, 0.11, 2.35, 0.035, 3);
  for (let i = 0; i < 12; i++) {
    const z = 0.75 - i * 0.28;
    const w = i < 6 ? 0.14 : 0.0;
    bump(w, 0.18 - Math.max(0, i - 5) * 0.015, z, 0.055, 4);
    if (w) bump(-w, 0.18, z, 0.055, 4);
  }
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
}

export function createCrocs(shared: Shared, count: number) {
  const geo = crocGeometry();
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uSkin: { value: new THREE.Color('#6b8040') }, uDark: { value: new THREE.Color('#26331a') }, uEye: { value: new THREE.Color('#f2dc52') } },
    vertexShader: /* glsl */ `
      attribute float aT;
      uniform float uTime;
      varying vec3 vWorld; varying vec3 vN; varying float vT; varying vec3 vL;
      void main(){
        vec3 p = position;
        // tail sweeps side to side as it swims
        float tail = smoothstep(0.45, 0.0, aT) * step(aT, 1.0);
        p.x += sin(uTime * 3.0 + p.z * 1.6) * 0.18 * tail * (aT < 1.5 ? 1.0 : 0.0);
        vL = p; vT = aT;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uSkin, uDark, uEye;
      varying vec3 vWorld; varying vec3 vN; varying float vT; varying vec3 vL;
      void main(){
        if (vWorld.y < -0.02) discard; // only what breaks the surface
        vec3 n = normalize(vN);
        vec3 base = uSkin;
        // blotchy scales + dark band markings across the back
        float sc = gnoise(vL.xz * vec2(6.0, 3.0));
        base = mix(base, uDark, smoothstep(0.1, 0.3, sc) * 0.6 + step(0.7, fract(vL.z * 1.6)) * 0.25);
        if (vT > 1.5 && vT < 2.5) base = uEye;
        if (vT > 2.5 && vT < 3.5) base = uDark;
        if (vT > 3.5) base = uSkin * 1.35; // pale ridges catch the light
        float lit = groundLit(vWorld);
        vec3 col = base * toonLight(dot(n, uSunDir) * 1.2 + 0.2, 1.0 - lit);
        if (vT > 1.5 && vT < 2.5) col = uEye * (1.4 + lit * 0.8); // eyes glint even in shade
        col = max(col, base * 0.32);
        // wet waterline
        col = mix(col * 0.55, col, smoothstep(0.0, 0.08, vWorld.y));
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const meshes: THREE.Mesh[] = [];
  const group = new THREE.Group();
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(geo, mat);
    m.scale.setScalar(1.15);
    m.frustumCulled = false;
    meshes.push(m); group.add(m);
  }
  return {
    group,
    update(crocs: Croc[]) {
      crocs.forEach((c, i) => {
        const m = meshes[i];
        m.visible = c.sink < 0.95;
        m.position.set(c.pos.x, -0.02 - c.sink * 0.45, c.pos.y);
        m.rotation.y = c.yaw;
        m.rotation.x = c.state === 'bite' ? -0.25 : 0;
      });
    },
  };
}

/** Root snags: dark stumps bristling with spikes, standing in the channel. */
export function createSnags(shared: Shared, snags: Snag[]) {
  const rnd = mulberry32(88);
  const parts: THREE.BufferGeometry[] = [];
  for (const s of snags) {
    const stump = new THREE.CylinderGeometry(0.28, 0.45, 0.6, 6);
    stump.translate(s.x, 0.1, s.z);
    parts.push(stump.toNonIndexed());
    const n = 14 + Math.floor(rnd() * 8);
    for (let k = 0; k < n; k++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * s.r * 0.9;
      const h = 0.4 + rnd() * 0.9;
      const c = new THREE.ConeGeometry(0.07, h, 4);
      c.rotateZ((rnd() - 0.5) * 0.5); c.rotateX((rnd() - 0.5) * 0.5);
      c.translate(s.x + Math.cos(a) * d, h / 2 - 0.1, s.z + Math.sin(a) * d);
      parts.push(c.toNonIndexed());
    }
    // a curling root arc
    const arc = new THREE.TorusGeometry(0.5 + rnd() * 0.3, 0.06, 4, 8, Math.PI);
    arc.rotateY(rnd() * Math.PI); arc.translate(s.x, -0.05, s.z);
    parts.push(arc.toNonIndexed());
  }
  // foam collar ring on the water around each snag (tagged with y just above the surface)
  for (const s of snags) {
    const ring = new THREE.RingGeometry(s.r * 0.55, s.r * 0.95, 18, 1);
    ring.rotateX(-Math.PI / 2); ring.translate(s.x, 0.03, s.z);
    parts.push(ring.toNonIndexed());
  }
  for (const p of parts) p.deleteAttribute('uv');
  const geo = mergeGeometries(parts, false)!;
  geo.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uWood: { value: new THREE.Color('#6e6248') }, uTip: { value: new THREE.Color('#e2d4a8') }, uFoam: { value: new THREE.Color('#eef2d8') } },
    vertexShader: /* glsl */ `varying vec3 vWorld; varying vec3 vN;
      void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; vN = normalize(normal); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uWood, uTip, uFoam;
      varying vec3 vWorld; varying vec3 vN;
      void main(){
        if (vWorld.y < -0.02) discard;
        float lit = groundLit(vWorld);
        vec3 col;
        if (vWorld.y < 0.06) {
          // the foam collar: broken, cut-paper ring
          float br = gnoise(vWorld.xz * 2.2 + uTime * 0.2);
          if (br < -0.15) discard;
          col = uFoam * (0.6 + lit * 0.5);
        } else {
          vec3 base = mix(uWood, uTip, smoothstep(0.1, 0.9, vWorld.y));
          col = base * toonLight(dot(normalize(vN), uSunDir) * 1.2 + 0.25, 1.0 - lit);
          col = max(col, base * 0.45); // stays readable in shade
        }
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh };
}

/** Fireflies: soft glowing motes with a halo. Collected ones fly into the lantern. */
export function createFireflies(count: number) {
  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main(){
        vUv = uv * 2.0 - 1.0;
        vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mv.xy += position.xy * vec2(length(modelMatrix[0].xyz));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      void main(){
        float r = length(vUv);
        float core = 1.0 - smoothstep(0.0, 0.16, r);
        float halo = pow(max(0.0, 1.0 - r), 3.0) * 0.55;
        vec3 c = vec3(1.0, 0.95, 0.55) * (core * 3.5 + halo * 1.3);
        gl_FragColor = vec4(c, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const meshes: THREE.Mesh[] = [];
  const group = new THREE.Group();
  for (let i = 0; i < count; i++) { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 30; meshes.push(m); group.add(m); }
  return {
    group,
    update(ff: Firefly[], time: number, lantern: THREE.Vector3) {
      ff.forEach((f, i) => {
        const m = meshes[i];
        if (f.got) {
          const k = Math.min(1, f.t / 0.8);
          m.position.lerpVectors(f.pos, lantern, k * k);
          m.scale.setScalar((1 - k) * 1.6 + 0.01);
          m.visible = k < 1;
        } else {
          const tw = 0.75 + 0.25 * Math.sin(time * 9 + f.seed * 5);
          m.position.copy(f.pos);
          m.scale.setScalar(2.6 * tw);
          m.visible = true;
        }
      });
    },
  };
}
