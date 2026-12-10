import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto('http://localhost:5173/?option=A&pt=1');
await page.waitForFunction(() => window.__tour && window.__pendingLoads === 0 && window.__debug, null, { timeout: 60000 });
await page.evaluate(() => window.__tour.goTo(3));
console.log(await page.evaluate(() => { const M = window.__debug.MATS; const f = (t) => t && [t.image?.width, t.image?.height, t.image?.constructor?.name, t.flipY, t.colorSpace]; return JSON.stringify({ terr: f(M.Terrazzo.map), oak: f(M.Oak.map), tn: f(M.Terrazzo.normalMap), on: f(M.Oak.normalMap) }); }));
const shot = async (label, fn) => {
  if (fn) await page.evaluate(fn);
  await page.evaluate(() => window.__debug.resetPT());
  await page.waitForTimeout(1500);
  await page.waitForFunction(() => window.__tour.samples >= 60, null, { timeout: 120000 });
  // mean brightness of a floor patch in the living area (screen centre-ish)
  const v = await page.evaluate(() => {
    const c = document.querySelector('canvas'); const t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
    const g = t.getContext('2d'); g.drawImage(c, 0, 0); const d = g.getImageData(c.width * 0.45, c.height * 0.3, 40, 40).data;
    let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return (s / (d.length / 4) / 3).toFixed(1);
  });
  await page.screenshot({ path: `shots/dbg_${label}.png` });
  console.log(label, 'mean', v);
};
await shot('living_fixed');
await browser.close();
