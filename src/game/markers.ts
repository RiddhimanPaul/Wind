import * as THREE from 'three';

/**
 * World-space guidance, drawn on top of everything (soft, additive):
 *  - target ring: dashed, slowly turning, with a progress arc that fills
 *  - chevrons: arrows on the water showing which way to push the boat
 *  - gust cursor: a soft swirl where the player's wind is blowing
 */
const ringMat = (color: string) => new THREE.ShaderMaterial({
  uniforms: {
    uTime: { value: 0 }, uProgress: { value: 0 }, uAlpha: { value: 0 }, uColor: { value: new THREE.Color(color) },
    uMode: { value: 0 }, // 0 target ring, 1 gust swirl, 2 chevron
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform float uTime, uProgress, uAlpha, uMode;
    uniform vec3 uColor;
    varying vec2 vUv;
    void main(){
      float r = length(vUv);
      float a = atan(vUv.y, vUv.x);
      float aa = fwidth(r) * 1.5;
      float m = 0.0;
      if (uMode < 0.5) {
        // dashed outer ring that turns, a bright progress arc, and a soft inner glow pulse
        float ring = smoothstep(0.88 - aa, 0.88, r) * (1.0 - smoothstep(0.92, 0.92 + aa, r));
        float dash = step(0.45, fract((a + uTime * 0.25) / 6.2832 * 18.0));
        float ang = fract((-a + 1.5708) / 6.2832); // 0 at 12 o'clock, clockwise
        float prog = step(ang, uProgress) * smoothstep(0.95 - aa, 0.95, r) * (1.0 - smoothstep(1.0, 1.0 + aa, r));
        float pulse = (1.0 - smoothstep(0.0, 0.86, r)) * (0.5 + 0.5 * sin(uTime * 2.4 - r * 6.0)) * 0.18;
        m = ring * mix(0.55, 1.0, dash) + prog * 1.4 + pulse;
      } else if (uMode < 1.5) {
        // gust swirl: two spiral arms and a faint rim
        float spiral = sin(a * 2.0 - log(r + 0.05) * 5.0 - uTime * 6.0);
        float arms = smoothstep(0.55, 1.0, spiral) * smoothstep(0.15, 0.45, r) * (1.0 - smoothstep(0.75, 1.0, r));
        float rim = smoothstep(0.9 - aa, 0.92, r) * (1.0 - smoothstep(0.96, 0.96 + aa, r));
        m = arms * 0.9 + rim * 0.5;
      } else {
        // chevron pointing +y
        vec2 p = vUv;
        float d = abs(p.y - 0.25 + abs(p.x) * 0.9);
        m = (1.0 - smoothstep(0.12, 0.12 + aa * 2.0, d)) * step(abs(p.x), 0.75);
      }
      gl_FragColor = vec4(uColor * m * uAlpha, 1.0);
    }`,
  transparent: true,
  depthTest: false,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});

export function createMarkers() {
  const plane = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const target = new THREE.Mesh(plane, ringMat('#f2f6a8'));
  const gust = new THREE.Mesh(plane, ringMat('#d8f0c8'));
  (gust.material as THREE.ShaderMaterial).uniforms.uMode.value = 1;
  const chevrons: THREE.Mesh[] = [];
  const group = new THREE.Group();
  group.add(target, gust);
  for (let i = 0; i < 4; i++) {
    const c = new THREE.Mesh(plane, ringMat('#f2f6a8'));
    (c.material as THREE.ShaderMaterial).uniforms.uMode.value = 2;
    chevrons.push(c);
    group.add(c);
  }
  for (const m of [target, gust, ...chevrons]) { m.renderOrder = 100; m.frustumCulled = false; }
  const u = (m: THREE.Mesh) => (m.material as THREE.ShaderMaterial).uniforms;
  let targetA = 0, chevA = 0;
  return {
    group,
    update(dt: number, t: number, opts: {
      target: { x: number; y: number; z: number; r: number; progress: number } | null;
      chevrons: { points: THREE.Vector3[]; tangents: THREE.Vector3[] } | null;
      gust: { x: number; z: number; r: number; strength: number; visible: boolean };
    }) {
      targetA += ((opts.target ? 1 : 0) - targetA) * Math.min(1, dt * 3);
      if (opts.target) {
        target.position.set(opts.target.x, opts.target.y + 0.2, opts.target.z);
        target.scale.setScalar(opts.target.r);
        u(target).uProgress.value += (opts.target.progress - u(target).uProgress.value) * Math.min(1, dt * 6);
      }
      u(target).uAlpha.value = targetA * 0.6;
      u(target).uTime.value = t;
      target.visible = targetA > 0.01;

      chevA += ((opts.chevrons ? 1 : 0) - chevA) * Math.min(1, dt * 3);
      chevrons.forEach((c, i) => {
        const pts = opts.chevrons?.points, tans = opts.chevrons?.tangents;
        if (pts && pts[i]) {
          c.position.copy(pts[i]).setY(0.25);
          c.rotation.y = Math.atan2(tans![i].x, tans![i].z) + Math.PI;
          c.scale.setScalar(1.3);
        }
        const wave = 0.5 + 0.5 * Math.sin(t * 3.0 - i * 1.1);
        u(c).uAlpha.value = chevA * (0.25 + 0.6 * wave);
        u(c).uTime.value = t;
        c.visible = chevA > 0.01;
      });

      gust.position.set(opts.gust.x, 0.3, opts.gust.z);
      gust.scale.setScalar(opts.gust.r * 1.1);
      u(gust).uAlpha.value = opts.gust.visible ? 0.16 + opts.gust.strength * 0.35 : 0;
      u(gust).uTime.value = t;
    },
  };
}
