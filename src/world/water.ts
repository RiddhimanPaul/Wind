import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { MAX_FISH } from '../game/fish';

/**
 * Dark glossy swamp water under a carpet of chartreuse duckweed.
 * Duckweed coverage is a noise field; the wind trail (tTrail) subtracts from
 * it, so cleared water shows through with torn, speckled edges and wake lines.
 * Lily pads + lotus are drawn procedurally in cells.
 */
export function createWater(shared: Shared) {
  const geo = new THREE.PlaneGeometry(4000, 4000, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uWaterShade: { value: new THREE.Color('#010c10') },
      uWaterLit: { value: new THREE.Color('#0c3a44') },
      uWaterDeep: { value: new THREE.Color('#03161d') },
      uWeedShade: { value: new THREE.Color('#5a7419') },
      uWeedMid: { value: new THREE.Color('#93a826') },
      uWeedLit: { value: new THREE.Color('#d2e22c') },
      uWeedHot: { value: new THREE.Color('#e9ea5a') },
      uPad: { value: new THREE.Color('#9bb23c') },
      uPadDark: { value: new THREE.Color('#35501e') },
      uLotus: { value: new THREE.Color('#f0662e') },
      uLotusPale: { value: new THREE.Color('#f7a070') },
      uCoverBias: { value: 0.0 },
      uPlug: { value: new THREE.Vector4(0, 0, 1, 0) },
      uHint: { value: new THREE.Vector4(0, 0, 1, 0) },
      uFishA: { value: Array.from({ length: MAX_FISH }, () => new THREE.Vector4()) },
      uFishB: { value: Array.from({ length: MAX_FISH }, () => new THREE.Vector4()) },
      uFishCount: { value: 0 },
      uFishOrange: { value: new THREE.Color('#e8602a') },
      uFishGreen: { value: new THREE.Color('#86b23a') },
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
      uniform vec3 uWaterShade, uWaterLit, uWaterDeep, uWeedShade, uWeedMid, uWeedLit, uWeedHot;
      uniform vec3 uPad, uPadDark, uLotus, uLotusPale;
      uniform float uCoverBias;
      uniform vec4 uPlug, uHint;
      uniform vec4 uFishA[${MAX_FISH}]; // x, z, heading, half-length
      uniform vec4 uFishB[${MAX_FISH}]; // type, wiggle phase, fear, -
      uniform int uFishCount;
      uniform vec3 uFishOrange, uFishGreen;

      // flat graphic fish silhouettes under the surface
      vec4 fishAt(vec2 xz, float lit){
        for (int i = 0; i < ${MAX_FISH}; i++) {
          if (i >= uFishCount) break;
          vec4 fa = uFishA[i];
          vec2 d = xz - fa.xy;
          float L = fa.w;
          if (dot(d, d) > L * L * 2.6) continue;
          vec4 fb = uFishB[i];
          float ca = cos(fa.z), sa = sin(fa.z);
          vec2 lq = vec2(dot(d, vec2(ca, sa)), dot(d, vec2(-sa, ca))) / L;
          float u = lq.x;
          float wig = sin(fb.y - u * 2.6) * 0.16 * (1.0 - u) * 0.5;
          float v = lq.y - wig;
          float aa = fwidth(u) * 1.5 + 1e-4;
          // slender lens body, slightly fuller toward the head
          float bw = 0.24 * sqrt(max(1.0 - u * u, 0.0)) * (u > 0.0 ? 1.0 : 1.0 + u * 0.35);
          float body = (1.0 - smoothstep(bw - aa, bw + aa, abs(v))) * step(-0.9, u);
          // forked tail
          float tu = (-0.82 - u) / 0.5;
          float tw = 0.04 + tu * 0.34;
          float tail = step(0.0, tu) * step(tu, 1.0) * (1.0 - smoothstep(tw - aa, tw + aa, abs(v)))
                     * (1.0 - step(abs(v), tu * tu * 0.22) * step(0.55, tu));
          float m = max(body, tail);
          if (m > 0.0) {
            vec3 c = fb.x < 0.5 ? uFishOrange : uFishGreen;
            c *= mix(0.6, 1.15, lit);
            return vec4(c, m * 0.92);
          }
        }
        return vec4(0.0);
      }
      varying vec3 vWorld;

      float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

      // scattered round specks on a jittered grid (anti-aliased)
      float specks(vec2 p, float scale, float density, float rMin, float rMax, float seed){
        vec2 g = p * scale;
        vec2 c = floor(g), f = fract(g);
        float h = hash21(c + seed);
        vec2 o = vec2(hash21(c + seed + 1.7), hash21(c + seed + 3.1)) * 0.6 + 0.2;
        float r = mix(rMin, rMax, hash21(c + seed + 5.3));
        float d = length(f - o);
        float aa = max(fwidth(g.x) * 1.2, 1e-3);
        return step(1.0 - density, h) * (1.0 - smoothstep(r - aa, r + aa, d));
      }

      void main(){
        vec2 xz = vWorld.xz;
        vec2 uv = groundUV(xz);
        float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
        float ground = mix(-3.0, texture2D(tGround, uv).r, inside);
        float depth = max(-ground, 0.0);
        float shade = cloudShade(vWorld);
        float lit = 1.0 - shade;

        // ---------------- duckweed coverage ----------------
        // flowing, torn-paper shapes: smooth gradient noise, domain-warped and
        // stretched along the slow current
        vec2 fdir = normalize(vec2(0.8, -0.5));
        vec2 fp = vec2(dot(xz, fdir) * 0.55, dot(xz, vec2(-fdir.y, fdir.x)));
        vec2 warp = vec2(gnoise(fp * 0.018 + 3.1), gnoise(fp * 0.018 + 17.3)) * 22.0;
        vec2 wp2 = fp + warp;
        float n = 0.5 + gnoise(wp2 * 0.022) * 0.85 + gnoise(wp2 * 0.055 + 5.0) * 0.35;
        float cover = n + smoothstep(1.0, 0.15, depth) * 0.3 - smoothstep(0.9, 1.5, depth) * 0.08 + uCoverBias;
        // goal 1: a dense plug of weed choking the channel
        float pd = length(xz - uPlug.xy) / uPlug.z + gnoise(xz * 0.15) * 0.3;
        cover += (1.0 - smoothstep(0.6, 1.0, pd)) * 0.6 * uPlug.w;
        // fibrous torn edge: fine smooth jitter, itself warped so it streams
        cover += gnoise(xz * 0.32 + warp * 0.08) * 0.07 + gnoise(xz * 1.1 + warp * 0.2) * 0.025;
        // wind trail clears the weed (R,G = push, B = turbulence, A = clear amount)
        vec2 tuv = (xz - uTrailCenter) / uTrailSize + 0.5;
        float tin = step(0.0, tuv.x) * step(tuv.x, 1.0) * step(0.0, tuv.y) * step(tuv.y, 1.0);
        float clearAmt = texture2D(tTrail, tuv).a * tin;
        cover -= clearAmt * 0.9;

        float e = cover - 0.42;
        float fw = fwidth(e) * 1.2 + 1e-4;
        float weed = smoothstep(-fw, fw, e);

        // ---------------- water ----------------
        float wn = texture2D(tNoise, xz * vec2(0.02, 0.05) + 0.1).r;
        vec2 sd = normalize(vec2(0.8, -0.45));
        float stroke = texture2D(tNoise, vec2(dot(xz, sd) * 0.04, dot(xz, vec2(-sd.y, sd.x)) * 0.22)).g;
        vec3 water = mix(uWaterShade, uWaterDeep, smoothstep(0.3, 0.8, wn) * 0.6 + stroke * 0.4);
        water = mix(water, uWaterLit * (0.7 + stroke * 0.6), lit * 0.22);
        // glossy: soft sheen from the bright gaps in the canopy + sparkle in pools
        vec3 v = normalize(vWorld - cameraPosition);
        vec3 h = normalize(uSunDir - v);
        float sheen = pow(saturate1(h.y), 80.0);
        water += uWeedHot * sheen * 0.5 * lit;
        float sparkle = specks(xz + uTime * vec2(0.05, 0.02), 1.6, 0.06, 0.08, 0.16, 9.0);
        water = mix(water, uWeedHot * 1.2, sparkle * lit * 0.6);

        vec4 fish = fishAt(xz, lit);
        water = mix(water, fish.rgb, fish.a);

        // floating specks of duckweed on open water, denser near the edges
        float nearEdge = smoothstep(-0.09, 0.0, e);
        nearEdge *= nearEdge;
        float fl = specks(xz, 2.2, 0.015 + nearEdge * 0.7, 0.12, 0.3, 1.0)
                 + specks(xz, 5.0, 0.01 + nearEdge * 0.6, 0.15, 0.35, 2.0);
        // curling wake / contour lines tracing the edge (broken, painterly)
        float brk = smoothstep(0.35, 0.55, texture2D(tNoise, xz * 0.09).g);
        float l1 = 1.0 - smoothstep(0.0, fw * 1.6, abs(e + 0.045));
        float l2 = 1.0 - smoothstep(0.0, fw * 1.4, abs(e + 0.095));
        float nearTrail = smoothstep(0.01, 0.12, texture2D(tTrail, tuv + vec2(0.006, 0.0)).a + texture2D(tTrail, tuv - vec2(0.0, 0.006)).a) * tin;
        float lines = max(l1, l2 * 0.75 * brk) * nearTrail;
        vec3 weedOnWater = mix(uWeedShade, uWeedLit, lit);
        water = mix(water, weedOnWater, saturate1(fl) * 0.95);
        water = mix(water, weedOnWater * 0.9, lines);

        // ---------------- duckweed carpet ----------------
        float mott = texture2D(tNoise, xz * 0.06 + 0.4).r;
        float mott2 = texture2D(tNoise, xz * 0.25).b;
        vec3 wLit = mix(uWeedLit, uWeedHot, smoothstep(0.45, 0.8, mott)) * 1.25;
        vec3 wSh = mix(uWeedShade, uWeedMid * 0.75, smoothstep(0.3, 0.8, mott) * 0.6);
        vec3 weedCol = mix(wSh, wLit, lit);
        weedCol *= 0.86 + mott2 * 0.28;
        // speckle texture: bright and dark dots across the carpet
        float sBright = specks(xz, 3.0, 0.22, 0.1, 0.25, 4.0);
        float sDark = specks(xz, 2.4, 0.14, 0.12, 0.28, 7.0);
        weedCol = mix(weedCol, mix(uWeedMid, uWeedHot * 1.1, lit), sBright * 0.8);
        weedCol = mix(weedCol, uWaterShade, sDark * 0.5);
        // dark holes and an inked line just inside the torn edge
        float edgeIn = 1.0 - smoothstep(0.0, 0.05, e);
        float holes = specks(xz, 3.4, 0.55 * edgeIn, 0.12, 0.3, 11.0);
        weedCol = mix(weedCol, water, holes);
        float ink = 1.0 - smoothstep(0.0, fw * 1.3, abs(e - 0.028));
        weedCol = mix(weedCol, uWaterShade * 1.2, ink * 0.7 * brk);

        vec3 col = mix(water, weedCol, weed);

        // ---------------- lily pads + lotus ----------------
        vec2 g = xz * 0.28;
        vec2 cell = floor(g);
        float ph = hash21(cell + 31.0);
        float padZone = smoothstep(0.08, -0.02, e) * smoothstep(-0.35, -0.08, e); // just off the weed edge
        if (ph < 0.35 * padZone + 0.03 * (1.0 - weed)) {
          vec2 o = vec2(hash21(cell + 2.0), hash21(cell + 4.0)) * 0.5 + 0.25;
          vec2 q = fract(g) - o;
          float r = mix(0.16, 0.26, hash21(cell + 6.0));
          float d = length(q);
          float ang = atan(q.y, q.x) - hash21(cell + 8.0) * 6.283;
          float notch = smoothstep(0.18, 0.12, abs(mod(ang + 3.1416, 6.283) - 3.1416)) * step(d, r);
          float aa = max(fwidth(d) * 1.2, 1e-4);
          float pad = (1.0 - smoothstep(r - aa, r + aa, d)) * (1.0 - notch);
          vec3 pc = mix(uPadDark, uPad, smoothstep(r * 0.97, r * 0.82, d));
          pc = mix(pc, uPad * 1.15, smoothstep(0.0, r, dot(q, vec2(0.6, 0.8))) * 0.4);
          pc = mix(pc, uPadDark, (1.0 - smoothstep(0.0, aa * 2.0, abs(sin(ang * 5.0) * d))) * 0.35);
          pc *= mix(0.5, 1.25, lit);
          col = mix(col, pc, pad);
          // lotus on some pads
          if (hash21(cell + 13.0) < 0.35) {
            vec2 lq = q - vec2(r * 0.25, -r * 0.15);
            float la = atan(lq.y, lq.x + 1e-5);
            float lr = length(lq);
            float petals = r * 0.85 * (0.5 + 0.5 * pow(abs(cos(la * 3.0)), 0.5));
            float lotus = 1.0 - smoothstep(petals - aa, petals + aa, lr);
            vec3 lc = mix(uLotus, uLotusPale, smoothstep(petals * 0.3, petals, lr));
            lc = mix(lc, uWeedHot, 1.0 - smoothstep(r * 0.06, r * 0.1, lr));
            col = mix(col, lc * mix(0.75, 1.3, lit), lotus);
          }
        }

        // visual hint: a slow shimmer of bright specks where the wind is needed
        if (uHint.w > 0.0) {
          float hd = length(xz - uHint.xy) / uHint.z;
          float pulse = 0.5 + 0.5 * sin(uTime * 2.0 - hd * 4.0);
          float sh = specks(xz + vec2(sin(uTime * 0.7), cos(uTime * 0.6)) * 0.4, 0.9, 0.35, 0.12, 0.24, 21.0);
          float glow = (1.0 - smoothstep(0.0, 1.0, hd)) * (0.5 + 0.5 * sin(uTime * 1.3));
          col += uWeedHot * (2.2 * sh * pulse + 0.18 * glow) * uHint.w * (1.0 - smoothstep(0.6, 1.0, hd));
        }
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, material: mat };
}
