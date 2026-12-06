import * as THREE from 'three';

/**
 * Wind trail: a ping-pong render target covering `size` world units around a
 * moving centre (snapped to texels so it never swims).
 *   R,G : push direction * strength (springs back quickly — grass recovers)
 *   B   : turbulence (flutter)
 *   A   : duckweed/mist clear amount (advected by the push so wakes curl,
 *         heals slowly so the carpet drifts closed again)
 */
export class WindTrail {
  readonly size: number;
  readonly res: number;
  private rts: THREE.WebGLRenderTarget[];
  private idx = 0;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  readonly center = new THREE.Vector2();
  private prevCenter = new THREE.Vector2();
  private first = true;

  constructor(res = 512, size = 96, noise: THREE.Texture) {
    this.res = res;
    this.size = size;
    const opts = {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
    } as const;
    this.rts = [new THREE.WebGLRenderTarget(res, res, opts), new THREE.WebGLRenderTarget(res, res, opts)];
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tPrev: { value: null },
        tNoise: { value: noise },
        uShift: { value: new THREE.Vector2() },
        uTexel: { value: 1 / res },
        uSize: { value: size },
        uCenter: { value: new THREE.Vector2() },
        uA: { value: new THREE.Vector2() },
        uB: { value: new THREE.Vector2() },
        uRadius: { value: 3 },
        uStrength: { value: 0 },
        uVel: { value: new THREE.Vector2() },
        uDt: { value: 0.016 },
        uTime: { value: 0 },
        uBoatA: { value: new THREE.Vector2() },
        uBoatB: { value: new THREE.Vector2() },
        uBoatR: { value: 0 },
        uWakes: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tPrev, tNoise;
        uniform vec2 uShift, uCenter, uA, uB, uVel, uBoatA, uBoatB;
        uniform float uBoatR;
        uniform vec4 uWakes[4]; // x, z, heading, strength
        uniform float uTexel, uSize, uRadius, uStrength, uDt, uTime;
        varying vec2 vUv;
        vec4 prevAt(vec2 uv){
          vec2 inb = step(vec2(0.0), uv) * step(uv, vec2(1.0));
          return texture2D(tPrev, uv) * inb.x * inb.y;
        }
        void main(){
          vec2 uv = vUv + uShift;
          vec4 p = prevAt(uv);
          // advect along the stored push so cleared water smears and curls
          vec2 adv = p.xy * uDt * 2.2 / uSize;
          float swirl = (texture2D(tNoise, (vUv * uSize + uCenter) * 0.05 + uTime * 0.01).g - 0.5) * 2.0;
          adv += vec2(-p.y, p.x) * swirl * uDt * 1.6 / uSize;
          vec4 a = prevAt(uv - adv);
          // light diffusion of the clear channel softens and spreads the wake
          float blur = (prevAt(uv - adv + vec2(uTexel, 0.0)).a + prevAt(uv - adv - vec2(uTexel, 0.0)).a
                      + prevAt(uv - adv + vec2(0.0, uTexel)).a + prevAt(uv - adv - vec2(0.0, uTexel)).a) * 0.25;
          vec4 o = vec4(a.xy, a.z, mix(a.a, blur, 1.0 - exp(-uDt * 1.2)));
          // decay: push springs back, turbulence settles, clearing heals slowly
          o.xy *= exp(-uDt * 1.6);
          o.z *= exp(-uDt * 2.5);
          o.a = max(o.a - uDt * 0.028 * (0.6 + o.a), 0.0);

          // stamp the gust as a capsule from last to current position
          vec2 w = (vUv - 0.5) * uSize + uCenter;
          vec2 ab = uB - uA;
          float t = clamp(dot(w - uA, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
          float d = length(w - uA - ab * t);
          float rag = texture2D(tNoise, w * 0.15 + uTime * 0.05).b;
          float r = uRadius * (0.75 + rag * 0.5);
          float k = (1.0 - smoothstep(r * 0.25, r, d)) * uStrength;
          if (k > 0.0) {
            vec2 dir = length(uVel) > 1e-3 ? normalize(uVel) : vec2(0.0);
            // push outward from the gust line + along its motion
            vec2 away = d > 1e-3 ? (w - uA - ab * t) / d : vec2(0.0);
            vec2 push = (dir * 0.8 + away * 0.6) * k;
            o.xy = mix(o.xy, push * 1.6, clamp(k * 0.5, 0.0, 1.0));
            o.z = max(o.z, k);
            o.a = min(o.a + k * k * uDt * 5.0, 1.0);
          }
          // the boat ploughs its own wake through the weed (bow -> stern capsule)
          if (uBoatR > 0.0) {
            vec2 bb = uBoatB - uBoatA;
            float bt = clamp(dot(w - uBoatA, bb) / max(dot(bb, bb), 1e-4), 0.0, 1.0);
            vec2 off = w - uBoatA - bb * bt;
            float bd = length(off);
            float bk = 1.0 - smoothstep(uBoatR * 0.5, uBoatR * (1.0 + rag * 0.5), bd);
            if (bk > 0.0) {
              o.a = min(o.a + bk * uDt * 4.0, 1.0);
              o.xy = mix(o.xy, (bd > 1e-3 ? off / bd : vec2(0.0)) * 0.8, bk * 0.3);
            }
          }
          // crocodiles plough a V through the weed
          for (int i = 0; i < 4; i++) {
            vec4 wk = uWakes[i];
            if (wk.w <= 0.0) continue;
            vec2 fwd = vec2(sin(wk.z), cos(wk.z));
            vec2 rel = w - wk.xy;
            float along = dot(rel, fwd), side = dot(rel, vec2(fwd.y, -fwd.x));
            float vee = (1.0 - smoothstep(0.0, 0.5, abs(abs(side) - max(-along, 0.0) * 0.45))) * step(along, 0.6) * (1.0 - smoothstep(2.0, 6.0, -along));
            float body = 1.0 - smoothstep(0.5, 1.1, length(vec2(side, along * 0.45)));
            float k2 = max(vee, body) * wk.w;
            o.a = min(o.a + k2 * uDt * 5.0, 1.0);
          }
          gl_FragColor = o;
        }`,
    });
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat));
  }

  get texture() { return this.rts[this.idx].texture; }

  /**
   * a,b: gust segment this frame (world xz). strength 0..~1.6.
   */
  /** crocodile wakes: up to 4 (x, z, heading, strength) */
  setWakes(w: THREE.Vector4[]) { w.forEach((v, i) => (this.mat.uniforms.uWakes.value as THREE.Vector4[])[i].copy(v)); }

  /** boat wake segment (bow, stern, half-width); r = 0 disables */
  setBoat(a: THREE.Vector2, b: THREE.Vector2, r: number) {
    const u = this.mat.uniforms;
    u.uBoatA.value.copy(a); u.uBoatB.value.copy(b); u.uBoatR.value = r;
  }

  update(renderer: THREE.WebGLRenderer, focus: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2, vel: THREE.Vector2,
    strength: number, radius: number, dt: number, time: number) {
    const cell = this.size / this.res;
    this.center.set(Math.round(focus.x / cell) * cell, Math.round(focus.y / cell) * cell);
    if (this.first) { this.prevCenter.copy(this.center); this.first = false; }
    const u = this.mat.uniforms;
    u.uShift.value.set((this.center.x - this.prevCenter.x) / this.size, (this.center.y - this.prevCenter.y) / this.size);
    this.prevCenter.copy(this.center);
    u.uCenter.value.copy(this.center);
    u.uA.value.copy(a);
    u.uB.value.copy(b);
    u.uVel.value.copy(vel);
    u.uStrength.value = strength;
    u.uRadius.value = radius;
    u.uDt.value = Math.min(dt, 0.05);
    u.uTime.value = time;
    u.tPrev.value = this.rts[this.idx].texture;
    this.idx = 1 - this.idx;
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rts[this.idx]);
    renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(prevTarget);
  }
}
