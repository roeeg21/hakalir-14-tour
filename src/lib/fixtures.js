// Detailed fixtures, built procedurally inside the envelope (footprint and height) the option spec gives for each
// object: recessed basins and sinks, wall-mounted mixers and a kitchen tap, toilets with seat and flush plate,
// washer/dryer fronts, cabinet door seams and handles, a tubular drying rack, hob rings, shower-screen profiles.
// Fittings (taps, handles, levers) are generic illustrations: no products have been specified.
// All coordinates are plan cm (x, y) and height cm above the finished floor (z).
import * as THREE from 'three';
import { worldBox, worldCylinder, roundedWorldBox } from './geometry.js';
import { CM, FLOOR_Y, norm } from './plan.js';

const P = (x, y, z) => new THREE.Vector3(x * CM, FLOOR_Y + z * CM, y * CM);

// Tube along a smooth path through plan-space points [x, y, z].
export function tube(pts, r, seg = 24, radial = 10) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => P(...p)), false, 'catmullrom', 0.2);
  return new THREE.TubeGeometry(curve, seg, r * CM, radial, false);
}
// Cylinder lying along plan x or y.
function hCyl(x, y, z, axis, len, r, seg = 24) {
  const g = new THREE.CylinderGeometry(r * CM, r * CM, len * CM, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2); else g.rotateX(Math.PI / 2);
  return g.translate(x * CM, FLOOR_Y + z * CM, y * CM);
}
// Surface of revolution, stretched to an ellipse: profile [[r (0..1), z cm], ...] from the centre outwards.
function lathe([a, b, c, d], profile, seg = 48) {
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z * CM)), seg);
  g.scale(((c - a) / 2) * CM, 1, ((d - b) / 2) * CM);
  return g.translate(((a + c) / 2) * CM, FLOOR_Y, ((b + d) / 2) * CM);
}
// Horizontal slab [z1, z2] over rect R with elliptical holes (rects inscribe the ellipses).
function slabWithHoles(R, holes, z1, z2) {
  const [a, b, c, d] = norm(R);
  const sh = new THREE.Shape([[a, b], [c, b], [c, d], [a, d]].map(([x, y]) => new THREE.Vector2(x * CM, -y * CM)));
  for (const [h0, h1, h2, h3] of holes) {
    const p = new THREE.Path();
    p.absellipse(((h0 + h2) / 2) * CM, -((h1 + h3) / 2) * CM, ((h2 - h0) / 2) * CM, ((h3 - h1) / 2) * CM, 0, Math.PI * 2, true);
    sh.holes.push(p);
  }
  const g = new THREE.ExtrudeGeometry(sh, { depth: (z2 - z1) * CM, bevelEnabled: false, curveSegments: 40 });
  g.rotateX(-Math.PI / 2);
  return g.translate(0, FLOOR_Y + z1 * CM, 0);
}
// Rect R minus a rectangular hole H, as boxes (grid decomposition).
function boxesAround(R, H, z1, z2) {
  const [a, b, c, d] = norm(R), [e, f, g, h] = norm(H);
  const xs = [a, Math.max(a, e), Math.min(c, g), c], ys = [b, Math.max(b, f), Math.min(d, h), d], out = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    if (i === 1 && j === 1) continue;
    if (xs[i + 1] - xs[i] > 0.05 && ys[j + 1] - ys[j] > 0.05) out.push(worldBox(xs[i], ys[j], xs[i + 1], ys[j + 1], z1, z2));
  }
  return out;
}
const shrink = ([a, b, c, d], m) => [a + m, b + m, c - m, d - m];

// Which side of rect R is against a wall: 'x1' | 'x2' | 'y1' | 'y2' (the front is the opposite side).
// Ties (e.g. a washer 3 cm from two walls) are broken by solids.rooms (room rects), when given: the back is the
// one whose opposite side has the most open floor in front of it.
export function backSide(R, solids) {
  const [a, b, c, d] = norm(R), mx = (a + c) / 2, my = (b + d) / 2;
  const dist = (x, y) => Math.min(...solids.map(([p, q, s, t]) => Math.hypot(Math.max(p - x, 0, x - s), Math.max(q - y, 0, y - t))));
  const sides = [['x1', dist(a, my)], ['x2', dist(c, my)], ['y1', dist(mx, b)], ['y2', dist(mx, d)]].sort((u, v) => u[1] - v[1]);
  const near = sides.filter(([, dd]) => dd <= sides[0][1] + 3).map(([k]) => k);
  if (near.length < 2 || !solids.rooms) return sides[0][0];
  const clear = (side) => {
    const [x, y, dx, dy] = { x1: [a, my, -1, 0], x2: [c, my, 1, 0], y1: [mx, b, 0, -1], y2: [mx, d, 0, 1] }[side];
    const r = solids.rooms.find(([p, q, s2, t]) => x + dx >= p && x + dx <= s2 && y + dy >= q && y + dy <= t);
    if (!r) return 0;
    let free = dx > 0 ? r[2] - x : dx < 0 ? x - r[0] : dy > 0 ? r[3] - y : y - r[1];
    // other furniture standing in front of that side (solids.furn: footprints) shortens the clearance
    for (const [p, q, s2, t] of solids.furn ?? []) {
      if (p === a && q === b && s2 === c && t === d) continue;
      if (dx && my > q && my < t) { const g = dx > 0 ? p - x : x - s2; if (g >= -0.5) free = Math.min(free, Math.max(0, g)); }
      if (dy && mx > p && mx < s2) { const g = dy > 0 ? q - y : y - t; if (g >= -0.5) free = Math.min(free, Math.max(0, g)); }
    }
    return free;
  };
  return near.sort((u, v) => clear(OPP[v]) - clear(OPP[u]))[0];
}
const OPP = { x1: 'x2', x2: 'x1', y1: 'y2', y2: 'y1' };
const INWARD = { x1: [1, 0], x2: [-1, 0], y1: [0, 1], y2: [0, -1] }; // direction from that side into the rect
const sideCoord = ([a, b, c, d], s) => ({ x1: a, x2: c, y1: b, y2: d })[s];

// ---- Taps -----------------------------------------------------------------------------------------------------
// Wall-mounted basin mixer: rosette on the wall, spout reaching over the basin, lever on top.
function wallMixer(b, tag, basin, back, zTop) {
  const B = norm(basin), [nx, ny] = INWARD[back], wx = sideCoord(B, back);
  // wall face = the basin's back edge pushed to the cabinet/wall line (caller passes the right rect side)
  const along = back[0] === 'x' ? (B[1] + B[3]) / 2 : (B[0] + B[2]) / 2;
  const at = (out, z, s = 0) => (back[0] === 'x' ? [wx + nx * out, along + s, z] : [along + s, wx + ny * out, z]);
  const z = zTop + 14, reach = Math.min(17, Math.abs(back[0] === 'x' ? B[2] - B[0] : B[3] - B[1]) * 0.42 + 4);
  b.add('Chrome', back[0] === 'x' ? hCyl(...at(0.6, z), 'x', 1.2, 3.4) : hCyl(...at(0.6, z), 'y', 1.2, 3.4), tag);
  b.add('Chrome', tube([at(0.5, z), at(reach * 0.5, z + 0.3), at(reach, z - 0.4), at(reach + 0.6, z - 2.2)], 1.05, 20), tag);
  b.add('Chrome', tube([at(1.5, z + 1.2), at(2.2, z + 3.5), at(4.5, z + 5)], 0.55, 10, 8), tag);
}
// Deck-mounted kitchen tap (gooseneck) between the sink's back edge and the wall.
function kitchenTap(b, tag, sink, back, zDeck) {
  const B = norm(sink), [nx, ny] = INWARD[back];
  const edge = sideCoord(B, back) - (nx + ny) * 3.2; // 3.2 cm behind the sink's back edge
  const along = back[0] === 'x' ? (B[1] + B[3]) / 2 : (B[0] + B[2]) / 2;
  const at = (out, z) => (back[0] === 'x' ? [edge + nx * out, along, z] : [along, edge + ny * out, z]);
  b.add('Chrome', worldCylinder(...at(0, 0).slice(0, 2), 2.6, zDeck, zDeck + 3, undefined, 24), tag);
  b.add('Chrome', tube([at(0, zDeck + 2), at(0, zDeck + 24), at(1.5, zDeck + 31), at(8, zDeck + 33), at(14, zDeck + 27), at(15, zDeck + 18)], 1.15, 40), tag);
  // single lever on the side of the tap body, along the run
  const lv = (s, z) => (back[0] === 'x' ? [edge, along + s, z] : [along + s, edge, z]);
  b.add('Chrome', tube([lv(2.4, zDeck + 6), lv(3.4, zDeck + 9), lv(8, zDeck + 10)], 0.6, 10, 8), tag);
}

// ---- Bathroom -------------------------------------------------------------------------------------------------
// Ceramic basin bowl: rim at zRim, bottom of the bowl at zIn, underside at zOut (wall-hung) or hidden in a cabinet.
const bowl = (R, zRim, zIn, zOut) => lathe(R, [[0, zOut], [0.75, zOut + 0.6], [0.95, zOut + (zRim - zOut) * 0.45], [1, zRim - 0.8], [1, zRim],
  [0.84, zRim], [0.77, zRim - 1.2], [0.66, zRim - (zRim - zIn) * 0.45], [0.45, zIn + 1.6], [0.2, zIn + 0.2], [0, zIn]]);

export function addVanity(b, name, parts, solids) {
  const box = parts.find((p) => p[6] !== 'White') ?? null;
  const basins = parts.filter((p) => p[6] === 'White');
  if (!box) { // wall-hung hand basin (e.g. WC_Basin: one White part)
    for (const p of basins) {
      const R = norm(p.slice(0, 4)), back = backSide(R, solids);
      b.add('White', bowl(R, p[5], p[5] - 8, p[4]), name);
      b.add('Chrome', worldCylinder((R[0] + R[2]) / 2, (R[1] + R[3]) / 2, 1.6, p[5] - 8.1, p[5] - 7.8, undefined, 20), name);
      wallMixer(b, name, R, back, p[5]);
    }
    return;
  }
  const C = norm(box.slice(0, 4)), [z1, z2, mat] = [box[4], box[5], box[6]], back = backSide(C, solids), front = OPP[back];
  // Hollow carcass (so the bowls can drop into it): bottom, four sides, top slab with elliptical cut-outs.
  const t = 1.8;
  b.add(mat, worldBox(C[0], C[1], C[2], C[3], z1, z1 + t), name);
  b.add(mat, worldBox(C[0], C[1], C[0] + t, C[3], z1 + t, z2 - 1), name);
  b.add(mat, worldBox(C[2] - t, C[1], C[2], C[3], z1 + t, z2 - 1), name);
  b.add(mat, worldBox(C[0] + t, C[1], C[2] - t, C[1] + t, z1 + t, z2 - 1), name);
  b.add(mat, worldBox(C[0] + t, C[3] - t, C[2] - t, C[3], z1 + t, z2 - 1), name);
  const holes = basins.map((p) => shrink(norm(p.slice(0, 4)), 0).map((v, i, r) => { const cx = (r[0] + r[2]) / 2, cy = (r[1] + r[3]) / 2; return i % 2 ? cy + (v - cy) * 0.8 : cx + (v - cx) * 0.8; }));
  b.add(mat, slabWithHoles(C, holes, z2 - 1, z2), name);
  for (const p of basins) {
    const R = norm(p.slice(0, 4));
    b.add('White', bowl(R, p[5], p[5] - 12, p[5] - 13), name);
    b.add('Chrome', worldCylinder((R[0] + R[2]) / 2, (R[1] + R[3]) / 2, 1.8, p[5] - 12.1, p[5] - 11.8, undefined, 20), name);
    wallMixer(b, name, [...R.slice(0, 4)].map((v, i) => (back === 'x1' && i === 0 ? C[0] : back === 'x2' && i === 2 ? C[2] : back === 'y1' && i === 1 ? C[1] : back === 'y2' && i === 3 ? C[3] : v)), back, p[5]);
  }
  fronts(b, name, C, z1, z2 - 1, front, { doorW: 60, handle: 'bar-top', mat });
}

export function addToilet(b, name, parts) {
  const sorted = [...parts].sort((p, q) => (q[2] - q[0]) * (q[3] - q[1]) - (p[2] - p[0]) * (p[3] - p[1]));
  const pan = parts.find((p) => p[4] === 0 && p[5] <= 45) ?? sorted[0];
  const cistern = parts.find((p) => p !== pan) ?? null;
  const R = norm(pan.slice(0, 4)), top = pan[5];
  const w = R[2] - R[0], d = R[3] - R[1];
  // pedestal (narrower), bowl, seat and lid
  b.add('White', roundedWorldBox(R[0] + w * 0.18, R[1] + d * 0.12, R[2] - w * 0.18, R[3] - d * 0.12, 0, top * 0.55, Math.min(w, d) * 0.2), name);
  b.add('White', roundedWorldBox(R[0], R[1], R[2], R[3], top * 0.42, top - 3, Math.min(w, d) * 0.3, undefined, 5), name);
  b.add('White', roundedWorldBox(R[0] + 0.5, R[1] + 0.5, R[2] - 0.5, R[3] - 0.5, top - 2.6, top, Math.min(w, d) * 0.3, undefined, 4), name);
  b.add('Black', roundedWorldBox(R[0] + 1, R[1] + 1, R[2] - 1, R[3] - 1, top - 3, top - 2.6, Math.min(w, d) * 0.28), name); // seat gap
  if (cistern) {
    const Q = norm(cistern.slice(0, 4));
    b.add('White', roundedWorldBox(...Q, cistern[4], cistern[5], 2.5), name);
    const cx = (Q[0] + Q[2]) / 2, cy = (Q[1] + Q[3]) / 2, long = Q[2] - Q[0] > Q[3] - Q[1];
    // dual flush plate on top
    b.add('Chrome', long ? roundedWorldBox(cx - 9, cy - 3.5, cx + 9, cy + 3.5, cistern[5], cistern[5] + 0.5, 0.2) : roundedWorldBox(cx - 3.5, cy - 9, cx + 3.5, cy + 9, cistern[5], cistern[5] + 0.5, 0.2), name);
  }
}

export function addShowerScreen(b, glass, name, p) {
  const [x1, y1, x2, y2, z1, z2] = p, R = norm([x1, y1, x2, y2]);
  glass.add('Glass', worldBox(...R, z1 + 1.5, z2 - 1.5), name);
  const alongX = R[2] - R[0] > R[3] - R[1], t = 0.8;
  const mid = alongX ? (R[1] + R[3]) / 2 : (R[0] + R[2]) / 2;
  const rail = (u0, u1, za, zb) => (alongX ? worldBox(u0, mid - t, u1, mid + t, za, zb) : worldBox(mid - t, u0, mid + t, u1, za, zb));
  const u0 = alongX ? R[0] : R[1], u1 = alongX ? R[2] : R[3];
  b.add('Steel', rail(u0, u1, z2 - 1.5, z2), name);        // top profile
  b.add('Steel', rail(u0, u1, z1, z1 + 1.5), name);        // floor profile
  b.add('Steel', rail(u0, u0 + 1.5, z1, z2), name);        // wall profiles at both ends
  b.add('Steel', rail(u1 - 1.5, u1, z1, z2), name);
}

// ---- Laundry --------------------------------------------------------------------------------------------------
export function addAppliance(b, name, p, solids, kind = 'washer') {
  const R = norm(p.slice(0, 4)), [z1, z2] = [p[4], p[5]], front = OPP[backSide(R, solids)];
  b.add('White', roundedWorldBox(...R, z1, z2, 1.2), name);
  const [nx, ny] = INWARD[front].map((v) => -v); // outward normal of the front face
  const f = sideCoord(R, front), along = front[0] === 'x' ? [R[1], R[3]] : [R[0], R[2]];
  const mid = (along[0] + along[1]) / 2, W = along[1] - along[0];
  const at = (out, s, z) => (front[0] === 'x' ? [f + nx * out, mid + s, z] : [mid + s, f + ny * out, z]);
  const H = z2 - z1, cz = z1 + H * 0.45, rOut = Math.min(W, H) * 0.24;
  // porthole: chrome ring + dark glass
  const ring = new THREE.TorusGeometry(rOut * CM, 1.5 * CM, 14, 56);
  if (front[0] === 'x') ring.rotateY(Math.PI / 2);
  ring.translate(...P(...at(0.6, 0, cz)).toArray());
  b.add('Chrome', ring, name);
  b.add('DarkGlass', front[0] === 'x' ? hCyl(...at(0.4, 0, cz), 'x', 0.8, rOut - 0.8, 48) : hCyl(...at(0.4, 0, cz), 'y', 0.8, rOut - 0.8, 48), name);
  // control strip, dial and detergent drawer seam
  const strip = (u0, u1, za, zb, out, mat) => {
    const a = at(0, u0, 0), c = at(out, u1, 0);
    b.add(mat, worldBox(Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]), Math.max(a[1], c[1]), za, zb), name);
  };
  strip(-W / 2 + 2, W / 2 - 2, z2 - 13, z2 - 2, 0.3, 'Panel');
  strip(-W / 2 + 3, -W / 2 + 18, z2 - 12, z2 - 3, 0.45, 'White');
  const k = at(1, W / 2 - 9, z2 - 7.5);
  b.add('Chrome', front[0] === 'x' ? hCyl(...k, 'x', 2, 2.6) : hCyl(...k, 'y', 2, 2.6), name);
  if (kind === 'dryer') strip(-W / 2 + 6, W / 2 - 6, z1 + 4, z1 + 9, 0.3, 'Panel'); // condenser flap
}

export function addDryingRack(b, name, p) {
  const R = norm(p.slice(0, 4)), h = p[5], alongX = R[2] - R[0] >= R[3] - R[1];
  const r = 0.6, L0 = alongX ? R[0] : R[1], L1 = alongX ? R[2] : R[3], W0 = alongX ? R[1] : R[0], W1 = alongX ? R[3] : R[2];
  const pt = (u, v, z) => (alongX ? [u, v, z] : [v, u, z]), wm = (W0 + W1) / 2;
  for (const u of [L0 + 1, L1 - 1]) {
    b.add('Steel', tube([pt(u, W0 + 1, 0), pt(u, wm, h - 12)], r, 4, 8), name);
    b.add('Steel', tube([pt(u, W1 - 1, 0), pt(u, wm, h - 12)], r, 4, 8), name);
    b.add('Steel', tube([pt(u, W0 + 4, h - 12), pt(u, W0 + 1.5, h - 2), pt(u, W0 + 1, h)], r, 8, 8), name);
    b.add('Steel', tube([pt(u, W1 - 4, h - 12), pt(u, W1 - 1.5, h - 2), pt(u, W1 - 1, h)], r, 8, 8), name);
  }
  const n = 9;
  for (let i = 0; i < n; i++) { const v = W0 + 1 + (i * (W1 - W0 - 2)) / (n - 1); b.add('Steel', tube([pt(L0 + 1, v, h - 12 + Math.abs(v - wm) * 0.5), pt(L1 - 1, v, h - 12 + Math.abs(v - wm) * 0.5)], 0.35, 2, 6), name); }
}

// ---- Kitchen --------------------------------------------------------------------------------------------------
// Counter run: carcass (Birch), worktop (Steel), sink (Black, z2 >= 91) cut into the worktop with a bowl, hob
// (Black, thinner) with burner rings; fronts with seams and handles.
export function addKitchenRun(b, name, parts, solids) {
  const body = parts.find((p) => p[4] === 0), top = parts.find((p) => p[6] === 'Steel' && p[4] > 0);
  const blacks = parts.filter((p) => p[6] === 'Black');
  const sink = blacks.find((p) => p[5] - p[4] >= 0.9), hobs = blacks.filter((p) => p !== sink);
  const C = norm(body.slice(0, 4)), back = backSide(C, solids), front = OPP[back];
  const S = sink ? norm(sink.slice(0, 4)) : null, inner = S ? shrink(S, 2) : null;
  // carcass: hollow under the sink bowl
  if (inner) { for (const g of boxesAround(C, inner, body[4], body[5])) b.add(body[6], g, name); b.add(body[6], worldBox(...inner, body[4], 68), name); }
  else b.add(body[6], roundedWorldBox(...C, body[4], body[5], 0.4), name);
  // worktop
  if (top) {
    const T = norm(top.slice(0, 4));
    if (inner) for (const g of boxesAround(T, inner, top[4], top[5])) b.add(top[6], g, name);
    else b.add(top[6], roundedWorldBox(...T, top[4], top[5], 0.3), name);
  }
  if (sink) {
    const zt = sink[5];
    for (const g of boxesAround(S, inner, sink[4], zt)) b.add('Black', g, name); // flange
    const zb = 70, t = 0.8;
    b.add('Black', worldBox(...inner, zb, zb + t), name);
    b.add('Black', worldBox(inner[0], inner[1], inner[0] + t, inner[3], zb, zt - 0.2), name);
    b.add('Black', worldBox(inner[2] - t, inner[1], inner[2], inner[3], zb, zt - 0.2), name);
    b.add('Black', worldBox(inner[0], inner[1], inner[2], inner[1] + t, zb, zt - 0.2), name);
    b.add('Black', worldBox(inner[0], inner[3] - t, inner[2], inner[3], zb, zt - 0.2), name);
    b.add('Chrome', worldCylinder((inner[0] + inner[2]) / 2, (inner[1] + inner[3]) / 2, 4, zb + t, zb + t + 0.3, undefined, 24), name);
    kitchenTap(b, name, S, back, top ? top[5] : zt);
  }
  for (const h of hobs) {
    const [x1, y1, x2, y2, z1, z2] = h, H = norm([x1, y1, x2, y2]);
    b.add('Black', worldBox(...H, z1, z2), name);
    const w = H[2] - H[0], d = H[3] - H[1];
    const spots = [[0.28, 0.28, 0.2], [0.72, 0.28, 0.15], [0.28, 0.72, 0.15], [0.72, 0.72, 0.2]];
    for (const [u, v, rr] of spots) {
      const r = Math.min(w, d) * rr, g = new THREE.RingGeometry((r - 0.5) * CM, r * CM, 48);
      g.rotateX(-Math.PI / 2).translate((H[0] + u * w) * CM, FLOOR_Y + (z2 + 0.05) * CM, (H[1] + v * d) * CM);
      b.add('HobMark', g, name);
    }
  }
  for (const p of parts.filter((q) => q !== body && q !== top && q[6] !== 'Black')) b.add(p[6], worldBox(...norm(p.slice(0, 4)), p[4], p[5]), name);
  fronts(b, name, C, body[4] + 10, body[5], front, { doorW: 60, handle: 'bar-top', mat: body[6], drawerAt: body[5] - 18 });
  b.add('Black', worldBox(...shrinkTo(C, front, 6), 0, 10), name); // recessed plinth shadow line
}
const shrinkTo = (R, front, inset) => { const [a, b, c, d] = R; return { x1: [a + inset, b, a + inset + 0.6, d], x2: [c - inset - 0.6, b, c - inset, d], y1: [a, b + inset, c, b + inset + 0.6], y2: [a, d - inset - 0.6, c, d - inset] }[front]; };

// ---- Cabinet fronts -------------------------------------------------------------------------------------------
// Door seams (thin dark lines) every ~doorW along the front, and a steel handle per door.
// handle: 'bar-top' (base units), 'bar-bottom' (wall units), 'vertical' (tall units, wardrobes), 'knob'.
export function fronts(b, tag, R, z1, z2, front, { doorW = 60, handle = 'bar-top', drawerAt = null } = {}) {
  const [a, bb, c, d] = norm(R), alongX = front[0] === 'y';
  const u0 = alongX ? a : bb, u1 = alongX ? c : d, L = u1 - u0, n = Math.max(1, Math.round(L / doorW));
  const f = sideCoord([a, bb, c, d], front), o = front.endsWith('1') ? -1 : 1; // outward along the normal axis
  const seam = (u, za, zb) => b.add('Black', alongX ? worldBox(u - 0.15, f, u + 0.15, f + o * 0.08, za, zb) : worldBox(f, u - 0.15, f + o * 0.08, u + 0.15, za, zb), tag);
  const hseam = (za) => b.add('Black', alongX ? worldBox(u0 + 0.3, f, u1 - 0.3, f + o * 0.08, za - 0.15, za + 0.15) : worldBox(f, u0 + 0.3, f + o * 0.08, u1 - 0.3, za - 0.15, za + 0.15), tag);
  for (let i = 1; i < n; i++) seam(u0 + (i * L) / n, z1, z2);
  if (drawerAt) hseam(drawerAt);
  const P2 = (u, out, z) => (alongX ? [u, f + o * out, z] : [f + o * out, u, z]);
  for (let i = 0; i < n; i++) {
    const s0 = u0 + (i * L) / n, s1 = u0 + ((i + 1) * L) / n, m = (s0 + s1) / 2, w = s1 - s0;
    if (handle === 'knob') { const q = P2(m, 1.2, (z1 + z2) / 2 + (z2 - z1) * 0.25); b.add('Steel', alongX ? hCyl(q[0], q[1], q[2], 'y', 2.4, 1.1, 16) : hCyl(q[0], q[1], q[2], 'x', 2.4, 1.1, 16), tag); continue; }
    if (handle === 'vertical') {
      const u = i % 2 ? s0 + 4 : s1 - 4, zc = Math.min(110, (z1 + z2) / 2), hl = Math.min(32, (z2 - z1) * 0.35);
      b.add('Steel', tube([P2(u, 0, zc - hl / 2), P2(u, 2.2, zc - hl / 2 + 1), P2(u, 2.2, zc + hl / 2 - 1), P2(u, 0, zc + hl / 2)], 0.6, 16, 8), tag);
      continue;
    }
    const zc = handle === 'bar-bottom' ? z1 + 4 : drawerAt ? (drawerAt + z2) / 2 : z2 - 4, hl = Math.min(16, w * 0.4);
    b.add('Steel', tube([P2(m - hl / 2, 0, zc), P2(m - hl / 2 + 1, 2.2, zc), P2(m + hl / 2 - 1, 2.2, zc), P2(m + hl / 2, 0, zc)], 0.6, 16, 8), tag);
  }
}
