// Usage: node tools/shot.cjs out.png "query" [width height frames]
const { chromium } = require('playwright');
(async () => {
  const [out, query = '', w = '1280', h = '720', frames = '4'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
  const logs = [];
  p.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
  p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
  await p.goto('http://localhost:5173/?' + query, { waitUntil: 'load' });
  const t0 = Date.now();
  try { await p.waitForFunction((n) => (window.__frames || 0) >= n, +frames, { timeout: 240000, polling: 500 }); }
  catch (e) { logs.push('timeout waiting frames'); }
  const fr = await p.evaluate(() => window.__frames || 0);
  await p.screenshot({ path: out, timeout: 240000 });
  console.log(`frames=${fr} ms=${Date.now() - t0}`);
  for (const l of logs.filter(l => !l.includes('[vite]')).slice(0, 30)) console.log(l);
  await b.close();
})();
