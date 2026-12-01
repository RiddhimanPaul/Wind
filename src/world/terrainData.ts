import * as THREE from 'three';
import { fbm, smoothstep, lerp, clamp } from '../gfx/noise';
import { CHANNEL, CHANNEL_WIDTH, CREEKS, LAGOONS, WORLD_SIZE } from './layout';

function distToPolyline(x: number, z: number, pts: [number, number][]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/** Signed distance-ish: negative inside water channels, positive on the banks. */
export function waterDistance(x: number, z: number) {
  const wx = x + (fbm(x * 0.03, z * 0.03, 3, 61) - 0.5) * 10;
  const wz = z + (fbm(x * 0.03 + 5, z * 0.03, 3, 67) - 0.5) * 10;
  let d = distToPolyline(wx, wz, CHANNEL) - CHANNEL_WIDTH * (0.8 + 0.5 * fbm(x * 0.02, z * 0.02, 2, 71));
  for (const c of CREEKS) d = Math.min(d, distToPolyline(wx, wz, c) - 4.5);
  for (const l of LAGOONS) d = Math.min(d, Math.hypot(wx - l.x, wz - l.z) - l.r);
  // scattered flooded pockets in the forest floor
  const pocket = (fbm(x * 0.045, z * 0.045, 3, 81) - 0.62) * -60;
  return Math.min(d, pocket + 6);
}

/** Ground height (CPU). Water surface is 0; mud banks rise ~1 m above it. */
export function heightAt(x: number, z: number): number {
  const d = waterDistance(x, z);
  let h = lerp(-1.6, 0.9, smoothstep(-5, 9, d + (fbm(x * 0.08, z * 0.08, 2, 5) - 0.5) * 4));
  h += (fbm(x * 0.05, z * 0.05, 3, 7) - 0.5) * 0.7 * smoothstep(0, 8, d);
  // the far north opens into the estuary
  return lerp(h, -3, smoothstep(-130, -175, z));
}

export type GroundData = {
  texture: THREE.DataTexture; // RGBA half float: height, nx, nz, grass density
  masks: THREE.DataTexture; // RGBA8: mud, -, -, -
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
  for (let j = 0; j < res; j++)
    for (let i = 0; i < res; i++)
      heights[j * res + i] = heightAt(-WORLD_SIZE / 2 + i * cell, -WORLD_SIZE / 2 + j * cell);

  const half = new Uint16Array(res * res * 4);
  const masks = new Uint8Array(res * res * 4);
  const toH = THREE.DataUtils.toHalfFloat;
  const n = new THREE.Vector3();
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const idx = j * res + i;
      const hL = heights[j * res + Math.max(i - 1, 0)];
      const hR = heights[j * res + Math.min(i + 1, res - 1)];
      const hD = heights[Math.max(j - 1, 0) * res + i];
      const hU = heights[Math.min(j + 1, res - 1) * res + i];
      n.set(hL - hR, 2 * cell, hD - hU).normalize();
      const h = heights[idx];
      const x = -WORLD_SIZE / 2 + i * cell;
      const z = -WORLD_SIZE / 2 + j * cell;
      const mud = 1 - smoothstep(0.25, 0.65, h + (fbm(x * 0.1, z * 0.1, 2, 5) - 0.5) * 0.3);
      const patch = fbm(x * 0.06, z * 0.06, 3, 21);
      const grass = clamp(smoothstep(0.35, 0.6, h) * smoothstep(0.35, 0.55, patch), 0, 1);
      half[idx * 4 + 0] = toH(h);
      half[idx * 4 + 1] = toH(n.x);
      half[idx * 4 + 2] = toH(n.z);
      half[idx * 4 + 3] = toH(grass);
      masks[idx * 4 + 0] = Math.round(mud * 255);
    }
  }
  const texture = new THREE.DataTexture(half, res, res, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const mtex = new THREE.DataTexture(masks, res, res, THREE.RGBAFormat);
  mtex.magFilter = mtex.minFilter = THREE.LinearFilter;
  mtex.needsUpdate = true;
  return { texture, masks: mtex, res, heights };
}
