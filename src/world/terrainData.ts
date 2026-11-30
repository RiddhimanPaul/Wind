import * as THREE from 'three';
import { fbm, smoothstep, lerp, clamp } from '../gfx/noise';
import { HILLS, ISLAND_RADIUS, SPOTS, WORLD_SIZE } from './layout';

/** Analytic island height (CPU). Sea level is 0. */
export function heightAt(x: number, z: number): number {
  // Wobbly coastline.
  const ang = Math.atan2(z, x);
  const coastN = fbm(Math.cos(ang) * 1.6 + 10, Math.sin(ang) * 1.6 + 10, 4, 3);
  const R = ISLAND_RADIUS * (0.86 + 0.32 * coastN);
  let r = Math.hypot(x, z);

  // Harbour cove: pull the coast inward in an elliptical bay.
  const hb = SPOTS.harbour;
  const dhx = x - hb.x, dhz = z - hb.z;
  const cove = Math.exp(-(dhx * dhx + dhz * dhz) / (2 * hb.r * hb.r));
  r += cove * 30;

  const land = 1 - smoothstep(R * 0.72, R * 1.02, r);
  // Base profile: plateau inland, gentle beach shelf, then drop to sea floor.
  let h = lerp(-9, 2.2, Math.pow(land, 0.7));
  // Beach shelf flattening near the shoreline.
  const shore = smoothstep(R * 0.98, R * 0.78, r);
  h = lerp(h, Math.max(h, 0.5 + 0.9 * shore), smoothstep(0.08, 0.35, land) * (1 - smoothstep(0.35, 0.6, land)));

  // Hills (smooth, rounded — like painted bumps).
  // domain-warp so hills are lumpy and leaning, not perfect domes
  const wx = x + (fbm(x * 0.02 + 3, z * 0.02, 3, 41) - 0.5) * 22;
  const wz = z + (fbm(x * 0.02, z * 0.02 + 7, 3, 43) - 0.5) * 22;
  for (const hl of HILLS) {
    const dx = wx - hl.x, dz = wz - hl.z;
    const d = Math.sqrt(dx * dx + dz * dz) / hl.r;
    h += hl.h * Math.pow(smoothstep(1.45, 0.0, d), 1.3) * land;
  }
  // Rolling meadow undulation.
  h += (fbm(x * 0.03, z * 0.03, 4, 7) - 0.5) * 3.2 * land;
  h += (fbm(x * 0.09, z * 0.09, 2, 9) - 0.5) * 0.6 * land;

  // Keep the bare field fairly flat.
  const bf = SPOTS.bareField;
  const fdist = Math.hypot(x - bf.x, z - bf.z) / bf.r;
  const flat = 1 - smoothstep(0.6, 1.3, fdist);
  h = lerp(h, 2.8 + (fbm(x * 0.05, z * 0.05, 2, 4) - 0.5) * 0.8, flat * 0.75);

  return h;
}

export type GroundData = {
  texture: THREE.DataTexture; // RGBA half float: height, nx, nz, grass density
  masks: THREE.DataTexture; // RGBA8: sand, rock, dryness, field
  res: number;
  heights: Float32Array;
};

/** Bilinear lookup into the baked height grid (matches the GPU). */
export function makeHeightSampler(heights: Float32Array, res: number) {
  return (x: number, z: number) => {
    const u = (x / WORLD_SIZE + 0.5) * (res - 1);
    const v = (z / WORLD_SIZE + 0.5) * (res - 1);
    const x0 = clamp(Math.floor(u), 0, res - 2), y0 = clamp(Math.floor(v), 0, res - 2);
    const fx = clamp(u - x0, 0, 1), fy = clamp(v - y0, 0, 1);
    const i = y0 * res + x0;
    const a = heights[i], b = heights[i + 1], c = heights[i + res], d = heights[i + res + 1];
    return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
  };
}

export function bakeGround(res = 512): GroundData {
  const heights = new Float32Array(res * res);
  const cell = WORLD_SIZE / (res - 1);
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const x = -WORLD_SIZE / 2 + i * cell;
      const z = -WORLD_SIZE / 2 + j * cell;
      heights[j * res + i] = heightAt(x, z);
    }
  }
  const half = new Uint16Array(res * res * 4);
  const masks = new Uint8Array(res * res * 4);
  const toH = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const idx = j * res + i;
      const hL = heights[j * res + Math.max(i - 1, 0)];
      const hR = heights[j * res + Math.min(i + 1, res - 1)];
      const hD = heights[Math.max(j - 1, 0) * res + i];
      const hU = heights[Math.min(j + 1, res - 1) * res + i];
      const n = new THREE.Vector3(hL - hR, 2 * cell, hD - hU).normalize();
      const h = heights[idx];
      const x = -WORLD_SIZE / 2 + i * cell;
      const z = -WORLD_SIZE / 2 + j * cell;

      const slope = 1 - n.y;
      const sand = 1 - smoothstep(0.9, 1.7, h + (fbm(x * 0.08, z * 0.08, 2, 5) - 0.5) * 0.8);
      const rock = smoothstep(0.1, 0.2, slope);
      const dp = SPOTS.dryPatch;
      const dry = 1 - smoothstep(0.55, 1.05, Math.hypot(x - dp.x, z - dp.z) / dp.r + (fbm(x * 0.1, z * 0.1, 3, 8) - 0.5) * 0.5);
      const bf = SPOTS.bareField;
      const field = 1 - smoothstep(0.7, 1.05, Math.hypot(x - bf.x, z - bf.z) / bf.r + (fbm(x * 0.1, z * 0.1, 3, 6) - 0.5) * 0.35);

      // Grass density: everywhere on land except beach and rock; patchy at the edges.
      const patch = fbm(x * 0.05, z * 0.05, 3, 21);
      let grass = (1 - sand) * (1 - rock) * smoothstep(0.2, 0.45, patch + 0.25);
      grass = clamp(grass, 0, 1);

      half[idx * 4 + 0] = toH(h);
      half[idx * 4 + 1] = toH(n.x);
      half[idx * 4 + 2] = toH(n.z);
      half[idx * 4 + 3] = toH(grass);
      masks[idx * 4 + 0] = Math.round(sand * 255);
      masks[idx * 4 + 1] = Math.round(rock * 255);
      masks[idx * 4 + 2] = Math.round(dry * 255);
      masks[idx * 4 + 3] = Math.round(field * 255);
    }
  }
  const texture = new THREE.DataTexture(half, res, res, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  const mtex = new THREE.DataTexture(masks, res, res, THREE.RGBAFormat);
  mtex.magFilter = mtex.minFilter = THREE.LinearFilter;
  mtex.needsUpdate = true;
  return { texture, masks: mtex, res, heights };
}
