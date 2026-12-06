import * as THREE from 'three';

/**
 * The player's gust. The cursor is projected onto the water plane; moving it
 * drags a gentle gust, holding the button makes a strong one.
 */
export class Gust {
  readonly pos = new THREE.Vector2();
  readonly prev = new THREE.Vector2();
  readonly vel = new THREE.Vector2();
  strength = 0;
  holding = false;
  /** button held this frame (pointer or script) */
  held = false;
  /** cursor speed (m/s) */
  speed = 0;
  private ndc = new THREE.Vector2();
  private hasPointer = false;
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private hit = new THREE.Vector3();
  private placed = false;
  /** scripted path for demos / screenshots: returns [x, z, holding] */
  script: ((t: number) => [number, number, boolean]) | null = null;

  constructor(dom: HTMLElement) {
    const setNdc = (e: PointerEvent) => {
      const r = dom.getBoundingClientRect();
      this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.hasPointer = true;
    };
    dom.addEventListener('pointermove', setNdc);
    dom.addEventListener('pointerdown', (e) => { setNdc(e); this.holding = true; dom.setPointerCapture(e.pointerId); });
    const up = () => { this.holding = false; };
    dom.addEventListener('pointerup', up);
    dom.addEventListener('pointercancel', up);
    dom.addEventListener('pointerleave', () => { this.hasPointer = false; this.holding = false; });
    window.addEventListener('blur', up);
  }

  update(dt: number, t: number, camera: THREE.Camera, focus: THREE.Vector2) {
    let tx = focus.x, tz = focus.y, hold = this.holding, active = false;
    if (this.script) {
      [tx, tz, hold] = this.script(t);
      active = true;
    } else if (this.hasPointer) {
      this.ray.setFromCamera(this.ndc, camera);
      if (this.ray.ray.intersectPlane(this.plane, this.hit)) { tx = this.hit.x; tz = this.hit.z; active = true; }
    }
    if (!this.placed) { this.pos.set(tx, tz); this.placed = true; }
    this.prev.copy(this.pos);
    const k = 1 - Math.exp(-dt * 12);
    this.pos.x += (tx - this.pos.x) * k;
    this.pos.y += (tz - this.pos.y) * k;
    const vx = (this.pos.x - this.prev.x) / Math.max(dt, 1e-3);
    const vz = (this.pos.y - this.prev.y) / Math.max(dt, 1e-3);
    const kv = 1 - Math.exp(-dt * 8);
    this.vel.x += (vx - this.vel.x) * kv;
    this.vel.y += (vz - this.vel.y) * kv;
    const speed = this.vel.length();
    this.held = hold && active;
    this.speed = speed;
    const moving = THREE.MathUtils.smoothstep(speed, 0.6, 7);
    const target = !active ? 0 : hold ? 1.5 : 0.75 * moving;
    this.strength += (target - this.strength) * (1 - Math.exp(-dt * (target > this.strength ? 6 : 3)));
  }

  get radius() { return 1.4 + this.strength * 1.7; }
}
