import { geoPath, geoTransverseMercator, geoGraticule, type GeoProjection, type GeoPath } from 'd3-geo';
import { select, pointer, type Selection } from 'd3-selection';
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import 'd3-transition';
import type { FeatureCollection, Geometry, MultiLineString, MultiPolygon } from 'geojson';
import type { LonLat, Question, Result, Zone } from './types';
import { bboxOf } from './geo';
import { shieldSVG } from './ui';
import { Terrain, type Region } from './landscape';
import { CityLabels, type LabelPlace, type Reserved } from './labels';

const SVGNS = 'http://www.w3.org/2000/svg';
type Insets = { top: number; bottom: number; left: number; right: number };

interface Marker { el: HTMLElement; at: LonLat }

/** A faint context label shown on reveal (a nearby bigger town, or something already revealed this round). */
export interface RefLabel { at: LonLat; name: string; kind: 'place' | 'hw' | 'lake'; trail?: boolean; side?: 'r' | 'l' | 'a' | 'b' }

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
  private roadGroup!: SVGGElement;
  private terrain: Terrain | null = null;
  private labels: CityLabels | null = null;
  private lakeGroup!: SVGGElement;
  private dotGroup!: SVGGElement;
  private dotEls: { el: SVGPathElement; pts: LonLat[] }[] = [];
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
    this.lakeGroup = document.createElementNS(SVGNS, 'g');
    this.lakeGroup.classList.add('base-lakes');
    clipG.appendChild(this.lakeGroup);
    this.roadGroup = document.createElementNS(SVGNS, 'g');
    this.roadGroup.classList.add('roads');
    clipG.appendChild(this.roadGroup);
    this.dotGroup = document.createElementNS(SVGNS, 'g');
    this.dotGroup.classList.add('base-dots');
    clipG.appendChild(this.dotGroup);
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

  /**
   * Natural-region landscape painted into one canvas under the SVG (see landscape.ts). The canvas takes
   * over the paper fill and the cut-out shadow, so the SVG's own land and shadow are hidden.
   */
  setLandscape(regions: Region[]) {
    this.terrain = new Terrain(this.host, this.outline, regions);
    this.host.classList.add('has-terrain');
    const { clientWidth: w, clientHeight: h } = this.host;
    if (w && h) this.terrain.paint(this.t, this.projection, w, h);
  }

  /**
   * Unlabelled base layers. Lakes: every bundled lake in one filled path, identical styling, so the
   * answer to a lake question looks exactly like its neighbours until the reveal draws on top.
   * Towns: one path per tier; each place is a zero-length round-capped stroke with a non-scaling
   * width, so every dot of a tier is the same screen size at any zoom and the answer dot is just
   * another point in its tier's path (no element of its own, nothing to hit-test, no animation).
   */
  setBase(lakes: MultiPolygon, dotsByTier: Map<number, LonLat[]>) {
    this.lakeGroup.innerHTML = '';
    this.dotGroup.innerHTML = '';
    this.geoEls = this.geoEls.filter(({ el }) => el.isConnected);
    this.addPath(this.lakeGroup, lakes, 'base-lake');
    this.dotEls = [];
    for (const tier of [...dotsByTier.keys()].sort((a, b) => b - a)) { // biggest tier drawn last (on top)
      const el = document.createElementNS(SVGNS, 'path');
      el.setAttribute('class', `base-dot t${tier}`);
      el.setAttribute('vector-effect', 'non-scaling-stroke');
      this.dotGroup.appendChild(el);
      this.dotEls.push({ el, pts: dotsByTier.get(tier)! });
    }
    this.drawDots();
  }

  private drawDots() {
    for (const { el, pts } of this.dotEls) {
      let d = '';
      for (const p of pts) { const xy = this.projection(p); if (xy) d += `M${xy[0].toFixed(1)} ${xy[1].toFixed(1)}h0`; }
      el.setAttribute('d', d);
    }
  }

  /**
   * Unlabelled road network as quiet context: one path per class (two DOM nodes in all, no pointer
   * events), every route drawn identically within its class so nothing hints at a question's answer.
   * The 500–986 class only shows once zoomed in (CSS keyed on data-zoomed, set in applyTransform).
   */
  setRoads(core: MultiLineString, secondary: MultiLineString) {
    this.roadGroup.innerHTML = '';
    this.geoEls = this.geoEls.filter(({ el }) => el.isConnected);
    this.addPath(this.roadGroup, secondary, 'road road-minor');
    this.addPath(this.roadGroup, core, 'road road-core');
  }

  /** City/town name labels (see labels.ts); shown only through showCityLabels. */
  setCityLabels(places: LabelPlace[]) {
    this.labels = new CityLabels(this.zoomed, this.revealGroup, places, this.outline);
    this.labels.project(this.projection);
    this.applyTransform();
  }

  showCityLabels(on: boolean, hide: string[] = []) { this.labels?.show(on, hide); }

  /** Screen areas (other UI over the map) that city labels should stay out of. */
  setLabelAvoid(els: HTMLElement[]) {
    if (!this.labels) return;
    this.labels.avoid = () => {
      const h = this.host.getBoundingClientRect();
      return els.map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height)
        .map((r) => [r.left - h.left, r.top - h.top, r.right - h.left, r.bottom - h.top] as [number, number, number, number]);
    };
  }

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
    this.drawDots();
    this.labels?.project(this.projection);
    this.terrain?.paint(this.t, this.projection, w, h);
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
    // terrain canvas: CSS-transform the last painting now, repaint once the view settles
    this.terrain?.follow(this.t, this.projection, this.host.clientWidth, this.host.clientHeight);
    this.labels?.follow(this.t, this.host.clientWidth, this.host.clientHeight);
    const zoomedIn = this.t.k >= 1.8 ? '1' : '0';
    if (this.host.dataset.zoomed !== zoomedIn) this.host.dataset.zoomed = zoomedIn;
    // town dots: tier 1 always, tier 2 from 1.8×, tier 3 from 3×, tier 4 from 5×
    const zl = String(this.t.k >= 5 ? 3 : this.t.k >= 3 ? 2 : this.t.k >= 1.8 ? 1 : 0);
    if (this.host.dataset.zl !== zl) this.host.dataset.zl = zl;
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
  /**
   * Animate the view to frame a lon/lat box. `pad` is screen padding per side; `minSpanKm` caps the zoom
   * so the visible map is never narrower than that many km. Returns the target transform.
   */
  fitBounds(b: [number, number, number, number], opts: { duration?: number; maxK?: number; insets?: Partial<Insets>; pad?: number; minSpanKm?: number } = {}): ZoomTransform {
    const ins = { ...this.insets, ...(opts.insets || {}) };
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const pad = opts.pad ?? 28;
    const pts: LonLat[] = [];
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) pts.push([b[0] + ((b[2] - b[0]) * i) / 4, b[1] + ((b[3] - b[1]) * j) / 4]);
    const xy = pts.map((p) => this.projection(p)!);
    const x0 = Math.min(...xy.map((p) => p[0])), x1 = Math.max(...xy.map((p) => p[0]));
    const y0 = Math.min(...xy.map((p) => p[1])), y1 = Math.max(...xy.map((p) => p[1]));
    const viewW = w - ins.left - ins.right, viewH = h - ins.top - ins.bottom;
    let k = Math.min((viewW - 2 * pad) / Math.max(1, x1 - x0), (viewH - 2 * pad) / Math.max(1, y1 - y0));
    if (opts.minSpanKm) {
      // projected px per km at k = 1, measured north–south at the box centre (TM is near-conformal)
      const c: LonLat = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
      const a = this.projection([c[0], c[1] - 0.25])!, z = this.projection([c[0], c[1] + 0.25])!;
      const pxPerKm = Math.hypot(z[0] - a[0], z[1] - a[1]) / (0.5 * 111.2);
      k = Math.min(k, viewW / (opts.minSpanKm * pxPerKm));
    }
    k = Math.max(1, Math.min(opts.maxK ?? 8, k));
    const cx = ins.left + viewW / 2, cy = ins.top + viewH / 2;
    const t = zoomIdentity.translate(cx - k * ((x0 + x1) / 2), cy - k * ((y0 + y1) / 2)).scale(k);
    this.svg.transition().duration(opts.duration ?? 750).call(this.zoomer.transform as never, t);
    return t;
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

  /** Centre the visible map area on a point at zoom factor k (used by the ?view= screenshot hook). */
  zoomTo(at: LonLat, k: number, duration = 600) {
    const w = this.host.clientWidth, h = this.host.clientHeight, ins = this.insets;
    const [x, y] = this.projection(at)!;
    const cx = ins.left + (w - ins.left - ins.right) / 2, cy = ins.top + (h - ins.top - ins.bottom) / 2;
    this.svg.transition().duration(duration).call(this.zoomer.transform as never, zoomIdentity.translate(cx - k * x, cy - k * y).scale(k));
  }

  zoomBy(f: number) {
    this.svg.transition().duration(250).call(this.zoomer.scaleBy as never, f);
  }

  // ---------------------------------------------------------------- reveal
  async reveal(r: Result, label: string, refs: RefLabel[] = []): Promise<void> {
    this.tapEnabled = false;
    const q = r.q;
    const g = q.kind === 'places' ? ({ type: 'Point', coordinates: [q.item.lon, q.item.lat] } as Geometry) : q.item.geometry;
    const anchor: LonLat = q.kind === 'places' ? [q.item.lon, q.item.lat] : r.nearest;
    // frame the answer and the player's pin together, but never closer than ~150 km across
    // (120 km for lakes) so towns, other features or the provincial edge give context
    const b = bboxOf(g);
    const bb: [number, number, number, number] = [Math.min(b[0], r.guess[0]), Math.min(b[1], r.guess[1]), Math.max(b[2], r.guess[0]), Math.max(b[3], r.guess[1])];
    const t = this.fitBounds(bb, { pad: 52, minSpanKm: q.kind === 'lakes' ? 120 : 150, maxK: 30, duration: 900 });
    // put the answer label on the left when the player's pin would sit under it
    const textLen = label.replace(/<[^>]+>|&[a-z#0-9]+;/g, 'x').length;
    const [ax0, ay0] = t.apply(this.projection(anchor)!), [gx0, gy0] = t.apply(this.projection(r.guess)!);
    const flip = gx0 + 17 > ax0 + 14 && gx0 - 17 < ax0 + 38 + textLen * 9.5 && gy0 - 46 < ay0 - 11 && gy0 + 3 > ay0 - 42;
    const picked = this.pickRefs(refs, t, anchor, r.guess, textLen, flip, r.km > 0.5 ? r.nearest : null);
    this.labels?.reserve(this.revealSpace(anchor, r, textLen, flip));
    await wait(750);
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
    const lbl = this.addMarker(q.kind === 'places' ? [q.item.lon, q.item.lat] : r.nearest, `<div class="answer-label pop${flip ? ' flip' : ''}">${label}</div>`, 'label');
    lbl.el.style.zIndex = '4';
    picked.forEach((ref, i) => {
      const m = this.addMarker(ref.at, `<div class="ref-dot ${ref.kind}"></div><div class="ref-label ${ref.side}">${ref.name}</div>`, 'ref');
      m.el.style.animationDelay = `${250 + i * 120}ms`;
    });

    if (r.km > 0.5) {
      const line = document.createElementNS(SVGNS, 'line');
      line.setAttribute('class', 'connector');
      line.setAttribute('pathLength', '1');
      this.overlaySvg.appendChild(line);
      this.connector = { el: line, a: r.guess, b: r.nearest };
      this.applyTransform();
    }
  }

  /**
   * Choose up to 4 faint context labels that will be on screen once the view settles: already-revealed
   * trail items first, then the given places in priority order, skipping any that would collide with
   * the answer, its label, the player's pin or each other.
   */
  private pickRefs(refs: RefLabel[], t: ZoomTransform, anchor: LonLat, guess: LonLat, textLen: number, flip: boolean, connectorTo: LonLat | null): RefLabel[] {
    const w = this.host.clientWidth, h = this.host.clientHeight, ins = this.insets;
    const at = (p: LonLat) => t.apply(this.projection(p)!);
    type Box = [number, number, number, number];
    const hit = (a: Box, c: Box) => a[0] < c[2] && c[0] < a[2] && a[1] < c[3] && c[1] < a[3];
    const [ax, ay] = at(anchor), [gx, gy] = at(guess);
    const labelW = 24 + textLen * 9.5;
    const taken: Box[] = [
      [ax - 17, ay - 17, ax + 17, ay + 17], // answer dot / route shield
      flip ? [ax - 14 - labelW, ay - 42, ax - 14, ay - 11] : [ax + 14, ay - 42, ax + 14 + labelW, ay - 11], // answer label (CSS: left/right 16px, top -40px)
      [gx - 17, gy - 46, gx + 17, gy + 3], // player's pin (34 × 44, tip on the point)
    ];
    // the dotted guess→answer connector: sample it so labels don't sit on the line
    const line: [number, number][] = [];
    if (connectorTo) {
      const [cx, cy] = at(connectorTo);
      const n = Math.max(2, Math.ceil(Math.hypot(cx - gx, cy - gy) / 6));
      for (let i = 0; i <= n; i++) line.push([gx + ((cx - gx) * i) / n, gy + ((cy - gy) * i) / n]);
    }
    const free = (b: Box) =>
      b[0] >= ins.left + 4 && b[2] <= w - ins.right - 4 && b[1] >= ins.top + 4 && b[3] <= h - ins.bottom - 4 &&
      !taken.some((o) => hit(o, b)) && !line.some(([x, y]) => x > b[0] && x < b[2] && y > b[1] && y < b[3]);
    const out: RefLabel[] = [];
    const ordered = [...refs.filter((r) => r.trail), ...refs.filter((r) => !r.trail)];
    for (const ref of ordered) {
      if (out.length >= 4 || (!ref.trail && out.filter((o) => !o.trail).length >= 3)) continue;
      const [x, y] = at(ref.at);
      const dot: Box = [x - 5, y - 5, x + 5, y + 5];
      if (!free(dot)) continue;
      const tw = ref.name.replace(/&[a-z#0-9]+;/g, 'x').length * 6.6 + 4;
      const sides: [NonNullable<RefLabel['side']>, Box][] = [
        ['r', [x + 5, y - 9, x + 7 + tw, y + 9]],
        ['l', [x - 7 - tw, y - 9, x - 5, y + 9]],
        ['a', [x - tw / 2, y - 25, x + tw / 2, y - 6]],
        ['b', [x - tw / 2, y + 6, x + tw / 2, y + 25]],
      ];
      const ok = sides.find(([, b]) => free(b));
      if (!ok) continue;
      taken.push(dot, ok[1]);
      out.push({ ...ref, side: ok[0] });
    }
    return out;
  }

  /** Screen space the reveal will use (same boxes as pickRefs), so city labels stay out of it. */
  private revealSpace(anchor: LonLat, r: Result, textLen: number, flip: boolean): Reserved[] {
    const P = (p: LonLat) => this.projection(p)! as [number, number];
    const lw = 24 + textLen * 9.5;
    const out: Reserved[] = [
      { xy: P(anchor), box: [-17, -17, 17, 17] },
      { xy: P(anchor), box: flip ? [-14 - lw, -42, -14, -11] : [14, -42, 14 + lw, -11] },
      { xy: P(r.guess), box: [-17, -46, 17, 3] },
    ];
    if (r.km > 0.5) {
      const [ax, ay] = P(r.guess), [bx, by] = P(r.nearest);
      for (let i = 1; i < 24; i++) out.push({ xy: [ax + ((bx - ax) * i) / 24, ay + ((by - ay) * i) / 24], box: [-3, -3, 3, 3] });
    }
    return out;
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
    this.labels?.reserve([]);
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
