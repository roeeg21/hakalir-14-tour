import { Batch, worldBox, worldCylinder, roundedWorldBox } from './geometry.js';
import { norm } from './plan.js';
import { addVanity, addToilet, addShowerScreen, addAppliance, addDryingRack, addKitchenRun, fronts, backSide } from './fixtures.js';

// Furniture exactly as listed in the option spec: every footprint, height and position is kept.
// Only surface detail is added inside those envelopes (rounded edges, cushion seams, pillows on beds).
const SOFT = new Set(['Fabric', 'Linen']);

function segments(len, target) { return Math.max(1, Math.round(len / target)); }

function cushions(b, mat, [x1, y1, x2, y2], z1, z2, along, n, r, tag) {
  const gap = 1;
  if (along === 'x') {
    const L = (x2 - x1) / n;
    for (let i = 0; i < n; i++) b.add(mat, roundedWorldBox(x1 + i * L + gap / 2, y1, x1 + (i + 1) * L - gap / 2, y2, z1, z2, r), tag);
  } else {
    const L = (y2 - y1) / n;
    for (let i = 0; i < n; i++) b.add(mat, roundedWorldBox(x1, y1 + i * L + gap / 2, x2, y1 + (i + 1) * L - gap / 2, z1, z2, r), tag);
  }
}

function addSofaLike(b, name, parts) {
  // seat parts: z1 == 0 ; back/arm parts: z1 > 0
  for (const p of parts) {
    const [x1, y1, x2, y2, z1, z2, mat] = p;
    const R = norm([x1, y1, x2, y2]);
    const along = R[2] - R[0] >= R[3] - R[1] ? 'x' : 'y';
    const len = along === 'x' ? R[2] - R[0] : R[3] - R[1];
    if (z1 === 0) {
      const split = Math.round(z2 * 0.6);
      b.add(mat, roundedWorldBox(...R, 4, split, 2.5), name); // plinth (raised 4 cm on hidden legs)
      b.add('Black', worldBox(R[0] + 4, R[1] + 4, R[2] - 4, R[3] - 4, 0, 4), name);
      cushions(b, mat, R, split, z2, along, segments(len, /Armchair/.test(name) ? 200 : 80), 4, name);
    } else {
      cushions(b, mat, R, z1, z2, along, segments(len, /Armchair/.test(name) ? 200 : 80), 5, name);
    }
  }
}

function addBed(b, name, parts, walls) {
  const frame = parts.find((p) => p[4] === 0 && p[5] <= 40);
  const mattress = parts.find((p) => p[4] > 0);
  const head = parts.find((p) => p[5] >= 100);
  for (const p of parts) {
    const [x1, y1, x2, y2, z1, z2, mat] = p;
    if (p === mattress) b.add(mat, roundedWorldBox(x1, y1, x2, y2, z1, z2, 6, undefined, 4), name);
    else b.add(mat, roundedWorldBox(x1, y1, x2, y2, z1, z2, 1), name);
  }
  if (!mattress) return;
  const M = norm(mattress.slice(0, 4));
  const alongX = M[2] - M[0] >= M[3] - M[1];
  // Head side: towards the headboard if there is one, otherwise the short side nearest a wall.
  const sides = alongX ? [['x1', M[0]], ['x2', M[2]]] : [['y1', M[1]], ['y2', M[3]]];
  const cy = (M[1] + M[3]) / 2, cx = (M[0] + M[2]) / 2;
  const distToWalls = (x, y) => Math.min(...walls.map(([, a, b2, c, d]) => { const [p, q, s, t] = norm([a, b2, c, d]); return Math.hypot(Math.max(p - x, 0, x - s), Math.max(q - y, 0, y - t)); }));
  let side;
  if (head) { const H = norm(head.slice(0, 4)); const hc = alongX ? (H[0] + H[2]) / 2 : (H[1] + H[3]) / 2; side = Math.abs(hc - sides[0][1]) < Math.abs(hc - sides[1][1]) ? sides[0] : sides[1]; }
  else side = sides.map((s2) => [s2, alongX ? distToWalls(s2[1], cy) : distToWalls(cx, s2[1])]).sort((u, v) => u[1] - v[1])[0][0];
  const width = alongX ? M[3] - M[1] : M[2] - M[0];
  const n = width >= 140 ? 2 : 1, pw = Math.min(62, (width - 16) / n), top = mattress[5];
  for (let i = 0; i < n; i++) {
    const off = (width - n * pw) / (n + 1) * (i + 1) + pw * i;
    const inset = 6, depth = 38;
    let r;
    if (alongX) { const x0 = side[0] === 'x1' ? M[0] + inset : M[2] - inset - depth; r = [x0, M[1] + off, x0 + depth, M[1] + off + pw]; }
    else { const y0 = side[0] === 'y1' ? M[1] + inset : M[3] - inset - depth; r = [M[0] + off, y0, M[0] + off + pw, y0 + depth]; }
    b.add('White', roundedWorldBox(...r, top, top + 13, 6, undefined, 4), name);
  }
  // Duvet folded over the lower two thirds
  const fold = 0.62;
  let dv;
  if (alongX) dv = side[0] === 'x1' ? [M[2] - (M[2] - M[0]) * fold, M[1] - 1, M[2] + 1, M[3] + 1] : [M[0] - 1, M[1] - 1, M[0] + (M[2] - M[0]) * fold, M[3] + 1];
  else dv = side[0] === 'y1' ? [M[0] - 1, M[3] - (M[3] - M[1]) * fold, M[2] + 1, M[3] + 1] : [M[0] - 1, M[1] - 1, M[2] + 1, M[1] + (M[3] - M[1]) * fold];
  b.add('Linen', roundedWorldBox(...dv, top - 4, top + 4, 3.5, undefined, 3), name);
}

// Optional items (not in the plans; hidden until switched on in the Objects tab). Ids start with 'opt:'.
// Sizes are common retail sizes; positions follow the furniture they belong to, clipped to the room.
function roomRectAt(S, x, y) {
  for (const [, , , , rects] of S.rooms) for (const r of rects) { const [a, b, c, d] = norm(r); if (x >= a && x <= c && y >= b && y <= d) return [a, b, c, d]; }
  return null;
}
const clip = (R, Q, m = 6) => [Math.max(R[0], Q[0] + m), Math.max(R[1], Q[1] + m), Math.min(R[2], Q[2] - m), Math.min(R[3], Q[3] - m)];
function addOptionalItems(b, S, solids) {
  const find = (re) => S.furn.filter(([, n]) => re.test(n));
  // rug by each bed: the mattress footprint plus 45 cm each side, within the room
  for (const [, name, parts] of find(/_Bed_|Bed$/)) {
    const m = parts.find((p) => p[4] > 0) ?? parts[0], M = norm(m.slice(0, 4));
    const room = roomRectAt(S, (M[0] + M[2]) / 2, (M[1] + M[3]) / 2); if (!room) continue;
    const R = clip([M[0] - 45, M[1] - 45, M[2] + 45, M[3] + 45], room);
    b.add('Rug', worldBox(...R, 0, 1.2), `opt:Rug_Bed_${name.split('_')[0]}`);
  }
  // rug under the dining table: table plus 65 cm for the chairs
  for (const [, , parts] of find(/^Dining_Table$/)) {
    const T = norm(parts[0].slice(0, 4)), room = roomRectAt(S, (T[0] + T[2]) / 2, (T[1] + T[3]) / 2); if (!room) continue;
    b.add('Rug', worldBox(...clip([T[0] - 65, T[1] - 65, T[2] + 65, T[3] + 65], room), 0, 1.2), 'opt:Rug_Dining');
  }
  // bath mat in front of each vanity (50 × 80 cm)
  for (const [, name, parts] of find(/Vanity/)) {
    const C = norm(parts[0].slice(0, 4)), back = backSide(C, solids);
    const cx = (C[0] + C[2]) / 2, cy = (C[1] + C[3]) / 2;
    const R = { x1: [C[2] + 3, cy - 40, C[2] + 53, cy + 40], x2: [C[0] - 53, cy - 40, C[0] - 3, cy + 40], y1: [cx - 40, C[3] + 3, cx + 40, C[3] + 53], y2: [cx - 40, C[1] - 53, cx + 40, C[1] - 3] }[back];
    const room = roomRectAt(S, (R[0] + R[2]) / 2, (R[1] + R[3]) / 2); if (!room) continue;
    b.add('Linen', roundedWorldBox(...clip(R, room, 3), 0, 1.5, 0.7), `opt:Bath_Mat_${name.replace(/_(Double_)?Vanity$/, '')}`);
  }
  // tumble dryer stacked on a washing machine that stands alone (same footprint, 85 cm high, on a 2 cm stacking kit)
  for (const [, , parts] of find(/^Laundry_Washer$/)) {
    const p = parts[0];
    addAppliance(b, 'opt:Dryer_Stacked', [p[0], p[1], p[2], p[3], p[5] + 2, p[5] + 87, 'White'], solids, 'dryer');
    const R = norm(p.slice(0, 4));
    b.add('Steel', worldBox(...R, p[5], p[5] + 2), 'opt:Dryer_Stacked');
  }
}

// Front treatment per cabinet type.
const CABINETS = [
  [/Upper_Cabinets/, { doorW: 50, handle: 'bar-bottom' }],
  [/Tall_Units/, { doorW: 60, handle: 'vertical' }],
  [/Wardrobe/, { doorW: 55, handle: 'vertical' }],
  [/Nightstand/, { doorW: 60, handle: 'knob' }],
  [/Entry_Cabinet|Storage_Cabinets/, { doorW: 50, handle: 'vertical' }],
  [/TV_Console/, { doorW: 60, handle: 'knob' }],
];

export function buildFurniture(S) {
  const b = new Batch(), glass = new Batch();
  const solids = [...S.walls, ...S.cols, ...S.windows].map(([, x1, y1, x2, y2]) => norm([x1, y1, x2, y2]));
  solids.rooms = S.rooms.flatMap(([, , , , rects]) => rects.map(norm)); // lets backSide() find the open side
  solids.furn = S.furn.filter(([, n]) => !/^(Rug|Curtain|Plant)/.test(n)).map(([, , parts]) => parts[0]).filter((p) => p[0] !== 'c' && p[5] > 60).map((p) => norm(p.slice(0, 4)));
  const plants = [];
  for (const [, name, parts] of S.furn) {
    if (/^Plant_/.test(name)) {
      const pot = parts[0], fol = parts[parts.length - 1];
      plants.push({ name, x: pot[1], y: pot[2], r: Math.max(pot[3], fol[3]), h: fol[5] });
      continue;
    }
    if (/^(Sofa|Armchair)/.test(name)) { addSofaLike(b, name, parts); continue; }
    if (/_Bed_|Bed$/.test(name)) { addBed(b, name, parts, S.walls); continue; }
    // Detailed fixtures (same envelopes as the spec, see fixtures.js)
    if (/Vanity|_Basin$/.test(name)) { addVanity(b, name, parts, solids); continue; }
    if (/Toilet/.test(name)) { addToilet(b, name, parts); continue; }
    if (/Shower_Glass/.test(name)) { for (const p of parts) addShowerScreen(b, glass, name, p); continue; }
    if (name === 'Washer_Dryer') { parts.forEach((p, i) => addAppliance(b, name, p, solids, i ? 'dryer' : 'washer')); continue; }
    if (/Washer|Dryer/.test(name)) { for (const p of parts) addAppliance(b, name, p, solids, /Dryer/.test(name) ? 'dryer' : 'washer'); continue; }
    if (/Drying_Rack/.test(name)) { addDryingRack(b, name, parts[0]); continue; }
    if (/^Kitchen_(Base_Run|Run_|Return_Counter)/.test(name)) { addKitchenRun(b, name, parts, solids); continue; }
    const cab = CABINETS.find(([re]) => re.test(name));
    for (const p of parts) {
      if (p[0] === 'c') {
        const [, cx, cy, r, z1, z2, mat] = p;
        b.add(mat, worldCylinder(cx, cy, r, z1, z2, undefined, 48), name);
        continue;
      }
      const [x1, y1, x2, y2, z1, z2, mat] = p;
      if (/^Curtain_/.test(name)) {
        // Curtains (interior-design item, not part of the architectural plan): same track and height, drawn open,
        // gathered 35 cm at each end of the window, softly folded.
        const alongY = Math.abs(y2 - y1) > Math.abs(x2 - x1), g = 35;
        const ends = alongY ? [[x1, y1, x2, y1 + g], [x1, y2 - g, x2, y2]] : [[x1, y1, x1 + g, y2], [x2 - g, y1, x2, y2]];
        for (const r of ends) b.add('Linen', roundedWorldBox(...r, z1, z2, 3), name);
        continue;
      }
      if (mat === 'Glass') { glass.add(mat, worldBox(x1, y1, x2, y2, z1, z2), name); continue; }
      const thin = Math.min(Math.abs(x2 - x1), Math.abs(y2 - y1), z2 - z1);
      if (thin < 2 || mat === 'Rug') { b.add(mat, worldBox(x1, y1, x2, y2, z1, z2), name); continue; }
      b.add(mat, roundedWorldBox(x1, y1, x2, y2, z1, z2, SOFT.has(mat) ? 4 : mat === 'White' ? 3 : 0.8), name);
      // cabinets: door seams + handles on the front (the side facing away from the nearest wall)
      if (cab && z2 - z1 > 30 && (mat === 'Birch' || mat === 'Oak' || mat === 'White')) {
        const R = norm([x1, y1, x2, y2]), back = backSide(R, solids), front = { x1: 'x2', x2: 'x1', y1: 'y2', y2: 'y1' }[back];
        fronts(b, name, R, z1 + (z1 === 0 ? 8 : 0), z2, front, cab[1]);
      }
    }
  }
  // Chairs: 44 x 44 cm, seat 45 cm, back 85 cm, facing the given direction.
  for (const [, cname, x, y, dir] of S.chairs) {
    const s = 22, tag = cname.replace(/_[^_]*$/, '') + 's'; // all dining chairs are one object: 'Dining_Chairs'
    b.add('Oak', roundedWorldBox(x - s, y - s, x + s, y + s, 42, 46, 1), tag);
    for (const [lx, ly] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.add('Oak', worldCylinder(x + lx * (s - 3), y + ly * (s - 3), 1.6, 0, 42, undefined, 12), tag);
    const back = { E: [x - s, y - s, x - s + 3, y + s], W: [x + s - 3, y - s, x + s, y + s], S: [x - s, y - s, x + s, y - s + 3], N: [x - s, y + s - 3, x + s, y + s] }[dir];
    b.add('Oak', roundedWorldBox(back[0], back[1], back[2], back[3], 46, 85, 1), tag);
    b.add('Linen', roundedWorldBox(x - s + 2, y - s + 2, x + s - 2, y + s - 2, 46, 50, 2), tag);
  }
  addOptionalItems(b, S, solids);
  // Light fittings (positions from the spec; fittings themselves are generic).
  const lights = [];
  for (const [name, x, y, kind, h] of S.lights) {
    if (kind === 'pendant') {
      b.add('Black', worldCylinder(x, y, 0.4, 150, h));
      b.add('Lamp', worldCylinder(x, y, 22, 140, 152, undefined, 48));
      lights.push({ name, x, y, z: 138, kind });
    } else {
      b.add('Steel', worldCylinder(x, y, 5.5, h - 1.2, h - 0.6, undefined, 24));
      b.add('Lamp', worldCylinder(x, y, 4.5, h - 1.4, h - 1.1, undefined, 24));
      lights.push({ name, x, y, z: h - 3, kind });
    }
  }
  // `batch` keeps its pieces so objects can be re-bucketed when one gets its own material (see Scene).
  return { batch: b, glass: glass.merged(), plants, lights };
}
