import * as THREE from 'three';

/** A control section of a loft: centre, vertical + lateral half-size, and extra per-ring data. */
export type Section = { p: THREE.Vector3; ry: number; rz: number; data?: number[] };

const catmull = (a: number, b: number, c: number, d: number, t: number) => {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
};

/**
 * Sweep superellipse cross-sections along a smoothed spine.
 * - `ref` is the vector the "side" axis is derived from (up for bodies, +x for legs).
 * - `attrib(t, sn, cs, ring)` returns extra per-vertex attribute values.
 */
export function loft(ctrl: Section[], opts: {
  rings?: number; radial?: number; exp?: number; ref?: THREE.Vector3;
  attrib?: (t: number, sn: number, cs: number, p: THREE.Vector3) => Record<string, number[]>;
}) {
  const rings = opts.rings ?? 40, radial = opts.radial ?? 18, e = opts.exp ?? 0.85;
  const ref = opts.ref ?? new THREE.Vector3(0, 1, 0);
  const n = ctrl.length;
  const sample = (t: number) => {
    const f = t * (n - 1);
    const i = Math.min(Math.floor(f), n - 2), u = f - i;
    const g = (k: number) => ctrl[Math.max(0, Math.min(n - 1, k))];
    const a = g(i - 1), b = g(i), c = g(i + 1), d = g(i + 2);
    return {
      p: new THREE.Vector3(catmull(a.p.x, b.p.x, c.p.x, d.p.x, u), catmull(a.p.y, b.p.y, c.p.y, d.p.y, u), catmull(a.p.z, b.p.z, c.p.z, d.p.z, u)),
      ry: Math.max(0.001, catmull(a.ry, b.ry, c.ry, d.ry, u)),
      rz: Math.max(0.001, catmull(a.rz, b.rz, c.rz, d.rz, u)),
    };
  };
  const pos: number[] = [], idx: number[] = [];
  const extra: Record<string, number[]> = {};
  const samples = Array.from({ length: rings + 1 }, (_, i) => sample(i / rings));
  for (let i = 0; i <= rings; i++) {
    const s = samples[i];
    const prev = samples[Math.max(0, i - 1)].p, next = samples[Math.min(rings, i + 1)].p;
    const T = next.clone().sub(prev).normalize();
    let B = new THREE.Vector3().crossVectors(T, ref);
    if (B.lengthSq() < 1e-6) B = new THREE.Vector3(0, 0, 1);
    B.normalize();
    const N = new THREE.Vector3().crossVectors(B, T).normalize();
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const c = Math.cos(a), sn = Math.sin(a);
      const cs = Math.sign(c) * Math.pow(Math.abs(c), e), ss = Math.sign(sn) * Math.pow(Math.abs(sn), e);
      const p = s.p.clone().addScaledVector(B, s.rz * cs).addScaledVector(N, s.ry * ss);
      pos.push(p.x, p.y, p.z);
      if (opts.attrib) {
        const at = opts.attrib(i / rings, ss, cs, p);
        for (const k in at) (extra[k] ??= []).push(...at[k]);
      }
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + radial + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  for (const k in extra) {
    const size = extra[k].length / (pos.length / 3);
    g.setAttribute(k, new THREE.Float32BufferAttribute(extra[k], size));
  }
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
