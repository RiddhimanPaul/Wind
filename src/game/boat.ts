import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';

/** Shared toon material for small props (boat, boatman): vertex colours + pool light. */
export function propMaterial(shared: Shared, extra = '') {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uRim: { value: new THREE.Color('#e8622a') },
      uWoodIn: { value: new THREE.Color('#4a2e1c') },
      uRib: { value: new THREE.Color('#2a1a10') },
    },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float aPart;
      varying vec3 vWorld; varying vec3 vN; varying vec3 vCol; varying vec2 vUv; varying float vPart;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vCol = color; vUv = uv; vPart = aPart;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uRim, uWoodIn, uRib;
      varying vec3 vWorld; varying vec3 vN; varying vec3 vCol; varying vec2 vUv; varying float vPart;
      ${extra}
      void main(){
        vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 base = vCol;
        if (vPart > 0.5 && vPart < 1.5) {
          // hull: orange rim band, ribbed interior seen from above
          float rim = 1.0 - smoothstep(0.06, 0.1, min(vUv.x, 1.0 - vUv.x));
          base = gl_FrontFacing ? mix(vCol, uRim * 0.8, 0.0) : uWoodIn;
          if (!gl_FrontFacing) {
            float rib = smoothstep(0.42, 0.5, abs(fract(vUv.y * 11.0) - 0.5)) * step(0.12, vUv.y) * step(vUv.y, 0.88);
            base = mix(base, uRib, rib);
          }
          base = mix(base, uRim, rim);
        }
        float lit = groundLit(vWorld);
        float ndl = dot(n, uSunDir);
        vec3 col = base * toonLight(ndl * 1.2 + 0.25, 1.0 - lit);
        // the orange accent stays readable even in deep shade
        float warm = step(0.5, base.r - base.b) * step(0.35, base.r);
        col = mix(col, base * (0.75 + lit * 0.6), warm * 0.7);
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
}

function tag(g: THREE.BufferGeometry, color: string, part: number) {
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3), p = new Float32Array(n);
  for (let i = 0; i < n; i++) { col.set([c.r, c.g, c.b], i * 3); p[i] = part; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aPart', new THREE.BufferAttribute(p, 1));
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}

/** Dugout hull: an open, double-sided shell. Length along +z (bow at +z). */
function hullGeometry(L = 5.2, W = 0.95, D = 0.42) {
  const segL = 24, segA = 12;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segL; i++) {
    const t = i / segL;
    const s = Math.sin(Math.PI * t);
    const w = (W / 2) * Math.pow(s, 0.55);
    const d = D * Math.pow(s, 0.35);
    const rise = Math.pow(Math.abs(t - 0.5) * 2, 3) * 0.25; // ends rise a little
    for (let j = 0; j <= segA; j++) {
      const a = (j / segA) * Math.PI; // 0 = left rim, pi = right rim
      pos.push(-Math.cos(a) * w, rise - Math.sin(a) * d + 0.25, (t - 0.5) * L);
      uv.push(j / segA, t);
    }
  }
  for (let i = 0; i < segL; i++) for (let j = 0; j < segA; j++) {
    const a = i * (segA + 1) + j, b = a + segA + 1;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createBoat(shared: Shared) {
  const mat = propMaterial(shared);
  const group = new THREE.Group();
  const hull = new THREE.Mesh(tag(hullGeometry(), '#5a3a22', 1), mat);
  group.add(hull);

  // boatman: standing near the stern with a long pole
  const man = new THREE.Group();
  const legs = new THREE.Mesh(tag(new THREE.CylinderGeometry(0.13, 0.16, 0.8, 6).translate(0, 0.65, 0), '#2a2620', 0), mat);
  const body = new THREE.Mesh(tag(new THREE.CylinderGeometry(0.17, 0.24, 0.7, 7).translate(0, 1.35, 0), '#d8d0b8', 0), mat);
  const shawl = new THREE.Mesh(tag(new THREE.ConeGeometry(0.34, 0.45, 7).translate(0, 1.62, 0), '#e8622a', 0), mat);
  const head = new THREE.Mesh(tag(new THREE.SphereGeometry(0.15, 10, 8).translate(0, 1.92, 0), '#6a4630', 0), mat);
  const hat = new THREE.Mesh(tag(new THREE.ConeGeometry(0.3, 0.16, 10).translate(0, 2.06, 0), '#b8a46a', 0), mat);
  man.add(legs, body, shawl, head, hat);
  man.position.set(0, 0.05, -1.5);
  group.add(man);
  const pole = new THREE.Mesh(tag(new THREE.CylinderGeometry(0.03, 0.03, 5.2, 5).translate(0, 2.6, 0), '#3a2a1a', 0), mat);
  const poleArm = new THREE.Group();
  poleArm.position.set(0.25, 1.5, -1.4);
  poleArm.add(pole);
  group.add(poleArm);

  const tmpP = new THREE.Vector3(), tmpT = new THREE.Vector3();
  group.scale.setScalar(1.6);
  return {
    group,
    /**
     * pose the boat at a world position/heading.
     * poling: 0..1 how hard the boatman is poling; mood: 0 relaxed, 1 frozen (tiger)
     */
    pose(p: THREE.Vector3, tangent: THREE.Vector3, t: number, poling: number, mood: number) {
      tmpP.copy(p); tmpT.copy(tangent);
      group.position.set(p.x, -0.12 + Math.sin(t * 1.3) * 0.03, p.z);
      group.rotation.set(Math.sin(t * 0.9) * 0.03, Math.atan2(tangent.x, tangent.z), Math.sin(t * 1.1) * 0.025);
      // pole stroke: plunge behind, push, lift
      const ph = t * 1.4;
      const stroke = poling * (0.5 + 0.5 * Math.sin(ph));
      poleArm.rotation.set(-0.35 - stroke * 0.55, 0, 0.25 - mood * 0.2);
      man.rotation.set(-stroke * 0.12 + mood * 0.25, mood * 0.6, 0);
      man.position.y = 0.05 - mood * 0.35; // crouch when frozen
    },
  };
}
