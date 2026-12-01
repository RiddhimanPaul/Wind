import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { WORLD_SIZE } from './layout';

/** Ground mesh — heights come from the baked ground texture in the vertex shader. */
export function createTerrain(shared: Shared, size = 300, segments = 300) {
  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uGrassDark: { value: new THREE.Color('#0c211b') },
      uGrassField: { value: new THREE.Color('#3a6a2a') },
      uGrassWarm: { value: new THREE.Color('#6f8a24') },
      uMeadowShade: { value: new THREE.Color('#0e2a24') },
      uMeadowMid: { value: new THREE.Color('#2c5524') },
      uMeadowLit: { value: new THREE.Color('#a6c42a') },
      uMeadowGold: { value: new THREE.Color('#d4df48') },
      uSand: { value: new THREE.Color('#6a6236') },
      uSandWet: { value: new THREE.Color('#4a5a26') },
      uRock: { value: new THREE.Color('#3a3a2c') },
      uDry: { value: new THREE.Color('#c49a62') },
      uEarth: { value: new THREE.Color('#4e4a2a') },
      uSeabed: { value: new THREE.Color('#15282a') },
      uGrassCenter: { value: new THREE.Vector2() },
      uGrassRadius: { value: 30 },
    },
    vertexShader: /* glsl */ `
      ${COMMON_GLSL}
      varying vec3 vWorld;
      varying vec3 vNormal2;
      void main(){
        vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 g = texture2D(tGround, groundUV(p.xz));
        p.y = g.r;
        vec3 n = normalize(vec3(g.g, 1.0, g.b) * vec3(1.0, 1.0, 1.0));
        n.y = sqrt(max(1.0 - g.g*g.g - g.b*g.b, 0.0));
        vWorld = p;
        vNormal2 = n;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uMeadowShade, uMeadowMid, uMeadowLit, uMeadowGold;
      uniform vec3 uGrassDark, uGrassField, uGrassWarm, uSand, uSandWet, uRock, uDry, uEarth, uSeabed;
      uniform vec2 uGrassCenter;
      uniform float uGrassRadius;
      varying vec3 vWorld;
      varying vec3 vNormal2;
      void main(){
        vec3 n = normalize(vNormal2);
        vec2 uv = groundUV(vWorld.xz);
        vec4 g = texture2D(tGround, uv);
        vec4 m = texture2D(tMasks, uv);
        float grass = g.a;

        float ndl = dot(n, uSunDir);
        float shade = cloudShade(vWorld);
        float l = (ndl * 1.5 + 0.12) * (1.0 - shade);

        // painterly patches + directional brush strokes
        float pn = texture2D(tNoise, vWorld.xz * 0.006).r;
        float pn2 = texture2D(tNoise, vWorld.xz * 0.02 + 0.4).g;
        float patchMix = smoothstep(0.35, 0.75, pn * 0.7 + pn2 * 0.3);
        vec2 sd = normalize(vec2(0.8, 0.35));
        vec2 sp = vec2(dot(vWorld.xz, sd) * 0.06, dot(vWorld.xz, vec2(-sd.y, sd.x)) * 0.16);
        float stroke = texture2D(tNoise, sp).b * 0.6 + texture2D(tNoise, sp * 2.3 + 0.2).g * 0.4;
        float ls = l + (stroke - 0.5) * 0.25;

        // meadow ramp: shade is teal-green, sun is yellow-gold
        vec3 lit = mix(uMeadowLit, uMeadowGold, patchMix);
        vec3 meadow = mix(uMeadowShade * 0.85, uMeadowShade, smoothstep(-0.4, -0.05, ls));
        meadow = mix(meadow, uMeadowMid, smoothstep(-0.02, 0.2, ls));
        meadow = mix(meadow, lit * 1.15, smoothstep(0.32, 0.52, ls));
        // under the real blades use the dark root tone so the edge of the field blends
        float dc = length(vWorld.xz - uGrassCenter) / uGrassRadius;
        meadow = mix(meadow * 0.7, meadow, smoothstep(0.45, 0.98, dc));

        vec3 sand = mix(uSandWet, uSand, smoothstep(0.05, 0.45, vWorld.y + (stroke - 0.5) * 0.2));
        vec3 other = mix(uEarth, sand, m.r);
        other = mix(other, uRock, m.g * (1.0 - m.r));
        other = mix(other, uSeabed, smoothstep(0.0, -1.5, vWorld.y));
        // mud: wet sheen streaks + scattered dark pits and pale flecks
        float pits = smoothstep(0.7, 0.74, texture2D(tNoise, vWorld.xz * 0.45).b);
        float fleck = smoothstep(0.74, 0.78, texture2D(tNoise, vWorld.xz * 0.7 + 0.3).g);
        other *= 0.75 + stroke * 0.5;
        other = mix(other, other * 0.35, pits);
        other = mix(other, other * 1.6, fleck * 0.6);
        other *= toonLight(ls, 0.0);
        float gm = grass * (1.0 - m.r) * (1.0 - m.g) * step(0.0, vWorld.y);
        vec3 col = mix(other, meadow, gm);
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, material: mat, size: Math.min(size, WORLD_SIZE) };
}
