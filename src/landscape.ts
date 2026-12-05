// Illustrated landscape ("terrain") layer: the paper land, its cut-out shadow, soft tints per natural
// region and small hand-drawn-style marks (peaks, spruce, aspen, grass tufts, shield stipple). The
// Grassland is left unpainted (plain paper prairie).
// Data: Natural Regions and Subregions of Alberta (Natural Regions Committee 2006, OGL-Alberta).
//
// Performance design (pinch-zoom must stay smooth on phones):
//  - Everything is painted into ONE <canvas> under the SVG map, in screen space, once per settled view.
//  - While a gesture or transition runs, the canvas is only moved/scaled with a CSS transform
//    (compositor-only, no repaint, no per-frame path or pattern work).
//  - It is repainted once the view has been still for a moment (and at the end of every zoom), at the
//    device's pixel density, so textures are crisp again at any zoom; the canvas covers a margin around
//    the viewport so short pans don't expose its edge.
//  - Texture marks keep a constant on-screen size and are anchored to the map, so they don't slide.
import { geoPath, type GeoProjection } from 'd3-geo';
import type { ZoomTransform } from 'd3-zoom';
import type { FeatureCollection, Geometry } from 'geojson';

export type LandscapeClass = 'alpine' | 'montane' | 'foothills' | 'boreal' | 'parkland' | 'grassland' | 'shield';
export interface Region { cls: LandscapeClass; geometry: Geometry }

// Grassland is deliberately not drawn: the prairie stays the plain paper of the map (owner's call).
const ORDER: LandscapeClass[] = ['boreal', 'shield', 'parkland', 'foothills', 'montane', 'alpine'];
const PAPER = '#f8efdc', SHADOW = 'rgba(11, 36, 44, 0.85)';
const TINT: Record<LandscapeClass, string> = {
  boreal: '#e4e9cd', foothills: '#dce4c5', montane: '#e3e4d4', alpine: '#e8e5dd',
  parkland: '#efebd1', grassland: '#f6e7c0', shield: '#f0e4d9',
};
const TREE = 'rgba(132, 160, 112, 0.5)', GRASS = 'rgba(190, 152, 82, 0.5)', STONE = 'rgba(180, 150, 128, 0.55)';
const ROCK = 'rgba(140, 134, 128, 0.5)', ROCK_FILL = 'rgba(236, 232, 225, 0.9)', SNOW = 'rgba(255, 255, 255, 0.95)';

type Ctx = CanvasRenderingContext2D;
const spruce = (c: Ctx, x: number, y: number, s = 1) => {
  c.fillStyle = TREE; c.beginPath(); c.moveTo(x, y - 6 * s); c.lineTo(x + 2.4 * s, y); c.lineTo(x - 2.4 * s, y); c.closePath(); c.fill();
};
const aspen = (c: Ctx, x: number, y: number) => {
  c.fillStyle = TREE; c.beginPath(); c.arc(x, y - 2.2, 2, 0, Math.PI * 2); c.fill();
  c.strokeStyle = TREE; c.lineWidth = 0.8; c.beginPath(); c.moveTo(x, y - 0.4); c.lineTo(x, y + 1.4); c.stroke();
};
const tuft = (c: Ctx, x: number, y: number) => {
  c.strokeStyle = GRASS; c.lineWidth = 0.8; c.lineCap = 'round'; c.beginPath();
  c.moveTo(x - 1.6, y); c.lineTo(x - 1.1, y - 2.6); c.moveTo(x, y); c.lineTo(x, y - 3.2); c.moveTo(x + 1.6, y); c.lineTo(x + 1.1, y - 2.6);
  c.stroke();
};
const peak = (c: Ctx, x: number, y: number, w: number, h: number) => {
  c.beginPath(); c.moveTo(x - w, y); c.lineTo(x, y - h); c.lineTo(x + w, y);
  c.fillStyle = ROCK_FILL; c.fill(); c.strokeStyle = ROCK; c.lineWidth = 0.9; c.lineJoin = 'round'; c.stroke();
  c.beginPath(); c.moveTo(x - w * 0.32, y - h * 0.68); c.lineTo(x, y - h); c.lineTo(x + w * 0.32, y - h * 0.68);
  c.lineTo(x + w * 0.1, y - h * 0.74); c.lineTo(x - w * 0.06, y - h * 0.64); c.closePath(); c.fillStyle = SNOW; c.fill();
};
const stone = (c: Ctx, x: number, y: number, r = 0.9) => { c.fillStyle = STONE; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };

// Marks are scattered irregularly inside each tile so the repeat doesn't read as a grid.
const TILES: Record<LandscapeClass, { w: number; h: number; draw: (c: Ctx) => void }> = {
  boreal: { w: 58, h: 50, draw: (c) => { spruce(c, 7, 13); spruce(c, 34, 10, 0.85); spruce(c, 50, 28); spruce(c, 19, 36, 0.9); spruce(c, 41, 47, 0.8); } },
  foothills: { w: 48, h: 42, draw: (c) => { spruce(c, 6, 10); spruce(c, 11, 12, 0.8); spruce(c, 30, 9, 0.9); spruce(c, 40, 26); spruce(c, 17, 31, 0.9); spruce(c, 23, 33, 0.75); spruce(c, 44, 41, 0.8); } },
  montane: { w: 66, h: 56, draw: (c) => { spruce(c, 9, 17); spruce(c, 14, 19, 0.8); spruce(c, 52, 46, 0.9); peak(c, 43, 21, 7, 8); peak(c, 20, 48, 5, 6); } },
  alpine: { w: 64, h: 54, draw: (c) => { peak(c, 15, 22, 9, 12); peak(c, 25, 23, 6, 8); peak(c, 49, 47, 8, 11); peak(c, 8, 51, 5, 6); } },
  parkland: { w: 58, h: 50, draw: (c) => { aspen(c, 8, 14); aspen(c, 12, 16); aspen(c, 41, 38); tuft(c, 39, 12); tuft(c, 12, 41); } },
  grassland: { w: 72, h: 58, draw: (c) => { tuft(c, 9, 12); tuft(c, 45, 8); tuft(c, 26, 31); tuft(c, 61, 37); tuft(c, 13, 52); } },
  shield: { w: 38, h: 34, draw: (c) => { stone(c, 5, 6); stone(c, 22, 4, 0.7); stone(c, 32, 16); stone(c, 12, 20, 1.1); stone(c, 26, 28, 0.7); stone(c, 4, 30, 0.8); } },
};

const MARGIN = 0.2;       // fraction of the viewport painted beyond each edge
const MAX_DPR = 2;        // soft background: 2× is crisp enough and keeps repaints cheap
const MAX_PIXELS = 4e6;   // cap the backing store (iOS canvas memory limits)

export class Terrain {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private patterns = new Map<string, CanvasPattern>();
  private painted: { k: number; x: number; y: number; w: number; h: number } | null = null;
  private timer = 0;

  constructor(host: HTMLElement, private outline: FeatureCollection, private regions: Region[]) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'terrain';
    this.canvas.setAttribute('aria-hidden', 'true');
    host.prepend(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
  }

  private pattern(cls: LandscapeClass, dpr: number): CanvasPattern {
    const key = `${cls}@${dpr}`;
    let p = this.patterns.get(key);
    if (!p) {
      const t = TILES[cls], tile = document.createElement('canvas');
      tile.width = Math.round(t.w * dpr); tile.height = Math.round(t.h * dpr);
      const c = tile.getContext('2d')!;
      c.fillStyle = TINT[cls]; c.fillRect(0, 0, tile.width, tile.height); // tint baked in: one fill per region
      c.scale(tile.width / t.w, tile.height / t.h);
      t.draw(c);
      p = this.ctx.createPattern(tile, 'repeat')!;
      this.patterns.set(key, p);
    }
    return p;
  }

  /** Keep the last painted bitmap aligned with the current view (CSS transform only), and schedule a repaint. */
  follow(t: ZoomTransform, projection: GeoProjection, w: number, h: number, settleMs = 220) {
    const p = this.painted;
    clearTimeout(this.timer);
    if (!p || p.w !== w || p.h !== h) { this.timer = window.setTimeout(() => this.paint(t, projection, w, h), 0); return; }
    const s = t.k / p.k;
    const mx = w * MARGIN, my = h * MARGIN;
    const dx = t.x - s * p.x, dy = t.y - s * p.y; // where the painted view's origin now sits on screen
    this.canvas.style.transform = `translate(${dx - s * mx}px, ${dy - s * my}px) scale(${s})`;
    // Repaint (once the view is still) only if the bitmap is visibly stretched or an edge could show.
    const covers = dx - s * mx <= 0 && dy - s * my <= 0 && dx + s * (w + mx) >= w && dy + s * (h + my) >= h;
    if (covers && s > 0.92 && s < 1.12) return;
    this.timer = window.setTimeout(() => this.paint(t, projection, w, h), settleMs);
  }

  /** Paint the terrain for transform t into the canvas (viewport + margin), at device pixel density. */
  paint(t: ZoomTransform, projection: GeoProjection, w: number, h: number) {
    clearTimeout(this.timer);
    const t0 = performance.now();
    const mx = w * MARGIN, my = h * MARGIN, cw = w + 2 * mx, ch = h + 2 * my;
    let dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    if (cw * ch * dpr * dpr > MAX_PIXELS) dpr = Math.sqrt(MAX_PIXELS / (cw * ch));
    const bw = Math.round(cw * dpr), bh = Math.round(ch * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) { this.canvas.width = bw; this.canvas.height = bh; }
    this.canvas.style.width = `${cw}px`;
    this.canvas.style.height = `${ch}px`;
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, bw, bh);
    const toScreen = (ox: number, oy: number) => c.setTransform(dpr * t.k, 0, 0, dpr * t.k, dpr * (t.x + mx + ox), dpr * (t.y + my + oy));
    const path = geoPath(projection, c);

    // hard "paper cut-out" shadow (constant on-screen offset), then the paper
    toScreen(5, 7); c.beginPath(); path(this.outline); c.fillStyle = SHADOW; c.fill();
    toScreen(0, 0); c.beginPath(); path(this.outline); c.fillStyle = PAPER; c.fill();
    c.save(); c.clip();
    const inv = new DOMMatrix([1 / (dpr * t.k), 0, 0, 1 / (dpr * t.k), 0, 0]); // pattern pixels = device pixels, anchored to the map
    for (const cls of ORDER) {
      const geoms = this.regions.filter((r) => r.cls === cls);
      if (!geoms.length) continue;
      c.beginPath();
      for (const r of geoms) path(r.geometry);
      const pat = this.pattern(cls, dpr);
      pat.setTransform(inv);
      c.fillStyle = pat; c.fill();
    }
    c.restore();
    this.painted = { k: t.k, x: t.x, y: t.y, w, h };
    this.canvas.style.transform = `translate(${-mx}px, ${-my}px)`;
    this.canvas.dataset.paintMs = (performance.now() - t0).toFixed(1); // read by the perf check
  }
}
