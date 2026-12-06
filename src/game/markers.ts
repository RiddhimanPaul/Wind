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
      u(gust).uAlpha.value = 0; // replaced by createWindStreaks
      u(gust).uTime.value = t;
    },
  };
}

/**
 * Subtle wind indicator: three faint streaks of air trailing the cursor's
 * recent path (tapered, fading), plus a tiny soft glint where it is now.
 */
export function createWindStreaks() {
  const N = 26, R = 3;
  const verts = R * N * 2;
  const pos = new Float32Array(verts * 3);
  const along = new Float32Array(verts), across = new Float32Array(verts);
  const idx: number[] = [];
  for (let r = 0; r < R; r++) for (let i = 0; i < N; i++) {
    const v = (r * N + i) * 2;
    along[v] = along[v + 1] = i / (N - 1);
    across[v] = -1; across[v + 1] = 1;
    if (i < N - 1) idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
  geo.setAttribute('aAcross', new THREE.BufferAttribute(across, 1));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uAlpha: { value: 0 } },
    vertexShader: /* glsl */ `attribute float aAlong; attribute float aAcross; varying float vA; varying float vX;
      void main(){ vA = aAlong; vX = aAcross; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform float uAlpha; varying float vA; varying float vX;
      void main(){
        float a = pow(vA, 1.6) * (1.0 - smoothstep(0.92, 1.0, vA) * 0.6) * (1.0 - vX * vX);
        gl_FragColor = vec4(vec3(0.9, 0.97, 0.85) * a * uAlpha, 1.0);
      }`,
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = 101;
  const dot = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: { uAlpha: { value: 0 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform float uAlpha; varying vec2 vUv;
      void main(){ float r = length(vUv); float a = pow(max(0.0, 1.0 - r), 2.5); gl_FragColor = vec4(vec3(0.95, 1.0, 0.85) * a * uAlpha, 1.0); }`,
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  dot.renderOrder = 101; dot.frustumCulled = false;
  const group = new THREE.Group();
  group.add(mesh, dot);
  const hist: THREE.Vector2[] = [];
  let alpha = 0;
  return {
    group,
    update(dt: number, t: number, x: number, z: number, strength: number, visible: boolean) {
      const last = hist[hist.length - 1];
      if (!last || Math.hypot(last.x - x, last.y - z) > 0.12) { hist.push(new THREE.Vector2(x, z)); if (hist.length > N) hist.shift(); }
      else if (hist.length > 2) hist.shift(); // when still, the streak draws itself in
      const target = visible ? 0.05 + strength * 0.09 : 0;
      alpha += (target - alpha) * Math.min(1, dt * 5);
      (mesh.material as THREE.ShaderMaterial).uniforms.uAlpha.value = alpha;
      (dot.material as THREE.ShaderMaterial).uniforms.uAlpha.value = visible ? 0.14 + strength * 0.1 : 0;
      dot.position.set(x, 0.4, z);
      dot.scale.setScalar(0.9 + strength * 0.8);
      const n = hist.length;
      for (let r = 0; r < R; r++) {
        const off = (r - 1) * (0.9 + strength * 0.7);
        for (let i = 0; i < N; i++) {
          const h = hist[Math.max(0, n - N + i)] ?? new THREE.Vector2(x, z);
          const h2 = hist[Math.min(n - 1, Math.max(1, n - N + i + 1))] ?? h;
          let dx = h2.x - h.x, dz = h2.y - h.y; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
          const nx = -dz, nz = dx;
          const wob = Math.sin(t * 3 + i * 0.5 + r * 2) * 0.12;
          const w = 0.02 + (i / N) * (0.03 + strength * 0.03);
          const cx = h.x + nx * (off + wob) * (i / N), cz = h.y + nz * (off + wob) * (i / N);
          const v = (r * N + i) * 2 * 3;
          pos[v] = cx - nx * w; pos[v + 1] = 0.35; pos[v + 2] = cz - nz * w;
          pos[v + 3] = cx + nx * w; pos[v + 4] = 0.35; pos[v + 5] = cz + nz * w;
        }
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}

/** A burst of white foam rings where the boat takes a hit, so you see exactly what got you. */
export function createImpacts() {
  const geo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const make = () => new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: { uK: { value: 1 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform float uK; varying vec2 vUv;
      void main(){
        float r = length(vUv);
        float w = mix(0.22, 0.05, uK);
        float ring = 1.0 - smoothstep(w * 0.6, w, abs(r - mix(0.25, 0.95, uK)));
        float a = ring * (1.0 - uK);
        gl_FragColor = vec4(vec3(1.0, 0.98, 0.9) * a * 1.4, 1.0);
      }`,
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  const rings = [make(), make(), make()];
  const group = new THREE.Group();
  const life = [1, 1, 1];
  for (const r of rings) { r.renderOrder = 102; r.frustumCulled = false; r.visible = false; group.add(r); }
  return {
    group,
    hit(x: number, z: number) {
      rings.forEach((r, i) => { r.position.set(x, 0.3, z); life[i] = -i * 0.12; r.visible = true; });
    },
    update(dt: number) {
      rings.forEach((r, i) => {
        life[i] += dt / 0.9;
        const k = Math.max(0, Math.min(1, life[i]));
        (r.material as THREE.ShaderMaterial).uniforms.uK.value = k;
        r.scale.setScalar(2.2 + i * 0.8);
        r.visible = life[i] < 1;
        if (life[i] < 0) (r.material as THREE.ShaderMaterial).uniforms.uK.value = 1;
      });
    },
  };
}
