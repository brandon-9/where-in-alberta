#!/usr/bin/env node
// Zoom frame-time check (Chromium, phone viewport, CPU throttled), with and without the terrain layer.
//   npm run build && npx vite preview --port 4173   (in another terminal)
//   node scripts/perf-zoom.mjs [http://localhost:4173/] [throttle=6]
//   LABELS=1 node scripts/perf-zoom.mjs ...   compares city labels on / off on a lake question instead
// Drives d3-zoom with wheel steps (same transform path as a pinch): two bursts of continuous zooming,
// each followed by a pause long enough for the terrain to repaint, and records rAF frame intervals,
// long tasks, and the terrain canvas's last repaint time.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://localhost:4173/';
const RATE = +(process.argv[3] || 6);
const browser = await chromium.launch();

async function run(query, label) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await page.goto(BASE + query, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  const res = await page.evaluate(async () => {
    const svg = document.querySelector('.map-svg');
    const r = svg.getBoundingClientRect();
    const frames = [], paints = [];
    let last = performance.now(), running = true;
    const tick = (t) => { frames.push(t - last); last = t; if (running) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    const longTasks = [];
    const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => longTasks.push(Math.round(e.duration))));
    po.observe({ type: 'longtask' });
    const canvas = document.querySelector('canvas.basemap');
    const mo = canvas && new MutationObserver(() => paints.push(+canvas.dataset.paintMs));
    mo?.observe(canvas, { attributes: true, attributeFilter: ['data-paint-ms'] });
    for (let i = 0; i < 80; i++) {
      svg.dispatchEvent(new WheelEvent('wheel', { deltaY: i < 40 ? -40 : 40, clientX: r.left + r.width * 0.45, clientY: r.top + r.height * 0.55, bubbles: true, cancelable: true }));
      await new Promise((res) => requestAnimationFrame(res));
      if (i % 20 === 19) await new Promise((res) => setTimeout(res, 450)); // pause: terrain may repaint here
    }
    await new Promise((res) => setTimeout(res, 500));
    running = false; po.disconnect(); mo?.disconnect();
    const f = frames.slice(2).sort((a, b) => a - b);
    const q = (x) => f[Math.min(f.length - 1, Math.floor(f.length * x))].toFixed(1);
    return { frames: f.length, medianMs: q(0.5), p95Ms: q(0.95), maxMs: f[f.length - 1].toFixed(1), framesOver50ms: f.filter((x) => x > 50).length, longTasksMs: longTasks, terrainRepaintsMs: paints };
  });
  console.log(`${label} (CPU ${RATE}x, 390x844 @3x):`, JSON.stringify(res));
  await ctx.close();
}

if (process.env.LABELS) {
  await run('?q=lake:pigeon lake&level=1', 'labels on ');
  await run('?q=lake:pigeon lake&level=1&labels=0', 'labels off');
} else {
  await run('?q=calmar&level=2', 'terrain on ');
  await run('?q=calmar&level=2&terrain=0', 'terrain off');
}
await browser.close();
