// Dimensions view: measurement lines and labels for walls, rooms and furniture, read from the model's plan data
// (the same numbers the geometry is built from: nothing is re-measured or rounded to look tidier, only to whole cm).
// Output is plan cm; the scene converts. Each item: { kind, a: [x, y, z], b: [x, y, z], ticks, at: [x, y, z], text }.
import { norm, WALL_H } from './plan.js';

const r = (v) => Math.round(v);
// A dimension line from a to b with end ticks perpendicular to it (in plan), label at the middle.
function line(kind, a, b, text, lift = 0) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, t = 7;
  const px = (-dy / L) * t, py = (dx / L) * t;
  const ticks = [[a[0] - px, a[1] - py, a[2]], [a[0] + px, a[1] + py, a[2]], [b[0] - px, b[1] - py, b[2]], [b[0] + px, b[1] + py, b[2]]];
  return { kind, a, b, ticks, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, a[2] + lift], text };
}

export function roomAt(S, x, y) {
  for (const [id, , , , rects] of S.rooms) for (const R of rects) { const [a, b, c, d] = norm(R); if (x >= a && x <= c && y >= b && y <= d) return id; }
  return null;
}

export function buildDims(S, furnBounds, isHidden = () => false) {
  const out = [];
  // Walls: length along the wall's long side, at the top of the wall; thickness after the ×.
  for (const [, x1, y1, x2, y2] of S.walls) {
    const [a, b, c, d] = norm([x1, y1, x2, y2]), w = c - a, h = d - b, L = Math.max(w, h), T = Math.min(w, h);
    if (L < 40) continue;
    const z = WALL_H + 1;
    out.push(w >= h ? line('wall', [a, (b + d) / 2, z], [c, (b + d) / 2, z], `${r(L)} × ${r(T)}`, 6)
      : line('wall', [(a + c) / 2, b, z], [(a + c) / 2, d, z], `${r(L)} × ${r(T)}`, 6));
  }
  // Rooms: width and depth of each rectangle of the room, drawn on the floor 30 cm in from its edges.
  for (const [id, , , , rects] of S.rooms) {
    for (const R of rects) {
      const [a, b, c, d] = norm(R), w = c - a, h = d - b;
      if (w < 60 || h < 60) continue;
      const iy = Math.min(30, h / 4), ix = Math.min(30, w / 4);
      out.push({ ...line('room', [a, b + iy, 1], [c, b + iy, 1], `${r(w)}`, 1), room: id });
      out.push({ ...line('room', [a + ix, b, 1], [a + ix, d, 1], `${r(h)}`, 1), room: id });
    }
  }
  // Furniture and fixtures: width × depth × height of the spec envelope (union of its parts), over the object.
  for (const [, name, parts] of S.furn) {
    if (isHidden(name) || /^(Curtain|Plant)/.test(name) || !parts?.length) continue;
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity, z1 = Infinity, z2 = -Infinity;
    for (const p of parts) {
      // rect parts: [x1, y1, x2, y2, z1, z2, mat]; round parts: ['c', x, y, radius, z1, z2, mat]
      const [p0, p1, p2, p3] = p[0] === 'c' ? [p[1] - p[3], p[2] - p[3], p[1] + p[3], p[2] + p[3]] : norm(p.slice(0, 4));
      a = Math.min(a, p0); b = Math.min(b, p1); c = Math.max(c, p2); d = Math.max(d, p3); z1 = Math.min(z1, p[4]); z2 = Math.max(z2, p[5]);
    }
    if (![a, b, c, d, z1, z2].every(Number.isFinite)) continue;
    const round = parts.length === 1 && parts[0][0] === 'c';
    out.push({ kind: 'furn', id: name, room: roomAt(S, (a + c) / 2, (b + d) / 2), box: [a, b, c, d, z1, z2], round, at: [(a + c) / 2, (b + d) / 2, z2 + 10],
      text: round ? `Ø ${r(c - a)} × ${r(z2 - z1)}` : `${r(c - a)} × ${r(d - b)} × ${r(z2 - z1)}` });
  }
  // Optional items (not in the spec): measured from their geometry.
  for (const [id, box] of furnBounds) {
    if (!id.startsWith('opt:') || isHidden(id)) continue;
    const [a, b, c, d, z1, z2] = box;
    out.push({ kind: 'furn', id, room: roomAt(S, (a + c) / 2, (b + d) / 2), box, at: [(a + c) / 2, (b + d) / 2, z2 + 10], text: `${r(c - a)} × ${r(d - b)} × ${r(z2 - z1)}` });
  }
  return out;
}
