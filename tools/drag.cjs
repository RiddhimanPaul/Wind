// Drags the mouse across the canvas (with a held strong gust part-way) and screenshots.
// Usage: node tools/drag.cjs out.png "query"
const { chromium } = require('playwright');
(async () => {
  const [out, query = ''] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const logs = [];
  p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
  await p.goto('http://localhost:5173/?' + query);
  await p.waitForFunction(() => (window.__frames || 0) >= 2, null, { timeout: 120000 });
  const frames = async (n) => { const f0 = await p.evaluate(() => window.__frames); await p.waitForFunction((x) => window.__frames >= x, f0 + n, { timeout: 120000 }); };
  // gentle drag: an S-curve across the view
  const pts = [];
  for (let i = 0; i <= 24; i++) { const t = i / 24; pts.push([300 + t * 700, 470 + Math.sin(t * Math.PI * 2) * 120]); }
  await p.mouse.move(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    if (i === 14) await p.mouse.down();
    await p.mouse.move(pts[i][0], pts[i][1], { steps: 2 });
    await frames(1);
  }
  await frames(3);
  await p.mouse.up();
  await frames(2);
  await p.screenshot({ path: out, timeout: 240000 });
  console.log('frames', await p.evaluate(() => window.__frames), logs.join('\n'));
  await b.close();
})();
