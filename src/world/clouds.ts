import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { mulberry32 } from '../gfx/noise';

/**
 * Stylised cumulus: each cloud is a billboard at "infinity" built from a few
 * sphere-shaded puffs with a flat base and wobbly painted edges.
 */
export function createClouds(shared: Shared, count = 18) {
  const rnd = mulberry32(77);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const data = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const az = (i / count) * Math.PI * 2 + (rnd() - 0.5) * 0.5;
    const el = 0.05 + Math.pow(rnd(), 1.6) * 0.3;
    const size = 90 + rnd() * 140 + (el < 0.12 ? 60 : 0);
    data.set([az, el, size, Math.floor(rnd() * 97) + 1], i * 4);
  }
  geo.setAttribute('aCloud', new THREE.InstancedBufferAttribute(data, 4));
  geo.instanceCount = count;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uLit: { value: new THREE.Color('#fff2da') },
      uMidC: { value: new THREE.Color('#f6dfcc') },
      uShadeC: { value: new THREE.Color('#b9c3dc') },
      uDrift: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aCloud;
      uniform float uDrift;
      varying vec2 vUv;
      varying float vSunX;
      varying float vSeed;
      varying vec3 vDir;
      uniform vec3 uSunDir;
      void main(){
        float az = aCloud.x + uDrift;
        float el = aCloud.y;
        vec3 dir = vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), dir));
        vec3 up = cross(dir, right);
        float R = 1500.0;
        vec2 q = position.xy * vec2(2.2, 1.0);
        vec3 wp = cameraPosition + dir * R + (right * q.x + up * q.y) * aCloud.z;
        vUv = q;
        vSunX = dot(uSunDir, -right);
        vSeed = aCloud.w;
        vDir = dir;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        gl_Position.z = gl_Position.w * 0.99995;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uLit, uMidC, uShadeC;
      varying vec2 vUv;
      varying float vSunX;
      varying float vSeed;
      varying vec3 vDir;
      float hash1(float n){ return fract(sin(n) * 43758.5453); }
      void main(){
        float seed = floor(vSeed + 0.5) * 1.618;
        vec2 uv = vUv;
        vec2 w = vec2(texture2D(tNoise, uv * 0.4 + seed).g, texture2D(tNoise, uv * 0.4 + seed + 0.5).b) - 0.5;
        uv += w * 0.16;
        float best = -9.0;
        vec3 nrm = vec3(0.0, 0.0, 1.0);
        float cov = 0.0;
        for (int i = 0; i < 8; i++){
          float fi = float(i);
          float t = fi / 7.0;
          float mid = 1.0 - abs(t - 0.5) * 2.0;
          float tall = hash1(seed * 1.3);
          vec2 c = vec2(mix(-1.5, 1.5, t) + (hash1(seed * 7.1 + fi) - 0.5) * 0.55,
                        -0.32 + hash1(seed * 3.3 + fi * 1.7) * 0.25 + mid * mid * mix(0.25, 0.6, tall));
          float r = mix(0.3, 0.55, hash1(seed * 5.7 + fi * 2.3)) * (0.6 + 0.65 * mid);
          vec2 q = (uv - c) / r;
          float d2 = dot(q, q);
          cov = max(cov, smoothstep(1.0, 0.72, d2));
          if (d2 < 1.0){
            float z = sqrt(1.0 - d2);
            float front = z * r - c.y * 0.35;
            if (front > best){ best = front; nrm = vec3(q, z); }
          }
        }
        float base = -0.42 + (hash1(seed) - 0.5) * 0.12;
        cov *= smoothstep(base - 0.02, base + 0.05, uv.y);
        if (cov < 0.003) discard;

        vec3 L = normalize(vec3(vSunX * 1.2, 0.8, 0.7));
        float ndl = dot(nrm, L);
        vec3 col = mix(uShadeC, uMidC, smoothstep(-0.3, 0.45, ndl));
        col = mix(col, uLit, smoothstep(0.45, 0.8, ndl));
        // cool, flat underside
        col = mix(col, uShadeC * 1.02, smoothstep(base + 0.3, base + 0.02, uv.y) * 0.55);
        // warm glow when close to the sun
        float sunNear = pow(saturate1(dot(vDir, uSunDir)), 8.0);
        col = mix(col, uSunGlow * 1.2, sunNear * 0.5 * smoothstep(0.0, 0.7, ndl + 0.3));
        // low clouds sink into the haze
        vec3 sky = skyGradient(vDir);
        float haze = smoothstep(0.28, 0.03, vDir.y);
        col = mix(col, sky, haze * 0.55);
        gl_FragColor = vec4(col, cov * (1.0 - haze * 0.25));
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -9;
  return { mesh, material: mat };
}
