#!/usr/bin/env node
// Spot-checks the bundled data against independent sources and known geography.
//   npm run check:data      → prints a report (also saved to scripts/spot-check.txt)
//
// 1. Places: CGNDB point vs GeoNames (independent gazetteer, CC BY 4.0) for a sample of names.
// 2. Highways: the bundled OSM line must pass close to towns the route is known to serve
//    (town points from CGNDB), and far from towns it doesn't.
// 3. Lakes: the CGNDB point for the lake name must fall inside (or right next to) the OSM polygon.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RAW = path.join(ROOT, 'data-raw');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data', f), 'utf8'));
const places = read('places.json'), highways = read('highways.json'), lakes = read('lakes.json');
const zones = read('zones.json');
const lines = [];
const out = (...a) => { const s = a.join(' '); lines.push(s); console.log(s); };

const R = 6371.0088, RAD = Math.PI / 180;
const hav = (a, b) => 2 * R * Math.asin(Math.sqrt(Math.sin((b[1] - a[1]) * RAD / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin((b[0] - a[0]) * RAD / 2) ** 2));
function distToLines(p, ls) {
  let best = Infinity;
  const kx = Math.cos(p[1] * RAD);
  for (const l of ls) for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b = l[i];
    const ax = (a[0] - p[0]) * kx, ay = a[1] - p[1], dx = (b[0] - a[0]) * kx, dy = b[1] - a[1];
    const L = dx * dx + dy * dy; let t = L ? -(ax * dx + ay * dy) / L : 0; t = Math.max(0, Math.min(1, t));
    best = Math.min(best, hav(p, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]));
  }
  return best;
}
const linesOf = (g) => g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();
function inPoly(p, g) {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  return polys.some((poly) => {
    let inside = false;
    for (const ring of poly) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}
const P = (name, type) => places.find((p) => p.name === name && (!type || p.type === type));

// ---------------------------------------------------------------- 1. places vs GeoNames
const gnZip = path.join(RAW, 'geonames-CA.zip');
if (!fs.existsSync(gnZip)) execFileSync('curl', ['-sS', '-L', '--fail', '-o', gnZip, 'https://download.geonames.org/export/dump/CA.zip']);
const gnTxt = execFileSync('unzip', ['-p', gnZip, 'CA.txt'], { maxBuffer: 1 << 30 }).toString('utf8');
const gn = new Map();
for (const row of gnTxt.split('\n')) {
  const c = row.split('\t');
  if (c[10] !== '01' || c[6] !== 'P') continue; // admin1 01 = Alberta, class P = populated place
  if (!gn.has(c[1])) gn.set(c[1], []);
  gn.get(c[1]).push({ lat: +c[4], lon: +c[5], code: c[7], pop: +c[14] });
}
out('## 1. Places: CGNDB coordinates (bundled) vs GeoNames (independent)');
out('name | bundled type | bundled lat,lon | GeoNames lat,lon | Δ km');
const sample = ['Calmar', 'Pipestone', 'Calgary', 'Edmonton', 'Red Deer', 'Lethbridge', 'Grande Prairie', 'Fort McMurray', 'Medicine Hat', 'Drumheller',
  'Canmore', 'Peace River', 'High Level', 'Lac La Biche', 'Nanton', 'Vulcan', 'Hinton', 'Pincher Creek', 'Wetaskiwin', 'Smoky Lake', 'Thorsby', 'Warburg', 'Millet', 'Sherwood Park'];
let worst = 0;
for (const n of sample) {
  const p = P(n);
  if (!p) { out(`${n} | MISSING from bundle`); continue; }
  const cands = gn.get(n) || [];
  if (!cands.length) { out(`${n} | ${p.type} | ${p.lat},${p.lon} | (not in GeoNames) |`); continue; }
  const g = cands.reduce((m, c) => (hav([p.lon, p.lat], [c.lon, c.lat]) < hav([p.lon, p.lat], [m.lon, m.lat]) ? c : m));
  const d = hav([p.lon, p.lat], [g.lon, g.lat]);
  worst = Math.max(worst, d);
  out(`${n} | ${p.type}${p.pop ? ` (pop ${p.pop})` : ''} | ${p.lat},${p.lon} | ${g.lat},${g.lon} | ${d.toFixed(2)}`);
}
out(`max Δ in sample: ${worst.toFixed(2)} km`);
const calmar = P('Calmar'), pipe = P('Pipestone');
out(`Calmar ↔ Pipestone (hamlet): ${hav([calmar.lon, calmar.lat], [pipe.lon, pipe.lat]).toFixed(1)} km apart; Pipestone CGNDB ${pipe.cgndb}, legal land description ${pipe.lsd}`);

// ---------------------------------------------------------------- 2. highways vs towns
out('\n## 2. Highways: distance from bundled OSM route to towns it serves (CGNDB points)');
const expect = [
  ['1', ['Banff', 'Canmore', 'Calgary', 'Brooks', 'Medicine Hat'], ['Edmonton']],
  ['2', ['Red Deer', 'Leduc', 'Airdrie', 'Fort Macleod', 'Cardston'], ['Medicine Hat']],
  ['3', ['Lethbridge', 'Fort Macleod', 'Medicine Hat', 'Taber'], ['Calgary']],
  ['16', ['Jasper', 'Hinton', 'Edson', 'Vegreville', 'Lloydminster'], ['Calgary']],
  ['43', ['Whitecourt', 'Valleyview', 'Grande Prairie'], ['Red Deer']],
  ['63', ['Fort McMurray'], ['Calgary', 'Grande Prairie']],
  ['9', ['Drumheller', 'Hanna', 'Oyen'], ['Edmonton']],
  ['11', ['Rocky Mountain House', 'Sylvan Lake'], ['Lethbridge']],
  ['40', ['Grande Cache'], ['Medicine Hat']],
  ['201', ['Calgary'], ['Edmonton']],
  ['216', ['Edmonton'], ['Calgary']],
  ['28', ['Bonnyville', 'Cold Lake'], ['Calgary']],
  // lettered routes (item 40): every section's towns, per the Wikipedia list's termini. 'Town:km' marks
  // a terminus given as "west of High Prairie", "south of Guy" …, checked against that distance instead
  ['2A', ['High River', 'Okotoks', 'Crossfield', 'Carstairs', 'Olds', 'Bowden', 'Innisfail', 'Penhold', 'Red Deer', 'Blackfalds', 'Lacombe', 'Ponoka', 'Wetaskiwin', 'Millet', 'Leduc', 'Smith', 'Guy:12', 'High Prairie:16', 'Grimshaw'], ['Medicine Hat', 'Lethbridge']],
  ['1A', ['Lake Louise', 'Banff', 'Canmore', 'Exshaw', 'Cochrane', 'Calgary'], ['Edmonton']],
  ['1X', ['Exshaw:8', 'Seebe'], ['Edmonton']],
  ['3A', ['Lundbreck', 'Monarch', 'Barnwell', 'Grassy Lake'], ['Calgary']],
  ['10X', ['Rosedale'], ['Calgary']],
  ['11A', ['Rocky Mountain House', 'Sylvan Lake', 'Red Deer'], ['Lethbridge']],
  ['12A', ['Bentley', 'Gull Lake'], ['Edmonton']],
  ['13A', ['Westerose', 'Ma-Me-O Beach', 'Camrose'], ['Calgary']],
  ['16A', ['Evansburg', 'Entwistle', 'Stony Plain', 'Spruce Grove', 'Edmonton', 'Vegreville'], ['Calgary']],
  ['20A', ['Rimbey'], ['Calgary']],
  ['22X', ['Priddis', 'Indus', 'Carseland:10'], ['Edmonton']],
  ['28A', ['Bon Accord', 'Gibbons'], ['Calgary']],
  ['41A', ['Medicine Hat', 'Dunmore:8'], ['Calgary']],
  ['64A', ['Fairview'], ['Calgary']],
  ['93A', ['Jasper'], ['Calgary']],
  ['834A', ['Tofield'], ['Calgary']],
];
for (let [ref, near, far] of expect) {
  const h = highways.find((x) => x.ref === ref);
  if (!h) { out(`Hwy ${ref}: MISSING`); continue; }
  const ls = linesOf(h.geometry);
  const tolOf = {};
  near = near.map((x) => { const [n, t] = x.split(':'); if (t) tolOf[n] = +t; return n; });
  const nearD = near.map((n) => { const p = P(n); return p ? `${n} ${distToLines([p.lon, p.lat], ls).toFixed(1)}${tolOf[n] ? ` (terminus, < ${tolOf[n]})` : ''}` : `${n} ?`; });
  const farD = far.map((n) => { const p = P(n); return p ? `${n} ${Math.round(distToLines([p.lon, p.lat], ls))}` : `${n} ?`; });
  // ring roads circle the city centre point; lettered routes that end at Calgary or Edmonton (1A, 16A,
  // 22X, 28A) stop at the city limit or a ring road, up to ~12 km from the CGNDB centre point
  const tol = (n) => tolOf[n] ?? (ref === '201' || ref === '216' ? 15 : ref === '43' ? 8 : /[A-Z]$/.test(ref) && ['Calgary', 'Edmonton'].includes(n) ? 15 : 6);
  const ok = near.every((n) => { const p = P(n); return p && distToLines([p.lon, p.lat], ls) < tol(n); }) && far.every((n) => { const p = P(n); return p && distToLines([p.lon, p.lat], ls) > 30; });
  out(`Hwy ${ref} (${h.lenKm} km, ${h.axis}) ${ok ? 'OK ' : 'CHECK'} | near (km): ${nearD.join(', ')} | far (km): ${farD.join(', ')}`);
}

// ---------------------------------------------------------------- 3. lakes vs CGNDB points
out('\n## 3. Lakes: CGNDB name point vs bundled OSM polygon');
const csvDir = path.join(RAW, 'cgn');
const csv = fs.readFileSync(path.join(csvDir, fs.readdirSync(csvDir).find((f) => f.endsWith('.csv'))), 'utf8');
function parseCSV(text) {
  const rows = []; let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; } else field += c;
  }
  const head = rows.shift().map((h) => h.replace(/^\uFEFF/, ''));
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const cgnLake = new Map();
for (const r of parseCSV(csv)) {
  if (r['Concise Code'] !== 'LAKE') continue;
  const n = r['Geographical Name'];
  if (!cgnLake.has(n)) cgnLake.set(n, []);
  cgnLake.get(n).push([+r.Longitude, +r.Latitude]);
}
let lakeOk = 0, lakeBad = [];
for (const l of lakes) {
  const pts = cgnLake.get(l.name) || cgnLake.get(l.osmName) || [];
  if (!pts.length) { out(`${l.name}: no CGNDB lake point with this exact name`); continue; }
  const best = pts.map((p) => ({ p, inside: inPoly(p, l.geometry), d: distToLines(p, linesOf(l.geometry)) })).sort((a, b) => (b.inside - a.inside) || a.d - b.d)[0];
  const good = best.inside || best.d < 3;
  if (good) lakeOk++; else lakeBad.push(l.name);
  out(`${l.name} (${l.areaKm2} km², tier ${l.tier}): CGNDB point ${best.inside ? 'inside polygon' : `${best.d.toFixed(1)} km from shore`} ${good ? 'OK' : 'CHECK'}`);
}
out(`lakes matching CGNDB: ${lakeOk}/${lakes.length}${lakeBad.length ? ' · check: ' + lakeBad.join(', ') : ''}`);

// ---------------------------------------------------------------- 4. zones
out('\n## 4. Zones (StatCan 2021 economic regions, grouped)');
for (const z of zones) {
  out(`${z.name}: ${z.erNames.join(' + ')} | places ${places.filter((p) => p.zones?.includes(z.id)).length}, highways ${highways.filter((h) => h.zones?.includes(z.id)).length}, lakes ${lakes.filter((l) => l.zones?.includes(z.id)).length}`);
}
const zz = (n) => P(n)?.zones?.join(',');
out(`zone of Calmar: ${zz('Calmar')} · Pipestone: ${zz('Pipestone')} · Canmore: ${zz('Canmore')} · Lethbridge: ${zz('Lethbridge')} · Red Deer: ${zz('Red Deer')} · Grande Prairie: ${zz('Grande Prairie')}`);

fs.writeFileSync(path.join(ROOT, 'scripts', 'spot-check.txt'), lines.join('\n') + '\n');
