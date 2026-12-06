import type { Highway } from './types';

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, html = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (html) el.innerHTML = html;
  return el;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Our own route-marker drawings (not the official sign artwork): shield for core, oval for 500–986.
 *  Lettered refs (2A, 16A, 22X; 834A on an oval) fit the same sizes: up to 3 characters on a shield. */
export function shieldSVG(hw: Pick<Highway, 'ref' | 'series'>, size = 44): string {
  const n = hw.ref;
  const fs = n.length >= 3 ? 15 : 19;
  // OSM tags the 900s (901, 947, 956, 986) as primary routes, so they get the shield too
  if (hw.series === 'core' || hw.series === '900') {
    const tc = n === '1' || n === '16';
    return `<svg class="shield core${tc ? ' tc' : ''}" viewBox="0 0 48 52" width="${size}" height="${(size * 52) / 48}" aria-label="Highway ${n}">
      <path d="M4 6 Q24 0 44 6 L44 26 Q44 42 24 50 Q4 42 4 26 Z" fill="${tc ? 'var(--forest)' : 'var(--paper)'}" stroke="var(--ink)" stroke-width="3" stroke-linejoin="round"/>
      ${tc ? '<path d="M24 9 l2 4 4-1-1 4 3 2-4 1 1 3-5-2-5 2 1-3-4-1 3-2-1-4 4 1z" fill="var(--paper)" opacity=".9"/>' : ''}
      <text x="24" y="${tc ? 39 : 33}" text-anchor="middle" font-size="${tc ? fs - 3 : fs}" font-weight="800" fill="${tc ? 'var(--paper)' : 'var(--ink)'}" font-family="var(--font-display)">${n}</text>
    </svg>`;
  }
  return `<svg class="shield oval" viewBox="0 0 60 40" width="${size * 1.2}" height="${size * 0.8}" aria-label="Highway ${n}">
    <ellipse cx="30" cy="20" rx="27" ry="17" fill="var(--paper)" stroke="var(--ink)" stroke-width="3"/>
    <text x="30" y="26" text-anchor="middle" font-size="${n.length >= 4 ? 14 : 16}" font-weight="800" fill="var(--ink)" font-family="var(--font-display)">${n}</text>
  </svg>`;
}

export function countUp(el: HTMLElement, to: number, ms = 900, fmt = (n: number) => Math.round(n).toLocaleString('en-CA')) {
  const start = performance.now();
  const from = 0;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduce) { el.textContent = fmt(to); return; }
  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / ms);
    const e = 1 - Math.pow(1 - t, 3);
    el.textContent = fmt(from + (to - from) * e);
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

export function fmtKm(km: number): string {
  if (km < 1) return '< 1';
  if (km < 10) return km.toFixed(1);
  return Math.round(km).toLocaleString('en-CA');
}

// ---------------------------------------------------------------- tiny synth for micro-feedback
let ctx: AudioContext | null = null;
export function blip(kind: 'drop' | 'good' | 'great' | 'bad' | 'tap', enabled: boolean) {
  if (!enabled) return;
  try {
    ctx ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const now = ctx.currentTime;
    const notes: Record<string, [number, number][]> = {
      tap: [[660, 0]],
      drop: [[520, 0], [300, 0.05]],
      good: [[523, 0], [659, 0.09]],
      great: [[523, 0], [659, 0.08], [784, 0.16], [1046, 0.24]],
      bad: [[220, 0], [165, 0.12]],
    };
    for (const [f, at] of notes[kind]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = kind === 'bad' ? 'triangle' : 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + at);
      g.gain.exponentialRampToValueAtTime(0.12, now + at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(now + at);
      o.stop(now + at + 0.2);
    }
  } catch { /* audio unavailable */ }
}

export function buzz(ms: number | number[]) {
  try { if ((navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive !== false) navigator.vibrate?.(ms); } catch { /* no haptics */ }
}
