import * as THREE from 'three';
import { mulberry32 } from '../gfx/noise';

export const MAX_FISH = 32;

type Fish = { x: number; z: number; a: number; speed: number; type: number; size: number; phase: number; fear: number; turn: number };

/**
 * A loose school of flat graphic fish under the surface. They wander the open
 * water, steer away from the shallows, and scatter when the gust passes over.
 * Positions are handed to the water shader as uniforms (drawn under the weed).
 */
export class FishSchool {
  private fish: Fish[] = [];
  private rnd = mulberry32(555);
  constructor(private depthAt: (x: number, z: number) => number, count = MAX_FISH) {
    for (let i = 0; i < count; i++) {
      this.fish.push({
        x: 0, z: 0, a: this.rnd() * Math.PI * 2, speed: 0.8 + this.rnd() * 0.8,
        type: this.rnd() < 0.55 ? 0 : 1, size: 0.55 + this.rnd() * 0.45, phase: this.rnd() * 10, fear: 0,
        turn: (this.rnd() - 0.5) * 0.6,
      });
    }
    this.placed = false;
  }
  private placed: boolean;

  private spawn(f: Fish, cx: number, cz: number, r: number) {
    for (let k = 0; k < 40; k++) {
      const a = this.rnd() * Math.PI * 2, d = 4 + Math.sqrt(this.rnd()) * r;
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      if (this.depthAt(x, z) > 0.7) { f.x = x; f.z = z; return; }
    }
    f.x = cx; f.z = cz;
  }

  update(dt: number, t: number, focus: THREE.Vector2, gust: THREE.Vector2, gustStrength: number, gustRadius: number) {
    if (!this.placed) { for (const f of this.fish) this.spawn(f, focus.x, focus.y, 30); this.placed = true; }
    for (const f of this.fish) {
      // drift too far from the view: quietly respawn nearby
      if (Math.hypot(f.x - focus.x, f.z - focus.y) > 48) this.spawn(f, focus.x, focus.y, 32);
      // wander
      f.turn += (this.rnd() - 0.5) * dt * 1.5;
      f.turn *= Math.exp(-dt * 0.5);
      f.a += f.turn * dt;
      // flee the gust
      const dx = f.x - gust.x, dz = f.z - gust.y;
      const d = Math.hypot(dx, dz);
      if (gustStrength > 0.15 && d < gustRadius + 6) {
        f.fear = Math.min(1, f.fear + dt * 6 * gustStrength);
        const away = Math.atan2(dz, dx);
        let diff = away - f.a;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        f.a += diff * Math.min(1, dt * 8);
      }
      f.fear *= Math.exp(-dt * 0.8);
      // steer away from shallows / banks
      const look = 2.5;
      const lx = f.x + Math.cos(f.a) * look, lz = f.z + Math.sin(f.a) * look;
      if (this.depthAt(lx, lz) < 0.6) f.a += (f.turn >= 0 ? 1 : -1) * dt * 3.5;
      const v = f.speed * (1 + f.fear * 5);
      const nx = f.x + Math.cos(f.a) * v * dt, nz = f.z + Math.sin(f.a) * v * dt;
      if (this.depthAt(nx, nz) > 0.35) { f.x = nx; f.z = nz; } else f.a += Math.PI * dt * 2;
      f.phase += dt * (3 + f.fear * 12) * (0.8 + f.speed * 0.3);
    }
    void t;
  }

  write(a: THREE.Vector4[], b: THREE.Vector4[]) {
    this.fish.forEach((f, i) => {
      a[i].set(f.x, f.z, f.a, f.size);
      b[i].set(f.type, f.phase, f.fear, 1);
    });
    return this.fish.length;
  }
}
