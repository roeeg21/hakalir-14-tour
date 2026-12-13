// Usage: node tests/tour.mjs [option=A] [time=morning] [samples=0] [only=stopKey,...] [w=1440] [h=900]
import { chromium } from 'playwright';
import fs from 'node:fs';
const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')));
const opt = arg.option ?? 'A', time = arg.time ?? 'morning', want = Number(arg.samples ?? 0);
const only = arg.only ? arg.only.split(',') : null;
const W = Number(arg.w ?? 1440), H = Number(arg.h ?? 900);
fs.mkdirSync('shots', { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:5173/?option=${opt}&time=${time}&pt=${want > 0 ? 1 : 0}`);
await page.waitForFunction(() => window.__tour && window.__pendingLoads === 0, null, { timeout: 60000 });
await page.waitForTimeout(800);
const stops = await page.evaluate(() => window.__tour.stops);
console.log('stops', stops.join(' > '));
for (let i = 0; i < stops.length; i++) {
  if (only && !only.includes(stops[i])) continue;
  await page.evaluate((i) => window.__tour.goTo(i), i);
  await page.waitForTimeout(300);
  await page.waitForFunction(() => window.__camSettled === true, null, { timeout: 20000, polling: 100 }).catch(async () => console.log('  not settled', JSON.stringify(await page.evaluate(() => window.__cam?.position?.toArray()))));
  await page.waitForTimeout(900);
  if (want > 0) {
    await page.waitForFunction((n) => window.__tour.samples >= n, want, { timeout: 180000, polling: 250 }).catch(() => console.log('  timeout waiting samples'));
  }
  const info = await page.evaluate(() => ({ active: window.__tour.active, samples: window.__tour.samples }));
  const f = `shots/${opt}_${time}_${String(i).padStart(2, '0')}_${stops[i]}${want ? '_pt' : ''}.png`;
  await page.screenshot({ path: f });
  console.log(f, JSON.stringify(info));
}
console.log(errors.length ? 'ERRORS:\n' + [...new Set(errors)].join('\n') : 'no page errors');
await browser.close();
