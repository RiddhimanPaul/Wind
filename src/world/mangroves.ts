import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { mulberry32, fbm } from '../gfx/noise';
import { waterDistance } from './terrainData';

export type Tree = { x: number; z: number; r: number; h: number; ground: number };

/** A tapered tube along a curve (positions, normals, uv.y along length). */
function tube(curve: THREE.Curve<THREE.Vector3>, segs: number, radial: number, radius: (t: number) => number,
  out: { pos: number[]; nor: number[]; uv: number[]; idx: number[] }) {
  const frames = curve.computeFrenetFrames(segs, false);
  const base = out.pos.length / 3;
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, p);
    const r = radius(t);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      n.copy(frames.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a)).normalize();
      out.pos.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
      out.nor.push(n.x, n.y, n.z);
      out.uv.push(j / radial, t);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radial; j++) {
      const a = base + i * (radial + 1) + j, b = a + radial + 1;
      out.idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
}

/** Pick tree sites on the mud banks, spaced apart, kept off open water. */
export function placeTrees(heightAt: (x: number, z: number) => number, count = 64,
  forced: { x: number; z: number; r: number }[] = [], keepClear: { x: number; z: number; r: number }[] = []): Tree[] {
  const rnd = mulberry32(2024);
  const trees: Tree[] = forced.map((f) => ({ x: f.x, z: f.z, r: f.r, h: 8, ground: Math.max(heightAt(f.x, f.z), 0.3) }));
  let tries = 0;
  while (trees.length < count && tries < 6000) {
    tries++;
    const x = (rnd() - 0.5) * 170, z = 135 - rnd() * 280;
    const g = heightAt(x, z);
    if (g < 0.3) continue;
    // hug the channels so canopies overhang the water
    const wd = waterDistance(x, z);
    if (wd > 9 && rnd() > 0.1) continue;
    const r = 6.5 + rnd() * 5.5;
    if (keepClear.some((k) => Math.hypot(k.x - x, k.z - z) < k.r + r * 0.8)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < (t.r + r) * 0.62)) continue;
    trees.push({ x, z, r, h: 12 + rnd() * 7, ground: g });
  }
  return trees;
}

export function createMangroves(shared: Shared, heightAt: (x: number, z: number) => number, trees: Tree[]) {
  const rnd = mulberry32(77);
  const wood = { pos: [] as number[], nor: [] as number[], uv: [] as number[], idx: [] as number[] };
  const cards: number[] = []; // per card: cx,cy,cz, size, clusterX,Y,Z, seed
  const spikes: number[] = []; // x, y, z, height

  for (const tr of trees) {
    const g = tr.ground;
    const rootTop = g + 1.6 + rnd() * 1.2; // trunk starts above the root fan
    const lean = new THREE.Vector2(rnd() - 0.5, rnd() - 0.5).multiplyScalar(2.2);
    // twisted trunk
    const tp: THREE.Vector3[] = [];
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const tw = fbm(tr.x * 0.1 + t * 2, tr.z * 0.1, 2, 3) - 0.5;
      tp.push(new THREE.Vector3(
        tr.x + lean.x * t * t * 2 + tw * 1.4,
        rootTop + t * (tr.h - rootTop),
        tr.z + lean.y * t * t * 2 - tw * 1.1));
    }
    const trunk = new THREE.CatmullRomCurve3(tp);
    const R = 0.6 + rnd() * 0.35;
    tube(trunk, 14, 7, (t) => R * (1.15 - 0.55 * t), wood);

    // arching stilt roots: from the lower trunk, out and down into the mud
    const nRoots = 9 + Math.floor(rnd() * 6);
    for (let k = 0; k < nRoots; k++) {
      const a = (k / nRoots) * Math.PI * 2 + rnd() * 0.5;
      const start = trunk.getPointAt(0.05 + rnd() * 0.18);
      const dist = 2.5 + rnd() * 3.5;
      const ex = tr.x + Math.cos(a) * dist, ez = tr.z + Math.sin(a) * dist;
      const end = new THREE.Vector3(ex, heightAt(ex, ez) - 0.4, ez);
      const mid = start.clone().lerp(end, 0.45);
      mid.y = start.y + 0.6 + rnd() * 0.8;
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const rr = 0.09 + rnd() * 0.07;
      tube(curve, 10, 5, (t) => rr * (1.25 - 0.45 * t), wood);
    }

    // branches carrying canopy clusters
    const nBr = 4 + Math.floor(rnd() * 3);
    for (let k = 0; k < nBr; k++) {
      const s = trunk.getPointAt(0.55 + rnd() * 0.35);
      const a = (k / nBr) * Math.PI * 2 + rnd();
      const len = tr.r * (0.45 + rnd() * 0.4);
      const e = new THREE.Vector3(s.x + Math.cos(a) * len, s.y + 1.5 + rnd() * 2.5, s.z + Math.sin(a) * len);
      const m = s.clone().lerp(e, 0.5); m.y += 0.8;
      tube(new THREE.QuadraticBezierCurve3(s, m, e), 6, 5, (t) => R * 0.45 * (1 - 0.6 * t), wood);
      // leaf cluster around the branch tip
      const cr = 3.0 + rnd() * 2.4;
      const n = 190;
      for (let c = 0; c < n; c++) {
        const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, rr = Math.cbrt(rnd());
        const sx = Math.sqrt(1 - u * u) * Math.cos(th), sz = Math.sqrt(1 - u * u) * Math.sin(th);
        cards.push(e.x + sx * cr * rr * 1.25, e.y + u * cr * rr * 0.6 + 0.6, e.z + sz * cr * rr * 1.25,
          0.9 + rnd() * 0.8, e.x, e.y, e.z, rnd());
      }
    }
    // a crown cluster on top
    const top = trunk.getPointAt(1);
    const cr = 3.8 + rnd() * 2;
    for (let c = 0; c < 240; c++) {
      const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, rr = Math.cbrt(rnd());
      const sx = Math.sqrt(1 - u * u) * Math.cos(th), sz = Math.sqrt(1 - u * u) * Math.sin(th);
      cards.push(top.x + sx * cr * rr * 1.3, top.y + u * cr * rr * 0.55 + 1.0, top.z + sz * cr * rr * 1.3,
        1.0 + rnd() * 0.9, top.x, top.y + 0.5, top.z, rnd());
    }

    // pneumatophores: spiky breathing roots poking out of the mud and shallows
    for (let k = 0; k < 70; k++) {
      const a = rnd() * Math.PI * 2, d = 2 + Math.sqrt(rnd()) * (tr.r + 4);
      const x = tr.x + Math.cos(a) * d, z = tr.z + Math.sin(a) * d;
      const y = heightAt(x, z);
      if (y < -0.2) continue;
      spikes.push(x, Math.min(y, 0.0) - 0.05, z, 0.3 + rnd() * 0.5 + Math.max(-y, 0) * 0.8);
    }
  }

  // ---------- wood (trunks, roots, branches) ----------
  const woodGeo = new THREE.BufferGeometry();
  woodGeo.setAttribute('position', new THREE.Float32BufferAttribute(wood.pos, 3));
  woodGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wood.nor, 3));
  woodGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wood.uv, 2));
  woodGeo.setIndex(wood.idx);
  const woodMat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uBark: { value: new THREE.Color('#2b2a22') },
      uBarkLit: { value: new THREE.Color('#6a604a') },
      uMoss: { value: new THREE.Color('#2f4a1e') },
      uMossLit: { value: new THREE.Color('#9ab02a') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld; varying vec3 vN; varying vec2 vUv;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uBark, uBarkLit, uMoss, uMossLit;
      varying vec3 vWorld; varying vec3 vN; varying vec2 vUv;
      void main(){
        vec3 n = normalize(vN);
        float shade = cloudShade(vWorld);
        float ndl = dot(n, uSunDir);
        float lit = (1.0 - shade) * smoothstep(-0.1, 0.35, ndl);
        // bark grain runs along the wood
        float grain = texture2D(tNoise, vec2(vUv.x * 2.0, vUv.y * 0.4) + vWorld.xz * 0.05).b;
        vec3 bark = mix(uBark, uBarkLit, lit) * (0.75 + grain * 0.5);
        // moss creeps over upward-facing wood and the damp lower trunk
        float mn = texture2D(tNoise, vWorld.xz * 0.15 + vWorld.y * 0.08).r;
        float mossAmt = smoothstep(0.4, 0.7, n.y * 0.6 + mn * 0.7 + (1.0 - smoothstep(0.0, 4.0, vWorld.y)) * 0.25);
        vec3 moss = mix(uMoss, uMossLit, lit) * (0.8 + grain * 0.4);
        vec3 col = mix(bark, moss, mossAmt);
        // wet dark band where wood meets the water
        col *= mix(0.45, 1.0, smoothstep(0.0, 0.6, vWorld.y));
        col = mix(col * vec3(0.7, 0.85, 0.9), col, lit);
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const woodMesh = new THREE.Mesh(woodGeo, woodMat);
  woodMesh.frustumCulled = false;

  // ---------- canopy leaf cards ----------
  const nCards = cards.length / 8;
  const cardGeo = new THREE.InstancedBufferGeometry();
  cardGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  cardGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const a0 = new Float32Array(nCards * 4), a1 = new Float32Array(nCards * 4);
  for (let i = 0; i < nCards; i++) {
    a0.set(cards.slice(i * 8, i * 8 + 4), i * 4);
    a1.set(cards.slice(i * 8 + 4, i * 8 + 8), i * 4);
  }
  cardGeo.setAttribute('aCard', new THREE.InstancedBufferAttribute(a0, 4));
  cardGeo.setAttribute('aCluster', new THREE.InstancedBufferAttribute(a1, 4));
  cardGeo.instanceCount = nCards;
  const leafMat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uLeafDeep: { value: new THREE.Color('#04110e') },
      uLeafShade: { value: new THREE.Color('#0b2620') },
      uLeafMid: { value: new THREE.Color('#1c3f22') },
      uLeafLit: { value: new THREE.Color('#8fae28') },
      uRustle: { value: 0 },
      uRustlePos: { value: new THREE.Vector3(0, 0, 9) }, // x, z, radius
      uLeafHint: { value: 0 },
      uCut: { value: new THREE.Vector3(-999, -999, 0) }, // screen-space cut-away around the boat (px x, px y, radius)
    },
    vertexShader: /* glsl */ `
      ${COMMON_GLSL}
      attribute vec4 aCard;
      attribute vec4 aCluster;
      uniform float uRustle;
      uniform vec3 uRustlePos;
      varying vec2 vUv; varying vec3 vN; varying vec3 vWorld; varying float vSeed; varying float vDepth; varying float vNear;
      void main(){
        vec3 c = aCard.xyz;
        float seed = aCluster.w;
        // sway with ambient wind and the player's gust
        vec2 bd; float ba;
        windAt(c.xz, seed, fract(seed * 7.0), vec2(1.0, 0.0), bd, ba);
        float near = 1.0 - smoothstep(uRustlePos.z * 0.5, uRustlePos.z, length(c.xz - uRustlePos.xy));
        vNear = near;
        float amp = 0.12 + ba * 0.35 + uRustle * near * (0.8 + 0.6 * sin(uTime * 17.0 + seed * 40.0));
        c.xz += bd * amp * sin(uTime * 2.2 + seed * 30.0) * 0.6 + bd * ba * 0.25;
        // card orientation: mostly facing up/out (seen from above), random spin
        vec3 sph = normalize(c - aCluster.xyz + vec3(0.0, 0.6, 0.0));
        vec3 up = normalize(mix(sph, vec3(0.0, 1.0, 0.0), 0.35));
        float a = seed * 6.283;
        vec3 t = normalize(cross(up, vec3(cos(a), 0.0, sin(a))));
        vec3 b = cross(up, t);
        vec3 wp = c + (t * position.x + b * position.y) * aCard.w;
        vUv = position.xy + 0.5;
        vN = sph; // spherised normal: the whole cluster shades as one soft mass
        vWorld = wp;
        vSeed = seed;
        vDepth = length(aCard.xyz - aCluster.xyz);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uLeafDeep, uLeafShade, uLeafMid, uLeafLit;
      uniform float uLeafHint;
      uniform vec3 uCut;
      varying vec2 vUv; varying vec3 vN; varying vec3 vWorld; varying float vSeed; varying float vDepth; varying float vNear;
      void main(){
        // ragged stippled blob of leaves
        vec2 q = vUv - 0.5;
        float d = length(q) * 2.0;
        float n = texture2D(tNoise, vUv * 0.35 + vSeed * 3.1).b;
        float n2 = texture2D(tNoise, vUv * 0.9 + vSeed * 1.7).g;
        if (d > 0.62 + (n - 0.5) * 0.9 + (n2 - 0.5) * 0.3) discard;
        // soft cut-away: leaves thin out around the boat so it is never lost under the canopy
        float cd = length(gl_FragCoord.xy - uCut.xy) / max(uCut.z, 1.0);
        float keep = smoothstep(0.55, 1.0, cd);
        float dith = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
        if (dith > keep && vWorld.y > 3.0) discard;
        vec3 nn = normalize(vN);
        float ndl = dot(nn, uSunDir);
        float pool = canopyLit(vWorld);
        float l = ndl * 0.7 + pool * 0.2 - 0.16 - (1.0 - smoothstep(0.0, 3.5, vDepth)) * 0.3;
        vec3 col = mix(uLeafDeep, uLeafShade, smoothstep(-0.5, -0.1, l));
        col = mix(col, uLeafMid, smoothstep(0.0, 0.25, l));
        col = mix(col, uLeafLit * 1.2, smoothstep(0.5, 0.66, l + (n2 - 0.5) * 0.25));
        col *= 0.85 + n * 0.3;
        // hint: leaves on the far-side tree glint, inviting a gust
        float glint = step(0.93, fract(vSeed * 91.7 + floor(uTime * 1.5 + vSeed * 7.0) * 0.37));
        col += uLeafLit * 1.4 * glint * vNear * uLeafHint * (0.5 + 0.5 * sin(uTime * 3.0 + vSeed * 20.0));
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
  const leaves = new THREE.Mesh(cardGeo, leafMat);
  leaves.frustumCulled = false;

  // ---------- pneumatophores ----------
  const nSp = spikes.length / 4;
  const cone = new THREE.ConeGeometry(0.09, 1, 5, 1);
  cone.translate(0, 0.5, 0);
  const spGeo = new THREE.InstancedBufferGeometry();
  spGeo.index = cone.index;
  spGeo.setAttribute('position', cone.getAttribute('position'));
  spGeo.setAttribute('normal', cone.getAttribute('normal'));
  spGeo.setAttribute('aSpike', new THREE.InstancedBufferAttribute(new Float32Array(spikes), 4));
  spGeo.instanceCount = nSp;
  const spMat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uCol: { value: new THREE.Color('#3a3626') }, uTip: { value: new THREE.Color('#7a7050') } },
    vertexShader: /* glsl */ `
      attribute vec4 aSpike;
      varying vec3 vWorld; varying float vT;
      void main(){
        vec3 p = position;
        float lean = fract(aSpike.x * 3.17) - 0.5;
        p.x += lean * 0.15 * p.y;
        vec3 wp = aSpike.xyz + vec3(p.x, p.y * aSpike.w, p.z);
        vWorld = wp; vT = p.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uCol, uTip;
      varying vec3 vWorld; varying float vT;
      void main(){
        float lit = 1.0 - cloudShade(vWorld);
        vec3 col = mix(uCol * 0.5, uTip, vT) * mix(0.55, 1.35, lit);
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const spikesMesh = new THREE.Mesh(spGeo, spMat);
  spikesMesh.frustumCulled = false;

  const group = new THREE.Group();
  group.add(woodMesh, leaves, spikesMesh);
  return { group, leafMaterial: leafMat };
}
