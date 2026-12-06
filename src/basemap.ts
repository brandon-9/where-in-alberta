// The static base map, painted into ONE <canvas> under the SVG (perf review item 34, step 4):
// the paper and its cut-out shadow, the natural-region landscape, graticule, DLS meridians, lakes,
// roads, the cities' and towns' footprints and arterials, town dots, the zone overlay and the province edge.
//
// Why: the vector base map was ~24k path vertices that the browser re-rasterised on every pinch or
// pan frame (and re-laid-out in WebKit, because of non-scaling strokes). Now:
//  - Geometry is projected once per layout() and cached as Path2D; a repaint is only
//    setTransform + fill/stroke (no reprojection). Stroke widths and dashes are divided by the
//    zoom factor, so lines keep their on-screen width without vector-effect.
//  - While a gesture or a zoom transition runs, the canvas is only moved and scaled with a CSS
//    transform (compositor work, nothing repainted). It is repainted once the gesture ends, or
//    mid-gesture only if the bitmap would be stretched past 0.67–1.5× or an edge would show.
//  - Paints run in requestAnimationFrame, never synchronously in layout() or an input handler, and
//    the settle repaint never fires while fingers are still down (d3-zoom start/end).
//  - The canvas covers a 20% margin around the viewport so short pans don't expose its edge, and
//    its backing store is capped (iOS canvas memory limits).
// Game marks (pins, answer highlight, trail, connector) and the city labels stay in SVG/DOM above it.
import { geoGraticule, geoPath, type GeoProjection } from 'd3-geo';
import type { ZoomTransform } from 'd3-zoom';
import type { FeatureCollection, Geometry } from 'geojson';
import type { LonLat } from './types';
import type { Landscape } from './landscape';

type Layer = 'graticule' | 'meridians' | 'urban1' | 'urban2' | 'artMajor' | 'artT1' | 'artT2' | 'lakes' | 'roadMinor' | 'roadCore' | 'zoneDim' | 'zoneEdge';
interface Stroke { color: string; w: number; dash?: number[]; cap?: CanvasLineCap }

const PAPER = '#f8efdc', SHADOW = 'rgba(11, 36, 44, 0.85)', EDGE = '#10262e';
// Colours are the old SVG styles with their element opacity folded into the colour (same look).
const GRATICULE: Stroke = { color: '#d9c79d', w: 0.8, dash: [1, 5], cap: 'round' };
const MERIDIAN: Stroke = { color: '#cdb684', w: 1.2, dash: [6, 6] };
const LAKE_FILL = 'rgba(169, 207, 230, 0.75)', LAKE_LINE: Stroke = { color: 'rgba(141, 187, 216, 0.75)', w: 0.6 };
// Roads: one Path2D per class, so overlapping routes don't draw darker (one stroke = one coverage mask).
const ROAD_CORE: Stroke = { color: 'rgba(185, 154, 107, 0.5)', w: 1.2, cap: 'round' };
const ROAD_CORE_ZOOMED: Stroke = { color: 'rgba(185, 154, 107, 0.42)', w: 1.4, cap: 'round' };
const ROAD_MINOR: Stroke = { color: 'rgba(201, 178, 138, 0.32)', w: 0.8, cap: 'round' }; // only from 1.8×
// Cities and towns (item 37): built-up footprint as a soft warm "town block" tint over the landscape
// (it hides the tree marks inside the town), and their arterial roads, thinner and quieter than the
// highway network and only inside the footprints (clipped at build time). Footprints appear with
// their tier's dots (tier 1 always, tier 2 from 1.8×). Arterials appear once a place is a few dozen
// px across: from 3× in the ten major cities, from 8× in the other tier-1 places and from 16× in
// the tier-2 towns (paint levels 4 and 5, beyond map.ts's zl 0–3, so crossing them repaints).
// Each is one cached Path2D: no per-frame work.
const URBAN_FILL = 'rgba(226, 196, 172, 0.9)', URBAN_EDGE: Stroke = { color: 'rgba(170, 124, 96, 0.5)', w: 0.8 };
const ARTERIAL: Stroke = { color: 'rgba(160, 116, 88, 0.45)', w: 0.7, cap: 'round' };
const DETAIL_K = [8, 16]; // zoom factors of paint levels 4 and 5
// The urban layers are split into grid cells (Path2D + bounds each, built once per layout), and a
// repaint fills / strokes only the cells that overlap the canvas: zoomed in on one town, the other
// 127 towns' outlines and streets are not rasterised at all (that cost shows on a software canvas).
type CellLayer = 'urban1' | 'urban2' | 'artMajor' | 'artT1' | 'artT2';
const CELL_LAYERS: readonly Layer[] = ['urban1', 'urban2', 'artMajor', 'artT1', 'artT2'];
const CELL = 24; // map units (≈ px at 1×, ~40 km)
// Each cell also has coarser copies (points closer than COARSE_PX on screen at that zoom merged),
// used below the zoom they were made for: Calgary's outline is thousands of vertices but only ~25 px
// wide at 1×, and on a software canvas every vertex costs raster time.
interface Cell { lods: { belowK: number; p: Path2D }[]; p: Path2D; x0: number; y0: number; x1: number; y1: number }
const COARSE_PX = 1.5;
const LODS: Record<CellLayer, number[]> = { urban1: [3, 8], urban2: [3, 8], artMajor: [8], artT1: [16], artT2: [] };
const ZONE_DIM = 'rgba(159, 180, 180, 0.55)';
const ZONE_EDGE: Stroke = { color: 'rgba(16, 38, 46, 0.7)', w: 2, dash: [2, 5], cap: 'round' };
// Town dots (item 37): a dark teal-ink core inside a cream halo, so settlements read apart from the
// terrain marks (green trees, grey peaks, brown stipple) on forest, mountains and plain prairie alike.
// Cities (tier 1) are the biggest and get a donut: an ink ring around a cream centre.
// Zoom levels as map.ts zl(): 1 = 1.8×, 2 = 3×, 3 = 5×. Smallest tier first so the biggest places
// sit on top. Every dot of a tier is identical. r: core radius px, halo: cream ring px outside it,
// hole: cream centre radius (cities only), a: ink alpha. labels.ts DOT_R must cover r + halo.
interface DotStyle { tier: number; minZl: number; r: number; halo: number; hole: number; a: number }
const DOTS: DotStyle[] = [
  { tier: 4, minZl: 3, r: 1.7, halo: 1, hole: 0, a: 0.7 },
  { tier: 3, minZl: 2, r: 2.1, halo: 1.1, hole: 0, a: 0.78 },
  { tier: 2, minZl: 1, r: 3, halo: 1.3, hole: 0, a: 0.9 },
  { tier: 1, minZl: 0, r: 4, halo: 1.5, hole: 1.5, a: 1 },
];
const DOT_INK = '22, 63, 75', DOT_HALO = 'rgba(252, 246, 232, 0.95)';

const MARGIN = 0.2;       // fraction of the viewport painted beyond each edge
const MAX_DPR = 3;
const MAX_PIXELS = 4e6;   // backing-store cap (iOS canvas memory)
const SETTLE_MS = 90;     // after a gesture / transition ends

export class BaseMap {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private geoms = new Map<Layer, Geometry | object>();
  private paths = new Map<Layer, Path2D>();
  private cells = new Map<CellLayer, Cell[]>();
  private outlineP: Path2D | null = null;
  private dotSets: { tier: number; pts: LonLat[]; xy: [number, number][] }[] = [];
  private landscape: Landscape | null = null;
  private view: { t: ZoomTransform; w: number; h: number; zl: number } | null = null;
  private painted: { k: number; x: number; y: number; w: number; h: number; zl: number } | null = null;
  private active = false;
  private timer = 0;
  private raf = 0;

  constructor(host: HTMLElement, private projection: GeoProjection, private outline: FeatureCollection) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'basemap';
    this.canvas.setAttribute('aria-hidden', 'true');
    host.prepend(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.geoms.set('graticule', geoGraticule().extent([[-121, 48], [-109, 61]]).step([1, 1])());
    // Dominion Land Survey meridians W5 (114°W) and W6 (118°W); W4 (110°W) is the Saskatchewan border.
    this.geoms.set('meridians', { type: 'MultiLineString', coordinates: [-114, -118].map((lon) => Array.from({ length: 23 }, (_, i) => [lon, 48.5 + i * 0.55])) });
  }

  // ------------------------------------------------------------------ content
  setLandscape(l: Landscape) { this.landscape = l; l.project(this.projection); this.request(); }
  setLayer(layer: Layer, geom: Geometry | object | null) {
    if (geom) this.geoms.set(layer, geom); else this.geoms.delete(layer);
    this.projectLayer(layer);
    this.request();
  }
  setDots(byTier: Map<number, LonLat[]>) {
    this.dotSets = [...byTier].map(([tier, pts]) => ({ tier, pts, xy: [] }));
    this.projectDots();
    this.request();
  }

  /** Re-project everything: only when the map's fit changes (layout). */
  project() {
    this.outlineP = new Path2D(geoPath(this.projection)(this.outline) || '');
    for (const layer of this.geoms.keys()) this.projectLayer(layer);
    this.projectDots();
    this.landscape?.project(this.projection);
    this.painted = null;
    this.request();
  }
  private projectLayer(layer: Layer) {
    const g = this.geoms.get(layer);
    if (CELL_LAYERS.includes(layer)) {
      this.cells.delete(layer as CellLayer);
      if (!g) return;
      // geometry is small-scale (towns), so points are projected directly (no resampling needed)
      const geo = g as { type: string; coordinates: number[][][] | number[][][][] };
      const rings = (part: number[][][] | number[][]) => (geo.type === 'MultiPolygon' ? (part as number[][][]) : [part as number[][]]);
      const closed = geo.type === 'MultiPolygon', lods = LODS[layer as CellLayer];
      const byCell = new Map<string, { full: string[]; coarse: string[][]; x0: number; y0: number; x1: number; y1: number }>();
      const d = (q: number[][]) => 'M' + q.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join('L') + (closed ? 'Z' : '');
      for (const part of geo.coordinates) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const full: string[] = [], coarse: string[][] = lods.map(() => []);
        for (const ring of rings(part)) {
          const pts = ring.map((p) => this.projection(p as LonLat)!).filter(Boolean);
          if (pts.length < 2) continue;
          for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          full.push(d(pts));
          lods.forEach((kc, li) => {
            const tol = COARSE_PX / kc, kept = [pts[0]];
            for (let i = 1; i < pts.length - 1; i++) {
              const [lx, ly] = kept[kept.length - 1];
              if (Math.abs(pts[i][0] - lx) + Math.abs(pts[i][1] - ly) >= tol) kept.push(pts[i]);
            }
            kept.push(pts[pts.length - 1]);
            coarse[li].push(d(closed && kept.length < 4 ? pts : kept));
          });
        }
        if (!full.length) continue;
        const key = `${Math.floor((x0 + x1) / 2 / CELL)},${Math.floor((y0 + y1) / 2 / CELL)}`;
        const c = byCell.get(key);
        if (!c) byCell.set(key, { full, coarse, x0, y0, x1, y1 });
        else { c.full.push(...full); coarse.forEach((cs, li) => c.coarse[li].push(...cs)); c.x0 = Math.min(c.x0, x0); c.y0 = Math.min(c.y0, y0); c.x1 = Math.max(c.x1, x1); c.y1 = Math.max(c.y1, y1); }
      }
      this.cells.set(layer as CellLayer, [...byCell.values()].map((c) => ({
        p: new Path2D(c.full.join('')), lods: lods.map((belowK, li) => ({ belowK, p: new Path2D(c.coarse[li].join('')) })), x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1,
      })));
      return;
    }
    if (g) this.paths.set(layer, new Path2D(geoPath(this.projection)(g as never) || ''));
    else this.paths.delete(layer);
  }
  private projectDots() {
    for (const s of this.dotSets) {
      s.xy = [];
      for (const p of s.pts) { const q = this.projection(p); if (q) s.xy.push([q[0], q[1]]); }
    }
  }

  // ------------------------------------------------------------------ following the view
  /** d3-zoom start/end (gestures and transitions): no settle repaint while active. */
  gesture(on: boolean) {
    this.active = on;
    clearTimeout(this.timer);
    if (!on && !this.fresh()) this.timer = window.setTimeout(() => this.request(), SETTLE_MS);
  }

  /** Called on every zoom frame: moves the last painting with a CSS transform; repaints only when needed. */
  follow(t: ZoomTransform, w: number, h: number, zl: number) {
    this.view = { t, w, h, zl: t.k >= DETAIL_K[1] ? 5 : t.k >= DETAIL_K[0] ? 4 : zl };
    const p = this.painted;
    if (!p || p.w !== w || p.h !== h) { this.request(); return; }
    const s = t.k / p.k, mx = w * MARGIN, my = h * MARGIN;
    const dx = t.x - s * p.x, dy = t.y - s * p.y; // where the painted view's origin now sits on screen
    this.canvas.style.transform = `translate(${dx - s * mx}px, ${dy - s * my}px) scale(${s})`;
    if (this.active) {
      // mid-gesture: repaint only if the bitmap would look broken (edge showing, or badly stretched)
      const covers = dx - s * mx <= 0 && dy - s * my <= 0 && dx + s * (w + mx) >= w && dy + s * (h + my) >= h;
      if (!covers || s > 1.5 || s < 0.67) this.request();
      return;
    }
    clearTimeout(this.timer);
    if (!this.fresh()) this.timer = window.setTimeout(() => this.request(), SETTLE_MS);
  }

  /** Is the current bitmap a faithful picture of the current view? */
  private fresh(): boolean {
    const p = this.painted, v = this.view;
    if (!p || !v || p.w !== v.w || p.h !== v.h || p.zl !== v.zl) return false;
    const s = v.t.k / p.k, mx = v.w * MARGIN, my = v.h * MARGIN;
    const dx = v.t.x - s * p.x, dy = v.t.y - s * p.y;
    const covers = dx - s * mx <= 0 && dy - s * my <= 0 && dx + s * (v.w + mx) >= v.w && dy + s * (v.h + my) >= v.h;
    return covers && s > 0.92 && s < 1.12;
  }

  /** Paint on the next animation frame (coalesced). */
  request() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); });
  }

  // ------------------------------------------------------------------ painting
  private paint() {
    clearTimeout(this.timer);
    const v = this.view;
    if (!v || !v.w || !v.h || !this.outlineP) return;
    const { t, w, h, zl } = v;
    const t0 = performance.now();
    const mx = w * MARGIN, my = h * MARGIN, cw = w + 2 * mx, ch = h + 2 * my;
    let dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    if (cw * ch * dpr * dpr > MAX_PIXELS) dpr = Math.sqrt(MAX_PIXELS / (cw * ch));
    const bw = Math.round(cw * dpr), bh = Math.round(ch * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) { this.canvas.width = bw; this.canvas.height = bh; }
    this.canvas.style.width = `${cw}px`;
    this.canvas.style.height = `${ch}px`;
    const c = this.ctx, k = t.k;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, bw, bh);
    // map coordinates → device pixels (ox/oy: a constant on-screen offset)
    const toMap = (ox = 0, oy = 0) => c.setTransform(dpr * k, 0, 0, dpr * k, dpr * (t.x + mx + ox), dpr * (t.y + my + oy));
    const stroke = (p: Path2D | undefined, st: Stroke) => {
      if (!p) return;
      c.strokeStyle = st.color; c.lineWidth = st.w / k; c.lineCap = st.cap ?? 'butt';
      c.setLineDash((st.dash ?? []).map((x) => x / k));
      c.stroke(p);
    };
    c.lineJoin = 'round';

    // hard "paper cut-out" shadow (constant on-screen offset), then the paper
    toMap(5, 7); c.fillStyle = SHADOW; c.fill(this.outlineP);
    toMap(); c.fillStyle = PAPER; c.fill(this.outlineP);
    c.save();
    c.clip(this.outlineP);
    this.landscape?.paint(c, dpr, k);
    stroke(this.paths.get('graticule'), GRATICULE);
    stroke(this.paths.get('meridians'), MERIDIAN);
    // the canvas's extent in map units, for the urban cells
    const vx0 = (-mx - t.x) / k, vy0 = (-my - t.y) / k, vx1 = (w + mx - t.x) / k, vy1 = (h + my - t.y) / k;
    const visible = (layer: CellLayer) => (this.cells.get(layer) ?? []).filter((q) => q.x1 >= vx0 && q.x0 <= vx1 && q.y1 >= vy0 && q.y0 <= vy1)
      .map((q) => q.lods.find((l) => k < l.belowK)?.p ?? q.p);
    for (const [layer, min] of [['urban1', 0], ['urban2', 1]] as const) {
      if (zl < min) continue;
      for (const p of visible(layer)) { c.fillStyle = URBAN_FILL; c.fill(p); stroke(p, URBAN_EDGE); }
    }
    const lakes = this.paths.get('lakes');
    if (lakes) { c.fillStyle = LAKE_FILL; c.fill(lakes); stroke(lakes, LAKE_LINE); }
    for (const [layer, min] of [['artMajor', 2], ['artT1', 4], ['artT2', 5]] as const) {
      if (zl >= min) for (const p of visible(layer)) stroke(p, ARTERIAL);
    }
    if (zl >= 1) stroke(this.paths.get('roadMinor'), ROAD_MINOR);
    stroke(this.paths.get('roadCore'), zl >= 1 ? ROAD_CORE_ZOOMED : ROAD_CORE);
    // town dots: constant screen size, drawn in screen space, skipping those outside the canvas.
    // Per tier: one fill for all halos, one for all ink cores, one for all city centres.
    c.setTransform(dpr, 0, 0, dpr, dpr * mx, dpr * my);
    for (const d of DOTS) {
      const set = this.dotSets.find((s) => s.tier === d.tier);
      if (!set || zl < d.minZl) continue;
      const pts: [number, number][] = [];
      for (const [x, y] of set.xy) {
        const sx = k * x + t.x, sy = k * y + t.y;
        if (sx < -mx || sy < -my || sx > w + mx || sy > h + my) continue;
        pts.push([sx, sy]);
      }
      const discs = (r: number, style: string) => {
        c.fillStyle = style;
        c.beginPath();
        for (const [sx, sy] of pts) { c.moveTo(sx + r, sy); c.arc(sx, sy, r, 0, Math.PI * 2); }
        c.fill();
      };
      discs(d.r + d.halo, DOT_HALO);
      discs(d.r, `rgba(${DOT_INK}, ${d.a})`);
      if (d.hole) discs(d.hole, DOT_HALO);
    }
    toMap();
    const dim = this.paths.get('zoneDim');
    if (dim) { c.fillStyle = ZONE_DIM; c.fill(dim); }
    stroke(this.paths.get('zoneEdge'), ZONE_EDGE);
    c.restore();
    toMap();
    stroke(this.outlineP, { color: EDGE, w: 2.5 });
    c.setLineDash([]);

    this.painted = { k, x: t.x, y: t.y, w, h, zl };
    this.canvas.style.transform = `translate(${-mx}px, ${-my}px)`;
    this.canvas.dataset.paintMs = (performance.now() - t0).toFixed(1); // read by the perf checks
  }
}
