// Illustrated landscape ("terrain"): soft tints per natural region and small hand-drawn-style marks
// (peaks, spruce, aspen, grass tufts, shield stipple). The Grassland is left unpainted (plain paper prairie).
// Data: Natural Regions and Subregions of Alberta (Natural Regions Committee 2006, OGL-Alberta).
//
// This module only paints: basemap.ts owns the single map canvas and calls paint() inside its clip,
// once per settled view (never per gesture frame). Region outlines are projected once per layout and
// cached as Path2D; texture marks keep a constant on-screen size and are anchored to the map.
import { geoPath, type GeoProjection } from 'd3-geo';
import type { Geometry } from 'geojson';

export type LandscapeClass = 'alpine' | 'montane' | 'foothills' | 'boreal' | 'parkland' | 'grassland' | 'shield';
export interface Region { cls: LandscapeClass; geometry: Geometry }

// Grassland is deliberately not drawn: the prairie stays the plain paper of the map (owner's call).
const ORDER: LandscapeClass[] = ['boreal', 'shield', 'parkland', 'foothills', 'montane', 'alpine'];
const TINT: Record<LandscapeClass, string> = {
  boreal: '#e4e9cd', foothills: '#dce4c5', montane: '#e3e4d4', alpine: '#e8e5dd',
  parkland: '#efebd1', grassland: '#f6e7c0', shield: '#f0e4d9',
};
// marks a touch quieter than before item 37 (0.5), so the ink town dots stand out
const TREE = 'rgba(132, 160, 112, 0.44)', GRASS = 'rgba(190, 152, 82, 0.5)', STONE = 'rgba(180, 150, 128, 0.55)';
const ROCK = 'rgba(140, 134, 128, 0.44)', ROCK_FILL = 'rgba(236, 232, 225, 0.9)', SNOW = 'rgba(255, 255, 255, 0.95)';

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

export class Landscape {
  private patterns = new Map<string, CanvasPattern>();
  private paths: { cls: LandscapeClass; p: Path2D }[] = [];

  constructor(private regions: Region[]) {}

  /** Project the regions once per layout (the projection only changes there). */
  project(projection: GeoProjection) {
    const path = geoPath(projection);
    this.paths = [];
    for (const cls of ORDER) {
      const geoms = this.regions.filter((r) => r.cls === cls);
      const d = geoms.map((r) => path(r.geometry) || '').join('');
      if (d) this.paths.push({ cls, p: new Path2D(d) });
    }
  }

  private pattern(c: CanvasRenderingContext2D, cls: LandscapeClass, dpr: number): CanvasPattern {
    const key = `${cls}@${dpr.toFixed(2)}`;
    let p = this.patterns.get(key);
    if (!p) {
      const t = TILES[cls], tile = document.createElement('canvas');
      tile.width = Math.round(t.w * dpr); tile.height = Math.round(t.h * dpr);
      const tc = tile.getContext('2d')!;
      tc.fillStyle = TINT[cls]; tc.fillRect(0, 0, tile.width, tile.height); // tint baked in: one fill per region
      tc.scale(tile.width / t.w, tile.height / t.h);
      t.draw(tc);
      p = c.createPattern(tile, 'repeat')!;
      this.patterns.set(key, p);
    }
    return p;
  }

  /** Fill each region with its pattern. The context's transform must be map → device pixels (dpr·k). */
  paint(c: CanvasRenderingContext2D, dpr: number, k: number) {
    const inv = new DOMMatrix([1 / (dpr * k), 0, 0, 1 / (dpr * k), 0, 0]); // pattern pixels = device pixels, anchored to the map
    for (const { cls, p } of this.paths) {
      const pat = this.pattern(c, cls, dpr);
      pat.setTransform(inv);
      c.fillStyle = pat;
      c.fill(p);
    }
  }
}
