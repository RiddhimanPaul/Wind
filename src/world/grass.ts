import * as THREE from 'three';
import { COMMON_GLSL, Shared } from '../gfx/common';
import { mulberry32 } from '../gfx/noise';

/**
 * Dense instanced grass. Blades live in a square tile of size `tile` that wraps
 * around `uGrassCenter`, so the field always surrounds the view. Heights,
 * normals and density come from the baked ground texture. Wind is computed in
 * the vertex shader; player gusts are read from the wind trail texture.
 */
export function createGrass(shared: Shared, count: number, tile: number) {
  // Blade: 5 segments + tip, tapered.
  const SEG = 5;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < SEG; i++) {
    const t = i / SEG;
    const w = 1 - Math.pow(t, 1.6) * 0.85;
    pos.push(-0.5 * w, t, 0, 0.5 * w, t, 0);
  }
  pos.push(0, 1, 0);
  for (let i = 0; i < SEG - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const last = (SEG - 1) * 2;
  idx.push(last, last + 1, last + 2);

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);

  const rnd = mulberry32(1234);
  const inst = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    inst[i * 4 + 0] = rnd() * tile;
    inst[i * 4 + 1] = rnd() * tile;
    inst[i * 4 + 2] = rnd();
    inst[i * 4 + 3] = rnd();
  }
  geo.setAttribute('aInst', new THREE.InstancedBufferAttribute(inst, 4));
  geo.instanceCount = count;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uGrassCenter: { value: new THREE.Vector2() },
      uTile: { value: tile },
      uRoot: { value: new THREE.Color('#08191a') },
      uMid: { value: new THREE.Color('#22472a') },
      uTip: { value: new THREE.Color('#b8d42c') },
      uTipAlt: { value: new THREE.Color('#6f9a26') },
      uBack: { value: new THREE.Color('#e6f070') },
      uHeight: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      ${COMMON_GLSL}
      attribute vec4 aInst;
      uniform vec2 uGrassCenter;
      uniform float uTile, uHeight;
      varying float vT;
      varying vec3 vWorld;
      varying vec3 vN;
      varying float vRand;
      varying float vBend;
      varying float vSide;
      varying float vFade;

      void main(){
        vec2 local = aInst.xy;
        vec2 rootXZ = local + uTile * floor((uGrassCenter - local) / uTile + 0.5);
        float r1 = aInst.z, r2 = aInst.w;
        // jitter so wrapped copies don't look gridded
        vec4 g = texture2D(tGround, groundUV(rootXZ));
        float ground = g.r;
        float density = g.a;
        vec4 m = texture2D(tMasks, groundUV(rootXZ));

        // fade to nothing at tile edge (circular)
        float dc = length(rootXZ - uGrassCenter) / (uTile * 0.5);
        float edge = 1.0 - smoothstep(0.62, 0.98, dc);

        // density thinning + height variation from clumps
        float clump = texture2D(tNoise, rootXZ * 0.045).g;
        float keep = step(r1, density * 1.15 - 0.05);
        float h = mix(0.6, 1.35, r2 * r2) * mix(0.55, 1.35, smoothstep(0.25, 0.75, clump)) * uHeight;
        h *= mix(1.0, 0.35, m.a); // field: short
        h *= mix(1.0, 0.45, m.b); // dry patch: short, sparse
        h *= keep * edge * smoothstep(0.0, 0.25, density);
        float w = mix(0.09, 0.19, fract(r1 * 7.31)) * (0.7 + 0.3 * smoothstep(0.0, 0.5, dc + 0.2));

        // orientation: neighbouring blades share a lean, like brush strokes
        float flowN = texture2D(tNoise, rootXZ * 0.03).b;
        float ang = mix(r2 * 6.2831, flowN * 12.566, 0.75) + (r1 - 0.5) * 0.8;
        vec2 facing = vec2(cos(ang), sin(ang));

        // ---- wind (ambient + player gust trail) ----
        float t = position.y;
        vec2 bendDir; float bendAmt;
        windAt(rootXZ, r1, r2, facing, bendDir, bendAmt);

        // bend along a circular arc so blade length is preserved
        float L = h;
        float th = bendAmt * t;
        float along = th < 1e-3 ? 0.0 : L * (1.0 - cos(th)) / bendAmt;
        float up = bendAmt < 1e-3 ? L * t : L * sin(th) / bendAmt;
        // natural rest curl along the blade facing
        vec2 curl = facing * L * 0.12 * t * t;

        vec2 side = vec2(-facing.y, facing.x);
        vec3 wpos = vec3(rootXZ.x, ground, rootXZ.y);
        wpos.xz += side * position.x * w;
        wpos.xz += bendDir * along + curl;
        wpos.y += up;

        vT = t;
        vWorld = wpos;
        vRand = r1;
        vBend = bendAmt;
        vSide = position.x * 2.0;
        vFade = edge;
        // shade with the ground normal (field reads as one surface) + a little blade roundness
        vec3 gn = vec3(g.g, sqrt(max(1.0 - g.g*g.g - g.b*g.b, 0.0)), g.b);
        vN = normalize(gn + vec3(side.x, 0.0, side.y) * position.x * 1.2 + vec3(facing.x, 0.0, facing.y) * 0.5 * t);
        gl_Position = projectionMatrix * viewMatrix * vec4(wpos, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform vec3 uRoot, uMid, uTip, uTipAlt, uBack;
      varying float vT;
      varying vec3 vWorld;
      varying vec3 vN;
      varying float vRand;
      varying float vBend;
      varying float vSide;
      varying float vFade;
      void main(){
        float t = vT;
        float patchN = texture2D(tNoise, vWorld.xz * 0.006).r;
        float patchN2 = texture2D(tNoise, vWorld.xz * 0.02 + 0.4).g;
        float patchMix = smoothstep(0.35, 0.75, patchN * 0.7 + patchN2 * 0.3);
        vec3 tip = mix(uTipAlt, uTip, patchMix);
        tip = mix(tip, tip * vec3(1.08, 1.0, 0.86), step(0.7, vRand));
        // per-blade hue jitter (a painter never uses one green)
        float jit = fract(vRand * 13.7);
        tip *= mix(vec3(0.92, 1.0, 0.9), vec3(1.08, 1.02, 0.82), jit);
        vec3 col = mix(uRoot, uMid, smoothstep(0.0, 0.5, t));
        col = mix(col, tip, smoothstep(0.35, 0.95, t));

        vec3 n = normalize(vN);
        float ndl = dot(n, uSunDir);
        float shade = cloudShade(vWorld);
        // tips catch more light; roots sit in self-shadow
        // fading blades at the tile edge lose their dark roots so they melt into the ground
        t = mix(1.0, t, smoothstep(0.0, 0.6, vFade));
        float occ = mix(0.55, 0.0, smoothstep(0.0, 0.75, t));
        vec3 light = toonLight(ndl * 1.6 + 0.12 - occ, shade);
        col *= light;

        // back-light translucency: golden glow at the tips when looking toward the sun
        vec3 v = normalize(vWorld - cameraPosition);
        float back = pow(saturate1(dot(v, uSunDir)), 3.0);
        col += uBack * back * t * t * (1.0 - shade) * 0.55;
        // bright rim on the sunward edge of the blade
        col += uBack * 0.08 * t * smoothstep(0.3, 1.0, vSide * sign(dot(uSunDir.xz, vec2(1.0)))) * (1.0 - shade);

        col = applyFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, material: mat };
}
