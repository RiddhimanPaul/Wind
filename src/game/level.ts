import * as THREE from 'three';
import { Route } from './route';
import { SPOTS } from '../world/layout';
import { mulberry32 } from '../gfx/noise';

type TigerState = 'hidden' | 'stalk' | 'crouch' | 'pounce' | 'retreat' | 'distracted' | 'leave' | 'gone' | 'endCross' | 'endLook' | 'endFade' | 'done';
type CrocState = 'lurk' | 'hunt' | 'bite' | 'dive';
export type Croc = { home: THREE.Vector2; pos: THREE.Vector2; yaw: number; state: CrocState; t: number; sink: number; s: number };
export type Firefly = { pos: THREE.Vector3; vel: THREE.Vector3; got: boolean; t: number; seed: number };
export type Snag = { x: number; z: number; r: number };
type Gust = { pos: THREE.Vector2; vel: THREE.Vector2; strength: number; radius: number; held: boolean; speed: number };
export type GameEvent = 'plug' | 'mist' | 'tiger' | 'home' | 'hit' | 'croc' | 'firefly' | 'respawn' | 'pounce' | 'crocDive' | 'checkpoint' | 'scatter';

const MAX_HULL = 3;

/**
 * Level 1: sail the boatman home. The boat is moved by the player's wind
 * (plus a gentle current). Banks and root snags damage it, crocodiles hunt
 * it, the tiger stalks the bank; duckweed and mist block the way.
 */
export class Level {
  // --- boat (sailing physics) ---
  readonly boat = new THREE.Vector2();
  readonly vel = new THREE.Vector2();
  heading = 0; // radians, 0 = +z
  s = 0; // progress along the route (m)
  hull = MAX_HULL;
  invuln = 0;
  shake = 0;
  respawnT = 0;
  checkpoint = 0;
  respawns = 0;
  poling = 0;
  mood = 0;
  started = false;
  time = 0;
  // --- obstacles ---
  plugCleared = 0;
  mist = 1;
  crocs: Croc[] = [];
  snags: Snag[] = [];
  fireflies: Firefly[] = [];
  collected = 0;
  // --- tiger ---
  tiger: TigerState = 'hidden';
  tigerT = 0;
  tigerPos = new THREE.Vector3();
  tigerYaw = 0;
  headYaw = 0;
  headPitch = 0;
  tigerWalk = 0;
  tigerWalkAmt = 0;
  tigerOpacity = 0;
  tigerJump = 0; // 0..1 pounce arc
  distractT = 0;
  rustle = 0; // gust build-up on the far-side tree
  rustleNow = 0;
  rustleCooldown = 0;
  // --- ending ---
  ending = false;
  endT = 0;
  readonly done = { plug: false, mist: false, tiger: false };
  events: GameEvent[] = [];

  readonly sPlug: number;
  readonly sMist: number;
  readonly sTigerA: number;
  readonly sTigerB: number;
  readonly sEnd: number;
  readonly checkpoints: number[];
  private bankX: (z: number) => number;
  private tan = new THREE.Vector3();
  private tmp = new THREE.Vector3();

  constructor(readonly route: Route, readonly heightAt: (x: number, z: number) => number) {
    this.sPlug = route.sAtZ(SPOTS.plug.z);
    this.sMist = route.sAtZ(SPOTS.mistBank.z);
    this.sTigerA = route.sAtZ(SPOTS.tigerPool.z + 14);
    this.sTigerB = route.sAtZ(SPOTS.tigerPool.z - 15);
    this.sEnd = route.sAtZ(SPOTS.openWater);
    this.checkpoints = [2, route.sAtZ(SPOTS.plug.z - 14), route.sAtZ(SPOTS.mistBank.z - 22), route.sAtZ(SPOTS.windingFrom - 4), this.sTigerB + 4];

    // west bank edge (where the tiger paces): scan west from the channel until the mud rises
    const cache = new Map<number, number>();
    this.bankX = (z: number) => {
      const k = Math.round(z);
      if (!cache.has(k)) {
        const x0 = route.point(route.sAtZ(k)).x;
        let x = x0 - 6;
        for (let xx = x0; xx > x0 - 30; xx -= 0.5) { if (heightAt(xx, k) > 0.4) { x = xx; break; } }
        cache.set(k, x - 1.0);
      }
      return cache.get(k)!;
    };
    const rnd = mulberry32(31);
    const off = (s: number, side: number) => {
      const p = route.point(s), t = route.tangent(s);
      return new THREE.Vector2(p.x - t.z * side, p.z + t.x * side);
    };
    // crocodiles lurking at the channel edges
    for (const [z, side] of [[34, 3.5], [10, -6], [-38, 3], [-84, -2.5]] as const) {
      const s = route.sAtZ(z), h = off(s, side);
      this.crocs.push({ home: h.clone(), pos: h.clone(), yaw: 0, state: 'lurk', t: 0, sink: 0, s });
    }
    // root snags: spiky clusters in the channel to steer around
    for (const [z, side] of [[86, 2.2], [76, -2.6], [44, -2.4], [22, 2.8], [-4, -3], [-14, 3.2], [-64, 2], [-74, -2.2], [-92, 2.4], [-138, -3]] as const) {
      const h = off(route.sAtZ(z), side);
      this.snags.push({ x: h.x, z: h.y, r: 1.3 + rnd() * 0.5 });
    }
    // fireflies: some on the route, some tucked into side creeks
    const ff: [number, number, number][] = [
      [110, 6, 0], [72, -7, 0], [36, -26, 1], [16, 5, 0], [0, 32, 1], [-20, -6, 0], [-50, -36, 1], [-70, 6, 0], [-96, -4, 0], [-140, 7, 0],
    ];
    for (const [z, a, creek] of ff) {
      const p = creek ? new THREE.Vector2(SPOTS.start.x * 0 + a, z) : off(route.sAtZ(z), a);
      this.fireflies.push({ pos: new THREE.Vector3(p.x, 1.6, p.y), vel: new THREE.Vector3(), got: false, t: 0, seed: rnd() * 10 });
    }
    this.placeAt(this.checkpoints[0]);
  }

  private placeAt(s: number) {
    const p = this.route.point(s), t = this.route.tangent(s);
    this.boat.set(p.x, p.z);
    this.vel.set(0, 0);
    this.heading = Math.atan2(t.x, t.z);
    this.s = s;
  }

  boatPos(out = new THREE.Vector3()) { return out.set(this.boat.x, 0, this.boat.y); }
  boatTangent(out = new THREE.Vector3()) { return out.set(Math.sin(this.heading), 0, Math.cos(this.heading)); }
  routeTangent(out = new THREE.Vector3()) { return this.route.tangent(this.s, out); }

  /** is the water deep enough for the boat at (x, z)? */
  private depthAt(x: number, z: number) { return -this.heightAt(x, z); }

  update(dt: number, gust: Gust) {
    if (this.started && !this.ending) this.time += dt;
    this.invuln = Math.max(0, this.invuln - dt);
    this.shake *= Math.exp(-dt * 6);
    const g = gust.pos, gs = gust.strength;
    const near = (x: number, z: number, r: number) => Math.hypot(g.x - x, g.y - z) < r;

    // --- duckweed plug & mist (cleared by blowing at them) ---
    const P = SPOTS.plug;
    if (!this.done.plug && gs > 0.2 && near(P.x, P.z, P.r + 2)) this.plugCleared += dt * gs * 0.3;
    if (!this.done.plug && this.plugCleared >= 1) { this.done.plug = true; this.events.push('plug'); }
    const M = SPOTS.mistBank;
    if (!this.done.mist && gs > 0.2 && near(M.x, M.z, M.r * 1.1)) this.mist -= dt * gs * 0.13;
    if (!this.done.mist && this.mist <= 0.05) { this.done.mist = true; this.events.push('mist'); }
    if (this.done.mist) this.mist = Math.max(0, this.mist - dt * 0.3);

    // --- respawn after the lantern goes out ---
    if (this.respawnT > 0) {
      this.respawnT -= dt;
      if (this.respawnT <= 0) {
        this.placeAt(this.checkpoints[this.checkpoint]);
        this.hull = MAX_HULL; this.invuln = 2; this.respawns++;
        for (const c of this.crocs) { c.pos.copy(c.home); c.state = 'lurk'; c.sink = 0; }
        if (this.tiger !== 'gone' && this.tiger !== 'hidden') { this.tiger = 'hidden'; this.tigerOpacity = 0; }
        this.events.push('respawn');
      }
      return;
    }

    this.sail(dt, gust);
    this.updateCrocs(dt, gust);
    this.updateFireflies(dt, gust);
    this.updateTiger(dt, gust);

    // checkpoints
    for (let i = this.checkpoints.length - 1; i > this.checkpoint; i--) {
      if (this.s >= this.checkpoints[i]) { this.checkpoint = i; this.events.push('checkpoint'); break; }
    }
    if (!this.ending && this.s >= this.sEnd) { this.ending = true; this.endT = 0; this.events.push('home'); }
    if (this.ending) this.endT += dt;
    this.mood += ((this.tiger === 'crouch' || this.tiger === 'pounce' ? 1 : 0) - this.mood) * Math.min(1, dt * 3);
  }

  // ------------------------------------------------------------------ sailing
  private sail(dt: number, gust: Gust) {
    const b = this.boat, v = this.vel;
    // progress along the route: nearest point, searched around the last one
    let best = this.s, bd = Infinity;
    for (let s = this.s - 12; s <= this.s + 12; s += 0.5) {
      if (s < 0 || s > this.route.length) continue;
      const p = this.route.point(s, this.tmp);
      const d = (p.x - b.x) ** 2 + (p.z - b.y) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    this.s = best;
    this.route.tangent(this.s, this.tan);

    if (this.started && !this.ending) {
      // point to sail: while the button is held, the wind carries the boat toward the cursor
      if (gust.held) {
        const dx = gust.pos.x - b.x, dz = gust.pos.y - b.y, d = Math.hypot(dx, dz);
        if (d > 0.8) {
          const want = Math.min(1.2 + d * 0.35, 4.0);
          const k = 1 - Math.exp(-dt * 1.4);
          v.x += ((dx / d) * want - v.x) * k;
          v.y += ((dz / d) * want - v.y) * k;
        }
      }
      // a gentle current toward open water
      v.x += this.tan.x * 0.3 * dt; v.y += this.tan.z * 0.3 * dt;
      // the boatman fends off the banks with his pole: a soft push away from land close ahead/abeam
      const fx0 = Math.sin(this.heading), fz0 = Math.cos(this.heading);
      for (const [ox, oz] of [[fx0 * 4, fz0 * 4], [fz0 * 2.4, -fx0 * 2.4], [-fz0 * 2.4, fx0 * 2.4], [fx0 * 2.5 + fz0 * 1.8, fz0 * 2.5 - fx0 * 1.8], [fx0 * 2.5 - fz0 * 1.8, fz0 * 2.5 + fx0 * 1.8]]) {
        if (this.heightAt(b.x + ox, b.y + oz) > -0.05) {
          const l = Math.hypot(ox, oz);
          v.x -= (ox / l) * 2.6 * dt; v.y -= (oz / l) * 2.6 * dt;
        }
      }
    }
    if (this.ending) { v.x += (this.tan.x * 1.6 - v.x) * dt; v.y += (this.tan.z * 1.6 - v.y) * dt; }
    // drag: duckweed is thick; clear water is quick
    const weedy = !this.done.plug && Math.hypot(b.x - SPOTS.plug.x, b.y - SPOTS.plug.z) < SPOTS.plug.r * 1.6 ? 1.8 : 0.55;
    v.multiplyScalar(Math.exp(-dt * weedy));
    const sp = v.length();
    if (sp > 4.0) v.multiplyScalar(4.0 / sp);
    b.addScaledVector(v, dt);
    if (sp > 0.15) {
      const want = Math.atan2(v.x, v.y);
      let diff = want - this.heading; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.heading += diff * Math.min(1, dt * 2.2);
    }
    this.poling = Math.min(1, sp / 2);

    // collisions: banks (shallows), root snags, the duckweed plug
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const probes: [number, number][] = [[0, 0], [fx * 2.6, fz * 2.6], [-fx * 2.6, -fz * 2.6], [fz * 1.0, -fx * 1.0], [-fz * 1.0, fx * 1.0]];
    for (const [ox, oz] of probes) {
      const px = b.x + ox, pz = b.y + oz;
      if (this.heightAt(px, pz) > 0.02) { // only land you can actually see
        // normal toward deeper water
        const e = 0.6;
        const nx = this.depthAt(px + e, pz) - this.depthAt(px - e, pz);
        const nz = this.depthAt(px, pz + e) - this.depthAt(px, pz - e);
        const nl = Math.hypot(nx, nz) || 1;
        this.bump(nx / nl, nz / nl, 0.08, 'bank', px, pz);
      }
    }
    for (const sn of this.snags) {
      for (const [ox, oz] of probes) {
        const dx = b.x + ox - sn.x, dz = b.y + oz - sn.z, d = Math.hypot(dx, dz);
        if (d < sn.r * 0.8) this.bump(dx / (d || 1), dz / (d || 1), sn.r * 0.8 - d, 'snag', b.x + ox, b.y + oz);
      }
    }
    if (!this.done.plug) {
      const dx = b.x - SPOTS.plug.x, dz = b.y - SPOTS.plug.z, d = Math.hypot(dx, dz);
      const wall = SPOTS.plug.r * 0.85;
      if (d < wall) { b.x += (dx / d) * (wall - d); b.y += (dz / d) * (wall - d); const vn = v.x * dx / d + v.y * dz / d; if (vn < 0) { this.contacts.push({ cause: 'plug', x: b.x, z: b.y, speed: -vn, t: this.time }); v.x -= vn * dx / d; v.y -= vn * dz / d; } }
    }
  }

  /** every contact, for debugging and impact effects */
  contacts: { cause: string; x: number; z: number; speed: number; t: number }[] = [];
  private bump(nx: number, nz: number, push: number, cause = 'bank', cx = 0, cz = 0) {
    const v = this.vel;
    this.boat.x += nx * push; this.boat.y += nz * push;
    const vn = v.x * nx + v.y * nz;
    if (vn < 0) {
      v.x -= 1.4 * vn * nx; v.y -= 1.4 * vn * nz;
      this.contacts.push({ cause, x: cx, z: cz, speed: -vn, t: this.time });
      if (-vn > 2.6) this.damage(1, { x: cx, z: cz });
      else v.multiplyScalar(0.92);
    }
  }

  /** last damaging impact (for the splash effect) */
  lastHit = { x: 0, z: 0, n: 0 };
  damage(n: number, at?: { x: number; z: number }) {
    if (this.invuln <= 0 && !this.ending && this.respawnT <= 0) { this.lastHit.x = at?.x ?? this.boat.x; this.lastHit.z = at?.z ?? this.boat.y; this.lastHit.n++; }
    if (this.invuln > 0 || this.ending || this.respawnT > 0) return;
    this.hull = Math.max(0, this.hull - n);
    this.invuln = 1.4;
    this.shake = 1;
    this.events.push('hit');
    if (this.hull <= 0) { this.respawnT = 2.2; this.vel.multiplyScalar(0.2); }
  }

  // --------------------------------------------------------------- crocodiles
  private updateCrocs(dt: number, gust: Gust) {
    for (const c of this.crocs) {
      c.t += dt;
      const toBoat = new THREE.Vector2(this.boat.x - c.pos.x, this.boat.y - c.pos.y);
      const db = toBoat.length();
      const gd = Math.hypot(gust.pos.x - c.pos.x, gust.pos.y - c.pos.y);
      // a quick swipe of wind across it (or a held blast) drives it under
      const blasted = gd < gust.radius + 3 && (gust.speed > 6 || (gust.held && gust.strength > 0.9));
      const face = (dx: number, dz: number, k: number) => {
        const want = Math.atan2(dx, dz);
        let diff = want - c.yaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        c.yaw += diff * Math.min(1, dt * k);
      };
      switch (c.state) {
        case 'lurk':
          c.sink += (0 - c.sink) * Math.min(1, dt * 2);
          face(toBoat.x, toBoat.y, 0.8);
          // only hunts once fully surfaced, so it is always visible when it comes for you
          if (this.started && db < 15 && c.sink < 0.1) { c.state = 'hunt'; c.t = 0; }
          break;
        case 'hunt': {
          c.sink += (0 - c.sink) * Math.min(1, dt * 6);
          face(toBoat.x, toBoat.y, 2.5);
          const sp = 2.3 + Math.min(c.t * 0.2, 1.2);
          c.pos.x += Math.sin(c.yaw) * sp * dt; c.pos.y += Math.cos(c.yaw) * sp * dt;
          if (this.depthAt(c.pos.x, c.pos.y) < 0.4) { c.pos.x -= Math.sin(c.yaw) * sp * dt; c.pos.y -= Math.cos(c.yaw) * sp * dt; }
          if (blasted) { c.state = 'dive'; c.t = 0; this.events.push('crocDive'); }
          else if (db < 2.6 && c.sink < 0.1) { c.state = 'bite'; c.t = 0; this.contacts.push({ cause: 'croc sink=' + c.sink.toFixed(2), x: c.pos.x, z: c.pos.y, speed: 9, t: this.time }); this.damage(1, { x: c.pos.x, z: c.pos.y }); this.events.push('croc'); }
          else if (db > 24) { c.state = 'dive'; c.t = 0; }
          break;
        }
        case 'bite':
          if (c.t > 0.6) { c.state = 'dive'; c.t = 0; }
          break;
        case 'dive': {
          // sink and slink back home, then surface again a while later
          c.sink += (1 - c.sink) * Math.min(1, dt * 3);
          const h = new THREE.Vector2(c.home.x - c.pos.x, c.home.y - c.pos.y);
          if (h.length() > 0.3) { face(h.x, h.y, 2); c.pos.addScaledVector(h.normalize(), 3 * dt); }
          if (c.t > 7 && db > 9) { c.state = 'lurk'; c.t = 0; }
          break;
        }
      }
    }
  }

  // ---------------------------------------------------------------- fireflies
  private updateFireflies(dt: number, gust: Gust) {
    const lx = this.boat.x, lz = this.boat.y;
    for (const f of this.fireflies) {
      if (f.got) { f.t += dt; continue; }
      // the gust carries them
      const d = Math.hypot(gust.pos.x - f.pos.x, gust.pos.y - f.pos.z);
      if (gust.strength > 0.1 && d < gust.radius + 3) {
        const k = (1 - d / (gust.radius + 3)) * gust.strength;
        const sp = gust.vel.length();
        const dir = sp > 0.3 ? gust.vel.clone().divideScalar(sp) : new THREE.Vector2(f.pos.x - gust.pos.x, f.pos.z - gust.pos.y).normalize();
        f.vel.x += dir.x * k * 9 * dt; f.vel.z += dir.y * k * 9 * dt;
      }
      // they wander back toward where they hover
      f.vel.multiplyScalar(Math.exp(-dt * 1.2));
      f.pos.addScaledVector(f.vel, dt);
      f.pos.y = 1.5 + Math.sin(this.time * 2 + f.seed) * 0.25;
      if (Math.hypot(f.pos.x - lx, f.pos.z - lz) < 2.6 && this.started) { f.got = true; f.t = 0; this.collected++; this.events.push('firefly'); }
    }
  }

  // -------------------------------------------------------------------- tiger
  private updateTiger(dt: number, gust: Gust) {
    const R = SPOTS.rustle;
    this.tigerT += dt;
    this.rustleCooldown = Math.max(0, this.rustleCooldown - dt);
    const walkTo = (tx: number, tz: number, speed: number) => {
      const dx = tx - this.tigerPos.x, dz = tz - this.tigerPos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.08) { this.tigerWalkAmt += (0 - this.tigerWalkAmt) * Math.min(1, dt * 4); return true; }
      const step = Math.min(d, speed * dt);
      this.tigerPos.x += (dx / d) * step; this.tigerPos.z += (dz / d) * step;
      const want = Math.atan2(-dz, dx);
      let diff = want - this.tigerYaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.tigerYaw += diff * Math.min(1, dt * 4);
      this.tigerWalkAmt += (Math.min(1, speed / 1.5) - this.tigerWalkAmt) * Math.min(1, dt * 3);
      this.tigerWalk += dt * speed * 3.0;
      return d < 0.3;
    };
    const face = (tx: number, tz: number) => Math.atan2(-(tz - this.tigerPos.z), tx - this.tigerPos.x);
    const turnHead = (yaw: number, pitch: number, k = 2) => {
      const rel = Math.atan2(Math.sin(yaw - this.tigerYaw), Math.cos(yaw - this.tigerYaw));
      this.headYaw += (THREE.MathUtils.clamp(rel, -1.1, 1.1) - this.headYaw) * Math.min(1, dt * k);
      this.headPitch += (pitch - this.headPitch) * Math.min(1, dt * k);
    };
    const inZone = this.s > this.sTigerA - 6 && this.s < this.sTigerB;
    const boat = this.boat;
    const dBoat = Math.hypot(boat.x - this.tigerPos.x, boat.y - this.tigerPos.z);

    // rustling the far-side tree distracts the tiger for a while
    const gNear = Math.hypot(gust.pos.x - R.x, gust.pos.y - R.z) < 8 && gust.strength > 0.3;
    this.rustleNow = gNear ? gust.strength : this.rustleNow * Math.exp(-dt * 3);
    const active = this.tiger === 'stalk' || this.tiger === 'crouch';
    if (active && gNear && this.rustleCooldown <= 0) {
      this.rustle += dt * gust.strength * 1.3;
      if (this.rustle >= 1) { this.tiger = 'distracted'; this.tigerT = 0; this.rustle = 0; this.rustleCooldown = 8; this.events.push('scatter'); }
    } else this.rustle = Math.max(0, this.rustle - dt * 0.4);

    switch (this.tiger) {
      case 'hidden':
        if (this.started && inZone) {
          this.tiger = 'stalk'; this.tigerT = 0;
          const z = SPOTS.tigerPool.z + 3;
          this.tigerPos.set(this.bankX(z) - 5, 0, z); this.tigerOpacity = 0;
        }
        break;
      case 'stalk': {
        // pace the bank level with the boat, a little ahead of it
        this.tigerOpacity = Math.min(1, this.tigerOpacity + dt * 0.8);
        const tz = THREE.MathUtils.clamp(boat.y - 5, SPOTS.tigerPool.z - 16, SPOTS.tigerPool.z + 5);
        walkTo(this.bankX(tz), tz, 4.2);
        turnHead(face(boat.x, boat.y), -0.1, 3);
        if (dBoat < 12 && this.tigerT > 1.2) { this.tiger = 'crouch'; this.tigerT = 0; }
        if (this.s > this.sTigerB) { this.tiger = 'leave'; this.tigerT = 0; this.done.tiger = true; this.events.push('tiger'); }
        break;
      }
      case 'crouch':
        // a warning: it sinks low and stares... then leaps if the boat is still close
        this.tigerWalkAmt *= Math.exp(-dt * 5);
        turnHead(face(boat.x, boat.y), -0.25, 4);
        if (this.tigerT > 1.0) {
          if (dBoat < 13) { this.tiger = 'pounce'; this.tigerT = 0; this.tigerJump = 0; this.events.push('pounce'); }
          else { this.tiger = 'stalk'; this.tigerT = 0; }
        }
        break;
      case 'pounce': {
        this.tigerJump = Math.min(1, this.tigerT / 0.7);
        const tx = boat.x, tz = boat.y;
        this.tigerPos.x += (tx - this.tigerPos.x) * Math.min(1, dt * 3.2);
        this.tigerPos.z += (tz - this.tigerPos.z) * Math.min(1, dt * 3.2);
        this.tigerYaw = face(tx, tz);
        if (this.tigerT > 0.5 && dBoat < 4.5) this.damage(2);
        if (this.tigerT > 0.8) { this.tiger = 'retreat'; this.tigerT = 0; this.tigerJump = 0; }
        break;
      }
      case 'retreat': {
        const z = this.tigerPos.z;
        if (walkTo(this.bankX(z) - 3, z, 3.2) || this.tigerT > 3) { this.tiger = 'stalk'; this.tigerT = 0; }
        break;
      }
      case 'distracted':
        // turns toward the rustling leaves and pads away along the bank for a while
        turnHead(face(R.x, R.z), 0.1, 3);
        walkTo(this.bankX(this.tigerPos.z) - 5, this.tigerPos.z + 1, 1.0);
        if (this.tigerT > 5.5) { this.tiger = 'stalk'; this.tigerT = 0; }
        if (this.s > this.sTigerB) { this.tiger = 'leave'; this.tigerT = 0; this.done.tiger = true; this.events.push('tiger'); }
        break;
      case 'leave':
        walkTo(this.tigerPos.x - 14, this.tigerPos.z + 6, 1.6);
        turnHead(face(boat.x, boat.y), 0, 1);
        if (this.tigerT > 2) this.tigerOpacity = Math.max(0, this.tigerOpacity - dt * 0.5);
        if (this.tigerOpacity <= 0) this.tiger = 'gone';
        break;
      case 'gone':
        if (this.ending && this.endT > 2) {
          const E = SPOTS.endPool;
          this.tiger = 'endCross'; this.tigerT = 0;
          this.tigerPos.set(E.x - 10, 0, E.z + 3); this.tigerYaw = 0; this.tigerOpacity = 0;
        }
        break;
      case 'endCross': {
        const E = SPOTS.endPool;
        this.tigerOpacity = Math.min(1, this.tigerOpacity + dt * 0.5);
        turnHead(this.tigerYaw, 0);
        if (walkTo(E.x + 0.5, E.z - 0.5, 1.2)) { this.tiger = 'endLook'; this.tigerT = 0; }
        break;
      }
      case 'endLook':
        this.tigerWalkAmt *= Math.exp(-dt * 4);
        turnHead(this.tigerYaw + 0.25, 0.75, 1.2);
        if (this.tigerT > 3.2) { this.tiger = 'endFade'; this.tigerT = 0; }
        break;
      case 'endFade':
        walkTo(SPOTS.endPool.x - 6, SPOTS.endPool.z - 9, 1.2);
        turnHead(this.tigerYaw, 0, 1);
        this.tigerOpacity = Math.max(0, this.tigerOpacity - dt * 0.35);
        if (this.tigerOpacity <= 0) this.tiger = 'done';
        break;
    }
  }

  // ----------------------------------------------------------------- guidance
  /** contextual instruction + ring target, most urgent first */
  objective(): { text: string; ring?: { x: number; z: number; r: number; y?: number; progress: number } } | null {
    if (!this.started || this.ending) return null;
    if (this.respawnT > 0) return { text: 'The lantern goes out... the boatman tries again.' };
    const hunting = this.crocs.find((c) => c.state === 'hunt');
    if (hunting) return { text: 'A crocodile! Swipe the wind across it to drive it under.', ring: { x: hunting.pos.x, z: hunting.pos.y, r: 3, progress: 0 } };
    if (this.tiger === 'crouch') return { text: 'It\'s going to pounce! Get away from the bank — or rustle the far tree.', ring: { x: SPOTS.rustle.x, z: SPOTS.rustle.z, r: 6.5, y: 9.5, progress: this.rustle } };
    if (this.tiger === 'stalk' || this.tiger === 'retreat')
      return { text: 'The tiger stalks the bank. Keep the boat to the far side; rustle the tree across the water to distract it.',
        ring: this.rustleCooldown <= 0 ? { x: SPOTS.rustle.x, z: SPOTS.rustle.z, r: 6.5, y: 9.5, progress: this.rustle } : undefined };
    if (this.tiger === 'distracted') return { text: 'It\'s distracted. Go, now!' };
    const P = SPOTS.plug, M = SPOTS.mistBank;
    if (!this.done.plug && this.s > this.sPlug - 26)
      return { text: 'Duckweed chokes the channel. Blow it away to open a path.', ring: { x: P.x, z: P.z, r: P.r, progress: this.plugCleared } };
    if (!this.done.mist && this.s > this.sMist - 30)
      return { text: 'Mist hides the banks. Blow it away before you sail into it.', ring: { x: M.x, z: M.z, r: M.r * 0.75, progress: 1 - this.mist } };
    if (this.hull === 1) return { text: 'One flame left. Careful.' };
    if (this.time < 14) return { text: 'Hold the mouse button where you want the boat to go. The wind will carry it there.' };
    return null;
  }
}
