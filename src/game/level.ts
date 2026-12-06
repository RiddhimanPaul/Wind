import * as THREE from 'three';
import { Route } from './route';
import { SPOTS } from '../world/layout';

type TigerState = 'hidden' | 'enter' | 'watch' | 'distracted' | 'leave' | 'gone' | 'endCross' | 'endLook' | 'endFade' | 'done';

const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);

/**
 * Level 1 director. The boat travels the route; each goal is a place where it
 * waits for the wind:
 *  1. a duckweed plug blocks the channel  -> clear it
 *  2. a mist bank hides the way home      -> blow it away
 *  3. a winding stretch with no poling    -> push the boat through
 *  4. a tiger in a light pool             -> rustle the far-side tree
 * then the boat reaches open water and the ending plays.
 */
export class Level {
  s = 0;
  speed = 0;
  plugCleared = 0;
  mist = 1;
  rustle = 0;
  rustleNow = 0;
  tiger: TigerState = 'hidden';
  tigerT = 0;
  tigerPos = new THREE.Vector3();
  tigerYaw = 0;
  headYaw = 0;
  headPitch = 0;
  tigerWalk = 0;
  tigerWalkAmt = 0;
  tigerOpacity = 0;
  ending = false;
  endT = 0;
  waitT = 0; // how long the boat has been held up (hints grow with it)
  poling = 1;
  mood = 0;
  readonly done = { plug: false, mist: false, winding: false, tiger: false };
  /** the boat waits for the player to press Begin */
  started = false;
  /** goals completed this frame (for success lines / chimes) */
  events: ('plug' | 'mist' | 'winding' | 'tiger' | 'home')[] = [];

  readonly sPlugStop: number;
  readonly sMistStop: number;
  readonly sWindA: number;
  readonly sWindB: number;
  readonly sTigerStop: number;
  readonly sEnd: number;
  private tmp = new THREE.Vector3();
  private tan = new THREE.Vector3();

  constructor(readonly route: Route) {
    this.sPlugStop = route.sAtZ(SPOTS.plug.z + SPOTS.plug.r + 4);
    this.sMistStop = route.sAtZ(SPOTS.mistBank.z + SPOTS.mistBank.r * 1.2);
    this.sWindA = route.sAtZ(SPOTS.windingFrom);
    this.sWindB = route.sAtZ(SPOTS.windingTo);
    this.sTigerStop = Math.max(route.sAtZ(SPOTS.tigerPool.z + 12), this.sWindB + 4);
    this.sEnd = route.sAtZ(SPOTS.openWater);
  }

  boatPos(out = new THREE.Vector3()) { return this.route.point(this.s, out); }

  /** what the player should do right now (for captions, rings and camera framing) */
  objective(): { id: number; text: string; x: number; z: number; r: number; progress: number; onBoat?: boolean; y?: number } | null {
    if (!this.started || this.ending) return null;
    const P = SPOTS.plug, M = SPOTS.mistBank, R = SPOTS.rustle;
    if (!this.done.plug && this.s >= this.sPlugStop - 14)
      return { id: 0, text: 'Duckweed chokes the channel. Blow it away so the boat can pass.', x: P.x, z: P.z, r: P.r, progress: this.plugCleared };
    if (!this.done.mist && this.s >= this.sMistStop - 14)
      return { id: 1, text: 'Thick mist hides the way home. Blow it away.', x: M.x, z: M.z, r: M.r * 0.75, progress: 1 - this.mist };
    if (!this.done.winding && this.s >= this.sWindA - 2) {
      const bp = this.boatPos();
      return { id: 2, text: 'Too twisty to pole. Blow on the boat to push it through the bends.', x: bp.x, z: bp.z, r: 4.2,
        progress: THREE.MathUtils.clamp((this.s - this.sWindA) / (this.sWindB - this.sWindA), 0, 1), onBoat: true };
    }
    if (this.tiger === 'enter' || this.tiger === 'watch')
      return { id: 3, text: 'A tiger watches from the light. Rustle the leaves across the water to draw it away.', x: R.x, z: R.z, r: 6.5, y: 9.5, progress: Math.min(1, this.rustle) };
    return null;
  }

  /** index of the next unfinished goal (for the progress pips) */
  get goalIndex() { return [this.done.plug, this.done.mist, this.done.winding, this.done.tiger].indexOf(false); }
  boatTangent(out = new THREE.Vector3()) { return this.route.tangent(this.s, out); }

  update(dt: number, gust: { pos: THREE.Vector2; vel: THREE.Vector2; strength: number }) {
    const g = gust.pos, gs = gust.strength;
    const near = (x: number, z: number, r: number) => Math.hypot(g.x - x, g.y - z) < r;

    // --- goal 1: plug ---
    const P = SPOTS.plug;
    if (!this.done.plug && gs > 0.2 && near(P.x, P.z, P.r + 2)) this.plugCleared += dt * gs * 0.22;
    if (!this.done.plug && this.plugCleared >= 1) { this.done.plug = true; this.events.push('plug'); }

    // --- goal 2: mist ---
    const M = SPOTS.mistBank;
    if (!this.done.mist && gs > 0.2 && near(M.x, M.z, M.r * 1.1)) this.mist -= dt * gs * 0.09;
    if (!this.done.mist && this.mist <= 0.05) { this.done.mist = true; this.events.push('mist'); }
    if (this.done.mist) this.mist = Math.max(0, this.mist - dt * 0.3);

    // --- boat ---
    this.route.tangent(this.s, this.tan);
    const bp = this.route.point(this.s, this.tmp);
    let target = this.started ? 1.8 : 0; // poling speed
    let held = false;
    const inWinding = this.s > this.sWindA && this.s < this.sWindB;
    if (inWinding) target = 0.0; // too twisty to pole: needs the wind
    if (!this.done.plug && this.s >= this.sPlugStop) { target = 0; held = true; }
    if (!this.done.mist && this.s >= this.sMistStop) { target = 0; held = true; }
    const tigerBlocks = this.tiger === 'enter' || this.tiger === 'watch' || this.tiger === 'distracted';
    if (tigerBlocks || (this.tiger === 'hidden' && this.s >= this.sTigerStop)) { target = 0; held = true; }
    if (this.ending) target = 1.4;
    // the gust pushes the boat along the channel when it blows over it
    // (in the bends, simply blowing on the boat pushes it along — no fiddly direction needed)
    let push = 0;
    const dBoat = Math.hypot(g.x - bp.x, g.y - bp.z);
    if (this.started && !held && gs > 0.1 && dBoat < (inWinding ? 8 : 6)) {
      const along = gust.vel.x * this.tan.x + gust.vel.y * this.tan.z;
      push = Math.max(0, Math.min(along * 0.3, 2)) * gs + (inWinding ? gs * 2.0 : 0);
    }
    target += push;
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * (target > this.speed ? 1.2 : 2.2)));
    this.s = Math.min(this.s + this.speed * dt, this.route.length - 1);
    if (!this.done.winding && this.s >= this.sWindB - 0.5) { this.done.winding = true; this.events.push('winding'); }
    this.waitT = (held || (inWinding && this.speed < 0.35)) ? this.waitT + dt : Math.max(0, this.waitT - dt * 2);
    this.poling = inWinding || held ? 0.15 : 1;

    // --- goal 4: tiger ---
    this.updateTiger(dt, gust, bp);

    // --- ending ---
    if (!this.ending && this.s >= this.sEnd) { this.ending = true; this.endT = 0; this.events.push('home'); }
    if (this.ending) this.endT += dt;
  }

  private updateTiger(dt: number, gust: { pos: THREE.Vector2; strength: number }, bp: THREE.Vector3) {
    const T = SPOTS.tigerPool, R = SPOTS.rustle;
    this.tigerT += dt;
    const face = (tx: number, tz: number) => Math.atan2(-(tz - this.tigerPos.z), tx - this.tigerPos.x);
    const walkTo = (tx: number, tz: number, speed: number) => {
      const dx = tx - this.tigerPos.x, dz = tz - this.tigerPos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.05) { this.tigerWalkAmt += (0 - this.tigerWalkAmt) * Math.min(1, dt * 4); return true; }
      const step = Math.min(d, speed * dt);
      this.tigerPos.x += (dx / d) * step; this.tigerPos.z += (dz / d) * step;
      const want = Math.atan2(-dz, dx);
      let diff = want - this.tigerYaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.tigerYaw += diff * Math.min(1, dt * 3);
      this.tigerWalkAmt += (1 - this.tigerWalkAmt) * Math.min(1, dt * 3);
      this.tigerWalk += dt * speed * 3.2;
      return d < 0.3;
    };
    const turnHead = (yaw: number, pitch: number, k = 2) => {
      this.headYaw += (THREE.MathUtils.clamp(yaw, -1.1, 1.1) - this.headYaw) * Math.min(1, dt * k);
      this.headPitch += (pitch - this.headPitch) * Math.min(1, dt * k);
    };
    const rel = (yaw: number) => Math.atan2(Math.sin(yaw - this.tigerYaw), Math.cos(yaw - this.tigerYaw));

    switch (this.tiger) {
      case 'hidden':
        if (this.s >= this.sTigerStop - 3) {
          this.tiger = 'enter'; this.tigerT = 0;
          this.tigerPos.set(T.x - 10, 0.5, T.z + 3); this.tigerYaw = 0; this.tigerOpacity = 0;
        }
        break;
      case 'enter':
        this.tigerOpacity = Math.min(1, this.tigerOpacity + dt * 0.6);
        if (walkTo(T.x + 1.0, T.z, 1.3)) { this.tiger = 'watch'; this.tigerT = 0; }
        turnHead(0, -0.1);
        break;
      case 'watch': {
        // stare at the boat; slowly turn the body toward it
        turnHead(rel(face(bp.x, bp.z)), -0.15, 1.5);
        this.tigerWalkAmt *= Math.exp(-dt * 3);
        const gNear = Math.hypot(gust.pos.x - R.x, gust.pos.y - R.z) < 8 && gust.strength > 0.25;
        this.rustleNow = gNear ? gust.strength : this.rustleNow * Math.exp(-dt * 3);
        if (gNear) this.rustle += dt * gust.strength * 0.55;
        this.waitT += dt;
        if (this.rustle >= 1) { this.tiger = 'distracted'; this.tigerT = 0; }
        break;
      }
      case 'distracted':
        this.rustleNow *= Math.exp(-dt * 2);
        turnHead(rel(face(R.x, R.z)), 0.05, 3);
        if (this.tigerT > 1.6) { this.tiger = 'leave'; this.tigerT = 0; this.done.tiger = true; this.events.push('tiger'); }
        break;
      case 'leave':
        // pads off along the bank, away from the channel, into deep shadow
        walkTo(T.x - 14, T.z - 9, 1.6);
        turnHead(0, 0);
        if (this.tigerT > 2.5) this.tigerOpacity = Math.max(0, this.tigerOpacity - dt * 0.45);
        if (this.tigerOpacity <= 0) { this.tiger = 'gone'; }
        break;
      case 'gone':
        if (this.ending && this.endT > 2) {
          const E = SPOTS.endPool;
          this.tiger = 'endCross'; this.tigerT = 0;
          this.tigerPos.set(E.x - 10, 0.5, E.z + 3); this.tigerYaw = 0; this.tigerOpacity = 0;
        }
        break;
      case 'endCross': {
        const E = SPOTS.endPool;
        this.tigerOpacity = Math.min(1, this.tigerOpacity + dt * 0.5);
        turnHead(0, 0);
        if (walkTo(E.x + 0.5, E.z - 0.5, 1.2)) { this.tiger = 'endLook'; this.tigerT = 0; }
        break;
      }
      case 'endLook':
        // stops in the light, looks up at us
        this.tigerWalkAmt *= Math.exp(-dt * 4);
        turnHead(0.25, 0.75, 1.2);
        if (this.tigerT > 3.2) { this.tiger = 'endFade'; this.tigerT = 0; }
        break;
      case 'endFade':
        walkTo(SPOTS.endPool.x - 6, SPOTS.endPool.z - 9, 1.2);
        turnHead(0, 0, 1);
        this.tigerOpacity = Math.max(0, this.tigerOpacity - dt * 0.35);
        if (this.tigerOpacity <= 0) this.tiger = 'done';
        break;
    }
    this.mood += ((this.tiger === 'enter' || this.tiger === 'watch' || this.tiger === 'distracted' ? 1 : 0) - this.mood) * Math.min(1, dt * 2);
    void smooth;
  }
}
