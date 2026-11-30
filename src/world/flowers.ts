import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { mulberry32 } from '../gfx/noise';

/**
 * Daisies and blue wildflowers poking above the grass. Same wrapping tile as
 * the grass; they grow in drifts (noise-masked) and sway with the same wind.
 * Each instance = a thin stem quad + a camera-facing head quad drawn with an SDF.
 */
export function createFlowers(shared: Shared, count: number, tile: number) {
  // part 0: stem (x -0.5..0.5, y 0..1), part 1: head (x,y -1..1)
  const pos = [
    -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0,
    -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1,
  ];
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); // z = part
  geo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const rnd = mulberry32(999);
  const inst = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) inst.set([rnd() * tile, rnd() * tile, rnd(), rnd()], i * 4);
  geo.setAttribute('aInst', new THREE.InstancedBufferAttribute(inst, 4));
  geo.instanceCount = count;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uGrassCenter: { value: new THREE.Vector2() },
      uTile: { value: tile },
      uPetal: { value: new THREE.Color('#fffaf0') },
      uCentre: { value: new THREE.Color('#ffc93a') },
      uBlue: { value: new THREE.Color('#5a86e8') },
      uBlueDeep: { value: new THREE.Color('#3f5fc4') },
      uStem: { value: new THREE.Color('#3f7f3a') },
    },
    vertexShader: /* glsl */ `
      ${COMMON_GLSL}
      attribute vec4 aInst;
      uniform vec2 uGrassCenter;
      uniform float uTile;
      varying vec2 vUv;
      varying float vPart;
      varying float vKind;
      varying vec3 vWorld;
      varying float vRand;
      void main(){
        vec2 local = aInst.xy;
        vec2 rootXZ = local + uTile * floor((uGrassCenter - local) / uTile + 0.5);
        float r1 = aInst.z, r2 = aInst.w;
        vec4 g = texture2D(tGround, groundUV(rootXZ));
        vec4 m = texture2D(tMasks, groundUV(rootXZ));
        // drifts: daisies and blues occupy different patches
        float drift = texture2D(tNoise, rootXZ * 0.022 + 0.13).r;
        float drift2 = texture2D(tNoise, rootXZ * 0.05 + 0.71).g;
        float kind = step(0.52, texture2D(tNoise, rootXZ * 0.03 + 0.37).r + (r2 - 0.5) * 0.25); // 0 daisy, 1 blue
        float dens = smoothstep(0.5, 0.68, drift * 0.7 + drift2 * 0.3);
        float keep = step(r1, dens) * step(0.3, g.a) * (1.0 - m.a) * (1.0 - m.b);
        float dc = length(rootXZ - uGrassCenter) / (uTile * 0.5);
        float edge = 1.0 - smoothstep(0.6, 0.95, dc);
        float s = keep * edge;

        float H = mix(0.9, 1.6, r2) * s;
        vec2 facing = vec2(cos(r1 * 40.0), sin(r1 * 40.0));
        vec2 bendDir; float bendAmt;
        windAt(rootXZ, r1, r2, facing, bendDir, bendAmt);
        bendAmt *= 0.7;
        float L = H;
        vec2 tipOff = bendDir * L * (1.0 - cos(bendAmt)) / max(bendAmt, 1e-3);
        float tipUp = L * sin(bendAmt) / max(bendAmt, 1e-3);
        if (bendAmt < 1e-3) { tipOff = vec2(0.0); tipUp = L; }
        vec3 root = vec3(rootXZ.x, g.r, rootXZ.y);
        vec3 tip = root + vec3(tipOff.x, tipUp, tipOff.y);

        vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 wp;
        float part = position.z;
        if (part < 0.5) {
          // stem: quadratic-ish bend, camera-facing ribbon
          float t = position.y;
          vec3 p = root + vec3(tipOff.x * t * t, tipUp * t, tipOff.y * t * t);
          wp = p + camR * position.x * 0.035 * s;
        } else {
          float size = mix(0.15, 0.22, r1) * mix(1.0, 0.75, kind) * s;
          // heads tilt toward the sun a little, then face the camera
          wp = tip + (camR * position.x + camU * position.y) * size;
        }
        vUv = position.xy;
        vPart = part;
        vKind = kind;
        vWorld = wp;
        vRand = r1;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uPetal, uCentre, uBlue, uBlueDeep, uStem;
      varying vec2 vUv;
      varying float vPart;
      varying float vKind;
      varying vec3 vWorld;
      varying float vRand;
      void main(){
        float shade = cloudShade(vWorld);
        vec3 col;
        if (vPart < 0.5) {
          col = uStem * toonLight(0.3, shade);
        } else {
          float r = length(vUv);
          float a = atan(vUv.y, vUv.x) + vRand * 6.28;
          if (vKind < 0.5) {
            // daisy: 11 rounded petals + yellow eye
            float petals = 0.78 + 0.22 * cos(a * 11.0);
            if (r > petals) discard;
            col = uPetal;
            col = mix(col, uPetal * vec3(0.85, 0.86, 0.95), smoothstep(0.35, 0.95, r) * 0.35);
            col = mix(col, uCentre, 1.0 - smoothstep(0.26, 0.31, r));
            col *= toonLight(0.55, shade);
          } else {
            // blue wildflower: 5 soft petals + pale centre
            float petals = 0.6 + 0.4 * pow(abs(cos(a * 2.5)), 0.6);
            if (r > petals) discard;
            col = mix(uBlue, uBlueDeep, smoothstep(0.2, 0.9, r));
            col = mix(col, vec3(0.95, 0.93, 0.85), 1.0 - smoothstep(0.12, 0.2, r));
            col *= toonLight(0.5, shade);
          }
        }
        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, material: mat };
}
