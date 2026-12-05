// Progress lives in localStorage only. Every access is wrapped: private mode, disabled
// storage, quota errors or corrupt JSON fall back to in-memory state so the game still runs.

const KEY = 'pin-alberta:v1';

export interface ItemStat { seen: number; hits: number; misses: number; lastKm: number; last: number }
export interface Progress {
  games: number;
  best: Record<string, number>; // per mode+level
  streak: number;
  bestStreak: number;
  items: Record<string, ItemStat>;
  settings: { mode: string; level: number; zone: string; sound: boolean };
}

const fresh = (): Progress => ({
  games: 0,
  best: {},
  streak: 0,
  bestStreak: 0,
  items: {},
  settings: { mode: 'mix', level: 1, zone: 'all', sound: true },
});

let memory: Progress = fresh();
let available = false;

function store(): Storage | null {
  try {
    const s = window.localStorage;
    const t = '__pa_test__';
    s.setItem(t, '1');
    s.removeItem(t);
    return s;
  } catch {
    return null;
  }
}

export function loadProgress(): Progress {
  const s = store();
  available = !!s;
  if (!s) return memory;
  try {
    const raw = s.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      memory = { ...fresh(), ...parsed, settings: { ...fresh().settings, ...(parsed.settings || {}) } };
    }
  } catch {
    memory = fresh();
  }
  return memory;
}

export function saveProgress(p: Progress): void {
  memory = p;
  const s = store();
  if (!s) return;
  try {
    s.setItem(KEY, JSON.stringify(p));
  } catch {
    /* quota or disabled: keep in memory */
  }
}

export function resetProgress(): Progress {
  memory = fresh();
  try { store()?.removeItem(KEY); } catch { /* ignore */ }
  return memory;
}

export const storageAvailable = () => available;
