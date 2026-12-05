import { geoPath, geoTransverseMercator, geoGraticule, type GeoProjection, type GeoPath } from 'd3-geo';
import { select, pointer, type Selection } from 'd3-selection';
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import 'd3-transition';
import type { FeatureCollection, Geometry } from 'geojson';
import type { LonLat, Question, Result, Zone } from './types';
import { bboxOf } from './geo';
import { shieldSVG } from './ui';

const SVGNS = 'http://www.w3.org/2000/svg';
type Insets = { top: number; bottom: number; left: number; right: number };

interface Marker { el: HTMLElement; at: LonLat }

export class MapView {
  readonly host: HTMLElement;
  private svg: Selection<SVGSVGElement, unknown, null, undefined>;
  private zoomed: SVGGElement;
  private overlaySvg: SVGGElement;
  private htmlLayer: HTMLDivElement;
  private projection: GeoProjection;
  private path: GeoPath;
  private zoomer: ZoomBehavior<SVGSVGElement, unknown>;
  private t: ZoomTransform = zoomIdentity;
  private geoEls: { el: SVGPathElement; geom: Geometry | object }[] = [];
  private shadow!: SVGPathElement;
  private markers: Marker[] = [];
  private trailMarkers: Marker[] = [];
  private guessMarker: Marker | null = null;
  private connector: { el: SVGLineElement; a: LonLat; b: LonLat } | null = null;
  private outline: FeatureCollection;
  private insets: Insets = { top: 80, bottom: 200, left: 0, right: 0 };
  private tapHandler: ((p: LonLat) => void) | null = null;
  tapEnabled = false;
  private revealGroup: SVGGElement;
  private trailGroup: SVGGElement;
  private zoneGroup!: SVGGElement;
  private zone: Zone | null = null;

  constructor(host: HTMLElement, outline: FeatureCollection) {
    this.host = host;
    this.outline = outline;
    this.projection = geoTransverseMercator().rotate([115, 0]); // Alberta 10TM central meridian
    this.path = geoPath(this.projection);

    const svgEl = document.createElementNS(SVGNS, 'svg');
    svgEl.classList.add('map-svg');
    svgEl.setAttribute('role', 'application');
    svgEl.setAttribute('aria-label', 'Blank map of Alberta. Tap to drop a pin.');
    host.appendChild(svgEl);
    this.svg = select(svgEl);

    const defs = document.createElementNS(SVGNS, 'defs');
    defs.innerHTML = `<clipPath id="ab-clip"><path class="clip-path"/></clipPath>
      <pattern id="lake-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
        <rect width="6" height="6" fill="var(--lake)"/><line x1="0" y1="0" x2="0" y2="6" stroke="var(--lake-dark)" stroke-width="2" opacity=".35"/>
      </pattern>`;
    svgEl.appendChild(defs);

    this.zoomed = document.createElementNS(SVGNS, 'g');
    svgEl.appendChild(this.zoomed);
    this.overlaySvg = document.createElementNS(SVGNS, 'g');
    this.overlaySvg.classList.add('overlay');
    svgEl.appendChild(this.overlaySvg);

    this.htmlLayer = document.createElement('div');
    this.htmlLayer.className = 'map-html';
    host.appendChild(this.htmlLayer);

    // base layers
    this.shadow = this.addPath(this.zoomed, outline, 'ab-shadow');
    this.addPath(this.zoomed, outline, 'ab-land');
    const clipG = document.createElementNS(SVGNS, 'g');
    clipG.setAttribute('clip-path', 'url(#ab-clip)');
    this.zoomed.appendChild(clipG);
    this.addPath(clipG, geoGraticule().extent([[-121, 48], [-109, 61]]).step([1, 1])(), 'graticule');
    // Dominion Land Survey meridians W5 (114°W) and W6 (118°W); W4 (110°W) is the Saskatchewan border.
    for (const lon of [-114, -118]) {
      this.addPath(clipG, { type: 'LineString', coordinates: Array.from({ length: 23 }, (_, i) => [lon, 48.5 + i * 0.55]) }, 'meridian');
    }
    this.zoneGroup = document.createElementNS(SVGNS, 'g');
    this.zoneGroup.classList.add('zones');
    clipG.appendChild(this.zoneGroup);
    this.trailGroup = document.createElementNS(SVGNS, 'g');
    this.trailGroup.classList.add('trail');
    this.zoomed.appendChild(this.trailGroup);
    this.addPath(this.zoomed, outline, 'ab-edge');
    this.revealGroup = document.createElementNS(SVGNS, 'g');
    this.zoomed.appendChild(this.revealGroup);
    (defs.querySelector('.clip-path') as SVGPathElement).dataset.clip = '1';
    this.geoEls.push({ el: defs.querySelector('.clip-path') as SVGPathElement, geom: outline });

    this.zoomer = zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 40])
      .clickDistance(8)
      .tapDistance(12)
      .on('zoom', (e) => {
        this.t = e.transform;
        this.applyTransform();
      });
    this.svg.call(this.zoomer).on('dblclick.zoom', null);
    this.svg.on('click', (e: MouseEvent) => {
      if (!this.tapEnabled || !this.tapHandler) return;
      const [x, y] = pointer(e, svgEl);
      const p = this.projection.invert!(this.t.invert([x, y]));
      if (p) this.tapHandler(p as LonLat);
    });

    new ResizeObserver(() => this.layout()).observe(host);
    this.layout();
  }

  private addPath(parent: SVGElement, geom: Geometry | object, cls: string): SVGPathElement {
    const el = document.createElementNS(SVGNS, 'path');
    el.setAttribute('class', cls);
    el.setAttribute('vector-effect', 'non-scaling-stroke');
    parent.appendChild(el);
    this.geoEls.push({ el, geom });
    el.setAttribute('d', this.path(geom as never) || '');
    return el;
  }

  onTap(fn: (p: LonLat) => void) { this.tapHandler = fn; }

  setInsets(i: Partial<Insets>) { this.insets = { ...this.insets, ...i }; }

  /** Fit the projection to the host box (excluding the top bar); called on resize. */
  layout() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.svg.attr('viewBox', `0 0 ${w} ${h}`).attr('width', w).attr('height', h);
    const pad = 18;
    const { top, bottom, left, right } = this.insets;
    this.projection.fitExtent([[pad + left, top + pad], [w - pad - right, Math.max(top + 120, h - bottom - pad)]], this.outline);
    for (const { el, geom } of this.geoEls) el.setAttribute('d', this.path(geom as never) || '');
    this.zoomer.translateExtent([[-w * 0.5, -h * 0.5], [w * 1.5, h * 1.5]]).extent([[0, 0], [w, h]]);
    this.applyTransform();
  }

  private screen(p: LonLat): [number, number] {
    const xy = this.projection(p)!;
    return this.t.apply(xy);
  }

  private applyTransform() {
    this.zoomed.setAttribute('transform', this.t.toString());
    // hard "paper cut-out" shadow keeps a constant on-screen offset at any zoom
    this.shadow.setAttribute('transform', `translate(${5 / this.t.k},${7 / this.t.k})`);
    const place = (m: Marker) => {
      const [x, y] = this.screen(m.at);
      m.el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    };
    this.markers.forEach(place);
    this.trailMarkers.forEach(place);
    if (this.guessMarker) place(this.guessMarker);
    if (this.connector) {
      const [x1, y1] = this.screen(this.connector.a), [x2, y2] = this.screen(this.connector.b);
      const l = this.connector.el;
      l.setAttribute('x1', String(x1)); l.setAttribute('y1', String(y1));
      l.setAttribute('x2', String(x2)); l.setAttribute('y2', String(y2));
    }
    this.host.style.setProperty('--zoom', String(this.t.k));
  }

  // ---------------------------------------------------------------- markers
  private addMarker(at: LonLat, html: string, cls: string): Marker {
    const el = document.createElement('div');
    el.className = `marker ${cls}`;
    el.innerHTML = html;
    this.htmlLayer.appendChild(el);
    const m = { el, at };
    this.markers.push(m);
    this.applyTransform();
    return m;
  }

  setGuess(p: LonLat | null) {
    if (!p) {
      this.guessMarker?.el.remove();
      this.guessMarker = null;
      return;
    }
    if (!this.guessMarker) {
      const el = document.createElement('div');
      el.className = 'marker guess-pin';
      el.innerHTML = `<div class="pin-body">${PIN_SVG}</div><div class="pin-shadow"></div>`;
      this.htmlLayer.appendChild(el);
      this.guessMarker = { el, at: p };
    } else {
      this.guessMarker.at = p;
      // replay the drop animation on move
      const b = this.guessMarker.el;
      b.classList.remove('drop');
      void b.offsetWidth;
    }
    this.guessMarker.el.classList.add('drop');
    this.applyTransform();
  }

  /** Menu "attract mode": a little pin pops up at a real place, then fades. */
  flash(at: LonLat, label: string) {
    const m = this.addMarker(at, `<div class="flash-pin">${PIN_SVG}</div><div class="flash-label">${label}</div>`, 'flash');
    setTimeout(() => {
      m.el.classList.add('out');
      setTimeout(() => { m.el.remove(); this.markers = this.markers.filter((x) => x !== m); }, 500);
    }, 2200);
  }

  get guess(): LonLat | null { return this.guessMarker?.at ?? null; }

  // ---------------------------------------------------------------- view
  fitBounds(b: [number, number, number, number], opts: { duration?: number; maxK?: number; insets?: Partial<Insets> } = {}) {
    const ins = { ...this.insets, ...(opts.insets || {}) };
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const pts: LonLat[] = [];
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) pts.push([b[0] + ((b[2] - b[0]) * i) / 4, b[1] + ((b[3] - b[1]) * j) / 4]);
    const xy = pts.map((p) => this.projection(p)!);
    const x0 = Math.min(...xy.map((p) => p[0])), x1 = Math.max(...xy.map((p) => p[0]));
    const y0 = Math.min(...xy.map((p) => p[1])), y1 = Math.max(...xy.map((p) => p[1]));
    const availW = w - ins.left - ins.right - 56, availH = h - ins.top - ins.bottom - 56;
    let k = Math.min(availW / Math.max(1, x1 - x0), availH / Math.max(1, y1 - y0));
    k = Math.max(1, Math.min(opts.maxK ?? 8, k));
    const cx = ins.left + (w - ins.left - ins.right) / 2, cy = ins.top + (h - ins.top - ins.bottom) / 2;
    const t = zoomIdentity.translate(cx - k * ((x0 + x1) / 2), cy - k * ((y0 + y1) / 2)).scale(k);
    this.svg.transition().duration(opts.duration ?? 750).call(this.zoomer.transform as never, t);
  }

  /** Frame the map on the current zone (or the whole province). */
  resetView(duration = 600) {
    if (this.zone) this.fitBounds(this.zone.bbox, { duration, maxK: 4.5 });
    else this.svg.transition().duration(duration).call(this.zoomer.transform as never, zoomIdentity);
  }

  /** Practice zone: dim every other zone for context and frame the chosen one. */
  setZone(zone: Zone | null, all: Zone[], duration = 800) {
    const changed = (zone?.id ?? null) !== (this.zone?.id ?? null);
    this.zone = zone;
    if (changed || !this.zoneGroup.childElementCount) {
      this.zoneGroup.innerHTML = '';
      this.geoEls = this.geoEls.filter(({ el }) => el.isConnected);
      if (zone) {
        for (const z of all) if (z.id !== zone.id) this.addPath(this.zoneGroup, z.geometry, 'zone-dim');
        this.addPath(this.zoneGroup, zone.geometry, 'zone-edge');
      }
    }
    this.resetView(duration);
  }

  zoomBy(f: number) {
    this.svg.transition().duration(250).call(this.zoomer.scaleBy as never, f);
  }

  // ---------------------------------------------------------------- reveal
  async reveal(r: Result, label: string): Promise<void> {
    this.tapEnabled = false;
    const q = r.q;
    const g = q.kind === 'places' ? ({ type: 'Point', coordinates: [q.item.lon, q.item.lat] } as Geometry) : q.item.geometry;
    const b = bboxOf(g);
    const bb: [number, number, number, number] = [Math.min(b[0], r.guess[0]), Math.min(b[1], r.guess[1]), Math.max(b[2], r.guess[0]), Math.max(b[3], r.guess[1])];
    // keep some province context in view: at least ~2.4° of longitude × 1.4° of latitude
    const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    const minW = q.kind === 'lakes' ? 0.75 : 1.2, minH = q.kind === 'lakes' ? 0.45 : 0.7;
    const hw = Math.max((bb[2] - bb[0]) / 2 + 0.15, minW), hh = Math.max((bb[3] - bb[1]) / 2 + 0.1, minH);
    this.fitBounds([cx - hw, cy - hh, cx + hw, cy + hh], { maxK: 6 });
    await wait(650);

    if (q.kind === 'highways') {
      const el = this.addPath(this.revealGroup, g, 'hw-reveal');
      const casing = this.addPath(this.revealGroup, g, 'hw-casing');
      this.revealGroup.insertBefore(casing, el);
      // dash-draw animation needs user-space strokes (non-scaling strokes break pathLength dashes);
      // stroke widths are divided by the zoom factor in CSS instead
      for (const p of [el, casing]) { p.setAttribute('pathLength', '1'); p.removeAttribute('vector-effect'); }
      await wait(1100);
      this.addMarker(r.nearest, `<div class="answer-shield pop">${shieldSVG(q.item)}</div>`, 'answer');
    } else if (q.kind === 'lakes') {
      this.addPath(this.revealGroup, g, 'lake-reveal');
      await wait(700);
      this.addMarker(r.nearest, `<div class="answer-dot lake pop"><span class="ripple"></span><span class="ripple r2"></span></div>`, 'answer');
    } else {
      this.addMarker([q.item.lon, q.item.lat], `<div class="answer-dot pop"><span class="ripple"></span><span class="ripple r2"></span><span class="star">★</span></div>`, 'answer');
      await wait(350);
    }
    const lbl = this.addMarker(q.kind === 'places' ? [q.item.lon, q.item.lat] : r.nearest, `<div class="answer-label pop">${label}</div>`, 'label');
    lbl.el.style.zIndex = '4';

    if (r.km > 0.5) {
      const line = document.createElementNS(SVGNS, 'line');
      line.setAttribute('class', 'connector');
      line.setAttribute('pathLength', '1');
      this.overlaySvg.appendChild(line);
      this.connector = { el: line, a: r.guess, b: r.nearest };
      this.applyTransform();
    }
  }

  /** Keep a faint version of the last answer on the map ("your trail") and clear the rest. */
  clearReveal(keepTrail: Question | null) {
    if (keepTrail) {
      if (keepTrail.kind === 'places') {
        const el = document.createElement('div');
        el.className = 'marker trail-dot';
        el.title = keepTrail.item.name;
        this.htmlLayer.prepend(el);
        this.trailMarkers.push({ el, at: [keepTrail.item.lon, keepTrail.item.lat] });
      } else {
        this.addPath(this.trailGroup, keepTrail.item.geometry, keepTrail.kind === 'lakes' ? 'trail-lake' : 'trail-hw');
      }
    }
    this.revealGroup.innerHTML = '';
    this.geoEls = this.geoEls.filter(({ el }) => el.isConnected);
    for (const m of this.markers) m.el.remove();
    this.markers = [];
    this.connector?.el.remove();
    this.connector = null;
    this.setGuess(null);
  }

  clearTrail() {
    this.trailGroup.innerHTML = '';
    for (const m of this.trailMarkers) m.el.remove();
    this.trailMarkers = [];
    this.geoEls = this.geoEls.filter(({ el }) => el.isConnected);
  }
}

export const PIN_SVG = `<svg viewBox="0 0 40 52" width="34" height="44" aria-hidden="true">
  <path d="M20 50 C20 50 4 30 4 18 A16 16 0 1 1 36 18 C36 30 20 50 20 50Z" fill="var(--pin)" stroke="var(--ink)" stroke-width="3" stroke-linejoin="round"/>
  <circle cx="20" cy="18" r="6.5" fill="var(--paper)" stroke="var(--ink)" stroke-width="2.5"/>
</svg>`;

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
