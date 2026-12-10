import * as THREE from 'three';
import SITE from '../data/site.json';
import { Batch, worldBox, extrudeFootprint, ribbon } from './geometry.js';
import { CM, FLOOR_Y, WALL_H, hash01, pointInPoly } from './plan.js';

// Surroundings. VERIFIED: footprints + street centrelines (OpenStreetMap). ESTIMATED: every height,
// street widths, the host building's storeys, and the trees (illustrative only, not surveyed).
export const SITE_NOTES = {
  host: 'בניין הקליר 14: קונטור OSM מאומת, מספר קומות (4) וגובה – הערכה',
  neighbours: 'בניינים שכנים: קונטור OSM מאומת, גובה 10.5–13.5 מ׳ – הערכה (אין תגית גובה ב־OSM ברדיוס 100 מ׳)',
  streets: 'צירי רחובות מ־OSM, רוחב כביש 6 מ׳ ומדרכות – הערכה',
  trees: 'עצים להמחשה בלבד – לא נמדדו',
};

const HOST = SITE.buildings.find((b) => b.host);

// ILLUSTRATIVE window rows on neighbouring facades (positions are not surveyed): 1.4 x 1.5 m every 3.5 m, per 3 m storey.
function addWindows(batch, pts, h) {
  const ccw = pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + (p[0] * q[1] - q[0] * p[1]); }, 0) > 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    const L = Math.hypot(x2 - x1, y2 - y1) * CM;
    if (L < 4) continue;
    const ux = (x2 - x1) * CM / L, uz = (y2 - y1) * CM / L;
    let nx = uz, nz = -ux; if (!ccw) { nx = -nx; nz = -nz; }
    const n = Math.floor((L - 1) / 3.5), pad = (L - n * 3.5) / 2 + 1.75;
    for (let f = 1; f * 3 + 2 < h; f++) for (let k = 0; k < n; k++) {
      const t = pad + k * 3.5, cx = x1 * CM + ux * t + nx * 0.02, cz = y1 * CM + uz * t + nz * 0.02;
      const g = new THREE.BoxGeometry(1.4, 1.5, 0.06);
      g.rotateY(Math.atan2(-uz, ux));
      g.translate(cx, f * 3 + 1.0, cz);
      batch.add('NeighbourGlass', g);
    }
  }
}

export function buildSite() {
  const lo = new Batch(), up = new Batch();
  // Host building (ESTIMATED massing): ground storey, the rest of our storey, upper storeys.
  lo.add('Facade', extrudeFootprint(HOST.pts, 0, FLOOR_Y - 0.25));
  // (the strip south of the apartment is left open: the plan has windows on that wall)
  for (const r of [[-1702, 67, 0, 1437], [0, 771, 171, 1192]]) lo.add('Facade', worldBox(...r, -25, WALL_H));
  up.add('Facade', extrudeFootprint(HOST.pts, FLOOR_Y + 3.0, 12.0));
  // Neighbours
  const nb = new Batch();
  for (const b of SITE.buildings) {
    if (b.host) continue;
    const h = [10.5, 12.0, 13.5][Math.floor(hash01(b.id) * 3)];
    nb.add('Neighbour', extrudeFootprint(b.pts, 0, h));
    addWindows(nb, b.pts, h);
  }
  // Streets
  const st = new Batch();
  const ground = new THREE.PlaneGeometry(320, 320).rotateX(-Math.PI / 2).translate(0, -0.02, 6);
  st.add('Ground', ground);
  for (const r of SITE.roads) {
    const w = r.type === 'service' ? 4 : 6;
    st.add('Sidewalk', ribbon(r.pts, w + 6, 0.0));
    st.add('Asphalt', ribbon(r.pts, w, 0.015));
  }
  // Illustrative street trees along HaKalir
  const tr = new Batch();
  const inBuilding = (x, y) => SITE.buildings.some((b) => pointInPoly(x, y, b.pts));
  for (const r of SITE.roads.filter((r) => r.name === 'HaKalir')) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x1, y1] = r.pts[i], [x2, y2] = r.pts[i + 1];
      const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
      for (let s = 450; s < L; s += 900) for (const side of [1, -1]) {
        const x = x1 + ux * s - uy * 430 * side, y = y1 + uy * s + ux * 430 * side;
        if (inBuilding(x, y)) continue;
        const k = hash01(`${x}|${y}`);
        const trunk = new THREE.CylinderGeometry(0.12, 0.18, 3.2, 8).translate(x * CM, 1.6, y * CM);
        tr.add('Trunk', trunk);
        const crown = new THREE.IcosahedronGeometry(2.2 + k * 0.8, 1).scale(1, 0.8, 1).translate(x * CM, 4.4 + k, y * CM);
        tr.add('TreeLeaf', crown);
        const crown2 = new THREE.IcosahedronGeometry(1.5 + k * 0.5, 1).translate(x * CM + 0.8, 5.6 + k, y * CM - 0.6);
        tr.add('TreeLeaf', crown2);
      }
    }
  }
  return { lower: lo.merged(), upper: up.merged(), neighbours: nb.merged(), streets: st.merged(), trees: tr.merged() };
}

// Nearest point on HaKalir to the apartment, for the street-view opening shot.
export function streetViewpoint() {
  const tx = 700, ty = 600;
  let best = null;
  for (const r of SITE.roads.filter((r) => r.name === 'HaKalir')) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x1, y1] = r.pts[i], [x2, y2] = r.pts[i + 1];
      const dx = x2 - x1, dy = y2 - y1;
      const t = Math.max(0, Math.min(1, ((tx - x1) * dx + (ty - y1) * dy) / (dx * dx + dy * dy)));
      const px = x1 + dx * t, py = y1 + dy * t, d = Math.hypot(px - tx, py - ty);
      if (!best || d < best.d) best = { x: px, y: py, d, ux: dx / Math.hypot(dx, dy), uy: dy / Math.hypot(dx, dy) };
    }
  }
  return best;
}
export const ROADS = SITE.roads;
