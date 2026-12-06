import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { mulberry32 } from '../gfx/noise';

type Bird = { pos: THREE.Vector3; vel: THREE.Vector3; phase: number; rate: number; life: number; size: number; alive: boolean };

/**
 * Small birds bursting out of a shaken tree: a pool of instanced silhouettes
 * with flapping wings that scatter up and away, loosely flocking, then leave.
 */
export function createBirds(shared: Shared, max = 70) {
  // body + two wings; aWing: 0 body, ±1 wing tips, ±0.4 wing roots
  const pos = [
    // body (thin diamond, nose +z)
    0, 0, 0.32, 0.07, 0, 0, 0, 0, -0.3,
    0, 0, 0.32, 0, 0, -0.3, -0.07, 0, 0,
    // left wing
    -0.05, 0, 0.1, -0.5, 0, -0.05, -0.05, 0, -0.1,
    // right wing
    0.05, 0, 0.1, 0.05, 0, -0.1, 0.5, 0, -0.05,
    // tail
    0, 0, -0.22, -0.1, 0, -0.38, 0.1, 0, -0.38,
  ];
  const wing = [0, 0, 0, 0, 0, 0, -0.1, -1, -0.1, 0.1, 0.1, 1, 0, 0, 0];
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
  const aFlap = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2); // phase, alpha
  aFlap.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aFlap', aFlap);
  geo.instanceCount = max;
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uDark: { value: new THREE.Color('#1a2420') }, uLight: { value: new THREE.Color('#f2f0de') } },
    vertexShader: /* glsl */ `
      attribute float aWing;
      attribute vec2 aFlap;
      varying vec3 vWorld; varying float vA; varying float vW;
      void main(){
        vec3 p = position;
        float f = sin(aFlap.x);
        p.y += f * abs(aWing) * 0.38;
        p.x *= 1.0 - abs(f) * 0.25 * abs(aWing);
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
        vWorld = wp.xyz; vA = aFlap.y; vW = aWing;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uDark, uLight;
      varying vec3 vWorld; varying float vA; varying float vW;
      void main(){
        if (vA < 0.02) discard;
        float lit = groundLit(vWorld);
        // pale egrets with dark wingtips; brighter where they cross the sun pools
        vec3 col = uLight * (0.72 + lit * 0.45);
        col = mix(col, uDark, smoothstep(0.75, 0.95, abs(vW)));
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
  const inst = new THREE.InstancedMesh(geo, mat, max);
  inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  inst.frustumCulled = false;
  inst.renderOrder = 40;

  const rnd = mulberry32(4711);
  const birds: Bird[] = Array.from({ length: max }, () => ({
    pos: new THREE.Vector3(), vel: new THREE.Vector3(), phase: 0, rate: 20, life: 0, size: 1, alive: false,
  }));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3();
  const flock = new THREE.Vector3();

  return {
    mesh: inst,
    /** burst `n` birds out of a canopy centred at (x, y, z) with radius r; `away` = general escape direction */
    burst(x: number, y: number, z: number, r: number, n: number, away: THREE.Vector2) {
      let made = 0;
      for (const b of birds) {
        if (b.alive) continue;
        const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r;
        b.pos.set(x + Math.cos(a) * d, y - 1 + rnd() * 2.5, z + Math.sin(a) * d);
        const out = new THREE.Vector2(Math.cos(a), Math.sin(a)).multiplyScalar(0.6).add(away.clone().multiplyScalar(0.8)).normalize();
        const sp = 3 + rnd() * 2.5;
        b.vel.set(out.x * sp, 2.2 + rnd() * 2.5, out.y * sp);
        b.phase = rnd() * 6.28; b.rate = 22 + rnd() * 10; b.life = 0; b.size = 1.9 + rnd() * 0.9; b.alive = true;
        if (++made >= n) break;
      }
    },
    update(dt: number) {
      // loose flocking: everyone drifts toward the average heading
      flock.set(0, 0, 0);
      let n = 0;
      for (const b of birds) if (b.alive) { flock.add(b.vel); n++; }
      if (n) flock.divideScalar(n);
      birds.forEach((b, i) => {
        if (b.alive) {
          b.life += dt;
          b.vel.lerp(flock, Math.min(1, dt * 0.6));
          b.vel.y += (1.4 - b.vel.y) * Math.min(1, dt * 0.5); // settle into a steady climb
          b.vel.x += Math.sin(b.life * 3 + b.phase) * dt * 2; // flutter
          b.pos.addScaledVector(b.vel, dt);
          b.phase += dt * b.rate * (b.life < 1.2 ? 1.3 : 0.8);
          if (b.life > 8) b.alive = false;
        }
        const alpha = b.alive ? Math.min(1, b.life * 6) * (1 - THREE.MathUtils.smoothstep(b.life, 6.5, 8)) : 0;
        const h = Math.atan2(b.vel.x, b.vel.z);
        const pitch = -Math.atan2(b.vel.y, Math.hypot(b.vel.x, b.vel.z)) * 0.5;
        e.set(pitch, h, Math.sin(b.life * 2 + b.phase) * 0.25);
        q.setFromEuler(e);
        sc.setScalar(b.alive ? b.size : 0.0001);
        m.compose(b.pos, q, sc);
        inst.setMatrixAt(i, m);
        aFlap.setXY(i, b.phase, alpha);
      });
      inst.instanceMatrix.needsUpdate = true;
      aFlap.needsUpdate = true;
    },
  };
}
