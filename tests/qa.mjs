// Functional QA (Playwright). Usage: node tests/qa.mjs [browser=chromium|webkit] [url=http://localhost:5173]
// Covers: load, scroll forward/back, rapid reversals, trackpad wheel, room transitions, mode switching, finishes,
// export, resize, mobile/desktop layouts, refresh restore, GPU resource cleanup, console errors.
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')));
const browserName = arg.browser ?? 'chromium';
const URL0 = arg.url ?? 'http://localhost:5173';
const launcher = browserName === 'webkit' ? webkit : chromium;
const browser = await launcher.launch({ headless: true, args: browserName === 'chromium' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] });
fs.mkdirSync('shots/qa', { recursive: true });

const results = [];
const check = async (name, fn) => {
  const t0 = Date.now();
  try { const info = await fn(); results.push({ name, ok: true, ms: Date.now() - t0, info }); console.log(`  ok   ${name}${info ? ' — ' + JSON.stringify(info) : ''}`); }
  catch (e) { results.push({ name, ok: false, ms: Date.now() - t0, error: String(e.message ?? e).slice(0, 300) }); console.log(`  FAIL ${name} — ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const ready = () => page.waitForFunction(() => window.__tour && window.__debug && window.__pendingLoads === 0, null, { timeout: 90000 });
const settled = () => page.waitForFunction(() => window.__camSettled, null, { timeout: 20000 });
// Per-frame camera displacement recorder (detects jumps/snaps).
const startRec = () => page.evaluate(() => {
  const r = (window.__rec = { steps: [], dts: [], on: true }); let last = null, lt = 0;
  const f = (t) => { const p = window.__cam.position; if (last) { r.steps.push(p.distanceTo(last)); r.dts.push(t - lt); } last = p.clone(); lt = t; if (r.on) requestAnimationFrame(f); };
  requestAnimationFrame(f);
});
const stopRec = () => page.evaluate(() => { const r = window.__rec; r.on = false; const s = [...r.steps].sort((a, b) => a - b);
  // a "jump" = displacement far above the local motion (> 6x the 95th percentile and > 0.6 m in one frame)
  const p95 = s[Math.floor(s.length * 0.95)] ?? 0, max = s[s.length - 1] ?? 0;
  return { frames: s.length, p95: +p95.toFixed(3), max: +max.toFixed(3), jump: max > 0.6 && max > p95 * 6 }; });
const wheel = async (n, dy) => { for (let i = 0; i < n; i++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(16); } };

console.log(`QA on ${browserName}`);
await page.goto(`${URL0}/?pt=0&lang=en&option=A&time=morning`);
await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
const tLoad = Date.now();
await page.reload();

await check('1 load: scene ready, no errors', async () => {
  await ready();
  const info = await page.evaluate(() => ({ stops: window.__tour.stops.length, renderer: window.__debug.gl.getContext().getParameter(window.__debug.gl.getContext().VERSION) }));
  assert(info.stops > 8, 'too few stops');
  return { loadMs: Date.now() - tLoad, ...info };
});
await page.mouse.move(720, 450);

await check('2 scroll forward (trackpad-like wheel) without camera jumps', async () => {
  await startRec(); await wheel(160, 24); await page.waitForTimeout(1500); const r = await stopRec();
  assert(!r.jump, `camera jump ${r.max} m`); return r;
});
await check('3 scroll backward without camera jumps', async () => {
  await startRec(); await wheel(160, -24); await page.waitForTimeout(1500); const r = await stopRec();
  assert(!r.jump, `camera jump ${r.max} m`); return r;
});
await check('4 rapid direction reversals mid-flight', async () => {
  await page.evaluate(() => window.__tour.goTo(4)); await page.waitForTimeout(300); await settled();
  await startRec();
  for (let k = 0; k < 8; k++) await wheel(12, k % 2 ? -60 : 60);
  await page.waitForTimeout(2500); const r = await stopRec();
  assert(!r.jump, `camera jump ${r.max} m`); return r;
});
await check('5 every room stop reachable, camera settles at eye height inside the room', async () => {
  const bad = [];
  const n = await page.evaluate(() => window.__tour.stops.length);
  for (let i = 0; i < n; i++) {
    await page.evaluate((i) => window.__tour.goTo(i), i); await page.waitForTimeout(150); await settled();
    const s = await page.evaluate(() => ({ y: window.__cam.position.y, key: window.__tour.stops[window.__tour.active] }));
    if (/^(street|aerial|plan)$/.test(s.key)) continue;
    if (Math.abs(s.y - (3.0 + 1.55)) > 0.02) bad.push(s);
  }
  assert(!bad.length, JSON.stringify(bad)); return { stops: n };
});
await check('6 mode switching (tour -> walk -> inspect -> plan -> tour) is smooth', async () => {
  await page.evaluate(() => window.__tour.goTo(3)); await page.waitForTimeout(200); await settled();
  await startRec();
  for (const m of ['walk', 'orbit', 'plan', 'tour']) { await page.evaluate((m) => window.__tour.setMode(m), m); await page.waitForTimeout(1200); }
  const r = await stopRec();
  assert(!r.jump, `camera jump ${r.max} m`); return r;
});
await check('7 walk mode: keyboard movement with wall collision', async () => {
  await page.evaluate(() => window.__tour.setMode('walk')); await page.waitForTimeout(1200);
  const a = await page.evaluate(() => window.__cam.position.toArray());
  await page.keyboard.down('KeyW'); await page.waitForTimeout(6000); await page.keyboard.up('KeyW'); await page.waitForTimeout(500);
  const b = await page.evaluate(() => window.__cam.position.toArray());
  const moved = Math.hypot(b[0] - a[0], b[2] - a[2]);
  assert(moved > 0.3, 'did not move'); assert(moved < 7.5, 'walked through walls?');
  assert(Math.abs(b[1] - 4.6) < 0.02, 'eye height not kept');
  await page.screenshot({ path: `shots/qa/${browserName}_walk.png` });
  return { moved: +moved.toFixed(2) };
});
await check('8 plan mode: clicking a room label goes there', async () => {
  await page.evaluate(() => window.__tour.setMode('plan')); await page.waitForTimeout(1500);
  await page.screenshot({ path: `shots/qa/${browserName}_plan.png` });
  const labels = page.locator('.plan-label'); const n = await labels.count();
  assert(n > 5, `only ${n} labels`);
  await labels.filter({ hasText: 'Kitchen' }).first().click();
  await page.waitForTimeout(1500);
  const st = await page.evaluate(() => ({ mode: window.__tour.mode, key: window.__tour.stops[window.__tour.active] }));
  assert(st.mode === 'walk' && st.key === 'Kitchen', JSON.stringify(st));
  await page.evaluate(() => window.__tour.setMode('tour')); await page.waitForTimeout(1000);
  return { labels: n };
});
await check('9 finish changes apply to materials without touching geometry', async () => {
  await page.evaluate(() => window.__tour.goTo(3)); await page.waitForTimeout(200); await settled();
  const geo0 = await page.evaluate(() => { let n = 0; window.__debug.scene.traverse((o) => { if (o.isMesh) n += o.geometry.attributes.position.count; }); return n; });
  await page.getByRole('button', { name: 'Control panel' }).click();
  await page.getByRole('tab', { name: 'Finishes' }).click();
  await page.getByRole('button', { name: /Oak parquet/ }).first().click();
  await page.getByRole('button', { name: /Light linen/ }).click();
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => ({ floor: window.__debug.MATS.Terrazzo.map?.source?.data?.src ?? '', fabric: window.__debug.MATS.Fabric.color.getHexString(), f: window.__tour.finishes }));
  const geo1 = await page.evaluate(() => { let n = 0; window.__debug.scene.traverse((o) => { if (o.isMesh) n += o.geometry.attributes.position.count; }); return n; });
  assert(r.floor.includes('wood_floor'), 'floor texture not swapped'); assert(r.f.publicFloor === 'oak' && r.f.upholstery === 'linen', 'state');
  assert(geo0 === geo1, 'geometry changed');
  await page.screenshot({ path: `shots/qa/${browserName}_finish_oak.png` });
  return { vertices: geo1 };
});
await check('10 refresh restores finishes, language and tour position', async () => {
  await page.reload(); await ready(); await page.waitForTimeout(800);
  const r = await page.evaluate(() => ({ f: window.__tour.finishes, active: window.__tour.active, lang: document.documentElement.lang }));
  assert(r.f.publicFloor === 'oak' && r.f.upholstery === 'linen', 'finishes not restored');
  assert(r.active === 3, `active ${r.active}`); return r;
});
await check('11 high-resolution export (4K raster PNG, no UI, not black)', async () => {
  await page.getByRole('button', { name: 'Control panel' }).click();
  await page.getByRole('tab', { name: 'Export' }).click();
  await page.getByRole('button', { name: '4K' }).click();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: /^Export image/ }).click()]);
  const file = `shots/qa/${browserName}_${dl.suggestedFilename()}`; await dl.saveAs(file);
  const meta = await page.evaluate(() => window.__lastExport);
  assert(meta.width === 3840 && meta.height === 2160, JSON.stringify(meta));
  // not black: sample the decoded PNG in the page
  const lum = await page.evaluate(async (b64) => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = 64; c.height = 36; const g = c.getContext('2d'); g.drawImage(img, 0, 0, 64, 36);
    const d = g.getImageData(0, 0, 64, 36).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; }, fs.readFileSync(file).toString('base64'));
  assert(lum > 25, `image too dark (${lum})`);
  return { ...meta, meanLuma: Math.round(lum), maxExport: await page.evaluate(() => window.__tour.maxExport()) };
});
await check('12 resize keeps the current stop (no jump)', async () => {
  await page.keyboard.press('Escape');
  const a = await page.evaluate(() => window.__tour.active);
  await page.setViewportSize({ width: 1100, height: 700 }); await page.waitForTimeout(800);
  await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(800);
  const b = await page.evaluate(() => ({ active: window.__tour.active, t: window.scrollY / (document.querySelector('.scroller').offsetHeight / window.__tour.stops.length) }));
  assert(a === b.active && Math.abs(b.t - a) < 0.05, JSON.stringify({ a, b })); return b;
});
await check('13 GPU resources released on option switches', async () => {
  const mem = () => page.evaluate(() => ({ ...window.__debug.gl.info.memory }));
  await page.evaluate(() => window.__tour.setOption('B')); await page.waitForTimeout(1500);
  await page.evaluate(() => window.__tour.setOption('A')); await page.waitForTimeout(1500);
  const m0 = await mem();
  for (const id of ['B', 'C', 'A', 'B', 'C', 'A']) { await page.evaluate((id) => window.__tour.setOption(id), id); await page.waitForTimeout(1200); }
  const m1 = await mem();
  assert(m1.geometries <= m0.geometries + 4, `geometry leak ${m0.geometries} -> ${m1.geometries}`);
  assert(m1.textures <= m0.textures + 4, `texture leak ${m0.textures} -> ${m1.textures}`);
  return { before: m0, after: m1 };
});
await check('14 Hebrew RTL / English LTR', async () => {
  await page.getByRole('button', { name: 'עב' }).click(); await page.waitForTimeout(300);
  const he = await page.evaluate(() => [document.documentElement.dir, document.querySelector('.caption h2').textContent]);
  await page.screenshot({ path: `shots/qa/${browserName}_desktop_he.png` });
  await page.getByRole('button', { name: 'EN' }).click(); await page.waitForTimeout(300);
  const en = await page.evaluate(() => [document.documentElement.dir, document.querySelector('.caption h2').textContent]);
  assert(he[0] === 'rtl' && en[0] === 'ltr' && he[1] !== en[1], JSON.stringify({ he, en })); return { he, en };
});
await check('15 mobile layout (390x844): controls reachable, nothing off-screen', async () => {
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: browserName !== 'webkit' ? true : undefined, hasTouch: true });
  const p = await m.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(`${URL0}/?pt=0&lang=en`); await p.waitForFunction(() => window.__tour && window.__pendingLoads === 0, null, { timeout: 90000 });
  await p.evaluate(() => window.__tour.goTo(3)); await p.waitForTimeout(3000);
  await p.screenshot({ path: `shots/qa/${browserName}_mobile.png` });
  const over = await p.evaluate(() => [...document.querySelectorAll('.bar, .modes, .caption')].map((e) => e.getBoundingClientRect()).filter((r) => r.right > innerWidth + 1 || r.left < -1).length);
  await p.locator('.panel-toggle').click(); await p.waitForTimeout(300);
  await p.screenshot({ path: `shots/qa/${browserName}_mobile_panel.png` });
  const panel = await p.evaluate(() => { const r = document.querySelector('.panel-ui').getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1; });
  await m.close();
  assert(!over, 'element off-screen'); assert(panel, 'panel off-screen'); assert(!errs.length, errs[0]); return { ok: true };
});
await check('17 scrolling that stops between two rooms settles on a room (no camera left mid-air)', async () => {
  await page.evaluate(() => window.__tour.goTo(3)); await page.waitForTimeout(200); await settled();
  await page.mouse.move(720, 450);
  await wheel(25, 22); // ~0.6 of a page: ends between two stops
  await page.waitForTimeout(3500); await settled();
  const r = await page.evaluate(() => ({ cur: window.__debug.st.current.cur, t: window.scrollY / (document.querySelector('.scroller').offsetHeight / window.__tour.stops.length) }));
  assert(Math.abs(r.cur - Math.round(r.cur)) < 1e-3, `camera parked at t=${r.cur}`); return r;
});
await check('18 default view never path-traces (no grain)', async () => {
  const r = await page.evaluate(async () => {
    const pt = window.__debug.pt, orig = pt.renderSample; let calls = 0;
    pt.renderSample = function (...a) { calls++; return orig.apply(this, a); };
    await new Promise((res) => setTimeout(res, 2500));
    pt.renderSample = orig;
    return { calls, samples: window.__tour.samples };
  });
  assert(r.calls === 0 && r.samples === 0, JSON.stringify(r)); return r;
});
const openTab = async (name) => {
  if (!(await page.locator('#panel.open').count())) await page.getByRole('button', { name: 'Control panel' }).click();
  await page.getByRole('tab', { name }).click();
};
const meshInfo = (name) => page.evaluate((n) => { const m = window.__debug.scene.getObjectByName(n); return m ? { color: m.material.color.getHexString(), verts: m.geometry.attributes.position.count } : null; }, name);
const totalVerts = () => page.evaluate(() => { let n = 0; window.__debug.scene.traverse((o) => { if (o.isMesh) n += o.geometry.attributes.position.count; }); return n; });
await check('19 object tree: one toilet gets its own material; other toilets, geometry untouched; flies to its room', async () => {
  await page.evaluate(() => window.__tour.goTo(window.__tour.stops.indexOf('Living'))); await page.waitForTimeout(200); await settled();
  const v0 = await totalVerts();
  await openTab('Objects');
  const rooms = await page.locator('.tree summary').count();
  assert(rooms >= 8, `only ${rooms} rooms in the tree`);
  await page.getByRole('searchbox').fill('toilet');
  const toilets = await page.locator('.tree li[data-obj*="Toilet"]').count();
  assert(toilets >= 2, `toilets listed: ${toilets}`);
  await page.locator('li[data-obj="EnSuite_Toilet"] > button').click();
  await page.waitForTimeout(300); await settled();
  const active = await page.evaluate(() => window.__tour.stops[Math.round(window.__debug.st.current.cur)]);
  assert(active === 'EnSuite', `camera went to ${active}`);
  const sel = page.locator('li[data-obj="EnSuite_Toilet"] .obj-edit fieldset').filter({ hasText: 'White / ceramic' });
  await sel.locator('select').selectOption('darkStone');
  await page.waitForTimeout(400);
  const own = await meshInfo('Furniture_EnSuite_Toilet|White'), shared = await meshInfo('Furniture_White'), other = await meshInfo('Furniture_Bath2_Toilet|White');
  assert(own && own.color === '262626', `own material ${JSON.stringify(own)}`);
  assert(shared && shared.color === 'f4f4f1', `shared white changed ${JSON.stringify(shared)}`);
  assert(!other, 'other toilet affected');
  const v1 = await totalVerts();
  assert(v0 === v1, `geometry changed ${v0} -> ${v1}`);
  await page.screenshot({ path: `shots/qa/${browserName}_object_toilet.png` });
  return { rooms, toilets, own: own.color, shared: shared.color, verts: v1 };
});
await check('20 click in the model selects the object under the pointer', async () => {
  await page.getByRole('searchbox').fill('');
  await page.locator('li[data-obj="EnSuite_Toilet"] > button').click(); // deselect
  const pt = await page.evaluate(() => {
    const m = window.__debug.scene.getObjectByName('Furniture_EnSuite_Toilet|White'), cam = window.__cam;
    m.geometry.computeBoundingBox(); const c = m.geometry.boundingBox.getCenter(m.position.clone()); c.project(cam);
    const r = window.__debug.gl.domElement.getBoundingClientRect();
    return { x: r.left + (c.x + 1) / 2 * r.width, y: r.top + (1 - c.y) / 2 * r.height };
  });
  await page.locator('.tabs .close').click(); // panel closed so it cannot cover the object
  await page.waitForTimeout(500); // the caption slides back (200 ms transition) and must not cover the point
  const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, pt);
  assert(under === 'CANVAS' || under === 'MAIN' || under === 'DIV', `point covered by ${under}`);
  await page.mouse.click(pt.x, pt.y);
  await page.waitForTimeout(300);
  const picked = await page.locator('.tree li[aria-selected="true"]').getAttribute('data-obj');
  assert(picked === 'EnSuite_Toilet', `picked ${picked}`);
  const box = await page.evaluate(() => !!window.__debug.scene.getObjectByName('Selection'));
  assert(box, 'no selection outline');
  return { picked, at: [Math.round(pt.x), Math.round(pt.y)] };
});
await check('21 object edits persist across a refresh and reset cleanly', async () => {
  await page.reload(); await ready();
  const after = await meshInfo('Furniture_EnSuite_Toilet|White');
  assert(after && after.color === '262626', 'not restored');
  await openTab('Objects');
  await page.getByRole('button', { name: 'Reset all items in this option' }).click();
  await page.waitForTimeout(400);
  const gone = await meshInfo('Furniture_EnSuite_Toilet|White');
  assert(!gone, 'reset left an override');
  await page.locator('.tabs .close').click();
  return { restored: after.color };
});
await check('22 mini-map: live marker, destination highlighted in flight, room click navigates', async () => {
  await page.evaluate(() => window.__tour.goTo(window.__tour.stops.indexOf('Living'))); await page.waitForTimeout(200); await settled();
  const t0 = await page.locator('.mm-me').getAttribute('transform');
  await page.evaluate(() => window.__tour.goTo(window.__tour.stops.indexOf('Kitchen')));
  await page.waitForTimeout(450);
  const dest = await page.locator('.mm-room.dest').getAttribute('data-room');
  const t1 = await page.locator('.mm-me').getAttribute('transform');
  assert(dest === 'Kitchen', `destination ${dest}`); assert(t0 !== t1, 'marker did not move');
  await settled(); await page.waitForTimeout(200);
  assert(!(await page.locator('.mm-room.dest').count()), 'destination still highlighted after arrival');
  await page.locator('.mm-room[data-room="Dining"] rect').first().click();
  await page.waitForTimeout(300); await settled();
  const at = await page.evaluate(() => window.__tour.stops[Math.round(window.__debug.st.current.cur)]);
  assert(at === 'Dining', `minimap click went to ${at}`);
  await page.screenshot({ path: `shots/qa/${browserName}_minimap.png` });
  return { dest, at };
});
await check('23 fixtures: a tap on every basin and sink; details stay inside each object footprint from the plan', async () => {
  const r = await page.evaluate(() => {
    const { furn, S, Box3 } = window.__debug, CM = 0.01, items = furn.batch.items;
    const taps = new Set(items.filter((i) => i.mat === 'Chrome').map((i) => i.tag));
    const need = S.furn.map(([, n, parts]) => [n, parts]).filter(([n, parts]) => /Vanity|_Basin$/.test(n) || (/^Kitchen_/.test(n) && parts.some((p) => p[6] === "Black" && p[5] - p[4] >= 0.9 && p[5] < 95))).map(([n]) => n);
    const missing = need.filter((n) => !taps.has(n));
    const out = [];
    for (const [, n, parts] of S.furn) {
      if (/^(Curtain|Plant)/.test(n)) continue;
      let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
      for (const p of parts) { const q = p[0] === 'c' ? [p[1] - p[3], p[2] - p[3], p[1] + p[3], p[2] + p[3]] : [Math.min(p[0], p[2]), Math.min(p[1], p[3]), Math.max(p[0], p[2]), Math.max(p[1], p[3])]; a = Math.min(a, q[0]); b = Math.min(b, q[1]); c = Math.max(c, q[2]); d = Math.max(d, q[3]); }
      const box = furn.batch.bounds(n, new Box3());
      if (!box || box.isEmpty()) continue;
      const e = Math.max(a - box.min.x / CM, b - box.min.z / CM, box.max.x / CM - c, box.max.z / CM - d);
      if (e > 3) out.push(`${n} +${e.toFixed(1)}cm`);
    }
    return { need: need.length, missing, outside: out, chrome: !!window.__debug.scene.getObjectByName('Furniture_Chrome') };
  });
  assert(r.need >= 4, `only ${r.need} basins/sinks found`);
  assert(!r.missing.length, `no tap: ${r.missing.join(', ')}`);
  assert(!r.outside.length, `outside footprint: ${r.outside.join(', ')}`);
  assert(r.chrome, 'no chrome mesh');
  return { basinsAndSinks: r.need };
});
await check('24 optional items: a stacked dryer and rugs switch on, are saved, and plan items can be hidden', async () => {
  await openTab('Objects');
  const v0 = await totalVerts();
  const dryer = page.locator('.optional label').filter({ hasText: 'Tumble dryer' }).first();
  await dryer.locator('input').check(); await page.waitForTimeout(600);
  const v1 = await totalVerts();
  assert(v1 > v0, `dryer added no geometry ${v0} -> ${v1}`);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hk14:objects:v1') ?? '{}'));
  assert(saved.A?.['opt:Dryer_Stacked']?._show === true, 'dryer not saved');
  await page.getByRole('searchbox').fill('rug');
  await page.locator('li[data-obj="Rug_Living"] > button').click(); await page.waitForTimeout(300);
  await page.locator('li[data-obj="Rug_Living"] .obj-edit .switch input').uncheck(); await page.waitForTimeout(600);
  const rug = await page.evaluate(() => { let n = 0; window.__debug.scene.traverse((o) => { if (o.isMesh && /Furniture_Rug$/.test(o.name)) n += o.geometry.attributes.position.count; }); return n; });
  await page.getByRole('searchbox').fill('');
  await page.getByRole('button', { name: 'Reset all items in this option' }).click(); await page.waitForTimeout(600);
  const v2 = await totalVerts();
  assert(v2 === v0, `reset did not restore the default model ${v0} -> ${v2}`);
  await page.locator('.tabs .close').click();
  assert(rug === 0, `hidden rug still drawn (${rug} vertices)`);
  return { added: v1 - v0 };
});
await check('25 dimensions view: walls, rooms and furniture in plan; only the current room inside', async () => {
  await page.locator('.dims-btn').click(); await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Plan', exact: true }).click(); await page.waitForTimeout(2500);
  const plan = await page.evaluate(() => { const g = window.__debug.scene.getObjectByName('Dimensions'); const sp = g.children.filter((o) => o.isSprite); return { all: sp.length, shown: sp.filter((o) => o.visible).length, kinds: [...new Set(sp.filter((o) => o.visible).map((o) => o.userData.prio))].length }; });
  assert(plan.shown >= 20 && plan.kinds === 3, `plan labels ${JSON.stringify(plan)}`);
  await page.screenshot({ path: `shots/qa/${browserName}_dims_plan.png` });
  await page.getByRole('button', { name: 'Tour', exact: true }).click();
  await page.waitForTimeout(400); await settled(); // leaving plan view flies back to the tour first
  await page.evaluate(() => window.__tour.goTo(window.__tour.stops.indexOf('Kitchen'))); await page.waitForTimeout(300); await settled(); await page.waitForTimeout(300);
  const inRoom = await page.evaluate(() => { const g = window.__debug.scene.getObjectByName('Dimensions'); return [...new Set(g.children.filter((o) => o.isSprite && o.visible).map((o) => o.userData.room))]; });
  const dbg = await page.evaluate(() => ({ cam: window.__cam.position.toArray().map((v) => +v.toFixed(2)), cap: document.querySelector('.caption h2, .card h2')?.textContent, mode: document.querySelector('.modes .on')?.textContent }));
  assert(inRoom.length >= 1 && inRoom.every((r) => r === 'Kitchen'), `labels inside the kitchen from ${inRoom} ${JSON.stringify(dbg)}`);
  await page.locator('.dims-btn').click(); await page.waitForTimeout(300);
  assert(!(await page.evaluate(() => !!window.__debug.scene.getObjectByName('Dimensions'))), 'dimensions still shown after switching off');
  return { plan, inRoom };
});
await check('16 no page/console errors during the run', async () => {
  const real = errors.filter((e) => !/favicon|ERR_BLOCKED|DevTools/.test(e));
  assert(!real.length, real.slice(0, 3).join(' | ')); return { errors: 0 };
});

await browser.close();
const pass = results.filter((r) => r.ok).length;
console.log(`\n${pass}/${results.length} passed (${browserName})`);
fs.writeFileSync(`shots/qa_${browserName}.json`, JSON.stringify(results, null, 2));
process.exit(pass === results.length ? 0 : 1);
