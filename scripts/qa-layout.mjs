#!/usr/bin/env node
// Responsive layout QA: every screen state at every phone size, in WebKit (closest to iOS Safari) and
// Chromium, at 100% text size (and 120% / 150% on a subset of sizes). Fails (exit 1) on:
//   - horizontal page overflow (document wider than the viewport);
//   - any button / chip / tile / card whose content overflows its box (scrollWidth > clientWidth);
//   - cards, HUD or controls sticking out of the viewport sideways;
//   - tap targets smaller than 44 × 44 CSS px;
//   - the screen's main action (Start / Lock it in / Next / Play again) not fully on screen;
//   - the bottom card running up under the HUD.
// Notch phones get simulated safe-area insets (CSS env() can't be emulated, so the --safe-* vars are set).
//
//   npm run build && npx vite preview --port 4173      (in another terminal)
//   node scripts/qa-layout.mjs [http://localhost:4173/] [--shots]
// Writes scripts/qa-layout.txt (or $QA_OUT); with --shots also saves screenshots/2x-*.png for the report.
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const BASE = process.argv.find((a) => a.startsWith('http')) || 'http://localhost:4173/';
const SHOTS = process.argv.includes('--shots');
const ONLY = process.env.ONLY; // e.g. ONLY=webkit or ONLY=320x568

// [width, height, safe-area insets]
const NOTCH = { t: 47, b: 34 }, NONE = {};
const SIZES = [
  [320, 568, NONE], [360, 740, NONE], [375, 667, NONE], [390, 844, NOTCH], [393, 852, { t: 59, b: 34 }],
  [414, 896, NOTCH], [430, 932, { t: 59, b: 34 }], [844, 390, { l: 47, r: 47, b: 21 }],
];
const FONT_SIZES = { 100: SIZES, 120: SIZES.filter(([w]) => [320, 390, 430, 844].includes(w)), 150: SIZES.filter(([w]) => [320, 390, 430, 844].includes(w)) };

// seeded progress: enough misses for the 5th "My misses" tile, the misses list and "Reset progress"
const SEEDED = {
  games: 3, best: {}, streak: 0, bestStreak: 4,
  items: Object.fromEntries(['p-IBAMR', 'p-IBAML', 'p-IAFOG', 'l-relation-4591046', 'h-986'].map((id) => [id, { seen: 3, hits: 0, misses: 3, lastKm: 80, last: 1 }])),
  settings: { mode: 'mix', level: 1, zone: 'all', sound: true },
};
const STATES = [
  { name: 'start', q: '', wait: 1100, main: '.cta.start' },
  { name: 'start-misses-zone', q: '?zone=rockies', wait: 1500, main: '.cta.start', seed: SEEDED },
  { name: 'ask-place-long', q: '?q=village at pigeon lake&level=3', wait: 1300, main: '.cta.lock' },
  { name: 'ask-highway', q: '?q=hwy:986&level=3', wait: 1300, main: '.cta.lock' },
  { name: 'ask-lake-long', q: '?q=lake:spray lakes reservoir&level=2', wait: 1300, main: '.cta.lock' },
  { name: 'pin-dropped', q: '?q=gregoire lake estates&level=3&pin=56.3,-111.6', wait: 1600, main: '.cta.lock' },
  { name: 'reveal-place-long', q: '?q=rocky mountain house&level=2&pin=52.8,-113.2&reveal=1', wait: 3800, main: '.cta.next' },
  { name: 'reveal-highway', q: '?q=hwy:616&level=3&pin=51.2,-113.3&reveal=1', wait: 4300, main: '.cta.next' },
  // lettered routes (item 40): the "22X" shield and title, and 2A's wrong-answer reveal, the longest explanation
  { name: 'ask-highway-lettered', q: '?q=hwy:22x&level=3', wait: 1300, main: '.cta.lock' },
  { name: 'reveal-highway-2a', q: '?q=hwy:2a&level=2&pin=52.62,-112.7&reveal=1', wait: 4300, main: '.cta.next' },
  { name: 'reveal-lake-long', q: '?q=lake:spray lakes reservoir&level=2&pin=51.6,-114.6&reveal=1', wait: 3800, main: '.cta.next' },
  { name: 'summary', q: '?summary=1&first=village at pigeon lake&level=3', wait: 2600, main: '.sum-actions' },
  // play a friend: `taps` are clicked in order before measuring (codes are made at runtime, so none is hard-coded)
  { name: 'friend-made', q: '', wait: 1100, taps: ['.friend', '.f-make'], main: '.cta.start', seed: SEEDED },
  { name: 'friend-bad-code', q: '?c=ZZZZZZ', wait: 1100, main: '.cta.start' },
  { name: 'challenge-ask', q: '', wait: 1100, taps: ['.friend', '.f-make', '.cta.start'], main: '.cta.lock', seed: { ...SEEDED, settings: { ...SEEDED.settings, zone: 'edmonton', level: 3 } } },
];

function inPage() {
  const vw = window.innerWidth, vh = window.innerHeight;
  const issues = [];
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity !== 0; };
  const name = (el) => (el.className && typeof el.className === 'string' ? `${el.tagName.toLowerCase()}.${el.className.trim().split(/\s+/).join('.')}` : el.tagName.toLowerCase()) + (el.textContent ? ` "${el.textContent.trim().replace(/\s+/g, ' ').slice(0, 28)}"` : '');
  // 1. page-level horizontal overflow
  const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  if (sw > vw + 0.5) issues.push(`page scrolls sideways: scrollWidth ${sw} > ${vw}`);
  // 2. content overflowing its own box
  const boxes = '#sheet button, #sheet .tile, #sheet .zchip, #sheet .seg, #sheet .sheet-inner:not(.leaving), #sheet .num, #sheet .explain, #sheet .explain summary, #sheet .verdict, #sheet .facts, #sheet .q-row, #sheet .q-text, #sheet .stats, #sheet .recap li, #sheet .miss, #sheet .tag, #sheet h1, #sheet h2, #sheet .hint, #sheet .credits, #hud, #hud > *, #zoom-ctl button';
  for (const el of document.querySelectorAll(boxes)) {
    if (!visible(el) || el.closest('.leaving')) continue;
    if (el.scrollWidth > el.clientWidth + 1) issues.push(`content overflows box: ${name(el)} (${el.scrollWidth} > ${el.clientWidth})`);
  }
  // 3. UI sticking out of the viewport sideways (zone chips may scroll inside their row)
  for (const el of document.querySelectorAll('#sheet .sheet-inner:not(.leaving), #hud > *, #zoom-ctl')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.left < -0.5 || r.right > vw + 0.5) issues.push(`outside viewport horizontally: ${name(el)} (${Math.round(r.left)}..${Math.round(r.right)} of ${vw})`);
  }
  // 4. tap targets
  const zoneRow = document.querySelector('.zone-row')?.getBoundingClientRect();
  for (const el of document.querySelectorAll('#app button, #app summary')) {
    if (!visible(el) || el.closest('.leaving') || getComputedStyle(el.closest('#zoom-ctl') || el).pointerEvents === 'none') continue;
    const r = el.getBoundingClientRect();
    if (el.classList.contains('zchip') && zoneRow && (r.right < zoneRow.left || r.left > zoneRow.right)) continue; // scrolled out of its row
    if (r.height < 43.5 || r.width < 43.5) issues.push(`tap target < 44px: ${name(el)} (${Math.round(r.width)}×${Math.round(r.height)})`);
  }
  return { issues, vw, vh };
}

function mainCheck(sel) {
  const vh = window.innerHeight, vw = window.innerWidth;
  const el = document.querySelector(`.sheet-inner:not(.leaving) ${sel}`) || document.querySelector(sel);
  const out = [];
  if (!el) return [`main action ${sel} missing`];
  const r = el.getBoundingClientRect();
  if (r.top < 0 || r.bottom > vh + 0.5 || r.left < 0 || r.right > vw + 0.5) out.push(`main action ${sel} not fully on screen (${Math.round(r.top)}..${Math.round(r.bottom)} of ${vh})`);
  const hud = document.querySelector('#hud')?.firstElementChild?.getBoundingClientRect();
  const card = document.querySelector('.sheet-inner:not(.leaving)')?.getBoundingClientRect();
  if (hud && card && card.top < hud.bottom - 0.5 && card.left < hud.right && card.right > hud.left) out.push(`card runs under the HUD (card top ${Math.round(card.top)} < HUD ${Math.round(hud.bottom)})`);
  return out;
}

const results = [];
let failures = 0;
for (const [bname, engine] of [['webkit', webkit], ['chromium', chromium]]) {
  if (ONLY && /webkit|chromium/.test(ONLY) && !ONLY.includes(bname)) continue;
  // PW_CHANNEL=chrome runs the Chromium pass in the installed Chrome (as in screenshots.mjs)
  const browser = await engine.launch(bname === 'chromium' && process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  for (const [font, sizes] of Object.entries(FONT_SIZES)) {
    for (const [w, h, safe] of sizes) {
      if (ONLY && /\d+x\d+/.test(ONLY) && !ONLY.includes(`${w}x${h}`)) continue;
      const jobs = STATES.map(async (st) => {
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: bname === 'chromium', reducedMotion: 'no-preference' });
        const vars = Object.entries({ t: 'safe-t', b: 'safe-b', l: 'safe-l', r: 'safe-r' }).map(([k, v]) => `--${v}: ${safe[k] || 0}px;`).join(' ');
        await ctx.addInitScript(({ vars, font, seed }) => {
          if (seed) try { localStorage.setItem('pin-alberta:v1', JSON.stringify(seed)); } catch {}
          else try { localStorage.removeItem('pin-alberta:v1'); } catch {}
          document.addEventListener('DOMContentLoaded', () => {
            const s = document.createElement('style');
            s.textContent = `:root { ${vars} } html { font-size: ${font}% !important; }`;
            document.head.appendChild(s);
          });
        }, { vars, font, seed: st.seed || null });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.goto(BASE + st.q, { waitUntil: 'networkidle' });
        await page.waitForTimeout(st.wait);
        for (const sel of st.taps || []) { await page.click(`.sheet-inner:not(.leaving) ${sel}`); await page.waitForTimeout(700); }
        const { issues } = await page.evaluate(inPage);
        issues.push(...(await page.evaluate(mainCheck, st.main)), ...errors.map((e) => `page error: ${e}`));
        if (SHOTS && font === '100' && bname === 'webkit' && ([320, 390, 430, 844].includes(w)) && ['start', 'reveal-highway'].includes(st.name)) {
          await page.screenshot({ path: `screenshots/2x-${st.name}-${w}x${h}.png` });
        }
        await ctx.close();
        return { bname, font, size: `${w}x${h}`, state: st.name, issues };
      });
      for (const r of await Promise.all(jobs)) {
        results.push(r);
        if (r.issues.length) failures++;
      }
      const row = results.filter((r) => r.bname === bname && r.font === font && r.size === `${w}x${h}`);
      console.log(`${bname.padEnd(8)} ${String(font).padStart(3)}% ${`${w}x${h}`.padEnd(8)} ${row.every((r) => !r.issues.length) ? 'PASS' : 'FAIL'}  ${row.filter((r) => r.issues.length).map((r) => r.state).join(', ')}`);
    }
  }
  await browser.close();
}

const lines = [`Responsive layout QA (${new Date().toISOString()}): ${results.length} checks, ${failures} failing`, ''];
for (const r of results.filter((x) => x.issues.length)) {
  lines.push(`FAIL ${r.bname} ${r.font}% ${r.size} ${r.state}`);
  for (const i of [...new Set(r.issues)]) lines.push(`   - ${i}`);
}
if (!failures) lines.push('All screens pass at all sizes, text sizes and in both engines.');
fs.writeFileSync(process.env.QA_OUT || 'scripts/qa-layout.txt', lines.join('\n') + '\n');
console.log(lines.slice(0, 80).join('\n'));
process.exit(failures ? 1 : 0);
