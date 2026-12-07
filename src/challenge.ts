// Play a friend: a 6-character code that rebuilds the same 10 questions on any phone, with no server.
//
// The code packs 30 bits (Crockford base32, no I/L/O/U), scrambled so codes look random:
//   mode (2) | level (2) | zone (3) | seed (17) | check (6)
// The check bits hash the rest of the code together with a signature of the question data, so a
// mistyped code, or two players on different versions of the game, is refused instead of quietly
// giving each player a different round (63 times in 64).
//
// Rounds ignore personal progress (everyone gets the same odds) and pick each question by ranking the
// pool on hash(seed, item id), not on the JSON order. Change ALGO whenever the round builder or the
// code layout changes: old codes are then refused, not silently different.

import { LEVELS, MIX_PLAN, ROUND_LENGTH, highways, lakes, places, pool, shuffle, zoneFallback, zones } from './game';
import type { Category, Question } from './types';

const ALGO = 'c1';
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 6;
const MODES = ['mix', 'places', 'highways', 'lakes'] as const;
export type ChallengeMode = (typeof MODES)[number];

export interface Challenge {
  mode: ChallengeMode;
  level: number; // 1–3
  zone: string; // 'all' or a zone id
  seed: number; // 17 bits
  code: string; // formatted, e.g. "K7Q-2F9"
}

/** FNV-1a then the murmur3 finaliser, so near-identical strings land far apart. */
function hash(s: string): number {
  let x = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 0x01000193);
  x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Everything that decides what a round can draw: ids, tiers, zones, the quiz flag, the zone list.
let sig: number | null = null;
function dataSig(): number {
  if (sig === null) {
    const parts = [
      ALGO,
      zones.map((z) => z.id).join(','),
      ...places.map((p) => `${p.id}:${p.tier}:${p.zones ?? ''}`),
      ...highways.map((h) => `${h.id}:${h.tier}:${h.zones ?? ''}:${h.quiz ?? ''}`),
      ...lakes.map((l) => `${l.id}:${l.tier}:${l.zones ?? ''}`),
    ];
    sig = hash(parts.join('|'));
  }
  return sig;
}

// The settings sit in the top bits, so codes for the same settings would all start alike ("00A-…").
// Multiplying by an odd constant mod 2^30 is reversible and lets the seed and check bits stir the
// leading characters.
const MASK = 0x3fffffff;
const MUL = 0x1e35a7bd;
const INV = (() => { let x = MUL; for (let i = 0; i < 5; i++) x = Math.imul(x, 2 - Math.imul(MUL, x)); return x; })();
const scramble = (v: number) => Math.imul(v, MUL) & MASK;
const unscramble = (v: number) => Math.imul(v, INV) & MASK;

const check = (payload: number) => hash(`${dataSig()}|${payload}`) & 63;
const zoneIndex = (zone: string) => (zone === 'all' ? 0 : zones.findIndex((z) => z.id === zone) + 1);

function format(raw: string): string {
  return `${raw.slice(0, 3)}-${raw.slice(3)}`;
}

function encode(mode: ChallengeMode, level: number, zone: string, seed: number): Challenge {
  const payload = (MODES.indexOf(mode) << 22) | ((level - 1) << 20) | (zoneIndex(zone) << 17) | seed;
  let v = scramble(payload * 64 + check(payload));
  let raw = '';
  for (let i = 0; i < CODE_LENGTH; i++) { raw = ALPHABET[v & 31] + raw; v >>>= 5; }
  return { mode, level, zone, seed, code: format(raw) };
}

/** A fresh code for these settings. "My misses" is personal, so it becomes Mix. */
export function newChallenge(mode: string, level: number, zone: string): Challenge {
  const m: ChallengeMode = (MODES as readonly string[]).includes(mode) ? (mode as ChallengeMode) : 'mix';
  const z = zoneIndex(zone) > 0 ? zone : 'all';
  const l = LEVELS.some((x) => x.id === level) ? level : 1;
  const seed = crypto.getRandomValues(new Uint32Array(1))[0] & 0x1ffff;
  return encode(m, l, z, seed);
}

/** Tidy what someone typed: case, spaces and dashes don't matter; O reads as 0, I and L as 1. */
export function cleanCode(input: string): string {
  return input.toUpperCase().replace(/[\s\-_.]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

export type DecodeResult = { ok: true; challenge: Challenge } | { ok: false; reason: 'short' | 'invalid' };

export function decodeChallenge(input: string): DecodeResult {
  const raw = cleanCode(input);
  if (raw.length < CODE_LENGTH) return { ok: false, reason: 'short' };
  if (raw.length > CODE_LENGTH) return { ok: false, reason: 'invalid' };
  let v = 0;
  for (const ch of raw) {
    const d = ALPHABET.indexOf(ch);
    if (d < 0) return { ok: false, reason: 'invalid' };
    v = v * 32 + d;
  }
  v = unscramble(v);
  const payload = Math.floor(v / 64);
  if ((v & 63) !== check(payload)) return { ok: false, reason: 'invalid' };
  const mode = MODES[(payload >>> 22) & 3];
  const level = ((payload >>> 20) & 3) + 1;
  const zi = (payload >>> 17) & 7;
  if (level > LEVELS.length || zi > zones.length) return { ok: false, reason: 'invalid' };
  return { ok: true, challenge: { mode, level, zone: zi === 0 ? 'all' : zones[zi - 1].id, seed: payload & 0x1ffff, code: format(raw) } };
}

export function describeChallenge(c: Pick<Challenge, 'mode' | 'level' | 'zone'>): string {
  const mode = { mix: 'Mix', places: 'Places', highways: 'Highways', lakes: 'Lakes' }[c.mode];
  const zone = c.zone === 'all' ? 'All Alberta' : zones.find((z) => z.id === c.zone)?.short ?? c.zone;
  return `${mode} · ${LEVELS[c.level - 1].name} · ${zone}`;
}

/** The round for a code: identical on every device with the same data. */
export function challengeRound(c: Challenge): Question[] {
  const rnd = mulberry32(hash(`${ALGO}:plan:${c.seed}`));
  const rank = new Map<string, number>();
  const r = (q: Question) => {
    let v = rank.get(q.item.id);
    if (v === undefined) { v = hash(`${c.seed}:${q.item.id}`); rank.set(q.item.id, v); }
    return v;
  };
  const pick = (list: Question[], taken: Set<string>) => {
    let best: Question | undefined;
    for (const q of list) if (!taken.has(q.item.id) && (!best || r(q) < r(best))) best = q;
    return best;
  };

  const cats: Category[] = c.mode === 'mix' ? ['places', 'highways', 'lakes'] : [c.mode];
  const perCat: Record<string, Question[]> = {};
  for (const k of cats) perCat[k] = pool(k, c.level, c.zone);
  const plan: Category[] = c.mode === 'mix' ? shuffle([...MIX_PLAN], rnd) : Array(ROUND_LENGTH).fill(c.mode);
  const taken = new Set<string>();
  const out: Question[] = [];
  for (const k of plan) {
    // same fallback chain as makeRound: other levels in the zone, then the other categories
    const q = pick(perCat[k], taken) || pick(zoneFallback(k, c.level, c.zone), taken) ||
      cats.map((x) => pick(perCat[x], taken)).find(Boolean) ||
      (['places', 'highways', 'lakes'] as Category[]).map((x) => pick(zoneFallback(x, c.level, c.zone), taken)).find(Boolean);
    if (!q) continue;
    taken.add(q.item.id);
    out.push(q);
  }
  return out;
}
