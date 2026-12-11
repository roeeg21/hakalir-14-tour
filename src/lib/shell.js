import { Batch, worldBox } from './geometry.js';
import { norm, WALL_H, CM, FLOOR_Y } from './plan.js';
import { ROOM_FLOOR_MAT } from './materials.js';

const TOP_SLAB = 300 - WALL_H; // 28 cm incl. finishes, from 3.00 m floor-to-floor (ESTIMATED)

function inRooms(rooms, x, y) {
  return rooms.some(([, , , , rects]) => rects.some((r) => { const [a, b, c, d] = norm(r); return x > a && x < c && y > b && y < d; }));
}

// Builds the architectural shell of one option from its plan spec (all dimensions in plan cm).
export function buildShell(S, { raw = false } = {}) {
  const main = new Batch(), ceil = new Batch(), glass = new Batch();
  const colliders = [], doors = [], labels = [];

  for (const [, x1, y1, x2, y2] of S.walls) { main.add('Plaster', worldBox(x1, y1, x2, y2, 0, WALL_H)); colliders.push([x1, y1, x2, y2]); }
  for (const [, x1, y1, x2, y2] of S.cols) { main.add('Plaster', worldBox(x1, y1, x2, y2, 0, WALL_H)); colliders.push([x1, y1, x2, y2]); }
  for (const [, x1, y1, x2, y2] of S.beams) main.add('Plaster', worldBox(x1, y1, x2, y2, 242, WALL_H));
  for (const r of S.slab) main.add('Concrete', worldBox(...r, -25, -1));

  // Windows: sill wall + head wall + bronze frame + glazing (dimensions from the plan; sill/head heights ESTIMATED).
  for (const [name, x1, y1, x2, y2, sill, head] of S.windows) {
    const [a, b, c, d] = norm([x1, y1, x2, y2]);
    const alongX = c - a >= d - b;
    if (sill > 0) main.add('Plaster', worldBox(a, b, c, d, 0, sill));
    if (head < WALL_H) main.add('Plaster', worldBox(a, b, c, d, head, WALL_H));
    const mid = alongX ? (b + d) / 2 : (a + c) / 2, f = 5, t = 6;
    const R = (u1, u2, z1, z2) => (alongX ? worldBox(u1, mid - t / 2, u2, mid + t / 2, z1, z2) : worldBox(mid - t / 2, u1, mid + t / 2, u2, z1, z2));
    const u0 = alongX ? a : b, u1 = alongX ? c : d;
    main.add('Bronze', R(u0, u0 + f, sill, head));
    main.add('Bronze', R(u1 - f, u1, sill, head));
    main.add('Bronze', R(u0, u1, sill, sill + f));
    main.add('Bronze', R(u0, u1, head - f, head));
    const len = u1 - u0;
    const panes = len > 300 ? 3 : len > 140 ? 2 : 1;
    for (let i = 1; i < panes; i++) { const m = u0 + (len * i) / panes; main.add('Bronze', R(m - 2.5, m + 2.5, sill, head)); }
    const G = alongX ? worldBox(u0 + f, mid - 0.4, u1 - f, mid + 0.4, sill + f, head - f) : worldBox(mid - 0.4, u0 + f, mid + 0.4, u1 - f, sill + f, head - f);
    glass.add('Glass', G);
    colliders.push([a, b, c, d]);
  }

  // Doors: lintel + leaf shown open 90° into the room side (swing side inferred from room rectangles).
  for (const [name, x1, y1, x2, y2] of S.doors) {
    const [a, b, c, d] = norm([x1, y1, x2, y2]);
    main.add('Plaster', worldBox(a, b, c, d, 210, WALL_H));
    const alongX = c - a >= d - b;
    const cx = (a + c) / 2, cy = (b + d) / 2;
    const probe = 40;
    const side = alongX ? (inRooms(S.rooms, cx, d + probe) ? 1 : -1) : (inRooms(S.rooms, c + probe, cy) ? 1 : -1);
    const L = (alongX ? c - a : d - b) - 4;
    let leaf;
    if (/Sliding/.test(name)) {
      leaf = alongX ? [a + L * 0.15, d, a + L * 0.15 + L, d + 3] : [c, b + L * 0.15, c + 3, b + L * 0.15 + L];
    } else if (alongX) {
      const y0 = side > 0 ? d : b;
      leaf = [a + 2, y0, a + 6, y0 + side * L];
    } else {
      const x0 = side > 0 ? c : a;
      leaf = [x0, b + 2, x0 + side * L, b + 6];
    }
    doors.push({ name, rect: norm(leaf), entry: name === 'Entry' });
  }

  // Floors, ceilings, labels
  for (const [id, label, h, finish, rects] of S.rooms) {
    let big = null, area = 0;
    for (const r of rects) {
      const [a, b, c, d] = norm(r);
      main.add(ROOM_FLOOR_MAT[finish] ?? 'Terrazzo', worldBox(a, b, c, d, -1, 0), `floor:${id}`);
      ceil.add('Plaster', worldBox(a, b, c, d, h - 1, h));
      const ar = (c - a) * (d - b);
      area += ar;
      if (!big || ar > big[4]) big = [a, b, c, d, ar];
    }
    labels.push({ id, label, h, area: area / 1e4, x: (big[0] + big[2]) / 2, y: (big[1] + big[3]) / 2, w: big[2] - big[0], d: big[3] - big[1] });
  }
  for (const r of S.slab) ceil.add('Concrete', worldBox(...r, WALL_H, WALL_H + TOP_SLAB));

  return { main: raw ? null : main.merged(), mainBatch: raw ? main : null, ceilings: ceil.merged(), glass: glass.merged(), colliders, doors, labels };
}

export const planToWorld = (x, y, z = 0) => [x * CM, FLOOR_Y + z * CM, y * CM];
