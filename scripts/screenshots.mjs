#!/usr/bin/env node
// Takes the evidence screenshots with Playwright (Chromium).
//   npm run dev   (in another terminal)   then   npm run screenshots [-- http://localhost:5173/]
// Writes PNGs to screenshots/.
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const BASE = process.argv[2] || 'http://localhost:5173/';
const OUT = 'screenshots';
fs.mkdirSync(OUT, { recursive: true });

const phone = { ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
const shots = [
  // name, query, device, wait ms
  ['01-start-390', '', phone, 900],
  ['02-question-place-390', '?q=calmar&level=2', phone, 1200],
  ['03-pin-dropped-390', '?q=pipestone&level=3&pin=53.10,-113.70', phone, 1400],
  ['04-correct-reveal-calmar-390', '?q=calmar&level=2&pin=53.27,-113.83&reveal=1', phone, 3600],
  ['05-wrong-highway-reveal-390', '?q=hwy:616&level=3&pin=51.2,-113.3&reveal=1', phone, 4200],
  ['06-wrong-core-highway-390', '?q=hwy:43&level=1&pin=53.2,-111.2&reveal=1', phone, 4200],
  ['07-lake-reveal-390', '?q=lake:pigeon lake&level=1&pin=53.3,-114.4&reveal=1', phone, 3600],
  ['08-question-highway-390', '?q=hwy:881&level=3', phone, 1200],
  ['15-question-place-zoomed-edmonton-390', '?q=calmar&level=2&view=53.45,-113.55,6', phone, 2000],
  ['16-question-lake-390', '?q=lake:pigeon lake&level=1', phone, 1200],
  ['17-question-zoomed-banff-390', '?q=calmar&level=2&view=51.25,-115.75,6', phone, 2000],
  ['18-question-zoomed-southeast-prairie-390', '?q=calmar&level=2&view=49.9,-111.0,4', phone, 2000],
  ['20-labels-lake-question-province-390', '?q=lake:pigeon lake&level=1', phone, 1500],
  ['21-labels-lake-question-zoomed-390', '?q=lake:pigeon lake&level=1&view=53.0,-113.9,4', phone, 2000],
  ['22-labels-highway-question-province-390', '?q=hwy:881&level=3', phone, 1500],
  ['23-labels-highway-question-zoomed-390', '?q=hwy:881&level=3&view=51.1,-114.0,3', phone, 2000],
  ['24-labels-highway-reveal-390', '?q=hwy:616&level=3&pin=51.2,-113.3&reveal=1', phone, 4600],
  ['12-zone-picker-central-390', '?zone=central', phone, 1800],
  ['13-zone-question-central-390', '?zone=central&mode=places&level=2&play=1', phone, 1800],
  ['14-zone-rockies-highway-reveal-390', '?zone=rockies&q=hwy:40&level=2&pin=52.0,-115.3&reveal=1', phone, 4200],
  ['09-desktop-start', '', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, 900],
  ['19-desktop-question-place', '?q=calmar&level=2', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, 1200],
  ['10-desktop-highway-reveal', '?q=hwy:2&level=1&pin=51.6,-112.4&reveal=1', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, 4200],
];

const only = process.env.ONLY;
const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
for (const [name, q, dev, ms] of shots) {
  if (only && !name.includes(only)) continue;
  const ctx = await browser.newContext({ ...dev });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(BASE + q, { waitUntil: 'networkidle' });
  await page.waitForTimeout(ms);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`${OUT}/${name}.png`, errors.length ? 'ERRORS: ' + errors.join(' | ') : '');
  await ctx.close();
}

// interaction smoke test: real taps on the map, lock in, next — on a touch phone
{
  const ctx = await browser.newContext({ ...phone });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('radio', { name: /Mix/ }).click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: /Start round/ }).click();
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(700);
    await page.touchscreen.tap(195 + ((i * 37) % 80) - 40, 330 + ((i * 53) % 120) - 60);
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: /Lock it in/ }).click();
    await page.waitForTimeout(2600);
    if (i === 9) break;
    await page.getByRole('button', { name: /^Next/ }).click();
  }
  await page.getByRole('button', { name: /See results/ }).click();
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${OUT}/11-round-summary-390.png` });
  console.log(`${OUT}/11-round-summary-390.png`, errors.length ? 'ERRORS: ' + errors.join(' | ') : '(full round played by taps, no errors)');
  await ctx.close();
}
await browser.close();
