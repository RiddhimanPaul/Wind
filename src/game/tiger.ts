import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COMMON_GLSL, Shared } from '../gfx/common';

/**
 * Stylised low-detail tiger. Body parts are merged into one mesh; legs, tail
 * and head are animated in the vertex shader (aPart + aPivot). Stripes are
 * procedural, along the body's length.
 * Local frame: +x forward (head), +y up. Body length ~2.6 m.
 */
function part(g: THREE.BufferGeometry, id: number, pivot: [number, number, number]) {
  const n = g.attributes.position.count;
  const ids = new Float32Array(n).fill(id);
  const pv = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) pv.set(pivot, i * 3);
  g.setAttribute('aPart', new THREE.BufferAttribute(ids, 1));
  g.setAttribute('aPivot', new THREE.BufferAttribute(pv, 3));
  g.deleteAttribute('uv');
  return g;
}

function buildGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  // torso: stretched sphere, slightly deeper at the chest
  const torso = new THREE.SphereGeometry(0.5, 18, 12);
  torso.scale(1.75, 0.82, 0.78);
  torso.translate(0, 0.95, 0);
  parts.push(part(torso, 0, [0, 0, 0]));
  // shoulders hump
  const sh = new THREE.SphereGeometry(0.36, 12, 8); sh.scale(1.1, 0.95, 1.05); sh.translate(0.55, 1.06, 0);
  parts.push(part(sh, 0, [0, 0, 0]));
  // head (part 1, pivot at neck)
  const head = new THREE.SphereGeometry(0.3, 14, 10); head.scale(1.05, 0.9, 1.0); head.translate(1.12, 1.18, 0);
  const muzzle = new THREE.SphereGeometry(0.17, 10, 8); muzzle.scale(1.1, 0.8, 1.1); muzzle.translate(1.36, 1.08, 0);
  const earL = new THREE.ConeGeometry(0.08, 0.15, 6); earL.translate(1.02, 1.44, 0.17);
  const earR = new THREE.ConeGeometry(0.08, 0.15, 6); earR.translate(1.02, 1.44, -0.17);
  for (const g of [head, muzzle, earL, earR]) parts.push(part(g, 1, [0.82, 1.12, 0]));
  // legs (parts 2..5, pivot at hip/shoulder)
  const legDefs: [number, number, number][] = [[0.62, 0, 0.24], [0.62, 0, -0.24], [-0.6, 0, 0.24], [-0.6, 0, -0.24]];
  legDefs.forEach(([x, , z], i) => {
    const leg = new THREE.CylinderGeometry(0.1, 0.085, 0.85, 7); leg.translate(x, 0.45, z);
    const paw = new THREE.SphereGeometry(0.1, 8, 6); paw.scale(1.3, 0.6, 1.0); paw.translate(x + 0.04, 0.05, z);
    parts.push(part(leg, 2 + i, [x, 0.88, z]), part(paw, 2 + i, [x, 0.88, z]));
  });
  // tail (part 6): a curve of small segments
  const tailPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8; tailPts.push(new THREE.Vector3(-0.85 - t * 1.0, 1.0 - t * 0.55 + t * t * 0.35, 0)); }
  const tail = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tailPts), 16, 0.06, 6);
  parts.push(part(tail, 6, [-0.85, 1.0, 0]));
  return mergeGeometries(parts.map((g) => g.toNonIndexed()), false)!;
}

export function createTiger(shared: Shared) {
  const geo = buildGeometry();
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uOrange: { value: new THREE.Color('#e8701f') },
      uDeep: { value: new THREE.Color('#9a3a12') },
      uStripe: { value: new THREE.Color('#120d0a') },
      uWhite: { value: new THREE.Color('#f1e6cf') },
      uWalk: { value: 0 }, // walk cycle phase
      uWalkAmt: { value: 0 },
      uHeadYaw: { value: 0 },
      uHeadPitch: { value: 0 },
      uOpacity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aPart;
      attribute vec3 aPivot;
      uniform float uWalk, uWalkAmt, uHeadYaw, uHeadPitch, uTime;
      varying vec3 vWorld; varying vec3 vN; varying vec3 vLocal; varying float vPart;
      mat3 rotY(float a){ float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
      mat3 rotZ(float a){ float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
      void main(){
        vec3 p = position;
        vec3 n = normal;
        float id = aPart;
        if (id > 0.5 && id < 1.5) { // head
          mat3 r = rotY(uHeadYaw) * rotZ(uHeadPitch);
          p = r * (p - aPivot) + aPivot; n = r * n;
        } else if (id > 1.5 && id < 5.5) { // legs: diagonal pairs swing together
          float pair = (id < 2.5 || id > 4.5) ? 0.0 : 3.1416;
          float sw = sin(uWalk + pair) * 0.45 * uWalkAmt;
          mat3 r = rotZ(sw);
          p = r * (p - aPivot) + aPivot; n = r * n;
          p.y += max(0.0, sin(uWalk + pair)) * 0.06 * uWalkAmt * step(p.y, 0.3);
        } else if (id > 5.5) { // tail sways
          float t = clamp((aPivot.x - p.x) / 1.0, 0.0, 1.0);
          p.z += sin(uTime * 1.6 - t * 2.5) * 0.25 * t;
        }
        // body bob while walking
        p.y += sin(uWalk * 2.0) * 0.03 * uWalkAmt;
        vLocal = p; vPart = id;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * n);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uOrange, uDeep, uStripe, uWhite;
      uniform float uOpacity;
      varying vec3 vWorld; varying vec3 vN; varying vec3 vLocal; varying float vPart;
      float h12(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        // dithered fade: melts into the shadow without sorting issues
        if (h12(floor(gl_FragCoord.xy)) > uOpacity) discard;
        vec3 n = normalize(vN);
        vec3 lp = vLocal;
        // belly / chin / inner legs are pale
        float under = 1.0 - smoothstep(0.72, 0.92, lp.y + abs(lp.z) * 0.35);
        float chin = (vPart > 0.5 && vPart < 1.5) ? smoothstep(1.16, 1.02, lp.y) : 0.0;
        vec3 base = mix(uOrange, uDeep, smoothstep(1.2, 0.8, lp.y) * 0.5);
        base = mix(base, uWhite, max(under * step(vPart, 0.5), chin));
        // stripes: bands across the body, wobbling, thinning toward the belly
        float along = lp.x * 7.5 + gnoise(lp.xz * 3.0) * 1.4 + abs(lp.z) * 2.0;
        float band = abs(fract(along) - 0.5);
        float thick = mix(0.16, 0.04, smoothstep(1.25, 0.75, lp.y));
        float stripe = 1.0 - smoothstep(thick - 0.02, thick + 0.02, band);
        if (vPart > 5.5) stripe = step(0.62, fract(lp.x * 4.0)); // ringed tail
        if (vPart > 1.5 && vPart < 5.5) stripe *= step(0.5, lp.y); // plain lower legs
        base = mix(base, uStripe, stripe * (1.0 - under * 0.8));

        float lit = groundLit(vWorld);
        float ndl = dot(n, uSunDir);
        vec3 col = base * toonLight(ndl * 1.3 + 0.2, 1.0 - lit);
        // warm rim where the pool light catches the fur
        float rim = pow(1.0 - saturate1(dot(n, normalize(cameraPosition - vWorld))), 3.0);
        col += uOrange * rim * lit * 0.6;
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.scale.setScalar(1.6);
  const group = new THREE.Group();
  group.add(mesh);
  group.visible = false;
  return { group, material: mat };
}
