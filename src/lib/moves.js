// Moving furniture: the user's own layout on top of the spec. A move is { x, y, r }: an offset in cm on the plan
// and a turn in degrees about the object's own centre (the centre of its original bounds). The spec itself is
// never changed; moves are stored per option in localStorage and can be reset.
import * as THREE from 'three';
import { Batch } from './geometry.js';
import { CM, norm } from './plan.js';

// Built-in and plumbed items stay where the plan puts them.
const FIXED = /^floor:|^Kitchen_|Upper_Cabinets|Tall_Units|Return_Counter|Toilet|Vanity|Basin|Shower|Washer|Dryer_Stacked|^Curtain_/;
export const isMovable = (id) => !!id && !FIXED.test(id);
export const isMoved = (mv) => !!mv && (Math.abs(mv.x) > 0.5 || Math.abs(mv.y) > 0.5 || Math.abs(mv.r % 360) > 0.1);

// Rigid transform (world space) for a move of an object whose original centre is (cx, cz) in metres.
export function moveMatrix(cx, cz, mv, out = new THREE.Matrix4()) {
  const r = THREE.MathUtils.degToRad(-(mv.r ?? 0)); // positive r = clockwise on the plan, seen from above
  const t1 = new THREE.Matrix4().makeTranslation(-cx, 0, -cz);
  const rot = new THREE.Matrix4().makeRotationY(r);
  const t2 = new THREE.Matrix4().makeTranslation(cx + (mv.x ?? 0) * CM, 0, cz + (mv.y ?? 0) * CM);
  return out.copy(t2).multiply(rot).multiply(t1);
}

// Original centre (metres, world x/z) of every tag of a batch.
export function centres(batch) {
  const box = new THREE.Box3(), c = new THREE.Vector3(), out = {};
  for (const t of batch.tags) if (t != null) { batch.bounds(t, box); if (!box.isEmpty()) { box.getCenter(c); out[t] = [c.x, c.z]; } }
  return out;
}

// A batch with the moved objects' pieces transformed (unmoved pieces are shared with the base batch).
export function moveBatch(base, moves, ctr) {
  const live = Object.entries(moves ?? {}).filter(([t, mv]) => ctr[t] && isMovable(t) && isMoved(mv));
  if (!live.length) return base;
  const M = Object.fromEntries(live.map(([t, mv]) => [t, moveMatrix(ctr[t][0], ctr[t][1], mv)]));
  const out = new Batch();
  out.tags = base.tags; out.tagIdx = base.tagIdx;
  out.items = base.items.map((it) => (M[it.tag] ? { ...it, geom: it.geom.clone().applyMatrix4(M[it.tag]), own: true } : it));
  out.disposeOwn = () => out.items.forEach((it) => it.own && it.geom.dispose());
  return out;
}

// The spec with moved furniture footprints (axis-aligned bounds of each moved part), for walking collisions and
// dimensions. Round parts keep their radius.
export function moveSpec(S, moves, ctr) {
  const live = Object.entries(moves ?? {}).filter(([t, mv]) => ctr[t] && isMovable(t) && isMoved(mv));
  if (!live.length) return S;
  const M = Object.fromEntries(live.map(([t, mv]) => [t, moveMatrix(ctr[t][0], ctr[t][1], mv)]));
  const v = new THREE.Vector3();
  const pt = (m, x, y) => { v.set(x * CM, 0, y * CM).applyMatrix4(m); return [v.x / CM, v.z / CM]; };
  const furn = S.furn.map((f) => {
    const m = M[f[1]];
    if (!m) return f;
    const parts = f[2].map((p) => {
      if (p[0] === 'c') { const [x, y] = pt(m, p[1], p[2]); return ['c', x, y, ...p.slice(3)]; }
      const [a, b, c, d] = norm(p.slice(0, 4));
      const P = [pt(m, a, b), pt(m, c, b), pt(m, c, d), pt(m, a, d)];
      const xs = P.map((q) => q[0]), ys = P.map((q) => q[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), ...p.slice(4)];
    });
    return [f[0], f[1], parts, ...f.slice(3)];
  });
  return { ...S, furn };
}
