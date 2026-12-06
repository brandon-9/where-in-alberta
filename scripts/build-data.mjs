#!/usr/bin/env node
// Builds the game's bundled geodata (src/data/*.json) from authoritative open sources.
//
//   npm run build:data            # uses cached downloads in data-raw/ when present
//   npm run build:data -- --fresh # re-download everything
//   npm run build:data -- --only=cities  # only src/data/cities.json (major-city footprints + arterials)
//
// Sources (see DATA_SOURCES.md for licences):
//   - Places:   Canadian Geographical Names Database (CGNDB), Alberta CSV  (NRCan, OGL-Canada)
//   - Status/population: Alberta Municipal Affairs Population List 2025  (OGL-Alberta)
//   - Highways & lakes: OpenStreetMap via the Overpass API  (ODbL)
//   - Major-city footprints: 2021 dissemination areas from the same census package (density proxy)
//   - Outline & practice zones: Alberta Census Boundaries 2021 (StatCan economic regions via GeoDiscover Alberta, OGL-Alberta)
//
// Every coordinate in the output comes from one of these files; nothing is typed by hand.
// Downloads go through `curl` so that system proxy settings are honoured.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import mapshaper from 'mapshaper';
import ExcelJS from 'exceljs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RAW = path.join(ROOT, 'data-raw');
const OUT = path.join(ROOT, 'src', 'data');
const FRESH = process.argv.includes('--fresh');
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice(7) ?? null; // --only=cities
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const UA = 'pin-alberta-databuild/1.0 (static educational game; data build script)';

const SRC = {
  cgndb: 'https://ftp.cartes.canada.ca/pub/nrcan_rncan/vector/geobase_cgn_toponyme/prov_csv_eng/cgn_ab_csv_eng.zip',
  mapl: 'https://open.alberta.ca/dataset/8dae0ffd-dbb7-46f7-89eb-efa64b2ce385/resource/387c1c81-cfcb-4616-be4e-dc829c7fd6fb/download/2025-mapl-worksheets-for-internet-posting.xlsx',
  // Alberta Census Boundaries – Current (2021 Census; Statistics Canada boundaries republished by GeoDiscover Alberta, OGL-Alberta)
  censusBoundaries: 'https://extranet.gov.ab.ca/srd/geodiscover/srd_pub/boundaries/census/Alberta_Census_Boundaries_SHP.zip',
  // Natural Regions and Subregions of Alberta (Natural Regions Committee 2006; OGL-Alberta). This is the
  // ESRI REST resource listed on open.alberta.ca dataset ee40ba5f-5bbb-431e-86b9-63a818e0c8d3; we ask
  // the server for GeoJSON in WGS84 with light server-side generalization (~200 m).
  naturalSubregions: 'https://geospatial.alberta.ca/titan/rest/services/biota/natural_subregions_alberta_2005/FeatureServer/0/query?' +
    new URLSearchParams({ where: '1=1', outFields: 'NSRNAME,NRNAME', outSR: '4326', maxAllowableOffset: '0.002', geometryPrecision: '5', f: 'geojson' }),
};

// Natural subregion → landscape class drawn on the map (texture + tint). Rocky Mountain is split so peaks
// only appear in the Alpine and Subalpine subregions; the Montane valleys get a gentler treatment.
const LANDSCAPE = {
  'Alpine': 'alpine', 'Subalpine': 'alpine', 'Montane': 'montane',
  'Upper Foothills': 'foothills', 'Lower Foothills': 'foothills',
  'Central Parkland': 'parkland', 'Foothills Parkland': 'parkland', 'Peace River Parkland': 'parkland',
  'Dry Mixedgrass': 'grassland', 'Mixedgrass': 'grassland', 'Northern Fescue': 'grassland', 'Foothills Fescue': 'grassland',
  'Kazan Uplands': 'shield',
  // every other subregion belongs to the Boreal natural region
};

// Practice zones = groups of Statistics Canada 2021 economic regions (ERUID → zone)
const ZONES = [
  { id: 'southern', name: 'Southern Alberta', short: 'Southern', ers: ['4810'] },          // Lethbridge–Medicine Hat
  { id: 'calgary', name: 'Calgary area', short: 'Calgary area', ers: ['4830'] },          // Calgary
  { id: 'central', name: 'Central Alberta', short: 'Central', ers: ['4850', '4820'] },    // Red Deer; Camrose–Drumheller
  { id: 'edmonton', name: 'Edmonton area', short: 'Edmonton area', ers: ['4860'] },       // Edmonton
  { id: 'rockies', name: 'Rockies & foothills', short: 'Rockies', ers: ['4840'] },        // Banff–Jasper–Rocky Mountain House
  { id: 'northern', name: 'Northern Alberta', short: 'Northern', ers: ['4870', '4880'] }, // Athabasca–Grande Prairie–Peace River; Wood Buffalo–Cold Lake
];
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// ---------------------------------------------------------------- helpers
const log = (...a) => console.log('[data]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function download(url, file) {
  const dest = path.join(RAW, file);
  if (!FRESH && fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
  log('download', url);
  execFileSync('curl', ['-sS', '-L', '--fail', '-A', UA, '-o', dest, url], { stdio: 'inherit' });
  return dest;
}

async function overpass(query, file) {
  const dest = path.join(RAW, file);
  if (!FRESH && fs.existsSync(dest)) {
    try { return JSON.parse(fs.readFileSync(dest, 'utf8')); } catch { /* re-fetch */ }
  }
  // The main instance is often "at capacity": retry it with backoff; try mirrors only now and then.
  let wait = 15_000;
  for (let attempt = 0; attempt < 24; attempt++) {
    const endpoint = attempt % 4 === 3 ? OVERPASS[1 + ((attempt >> 2) % (OVERPASS.length - 1))] : OVERPASS[0];
    log(`overpass (${file}) attempt ${attempt + 1} → ${endpoint}`);
    try {
      execFileSync('curl', ['-sS', '-m', '600', '-A', UA, '-o', dest + '.tmp',
        '--data-urlencode', `data=${query}`, endpoint], { stdio: 'inherit' });
      const text = fs.readFileSync(dest + '.tmp', 'utf8');
      const json = JSON.parse(text); // throws on HTML error pages
      if (json.remark && /error|timed out/i.test(json.remark)) throw new Error(json.remark);
      fs.renameSync(dest + '.tmp', dest);
      return json;
    } catch (e) {
      log('  failed:', String(e.message || e).slice(0, 120));
      await sleep(wait);
      wait = Math.min(wait * 1.5, 90_000);
    }
  }
  throw new Error(`Overpass query ${file} failed after retries`);
}

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const head = rows.shift().map((h) => h.replace(/^﻿/, ''));
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
const R = 6371.0088;
function haversine([lon1, lat1], [lon2, lat2]) {
  const t = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * t) / 2) ** 2 +
    Math.cos(lat1 * t) * Math.cos(lat2 * t) * Math.sin(((lon2 - lon1) * t) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

async function ms(commands, inputs) {
  return mapshaper.applyCommands(commands, inputs);
}

// ---------------------------------------------------------------- outline
function censusShp(name) {
  const zip = download(SRC.censusBoundaries, 'ab-census-boundaries-shp.zip');
  const dir = path.join(RAW, 'census');
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('unzip', ['-o', '-q', zip, '-d', dir]);
  const find = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p); if (r) return r; } else if (f.name === name) return p; } return null; };
  const shp = find(dir);
  if (!shp) throw new Error(`${name} not found in census boundary package`);
  return shp;
}

async function buildOutline() {
  // Provincial outline = union of the 2021 economic regions (Statistics Canada boundaries, 10TM → WGS84).
  // `clip` (light simplification) is used to clip highways and lakes; `outline` is the display version.
  const shp = censusShp('AB_ER_2021.shp');
  const out = await ms(`-i "${shp}" -proj wgs84 -dissolve -each "name='Alberta'" -o clip.json format=geojson precision=0.0001 -simplify 4% keep-shapes -o outline.json format=geojson precision=0.0005`, {});
  return { clip: JSON.parse(out['clip.json']), outline: JSON.parse(out['outline.json']) };
}

// ---------------------------------------------------------------- places
const MAPL_TYPES = { City: 'city', Town: 'town', Village: 'village', 'Summer Village': 'summer village' };
const PREFIX = /^(City|Town|Village|Summer Village) of /;

async function buildPlaces() {
  const zip = download(SRC.cgndb, 'cgn_ab_csv_eng.zip');
  const csvDir = path.join(RAW, 'cgn');
  fs.mkdirSync(csvDir, { recursive: true });
  execFileSync('unzip', ['-o', '-q', zip, '-d', csvDir]);
  const csvFile = fs.readdirSync(csvDir).find((f) => f.endsWith('.csv'));
  const cgn = parseCSV(fs.readFileSync(path.join(csvDir, csvFile), 'utf8'));
  log('CGNDB rows', cgn.length);

  const xlsx = download(SRC.mapl, 'mapl-2025.xlsx');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsx);
  const ws = wb.getWorksheet('Data');
  const mapl = [];
  ws.eachRow((r, i) => {
    if (i < 2) return;
    const v = r.values;
    mapl.push({ code: v[1], type: v[2], legal: v[3], pop: typeof v[5] === 'number' ? v[5] : null });
  });

  const byName = new Map();
  for (const r of cgn) {
    const k = r['Geographical Name'];
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(r);
  }
  const pick = (name, generic) => (byName.get(name) || []).filter((r) => (r['Generic Category'] === 'Populated Place' || r['Concise Code'] === 'MUN1') && (!generic || generic.includes(r['Generic Term'])));

  const places = [];
  const problems = [];
  const used = new Set();
  const add = (r, type, extra = {}) => {
    used.add(r['CGNDB ID']);
    places.push({
      id: 'p-' + r['CGNDB ID'],
      name: r['Geographical Name'],
      type,
      lat: round(+r.Latitude, 4),
      lon: round(+r.Longitude, 4),
      rel: +r['Relevance at Scale'] || 0,
      cgndb: r['CGNDB ID'],
      lsd: r.Location || undefined,
      ...extra,
    });
  };

  // 1. Incorporated urban municipalities: status + population from Municipal Affairs, point from CGNDB
  for (const m of mapl) {
    const type = MAPL_TYPES[m.type];
    if (!type) continue;
    const name = m.legal.replace(PREFIX, '').trim();
    const generic = { city: ['City'], town: ['Town'], village: ['Village'], 'summer village': ['Summer Village'] }[type];
    let hits = pick(name, generic);
    if (!hits.length) hits = pick(name); // status changed recently or generic differs
    if (hits.length !== 1) { problems.push(`${m.type} "${m.legal}": ${hits.length} CGNDB matches`); if (!hits.length) continue; }
    add(hits[0], type, { pop: m.pop, legal: m.legal });
  }

  // 2. Specialized municipality townsites and urban service areas
  const special = [
    // [CGNDB name, generic term, game type]
    ['Jasper', ['Locality'], 'specialized municipality'],          // Municipality of Jasper townsite
    ['Municipality of Crowsnest Pass', ['Specialized Municipality'], 'specialized municipality'],
    ['Fort McMurray', ['Hamlet'], 'urban service area'],            // Regional Municipality of Wood Buffalo
    ['Sherwood Park', ['Urban Community'], 'urban service area'],   // Strathcona County
  ];
  for (const [name, generic, type] of special) {
    const hits = pick(name, generic);
    if (hits.length !== 1) { problems.push(`special "${name}": ${hits.length} matches`); continue; }
    const extra = {};
    if (name === 'Jasper') { extra.pop = mapl.find((m) => m.legal === 'Municipality of Jasper')?.pop ?? null; extra.legal = 'Municipality of Jasper'; }
    if (name === 'Municipality of Crowsnest Pass') { extra.pop = mapl.find((m) => m.legal === name)?.pop ?? null; extra.legal = name; }
    add(hits[0], type, extra);
    if (name === 'Municipality of Crowsnest Pass') places[places.length - 1].name = 'Crowsnest Pass';
  }

  // 3. Metis Settlements (CGNDB points; population from Municipal Affairs)
  for (const r of cgn.filter((r) => r['Generic Term'] === 'Metis Settlement')) {
    const m = mapl.find((x) => x.legal === r['Geographical Name']);
    add(r, 'Metis settlement', { pop: m?.pop ?? null });
    places[places.length - 1].name = r['Geographical Name'].replace(/ Metis Settlement$/, '');
  }

  // 4. Hamlets (CGNDB generic "Hamlet")
  for (const r of cgn.filter((r) => r['Generic Term'] === 'Hamlet')) {
    if (used.has(r['CGNDB ID'])) continue;
    add(r, 'hamlet');
  }

  // 5. Villages listed in CGNDB but no longer on the Municipal Affairs list (dissolved) — report, don't use
  const maplNames = new Set(mapl.map((m) => m.legal.replace(PREFIX, '').trim()));
  const dissolved = cgn.filter((r) => ['Village', 'Town', 'City', 'Summer Village'].includes(r['Generic Term']) && !used.has(r['CGNDB ID']) && !maplNames.has(r['Geographical Name']));
  for (const r of dissolved) {
    problems.push(`CGNDB ${r['Generic Term']} "${r['Geographical Name']}" is not on the 2025 Municipal Affairs list (dissolved) — kept as "former ${r['Generic Term'].toLowerCase()}"`);
    add(r, `former ${r['Generic Term'].toLowerCase()}`);
  }

  // tiers: 1 = big & famous … 4 = deep cuts
  for (const p of places) {
    if (p.type === 'city' || p.type === 'urban service area') p.tier = 1;
    else if (p.type === 'town') p.tier = (p.pop ?? 0) >= 9000 ? 1 : 2;
    else if (p.type === 'specialized municipality') p.tier = 2;
    else if (p.type === 'village' || p.type === 'Metis settlement') p.tier = 3;
    else if (p.type === 'hamlet') p.tier = p.rel >= 1_000_000 ? 3 : 4;
    else p.tier = 4; // summer villages
  }

  // disambiguate duplicate names with a "near X" hint (nearest tier-1/2 place)
  const anchors = places.filter((p) => p.tier <= 2);
  const counts = {};
  for (const p of places) counts[p.name] = (counts[p.name] || 0) + 1;
  for (const p of places) {
    let best = null, bd = Infinity;
    for (const a of anchors) {
      if (a === p) continue;
      const d = haversine([p.lon, p.lat], [a.lon, a.lat]);
      if (d < bd) { bd = d; best = a; }
    }
    p.near = best ? { name: best.name, km: Math.round(bd) } : undefined;
    if (counts[p.name] > 1) p.dup = true;
  }

  places.sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
  for (const p of places) delete p.rel;
  log('places', places.length, Object.entries(places.reduce((o, p) => ((o[p.type] = (o[p.type] || 0) + 1), o), {})));
  return { places, problems };
}

// ---------------------------------------------------------------- highways
const AREA = 'area["ISO3166-2"="CA-AB"]->.a;';
const LETTERED = /^\d+[A-Z]$/; // 2A, 16A, 22X, 834A …

function relRef(t) {
  if (t.network === 'CA:AB:QEII') return '2';
  return t.ref ? String(t.ref).trim() : null;
}

function joinWays(ways) {
  // ways: arrays of [lon,lat]; greedily join on shared endpoints so lines are continuous
  const segs = ways.map((w) => w.slice());
  const out = [];
  const key = (p) => p[0].toFixed(6) + ',' + p[1].toFixed(6);
  while (segs.length) {
    let cur = segs.pop();
    let grown = true;
    while (grown) {
      grown = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const a0 = key(cur[0]), a1 = key(cur[cur.length - 1]), b0 = key(s[0]), b1 = key(s[s.length - 1]);
        if (a1 === b0) cur = cur.concat(s.slice(1));
        else if (a1 === b1) cur = cur.concat(s.slice(0, -1).reverse());
        else if (a0 === b1) cur = s.concat(cur.slice(1));
        else if (a0 === b0) cur = s.slice().reverse().concat(cur.slice(1));
        else continue;
        segs.splice(i, 1);
        grown = true;
        break;
      }
    }
    out.push(cur);
  }
  return out;
}

const BBOX = '[bbox:48.99,-120.1,60.01,-109.9]';

async function fetchGeomById(rels, prefix, chunk = 25) {
  // fetch full geometry in small batches by id: the public Overpass servers reject big queries when busy
  const out = [];
  const ids = rels.map((r) => r.id).sort((a, b) => a - b);
  for (let i = 0; i < ids.length; i += chunk) {
    const part = ids.slice(i, i + chunk);
    const type = rels[0].type === 'way' ? 'way' : 'rel';
    const q = `[out:json][timeout:300];${type}(id:${part.join(',')});out geom;`;
    const data = await overpass(q, `${prefix}-${part[0]}-${part.length}.json`);
    out.push(...data.elements);
  }
  return out;
}

async function buildHighways(outline) {
  const tagQ = `[out:json][timeout:300]${BBOX};(rel["route"="road"]["network"~"^CA:AB"];rel["route"="road"]["ref"~"^(1|16)$"]["network"~"transcanada",i];);out tags bb;`;
  const tagData = await overpass(tagQ, 'osm-highway-tags.json');
  const rels = tagData.elements.filter((r) => {
    const ref = relRef(r.tags || {});
    if (!ref || !/^\d+$/.test(ref)) return false;
    const n = +ref;
    if (!((n >= 1 && n <= 216) || (n >= 500 && n <= 986))) return false;
    if (/transcanada/i.test(r.tags.network || '')) {
      // only the Alberta section of the Trans-Canada
      const b = r.bounds; if (!b || b.maxlon < -120 || b.minlon > -110) return false;
    }
    return true;
  });
  // relation bounding boxes (cheap) for the numbering check over *all* 500–986 highways
  const bbByRef = new Map();
  for (const r of rels) {
    const ref = relRef(r.tags), b = r.bounds;
    const cur = bbByRef.get(ref) || [Infinity, Infinity, -Infinity, -Infinity];
    bbByRef.set(ref, [Math.min(cur[0], b.minlon), Math.min(cur[1], b.minlat), Math.max(cur[2], b.maxlon), Math.max(cur[3], b.maxlat)]);
  }
  const span = (b) => Math.max((b[2] - b[0]) * 111.32 * Math.cos(((b[1] + b[3]) / 2) * Math.PI / 180), (b[3] - b[1]) * 110.57);
  // geometry for: every core highway + the 500–986 highways spanning at least 70 km
  const want = rels.filter((r) => { const ref = relRef(r.tags); return +ref <= 216 || span(bbByRef.get(ref)) >= 70; });
  log('highway relations', rels.length, '→ fetching geometry for', want.length);
  const data = { elements: await fetchGeomById(want, 'osm-hw-geom') };
  // Lettered routes (item 40): 2A, 1A, 16A, 22X … are core routes too (network CA:AB:primary), but the
  // numeric filter above dropped them. They are fetched separately, so the numeric fetch and its cache
  // stay as they were: their route relations, plus Alberta highway ways tagged with the same ref, for
  // the sections that have no relation in OSM (2A High River–Okotoks–Calgary, 12A Bentley–Gull Lake).
  const letterRels = tagData.elements.filter((r) => LETTERED.test(relRef(r.tags || {}) || '') && /^CA:AB/.test(r.tags.network || ''));
  data.elements.push(...await fetchGeomById(letterRels, 'osm-hw-letter-geom'));
  const letterWays = (await overpass(`[out:json][timeout:300];${AREA}way(area.a)["highway"]["ref"~"(^|;) *[0-9]+[A-Z] *(;|$)"];out tags geom;`, 'osm-hw-letter-ways.json')).elements
    // built roads only: not proposed bypasses (3X, 4X), paths, or town streets carrying an old ref (391A)
    .filter((w) => /^(motorway|trunk|primary|secondary|tertiary)$/.test(w.tags.highway));
  log('lettered highway relations', letterRels.length, '| ways tagged with a lettered ref', letterWays.length);
  const byRef = new Map();
  const seenWay = new Map();
  for (const rel of data.elements) {
    if (rel.type !== 'relation') continue;
    const ref = relRef(rel.tags || {});
    if (!byRef.has(ref)) { byRef.set(ref, []); seenWay.set(ref, new Set()); }
    for (const m of rel.members || []) {
      if (m.type !== 'way' || !m.geometry) continue;
      if (seenWay.get(ref).has(m.ref)) continue;
      seenWay.get(ref).add(m.ref);
      const coords = m.geometry.filter(Boolean).map((g) => [g.lon, g.lat]);
      if (coords.length > 1) byRef.get(ref).push(coords);
    }
  }
  for (const w of letterWays) {
    for (const ref of String(w.tags.ref).split(';').map((x) => x.trim()).filter((x) => LETTERED.test(x))) {
      if (!byRef.has(ref)) { byRef.set(ref, []); seenWay.set(ref, new Set()); }
      if (seenWay.get(ref).has(w.id) || !w.geometry) continue;
      seenWay.get(ref).add(w.id);
      const coords = w.geometry.filter(Boolean).map((g) => [g.lon, g.lat]);
      if (coords.length > 1) byRef.get(ref).push(coords);
    }
  }
  const raw = { type: 'FeatureCollection', features: [] };
  for (const [ref, ways] of byRef) {
    raw.features.push({ type: 'Feature', properties: { ref }, geometry: { type: 'MultiLineString', coordinates: joinWays(ways) } });
  }
  log('highway refs from OSM', raw.features.length);

  // clip to Alberta (Trans-Canada relations can extend past the border), simplify. The lettered routes
  // go through their own pass: mapshaper simplifies shared topology, so adding them to the numeric
  // pass would move vertices of the numbered highways they touch.
  const feats = [];
  for (const group of [raw.features.filter((f) => !LETTERED.test(f.properties.ref)), raw.features.filter((f) => LETTERED.test(f.properties.ref))]) {
    const out = await ms(
      '-i hw.json -i outline.json -clip target=hw outline -simplify target=hw interval=250 -filter-slivers -o target=hw hw-out.json format=geojson precision=0.0001',
      { 'hw.json': { type: 'FeatureCollection', features: group }, 'outline.json': outline });
    feats.push(...JSON.parse(out['hw-out.json']).features.filter((f) => f.geometry));
  }
  return { feats, bbByRef };
}

function lineLengthKm(geom) {
  // Route length without double-counting twinned highways: a segment whose midpoint lies within
  // 0.5 km of an already-counted segment (the other carriageway) is skipped.
  const parts = (geom.type === 'LineString' ? [geom.coordinates] : geom.coordinates).slice()
    .sort((a, b) => b.length - a.length);
  const grid = new Map();
  const cell = (p) => `${Math.floor(p[0] / 0.02)},${Math.floor(p[1] / 0.02)}`;
  // segments are indexed immediately (a part can loop back along the other carriageway); a candidate
  // from the same part within 3 km of travel distance is just the line's own neighbourhood, not a twin
  const near = (m, part, cum) => {
    const [cx, cy] = cell(m).split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const sg of grid.get(`${cx + dx},${cy + dy}`) || []) {
        if (sg.part === part && Math.abs(sg.cum - cum) < 3) continue;
        if (segDistKm(m, sg.a, sg.b) < 0.5) return true;
      }
    }
    return false;
  };
  let L = 0;
  parts.forEach((p, part) => {
    let cum = 0;
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], b = p[i], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const len = haversine(a, b);
      cum += len;
      if (near(m, part, cum)) continue;
      L += len;
      const sg = { a, b, part, cum };
      const n = Math.max(1, Math.ceil(len));
      const cells = new Set();
      for (let k = 0; k <= n; k++) cells.add(cell([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]));
      for (const c of cells) { if (!grid.has(c)) grid.set(c, []); grid.get(c).push(sg); }
    }
  });
  return L;
}

function segDistKm(p, a, b) {
  const kx = Math.cos(p[1] * Math.PI / 180);
  const ax = (a[0] - p[0]) * kx, ay = a[1] - p[1], dx = (b[0] - a[0]) * kx, dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  let t = L ? -(ax * dx + ay * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return haversine(p, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
}

// ---------------------------------------------------------------- lakes
// Difficulty only (not geometry): lakes most Albertans would know, used as the Easy lake pool.
const FAMOUS_LAKES = [
  'Lake Athabasca', 'Lesser Slave Lake', 'Cold Lake', 'Lac la Biche', 'Pigeon Lake', 'Sylvan Lake', 'Wabamun Lake',
  'Gull Lake', 'Buffalo Lake', 'Lake Louise', 'Lake Minnewanka', 'Abraham Lake', 'Maligne Lake', 'Glenmore Reservoir',
  'Lac Ste. Anne', 'Lake Newell', 'Chestermere Lake', 'Moraine Lake',
];
const MUST_LAKES = [ // well-known smaller lakes kept regardless of area rank (geometry still from OSM)
  'Lake Louise', 'Moraine Lake', 'Lake Minnewanka', 'Sylvan Lake', 'Chestermere Lake', 'Glenmore Reservoir',
  'Pigeon Lake', 'Gull Lake', 'Wabamun Lake', 'Lac Ste. Anne', 'Maligne Lake', 'Abraham Lake',
  'Ghost Reservoir', 'Spray Lakes Reservoir', 'Upper Waterton Lake', 'Lake Newell', 'Cold Lake',
  'Lac la Biche', 'Lac La Biche', 'Buffalo Lake', 'Beaverhill Lake', 'Lake McGregor', 'Travers Reservoir',
  'Gleniffer Lake', 'Pine Lake', 'Baptiste Lake', 'Island Lake', 'Moose Lake', 'Pinehurst Lake',
];

function ringsFromMembers(members) {
  const outer = members.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry).map((m) => m.geometry.filter(Boolean).map((g) => [g.lon, g.lat]));
  const inner = members.filter((m) => m.type === 'way' && m.role === 'inner' && m.geometry).map((m) => m.geometry.filter(Boolean).map((g) => [g.lon, g.lat]));
  const close = (ls) => joinWays(ls).filter((r) => r.length >= 4 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]);
  return { outer: close(outer), inner: close(inner) };
}

function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function planarAreaKm2(ring) {
  // rough area in km² (equirectangular at ring latitude) — only used for ranking
  const lat0 = ring[0][1] * Math.PI / 180;
  const kx = 111.32 * Math.cos(lat0), ky = 110.57;
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] * kx) * (ring[i][1] * ky) - (ring[i][0] * kx) * (ring[j][1] * ky);
  return Math.abs(a / 2);
}

async function buildLakes(outline, cgnLakes) {
  const tagsQ = `[out:json][timeout:600];${AREA}(way(area.a)["natural"="water"]["name"]["water"!~"river|canal|stream|riverbank"];rel(area.a)["natural"="water"]["name"]["water"!~"river|canal|stream|riverbank"];);out tags bb;`;
  const tagData = await overpass(tagsQ, 'osm-water-tags.json');
  const skipWater = /^(river|riverbank|canal|stream|stream_pool|ditch|drain|wastewater|basin|lagoon|fishpass|moat|pond)$/;
  const cands = tagData.elements.filter((e) => e.bounds && !skipWater.test(e.tags.water || '') && !/river|creek|canal/i.test(e.tags.name));
  for (const e of cands) {
    const b = e.bounds;
    e.bbArea = (b.maxlon - b.minlon) * 111.32 * Math.cos((b.minlat * Math.PI) / 180) * (b.maxlat - b.minlat) * 110.57;
  }
  cands.sort((a, b) => b.bbArea - a.bbArea);
  const chosen = new Map();
  for (const e of cands.slice(0, 90)) chosen.set(e.type + e.id, e);
  for (const n of MUST_LAKES) {
    const e = cands.find((c) => c.tags.name === n);
    if (e) chosen.set(e.type + e.id, e);
  }
  const ids = [...chosen.values()];
  const geo = { elements: [
    ...await fetchGeomById(ids.filter((e) => e.type === 'way'), 'osm-lake-ways', 40),
    ...await fetchGeomById(ids.filter((e) => e.type === 'relation'), 'osm-lake-rels', 6),
  ] };

  const feats = [];
  for (const e of geo.elements) {
    const name = e.tags?.name;
    if (!name) continue;
    let polys = [];
    if (e.type === 'way') {
      const ring = e.geometry.map((g) => [g.lon, g.lat]);
      if (ring.length >= 4) polys = [[ring]];
    } else {
      const { outer, inner } = ringsFromMembers(e.members || []);
      polys = outer.map((o) => [o]);
      for (const h of inner) {
        const host = polys.find((p) => pointInRing(h[0], p[0]));
        if (host) host.push(h);
      }
    }
    if (!polys.length) continue;
    const area = polys.reduce((s, p) => s + planarAreaKm2(p[0]) - p.slice(1).reduce((t, h) => t + planarAreaKm2(h), 0), 0);
    feats.push({ type: 'Feature', properties: { osm: `${e.type}/${e.id}`, name, area: Math.round(area * 10) / 10, water: e.tags.water || null }, geometry: { type: 'MultiPolygon', coordinates: polys } });
  }
  // same lake split across several OSM objects: keep the biggest per name
  const best = new Map();
  for (const f of feats) {
    const k = f.properties.name;
    if (!best.has(k) || best.get(k).properties.area < f.properties.area) best.set(k, f);
  }
  let lakes = [...best.values()].sort((a, b) => b.properties.area - a.properties.area);
  const must = new Set(MUST_LAKES);
  lakes = lakes.filter((f, i) => i < 70 || must.has(f.properties.name));

  const out = await ms(
    '-i lakes.json -i outline.json -clip target=lakes outline -o target=lakes clipped.json format=geojson -simplify target=lakes interval=90 keep-shapes -filter-islands target=lakes min-area=0.05km2 -o target=lakes lakes-out.json format=geojson precision=0.0004',
    { 'lakes.json': { type: 'FeatureCollection', features: lakes }, 'outline.json': outline });
  let res = JSON.parse(out['lakes-out.json']).features.filter((f) => f.geometry);
  const clipped = new Map(JSON.parse(out['clipped.json']).features.filter((f) => f.geometry).map((f) => [f.properties.osm, f]));

  // Alberta-only area (clipped, before simplification): lakes crossing the border are ranked by their Alberta part
  const areaOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).reduce((s, p) => s + planarAreaKm2(p[0]) - p.slice(1).reduce((t, h) => t + planarAreaKm2(h), 0), 0);
  for (const f of res) {
    const abArea = areaOf(clipped.get(f.properties.osm).geometry);
    f.properties.shared = abArea < f.properties.area * 0.95;
    f.properties.area = Math.round(abArea * 10) / 10;
  }
  res.sort((a, b) => b.properties.area - a.properties.area);

  // official names: prefer the CGNDB name whose lake point lies in (or right beside) the OSM polygon
  const notes = [];
  for (const f of res) {
    const n = f.properties.name;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const inside = (pt) => polys.some((poly) => { let k = false; for (const ring of poly) if (pointInRing(pt, ring)) k = !k; return k; });
    const exact = cgnLakes.filter((r) => r['Geographical Name'] === n && inside([+r.Longitude, +r.Latitude]));
    if (exact.length) { f.properties.cgndb = exact[0]['CGNDB ID']; continue; }
    const within = cgnLakes.filter((r) => inside([+r.Longitude, +r.Latitude]) && r['Geographical Name'].toLowerCase().replace(/^lac |lake$| lake/g, '').trim() &&
      (r['Geographical Name'].toLowerCase() === n.toLowerCase() || r['Geographical Name'].toLowerCase().replace(/^lac (.*)$/, '$1 lake') === n.toLowerCase().replace(/^lac (.*)$/, '$1 lake')));
    if (within.length) {
      notes.push(`lake "${n}" (${f.properties.osm}) → official CGNDB name "${within[0]['Geographical Name']}" (${within[0]['CGNDB ID']})`);
      f.properties.osmName = n;
      f.properties.name = within[0]['Geographical Name'];
      f.properties.cgndb = within[0]['CGNDB ID'];
    } else {
      f.properties.cgndb = null;
      notes.push(`lake "${n}" (${f.properties.osm}): no CGNDB lake point with a matching name inside the polygon`);
    }
  }
  res = res.filter((f, i) => i < 45 || must.has(f.properties.name) || must.has(f.properties.osmName));
  return { lakes: res, notes };
}

// ---------------------------------------------------------------- zones
async function buildLandscape() {
  const file = download(SRC.naturalSubregions, 'natural-subregions.geojson');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const names = new Map();
  for (const f of raw.features) {
    const nsr = f.properties.NSRNAME, nr = f.properties.NRNAME;
    const cls = LANDSCAPE[nsr] ?? (nr === 'Boreal' ? 'boreal' : null);
    if (!cls) throw new Error(`unmapped natural subregion ${nsr} (${nr})`);
    f.properties = { cls };
    names.set(nsr, cls);
  }
  fs.writeFileSync(path.join(RAW, 'nsr-classed.json'), JSON.stringify(raw));
  // dissolve by class, clip to the outline, then simplify hard: this is background texture only
  const out = await ms(`-i "${path.join(RAW, 'nsr-classed.json')}" name=ls -dissolve cls -i "${path.join(RAW, 'clip-outline.json')}" name=ab -clip target=ls ab -simplify target=ls interval=2500 keep-shapes -filter-islands target=ls min-area=80km2 -filter-slivers target=ls -o target=ls ls.json format=geojson precision=0.001`, {});
  const fc = JSON.parse(out['ls.json']);
  log('landscape classes', fc.features.map((f) => f.properties.cls).join(', '));
  return { landscape: fc.features.map((f) => ({ cls: f.properties.cls, geometry: f.geometry })), subregions: Object.fromEntries([...names].sort()) };
}

async function buildZones() {
  const shp = censusShp('AB_ER_2021.shp');
  const map = Object.fromEntries(ZONES.flatMap((z) => z.ers.map((e) => [e, z.id])));
  // full-resolution (WGS84) for membership tests, simplified for display
  const out = await ms(`-i "${shp}" -proj wgs84 -each "zone=${JSON.stringify(map).replace(/"/g, "'")}[ERUID]" -dissolve zone -o full.json format=geojson precision=0.0001 -simplify 1.5% keep-shapes -o zones.json format=geojson precision=0.001`, {});
  const full = JSON.parse(out['full.json']);
  const disp = JSON.parse(out['zones.json']);
  const ers = JSON.parse((await ms(`-i "${shp}" -proj wgs84 -simplify 1.5% keep-shapes -o ers.json format=geojson precision=0.001`, {}))['ers.json']);
  const zones = ZONES.map((z) => {
    const f = disp.features.find((x) => x.properties.zone === z.id);
    const coords = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).flat(2);
    const bbox = [Math.min(...coords.map((c) => c[0])), Math.min(...coords.map((c) => c[1])), Math.max(...coords.map((c) => c[0])), Math.max(...coords.map((c) => c[1]))].map((v) => round(v, 3));
    const erNames = ers.features.filter((e) => z.ers.includes(e.properties.ERUID)).map((e) => e.properties.ERNAME.replace(/--/g, '–'));
    return { id: z.id, name: z.name, short: z.short, ers: z.ers, erNames, bbox, geometry: f.geometry };
  });
  const fullPolys = Object.fromEntries(full.features.map((f) => [f.properties.zone, f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates]));
  const inZone = (pt) => {
    for (const [id, polys] of Object.entries(fullPolys)) {
      for (const poly of polys) { let inside = false; for (const ring of poly) if (pointInRing(pt, ring)) inside = !inside; if (inside) return id; }
    }
    return null;
  };
  return { zones, inZone };
}

function zonesOfLines(lines, inZone, step = 1) {
  const set = new Set();
  for (const l of lines) for (let i = 0; i < l.length; i += step) { const z = inZone(l[i]); if (z) set.add(z); }
  return [...set];
}

// ---------------------------------------------------------------- urban places (items 37, 37b)
// Cities and towns get their built-up footprint (a soft urban tint) and, inside it only, their
// arterial roads, so they read as settlements of their real size rather than bigger dots.
//
// Which places (128): every tier-1 and tier-2 place, i.e. the 19 cities, all 105 towns (tier 1 is
// towns of 9,000+, tier 2 the rest, down to 495 people), the specialized municipalities Crowsnest
// Pass and Jasper, and the urban service areas Fort McMurray and Sherwood Park. Following the game's
// tiers (not a population line inside a tier) keeps every dot of a tier alike: all of a tier's
// places have a footprint, so a footprint says nothing a dot doesn't. The ten "major" cities
// (MAJOR_POP and the two urban service areas) only differ in when their arterials appear.
//
// Footprint, from OpenStreetMap: landuse = residential / commercial / retail / industrial polygons,
// plus residential streets buffered by STREET_BUF_M (landuse is thinly mapped in some towns; the
// streets are mapped everywhere), dissolved, closed (buffered out and back in by CLOSE_M, which
// joins the blocks across roads and small parks without growing the outer edge), clipped to the
// place's own municipal boundary (2021 census subdivision, Alberta Census Boundaries), stripped of
// specks and small holes and simplified. Places whose municipality is mostly rural are limited to
// RADIUS_KM around the place's point, and the two urban service areas also to their dense census
// dissemination areas (their acreage subdivisions have residential streets too).
//
// Arterials: OpenStreetMap trunk / primary / secondary roads inside the footprint (not motorways or
// links: the ring roads and freeways are in the highway network); in towns whose primary and
// secondary roads inside the footprint add up to under TERTIARY_IF_KM, tertiary roads too (in small
// towns the main street is usually tertiary, and primary/secondary are only the highway through).
// One line per divided road, simplified to SIMPLIFY_M.
const URBAN_TYPES = new Set(['city', 'town', 'urban service area', 'specialized municipality']);
const MAJOR_POP = 50_000;
const MAJOR_USA = ['Fort McMurray', 'Sherwood Park'];
const CSD_OF = { 'Fort McMurray': ['Wood Buffalo'], 'Sherwood Park': ['Strathcona County'], Lloydminster: ['Lloydminster (Part)'], 'Diamond Valley': ['Black Diamond', 'Turner Valley'] };
const RADIUS_KM = { 'Fort McMurray': 12, 'Sherwood Park': 10, Jasper: 4 };
const STREET_BUF_M = 60;
const CLOSE_M = 150;
const SPECK_KM2 = 0.1, SPECK_SHARE = 0.002; // drop parts under 0.1 km² or 0.2% of the place's footprint
const HOLE_KM2 = 0.3;     // fill holes smaller than this (parks, school fields, rail yards)
const DA_MAX_KM2 = 1.5, USA_MASK_M = 400; // urban service areas: see step 1
const SIMPLIFY_M = 40;    // under 1 px at the deepest zoom (40×, ~48 m/px)
const TERTIARY_IF_KM = 3;
const TM = '+proj=tmerc +lon_0=-115 +k_0=0.9992 +x_0=500000 +datum=NAD83 +units=m'; // Alberta 10TM (metres)

/** Unsigned area of a lon/lat ring in km² (local equirectangular; fine at town scale). */
function ringKm2(ring) {
  const k = Math.cos((ring[0][1] * Math.PI) / 180) * 111.32, kl = 110.57;
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] * k) * (ring[i][1] * kl) - (ring[i][0] * k) * (ring[j][1] * kl);
  return Math.abs(a / 2);
}
const polysOf = (g) => (!g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
const linesOf = (g) => (!g ? [] : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []);
const bboxOf = (coords) => {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of coords) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
  return [w, s, e, n];
};
const lineKm = (l) => l.slice(1).reduce((t, p, i) => t + haversine(l[i], p), 0);
const fc = (features) => ({ type: 'FeatureCollection', features });
// mapshaper's precision=0.0003 leaves float tails (53.52120000000001): round to 4 places in JS
const snap = (pts) => pts.map(([x, y]) => [round(x, 4), round(y, 4)]);
const feat = (geometry, properties = {}) => ({ type: 'Feature', properties, geometry });

async function buildCities(places) {
  const sel = places.filter((p) => p.tier <= 2 && URBAN_TYPES.has(p.type));
  const isMajor = (p) => (p.type === 'city' && (p.pop ?? 0) >= MAJOR_POP) || MAJOR_USA.includes(p.name);
  const count = (f) => sel.filter(f).length;
  log('urban places', sel.length, `(tier 1: ${count((p) => p.tier === 1)}, of them major: ${count(isMajor)}; tier 2: ${count((p) => p.tier === 2)})`);
  if (count(isMajor) !== 10) throw new Error(`expected 10 major cities, got ${count(isMajor)}`);

  // 1. municipal boundaries (2021 census subdivisions), limited to a radius where RADIUS_KM says so
  const csdOut = await ms(`-i "${censusShp('AB_CSD_2021.shp')}" -proj wgs84 -o csd.json format=geojson geojson-type=FeatureCollection precision=0.0001`, {});
  const csd = new Map(JSON.parse(csdOut['csd.json']).features.map((f) => [f.properties.CSDNAME, f.geometry]));
  const masks = new Map();
  for (const p of sel) {
    const names = CSD_OF[p.name] ?? [p.name];
    const missing = names.filter((n) => !csd.has(n));
    if (missing.length) throw new Error(`no 2021 census subdivision for ${p.name}: ${missing.join(', ')}`);
    let mask = fc(names.map((n) => feat(csd.get(n))));
    const r = RADIUS_KM[p.name];
    if (r) {
      const kx = 111.32 * Math.cos((p.lat * Math.PI) / 180), ring = [];
      for (let i = 0; i <= 64; i++) { const a = (i % 64) / 64 * 2 * Math.PI; ring.push([round(p.lon + (r * Math.cos(a)) / kx, 5), round(p.lat + (r * Math.sin(a)) / 110.57, 5)]); }
      const out = await ms('-i mask.json name=m -i circle.json name=c -clip target=m c -o target=m out.json format=geojson geojson-type=FeatureCollection', { 'mask.json': mask, 'circle.json': fc([feat({ type: 'Polygon', coordinates: [ring] })]) });
      mask = JSON.parse(out['out.json']);
    }
    masks.set(p.name, mask);
  }
  // The urban service areas' municipalities (Strathcona County, Wood Buffalo) are mostly rural, and
  // their acreage subdivisions have residential streets and landuse too: their mask is further limited
  // to the census's dense dissemination areas (under DA_MAX_KM2, ~270+ people/km²) inside it,
  // dissolved and widened by USA_MASK_M (so industrial edges and new streets next to them stay in).
  const daOut = await ms(`-i "${censusShp('AB_DA_2021.shp')}" -filter "LANDAREA < ${DA_MAX_KM2}" -proj wgs84 -each "ix=this.innerX, iy=this.innerY" -o da.json format=geojson geojson-type=FeatureCollection precision=0.00001`, {});
  const das = JSON.parse(daOut['da.json']).features;
  for (const p of sel.filter((q) => MAJOR_USA.includes(q.name))) {
    const polys = masks.get(p.name).features.flatMap((f) => polysOf(f.geometry));
    const inMask = das.filter((f) => polys.some((poly) => poly.reduce((ins, ring) => (pointInRing([f.properties.ix, f.properties.iy], ring) ? !ins : ins), false)));
    const out = await ms(`-i da.json name=d -proj "${TM}" -dissolve2 -buffer ${USA_MASK_M} -dissolve2 -proj wgs84 -i mask.json name=m -clip target=m d -o target=m out.json format=geojson geojson-type=FeatureCollection`,
      { 'da.json': fc(inMask.map((f) => feat(f.geometry))), 'mask.json': masks.get(p.name) });
    masks.set(p.name, JSON.parse(out['out.json']));
    log(`  ${p.name}: limited to ${inMask.length} dense dissemination areas`);
  }
  const boxOf = (name) => bboxOf(masks.get(name).features.flatMap((f) => polysOf(f.geometry).flat(2)));

  // 2. OSM landuse, residential streets and arterials over the boundaries' boxes: the two biggest
  //    cities alone, the rest a dozen boxes per query (cached in data-raw)
  const order = [...sel].sort((a, b) => (b.pop ?? 1e5) - (a.pop ?? 1e5));
  const groups = [[order[0]], [order[1]]];
  for (let i = 2; i < order.length; i += 12) groups.push(order.slice(i, i + 12));
  const elements = new Map();
  for (const g of groups) {
    const boxes = g.map((p) => { const [w, s, e, n] = boxOf(p.name); return [s, w, n, e].map((v) => round(v, 3)).join(','); });
    const q = `[out:json][timeout:900][maxsize:1073741824];(${boxes.map((b) =>
      `way["landuse"~"^(residential|commercial|retail|industrial)$"](${b});rel["landuse"~"^(residential|commercial|retail|industrial)$"](${b});` +
      `way["highway"~"^(residential|living_street|trunk|primary|secondary|tertiary)$"](${b});`).join('')});out geom qt;`;
    const slug = g.length === 1 ? g[0].name.toLowerCase().replace(/[^a-z]+/g, '-') : `${g.length}-from-${g[0].name.toLowerCase().replace(/[^a-z]+/g, '-')}`;
    const data = await overpass(q, `osm-urban-${slug}.json`);
    for (const e of data.elements) elements.set(`${e.type}/${e.id}`, e);
  }
  // divided roads are mapped as two one-way carriageways ~20 m apart, which halves nothing on screen but
  // doubles the data: keep one of each pair (the one running east, or north, along its main axis)
  const oneCarriageway = (e) => {
    if (e.tags?.junction === 'roundabout' || e.tags?.junction === 'circular') return false;
    if (e.tags?.oneway !== 'yes') return true;
    const a = e.geometry[0], b = e.geometry[e.geometry.length - 1];
    const dx = (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180), dy = b.lat - a.lat;
    return Math.abs(dx) >= Math.abs(dy) ? dx > 0 : dy > 0;
  };
  const landuse = [], streets = [], roads = [];
  for (const e of elements.values()) {
    const t = e.tags ?? {};
    if (t.landuse) {
      if (e.type === 'way' && e.geometry?.length >= 4) {
        const ring = e.geometry.map((g) => [g.lon, g.lat]);
        if (ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) landuse.push({ bb: bboxOf(ring), g: { type: 'Polygon', coordinates: [ring] } });
      } else if (e.type === 'relation' && e.members) {
        const { outer, inner } = ringsFromMembers(e.members);
        if (outer.length) landuse.push({ bb: bboxOf(outer.flat()), g: { type: 'MultiPolygon', coordinates: outer.map((o) => [o, ...inner.filter((r) => pointInRing(r[0], o))]) } });
      }
    } else if (e.type === 'way' && e.geometry?.length > 1) {
      const line = e.geometry.map((g) => [g.lon, g.lat]);
      if (t.highway === 'residential' || t.highway === 'living_street') streets.push({ bb: bboxOf(line), g: line });
      else if (oneCarriageway(e)) roads.push({ bb: bboxOf(line), g: line, cls: t.highway });
    }
  }
  log('  OSM: landuse areas', landuse.length, '| residential streets', streets.length, '| arterial ways', roads.length);
  const within = (bb, [w, s, e, n]) => bb[0] <= e && bb[2] >= w && bb[1] <= n && bb[3] >= s;

  // 3. per place: footprint and arterials
  const fpByTier = { 1: [], 2: [] }, art = { major: [], t1: [], t2: [] }, stats = [];
  for (const p of sel) {
    const box = boxOf(p.name);
    const lu = landuse.filter((x) => within(x.bb, box)), st = streets.filter((x) => within(x.bb, box));
    // mapshaper's inward buffer now and then drops shapes for one distance (Elk Point at 150 m comes
    // back empty, at 140 or 160 m it is fine; Edmonton loses 19 km² at 150 m): the unclosed union is
    // merged back into the result so nothing mapped is ever lost, and the closing is run at three
    // nearby distances, keeping the largest result (closing only ever adds area)
    const inputs = { 'st.json': fc(st.map((x) => feat({ type: 'LineString', coordinates: x.g }))), 'lu.json': fc(lu.map((x) => feat(x.g))), 'mask.json': masks.get(p.name) };
    let parts = [], total = 0;
    for (const d of [CLOSE_M, CLOSE_M - 10, CLOSE_M + 10]) {
      const out = await ms(`-i st.json name=st -proj "${TM}" -buffer ${STREET_BUF_M} -i lu.json name=lu -proj "${TM}" ` +
        `-merge-layers target=st,lu force name=u -dissolve2 target=u -buffer target=u ${d} + name=c -dissolve2 target=c -buffer target=c -${d} ` +
        `-merge-layers target=u,c force name=b -dissolve2 target=b -i mask.json name=m -proj "${TM}" -clip target=b m -simplify target=b interval=${SIMPLIFY_M} -proj target=b wgs84 ` +
        `-o target=b fp.json format=geojson geojson-type=FeatureCollection precision=0.0003`, inputs);
      const ps = JSON.parse(out['fp.json']).features.flatMap((f) => polysOf(f.geometry)).map((poly) => poly.map(snap));
      const t = ps.reduce((sum, poly) => sum + ringKm2(poly[0]), 0);
      if (t > total * 1.03) { if (total) log(`  ${p.name}: closing at ${d} m kept (${t.toFixed(1)} vs ${total.toFixed(1)} km²)`); parts = ps; total = t; }
    }
    const polys = parts.filter((poly) => ringKm2(poly[0]) >= Math.max(SPECK_KM2, SPECK_SHARE * total))
      .map((poly) => [poly[0], ...poly.slice(1).filter((r) => ringKm2(r) >= HOLE_KM2)]);
    if (!polys.length) throw new Error(`empty footprint for ${p.name}`);
    const km2 = polys.reduce((t, poly) => t + ringKm2(poly[0]) - poly.slice(1).reduce((h, r) => h + ringKm2(r), 0), 0);
    fpByTier[p.tier].push(...polys);

    // arterials clipped to this footprint
    const rd = roads.filter((x) => within(x.bb, box));
    const aOut = await ms(`-i rd.json name=rd -i fp.json name=fp -clip target=rd fp -proj target=rd "${TM}" -simplify target=rd interval=${SIMPLIFY_M} -proj target=rd wgs84 -o target=rd art.json format=geojson geojson-type=FeatureCollection precision=0.0003`,
      { 'rd.json': fc(rd.map((x) => feat({ type: 'LineString', coordinates: x.g }, { cls: x.cls }))), 'fp.json': fc([feat({ type: 'MultiPolygon', coordinates: polys })]) });
    const clipped = JSON.parse(aOut['art.json']).features.flatMap((f) => linesOf(f.geometry).map((l) => ({ cls: f.properties.cls, l: snap(l) })));
    const km = (re) => clipped.filter((c) => re.test(c.cls)).reduce((t, c) => t + lineKm(c.l), 0);
    const ps = km(/^(primary|secondary)$/), tert = km(/^tertiary$/);
    const withTertiary = !isMajor(p) && ps < TERTIARY_IF_KM;
    const keep = clipped.filter((c) => c.cls !== 'tertiary' || withTertiary).map((c) => c.l);
    art[isMajor(p) ? 'major' : p.tier === 1 ? 't1' : 't2'].push(...keep);
    stats.push({ name: p.name, tier: p.tier, pop: p.pop ?? null, km2: round(km2, 1), parts: polys.length, landuse: lu.length, streets: st.length, primSecKm: round(ps, 1), tertiaryKm: round(tert, 1), withTertiary });
  }
  for (const s of stats) log(`  ${s.name.padEnd(22)} t${s.tier} pop ${String(s.pop ?? '–').padStart(8)}  ${String(s.km2).padStart(6)} km² ${s.parts} part(s)  ${s.pop ? round((s.km2 / s.pop) * 1000, 2) : '–'} km²/1k  p+s ${s.primSecKm} km${s.withTertiary ? ` + tertiary ${s.tertiaryKm} km` : ''}`);
  fs.writeFileSync(path.join(RAW, 'urban-stats.json'), JSON.stringify(stats, null, 1));
  const mls = (ls) => ({ type: 'MultiLineString', coordinates: joinWays(ls) });
  return {
    places: stats.map((s) => s.name),
    footprint: { t1: { type: 'MultiPolygon', coordinates: fpByTier[1] }, t2: { type: 'MultiPolygon', coordinates: fpByTier[2] } },
    arterials: { major: mls(art.major), t1: mls(art.t1), t2: mls(art.t2) },
  };
}

// cities.json is written compactly: every line or ring is one flat array of integers in units of
// CITY_Q degrees (the build's precision), the first point absolute and the rest as differences from
// the previous one ([x0, y0, dx1, dy1, ...]); src/main.ts decodes it. Same geometry, a third of the bytes.
const CITY_Q = 0.0003;
function writeCities(c) {
  const enc = (pts) => {
    const out = [];
    let px = 0, py = 0;
    for (const [lon, lat] of pts) { const x = Math.round(lon / CITY_Q), y = Math.round(lat / CITY_Q); out.push(x - px, y - py); px = x; py = y; }
    return out;
  };
  const file = path.join(OUT, 'cities.json');
  const data = {
    places: c.places, q: CITY_Q,
    footprint: Object.fromEntries(Object.entries(c.footprint).map(([k, g]) => [k, g.coordinates.map((poly) => poly.map(enc))])),
    arterials: Object.fromEntries(Object.entries(c.arterials).map(([k, g]) => [k, g.coordinates.map(enc)])),
  };
  fs.writeFileSync(file, JSON.stringify(data));
  const n = (g) => g.coordinates.length;
  log('wrote', path.relative(ROOT, file), (fs.statSync(file).size / 1024).toFixed(0) + ' KB',
    `(${c.places.length} places; footprint polygons t1 ${n(c.footprint.t1)}, t2 ${n(c.footprint.t2)}; arterial lines major ${n(c.arterials.major)}, t1 ${n(c.arterials.t1)}, t2 ${n(c.arterials.t2)})`);
  for (const [k, v] of Object.entries({ ...data.footprint, ...Object.fromEntries(Object.entries(data.arterials).map(([a, b]) => ['art-' + a, b])) }))
    log(`  ${k}: ${(JSON.stringify(v).length / 1024).toFixed(0)} KB`);
}

// ---------------------------------------------------------------- highway facts (for explanations)
let bcEdge = null; // vertices of the outline west of 114°W, used to detect routes ending at the BC border
function isNearBC(pt) {
  if (pt[0] > -114) return false;
  for (const [a, b] of bcEdge) if (segDistKm(pt, a, b) < 4) return true;
  return false;
}

function summarizeHighway(f, refPlaces) {
  const parts = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const pts = parts.flat();
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity, sLat = 0, sLon = 0;
  for (const [x, y] of pts) { minLon = Math.min(minLon, x); maxLon = Math.max(maxLon, x); minLat = Math.min(minLat, y); maxLat = Math.max(maxLat, y); sLat += y; sLon += x; }
  const ew = (maxLon - minLon) * 111.32 * Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
  const ns = (maxLat - minLat) * 110.57;
  const axis = ew > ns * 1.4 ? 'ew' : ns > ew * 1.4 ? 'ns' : 'diag';
  // endpoints along the dominant axis
  let a, b;
  if (axis === 'ew') { a = pts.reduce((m, p) => (p[0] < m[0] ? p : m)); b = pts.reduce((m, p) => (p[0] > m[0] ? p : m)); }
  else { a = pts.reduce((m, p) => (p[1] < m[1] ? p : m)); b = pts.reduce((m, p) => (p[1] > m[1] ? p : m)); }
  const nearest = (pt) => {
    let best = null, bd = Infinity;
    for (const p of refPlaces) { const d = haversine(pt, [p.lon, p.lat]); if (d < bd) { bd = d; best = p; } }
    // ends at the provincial edge: name the border rather than a distant town
    const border = pt[1] < 49.03 ? 'the Montana border' : pt[1] > 59.97 ? 'the NWT border' : pt[0] > -110.03 ? 'the Saskatchewan border'
      : isNearBC(pt) ? 'the BC border' : null;
    const dir = () => {
      const dy = pt[1] - best.lat, dx = (pt[0] - best.lon) * Math.cos(best.lat * Math.PI / 180);
      return ['east', 'northeast', 'north', 'northwest', 'west', 'southwest', 'south', 'southeast'][((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8];
    };
    const label = border ? border : bd <= 4 ? best.name : bd <= 25 ? `near ${best.name}` : `${Math.round(bd / 5) * 5} km ${dir()} of ${best.name}`;
    return { name: best.name, km: Math.round(bd), label };
  };
  return {
    axis,
    lenKm: Math.round(lineLengthKm(f.geometry)),
    meanLat: round(sLat / pts.length, 3),
    meanLon: round(sLon / pts.length, 3),
    bbox: [round(minLon, 3), round(minLat, 3), round(maxLon, 3), round(maxLat, 3)],
    from: nearest(a),
    to: nearest(b),
    dir: axis === 'ew' ? 'west→east' : 'south→north',
  };
}

function spearman(xs, ys) {
  const rank = (v) => { const s = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]); const r = []; s.forEach(([, i], k) => (r[i] = k)); return r; };
  const rx = rank(xs), ry = rank(ys), n = xs.length;
  const d2 = rx.reduce((s, r, i) => s + (r - ry[i]) ** 2, 0);
  return 1 - (6 * d2) / (n * (n * n - 1));
}

// ---------------------------------------------------------------- main
const NHS_CORE = new Set(['1', '2', '3', '4', '9', '15', '16', '28', '35', '43', '49', '63', '201', '216']);
const LETTERED_MEDIUM = new Set(['1A', '2A']);

async function main() {
  if (ONLY === 'cities') {
    // rebuild only the major-city footprints / arterials from the committed places.json, so the
    // answer data (places, highways, lakes) is not touched by newer OSM edits
    const places = JSON.parse(fs.readFileSync(path.join(OUT, 'places.json'), 'utf8'));
    writeCities(await buildCities(places));
    return;
  }
  const { clip, outline } = await buildOutline();
  fs.writeFileSync(path.join(RAW, 'clip-outline.json'), JSON.stringify(clip));
  const { landscape, subregions } = await buildLandscape();
  const { places, problems } = await buildPlaces();

  const cgnRows = parseCSV(fs.readFileSync(path.join(RAW, 'cgn', fs.readdirSync(path.join(RAW, 'cgn')).find((f) => f.endsWith('.csv'))), 'utf8'));
  const cgnLakes = cgnRows.filter((r) => r['Concise Code'] === 'LAKE');

  const { feats: hwFeats, bbByRef } = await buildHighways(clip);
  // the BC border: the outline ring's run of vertices west of 114°W (between the US and NWT borders)
  const ring = (clip.features[0].geometry.type === 'Polygon' ? clip.features[0].geometry.coordinates : clip.features[0].geometry.coordinates.sort((a, b) => b[0].length - a[0].length)[0])[0];
  // keep ring segments west of 114°W, minus those lying along the 49th or 60th parallel (US / NWT borders)
  bcEdge = [];
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1], b = ring[i];
    if (a[0] > -114 || b[0] > -114) continue;
    if ((a[1] < 49.001 && b[1] < 49.001) || (a[1] > 59.999 && b[1] > 59.999)) continue;
    bcEdge.push([a, b]);
  }
  // reference towns for describing highway ends and lake locations: everything but small hamlets and summer villages
  const refPlaces = places.filter((p) => p.tier <= 3 && p.type !== 'summer village');
  const highways = [];
  for (const f of hwFeats) {
    const ref = f.properties.ref, n = parseInt(ref, 10), lettered = LETTERED.test(ref);
    const facts = summarizeHighway(f, refPlaces);
    const series = n <= 216 ? 'core' : String(Math.floor(n / 100) * 100);
    // lettered routes: Medium for the long, busy 2A and 1A, Hard for the rest
    const tier = lettered ? (LETTERED_MEDIUM.has(ref) ? 2 : 3) : NHS_CORE.has(ref) ? 1 : n <= 216 ? 2 : 3;
    highways.push({ id: 'h-' + ref, ref, series, tier, ...(lettered ? { parent: String(n), suffix: ref.slice(-1) } : {}), ...facts, geometry: f.geometry });
  }
  // keep all core highways; for 500–986, keep the longer, more "major" ones so the pool stays learnable.
  // Lettered routes are all kept and drawn; those under 15 km (20A, 1X, 10X, 834A …) are not asked.
  const core = highways.filter((h) => h.series === 'core' && (h.lenKm >= 15 || h.suffix));
  const secondary = highways.filter((h) => h.series !== 'core').sort((a, b) => b.lenKm - a.lenKm);
  const keepSecondary = secondary.filter((h) => h.lenKm >= 120 || h.suffix);
  for (const h of [...core, ...keepSecondary]) if (h.suffix && h.lenKm < 15) h.quiz = false;
  const hwOut = [...core, ...keepSecondary].sort((a, b) => parseInt(a.ref, 10) - parseInt(b.ref, 10) || a.ref.localeCompare(b.ref));
  // lettered routes: the tier-1/2 towns each passes through (within 2 km, in order along the route) and
  // how far it typically stays from its parent highway, for the explanation
  const linesOf = (g) => (g.type === 'LineString' ? [g.coordinates] : g.coordinates);
  const distToLines = (pt, ls) => { let d = Infinity; for (const l of ls) for (let i = 1; i < l.length; i++) d = Math.min(d, segDistKm(pt, l[i - 1], l[i])); return d; };
  for (const h of hwOut.filter((x) => x.suffix)) {
    const ls = linesOf(h.geometry);
    const towns = places.filter((p) => p.tier <= 2 && p.type !== 'summer village' && distToLines([p.lon, p.lat], ls) <= 2);
    h.via = towns.sort((a, b) => (h.axis === 'ew' ? a.lon - b.lon : a.lat - b.lat)).map((p) => p.name);
    // separate sections (2A is five pieces of old Highway 2): lines grouped by vertices within 3 km
    const groups = ls.map((l, i) => i);
    const find = (i) => (groups[i] === i ? i : (groups[i] = find(groups[i])));
    for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
      if (find(i) === find(j)) continue;
      if (ls[i].some((p) => ls[j].some((q) => haversine(p, q) <= 3))) groups[find(i)] = find(j);
    }
    const bySection = new Map();
    ls.forEach((l, i) => { const g = find(i); if (!bySection.has(g)) bySection.set(g, []); bySection.get(g).push(l); });
    h.sections = [...bySection.values()].map((sl) => {
      const g = { type: 'MultiLineString', coordinates: sl };
      const f = summarizeHighway({ geometry: g }, refPlaces);
      return { from: f.from.label, to: f.to.label, km: f.lenKm };
    }).sort((a, b) => b.km - a.km);
    const parent = hwOut.find((x) => x.ref === h.parent);
    if (parent) {
      const pls = linesOf(parent.geometry), ds = ls.flat().map((pt) => distToLines(pt, pls)).sort((a, b) => a - b);
      h.parentKm = round(ds[ds.length >> 1], 1);
    }
  }

  // verify the 500/600 (E–W, increasing northward) and 700/800 (N–S, increasing eastward) rules against
  // the bounding boxes of *every* 500–986 relation in OSM (not just the ones bundled)
  const bbFacts = [...bbByRef].map(([ref, b]) => {
    const ew = (b[2] - b[0]) * 111.32 * Math.cos(((b[1] + b[3]) / 2) * Math.PI / 180), ns = (b[3] - b[1]) * 110.57;
    return { ref, axis: ew > ns * 1.4 ? 'ew' : ns > ew * 1.4 ? 'ns' : 'diag', meanLat: (b[1] + b[3]) / 2, meanLon: (b[0] + b[2]) / 2, span: Math.round(Math.max(ew, ns)) };
  });
  const ewSet = bbFacts.filter((h) => +h.ref < 700 && +h.ref >= 500);
  const nsSet = bbFacts.filter((h) => +h.ref >= 700 && +h.ref < 900);
  const coreSet = bbFacts.filter((h) => +h.ref <= 100);
  const check = {
    ew500_600: { n: ewSet.length, spearman_num_vs_lat: round(spearman(ewSet.map((h) => +h.ref), ewSet.map((h) => h.meanLat)), 3), axis: countAxis(ewSet) },
    ns700_800: { n: nsSet.length, spearman_num_vs_lon: round(spearman(nsSet.map((h) => +h.ref), nsSet.map((h) => h.meanLon)), 3), axis: countAxis(nsSet) },
    core_parity: parityTable(coreSet),
    core_spearman_num_vs_lat: round(spearman(coreSet.map((h) => +h.ref), coreSet.map((h) => h.meanLat)), 3),
    lat_range_500s: range(ewSet.filter((h) => +h.ref < 600).map((h) => h.meanLat)),
    lat_range_600s: range(ewSet.filter((h) => +h.ref >= 600).map((h) => h.meanLat)),
    lon_range_700s: range(nsSet.filter((h) => +h.ref < 800).map((h) => h.meanLon)),
    lon_range_800s: range(nsSet.filter((h) => +h.ref >= 800).map((h) => h.meanLon)),
  };
  function range(v) { const s = v.slice().sort((a, b) => a - b); return { min: round(s[0], 2), p10: round(s[Math.floor(s.length * 0.1)], 2), median: round(s[Math.floor(s.length / 2)], 2), p90: round(s[Math.floor(s.length * 0.9)], 2), max: round(s[s.length - 1], 2) }; }
  function countAxis(s) { return s.reduce((o, h) => ((o[h.axis] = (o[h.axis] || 0) + 1), o), {}); }
  function parityTable(s) {
    const t = { odd: {}, even: {} };
    for (const h of s) { const k = +h.ref % 2 ? 'odd' : 'even'; t[k][h.axis] = (t[k][h.axis] || 0) + 1; }
    return t;
  }
  // latitude band of each 500/600 highway, expressed as the nearest city/town latitude (for explanations)
  const latAnchors = places.filter((p) => p.tier === 1);
  for (const h of hwOut) {
    if (h.axis === 'ew' || h.series === '500' || h.series === '600') {
      const a = latAnchors.reduce((m, p) => (Math.abs(p.lat - h.meanLat) < Math.abs(m.lat - h.meanLat) ? p : m));
      h.band = { kind: 'lat', name: a.name };
    } else {
      const a = latAnchors.reduce((m, p) => (Math.abs(p.lon - h.meanLon) < Math.abs(m.lon - h.meanLon) ? p : m));
      h.band = { kind: 'lon', name: a.name };
    }
    delete h.meanLat; delete h.meanLon;
  }

  const { lakes, notes } = await buildLakes(clip, cgnLakes);
  const lakesOut = lakes.map((f, i) => {
    const p = f.properties;
    // nearest town/city to lake centroid-ish (first vertex average) for a hint after reveal
    const ring = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
    const cx = ring.reduce((s, q) => s + q[0], 0) / ring.length, cy = ring.reduce((s, q) => s + q[1], 0) / ring.length;
    let best = null, bd = Infinity;
    for (const pl of refPlaces) { const d = haversine([cx, cy], [pl.lon, pl.lat]); if (d < bd) { bd = d; best = pl; } }
    const tier = FAMOUS_LAKES.includes(p.name) ? 1 : (i < 25 || MUST_LAKES.includes(p.name) || MUST_LAKES.includes(p.osmName)) ? 2 : 3;
    return { id: 'l-' + p.osm.replace('/', '-'), name: p.name, osmName: p.osmName, areaKm2: p.area, shared: p.shared || undefined, osm: p.osm, cgndb: p.cgndb, tier, near: { name: best.name, km: Math.round(bd) }, geometry: f.geometry };
  });

  const { zones, inZone } = await buildZones();
  for (const p of places) {
    const z = inZone([p.lon, p.lat]);
    p.zones = z ? [z] : [];
  }
  for (const h of hwOut) h.zones = zonesOfLines(h.geometry.type === 'LineString' ? [h.geometry.coordinates] : h.geometry.coordinates, inZone);
  for (const l of lakesOut) {
    const rings = l.geometry.type === 'Polygon' ? l.geometry.coordinates : l.geometry.coordinates.flat();
    l.zones = zonesOfLines(rings, inZone);
  }
  const noZone = places.filter((p) => !p.zones.length).map((p) => p.name);
  if (noZone.length) problems.push(`places outside every economic region polygon: ${noZone.join(', ')}`);

  const write = (name, obj) => {
    const file = path.join(OUT, name);
    fs.writeFileSync(file, JSON.stringify(obj));
    log('wrote', path.relative(ROOT, file), (fs.statSync(file).size / 1024).toFixed(0) + ' KB');
  };
  write('outline.json', outline);
  write('places.json', places);
  write('highways.json', hwOut);
  write('lakes.json', lakesOut);
  write('zones.json', zones);
  write('landscape.json', landscape);
  writeCities(await buildCities(places));
  const report = {
    built: new Date().toISOString(),
    counts: { places: places.length, highways: hwOut.length, lakes: lakesOut.length },
    landscapeSubregions: subregions,
    numberingCheck: check,
    numberingExceptions: {
      ew500_600_not_ew: ewSet.filter((h) => h.axis !== 'ew').map((h) => `${h.ref} (${h.axis}, span ${h.span} km)`),
      ns700_800_not_ns: nsSet.filter((h) => h.axis !== 'ns').map((h) => `${h.ref} (${h.axis}, span ${h.span} km)`),
      core_axes: coreSet.sort((a, b) => +a.ref - +b.ref).map((h) => `${h.ref}:${h.axis}`).join(' '),
    },
    zoneCounts: Object.fromEntries(zones.map((z) => [z.id, {
      places: places.filter((p) => p.zones.includes(z.id)).length,
      highways: hwOut.filter((h) => h.zones.includes(z.id)).length,
      lakes: lakesOut.filter((l) => l.zones.includes(z.id)).length,
    }])),
    placeProblems: problems,
    lakeNotes: notes,
  };
  fs.writeFileSync(path.join(ROOT, 'scripts', 'data-report.json'), JSON.stringify(report, null, 2));
  log('report → scripts/data-report.json');
  log(JSON.stringify(report.numberingCheck));
}

main().catch((e) => { console.error(e); process.exit(1); });
