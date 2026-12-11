// Camera orientation check (no browser): for every flight between two rooms in options A, B and C, while the camera is
// above the walls, at least one of the two rooms should be on screen, and the view must never spin (max turn per 1%
// of a flight). Usage: node tests/orient.mjs
import fs from 'node:fs';
import * as THREE from 'three';
globalThis.document ??= { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) };
const { buildShell } = await import('../src/lib/shell.js');
const { buildStops, sampleCamera } = await import('../src/lib/tour.js');
const { CM, FLOOR_Y, norm } = await import('../src/lib/plan.js');
const OPTIONS = JSON.parse(fs.readFileSync(new URL('../src/data/options.json', import.meta.url)));
const cam = new THREE.PerspectiveCamera(58, 16 / 10, 0.05, 2000), eye = new THREE.Vector3(), tgt = new THREE.Vector3();
const fr = new THREE.Frustum(), m = new THREE.Matrix4();
let lost = 0, total = 0, worst = [], maxTurn = 0; const prevQ = new THREE.Quaternion();
for (const id of ['A', 'B', 'C']) {
  const S = OPTIONS[id], stops = buildStops(S, buildShell(S).labels, 'en');
  const centre = (st) => { if (st.kind !== 'room') return null; const r = S.rooms.find((x) => x[0] === st.room); const rs = r[4].map(norm); const big = rs.sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))[0]; return new THREE.Vector3((big[0] + big[2]) / 2 * CM, FLOOR_Y + 0.5, (big[1] + big[3]) / 2 * CM); };
  for (let i = 0; i < stops.length - 1; i++) {
    const cA = centre(stops[i]), cB = centre(stops[i + 1]);
    if (!cA || !cB) continue;
    let l = 0, n = 0;
    for (let j = 1; j < 100; j++) {
      const r = sampleCamera(stops, i + j / 100, eye, tgt);
      cam.fov = r.fov; cam.updateProjectionMatrix(); cam.position.copy(eye); cam.lookAt(tgt); cam.updateMatrixWorld();
      if (j > 1) maxTurn = Math.max(maxTurn, prevQ.angleTo(cam.quaternion) * 180 / Math.PI); prevQ.copy(cam.quaternion);
      fr.setFromProjectionMatrix(m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      const seeA = fr.containsPoint(cA), seeB = fr.containsPoint(cB);
      if (eye.y < FLOOR_Y + 2.72) continue; // inside a room: you see the room itself
      n++; if (!seeA && !seeB) l++;
    }
    lost += l; total += n; worst.push([`${id} ${stops[i].key}->${stops[i + 1].key}`, Math.round(100 * l / n)]);
  }
}
worst.sort((a, b) => b[1] - a[1]);
const lostPct = 100 * lost / total;
console.log(`max view turn per 1% of flight: ${maxTurn.toFixed(1)}°`);
console.log(`neither room in view: ${(100 * lost / total).toFixed(1)}% of flight frames; worst`, worst.slice(0, 5));
// Thresholds: the previous flight design measured 6.3° / 36.9%; a look-at point passing under the camera gave 136°.
if (maxTurn > 15 || lostPct > 5) { console.log('FAIL: camera flight loses orientation'); process.exit(1); }
console.log('ok: flights keep their bearings');
