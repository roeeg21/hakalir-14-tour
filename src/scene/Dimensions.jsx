// Dimensions overlay: measurement lines (one LineSegments per kind) and text labels as sprites that keep a constant
// size on screen and are hidden behind walls like the rest of the model (depth-tested), so only what is in view reads.
import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { CM, FLOOR_Y, WALL_H } from '../lib/plan.js';
import { roomAt } from '../lib/dims.js';

const W = (x, y, z) => [x * CM, FLOOR_Y + z * CM, y * CM];
const STYLE = {
  wall: { line: '#9a5b25', bg: 'rgba(154,91,37,0.94)', fg: '#ffffff' },
  room: { line: '#2b5c8a', bg: 'rgba(43,92,138,0.94)', fg: '#ffffff' },
  furn: { line: '#1f2428', bg: 'rgba(250,248,244,0.96)', fg: '#1f2428' },
};
const PX = 15; // label text height on screen, CSS px
const _v = new THREE.Vector3();

function label(text, kind, dpr) {
  const s = STYLE[kind], fs = Math.round(PX * dpr * 1.6), pad = Math.round(fs * 0.45);
  const c = document.createElement('canvas'), g = c.getContext('2d');
  g.font = `600 ${fs}px Inter, system-ui, sans-serif`;
  const w = Math.ceil(g.measureText(text).width) + pad * 2, h = Math.round(fs * 1.5);
  c.width = w; c.height = h;
  g.font = `600 ${fs}px Inter, system-ui, sans-serif`;
  g.fillStyle = s.bg; g.beginPath(); g.roundRect(0, 0, w, h, h * 0.22); g.fill();
  if (kind === 'furn') { g.strokeStyle = 'rgba(31,36,40,0.35)'; g.lineWidth = Math.max(1, dpr); g.stroke(); }
  g.fillStyle = s.fg; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(text, w / 2, h / 2 + fs * 0.04);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  const m = new THREE.SpriteMaterial({ map: t, sizeAttenuation: false, depthWrite: false, depthTest: false, toneMapped: false, transparent: true });
  const sp = new THREE.Sprite(m);
  sp.userData.aspect = w / h; sp.renderOrder = 30;
  return sp;
}

// focus: the room being shown (tour stop); otherwise the room the camera stands in.
export default function Dimensions({ S, items, show, dpr = 1, avoid = null, focus = null }) {
  const group = useMemo(() => {
    const g = new THREE.Group(); g.name = 'Dimensions';
    if (typeof document === 'undefined') return g;
    const segs = { wall: [], room: [], furn: [] };
    for (const it of items) {
      if (!show[it.kind]) continue;
      if (it.kind === 'furn') {
        const [a, b, c, d, z1, z2] = it.box, P = [[a, b], [c, b], [c, d], [a, d]];
        for (let i = 0; i < 4; i++) { const [x, y] = P[i], [u, v] = P[(i + 1) % 4]; segs.furn.push(W(x, y, z2 + 0.5), W(u, v, z2 + 0.5), W(x, y, z1 + 0.5), W(u, v, z1 + 0.5)); segs.furn.push(W(x, y, z1 + 0.5), W(x, y, z2 + 0.5)); }
      } else {
        segs[it.kind].push(W(...it.a), W(...it.b));
        for (let i = 0; i < 4; i += 2) segs[it.kind].push(W(...it.ticks[i]), W(...it.ticks[i + 1]));
      }
      const sp = label(it.text, it.kind, dpr);
      sp.position.set(...W(...it.at));
      sp.userData.prio = { room: 0, wall: 1, furn: 2 }[it.kind];
      sp.userData.room = it.room ?? null;
      g.add(sp);
    }
    for (const [kind, pts] of Object.entries(segs)) {
      if (!pts.length) continue;
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
      const mat = new THREE.LineBasicMaterial({ color: STYLE[kind].line, transparent: true, opacity: kind === 'furn' ? 0.55 : 0.95, depthWrite: false, toneMapped: false });
      const ls = new THREE.LineSegments(geo, mat); ls.renderOrder = 29;
      g.add(ls);
    }
    return g;
  }, [items, show, dpr]);

  const invalidate = useThree((st) => st.invalidate);
  useEffect(() => { invalidate(); }, [invalidate, focus, group]); // re-place labels when the focused room changes
  useEffect(() => () => group.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }), [group]);

  // Constant on-screen size: sprite scale is in units of the view's height at depth 1 (sizeAttenuation off).
  // Declutter: rooms first, then walls, then furniture, nearest first; a label that would overlap one already
  // placed on screen is hidden for this frame.
  const sprites = useMemo(() => group.children.filter((o) => o.isSprite), [group]);
  useFrame(({ camera, size }) => {
    const k = (2 * PX * 1.5) / (size.height * camera.projectionMatrix.elements[5]);
    const h = PX * 1.5 + 4, placed = [];
    // Inside the apartment (below the ceiling) labels are drawn on top of everything, so only those of the room
    // the camera is in are shown; wall lengths only from above the walls (they sit at the top of the wall).
    const inside = camera.position.y < FLOOR_Y + WALL_H * CM - 0.05;
    const here = inside ? focus ?? roomAt(S, camera.position.x / CM, camera.position.z / CM) : null;
    // screen space already taken by other labels (e.g. the room names in plan view): [world position, w px, h px]
    for (const [p, aw, ah] of avoid ?? []) {
      _v.copy(p).project(camera);
      if (_v.z < 1) { const x = (_v.x + 1) * 0.5 * size.width, y = (1 - _v.y) * 0.5 * size.height; placed.push([x - aw / 2, y - ah / 2, x + aw / 2, y + ah / 2]); }
    }
    for (const o of sprites) {
      o.scale.set(k * o.userData.aspect, k, 1);
      _v.copy(o.position).applyMatrix4(camera.matrixWorldInverse);
      o.userData.d = -_v.z;
      _v.applyMatrix4(camera.projectionMatrix);
      o.userData.sx = (_v.x + 1) * 0.5 * size.width; o.userData.sy = (1 - _v.y) * 0.5 * size.height;
    }
    sprites.sort((a, b) => a.userData.prio - b.userData.prio || a.userData.d - b.userData.d);
    for (const o of sprites) {
      const u = o.userData, w = h * u.aspect * 0.97;
      if ((inside && u.room !== here) || u.d <= 0.05 || u.sx < -w || u.sx > size.width + w || u.sy < -h || u.sy > size.height + h) { o.visible = false; continue; }
      const r = [u.sx - w / 2, u.sy - h / 2, u.sx + w / 2, u.sy + h / 2];
      o.visible = !placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
      if (o.visible) placed.push(r);
    }
  });

  return <primitive object={group} />;
}
