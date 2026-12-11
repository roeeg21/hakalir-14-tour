import * as THREE from 'three';
import { CM, FLOOR_Y, norm, ROOM_HE, PLAN_UP_BEARING } from './plan.js';
import { ROOM_EN, t as tr } from './i18n.js';

const ORDER = ['Entry', 'Entry_Hall', 'Living', 'Dining', 'Kitchen', 'Master_Bedroom', 'EnSuite', 'Bedroom2', 'Bedroom3', 'Bathroom', 'Bath1', 'Bath3', 'WC_Laundry', 'Service_Balcony'];
export const EYE_CM = 155;
const LOOK = 105;
const W = (x, y, z) => new THREE.Vector3(x * CM, FLOOR_Y + z * CM, y * CM);

const roomOf = (S, x, y) => S.rooms.find(([, , , , rects]) => rects.some((r) => { const [a, b, c, d] = norm(r); return x >= a && x <= c && y >= b && y <= d; }));
export const roomName = (id, lang) => (lang === 'en' ? ROOM_EN[id] : ROOM_HE[id]) ?? id;

function compassIdx(bearing) {
  const b = ((bearing % 360) + 360) % 360;
  return Math.round(b / 45) % 8;
}

function roomWindows(S, rects) {
  const out = [];
  for (const [name, ...r] of S.windows) {
    const [a, b, c, d] = norm(r.slice(0, 4));
    for (const rr of rects) {
      const [p, q, s, t] = norm(rr);
      const alongX = c - a >= d - b;
      // touches the room edge (≤35 cm, wall thickness) and overlaps it along the window's length by ≥20 cm
      const touch = a <= s + 35 && c >= p - 35 && b <= t + 35 && d >= q - 35;
      const overlap = alongX ? Math.min(c, s) - Math.max(a, p) : Math.min(d, t) - Math.max(b, q);
      if (!touch || overlap < 20) continue;
      const cx = (p + s) / 2, cy = (q + t) / 2;
      const dirPlan = alongX ? ((b + d) / 2 < cy ? 0 : 180) : ((a + c) / 2 > cx ? 90 : 270);
      out.push({ name, width: Math.round(alongX ? c - a : d - b), h: r[5] - r[4], dir: compassIdx(dirPlan + PLAN_UP_BEARING), bearing: Math.round((dirPlan + PLAN_UP_BEARING) % 360) });
      break;
    }
  }
  return out;
}

const tallFurniture = (S) => S.furn.flatMap(([, , parts]) => parts.filter((p) => p[0] !== 'c' && p[5] > 60).map((p) => norm(p.slice(0, 4))));

function autoCamera(S, rects) {
  const big = rects.map(norm).sort((u, v) => (v[2] - v[0]) * (v[3] - v[1]) - (u[2] - u[0]) * (u[3] - u[1]))[0];
  const [a, b, c, d] = big, ins = Math.min(30, (c - a) / 4, (d - b) / 4);
  const corners = [[a + ins, b + ins], [c - ins, b + ins], [c - ins, d - ins], [a + ins, d - ins]];
  const doors = S.doors.map(([, ...r]) => { const [p, q, s, t] = norm(r); return [(p + s) / 2, (q + t) / 2]; });
  const blocked = tallFurniture(S);
  const score = ([x, y]) => {
    const dd = Math.min(...doors.map(([u, v]) => Math.hypot(u - x, v - y)));
    const inF = blocked.some(([p, q, s, t]) => x > p - 15 && x < s + 15 && y > q - 15 && y < t + 15);
    return dd + (inF ? 1e5 : 0);
  };
  const i = corners.map((p, k) => [score(p), k]).sort((u, v) => u[0] - v[0])[0][1];
  return [corners[i], corners[(i + 2) % 4], big];
}

export function buildStops(S, labels, lang = 'he') {
  const L = tr(lang);
  const stops = [];
  const cx = 454, cy = 600;
  const totalArea = labels.filter((l) => l.id !== 'Service_Balcony').reduce((s, l) => s + l.area, 0);

  // 1. Street: on HaKalir (OSM centreline x≈-20 m), west sidewalk, looking at the building's street end.
  const away = new THREE.Vector2(-1, 0.35).normalize();
  stops.push({ key: 'street', kind: 'exterior', title: L.street, sub: L.streetSub, eye: W(-2430, -1600, 170 - FLOOR_Y * 100), target: W(-1500, 900, 250), fov: 55,
    facts: [[L.aptLevel, L.aptLevelV], [L.planBearing, L.fromNorth(PLAN_UP_BEARING)]] });
  // 2. Aerial
  stops.push({ key: 'aerial', kind: 'exterior', title: lang === 'en' ? `Option ${S.id}` : S.title, sub: lang === 'en' ? S.summaryEn ?? S.summary : S.summary,
    eye: W(cx + away.x * 1500 + 700, cy + away.y * 1500 - 600, 1700), target: W(cx, cy, 0), fov: 40,
    facts: [[L.roomsArea, `${totalArea.toFixed(1)} ${L.sqm} ${L.computed}`], [L.ceiling, L.ceilingV], [L.roomCount, String(labels.length)]] });

  // 3. Rooms
  for (const id of ORDER) {
    const room = S.rooms.find((r) => r[0] === id);
    if (!room) continue;
    const [, , h, finish, rects] = room;
    const [eye, tgt, big] = autoCamera(S, rects);
    const lab = labels.find((l) => l.id === id);
    const small = lab.area < 9;
    const win = roomWindows(S, rects);
    const facts = [[L.area, `${lab.area.toFixed(1)} ${L.sqm}`], [L.ceiling, `${(h / 100).toFixed(2)} ${L.m}`], [L.floor, L.floorNames[finish]]];
    if (win.length) facts.push([L.windows, win.map((w) => `${L.compass[w.dir]} ${w.width} ${L.cm}`).join(' · ')]);
    // Window-to-floor ratio -> exposure compensation (small-windowed rooms get more, like a photographer would).
    const glazed = win.reduce((a, w) => a + w.width * (w.h ?? 150), 0) / 1e4;
    const ev = THREE.MathUtils.clamp(0.45 / Math.max(glazed / lab.area, 0.03), 1, 5);
    stops.push({ key: id, kind: 'room', room: id, rect: big, height: h, title: roomName(id, lang), sub: lang === 'en' ? room[1] : roomName(id, 'en'),
      eye: W(eye[0], eye[1], EYE_CM), target: W(tgt[0], tgt[1], LOOK), fov: small ? 68 : 58, facts, ev });
  }

  // 4. Plan
  stops.push({ key: 'plan', kind: 'plan', title: L.plan, sub: L.planSub, eye: W(cx, cy + 1, 2400), target: W(cx, cy, 0), fov: 34,
    facts: [[L.source, L.sourceV], [L.wallAcc, L.wallAccV], [L.changes, L.changesV]] });
  return stops;
}

// ---------------------------------------------------------------------------------------------------------
// Camera path. t in [0, stops.length-1]: the camera holds at each stop for HOLD of the interval, then flies.
// A flight is one continuous arc: the camera rises out through the cut-away ceiling, crosses above the wall tops and
// drops into the next room (clearance checked for every pair of stops in tests/path.mjs). The whole flight is driven
// by one smootherstep, so the camera only comes to rest at the two ends: no stop-and-go between rise, travel and
// descent (the previous three-segment path halted twice mid-flight).
const smooth = (a, b, x) => { const u = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
const smoother = (x) => x * x * x * (x * (x * 6 - 15) + 10);
export const HOLD = 0.12;
const _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3(), _dm = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Vector3();

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Direction blend that never flips: spherical interpolation between two view directions.
function slerpDir(a, b, u, out) {
  const dot = THREE.MathUtils.clamp(a.dot(b), -1, 1);
  const th = Math.acos(dot);
  if (th < 1e-4) return out.copy(a);
  const s = Math.sin(th);
  return out.copy(a).multiplyScalar(Math.sin((1 - u) * th) / s).addScaledVector(b, Math.sin(u * th) / s).normalize();
}

// Height of the arc above the eyes (metres), growing with the distance flown.
export const liftFor = (dist) => Math.max(2.8, 2.2 + 0.25 * dist);

// k in [0,1] -> eye. Height is one smooth arc, lerp(yA, yB) + H·sin(πk), so the camera is always rising or falling
// (it never parks mid-flight); sideways travel is confined to the middle of the flight for rooms, k in [0.2, 0.8],
// where the arc is already ≥ 0.59·H ≥ 1.65 m above eye height, i.e. above the 2.72 m walls.
export function flightPoint(A, B, k, out) {
  const d = Math.hypot(B.eye.x - A.eye.x, B.eye.z - A.eye.z), H = liftFor(d);
  const h = smooth(A.kind === 'room' ? 0.2 : 0, B.kind === 'room' ? 0.8 : 1, k);
  const y = THREE.MathUtils.lerp(A.eye.y, B.eye.y, k) + H * Math.sin(Math.PI * k);
  return out.set(THREE.MathUtils.lerp(A.eye.x, B.eye.x, h), y, THREE.MathUtils.lerp(A.eye.z, B.eye.z, h));
}

export function sampleCamera(stops, t, outEye, outTarget, { reduced = false } = {}) {
  const n = stops.length;
  t = Math.max(0, Math.min(n - 1, t));
  const s = Math.min(n - 2, Math.floor(t)), f = t - s;
  const A = stops[s], B = stops[s + 1] ?? A;
  const evA = A.ev ?? 1, evB = B.ev ?? 1;
  if (f <= HOLD || A === B) { outEye.copy(A.eye); outTarget.copy(A.target); return { fov: A.fov, active: s, ev: evA, u: 0 }; }
  let u = (f - HOLD) / (1 - HOLD);
  if (reduced) u = u < 0.5 ? 0 : 1; // prefers-reduced-motion: cut instead of fly
  const k = smoother(u);
  const fov = A.fov + (B.fov - A.fov) * smooth(0.15, 0.85, k);
  const ev = evA + (evB - evA) * smooth(0.15, 0.85, k);
  const dA = _d1.copy(A.target).sub(A.eye).normalize();
  const dB = _d2.copy(B.target).sub(B.eye).normalize();
  if (A.kind === 'room' || B.kind === 'room') {
    flightPoint(A, B, k, outEye);
    // View: heading turns smoothly from A's view, through the direction of travel, to B's view (Bézier on unwrapped
    // angles, so the shortest turns and no sudden spin); while above the walls the view tilts down towards the
    // destination room, so you always see where you are going. (A look-at point that passed under the camera made the
    // view spin by up to 136° in a frame, measured in tests/orient.mjs.)
    const yawA = Math.atan2(dA.x, dA.z), yawB = Math.atan2(dB.x, dB.z);
    const yawT = Math.atan2(B.eye.x - A.eye.x, B.eye.z - A.eye.z);
    let d1 = wrapAngle(yawT - yawA);
    if (Math.abs(d1) > 2.6) {
      // Near U-turn: either way is about as long, so turn towards the inside of the flat (the side facing the
      // midpoint of both rooms' view targets) instead of sweeping across an outside wall.
      const cx = (A.target.x + B.target.x) / 2 - A.eye.x, cz = (A.target.z + B.target.z) / 2 - A.eye.z;
      const alt = d1 - Math.sign(d1) * 2 * Math.PI;
      const score = (d) => Math.sin(yawA + d / 2) * cx + Math.cos(yawA + d / 2) * cz;
      if (score(alt) > score(d1)) d1 = alt;
    }
    const a1 = yawA + d1, a2 = a1 + wrapAngle(yawB - a1), k1 = 1 - k;
    const yaw = k1 * k1 * yawA + 2 * k * k1 * a1 + k * k * a2;
    const pA = Math.asin(THREE.MathUtils.clamp(dA.y, -1, 1)), pB = Math.asin(THREE.MathUtils.clamp(dB.y, -1, 1));
    const hDest = Math.hypot(B.eye.x - outEye.x, B.eye.z - outEye.z), above = outEye.y - FLOOR_Y - 0.5;
    const pDest = -Math.atan2(above, Math.max(hDest, 0.45 * above)); // ≤ ~66° down
    const w = smooth(0.15, 0.9, outEye.y - Math.max(A.eye.y, B.eye.y)); // metres climbed above eye height
    const pitch = THREE.MathUtils.lerp(THREE.MathUtils.lerp(pA, pB, k), pDest, w);
    outTarget.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(3).add(outEye);
  } else {
    outEye.copy(A.eye).lerp(B.eye, k);
    const dist = THREE.MathUtils.lerp(A.target.distanceTo(A.eye), B.target.distanceTo(B.eye), k);
    outTarget.copy(outEye).addScaledVector(slerpDir(dA, dB, k, _p), dist);
  }
  return { fov, active: u > 0.5 ? s + 1 : s, ev, u };
}

// ---------------------------------------------------------------------------------------------------------
// Walk-mode collision: plan-space (cm) circle vs wall/column/window rectangles and tall furniture, and the
// walker must stay inside the apartment (union of room rectangles and door openings).
export function buildWalkMap(S, colliders) {
  const solid = colliders.map(norm);
  for (const r of tallFurniture(S)) solid.push(r);
  const free = [];
  for (const [, , , , rects] of S.rooms) for (const r of rects) free.push(norm(r));
  for (const [name, ...r] of S.doors) if (name !== 'Entry') free.push(norm(r)); // the entry door leads out of the flat
  return { solid, free };
}

const RADIUS = 22; // cm
export function walkValid(map, x, y) {
  if (!map.free.some(([a, b, c, d]) => x >= a - 2 && x <= c + 2 && y >= b - 2 && y <= d + 2)) return false;
  for (const [a, b, c, d] of map.solid) {
    const dx = Math.max(a - x, 0, x - c), dy = Math.max(b - y, 0, y - d);
    if (dx * dx + dy * dy < RADIUS * RADIUS) return false;
  }
  return true;
}

// Nearest valid point (spiral search) for spawning the walker in a room.
export function walkSpawn(map, x, y) {
  if (walkValid(map, x, y)) return [x, y];
  for (let r = 10; r < 300; r += 10) for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    if (walkValid(map, px, py)) return [px, py];
  }
  return [x, y];
}
