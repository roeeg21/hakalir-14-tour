// Scroll smoothness + frame-time benchmark.
// Usage: node tests/perf.mjs [browser=chromium|webkit] [w=1440] [h=900] [url=http://localhost:5173] [label=after]
// Drives trackpad-like wheel sequences (forward, backward, rapid reversals) and reports rAF frame times and,
// when the app exposes window.__cam, the largest per-frame camera displacement (a "jump" detector).
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')));
const W = Number(arg.w ?? 1440), H = Number(arg.h ?? 900);
const base = arg.url ?? 'http://localhost:5173';
const engine = arg.browser === 'webkit' ? webkit : chromium;
const browser = await engine.launch(arg.browser === 'webkit' ? {} : { headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

const t0 = Date.now();
await page.goto(`${base}/?option=A&time=morning&pt=0`);
await page.waitForFunction(() => window.__tour && window.__pendingLoads === 0, null, { timeout: 90000 });
const loadMs = Date.now() - t0;
await page.waitForTimeout(1500);

// Frame recorder: rAF intervals and camera positions.
await page.evaluate(() => {
  window.__rec = { on: false, dts: [], jumps: [], last: 0, lp: null };
  const loop = (now) => {
    const r = window.__rec;
    if (r.on) {
      if (r.last) r.dts.push(now - r.last);
      const c = window.__cam;
      if (c) {
        const p = c.position;
        if (r.lp) r.jumps.push(Math.hypot(p.x - r.lp[0], p.y - r.lp[1], p.z - r.lp[2]));
        r.lp = [p.x, p.y, p.z];
      }
    }
    r.last = now;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
});

async function wheelSeq(dir, steps, { min = 2, max = 28, gap = 16 } = {}) {
  // Trackpad-like: ramp up, plateau, momentum decay.
  for (let i = 0; i < steps; i++) {
    const p = i / steps;
    const env = p < 0.2 ? p / 0.2 : p > 0.6 ? Math.max(0.05, 1 - (p - 0.6) / 0.4) : 1;
    await page.mouse.wheel(0, dir * (min + (max - min) * env));
    await page.waitForTimeout(gap);
  }
}
const stats = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), q = (k) => s[Math.min(s.length - 1, Math.floor(k * s.length))];
  return { n: a.length, p50: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), p99: +q(0.99).toFixed(1), max: +s[s.length - 1].toFixed(1) };
};

await page.mouse.move(W / 2, H / 2);
const phases = {};
for (const [name, fn] of [
  ['forward', () => wheelSeq(1, 260)],
  ['backward', () => wheelSeq(-1, 260)],
  ['reversals', async () => { for (let k = 0; k < 6; k++) await wheelSeq(k % 2 ? -1 : 1, 40, { max: 40 }); }],
]) {
  await page.evaluate(() => { Object.assign(window.__rec, { on: true, dts: [], jumps: [], lp: null }); });
  await fn();
  await page.waitForTimeout(2500); // let the camera settle
  const r = await page.evaluate(() => { window.__rec.on = false; return { dts: window.__rec.dts, jumps: window.__rec.jumps }; });
  const long = r.dts.filter((d) => d > 33.4).length;
  phases[name] = { frame: stats(r.dts), fps: +(1000 / (r.dts.reduce((a, b) => a + b, 0) / r.dts.length)).toFixed(1), longFramesPct: +((100 * long) / r.dts.length).toFixed(1), camStepMax_m: r.jumps.length ? +Math.max(...r.jumps).toFixed(3) : 'n/a', camStepP99_m: r.jumps.length ? stats(r.jumps).p99 : 'n/a' };
}
const info = await page.evaluate(() => {
  const gl = document.querySelector('canvas').getContext('webgl2');
  const dbg = gl && gl.getExtension('WEBGL_debug_renderer_info');
  return { renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown', dpr: devicePixelRatio, mem: window.__debug?.gl?.info?.memory ?? null };
});
const out = { label: arg.label ?? 'run', browser: arg.browser ?? 'chromium', viewport: `${W}x${H}`, loadMs, ...info, phases, errors: [...new Set(errors)] };
console.log(JSON.stringify(out, null, 2));
fs.mkdirSync('shots', { recursive: true });
fs.writeFileSync(`shots/perf_${out.label}_${out.browser}.json`, JSON.stringify(out, null, 2));
await browser.close();
