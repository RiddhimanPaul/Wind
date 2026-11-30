import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { fbm, smoothstep } from '../gfx/noise';

/** Far islands: soft rounded silhouettes that fog turns into blue layers. */
export function createDistant(shared: Shared) {
  const group = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uCol: { value: new THREE.Color('#5f8f5a') } },
    vertexShader: /* glsl */ `
      varying vec3 vWorld; varying vec3 vN;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uCol;
      varying vec3 vWorld; varying vec3 vN;
      void main(){
        float ndl = dot(normalize(vN), uSunDir);
        vec3 col = uCol * toonLight(ndl * 1.3 + 0.1, 0.0);
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const defs = [
    { x: -330, z: -560, s: 150, h: 34, seed: 1 },
    { x: 180, z: -720, s: 230, h: 46, seed: 2 },
    { x: -660, z: -260, s: 190, h: 30, seed: 3 },
    { x: 560, z: -420, s: 140, h: 24, seed: 4 },
    { x: 460, z: 320, s: 160, h: 26, seed: 5 },
    { x: -520, z: 400, s: 140, h: 20, seed: 6 },
    { x: -150, z: -900, s: 300, h: 60, seed: 7 },
  ];
  for (const d of defs) {
    const geo = new THREE.PlaneGeometry(d.s * 2.4, d.s * 2.4, 64, 64);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const r = Math.hypot(x, z) / d.s;
      const n = fbm(x / d.s * 2 + d.seed * 10, z / d.s * 2, 4, d.seed);
      const shape = 1 - smoothstep(0.2, 1.0, r + (n - 0.5) * 0.6);
      const ridge = fbm(x / d.s * 5 + d.seed, z / d.s * 5, 3, d.seed + 9);
      const y = d.h * Math.pow(shape, 1.3) * (0.55 + 0.9 * n * ridge) - 4;
      p.setY(i, y);
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.position.set(d.x, 0, d.z);
    group.add(m);
  }
  return { group, material: mat };
}
