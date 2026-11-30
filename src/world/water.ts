import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';

/** Flat-colour stylised sea with blobby cut-paper foam around the shore. */
export function createWater(shared: Shared) {
  const geo = new THREE.PlaneGeometry(4000, 4000, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uShallow: { value: new THREE.Color('#8fd6c4') },
      uMidW: { value: new THREE.Color('#4fa9b4') },
      uDeep: { value: new THREE.Color('#3a7fa6') },
      uFoam: { value: new THREE.Color('#fffaf0') },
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
      uniform vec3 uShallow, uMidW, uDeep, uFoam;
      varying vec3 vWorld;
      void main(){
        vec2 uv = groundUV(vWorld.xz);
        float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
        float ground = mix(-12.0, texture2D(tGround, uv).r, inside);
        float depth = max(-ground, 0.0);

        vec3 col = mix(uShallow, uMidW, smoothstep(0.2, 2.5, depth));
        col = mix(col, uDeep, smoothstep(3.0, 9.0, depth));

        vec3 v = normalize(vWorld - cameraPosition);
        // sky reflection toward the horizon (fresnel)
        float fres = pow(1.0 - saturate1(-v.y), 4.0);
        vec3 refl = skyGradient(reflect(v, vec3(0.0, 1.0, 0.0)) * vec3(1.0, 0.2, 1.0) + vec3(0.0, 0.02, 0.0));
        col = mix(col, refl, fres * 0.65);

        // painted ripple bands
        float rip = texture2D(tNoise, vWorld.xz * vec2(0.02, 0.06) + uTime * vec2(0.004, 0.01)).g;
        col *= 0.96 + 0.07 * smoothstep(0.45, 0.6, rip);

        // sun glitter: crisp flecks on the path toward the sun
        vec3 h = normalize(uSunDir - v);
        float spec = pow(saturate1(h.y), 600.0);
        float fleck = texture2D(tNoise, vWorld.xz * vec2(0.09, 0.3) + uTime * vec2(0.01, 0.03)).b;
        float glit = smoothstep(0.55, 0.62, fleck) * smoothstep(0.0, 0.3, spec * 40.0);
        col = mix(col, vec3(1.0, 0.95, 0.82) * 1.6, glit * 0.9);

        // shoreline foam: wobbly band + detached blobs that breathe in and out
        float fn = texture2D(tNoise, vWorld.xz * 0.06 + uTime * vec2(0.01, 0.006)).g;
        float fn2 = texture2D(tNoise, vWorld.xz * 0.15 - uTime * 0.01).b;
        float pulse = 0.5 + 0.5 * sin(uTime * 0.9 - depth * 2.2);
        float band = 1.0 - smoothstep(0.0, 0.01, depth - (0.25 + fn * 0.45));
        float ring = smoothstep(0.02, 0.0, abs(depth - (0.9 + pulse * 0.6 + fn * 0.6)) - 0.05 - fn2 * 0.12);
        float blobs = step(0.68, fn2 + fn * 0.25) * (1.0 - smoothstep(0.6, 2.4, depth));
        float foam = max(band, max(ring * (1.0 - smoothstep(1.5, 3.0, depth)), blobs)) * step(0.001, depth) * inside;
        col = mix(col, uFoam, foam);

        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, material: mat };
}
