import * as THREE from 'three';
import { CHANNEL } from '../world/layout';

/** The boat's route: a smooth curve along the channel centreline. */
export class Route {
  readonly curve: THREE.CatmullRomCurve3;
  readonly length: number;
  constructor() {
    this.curve = new THREE.CatmullRomCurve3(CHANNEL.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    this.curve.arcLengthDivisions = 2000;
    this.length = this.curve.getLength();
  }
  /** position at arc length s (metres) */
  point(s: number, out = new THREE.Vector3()) {
    return this.curve.getPointAt(THREE.MathUtils.clamp(s / this.length, 0, 1), out);
  }
  tangent(s: number, out = new THREE.Vector3()) {
    return this.curve.getTangentAt(THREE.MathUtils.clamp(s / this.length, 0, 1), out);
  }
  /** arc length where the route first reaches world z (route runs south -> north) */
  sAtZ(z: number) {
    const n = 2000;
    for (let i = 0; i <= n; i++) {
      const p = this.curve.getPointAt(i / n);
      if (p.z <= z) return (i / n) * this.length;
    }
    return this.length;
  }
}
