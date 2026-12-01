import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';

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
      uWaterShade: { value: new THREE.Color('#05222a') },
      uWaterLit: { value: new THREE.Color('#145560') },
      uWaterDeep: { value: new THREE.Color('#0a3240') },
      uWeedShade: { value: new THREE.Color('#6a8420') },
      uWeedMid: { value: new THREE.Color('#93a826') },
      uWeedLit: { value: new THREE.Color('#c9d82a') },
      uWeedHot: { value: new THREE.Color('#e9ea5a') },
      uPad: { value: new THREE.Color('#9bb23c') },
      uPadDark: { value: new THREE.Color('#35501e') },
      uLotus: { value: new THREE.Color('#f0662e') },
      uLotusPale: { value: new THREE.Color('#f7a070') },
      uCoverBias: { value: 0.0 },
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
        float n = texture2D(tNoise, xz * 0.0065 + 0.21).r * 0.62
                + texture2D(tNoise, xz * 0.02 + 0.53).g * 0.28
                + texture2D(tNoise, xz * 0.07 + 0.71).b * 0.10;
        n = (n - 0.5) * 1.5 + 0.5; // stretch contrast: big decisive shapes
        // weed piles up against the banks; the deep middle of channels stays open
        float cover = n + smoothstep(1.0, 0.15, depth) * 0.3 - smoothstep(0.9, 1.5, depth) * 0.12 + uCoverBias;
        // ragged, torn-paper edge
        cover += (texture2D(tNoise, xz * 0.37).b - 0.5) * 0.05 + (texture2D(tNoise, xz * 1.1).g - 0.5) * 0.02;
        // wind trail clears the weed (R,G = push, B = turbulence, A = clear amount)
        vec2 tuv = (xz - uTrailCenter) / uTrailSize + 0.5;
        float tin = step(0.0, tuv.x) * step(tuv.x, 1.0) * step(0.0, tuv.y) * step(tuv.y, 1.0);
        float clearAmt = texture2D(tTrail, tuv).a * tin;
        cover -= clearAmt * 0.9;

        float e = cover - 0.45;
        float fw = fwidth(e) * 1.2 + 1e-4;
        float weed = smoothstep(-fw, fw, e);

        // ---------------- water ----------------
        float wn = texture2D(tNoise, xz * vec2(0.02, 0.05) + 0.1).r;
        vec2 sd = normalize(vec2(0.8, -0.45));
        float stroke = texture2D(tNoise, vec2(dot(xz, sd) * 0.04, dot(xz, vec2(-sd.y, sd.x)) * 0.22)).g;
        vec3 water = mix(uWaterShade, uWaterDeep, smoothstep(0.3, 0.8, wn) * 0.7 + stroke * 0.3);
        water = mix(water, uWaterLit * (0.85 + stroke * 0.4), lit * 0.8);
        // glossy: soft sheen from the bright gaps in the canopy + sparkle in pools
        vec3 v = normalize(vWorld - cameraPosition);
        vec3 h = normalize(uSunDir - v);
        float sheen = pow(saturate1(h.y), 80.0);
        water += uWeedHot * sheen * 0.5 * lit;
        float sparkle = specks(xz + uTime * vec2(0.05, 0.02), 1.6, 0.06, 0.08, 0.16, 9.0);
        water = mix(water, uWeedHot * 1.2, sparkle * lit * 0.6);

        // floating specks of duckweed on open water, denser near the edges
        float nearEdge = smoothstep(-0.09, 0.0, e);
        nearEdge *= nearEdge;
        float fl = specks(xz, 2.2, 0.015 + nearEdge * 0.7, 0.12, 0.3, 1.0)
                 + specks(xz, 5.0, 0.01 + nearEdge * 0.6, 0.15, 0.35, 2.0);
        // curling wake / contour lines tracing the edge (broken, painterly)
        float brk = smoothstep(0.35, 0.55, texture2D(tNoise, xz * 0.09).g);
        float l1 = 1.0 - smoothstep(0.0, fw * 1.6, abs(e + 0.045));
        float l2 = 1.0 - smoothstep(0.0, fw * 1.4, abs(e + 0.095));
        float lines = max(l1 * brk, l2 * brk * 0.6) * smoothstep(0.02, 0.06, fw * 0.0 + abs(texture2D(tNoise, xz * 0.012).r - 0.5));
        vec3 weedOnWater = mix(uWeedShade, uWeedLit, lit);
        water = mix(water, weedOnWater, saturate1(fl) * 0.95);
        water = mix(water, weedOnWater * 0.9, lines);

        // ---------------- duckweed carpet ----------------
        float mott = texture2D(tNoise, xz * 0.06 + 0.4).r;
        float mott2 = texture2D(tNoise, xz * 0.25).b;
        vec3 wLit = mix(uWeedLit, uWeedHot, smoothstep(0.45, 0.8, mott));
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

        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, material: mat };
}
