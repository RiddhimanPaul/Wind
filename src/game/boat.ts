import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';

/**
 * Low-poly wooden dinghy (after the reference): faceted planked hull with a
 * transom and pointed stem, gunwale rail, thwarts, floorboards, a mast with a
 * dark furled sail lashed to a slanted yard, barrel, crate, lantern, oar —
 * plus a low-poly boatman poling at the stern. Everything is flat-shaded
 * facets with per-face colours. Local frame: bow toward +z.
 */

/** Accumulates flat-shaded triangles with colour + emissive. */
class Builder {
  pos: number[] = [];
  col: number[] = [];
  emit: number[] = [];
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color, out?: THREE.Vector3, emit = 0) {
    // orient so the face normal points along `out` (if given)
    if (out) {
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
      if (n.dot(out) < 0) [b, c] = [c, b];
    }
    for (const v of [a, b, c]) { this.pos.push(v.x, v.y, v.z); this.col.push(color.r, color.g, color.b); this.emit.push(emit); }
  }
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, color: THREE.Color, out?: THREE.Vector3, emit = 0) {
    this.tri(a, b, c, color, out, emit);
    this.tri(a, c, d, color, out, emit);
  }
  /** add any three.js geometry (flat-shaded), transformed, with one colour */
  geom(g: THREE.BufferGeometry, m: THREE.Matrix4, color: THREE.Color, emit = 0) {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.applyMatrix4(m);
    const p = ng.attributes.position;
    for (let i = 0; i < p.count; i++) { this.pos.push(p.getX(i), p.getY(i), p.getZ(i)); this.col.push(color.r, color.g, color.b); this.emit.push(emit); }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aEmit', new THREE.Float32BufferAttribute(this.emit, 1));
    g.computeVertexNormals(); // non-indexed -> flat facets
    return g;
  }
}

const C = (h: string) => new THREE.Color(h);
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const M = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), V(sx, sy, sz));

export function lowPolyMaterial(shared: Shared) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uInside: { value: 0.72 }, uLantern: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float aEmit;
      varying vec3 vWorld; varying vec3 vN; varying vec3 vCol; varying float vEmit;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vCol = color; vEmit = aEmit;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform float uInside, uLantern;
      varying vec3 vWorld; varying vec3 vN; varying vec3 vCol; varying float vEmit;
      void main(){
        vec3 n = normalize(vN);
        vec3 base = vCol;
        if (!gl_FrontFacing) { n = -n; base *= uInside; } // inside of the hull: a touch darker
        float lit = groundLit(vWorld);
        float ndl = dot(n, uSunDir);
        // faceted look: each face gets its own band of light; a soft fill from the sky keeps it readable
        vec3 L = toonLight(ndl * 1.1 + 0.25, 1.0 - lit);
        L = mix(vec3(dot(L, vec3(0.333))), L, 0.45); // keep the wood its own warm brown
        vec3 col = base * L;
        float fill = 0.35 + 0.25 * n.y;
        col = max(col, base * fill * vec3(0.75, 0.85, 0.9));
        col = mix(col, mix(base * 0.18, base * 3.2, uLantern), vEmit);
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
}

function hull(b: Builder) {
  const L = 4.4;
  //            transom ........................................... bow
  const t = [0, 0.14, 0.3, 0.46, 0.62, 0.77, 0.9, 1.0];
  const bw = [0.56, 0.7, 0.76, 0.77, 0.73, 0.6, 0.36, 0.0];
  const gh = [0.62, 0.58, 0.56, 0.55, 0.56, 0.6, 0.68, 0.82];
  const bot = [0.13, 0.05, 0.0, 0.0, 0.02, 0.1, 0.3, 0.62];
  const plankHi = C('#b77b48'), plankLo = C('#94603a'), bottom = C('#6a4428'), rail = C('#cf9a62'), transom = C('#8c5834');
  const sect = (i: number, side: number) => {
    const z = (t[i] - 0.5) * L;
    const gw = V(side * bw[i], gh[i], z);
    const mid = V(side * bw[i] * 0.94, gh[i] * 0.55 + bot[i] * 0.45, z);
    const chine = V(side * bw[i] * 0.56, bot[i] + 0.06, z);
    const keel = V(0, bot[i] - 0.02, z);
    return [gw, mid, chine, keel];
  };
  for (let i = 0; i < t.length - 1; i++) {
    for (const side of [-1, 1]) {
      const a = sect(i, side), c = sect(i + 1, side);
      const out = V(side, 0, 0);
      b.quad(a[0], c[0], c[1], a[1], plankHi, out);
      b.quad(a[1], c[1], c[2], a[2], plankLo, out);
      b.quad(a[2], c[2], c[3], a[3], bottom, V(side * 0.4, -1, 0));
      // gunwale rail: a flat cap strip riding on the sheer line
      const r0 = V(side * (bw[i] + 0.04), gh[i] + 0.04, a[0].z), r1 = V(side * (bw[i + 1] + 0.04), gh[i + 1] + 0.04, c[0].z);
      const r2 = V(side * Math.max(bw[i + 1] - 0.07, 0), gh[i + 1] + 0.04, c[0].z), r3 = V(side * Math.max(bw[i] - 0.07, 0), gh[i] + 0.04, a[0].z);
      b.quad(r0, r1, r2, r3, rail, V(0, 1, 0));
      b.quad(r0, r1, V(r1.x, r1.y - 0.07, r1.z), V(r0.x, r0.y - 0.07, r0.z), rail, out);
    }
  }
  // transom: a flat board closing the stern
  const L0 = sect(0, -1), R0 = sect(0, 1);
  const ring = [L0[0], L0[1], L0[2], L0[3], R0[2], R0[1], R0[0]];
  const c0 = V(0, (gh[0] + bot[0]) / 2, L0[0].z);
  for (let i = 0; i < ring.length - 1; i++) b.tri(c0, ring[i], ring[i + 1], transom, V(0, 0, -1));
  b.tri(c0, ring[ring.length - 1], ring[0], transom, V(0, 0, -1));
  // floorboards
  const floor = C('#7f5232');
  for (let i = 1; i < 5; i++) {
    const z0 = (t[i] - 0.5) * L, z1 = (t[i + 1] - 0.5) * L;
    const w0 = bw[i] * 0.5, w1 = bw[i + 1] * 0.5, y0 = bot[i] + 0.1, y1 = bot[i + 1] + 0.1;
    b.quad(V(-w0, y0, z0), V(w0, y0, z0), V(w1, y1, z1), V(-w1, y1, z1), floor, V(0, 1, 0));
  }
  // thwarts (light seats across the boat)
  const seat = C('#d6a66c');
  for (const [tt, w] of [[0.3, 0.74], [0.5, 0.75], [0.7, 0.66]] as const) {
    const z = (tt - 0.5) * L;
    b.geom(new THREE.BoxGeometry(w * 2 - 0.12, 0.05, 0.24), M(0, 0.44, z), seat);
  }
  return { L, t, gh, bw };
}

export function createBoat(shared: Shared) {
  const mat = lowPolyMaterial(shared);
  const b = new Builder();
  const { L } = hull(b);

  // mast, slanted yard and the dark furled sail lashed to it
  const mastZ = (0.7 - 0.5) * L;
  b.geom(new THREE.CylinderGeometry(0.035, 0.055, 3.1, 6), M(0.0, 0.42 + 1.55, mastZ), C('#a8703e'));
  const yardA = V(0.06, 3.3, mastZ - 0.55), yardB = V(0.06, 1.25, mastZ + 0.75);
  const yardDir = yardB.clone().sub(yardA);
  const yardLen = yardDir.length();
  const yardQ = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), yardDir.clone().normalize());
  const yardM = new THREE.Matrix4().compose(yardA.clone().addScaledVector(yardDir, 0.5), yardQ, V(1, 1, 1));
  b.geom(new THREE.CylinderGeometry(0.03, 0.03, yardLen, 5), yardM, C('#9a6434'));
  const sail = C('#26272d'), rope = C('#d9c08c');
  for (let k = 0; k < 6; k++) {
    const p = yardA.clone().addScaledVector(yardDir, 0.08 + k * 0.155);
    const ico = new THREE.IcosahedronGeometry(0.22, 0);
    const wob = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, k * 0.7, 0));
    b.geom(ico, new THREE.Matrix4().compose(p.clone().add(V(0.12, -0.04, 0.06)), yardQ.clone().multiply(wob), V(1.15, 0.85, 1.35)), sail);
    if (k > 0) b.geom(new THREE.TorusGeometry(0.14, 0.022, 3, 6), new THREE.Matrix4().compose(p.clone().addScaledVector(yardDir, -0.09).add(V(0.06, 0, 0)), yardQ.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0))), V(1, 1, 1)), rope);
  }
  // coiled rope on the floor
  b.geom(new THREE.TorusGeometry(0.16, 0.05, 4, 8), M(0.18, 0.2, 0.15, Math.PI / 2), C('#e2cc98'));
  // barrel (banded), crate and lantern near the stern
  const barrelZ = (0.17 - 0.5) * L;
  const lathe = new THREE.LatheGeometry([0, 0, 0.17, 0, 0.21, 0.2, 0.17, 0.42, 0, 0.42].reduce<THREE.Vector2[]>((a, v, i, arr) => (i % 2 ? a : [...a, new THREE.Vector2(v, arr[i + 1])]), []), 8);
  b.geom(lathe, M(-0.28, 0.16, barrelZ), C('#a76c3c'));
  for (const y of [0.08, 0.34]) b.geom(new THREE.CylinderGeometry(0.205, 0.205, 0.035, 8), M(-0.28, 0.16 + y, barrelZ), C('#4c3020'));
  b.geom(new THREE.BoxGeometry(0.34, 0.3, 0.34), M(0.26, 0.28, barrelZ - 0.1, 0, 0.3), C('#bd8650'));
  // lantern on the crate: dark frame, glowing core
  const lx = 0.26, ly = 0.43, lz = barrelZ - 0.1;
  b.geom(new THREE.BoxGeometry(0.2, 0.05, 0.2), M(lx, ly + 0.03, lz), C('#2a2420'));
  b.geom(new THREE.BoxGeometry(0.15, 0.22, 0.15), M(lx, ly + 0.17, lz), C('#ffd27a'), 1);
  for (const [dx, dz] of [[-0.08, -0.08], [0.08, -0.08], [-0.08, 0.08], [0.08, 0.08]]) b.geom(new THREE.BoxGeometry(0.025, 0.24, 0.025), M(lx + dx, ly + 0.17, lz + dz), C('#2a2420'));
  b.geom(new THREE.ConeGeometry(0.14, 0.12, 4), M(lx, ly + 0.34, lz, 0, Math.PI / 4), C('#2a2420'));
  b.geom(new THREE.TorusGeometry(0.04, 0.012, 3, 6), M(lx, ly + 0.43, lz), C('#2a2420'));
  // oar resting in the boat, blade over the gunwale (shaft + blade share one transform)
  const oarM = new THREE.Matrix4().compose(V(0.1, 0.58, 0.35), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.5, Math.PI / 2 - 0.12)), V(1, 1, 1));
  b.geom(new THREE.CylinderGeometry(0.025, 0.025, 2.2, 5), oarM, C('#c08a54'));
  b.geom(new THREE.BoxGeometry(0.03, 0.5, 0.17), oarM.clone().multiply(M(0, -1.25, 0)), C('#c08a54'));

  const hullMesh = new THREE.Mesh(b.build(), mat);

  // ---- boatman (low-poly), standing at the stern with a long pole ----
  const man = new THREE.Group();
  const mb = new Builder();
  mb.geom(new THREE.CylinderGeometry(0.11, 0.14, 0.75, 6), M(0, 0.55, 0), C('#3a3128')); // legs / lungi
  mb.geom(new THREE.CylinderGeometry(0.18, 0.22, 0.62, 6), M(0, 1.2, 0), C('#e6dcc4'));   // kurta
  mb.geom(new THREE.CylinderGeometry(0.25, 0.2, 0.14, 6), M(0, 1.5, 0), C('#e8622a'));    // gamchha around shoulders
  mb.geom(new THREE.IcosahedronGeometry(0.14, 0), M(0, 1.7, 0.02), C('#7a4e32'));        // head
  mb.geom(new THREE.ConeGeometry(0.36, 0.2, 8), M(0, 1.86, 0), C('#d2b36a'));             // straw hat
  mb.geom(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 5), M(0.2, 1.25, 0.1, 0.5, 0, -0.4), C('#7a4e32')); // arm
  man.add(new THREE.Mesh(mb.build(), mat));
  man.position.set(0, 0.25, -1.45);
  const pb = new Builder();
  pb.geom(new THREE.CylinderGeometry(0.025, 0.03, 5.0, 5), M(0, 2.5, 0), C('#5a3e26'));
  const pole = new THREE.Mesh(pb.build(), mat);
  const poleArm = new THREE.Group();
  poleArm.position.set(0.25, 1.45, -1.35);
  poleArm.add(pole);

  const inner = new THREE.Group();
  inner.add(hullMesh, man, poleArm);
  inner.scale.setScalar(1.35);
  const group = new THREE.Group();
  group.add(inner);

  return {
    group,
    /** lantern brightness 0..1 — it doubles as the boat's health */
    setLantern(k: number) { mat.uniforms.uLantern.value = k; },
    /** poling: 0..1 how hard the boatman poles; mood: 0 relaxed, 1 frozen (tiger) */
    pose(p: THREE.Vector3, tangent: THREE.Vector3, t: number, poling: number, mood: number) {
      group.position.set(p.x, -0.2 + Math.sin(t * 1.3) * 0.03, p.z);
      group.rotation.set(Math.sin(t * 0.9) * 0.025, Math.atan2(tangent.x, tangent.z), Math.sin(t * 1.1) * 0.02);
      const stroke = poling * (0.5 + 0.5 * Math.sin(t * 1.4));
      poleArm.rotation.set(-0.35 - stroke * 0.55, 0, 0.25 - mood * 0.2);
      man.rotation.set(-stroke * 0.12 + mood * 0.25, mood * 0.6, 0);
      man.position.y = 0.25 - mood * 0.35;
    },
  };
}
