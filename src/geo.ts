import type { LonLat } from './types';
import type { Geometry } from 'geojson';
import { geoArea } from 'd3-geo';

const R = 6371.0088;
const RAD = Math.PI / 180;

export function haversine(a: LonLat, b: LonLat): number {
  const s =
    Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2 +
    Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Nearest point on a polyline set to `p`. Uses a local equirectangular plane per segment
 *  (accurate to well under 1% at Alberta scales), then reports the true great-circle distance. */
function nearestOnLines(p: LonLat, lines: LonLat[][]): { km: number; nearest: LonLat } {
  let best: LonLat = lines[0][0];
  let bestD = Infinity;
  const kx = Math.cos(p[1] * RAD);
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const ax = (a[0] - p[0]) * kx, ay = a[1] - p[1];
      const bx = (b[0] - p[0]) * kx, by = b[1] - p[1];
      const dx = bx - ax, dy = by - ay;
      const L = dx * dx + dy * dy;
      let t = L ? -(ax * dx + ay * dy) / L : 0;
      t = Math.max(0, Math.min(1, t));
      const x = ax + t * dx, y = ay + t * dy;
      const d = x * x + y * y;
      if (d < bestD) {
        bestD = d;
        best = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      }
    }
  }
  return { km: haversine(p, best), nearest: best };
}

function pointInRing(p: LonLat, ring: LonLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function linesOf(g: Geometry): LonLat[][] {
  switch (g.type) {
    case 'LineString': return [g.coordinates as LonLat[]];
    case 'MultiLineString': return g.coordinates as LonLat[][];
    case 'Polygon': return g.coordinates as LonLat[][];
    case 'MultiPolygon': return (g.coordinates as LonLat[][][]).flat();
    default: return [];
  }
}

export function inPolygon(p: LonLat, g: Geometry): boolean {
  const polys = g.type === 'Polygon' ? [g.coordinates as LonLat[][]] : g.type === 'MultiPolygon' ? (g.coordinates as LonLat[][][]) : [];
  for (const poly of polys) {
    // even–odd over outer + holes: inside the outer ring and not in a hole (island)
    let inside = false;
    for (const ring of poly) if (pointInRing(p, ring)) inside = !inside;
    if (inside) return true;
  }
  return false;
}

/** Distance from a guess to the answer geometry (0 inside a lake polygon). */
export function distanceTo(p: LonLat, g: Geometry): { km: number; nearest: LonLat } {
  if (g.type === 'Point') {
    const c = g.coordinates as LonLat;
    return { km: haversine(p, c), nearest: c };
  }
  if ((g.type === 'Polygon' || g.type === 'MultiPolygon') && inPolygon(p, g)) return { km: 0, nearest: p };
  return nearestOnLines(p, linesOf(g));
}

export function bboxOf(g: Geometry): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const visit = (c: LonLat) => { x0 = Math.min(x0, c[0]); y0 = Math.min(y0, c[1]); x1 = Math.max(x1, c[0]); y1 = Math.max(y1, c[1]); };
  if (g.type === 'Point') visit(g.coordinates as LonLat);
  else for (const l of linesOf(g)) l.forEach(visit);
  return [x0, y0, x1, y1];
}

/** d3-geo treats polygon rings as spherical: a ring wound the "wrong" way means "the whole globe
 *  except this shape". Sources differ (RFC 7946 vs shapefile order), so normalise once at load:
 *  any polygon whose spherical area exceeds a hemisphere gets its rings reversed. */
export function fixWinding<T extends Geometry>(g: T): T {
  // exterior ring alone must enclose a small area; each hole ring alone must enclose "the rest of the globe"
  const big = (r: LonLat[]) => geoArea({ type: 'Polygon', coordinates: [r] }) > 2 * Math.PI;
  const fixPoly = (poly: LonLat[][]) => {
    poly.forEach((r, i) => { if (big(r) !== (i > 0)) r.reverse(); });
  };
  if (g.type === 'Polygon') fixPoly(g.coordinates as LonLat[][]);
  else if (g.type === 'MultiPolygon') (g.coordinates as LonLat[][][]).forEach(fixPoly);
  return g;
}
