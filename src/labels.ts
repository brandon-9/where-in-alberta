// City / town name labels for lake and highway questions (quiet context, never on place questions,
// where a name would give the answer away).
//
//  - Tier 1 (cities and the biggest towns) are candidates at every zoom; tier 2 towns join from 1.8×,
//    the same threshold at which their dots appear (data-zl in map.ts).
//  - Greedy collision avoidance in screen space: biggest places first, each label tries the side it
//    had last time, then right / left / above / below its dot, preferring sides that stay inside the
//    province, and is dropped if every side would touch another label or the dot of a bigger place
//    (a big city may cover a small town's dot; that town then goes unlabelled). Labels never overlap.
//  - Performance: placement runs 200 ms after a gesture or zoom transition ends (never while fingers
//    are down), never per frame. The SVG
//    group sits inside the zoomed map group with the inverse of the transform it was placed at, so
//    while a pan or pinch runs it simply rides along with the map (no JS per frame). If the zoom
//    drifts too far from the placed scale (text would look stretched) the group fades out until it
//    is placed again.
//  - pointer-events: none; drawn under the reveal group, pins and reveal labels.
import { geoPath, type GeoProjection } from 'd3-geo';
import type { FeatureCollection } from 'geojson';
import type { ZoomTransform } from 'd3-zoom';
import type { LonLat } from './types';

const SVGNS = 'http://www.w3.org/2000/svg';
export interface LabelPlace { name: string; at: LonLat; tier: number; pop: number }
/** Screen space another layer needs (reveal answer, its label, the pin): px box around a projected point. */
export interface Reserved { xy: [number, number]; box: [number, number, number, number] }

type Side = 'r' | 'l' | 'a' | 'b';
type Box = [number, number, number, number];
interface Item { p: LabelPlace; x: number; y: number; w: number; el: SVGTextElement; side: Side | null }

const TIER2_K = 1.8;               // tier-2 towns get labels (and dots) from this zoom
const SIZE: Record<number, number> = { 1: 11, 2: 10 };   // font px, must match .cl in styles.css
const DOT_R: Record<number, number> = { 1: 5.5, 2: 4.3 };   // the dot's on-screen outer radius incl. its cream halo (basemap.ts DOTS)
const GAP = 4;                     // minimum clear space between two labels
const SETTLE_MS = 200;
const STALE = [0.8, 1.25];         // zoom ratio range in which an already-placed group still looks right

export class CityLabels {
  private g: SVGGElement;
  private items: Item[];
  private measured = false;
  private on = false;
  private hidden = new Set<string>();
  private placedAt: ZoomTransform | null = null;
  private stale = false;
  private timer = 0;
  private view: { t: ZoomTransform; w: number; h: number } | null = null;
  private active = false; // a gesture or zoom transition is running: never place mid-gesture
  private land: Path2D | null = null;
  private reserved: Reserved[] = [];
  /** Screen boxes (px, map-host coordinates) to keep clear at placement time: HUD, zoom buttons. */
  avoid: (() => Box[]) | null = null;
  private hitCtx = document.createElement('canvas').getContext('2d');

  constructor(parent: SVGGElement, before: Node, places: LabelPlace[], private outline: FeatureCollection) {
    this.g = document.createElementNS(SVGNS, 'g') as SVGGElement;
    this.g.setAttribute('class', 'city-labels');
    this.g.setAttribute('aria-hidden', 'true');
    parent.insertBefore(this.g, before);
    const sorted = [...places].sort((a, b) => a.tier - b.tier || b.pop - a.pop);
    this.items = sorted.map((p) => {
      const el = document.createElementNS(SVGNS, 'text') as SVGTextElement;
      el.setAttribute('class', `cl t${p.tier}`);
      el.textContent = p.name;
      el.style.display = 'none';
      this.g.appendChild(el);
      return { p, x: 0, y: 0, w: 0, el, side: null };
    });
    // widths depend on the web font: measure again once it has loaded
    document.fonts?.ready.then(() => { this.measured = false; if (this.on) this.place(); });
  }

  /** Project every place with the map's (fitted) projection; call after each layout. */
  project(projection: GeoProjection) {
    for (const it of this.items) {
      const xy = projection(it.p.at);
      if (xy) { it.x = xy[0]; it.y = xy[1]; }
    }
    const d = geoPath(projection)(this.outline);
    this.land = d ? new Path2D(d) : null;
    this.placedAt = null;
  }

  /** Turn the labels on or off (CSS fade) and set names to leave out (e.g. a lake's namesake town). */
  show(on: boolean, hide: string[] = []) {
    const hideKey = [...hide].sort().join('|'), oldKey = [...this.hidden].sort().join('|');
    this.hidden = new Set(hide);
    const turnedOn = on && !this.on;
    if (on !== this.on) {
      this.on = on;
      this.g.classList.toggle('on', on);
    }
    if (on && (turnedOn || hideKey !== oldKey || !this.placedAt)) this.place();
  }

  /** Keep labels clear of these boxes (the reveal's answer, label, pin and connector); [] to release. */
  reserve(list: Reserved[]) {
    this.reserved = list;
    if (this.on) this.place();
  }

  /** d3-zoom start/end: hold placement while fingers are down (or a transition runs), place after. */
  gesture(on: boolean) {
    this.active = on;
    clearTimeout(this.timer);
    const p = this.placedAt, v = this.view;
    if (!on && this.on && v && !(p && p.k === v.t.k && p.x === v.t.x && p.y === v.t.y)) this.timer = window.setTimeout(() => this.place(), SETTLE_MS);
  }

  /** Called on every zoom frame by the map: only bookkeeping, plus one debounced placement. */
  follow(t: ZoomTransform, w: number, h: number) {
    this.view = { t, w, h };
    if (!this.on) return;
    const p = this.placedAt;
    const s = p ? t.k / p.k : 1;
    const stale = !!p && (s < STALE[0] || s > STALE[1]);
    if (stale !== this.stale) { this.stale = stale; this.g.classList.toggle('stale', stale); }
    if (p && p.k === t.k && p.x === t.x && p.y === t.y) return;
    clearTimeout(this.timer);
    if (!this.active) this.timer = window.setTimeout(() => this.place(), SETTLE_MS);
  }

  private measure() {
    for (const it of this.items) it.el.style.display = '';
    for (const it of this.items) it.w = it.el.getComputedTextLength() || it.p.name.length * SIZE[it.p.tier] * 0.55;
    this.measured = true;
  }

  /** Lay the labels out for the current view (collision avoidance at the exact settled scale). */
  private place() {
    clearTimeout(this.timer);
    if (!this.on || !this.view) return;
    const t0 = performance.now();
    const { t, w, h } = this.view;
    if (!this.measured) this.measure();
    const k = t.k;
    const mx = 40, my = 40; // dots just off-screen still count as obstacles; their labels are never shown
    const hit = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    const live = this.items.filter((it) => {
      if ((it.p.tier > 1 && k < TIER2_K) || this.hidden.has(it.p.name)) return false;
      const x = k * it.x + t.x, y = k * it.y + t.y;
      return x > -mx && x < w + mx && y > -my && y < h + my;
    });
    // town dots: a label never covers a bigger place's dot, and avoids smaller ones when it can
    const dots: Box[] = live.map((it) => {
      const x = k * it.x + t.x, y = k * it.y + t.y, r = DOT_R[it.p.tier];
      return [x - r, y - r, x + r, y + r];
    });
    const labels: Box[] = this.reserved.map(({ xy, box }) => {
      const x = k * xy[0] + t.x, y = k * xy[1] + t.y;
      return [x + box[0], y + box[1], x + box[2], y + box[3]] as Box;
    }).concat(this.avoid?.() ?? []);
    const shown = new Set<Item>();
    live.forEach((it, i) => {
      const x = k * it.x + t.x, y = k * it.y + t.y;
      const r = DOT_R[it.p.tier], fh = SIZE[it.p.tier], tw = it.w;
      const boxes: Record<Side, Box> = {
        r: [x + r + 2, y - fh / 2, x + r + 2 + tw, y + fh / 2],
        l: [x - r - 2 - tw, y - fh / 2, x - r - 2, y + fh / 2],
        a: [x - tw / 2, y - r - 1 - fh, x + tw / 2, y - r - 1],
        b: [x - tw / 2, y + r + 1, x + tw / 2, y + r + 1 + fh],
      };
      const order: Side[] = ['r', 'l', 'a', 'b'];
      if (it.side) order.sort((a, b) => (a === it.side ? -1 : b === it.side ? 1 : 0));
      if (labels.some((o) => hit(o, dots[i]))) return; // a bigger place's label already covers this dot
      const inside = (bx: Box) => !this.land || !this.hitCtx || [[bx[0], bx[1]], [bx[2], bx[1]], [bx[0], bx[3]], [bx[2], bx[3]]]
        .every(([sx, sy]) => this.hitCtx!.isPointInPath(this.land!, (sx - t.x) / k, (sy - t.y) / k));
      let side: Side | null = null, best = Infinity;
      for (const s of order) {
        const bx = boxes[s];
        const padded: Box = [bx[0] - GAP, bx[1] - GAP, bx[2] + GAP, bx[3] + GAP];
        if (labels.some((o) => hit(o, padded)) || dots.some((d, j) => j < i && hit(d, bx))) continue;
        // penalties: running off the province (over the dark surround) < hiding a smaller town's
        // dot < being cut off by the screen edge (a label with only cut-off sides is dropped)
        if (bx[0] < 2 || bx[2] > w - 2 || bx[1] < 0 || bx[3] > h) continue; // would be cut off
        const pen = (inside(bx) ? 0 : 1) + (dots.some((d, j) => j > i && hit(d, bx)) ? 2 : 0);
        if (pen < best) { best = pen; side = s; }
        if (pen === 0) break;
      }
      if (!side) return;
      const bx = boxes[side];
      labels.push(bx);
      shown.add(it);
      it.side = side;
      const anchor = side === 'r' ? 'start' : side === 'l' ? 'end' : 'middle';
      const tx = side === 'r' ? bx[0] : side === 'l' ? bx[2] : x;
      it.el.setAttribute('x', tx.toFixed(1));
      it.el.setAttribute('y', ((bx[1] + bx[3]) / 2 + fh * 0.35).toFixed(1));
      it.el.setAttribute('text-anchor', anchor);
    });
    for (const it of this.items) {
      const d = shown.has(it) ? '' : 'none';
      if (it.el.style.display !== d) it.el.style.display = d;
    }
    // text was laid out in screen px for transform t; cancel t inside the zoomed group
    this.g.setAttribute('transform', `translate(${-t.x / k} ${-t.y / k}) scale(${1 / k})`);
    this.placedAt = t;
    if (this.stale) { this.stale = false; this.g.classList.remove('stale'); }
    this.g.dataset.count = String(shown.size); // read by the QA / perf scripts
    this.g.dataset.placeMs = (performance.now() - t0).toFixed(1);
  }
}
