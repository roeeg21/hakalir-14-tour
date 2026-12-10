import * as THREE from 'three';
import { CM, FLOOR_Y, norm, ROOM_HE, PLAN_UP_BEARING } from './plan.js';

const ORDER = ['Entry', 'Entry_Hall', 'Living', 'Dining', 'Kitchen', 'Master_Bedroom', 'EnSuite', 'Bedroom2', 'Bedroom3', 'Bathroom', 'Bath1', 'Bath3', 'WC_Laundry', 'Service_Balcony'];
const EYE = 155, LOOK = 105;
const W = (x, y, z) => new THREE.Vector3(x * CM, FLOOR_Y + z * CM, y * CM);

const roomOf = (S, x, y) => S.rooms.find(([, , , , rects]) => rects.some((r) => { const [a, b, c, d] = norm(r); return x >= a && x <= c && y >= b && y <= d; }));

function compass(bearing) {
  const b = ((bearing % 360) + 360) % 360;
  return ['צפון', 'צפון־מזרח', 'מזרח', 'דרום־מזרח', 'דרום', 'דרום־מערב', 'מערב', 'צפון־מערב'][Math.round(b / 45) % 8];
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
      out.push({ name, width: Math.round(alongX ? c - a : d - b), h: r[5] - r[4], faces: compass(dirPlan + PLAN_UP_BEARING), bearing: Math.round((dirPlan + PLAN_UP_BEARING) % 360) });
      break;
    }
  }
  return out;
}

const tallFurniture = (S) => S.furn.flatMap(([, , parts]) => parts.filter((p) => p[0] !== 'c' && p[5] > 60).map((p) => norm(p.slice(0, 4))));

function autoCamera(S, rects) {
  let big = rects.map(norm).sort((u, v) => (v[2] - v[0]) * (v[3] - v[1]) - (u[2] - u[0]) * (u[3] - u[1]))[0];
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
  const eye = corners[i], tgt = corners[(i + 2) % 4];
  return [eye, tgt];
}

export function buildStops(S, labels) {
  const stops = [];
  const cx = 454, cy = 600;
  const totalArea = labels.filter((l) => l.id !== 'Service_Balcony').reduce((s, l) => s + l.area, 0);

  // 1. Street: on HaKalir (OSM centreline x≈-20 m), west sidewalk, looking at the building's street end.
  const away = new THREE.Vector2(-1, 0.35).normalize();
  {
    stops.push({ key: 'street', kind: 'exterior', title: 'רחוב הקליר 14', sub: 'מבט מהמדרכה ברחוב הקליר', eye: W(-2430, -1600, 170 - FLOOR_Y * 100), target: W(-1500, 900, 250), fov: 55,
      facts: [['גובה הדירה', '3.00 מ׳ מעל הרחוב (הערכה)'], ['כיוון חזית התוכנית', `${PLAN_UP_BEARING}° מצפון (OSM)`]] });
    // 2. Aerial
    stops.push({ key: 'aerial', kind: 'exterior', title: S.title, sub: S.summary, eye: W(cx + away.x * 1500 + 700, cy + away.y * 1500 - 600, 1700), target: W(cx, cy, 0), fov: 40,
      facts: [['שטח חדרים', `${totalArea.toFixed(1)} מ״ר (מחושב מהשרטוט)`], ['גובה תקרה', '2.72 מ׳ (מאומת)'], ['חדרים', String(labels.length)]] });
  }

  // 3. Rooms
  const camByRoom = {};
  for (const [, [eye, tgt]] of Object.entries(S.cams)) {
    const r = roomOf(S, tgt[0], tgt[1]);
    if (r && !camByRoom[r[0]]) camByRoom[r[0]] = [eye, tgt];
  }
  for (const id of ORDER) {
    const room = S.rooms.find((r) => r[0] === id);
    if (!room) continue;
    const [, , h, finish, rects] = room;
    const [eye, tgt] = autoCamera(S, rects);
    const lab = labels.find((l) => l.id === id);
    const small = lab.area < 9;
    const win = roomWindows(S, rects);
    const facts = [['שטח', `${lab.area.toFixed(1)} מ״ר`], ['גובה תקרה', `${(h / 100).toFixed(2)} מ׳`], ['ריצוף', { terrazzo: 'טרצו', oak: 'פרקט אלון', tile: 'אריחים' }[finish]]];
    if (win.length) facts.push(['חלונות', win.map((w) => `${w.faces} ${w.width} ס״מ`).join(' · ')]);
    // Window-to-floor ratio -> exposure compensation (small-windowed rooms get more, like a photographer would).
    const glazed = win.reduce((a, w) => a + w.width * (w.h ?? 150), 0) / 1e4;
    const ratio = glazed / lab.area;
    const ev = THREE.MathUtils.clamp(0.45 / Math.max(ratio, 0.03), 1, 5);
    stops.push({ key: id, kind: 'room', title: ROOM_HE[id] ?? id, sub: room[1], eye: W(eye[0], eye[1], EYE), target: W(tgt[0], tgt[1], LOOK), fov: small ? 68 : 58, facts, ev });
  }

  // 4. Plan
  stops.push({ key: 'plan', kind: 'plan', title: 'התוכנית', sub: 'מבט על · התקרות הוסרו', eye: W(cx, cy + 1, 2400), target: W(cx, cy, 0), fov: 34,
    facts: [['מקור', 'גיליון 1:50, לוינברג אדריכלים'], ['דיוק קירות', '±2 ס״מ'], ['שינויים בתכנון', 'אין']] });
  return stops;
}

const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const bez = (p0, p1, p2, p3, t, out) => {
  const u = 1 - t;
  return out.set(0, 0, 0).addScaledVector(p0, u * u * u).addScaledVector(p1, 3 * u * u * t).addScaledVector(p2, 3 * u * t * t).addScaledVector(p3, t * t * t);
};
const HOLD = 0.32;
const center = W(454, 600, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();

// t in [0, stops.length-1]: holds at each stop, then flies to the next. Between rooms the camera lifts
// out through the (cut-away) ceiling and drops into the next room, like an architectural film.
export function sampleCamera(stops, t, outEye, outTarget) {
  const n = stops.length;
  t = Math.max(0, Math.min(n - 1, t));
  const s = Math.min(n - 2, Math.floor(t)), f = t - s;
  const A = stops[s], B = stops[s + 1] ?? A;
  const evA = A.ev ?? 1, evB = B.ev ?? 1;
  if (f <= HOLD || A === B) { outEye.copy(A.eye); outTarget.copy(A.target); return { fov: A.fov, active: s, ev: evA }; }
  const u = ease((f - HOLD) / (1 - HOLD));
  const fov = A.fov + (B.fov - A.fov) * u;
  const ev = evA + (evB - evA) * u;
  if (A.kind === 'room' || B.kind === 'room') {
    const lift = FLOOR_Y + 7.5;
    _a.copy(A.eye).lerp(center, 0.25).setY(Math.max(lift, A.eye.y));
    _b.copy(B.eye).lerp(center, 0.25).setY(Math.max(lift, B.eye.y));
    bez(A.eye, _a, _b, B.eye, u, outEye);
    _c.copy(A.target).lerp(center, 0.6); _d.copy(B.target).lerp(center, 0.6);
    bez(A.target, _c, _d, B.target, u, outTarget);
  } else {
    outEye.copy(A.eye).lerp(B.eye, u);
    outTarget.copy(A.target).lerp(B.target, u);
  }
  return { fov, active: u > 0.5 ? s + 1 : s, ev };
}
