import '@fontsource-variable/bricolage-grotesque';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import './styles.css';
import outline from './data/outline.json';
import landscapeData from './data/landscape.json';
import type { Region } from './landscape';
import type { FeatureCollection, GeometryCollection } from 'geojson';
import type { LonLat, Mode, Question, Result } from './types';
import { MapView, PIN_SVG, wait, type RefLabel } from './map';
import { LEVELS, ROUND_LENGTH, findQuestion, itemById, lakes, highways, places, makeRound, promptFor, scoreGuess, verdict, zones, zoneById, zoneCounts } from './game';
import { explainHighway, seriesLabel } from './highwayInfo';
import { CODE_LENGTH, challengeRound, cleanCode, decodeChallenge, describeChallenge, newChallenge, type Challenge } from './challenge';
import { loadProgress, saveProgress, resetProgress, storageAvailable, type Progress } from './storage';
import { distanceTo, fixWinding, haversine } from './geo';
import { geoPath, geoTransverseMercator } from 'd3-geo';
import type { Geometry, MultiLineString, MultiPolygon } from 'geojson';
import { blip, buzz, countUp, esc, fmtKm, h, shieldSVG } from './ui';

// ---------------------------------------------------------------- state
let progress: Progress = loadProgress();
let round: Question[] = [];
let idx = 0;
let results: Result[] = [];
let total = 0;
let challenge: Challenge | null = null; // set while playing a friend's code
let state: 'menu' | 'ask' | 'reveal' | 'summary' = 'menu';

const params = new URLSearchParams(location.search);
const LABELS = params.get('labels') !== '0'; // ?labels=0 turns city labels off (for A/B frame-time checks)
// cities and bigger towns that get name labels on lake and highway questions (see syncLabels)
const labelPlaces = places.filter((p) => p.tier <= 2 && p.type !== 'summer village');
const app = document.getElementById('app')!;
const mapHost = document.getElementById('map')!;
const sheet = document.getElementById('sheet')!;
const hud = document.getElementById('hud')!;
const zoomCtl = document.getElementById('zoom-ctl')!;

// accept either a FeatureCollection or a bare GeometryCollection from the data build
const rawOutline = outline as unknown as FeatureCollection | GeometryCollection;
const outlineFC: FeatureCollection = rawOutline.type === 'FeatureCollection' ? rawOutline
  : { type: 'FeatureCollection', features: rawOutline.geometries.map((geometry) => ({ type: 'Feature', properties: {}, geometry })) };
outlineFC.features.forEach((f) => fixWinding(f.geometry));
const map = new MapView(mapHost, outlineFC);
{
  const lines = (cls: (s: string) => boolean): MultiLineString => ({
    type: 'MultiLineString',
    coordinates: highways.filter((hw) => cls(hw.series)).flatMap((hw) => hw.geometry.type === 'LineString' ? [hw.geometry.coordinates] : hw.geometry.coordinates),
  });
  if (params.get('terrain') !== '0') { // ?terrain=0 turns the landscape off (for A/B frame-time checks)
    const regions = landscapeData as unknown as Region[];
    regions.forEach((r) => fixWinding(r.geometry));
    map.setLandscape(regions);
  }
  map.setRoads(lines((s) => s === 'core'), lines((s) => s !== 'core'));
  const dots = new Map<number, LonLat[]>();
  for (const p of places) { if (!dots.has(p.tier)) dots.set(p.tier, []); dots.get(p.tier)!.push([p.lon, p.lat]); }
  map.setBase({ type: 'MultiPolygon', coordinates: lakes.flatMap((l) => l.geometry.type === 'Polygon' ? [l.geometry.coordinates] : l.geometry.coordinates) }, dots);
  // city and town footprints + arterials (item 37): not needed to play, so loaded as a separate chunk
  if (params.get('cities') !== '0') { // ?cities=0 turns them off (for A/B frame-time checks)
    import('./data/cities.json').then(({ default: c }) => {
      // each line / ring is [x0, y0, dx1, dy1, ...] in units of c.q degrees (see writeCities in build-data.mjs)
      const dec = (a: number[]) => {
        const pts: number[][] = [];
        for (let i = 0, x = 0, y = 0; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; pts.push([x * c.q, y * c.q]); }
        return pts;
      };
      const polys = (ps: number[][][]): MultiPolygon => ({ type: 'MultiPolygon', coordinates: ps.map((p) => p.map(dec)) });
      const lines = (ls: number[][]): MultiLineString => ({ type: 'MultiLineString', coordinates: ls.map(dec) });
      const fp = { t1: polys(c.footprint.t1), t2: polys(c.footprint.t2) };
      fixWinding(fp.t1);
      fixWinding(fp.t2);
      map.setCities(fp, { major: lines(c.arterials.major), t1: lines(c.arterials.t1), t2: lines(c.arterials.t2) });
    }).catch(() => { /* context layer only: the game works without it */ });
  }
  if (LABELS) {
    map.setCityLabels(labelPlaces.map((p) => ({ name: p.name, at: [p.lon, p.lat], tier: p.tier, pop: p.pop || 0 })));
    map.setLabelAvoid([hud, zoomCtl]); // no names under the score / progress dots or the zoom buttons
  }
}

// tiny locator map for the reveal card: where in Alberta is this?
const miniProj = geoTransverseMercator().rotate([115, 0]).fitSize([46, 72], outlineFC);
const miniPath = geoPath(miniProj);
const miniOutline = miniPath(outlineFC) || '';
function miniMap(q: Question): string {
  let mark = '';
  if (q.kind === 'places') {
    const [x, y] = miniProj([q.item.lon, q.item.lat])!;
    mark = `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6" fill="var(--canola)" stroke="var(--ink)" stroke-width="1.6"/>`;
  } else if (q.kind === 'highways') {
    mark = `<path d="${miniPath(q.item.geometry as Geometry)}" fill="none" stroke="var(--road)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else {
    mark = `<path d="${miniPath(q.item.geometry as Geometry)}" fill="var(--lake)" stroke="var(--lake-dark)" stroke-width="1"/>`;
  }
  return `<svg class="mini" viewBox="-3 -3 52 78" width="52" height="78" aria-hidden="true"><path d="${miniOutline}" fill="var(--paper-2)" stroke="var(--ink)" stroke-width="1.5"/>${mark}</svg>`;
}
const kindIcon = (q: Question) => (q.kind === 'highways' ? '🛣️' : q.kind === 'lakes' ? '🌊' : '📍');
// side-panel layout: desktop, and phones held sideways (must match the CSS media query)
const desktop = () => window.matchMedia('(min-width: 900px), (orientation: landscape) and (max-height: 520px)').matches;

function syncInsets() {
  // the HUD grows by the notch (safe-area top, inside its padding-top) above its 44 px row:
  // frame the map below that, whatever the HUD currently shows
  const hudB = parseFloat(getComputedStyle(hud).paddingTop) + 44;
  const top = (min: number) => Math.max(min, Math.round(hudB + 10));
  if (desktop()) map.setInsets({ top: top(76), bottom: 0, left: sheet.offsetWidth + 40, right: 0 });
  else if (state === 'menu' || state === 'summary') {
    // postcard hero: fit the province into the space above the card
    const card = sheet.querySelector('.sheet-inner:not(.leaving)') as HTMLElement | null;
    map.setInsets({ top: top(56), bottom: card ? Math.min(card.offsetHeight + 16, window.innerHeight - 220) : 420, left: 0, right: 0 });
  } else map.setInsets({ top: top(72), bottom: 196, left: 0, right: 56 }); // keep the NE corner clear of the zoom buttons
  map.layout();
}

const bestKey = () => { const s = progress.settings; return `${s.mode}:${s.level}${s.zone && s.zone !== 'all' ? ':' + s.zone : ''}`; };

function applyZone(duration = 800) {
  const z = progress.settings.zone;
  map.setZone(z === 'all' ? null : zoneById(z), zones, duration);
}

// menu attract mode: pins pop up at real towns behind the postcard
let attractTimer = 0;
function attract(on: boolean) {
  clearInterval(attractTimer);
  if (!on || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const z = progress.settings.zone;
  let pool = places.filter((p) => p.tier <= 2 && (z === 'all' || p.zones?.includes(z)));
  if (pool.length < 5) pool = places.filter((p) => z === 'all' || p.zones?.includes(z));
  attractTimer = window.setInterval(() => {
    if (state !== 'menu' || document.hidden) return;
    const p = pool[Math.floor(Math.random() * pool.length)];
    map.flash([p.lon, p.lat], esc(p.name));
  }, 1500);
}
window.addEventListener('resize', syncInsets);

map.onTap((p) => {
  if (state !== 'ask') return;
  map.setGuess(p);
  blip('drop', progress.settings.sound);
  buzz(12);
  const btn = sheet.querySelector<HTMLButtonElement>('.lock');
  if (btn) { btn.disabled = false; btn.classList.add('ready'); }
  sheet.querySelector('.hint')?.classList.add('done');
});

zoomCtl.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  blip('tap', progress.settings.sound);
  if (b.dataset.z === 'in') map.zoomBy(1.8);
  else if (b.dataset.z === 'out') map.zoomBy(1 / 1.8);
  else map.resetView();
});

// ---------------------------------------------------------------- sheet transitions
function swap(render: (el: HTMLElement) => void, cls: string) {
  const next = h('div', { class: `sheet-inner ${cls}` });
  render(next);
  const prev = sheet.querySelector('.sheet-inner');
  if (prev) {
    prev.classList.add('leaving');
    setTimeout(() => prev.remove(), 260);
  }
  sheet.dataset.state = cls;
  app.dataset.state = cls;
  sheet.appendChild(next);
  requestAnimationFrame(() => next.classList.add('in'));
}

// ---------------------------------------------------------------- HUD
function renderHud() {
  if (state === 'menu') { hud.innerHTML = brandHTML(); return; }
  const dots = round.map((_, i) => {
    const r = results[i];
    const c = r ? (r.hit ? 'hit' : r.score >= 300 ? 'near' : 'miss') : i === idx ? 'now' : '';
    return `<i class="dot ${c}"></i>`;
  }).join('');
  hud.innerHTML = `
    <button class="hud-home" aria-label="Back to menu" title="Menu">${miniPin()}</button>
    <div class="hud-mid"><div class="dots">${dots}</div><div class="hud-count">${Math.min(idx + 1, round.length)} / ${round.length}${progress.settings.zone !== 'all' ? ` · ${esc(zoneById(progress.settings.zone)?.short ?? '')}` : ''}${challenge ? ` <b class="hud-code">· ${challenge.code}</b>` : ''}</div></div>
    <div class="hud-score"><span class="pts">${total.toLocaleString('en-CA')}</span><span class="streak ${progress.streak >= 2 ? 'hot' : ''}" title="Streak">🔥${progress.streak}</span></div>`;
  hud.querySelector('.hud-home')!.addEventListener('click', () => { if (confirm('Leave this round?')) toMenu(); });
}

// the start screen's headline is the game's name ("Where in Alberta?"), so the corner tag doesn't repeat it
const brandHTML = () => `<div class="brand" aria-hidden="true">${miniPin()}<span class="brand-tag">Alberta map quiz</span></div>`;
const miniPin = () => `<span class="mini-pin">${PIN_SVG}</span>`;

// ---------------------------------------------------------------- city labels
// Lake and highway questions name the cities (tier 1) and, zoomed in, the bigger towns (tier 2) as
// context; place questions never do (a name would be the answer). Mix and misses rounds switch per question.
const nameWords = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w && !['lake', 'lakes', 'lac', 'reservoir', 'la', 'the'].includes(w));
/** Towns whose name is inside the lake's name (Cold Lake, Sylvan Lake, Slave Lake in Lesser Slave Lake, ...). */
function namesakes(lake: string): string[] {
  const lw = new Set(nameWords(lake));
  return labelPlaces.filter((p) => { const w = nameWords(p.name); return w.length > 0 && w.every((x) => lw.has(x)); }).map((p) => p.name);
}
const labelsOn = (q: Question | null) => LABELS && !!q && q.kind !== 'places';
function syncLabels(q: Question | null, extraHide: string[] = []) {
  map.showCityLabels(labelsOn(q), [...(q?.kind === 'lakes' ? namesakes(q.item.name) : []), ...extraHide]);
}

// ---------------------------------------------------------------- menu
function toMenu() {
  state = 'menu';
  challenge = null;
  map.clearReveal(null);
  map.clearTrail();
  map.tapEnabled = false;
  map.resetView();
  syncLabels(null);
  renderHud();
  swap(renderMenu, 'menu');
  requestAnimationFrame(() => { syncInsets(); applyZone(0); });
  attract(true);
}

function missList(): { id: string; name: string; misses: number }[] {
  return Object.entries(progress.items)
    .filter(([, s]) => s.misses > s.hits || s.misses >= 2)
    .sort((a, b) => b[1].misses - a[1].misses)
    .map(([id, s]) => {
      const q = itemById(id);
      return q ? { id, name: q.kind === 'highways' ? `Hwy ${q.item.ref}` : q.item.name, misses: s.misses } : null;
    })
    .filter(Boolean) as { id: string; name: string; misses: number }[];
}

function renderMenu(el: HTMLElement) {
  const s = progress.settings;
  const misses = missList();
  const modes: { id: Mode; label: string; icon: string; n: number }[] = [
    { id: 'mix', label: 'Mix', icon: '🎲', n: 0 },
    { id: 'places', label: 'Places', icon: '📍', n: places.length },
    { id: 'highways', label: 'Highways', icon: '🛣️', n: highways.length },
    { id: 'lakes', label: 'Lakes', icon: '🌊', n: lakes.length },
  ];
  if (misses.length >= 3) modes.push({ id: 'misses', label: 'My misses', icon: '🎯', n: misses.length });
  if (s.mode === 'misses' && misses.length < 3) s.mode = 'mix';
  const best = progress.best[bestKey()] ?? 0;
  if (!zoneById(s.zone)) s.zone = 'all';
  const zoneOpts = [{ id: 'all', short: 'All Alberta' }, ...zones];

  el.innerHTML = `
    <div class="menu-head">
      <h1 aria-label="Where in Alberta?">Where in <span class="hl">Alberta</span>?</h1>
      <p class="lede">We name a town, highway or lake. You drop the pin.</p>
    </div>
    <div class="field">
      <div class="label">What to play</div>
      <div class="tiles" role="radiogroup">${modes.map((m) => `
        <button class="tile ${s.mode === m.id ? 'on' : ''}" data-mode="${m.id}" role="radio" aria-checked="${s.mode === m.id}" aria-label="${m.label}">
          <span class="ico">${m.icon}</span><span class="t-l">${m.label}</span></button>`).join('')}
      </div>
    </div>
    <div class="field">
      <div class="label">Region <span class="zone-note"></span></div>
      <div class="zone-row" role="radiogroup" aria-label="Region">${zoneOpts.map((z) => `
        <button class="zchip ${s.zone === z.id ? 'on' : ''}" data-zone="${z.id}" role="radio" aria-checked="${s.zone === z.id}">${esc(z.short)}</button>`).join('')}
      </div>
    </div>
    <div class="field ${s.mode === 'misses' ? 'disabled' : ''}">
      <div class="label">Difficulty</div>
      <div class="seg" role="radiogroup">${LEVELS.map((l) => `
        <button class="seg-b ${s.level === l.id ? 'on' : ''}" data-level="${l.id}" role="radio" aria-checked="${s.level === l.id}">${l.name}</button>`).join('')}
        <span class="seg-thumb" style="--i:${s.level - 1}"></span>
      </div>
      <p class="blurb">${LEVELS[s.level - 1].blurb}</p>
    </div>
    <button class="cta start">Start round <span class="arrow">→</span></button>
    <button class="ghost friend">👥 Play a friend <small>same 10 questions</small></button>
    <div class="stats">
      <span><b>${progress.games}</b> rounds</span><span><b class="best-v">${best.toLocaleString('en-CA')}</b> best here</span><span><b>${progress.bestStreak}</b> best streak</span>
    </div>
    ${misses.length ? `<div class="misses"><div class="label">You keep missing</div><div class="miss-chips">${misses.slice(0, 6).map((m) => `<span class="miss">${esc(m.name)} <i>×${m.misses}</i></span>`).join('')}</div></div>` : ''}
    <footer class="credits">
      <button class="linkish sound">${s.sound ? '🔊 Sound on' : '🔈 Sound off'}</button>
      ${progress.games ? '<button class="linkish reset">Reset progress</button>' : ''}
      ${storageAvailable() ? '' : '<span class="warn">Progress won’t be saved (storage unavailable)</span>'}
      <p>Data: CGNDB/NRCan (OGL-Canada) · Alberta Municipal Affairs, StatCan boundaries and Natural Regions (Natural Regions Committee) via Government of Alberta (OGL-Alberta) · © OpenStreetMap contributors (ODbL)</p>
    </footer>`;

  el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    s.mode = b.dataset.mode!; saveProgress(progress); blip('tap', s.sound); swap(renderMenu, 'menu');
  }));
  el.querySelectorAll<HTMLButtonElement>('[data-level]').forEach((b) => b.addEventListener('click', () => {
    s.level = +b.dataset.level!; saveProgress(progress); blip('tap', s.sound);
    el.querySelectorAll('.seg-b').forEach((x) => x.classList.toggle('on', x === b));
    (el.querySelector('.seg-thumb') as HTMLElement).style.setProperty('--i', String(s.level - 1));
    el.querySelector('.blurb')!.textContent = LEVELS[s.level - 1].blurb;
    el.querySelector('.stats b:nth-child(1)');
  }));
  const zoneNote = () => {
    const n = el.querySelector('.zone-note')!;
    if (s.zone === 'all') { n.textContent = ''; return; }
    const c = zoneCounts(s.zone, s.level);
    n.textContent = `· ${c.places} places, ${c.highways} highways, ${c.lakes} lakes`;
  };
  zoneNote();
  requestAnimationFrame(() => {
    const on = el.querySelector<HTMLElement>('.zchip.on'), row = el.querySelector<HTMLElement>('.zone-row');
    if (on && row && s.zone !== 'all') row.scrollLeft = on.offsetLeft - row.clientWidth / 2 + on.offsetWidth / 2;
  });
  el.querySelectorAll<HTMLButtonElement>('[data-zone]').forEach((b) => b.addEventListener('click', () => {
    s.zone = b.dataset.zone!; saveProgress(progress); blip('tap', s.sound);
    el.querySelectorAll<HTMLElement>('.zchip').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
    b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    zoneNote();
    el.querySelector('.best-v')!.textContent = (progress.best[bestKey()] ?? 0).toLocaleString('en-CA');
    applyZone();
  }));
  el.querySelectorAll<HTMLButtonElement>('[data-level]').forEach((b) => b.addEventListener('click', zoneNote));
  el.querySelector('.start')!.addEventListener('click', () => startRound());
  el.querySelector('.friend')!.addEventListener('click', () => { blip('tap', s.sound); toFriend(); });
  el.querySelector('.sound')!.addEventListener('click', () => { s.sound = !s.sound; saveProgress(progress); swap(renderMenu, 'menu'); });
  el.querySelector('.reset')?.addEventListener('click', () => {
    if (confirm('Reset all scores, streaks and misses?')) { progress = resetProgress(); swap(renderMenu, 'menu'); }
  });
}

// ---------------------------------------------------------------- play a friend
// One player makes a code and reads it out, the other types it in; both phones then build the same
// 10 questions (see challenge.ts). Nothing is sent anywhere: players compare scores out loud.
function toFriend(prefill = '') {
  swap((el) => renderFriend(el, prefill), 'menu');
  requestAnimationFrame(syncInsets);
}

function renderFriend(el: HTMLElement, prefill: string) {
  const s = progress.settings;
  const mine = { mode: s.mode === 'misses' ? 'mix' : s.mode, level: s.level, zone: zoneById(s.zone) ? s.zone : 'all' } as Pick<Challenge, 'mode' | 'level' | 'zone'>;
  el.innerHTML = `
    <div class="menu-head">
      <p class="kicker">play a friend</p>
      <h2>Same 10 questions, side by side</h2>
      <p class="lede">One of you makes a code and reads it out, the other types it in. Tap start together, then compare scores at the end.</p>
    </div>
    <div class="field friend-box">
      <div class="label">Make a code</div>
      <p class="blurb f-settings">${esc(describeChallenge(mine))} <button class="linkish f-change">change</button></p>
      <div class="code-big f-code" hidden aria-live="polite"></div>
      <button class="ghost f-make">Make a code</button>
    </div>
    <div class="field friend-box">
      <label class="label" for="code-in">Got a code from a friend?</label>
      <input id="code-in" class="code-in" type="text" inputmode="text" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" maxlength="9" placeholder="ABC-123" enterkeyhint="go">
      <p class="blurb f-msg" aria-live="polite"></p>
    </div>
    <button class="cta start" disabled>Start <span class="arrow">→</span></button>
    <div class="f-foot"><button class="linkish back">← Back to menu</button></div>`;

  const input = el.querySelector<HTMLInputElement>('.code-in')!;
  const msg = el.querySelector<HTMLElement>('.f-msg')!;
  const codeBox = el.querySelector<HTMLElement>('.f-code')!;
  const make = el.querySelector<HTMLButtonElement>('.f-make')!;
  const start = el.querySelector<HTMLButtonElement>('.start')!;
  let made: Challenge | null = null;
  let joined: Challenge | null = null;
  const chosen = () => (input.value.trim() ? joined : made);
  const sync = () => {
    const c = chosen();
    start.disabled = !c;
    start.innerHTML = c ? `<span>Start <span class="nowrap">${c.code}</span></span> <span class="arrow">→</span>` : 'Start <span class="arrow">→</span>';
    codeBox.classList.toggle('dim', !!input.value.trim());
  };
  const onInput = () => {
    joined = null;
    msg.className = 'blurb f-msg';
    const v = input.value.trim();
    if (!v) msg.textContent = '';
    else {
      const r = decodeChallenge(v);
      if (r.ok) { joined = r.challenge; msg.textContent = `✓ ${describeChallenge(r.challenge)}`; msg.classList.add('ok'); }
      else if (r.reason === 'short') msg.textContent = `${CODE_LENGTH - cleanCode(v).length} more to go`;
      else { msg.textContent = 'That code doesn’t work. Check it with your friend. If it matches, refresh both games so you’re on the same version.'; msg.classList.add('bad'); }
    }
    sync();
  };
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && chosen()) start.click(); });
  make.addEventListener('click', () => {
    made = newChallenge(mine.mode, mine.level, mine.zone);
    codeBox.hidden = false;
    codeBox.textContent = made.code;
    make.textContent = 'Make a different code';
    input.value = '';
    onInput();
    blip('tap', s.sound);
    // short screens (phones held sideways): bring the code out from under the sticky Start button
    requestAnimationFrame(() => codeBox.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  });
  start.addEventListener('click', () => { const c = chosen(); if (c) startChallenge(c); });
  el.querySelector('.f-change')!.addEventListener('click', () => { swap(renderMenu, 'menu'); requestAnimationFrame(syncInsets); });
  el.querySelector('.back')!.addEventListener('click', () => { swap(renderMenu, 'menu'); requestAnimationFrame(syncInsets); });
  if (prefill) { input.value = prefill; onInput(); }
}

/** Play a code: its settings replace the menu's, so the map frames the same region on both phones. */
function startChallenge(c: Challenge) {
  const s = progress.settings;
  s.mode = c.mode; s.level = c.level; s.zone = c.zone;
  saveProgress(progress);
  beginRound(challengeRound(c), c);
}

// ---------------------------------------------------------------- round
function startRound(first?: Question | null) {
  const s = progress.settings;
  let qs = makeRound(s.mode as Mode, s.level, progress, s.zone || 'all');
  if (first) qs = [first, ...qs.filter((q) => q.item.id !== first.item.id)].slice(0, ROUND_LENGTH);
  beginRound(qs, null);
}

function beginRound(qs: Question[], c: Challenge | null) {
  if (!qs.length) return;
  const s = progress.settings;
  round = qs;
  challenge = c;
  idx = 0; results = []; total = 0;
  attract(false);
  state = 'ask';
  syncInsets();
  applyZone(0);
  map.clearTrail();
  blip('tap', s.sound);
  ask();
}

function ask() {
  state = 'ask';
  const q = round[idx];
  map.clearReveal(idx > 0 ? round[idx - 1] : null);
  map.resetView(500);
  syncLabels(q);
  map.tapEnabled = true;
  renderHud();
  swap((el) => renderAsk(el, q), 'ask');
}

function renderAsk(el: HTMLElement, q: Question) {
  const p = promptFor(q);
  const icon = q.kind === 'highways' ? shieldSVG(q.item, 30) : q.kind === 'lakes' ? '<span class="q-ico">🌊</span>' : '<span class="q-ico">📍</span>';
  el.innerHTML = `
    <div class="q-row">
      <div class="q-badge">${icon}</div>
      <div class="q-text">
        <div class="eyebrow">${esc(p.eyebrow)}</div>
        <h2>Where is <span class="q-name">${esc(p.title)}</span>?</h2>
        ${p.sub ? `<div class="q-sub">${esc(p.sub)}</div>` : ''}
      </div>
    </div>
    <div class="ask-actions">
      <div class="hint"><span class="tapdot"></span>Tap the map to drop your pin · pinch to zoom</div>
      <button class="cta lock" disabled>Lock it in</button>
    </div>`;
  el.querySelector('.lock')!.addEventListener('click', lockIn);
}

async function lockIn() {
  const g = map.guess;
  if (state !== 'ask' || !g) return;
  state = 'reveal';
  const q = round[idx];
  const r = scoreGuess(q, g as LonLat);
  results[idx] = r;
  total += r.score;
  record(r);
  const v = verdict(r);
  swap((el) => renderReveal(el, r, v), 'reveal');
  syncRevealInsets();
  // earlier place answers come back as trail labels on this reveal: don't name them twice
  syncLabels(q, round.slice(0, idx).filter((x) => x.kind === 'places').map((x) => x.item.name));
  await map.reveal(r, revealLabel(q), contextRefs(r));
  blip(v.tone === 'great' ? 'great' : v.tone === 'bad' ? 'bad' : 'good', progress.settings.sound);
  buzz(v.tone === 'great' ? [10, 40, 10] : 20);
  renderHud();
}

function syncRevealInsets() {
  // reveal card is taller on mobile; zoom the answer into the space above it
  const card = sheet.querySelector('.sheet-inner.reveal') as HTMLElement | null;
  if (!desktop() && card) map.setInsets({ bottom: Math.min(card.offsetHeight + 24, window.innerHeight * 0.62) });
}

// bigger towns that can label the reveal map (tier 1–2: cities, towns, Jasper, Crowsnest Pass)
const refPlaces = places.filter((p) => p.tier <= 2 && p.type !== 'summer village');

/**
 * Faint context labels for the reveal: anything already revealed this round, then nearby bigger towns,
 * ranked by size against distance (pop^0.35 / (km + 10)), so Calmar gets Edmonton, Leduc and Devon.
 * The map keeps the ones that are on screen and don't collide.
 */
function contextRefs(r: Result): RefLabel[] {
  const q = r.q;
  const anchor: LonLat = q.kind === 'places' ? [q.item.lon, q.item.lat] : r.nearest;
  const refs: RefLabel[] = [];
  for (const prev of round.slice(0, idx)) {
    if (prev.item.id === q.item.id) continue;
    if (prev.kind === 'places') refs.push({ at: [prev.item.lon, prev.item.lat], name: esc(prev.item.name), kind: 'place', trail: true });
    else {
      const near = distanceTo(anchor, prev.item.geometry).nearest;
      refs.push({ at: near, name: prev.kind === 'highways' ? `Hwy ${esc(prev.item.ref)}` : esc(prev.item.name), kind: prev.kind === 'highways' ? 'hw' : 'lake', trail: true });
    }
  }
  if (labelsOn(q)) return refs; // the city labels already name the towns around a lake or highway
  const answerName = q.kind === 'places' ? q.item.name : '';
  const ranked = refPlaces
    .filter((p) => p.name !== answerName)
    .map((p) => ({ p, km: haversine(anchor, [p.lon, p.lat]) }))
    .filter((x) => x.km > 5 && x.km < 220)
    .map((x) => ({ ...x, s: Math.pow(x.p.pop || 3000, 0.35) / (x.km + 10) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 14);
  for (const { p } of ranked) refs.push({ at: [p.lon, p.lat], name: esc(p.name), kind: 'place' });
  return refs;
}

function revealLabel(q: Question): string {
  if (q.kind === 'highways') return `Hwy ${q.item.ref}`;
  return esc(q.item.name);
}

function record(r: Result) {
  const id = r.q.item.id;
  const s = progress.items[id] || { seen: 0, hits: 0, misses: 0, lastKm: 0, last: 0 };
  s.seen++; s.lastKm = Math.round(r.km); s.last = Date.now();
  if (r.hit) { s.hits++; progress.streak++; progress.bestStreak = Math.max(progress.bestStreak, progress.streak); }
  else { s.misses++; progress.streak = 0; }
  progress.items[id] = s;
  saveProgress(progress);
}

function placeFacts(q: Question): string {
  if (q.kind === 'places') {
    const p = q.item;
    const bits: string[] = [];
    const t = p.type === 'Metis settlement' ? 'Métis settlement' : p.type;
    bits.push(`<span class="tag">${esc(t)}</span>`);
    if (p.pop) bits.push(`<span>pop. ${p.pop.toLocaleString('en-CA')} <small>(2025)</small></span>`);
    if (p.near && p.near.km > 2) bits.push(`<span>${p.near.km} km from ${esc(p.near.name)}</span>`);
    return bits.join('');
  }
  if (q.kind === 'lakes') {
    const l = q.item;
    return `<span class="tag">lake</span><span>${l.areaKm2 >= 10 ? Math.round(l.areaKm2) : l.areaKm2} km²${l.shared ? ' in AB (crosses the border)' : ''}</span><span>near ${esc(l.near.name)}</span>`;
  }
  return `<span class="tag">${esc(seriesLabel(q.item))}</span><span>${q.item.lenKm} km in AB</span>`;
}

function renderReveal(el: HTMLElement, r: Result, v: { title: string; tone: string }) {
  const q = r.q;
  const last = idx === round.length - 1;
  let explain = '';
  if (q.kind === 'highways') {
    const ex = explainHighway(q.item);
    const open = !r.hit;
    explain = `<details class="explain" ${open ? 'open' : ''}>
      <summary><span class="ex-badge">${shieldSVG(q.item, 22)} ${esc(ex.badge)}</span><span class="ex-cta">${open ? 'How the numbers work' : 'Why that number?'}</span></summary>
      <ul>${ex.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    </details>`;
  }
  el.innerHTML = `
    <div class="verdict ${v.tone}">
      <div class="v-title">${esc(v.title)}</div>
      <div class="v-name">${q.kind === 'highways' ? `Highway ${esc(q.item.ref)}` : esc(q.item.name)}</div>
    </div>
    <div class="numbers">
      <div class="num km"><b class="km-v">0</b><span>km off</span></div>
      <div class="num pts"><b>+<span class="pts-v">0</span></b><span>points</span></div>
      ${miniMap(q)}
    </div>
    <div class="facts">${placeFacts(q)}</div>
    ${explain}
    <button class="cta next">${last ? 'See results' : 'Next'} <span class="arrow">→</span></button>`;
  setTimeout(() => {
    countUp(el.querySelector('.km-v')!, r.km, 800, (n) => (r.km === 0 ? '0' : fmtKm(n)));
    countUp(el.querySelector('.pts-v')!, r.score, 1000);
  }, 500);
  el.querySelector('.next')!.addEventListener('click', next);
  el.querySelector('details')?.addEventListener('toggle', () => requestAnimationFrame(syncRevealInsets));
}

function next() {
  if (state !== 'reveal') return;
  blip('tap', progress.settings.sound);
  syncInsets();
  idx++;
  if (idx >= round.length) summary();
  else ask();
}

function summary() {
  state = 'summary';
  map.clearReveal(round[round.length - 1]);
  map.resetView();
  syncLabels(null);
  progress.games++;
  const key = bestKey();
  const isBest = total > (progress.best[key] ?? 0);
  if (isBest) progress.best[key] = total;
  saveProgress(progress);
  renderHud();
  swap((el) => {
    const hits = results.filter((r) => r.hit).length;
    const max = round.length * 1000;
    const grade = total >= max * 0.8 ? 'Prairie legend' : total >= max * 0.6 ? 'Road-trip pro' : total >= max * 0.4 ? 'Getting the lay of the land' : 'Fresh off the plane';
    el.innerHTML = `
      <p class="kicker">${challenge ? `challenge <b class="sum-code">${challenge.code}</b>` : 'round complete'}${isBest ? ' · <b class="newbest">new best!</b>' : ''}</p>
      <h2 class="big"><span class="total">0</span><small> / ${max.toLocaleString('en-CA')}</small></h2>
      <p class="grade">${grade} · ${hits}/${round.length} within range</p>
      ${challenge ? `<p class="blurb vs">Same 10 as your friend (${esc(describeChallenge(challenge))}). Compare totals: highest wins.</p>` : ''}
      <ol class="recap">${results.map((r) => `
        <li class="${r.hit ? 'hit' : 'miss'}"><span class="rn"><i class="rk-i">${kindIcon(r.q)}</i>${r.q.kind === 'highways' ? `Hwy ${esc(r.q.item.ref)}` : esc(r.q.item.name)}</span><span class="rk">${fmtKm(r.km)} km</span><span class="rp">+${r.score}</span></li>`).join('')}
      </ol>
      <div class="sum-actions"><button class="cta again">${challenge ? 'New challenge <span class="arrow">👥</span>' : 'Play again <span class="arrow">↻</span>'}</button><button class="ghost menu-b">Menu</button></div>`;
    setTimeout(() => countUp(el.querySelector('.total')!, total, 1200), 200);
    const played = challenge;
    el.querySelector('.again')!.addEventListener('click', () => { if (played) { toMenu(); toFriend(); } else startRound(); });
    el.querySelector('.menu-b')!.addEventListener('click', toMenu);
  }, 'summary');
  requestAnimationFrame(() => { syncInsets(); map.resetView(0); });
  if (isBest || total >= round.length * 600) confetti();
}

function confetti() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const layer = h('div', { class: 'confetti' });
  const colors = ['var(--canola)', 'var(--pin)', 'var(--lake)', 'var(--forest)', 'var(--paper)'];
  for (let i = 0; i < 60; i++) {
    const c = h('i');
    c.style.setProperty('--x', `${Math.random() * 100}vw`);
    c.style.setProperty('--d', `${0.9 + Math.random() * 1.4}s`);
    c.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
    c.style.background = colors[i % colors.length];
    c.style.animationDelay = `${Math.random() * 0.4}s`;
    layer.appendChild(c);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 3000);
}

// keyboard: Enter/Space to lock in or go next
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (state === 'ask' && map.guess) lockIn();
  else if (state === 'reveal') next();
});

// ---------------------------------------------------------------- boot (+ deterministic hooks for screenshots/tests)
async function boot() {
  syncInsets();
  const q = params.get('q');
  if (params.get('mode')) progress.settings.mode = params.get('mode')!;
  if (params.get('level')) progress.settings.level = +params.get('level')!;
  if (params.get('zone')) progress.settings.zone = params.get('zone')!;
  if (q) {
    const first = findQuestion(q);
    startRound(first);
    const view = params.get('view'); // ?view=lat,lon,zoom: e.g. show the map zoomed in during a question
    if (view) {
      const [lat, lon, k] = view.split(',').map(Number);
      await wait(700);
      map.zoomTo([lon, lat], k);
    }
    const pin = params.get('pin');
    if (pin) {
      const [lat, lon] = pin.split(',').map(Number);
      await wait(400);
      map.setGuess([lon, lat]);
      const btn = sheet.querySelector<HTMLButtonElement>('.lock');
      if (btn) { btn.disabled = false; btn.classList.add('ready'); }
      if (params.has('reveal')) { await wait(300); lockIn(); }
    }
    return;
  }
  const code = params.get('challenge'); // ?challenge=CODE starts that round straight away (QA hook)
  if (code) {
    const r = decodeChallenge(code);
    if (r.ok) { toMenu(); await wait(300); startChallenge(r.challenge); return; }
  }
  if (params.get('c')) { toMenu(); toFriend(params.get('c')!); return; } // ?c=CODE: friend screen, code filled in
  if (params.has('play')) { toMenu(); await wait(300); startRound(); return; }
  if (params.has('summary')) { // QA hook: jump to a finished round's summary with made-up guesses
    startRound(params.get('first') ? findQuestion(params.get('first')!) : null);
    results = round.map((q, i) => {
      const at: LonLat = q.kind === 'places' ? [q.item.lon, q.item.lat] : (q.item.geometry.type === 'LineString' ? q.item.geometry.coordinates[0] : q.item.geometry.type === 'MultiLineString' ? q.item.geometry.coordinates[0][0] : q.item.geometry.type === 'Polygon' ? q.item.geometry.coordinates[0][0] : q.item.geometry.coordinates[0][0][0]) as LonLat;
      return scoreGuess(q, [at[0] + (i % 3) * 0.4, at[1] + (i % 2) * 0.3]);
    });
    total = results.reduce((a, r) => a + r.score, 0);
    idx = round.length - 1;
    summary();
    return;
  }
  toMenu();
}
boot();
