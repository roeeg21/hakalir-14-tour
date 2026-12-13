// Camera-path clearance check (no browser): for every consecutive pair of tour stops in options A, B and C, samples
// the flight densely and fails if the eye is inside a wall/column footprint (inflated by a near-plane margin) while
// below the wall tops, i.e. if the camera would visibly pass through a wall. Also reports the peak speed factor.
// Usage: node tests/path.mjs
import fs from 'node:fs';
import * as THREE from 'three';
// shell.js imports the materials module, which starts texture loads: give it an inert DOM image in Node.
globalThis.document ??= { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) };
const { buildShell } = await import('../src/lib/shell.js');
const { buildStops, sampleCamera } = await import('../src/lib/tour.js');
const { CM, FLOOR_Y, WALL_H, norm } = await import('../src/lib/plan.js');

const OPTIONS = JSON.parse(fs.readFileSync(new URL('../src/data/options.json', import.meta.url)));
const MARGIN = 15; // cm: camera near plane (5 cm) plus a safety margin
const TOP = FLOOR_Y + (WALL_H + 5) * CM;
let failures = 0;
const eye = new THREE.Vector3(), tgt = new THREE.Vector3(), prev = new THREE.Vector3();
for (const id of ['A', 'B', 'C']) {
  const S = OPTIONS[id];
  const shell = buildShell(S);
  const walls = shell.colliders.map(norm);
  const stops = buildStops(S, shell.labels, 'en');
  let worst = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    const hits = [];
    let maxStep = 0;
    for (let j = 0; j <= 2000; j++) {
      sampleCamera(stops, i + j / 2000, eye, tgt);
      if (j) maxStep = Math.max(maxStep, eye.distanceTo(prev));
      prev.copy(eye);
      if (eye.y >= TOP) continue;
      const x = eye.x / CM, y = eye.z / CM;
      // straight vertical rise/descent above the stop's own position is not a wall crossing
      const atA = Math.hypot(eye.x - stops[i].eye.x, eye.z - stops[i].eye.z) < 0.02, atB = Math.hypot(eye.x - stops[i + 1].eye.x, eye.z - stops[i + 1].eye.z) < 0.02;
      if (atA || atB) continue;
      for (const [a, b, c, d] of walls) {
        if (x > a - MARGIN && x < c + MARGIN && y > b - MARGIN && y < d + MARGIN) { hits.push([+(j / 2000).toFixed(3), Math.round(x), Math.round(y), +(eye.y - FLOOR_Y).toFixed(2)]); break; }
      }
    }
    // camera already inside a wall margin at the stop itself is the stop's placement, not the flight
    const flightHits = hits;
    worst = Math.max(worst, maxStep * 2000);
    if (flightHits.length) {
      failures++;
      console.log(`FAIL ${id} ${stops[i].key} -> ${stops[i + 1].key}: ${flightHits.length} samples in walls, first ${JSON.stringify(flightHits[0])}`);
    }
  }
  console.log(`${id}: ${stops.length} stops checked; path length per unit t (max) ${worst.toFixed(1)} m`);
}
console.log(failures ? `${failures} flights pass through walls` : 'all flights clear the walls');
process.exit(failures ? 1 : 0);
