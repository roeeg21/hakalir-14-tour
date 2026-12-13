import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CM, FLOOR_Y, norm } from './plan.js';

// Box whose UVs are in metres (so tiled PBR textures keep real-world scale), positioned in world space.
export function worldBox(x1, y1, x2, y2, z1, z2, base = FLOOR_Y) {
  const [a, b, c, d] = norm([x1, y1, x2, y2]);
  const w = Math.max((c - a) * CM, 0.001), dep = Math.max((d - b) * CM, 0.001), h = Math.max((z2 - z1) * CM, 0.001);
  const g = new THREE.BoxGeometry(w, h, dep);
  const uv = g.attributes.uv;
  // Face order: +x, -x, +y, -y, +z, -z (4 verts each)
  const dims = [[dep, h], [dep, h], [w, dep], [w, dep], [w, h], [w, h]];
  const ox = a * CM, oz = b * CM, oy = z1 * CM;
  const offs = [[oz, oy], [oz, oy], [ox, oz], [ox, oz], [ox, oy], [ox, oy]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) {
    const k = f * 4 + i;
    uv.setXY(k, uv.getX(k) * dims[f][0] + offs[f][0], uv.getY(k) * dims[f][1] + offs[f][1]);
  }
  g.translate(((a + c) / 2) * CM, base + ((z1 + z2) / 2) * CM, ((b + d) / 2) * CM);
  return g;
}

export function worldCylinder(cx, cy, r, z1, z2, base = FLOOR_Y, seg = 32) {
  const h = Math.max((z2 - z1) * CM, 0.001);
  const g = new THREE.CylinderGeometry(r * CM, r * CM, h, seg);
  const uv = g.attributes.uv;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 2 * Math.PI * r * CM, uv.getY(k) * h);
  g.translate(cx * CM, base + ((z1 + z2) / 2) * CM, cy * CM);
  return g;
}

// Bucket of geometries per material name -> merged meshes (one draw call per material).
// Each piece can carry a tag (the object it belongs to, e.g. 'EnSuite_Toilet' or 'floor:Living'). The tag index is
// stored per vertex ('oid'), so a click on a merged mesh can be traced back to its object, and merged(keyOf) can give
// one object its own material by putting its pieces in their own bucket.
export class Batch {
  constructor() { this.items = []; this.tags = []; this.tagIdx = new Map(); }
  tagId(tag) {
    if (tag == null) return -1;
    if (!this.tagIdx.has(tag)) { this.tagIdx.set(tag, this.tags.length); this.tags.push(tag); }
    return this.tagIdx.get(tag);
  }
  add(mat, geom, tag) {
    const g = geom.index ? geom.toNonIndexed() : geom;
    if (g !== geom) geom.dispose();
    g.setAttribute('oid', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(this.tagId(tag)), 1));
    this.items.push({ mat, tag, geom: g });
  }
  // Materials used by each tag: { tag: [mat, ...] }
  slots() {
    const out = {};
    for (const { mat, tag } of this.items) if (tag != null) { (out[tag] ??= []); if (!out[tag].includes(mat)) out[tag].push(mat); }
    return out;
  }
  // World-space bounds of one tag.
  bounds(tag, box = new THREE.Box3()) {
    box.makeEmpty();
    for (const it of this.items) if (it.tag === tag) { it.geom.computeBoundingBox(); box.union(it.geom.boundingBox); }
    return box;
  }
  // keyOf(mat, tag) -> bucket key (default: one bucket per material). keep: keep the pieces for later re-merging.
  merged(keyOf = (mat) => mat, keep = false) {
    const buckets = new Map();
    for (const it of this.items) {
      const key = keyOf(it.mat, it.tag);
      if (key === null) continue; // left out (hidden object)
      if (!buckets.has(key)) buckets.set(key, { mat: it.mat, key, list: [] });
      buckets.get(key).list.push(it.geom);
    }
    const out = [];
    for (const { mat, key, list } of buckets.values()) {
      const g = mergeGeometries(list, false);
      if (!keep) list.forEach((x) => x.dispose());
      g.computeBoundingSphere();
      out.push({ mat, key, geometry: g });
    }
    if (!keep) this.items = [];
    return out;
  }
  dispose() { this.items.forEach((it) => it.geom.dispose()); this.items = []; }
}

// Extruded footprint (plan cm polygon) from y0 to y1 (metres).
export function extrudeFootprint(pts, y0, y1) {
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x * CM, -y * CM)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  // planar UVs in metres for walls: ExtrudeGeometry's default world-generator is already metric for caps;
  return g;
}

// Ribbon along a polyline (plan cm) of given width (m) at height y.
export function ribbon(pts, width, y) {
  const pos = [], uvs = [], idx = [];
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = new THREE.Vector2(pts[i][0] * CM, pts[i][1] * CM);
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
    const dir = new THREE.Vector2((next[0] - prev[0]) * CM, (next[1] - prev[1]) * CM).normalize();
    const n = new THREE.Vector2(-dir.y, dir.x).multiplyScalar(width / 2);
    if (i > 0) acc += p.distanceTo(new THREE.Vector2(pts[i - 1][0] * CM, pts[i - 1][1] * CM));
    pos.push(p.x + n.x, y, p.y + n.y, p.x - n.x, y, p.y - n.y);
    uvs.push(0, acc, width, acc);
    if (i > 0) { const b = (i - 1) * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // ensure normals face up
  const nrm = g.attributes.normal;
  if (nrm.getY(0) < 0) { for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
  return g;
}

import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Triplanar UVs in metres from world position + normal (for rounded / non-box geometry).
export function triplanarUV(g) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ay >= ax && ay >= az) uv.setXY(i, p.getX(i), p.getZ(i));
    else if (ax >= az) uv.setXY(i, p.getZ(i), p.getY(i));
    else uv.setXY(i, p.getX(i), p.getY(i));
  }
  uv.needsUpdate = true;
  return g;
}

// Box with softly rounded edges (furniture), same outer dimensions as worldBox.
export function roundedWorldBox(x1, y1, x2, y2, z1, z2, radiusCm = 1.5, base = FLOOR_Y, segments = 3) {
  const [a, b, c, d] = norm([x1, y1, x2, y2]);
  const w = (c - a) * CM, dep = (d - b) * CM, h = (z2 - z1) * CM;
  const r = Math.min(radiusCm * CM, Math.min(w, dep, h) * 0.45);
  if (r < 0.002) return worldBox(x1, y1, x2, y2, z1, z2, base);
  const g = new RoundedBoxGeometry(w, h, dep, segments, r);
  g.translate(((a + c) / 2) * CM, base + ((z1 + z2) / 2) * CM, ((b + d) / 2) * CM);
  return triplanarUV(g);
}
