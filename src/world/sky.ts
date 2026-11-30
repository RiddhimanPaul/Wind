import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';

export function createSky(shared: Shared) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uCloudLit: { value: new THREE.Color('#fff1d8') },
      uCloudMid: { value: new THREE.Color('#f7e6d6') },
      uCloudShade: { value: new THREE.Color('#c4cde0') },
      uCloudCover: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
        gl_Position.z = gl_Position.w; // at far plane
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uCloudLit, uCloudMid, uCloudShade;
      uniform float uCloudCover;
      varying vec3 vWorld;

      float cloudField(vec2 p){
        float n = texture2D(tNoise, p * 0.11).a * 0.55
                + texture2D(tNoise, p * 0.23 + 0.3).r * 0.3
                + texture2D(tNoise, p * 0.61 + 0.7).g * 0.15;
        return n;
      }

      void main(){
        vec3 dir = normalize(vWorld - cameraPosition);
        vec3 col = skyGradient(dir);

        // --- painted clouds on a virtual plane ---
        float y = max(dir.y, 0.0);
        vec2 p = dir.xz / (y + 0.09);
        p *= vec2(0.55, 1.0) ; // a touch of stretch
        p += uTime * vec2(0.004, 0.0015);
        float n = cloudField(p);
        // stretch long streaks near horizon
        vec2 ps = dir.xz / (y + 0.03) * vec2(0.18, 0.9) + uTime * vec2(0.002, 0.0);
        float streak = texture2D(tNoise, ps * 0.22).a;
        float horizonMask = smoothstep(0.015, 0.06, y) * (1.0 - smoothstep(0.08, 0.2, y));
        float thr = 0.62 - uCloudCover;
        float mainMask = smoothstep(0.04, 0.16, y) * (1.0 - smoothstep(0.55, 0.85, y));
        float c1 = smoothstep(thr, thr + 0.05, n) * mainMask;
        float c2 = smoothstep(0.55, 0.6, streak) * horizonMask;
        float cov = max(c1 * 0.55, c2 * 0.35);

        // light: sample toward the sun; if density drops, this side faces the sun
        vec2 toSun = normalize(uSunDir.xz) * 0.35;
        float nS = cloudField(p + toSun);
        float lit = smoothstep(-0.02, 0.06, n - nS);
        float sd = saturate1(dot(dir, uSunDir) * 0.5 + 0.5);
        vec3 shade = mix(uCloudShade, uCloudMid, pow(sd, 3.0) * 0.6);
        vec3 cc = mix(shade, mix(uCloudMid, uCloudLit, sd), lit);
        // rim of gold where clouds sit near the sun
        cc += uSunGlow * pow(saturate1(dot(dir, uSunDir)), 12.0) * 0.6 * (1.0 - c1 * 0.5);
        // clouds fade into the haze toward the horizon
        cc = mix(cc, col, smoothstep(0.25, 0.0, y) * 0.45);
        col = mix(col, cc, cov);

        // sun disc
        float sdot = dot(dir, uSunDir);
        float disc = smoothstep(0.9993, 0.9997, sdot);
        col = mix(col, vec3(1.0, 0.97, 0.88) * 2.6, disc * (1.0 - cov * 0.8));
        col += uSunGlow * smoothstep(0.995, 1.0, sdot) * 0.5;

        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1800, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, material: mat };
}
