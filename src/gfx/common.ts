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

export type Shared = ReturnType<typeof createShared>;

export function createShared(noise: THREE.Texture, ground: THREE.Texture, masks: THREE.Texture, groundRes: number, trail: THREE.Texture) {
  const sunDir = new THREE.Vector3(0.55, 0.5, -0.67).normalize();
  return {
    uTime: { value: 0 },
    uSunDir: { value: sunDir },
    uSkyZenith: { value: c(PALETTE.skyZenith) },
    uSkyMid: { value: c(PALETTE.skyMid) },
    uSkyHorizon: { value: c(PALETTE.skyHorizon) },
    uSkyHorizonSun: { value: c(PALETTE.skyHorizonSun) },
    uSunGlow: { value: c(PALETTE.sunGlow) },
    uAerial: { value: c(PALETTE.aerial) },
    uLightSun: { value: c(PALETTE.lightSun).multiplyScalar(1.45) },
    uLightMid: { value: c(PALETTE.lightMid) },
    uLightShadow: { value: c(PALETTE.lightShadow) },
    uLightShadowDeep: { value: c(PALETTE.lightShadowDeep) },
    uFogDensity: { value: 0.0025 },
    uFogHeightFalloff: { value: 0.12 },
    uAerialDensity: { value: 0.004 },
    uCloudShadow: { value: 1.0 },
    uMistClear: { value: 0 },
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

float saturate1(float x){ return clamp(x, 0.0, 1.0); }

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
  float sway = sin(uTime * 0.35) * 0.4;
  float big = texture2D(tNoise, vec2(q.x * 0.006, q.y * 0.016) + vec2(0.13, sway * 0.004)).r;
  float mid = texture2D(tNoise, vec2(q.x * 0.02, q.y * 0.05) + 0.37).g;
  float fine = texture2D(tNoise, p * 0.16 + vec2(uTime * 0.004, sway * 0.01)).b;
  float shaft = texture2D(tNoise, vec2(q.y * 0.03, 0.5)).a; // long diagonal bands
  float n = big * 0.55 + mid * 0.3 + fine * 0.15 + smoothstep(0.55, 0.7, shaft) * 0.12;
  return smoothstep(0.57, 0.6, n);
}
float cloudShade(vec3 wp){
  return (1.0 - canopyLit(wp)) * uCloudShadow;
}

vec3 applyFog(vec3 col, vec3 wp){
  vec3 d = wp - cameraPosition;
  float dist = length(d);
  vec3 dir = d / max(dist, 1e-4);
  // aerial perspective: layers get lighter + bluer as they recede
  float aer = 1.0 - exp(-dist * uAerialDensity);
  col = mix(col, uAerial, aer * 0.55);
  // height fog: denser near the sea
  float hf = exp(-max(wp.y, 0.0) * uFogHeightFalloff);
  float fogA = 1.0 - exp(-dist * uFogDensity * (0.35 + 0.9 * hf));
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
