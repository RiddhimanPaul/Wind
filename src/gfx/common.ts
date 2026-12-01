import * as THREE from 'three';
import { WORLD_SIZE } from '../world/layout';

const c = (hex: string) => new THREE.Color(hex);

/** Sundarbans dawn palette: acid chartreuse + deep teal-black. Orange is the only warm accent. */
export const PALETTE = {
  skyZenith: '#1f4a4c',
  skyMid: '#4f7a68',
  skyHorizon: '#9db47a', // misty green away from the sun
  skyHorizonSun: '#dfe39a', // pale acid dawn toward the sun
  sunGlow: '#eef0a8',
  aerial: '#3f6a66', // mid-distance fades toward misty teal
  lightSun: '#f4f6a0', // light pool multiplier (acid, warm-ish)
  lightMid: '#7f9c86',
  lightShadow: '#2f6168', // deep teal shade
  lightShadowDeep: '#173845',
  accent: '#f0662e', // orange: tiger, boat, fish, lotus
};

export const MAX_TREES = 64;
export type Shared = ReturnType<typeof createShared>;

export function createShared(noise: THREE.Texture, ground: THREE.Texture, masks: THREE.Texture, groundRes: number, trail: THREE.Texture) {
  const sunDir = new THREE.Vector3(0.5, 0.75, -0.6).normalize();
  return {
    uTime: { value: 0 },
    uSunDir: { value: sunDir },
    uSkyZenith: { value: c(PALETTE.skyZenith) },
    uSkyMid: { value: c(PALETTE.skyMid) },
    uSkyHorizon: { value: c(PALETTE.skyHorizon) },
    uSkyHorizonSun: { value: c(PALETTE.skyHorizonSun) },
    uSunGlow: { value: c(PALETTE.sunGlow) },
    uAerial: { value: c(PALETTE.aerial) },
    uLightSun: { value: c(PALETTE.lightSun).multiplyScalar(1.7) },
    uLightMid: { value: c(PALETTE.lightMid) },
    uLightShadow: { value: c(PALETTE.lightShadow) },
    uLightShadowDeep: { value: c(PALETTE.lightShadowDeep) },
    uFogDensity: { value: 0.0025 },
    uFogHeightFalloff: { value: 0.12 },
    uAerialDensity: { value: 0.004 },
    uCloudShadow: { value: 1.0 },
    uMistClear: { value: 0 },
    uTrees: { value: Array.from({ length: MAX_TREES }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uTreeCount: { value: 0 },
    // forced light pools (x, z, radius, amount): tiger pool, revealed path, ending pool
    uPools: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 1, 0)) },
    uDawn: { value: 0 },
    uWindDir: { value: new THREE.Vector2(0.8, 0.6).normalize() },
    tNoise: { value: noise },
    tGround: { value: ground },
    tMasks: { value: masks },
    uWorldSize: { value: WORLD_SIZE },
    uGroundRes: { value: groundRes },
    tTrail: { value: trail },
    uTrailCenter: { value: new THREE.Vector2() },
    uTrailSize: { value: 80 },
  };
}

/** GLSL shared by every material: sky gradient, fog, toon ramp, light cookie. */
export const COMMON_GLSL = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSkyZenith, uSkyMid, uSkyHorizon, uSkyHorizonSun, uSunGlow, uAerial;
uniform vec3 uLightSun, uLightMid, uLightShadow, uLightShadowDeep;
uniform float uFogDensity, uFogHeightFalloff, uAerialDensity, uCloudShadow, uMistClear;
uniform vec2 uWindDir;
uniform sampler2D tNoise;
uniform sampler2D tGround;
uniform sampler2D tMasks;
uniform float uWorldSize, uGroundRes;
uniform sampler2D tTrail;
uniform vec2 uTrailCenter;
uniform float uTrailSize;
uniform vec4 uTrees[64]; // x, z, canopy radius, canopy height
uniform int uTreeCount;
uniform vec4 uPools[4];
uniform float uDawn;

float saturate1(float x){ return clamp(x, 0.0, 1.0); }

// smooth 2D gradient noise (no lattice blockiness), roughly -0.7..0.7
vec2 ghash(vec2 p){ p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return -1.0 + 2.0 * fract(sin(p) * 43758.5453); }
float gnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(dot(ghash(i), f), dot(ghash(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
             mix(dot(ghash(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(ghash(i + 1.0), f - 1.0), u.x), u.y);
}

vec2 groundUV(vec2 xz){
  vec2 g = (xz / uWorldSize + 0.5) * (uGroundRes - 1.0);
  return (g + 0.5) / uGroundRes;
}

// Painted sky gradient (no clouds). Used for the dome AND as fog colour so the
// land melts into the sky.
vec3 skyGradient(vec3 dir){
  float y = dir.y;
  float sd = dot(dir, uSunDir);
  float toward = pow(saturate1(sd * 0.5 + 0.5), 2.2);
  vec3 horizon = mix(uSkyHorizon, uSkyHorizonSun, toward);
  // warm band hugs the horizon, thicker toward the sun
  float band = mix(0.1, 0.24, toward);
  vec3 col = mix(horizon, uSkyMid, smoothstep(0.0, band, y));
  col = mix(col, uSkyZenith, smoothstep(band * 0.6, 0.95, y));
  // broad warm halo around the sun
  float s = saturate1(sd);
  col = mix(col, uSunGlow, pow(s, 10.0) * 0.5);
  col += uSunGlow * pow(s, 60.0) * 0.3;
  // below horizon: horizon tone (sea reflects it)
  col = mix(col, horizon * 0.96, smoothstep(0.0, -0.08, y));
  return col;
}

// Soft toon ramp: 3 bands with smooth steps, coloured shadows.
vec3 toonLight(float ndl, float shade){
  float l = ndl * (1.0 - shade);
  vec3 c = mix(uLightShadowDeep, uLightShadow, smoothstep(-0.45, -0.1, l));
  c = mix(c, uLightMid, smoothstep(-0.02, 0.16, l));
  c = mix(c, uLightSun, smoothstep(0.28, 0.48, l));
  return c;
}

// Canopy light: hard pools of sun breaking through the mangrove canopy.
// Returns shade: 0 = in a light pool, 1 = deep shadow. Pools are stretched
// along the low dawn sun, with diagonal shafts and fine dapple.
float canopyLit(vec3 wp){
  vec2 sd = normalize(uSunDir.xz);
  vec2 p = wp.xz - sd * (wp.y / max(uSunDir.y, 0.2)); // project along the sun
  vec2 q = vec2(dot(p, sd), dot(p, vec2(-sd.y, sd.x)));
  float sway = sin(uTime * 0.35) * 0.6;
  // organic gaps in the canopy, stretched along the sun direction
  vec2 w = vec2(gnoise(q * 0.02 + 11.0), gnoise(q * 0.02 + 23.0)) * 9.0;
  vec2 qq = q + w;
  float big = gnoise(vec2(qq.x * 0.018, qq.y * 0.045) + vec2(0.0, sway * 0.01));
  float mid = gnoise(vec2(qq.x * 0.05, qq.y * 0.11) + 3.7);
  float fine = gnoise(p * 0.35 + vec2(uTime * 0.03, sway * 0.05));
  float n = big * 0.75 + mid * 0.3 + fine * 0.08;
  float thr = 0.13 - uDawn * 0.07;
  return smoothstep(thr, thr + 0.03, n);
}

// Shadow cast by the mangrove canopies (projected along the low sun), with
// ragged edges and dapple holes where light gets through.
float treeShadow(vec3 wp){
  float s = 0.0;
  vec2 sxz = uSunDir.xz / max(uSunDir.y, 0.2);
  float rag = gnoise(wp.xz * 0.12) * 0.8;
  for (int i = 0; i < 64; i++) {
    if (i >= uTreeCount) break;
    vec4 t = uTrees[i];
    vec2 q = wp.xz + sxz * (t.w - wp.y);
    float d = length(q - t.xy) / (t.z * 1.15);
    s = max(s, 1.0 - smoothstep(0.75, 1.0, d + rag * 0.45));
  }
  float holes = smoothstep(0.3, 0.36, gnoise(wp.xz * 0.42 + vec2(uTime * 0.02, 0.0)) + gnoise(wp.xz * 0.11 + 7.0) * 0.4);
  return s * (1.0 - holes * 0.9);
}
float forcedPools(vec3 wp){
  float f = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 pl = uPools[i];
    if (pl.w <= 0.0) continue;
    vec2 sd = normalize(uSunDir.xz);
    vec2 r = wp.xz - pl.xy;
    vec2 q = vec2(dot(r, sd) * 0.7, dot(r, vec2(-sd.y, sd.x)));
    float d = length(q) / pl.z + gnoise(wp.xz * 0.22) * 0.35 + gnoise(wp.xz * 0.7) * 0.08;
    f = max(f, (1.0 - smoothstep(0.85, 1.0, d)) * pl.w);
  }
  return f;
}
float groundLit(vec3 wp){
  return max(canopyLit(wp) * (1.0 - treeShadow(wp) * (1.0 - uDawn * 0.25)), forcedPools(wp));
}
float cloudShade(vec3 wp){
  return (1.0 - groundLit(wp)) * uCloudShadow;
}

vec3 applyFog(vec3 col, vec3 wp){
  vec3 d = wp - cameraPosition;
  float dist = length(d);
  vec3 dir = d / max(dist, 1e-4);
  // aerial perspective: layers get lighter + bluer as they recede
  float fd = max(dist - 110.0, 0.0);
  float aer = 1.0 - exp(-fd * uAerialDensity);
  col = mix(col, uAerial, aer * 0.55);
  // height fog: denser near the sea
  float hf = exp(-max(wp.y, 0.0) * uFogHeightFalloff);
  float fogA = 1.0 - exp(-fd * uFogDensity * (0.35 + 0.9 * hf));
  vec3 fogCol = skyGradient(normalize(vec3(dir.x, max(dir.y, 0.0) * 0.35 + 0.015, dir.z)));
  return mix(col, fogCol, saturate1(fogA));
}

// Wind at a ground point: ambient gusts rolling across the island plus the
// player's gust trail (RG = push direction * strength, B = turbulence).
void windAt(vec2 xz, float r1, float r2, vec2 facing, out vec2 bendDir, out float bendAmt){
  vec2 wd = uWindDir;
  float gustN = texture2D(tNoise, xz * 0.012 - wd * uTime * 0.045).r;
  float gustN2 = texture2D(tNoise, xz * 0.04 - wd * uTime * 0.11).g;
  float gust = smoothstep(0.3, 0.8, gustN) * 0.75 + gustN2 * 0.25;
  float sway = sin(uTime * 1.7 + r1 * 6.28 + dot(xz, wd) * 0.35) * 0.08;
  bendAmt = 0.18 + gust * 0.55 + sway + r2 * 0.12;
  bendDir = normalize(wd + facing * 0.35);

  vec2 tuv = (xz - uTrailCenter) / uTrailSize + 0.5;
  vec4 tr = texture2D(tTrail, tuv);
  float inside = step(0.0, tuv.x) * step(tuv.x, 1.0) * step(0.0, tuv.y) * step(tuv.y, 1.0);
  vec2 push = tr.xy * inside;
  float pushLen = length(push);
  if (pushLen > 0.001) {
    vec2 pd = push / pushLen;
    float pw = smoothstep(0.0, 1.0, pushLen);
    bendDir = normalize(mix(bendDir, pd, pw));
    bendAmt = mix(bendAmt, 1.35, pw) + tr.z * inside * 0.15 * sin(uTime * 14.0 + r1 * 30.0);
  }
  bendAmt = clamp(bendAmt, 0.0, 1.45);
}
`;
