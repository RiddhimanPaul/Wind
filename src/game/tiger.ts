import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { loft, Section } from './loft';

/**
 * Stylised tiger after the concept sheet: long low body, high heavy shoulders,
 * narrow waist, low wedge head, columnar front legs, angled hind legs, cream
 * paws/belly/muzzle, brushy black stripes, a very long tail ending in a black
 * tuft, and a thin ink outline.
 * Local frame: +x forward (nose), +y up, +z left. Units: metres.
 *
 * Attributes: aInfo = (region, u, v, side)   region: 0 body, 1 leg, 2 tail, 3 tuft, 4 ear
 *             aSkin = (pivot.xyz, part)       part: 0 body/head, 1-4 legs, 5 tail
 *             aW    = animation weight (head bend for body, along-tail for tail)
 */
const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);
const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function body() {
  // x, top, bottom, half-width — traced from the concept's side silhouette
  const prof: [number, number, number, number][] = [
    [-1.32, 1.08, 1.0, 0.02],
    [-1.22, 1.12, 0.86, 0.14],
    [-1.05, 1.17, 0.74, 0.28],
    [-0.75, 1.2, 0.68, 0.34],
    [-0.35, 1.16, 0.8, 0.29],
    [0.1, 1.27, 0.7, 0.35],
    [0.5, 1.38, 0.6, 0.41],
    [0.85, 1.4, 0.62, 0.39],
    [1.1, 1.24, 0.66, 0.31],
    [1.28, 1.2, 0.6, 0.31],
    [1.46, 1.2, 0.6, 0.31],
    [1.6, 1.1, 0.62, 0.27],
    [1.72, 1.0, 0.64, 0.21],
    [1.82, 0.96, 0.68, 0.16],
    [1.88, 0.93, 0.73, 0.1],
    [1.91, 0.9, 0.78, 0.02],
  ];
  const ctrl: Section[] = prof.map(([x, t, b, w]) => ({ p: V(x, (t + b) / 2), ry: (t - b) / 2, rz: w }));
  return loft(ctrl, {
    rings: 70, radial: 22, exp: 0.8,
    attrib: (_t, sn, cs, p) => ({
      aInfo: [0, p.x, (1 - sn) / 2, cs],
      aSkin: [1.02, 1.18, 0, 0],
      aW: [sm(0.95, 1.4, p.x)],
    }),
  });
}

function leg(part: number, pts: [number, number][], radii: number[], z: number) {
  const ctrl: Section[] = pts.map(([x, y], i) => ({ p: V(x, y, z), ry: radii[i], rz: radii[i] * 0.85 }));
  // flattened, forward-pointing paw
  const last = ctrl[ctrl.length - 1];
  ctrl.push({ p: V(last.p.x + 0.12, 0.07, z), ry: 0.08, rz: 0.13 }, { p: V(last.p.x + 0.22, 0.06, z), ry: 0.02, rz: 0.03 });
  const pivot = pts[0];
  return loft(ctrl, {
    rings: 34, radial: 14, exp: 0.85, ref: new THREE.Vector3(1, 0, 0),
    attrib: (t, sn, cs, p) => ({
      aInfo: [1, t, (1 - sn) / 2, (p.z - z) * Math.sign(z) * 10],
      aSkin: [pivot[0], pivot[1], z, part],
      aW: [1],
    }),
  });
}

function tail() {
  const pts: [number, number][] = [
    [-1.22, 1.07], [-1.55, 1.04], [-1.95, 0.9], [-2.35, 0.68], [-2.75, 0.45], [-3.08, 0.3], [-3.36, 0.32], [-3.56, 0.48], [-3.62, 0.7], [-3.52, 0.86],
  ];
  const r = [0.09, 0.07, 0.06, 0.055, 0.05, 0.06, 0.19, 0.29, 0.25, 0.02];
  const ctrl: Section[] = pts.map(([x, y], i) => ({ p: V(x, y), ry: r[i], rz: r[i] * 0.8 }));
  return loft(ctrl, {
    rings: 70, radial: 10, exp: 0.9,
    attrib: (t, sn, cs) => ({
      aInfo: [t > 0.58 ? 3 : 2, t * 3.2, (1 - sn) / 2, cs],
      aSkin: [-1.22, 1.07, 0, 5],
      aW: [t],
    }),
  });
}

function ear(z: number) {
  const ctrl: Section[] = [
    { p: V(1.3, 1.17, z), ry: 0.02, rz: 0.09 },
    { p: V(1.29, 1.26, z), ry: 0.05, rz: 0.08 },
    { p: V(1.27, 1.33, z * 1.05), ry: 0.035, rz: 0.045 },
    { p: V(1.26, 1.35, z * 1.05), ry: 0.005, rz: 0.005 },
  ];
  return loft(ctrl, {
    rings: 8, radial: 10, exp: 0.9,
    attrib: (_t, _sn, cs) => ({ aInfo: [4, 0, 0, cs], aSkin: [1.02, 1.18, 0, 0], aW: [1] }),
  });
}

function buildGeometry() {
  const z = 0.2;
  const parts = [
    body(),
    // front legs: thick straight columns under the shoulder
    leg(1, [[0.66, 1.05], [0.64, 0.62], [0.67, 0.3], [0.7, 0.1]], [0.25, 0.17, 0.13, 0.12], z),
    leg(2, [[0.66, 1.05], [0.64, 0.62], [0.67, 0.3], [0.7, 0.1]], [0.25, 0.17, 0.13, 0.12], -z),
    // hind legs: heavy thigh, angled shin, hock
    leg(3, [[-0.8, 0.9], [-0.6, 0.58], [-0.9, 0.3], [-0.82, 0.1]], [0.29, 0.17, 0.11, 0.11], z * 0.95),
    leg(4, [[-0.8, 0.9], [-0.6, 0.58], [-0.9, 0.3], [-0.82, 0.1]], [0.29, 0.17, 0.11, 0.11], -z * 0.95),
    tail(),
    ear(0.17), ear(-0.17),
  ];
  return mergeGeometries(parts, false)!;
}

const VERT = /* glsl */ `
  attribute vec4 aInfo;
  attribute vec4 aSkin;
  attribute float aW;
  uniform float uWalk, uWalkAmt, uHeadYaw, uHeadPitch, uTime, uOutline;
  varying vec3 vWorld; varying vec3 vN; varying vec4 vInfo; varying vec3 vLocal;
  mat3 rotY(float a){ float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
  mat3 rotZ(float a){ float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
  void main(){
    vec3 p = position, n = normal;
    float part = aSkin.w;
    vec3 piv = aSkin.xyz;
    if (part < 0.5) {
      // head turns/looks up, weighted smoothly into the neck
      mat3 r = rotY(uHeadYaw * aW) * rotZ(uHeadPitch * aW);
      p = r * (p - piv) + piv; n = r * n;
    } else if (part < 4.5) {
      // legs: diagonal pairs swing together
      float ph = (part < 1.5 || part > 3.5) ? 0.0 : 3.1416;
      float sw = sin(uWalk + ph) * 0.42 * uWalkAmt;
      mat3 r = rotZ(sw);
      p = r * (p - piv) + piv; n = r * n;
      p.y += max(0.0, sin(uWalk + ph + 1.2)) * 0.05 * uWalkAmt * step(p.y, 0.35);
    } else {
      // long tail: lazy sway increasing toward the tuft
      float w = aW;
      p.z += sin(uTime * 1.3 - w * 3.0) * 0.35 * w * w;
      p.y += sin(uTime * 0.9 - w * 2.0) * 0.08 * w;
    }
    p.y += sin(uWalk * 2.0) * 0.025 * uWalkAmt;
    vLocal = p;
    vInfo = aInfo;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vN = normalize(mat3(modelMatrix) * n);
    if (uOutline > 0.0) wp.xyz += vN * uOutline;
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

export function createTiger(shared: Shared) {
  const geo = buildGeometry();
  const uniforms = {
    ...shared,
    uOrange: { value: new THREE.Color('#d9531a') },
    uOrangeDeep: { value: new THREE.Color('#b8400f') },
    uCream: { value: new THREE.Color('#f5dcab') },
    uInk: { value: new THREE.Color('#0d0a09') },
    uWalk: { value: 0 },
    uWalkAmt: { value: 0 },
    uHeadYaw: { value: 0 },
    uHeadPitch: { value: 0 },
    uOpacity: { value: 1 },
    uOutline: { value: 0 },
  };
  const DITHER = /* glsl */ `
    float h12(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void fade(){ if (h12(floor(gl_FragCoord.xy)) > uOpacity) discard; }`;
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uOrange, uOrangeDeep, uCream, uInk;
      uniform float uOpacity;
      varying vec3 vWorld; varying vec3 vN; varying vec4 vInfo; varying vec3 vLocal;
      ${DITHER}
      void main(){
        fade();
        float region = vInfo.x, u = vInfo.y, v = vInfo.z, side = vInfo.w;
        vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 lp = vLocal;
        float cream = 0.0, stripe = 0.0;
        if (region < 0.5) {
          // body: cream belly, chest and throat, cream muzzle and cheeks
          cream = smoothstep(0.7, 0.88, v);
          cream = max(cream, smoothstep(0.46, 0.66, v) * smoothstep(0.25, 0.5, u) * (1.0 - smoothstep(0.95, 1.1, u)));
          cream = max(cream, smoothstep(0.58, 0.72, v) * smoothstep(1.08, 1.25, u));
          cream = max(cream, smoothstep(1.64, 1.74, u) * smoothstep(0.25, 0.45, v));
          cream = max(cream, smoothstep(1.42, 1.5, u) * (1.0 - smoothstep(1.62, 1.7, u)) * smoothstep(0.3, 0.45, v)); // cheek ruff
          // brushy vertical stripes, thinning toward the belly, tapered ends
          float wob = gnoise(vec2(u * 3.0, v * 4.0 + side)) * 0.55 + gnoise(vec2(u * 9.0, v * 9.0)) * 0.15;
          float band = abs(fract(u * 9.5 + wob + v * 0.35 * side) - 0.5);
          float len = 1.0 - smoothstep(0.32 + gnoise(vec2(u * 5.0, 1.7)) * 0.2, 0.6, v);
          float w = 0.075 * len * (0.45 + 0.9 * (gnoise(vec2(u * 7.0, 4.0)) + 0.5));
          stripe = 1.0 - smoothstep(w - 0.015, w + 0.015, band);
          stripe *= 1.0 - smoothstep(1.66, 1.74, u);              // clean muzzle
          stripe *= step(-1.24, u);
          // face: a few marks above the eye and on the cheek
          if (u > 1.2) stripe *= step(0.5, fract(u * 11.0 + v * 2.0)) * 0.9 + 0.1 * step(v, 0.25);
          // eye: a small dark almond, low on the head
          vec2 eye = vec2(u - 1.56, v - 0.26);
          float eyeDot = (1.0 - smoothstep(0.018, 0.03, length(eye * vec2(1.0, 2.4)))) * step(0.3, abs(side));
          stripe = max(stripe, eyeDot);
        } else if (region < 1.5) {
          // legs: inner side + paws cream, a few bands on the upper leg
          cream = max(smoothstep(0.78, 0.88, u), smoothstep(-0.2, -0.8, side) * smoothstep(0.3, 0.7, u) * 0.6);
          float band = abs(fract(u * 7.0 + gnoise(vec2(u * 4.0, side)) * 0.5) - 0.5);
          stripe = (1.0 - smoothstep(0.06, 0.09, band)) * (1.0 - smoothstep(0.35, 0.6, u)) * step(-0.2, side);
        } else if (region < 2.5) {
          // tail: rings, pale underside
          cream = smoothstep(0.62, 0.85, v) * 0.8;
          float band = abs(fract(u * 4.2) - 0.5);
          stripe = 1.0 - smoothstep(0.1, 0.13, band);
        } else if (region < 3.5) {
          stripe = 1.0; // the black tuft
        } else {
          cream = smoothstep(-0.2, 0.6, -side) * 0.9; // pale inner ear
        }
        vec3 base = mix(uOrange, uOrangeDeep, smoothstep(0.1, 0.5, v) * 0.25);
        base = mix(base, uCream, cream);
        base = mix(base, uInk, stripe * (region > 2.5 && region < 3.5 ? 1.0 : 1.0 - cream * 0.85));

        // flat, poster-like lighting: lit / shade, coloured by the pool light
        float lit = groundLit(vWorld);
        float ndl = dot(n, uSunDir);
        vec3 col = base * toonLight(ndl * 1.15 + 0.3, 1.0 - lit);
        // keep the orange readable even in deep shade (it's the warm accent)
        col = mix(col, base * (0.42 + lit * 0.7), 0.45);
        float rim = pow(1.0 - saturate1(dot(n, normalize(cameraPosition - vWorld))), 3.0);
        col += uOrange * rim * lit * 0.5;
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
  const outlineMat = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uOutline: { value: 0.022 } },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uInk; uniform float uOpacity;
      ${DITHER}
      void main(){ fade(); gl_FragColor = vec4(uInk, 1.0); }`,
    side: THREE.BackSide,
  });
  // the outline shares every animated uniform with the main material
  for (const k of ['uWalk', 'uWalkAmt', 'uHeadYaw', 'uHeadPitch', 'uOpacity'] as const) {
    (outlineMat.uniforms as Record<string, THREE.IUniform>)[k] = uniforms[k];
  }
  const mesh = new THREE.Mesh(geo, mat);
  const outline = new THREE.Mesh(geo, outlineMat);
  mesh.frustumCulled = outline.frustumCulled = false;
  const group = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(mesh, outline);
  inner.scale.setScalar(1.15);
  group.add(inner);
  group.visible = false;
  return { group, material: mat };
}
