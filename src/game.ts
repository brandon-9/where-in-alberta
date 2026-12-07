import placesData from './data/places.json';
import highwaysData from './data/highways.json';
import lakesData from './data/lakes.json';
import zonesData from './data/zones.json';
import type { Category, Highway, Lake, LonLat, Mode, Place, Question, Result, Zone } from './types';
import type { Geometry } from 'geojson';
import { distanceTo, fixWinding } from './geo';
import type { Progress } from './storage';

export const places = placesData as unknown as Place[];
export const highways = highwaysData as unknown as Highway[];
export const lakes = lakesData as unknown as Lake[];
export const zones = zonesData as unknown as Zone[];
lakes.forEach((l) => fixWinding(l.geometry));
zones.forEach((z) => fixWinding(z.geometry));
export const zoneById = (id: string) => zones.find((z) => z.id === id) || null;

export const ROUND_LENGTH = 10;

export const LEVELS = [
  { id: 1, name: 'Easy', blurb: 'Cities, big towns, main highways, biggest lakes' },
  { id: 2, name: 'Medium', blurb: 'Towns, every core highway, more lakes' },
  { id: 3, name: 'Hard', blurb: 'Villages, hamlets, 500–900 roads' },
] as const;

// Play-a-friend codes rebuild rounds from this: changing it changes challenge rounds, so bump ALGO in challenge.ts.
// Tier → which levels draw it. Hard also mixes in the deepest cuts (tier 4: small hamlets, summer villages).
function inLevel(tier: number, level: number): boolean {
  if (level === 1) return tier === 1;
  if (level === 2) return tier === 2 || tier === 1;
  return tier >= 3;
}

const inZone = (z: string, it: { zones?: string[] }) => z === 'all' || !!it.zones?.includes(z);

// Play-a-friend codes rebuild rounds from this: changing it changes challenge rounds, so bump ALGO in challenge.ts.
export function pool(cat: Category, level: number, zone = 'all'): Question[] {
  if (cat === 'places') return places.filter((p) => inZone(zone, p) && inLevel(p.tier, level)).map((item) => ({ kind: 'places', item }));
  // short lettered stubs (20A, 1X …) are drawn on the map but never asked (quiz: false)
  if (cat === 'highways') return highways.filter((h) => h.quiz !== false && inZone(zone, h) && inLevel(Math.min(h.tier, 3), level)).map((item) => ({ kind: 'highways', item }));
  return lakes.filter((l) => inZone(zone, l) && inLevel(Math.min(l.tier, 3), level)).map((item) => ({ kind: 'lakes', item }));
}

/** Everything in a zone regardless of level, nearest levels first: used to top up small zone pools. */
// Play-a-friend codes rebuild rounds from this: changing it changes challenge rounds, so bump ALGO in challenge.ts.
export function zoneFallback(cat: Category, level: number, zone: string): Question[] {
  const all = [1, 2, 3].sort((a, b) => Math.abs(a - level) - Math.abs(b - level)).flatMap((l) => pool(cat, l, zone));
  const seen = new Set<string>();
  return all.filter((q) => (seen.has(q.item.id) ? false : (seen.add(q.item.id), true)));
}

export function zoneCounts(zone: string, level: number) {
  return { places: pool('places', level, zone).length, highways: pool('highways', level, zone).length, lakes: pool('lakes', level, zone).length };
}

export function itemById(id: string): Question | null {
  const p = places.find((x) => x.id === id);
  if (p) return { kind: 'places', item: p };
  const h = highways.find((x) => x.id === id);
  if (h) return { kind: 'highways', item: h };
  const l = lakes.find((x) => x.id === id);
  if (l) return { kind: 'lakes', item: l };
  return null;
}

/** Debug/screenshot hook: find a question by name, e.g. "calmar", "hwy:43", "lake:pigeon lake". */
export function findQuestion(q: string): Question | null {
  const s = q.trim().toLowerCase();
  if (s.startsWith('hwy:')) {
    const h = highways.find((x) => x.ref.toLowerCase() === s.slice(4));
    return h ? { kind: 'highways', item: h } : null;
  }
  if (s.startsWith('lake:')) {
    const l = lakes.find((x) => x.name.toLowerCase() === s.slice(5));
    return l ? { kind: 'lakes', item: l } : null;
  }
  const p = places.find((x) => x.name.toLowerCase() === s && x.type !== 'hamlet') || places.find((x) => x.name.toLowerCase() === s);
  return p ? { kind: 'places', item: p } : itemById(q);
}

// mix: ~5 places, 3 highways, 2 lakes
// Play-a-friend codes rebuild rounds from this: changing it changes challenge rounds, so bump ALGO in challenge.ts.
export const MIX_PLAN: readonly Category[] = ['places', 'places', 'places', 'places', 'places', 'highways', 'highways', 'highways', 'lakes', 'lakes'];

export function shuffle<T>(a: T[], rnd: () => number = Math.random): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Build a round. Weights favour things you haven't seen and things you keep missing. */
export function makeRound(mode: Mode, level: number, progress: Progress, zone = 'all'): Question[] {
  let candidates: Question[] = [];
  if (mode === 'misses') {
    const ids = Object.entries(progress.items)
      .filter(([, s]) => s.misses > s.hits || s.misses >= 2)
      .sort((a, b) => b[1].misses - a[1].misses)
      .map(([id]) => id);
    candidates = (ids.map(itemById).filter(Boolean) as Question[]).filter((q) => inZone(zone, q.item));
    return shuffle(candidates).slice(0, ROUND_LENGTH);
  }
  const cats: Category[] = mode === 'mix' ? ['places', 'highways', 'lakes'] : [mode];
  const perCat: Record<string, Question[]> = {};
  for (const c of cats) perCat[c] = pool(c, level, zone);

  const weight = (q: Question) => {
    const s = progress.items[q.item.id];
    if (!s) return 3; // unseen
    if (s.misses > s.hits) return 4; // you keep missing this
    return 1 / (1 + s.hits);
  };
  const pick = (list: Question[], taken: Set<string>) => {
    const avail = list.filter((q) => !taken.has(q.item.id));
    if (!avail.length) return undefined;
    const total = avail.reduce((t, q) => t + weight(q), 0);
    let r = Math.random() * total;
    for (const q of avail) { r -= weight(q); if (r <= 0) return q; }
    return avail[avail.length - 1];
  };

  const plan: Category[] = mode === 'mix' ? shuffle([...MIX_PLAN]) : Array(ROUND_LENGTH).fill(mode);
  const taken = new Set<string>();
  const out: Question[] = [];
  for (const c of plan) {
    // small zones run dry: fall back to other levels in the zone, then to the other categories
    const q = pick(perCat[c], taken) || pick(zoneFallback(c, level, zone), taken) ||
      cats.map((k) => pick(perCat[k], taken)).find(Boolean) ||
      (['places', 'highways', 'lakes'] as Category[]).map((k) => pick(zoneFallback(k, level, zone), taken)).find(Boolean);
    if (!q) continue;
    taken.add(q.item.id);
    out.push(q);
  }
  return out;
}

export function geometryOf(q: Question): Geometry {
  if (q.kind === 'places') return { type: 'Point', coordinates: [q.item.lon, q.item.lat] };
  return q.item.geometry;
}

// Scoring: full marks inside a small "free" radius, then a smooth decay (≈ half at 40 km).
const FREE = { places: 3, highways: 5, lakes: 1 } as const;
const HIT = { places: 20, highways: 12, lakes: 8 } as const;

export function scoreGuess(q: Question, guess: LonLat): Result {
  const { km, nearest } = distanceTo(guess, geometryOf(q));
  const over = Math.max(0, km - FREE[q.kind]);
  const score = Math.round((1000 * Math.exp(-over / 58)) / 10) * 10;
  return { q, guess, km, nearest, score, hit: km <= HIT[q.kind] };
}

export function verdict(r: Result): { title: string; tone: 'great' | 'good' | 'meh' | 'bad' } {
  if (r.km <= FREE[r.q.kind] + 2) return { title: pickOne(['Bullseye!', 'Nailed it!', 'Dead on!']), tone: 'great' };
  if (r.hit) return { title: pickOne(['So close!', 'Right there!', 'Great pin!']), tone: 'great' };
  if (r.km <= 60) return { title: pickOne(['Not bad!', 'In the neighbourhood', 'Close-ish!']), tone: 'good' };
  if (r.km <= 180) return { title: pickOne(['Getting warmer', 'Right region-ish', 'A drive away']), tone: 'meh' };
  return { title: pickOne(['Way off!', 'Wrong end of Alberta', 'Long haul off']), tone: 'bad' };
}

function pickOne<T>(a: T[]): T { return a[Math.floor(Math.random() * a.length)]; }

export function promptFor(q: Question): { eyebrow: string; title: string; sub?: string } {
  if (q.kind === 'places') {
    const p = q.item;
    const typeLabel = p.type === 'Metis settlement' ? 'Métis settlement' : p.type;
    return {
      eyebrow: typeLabel,
      title: p.name,
      sub: p.dup ? `the one near ${p.near?.name}` : undefined,
    };
  }
  if (q.kind === 'highways') return { eyebrow: 'highway', title: `Highway ${q.item.ref}`, sub: 'Pin any point on it' };
  const twin = places.find((p) => p.name === q.item.name);
  const twinType = twin ? (twin.type === 'urban service area' || twin.type === 'specialized municipality' ? 'community' : twin.type) : '';
  return { eyebrow: 'lake', title: q.item.name, sub: twin ? `(the lake, not the ${twinType})` : 'Pin it on the water' };
}
