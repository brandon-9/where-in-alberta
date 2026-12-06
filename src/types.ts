import type { MultiLineString, LineString, MultiPolygon, Polygon } from 'geojson';

export type LonLat = [number, number];

export interface Place {
  id: string;
  name: string;
  type: string; // city | town | village | summer village | hamlet | urban service area | specialized municipality | Metis settlement
  lat: number;
  lon: number;
  cgndb: string;
  lsd?: string;
  pop?: number | null;
  legal?: string;
  tier: number;
  near?: { name: string; km: number };
  dup?: boolean;
  zones?: string[];
}

export interface Highway {
  id: string;
  ref: string;
  series: 'core' | '500' | '600' | '700' | '800' | '900';
  tier: number;
  axis: 'ew' | 'ns' | 'diag';
  lenKm: number;
  bbox: [number, number, number, number];
  from: { name: string; km: number; label: string };
  to: { name: string; km: number; label: string };
  dir: string;
  band?: { kind: 'lat' | 'lon'; name: string };
  zones?: string[];
  // lettered routes (2A, 16A, 22X …, item 40): the parent highway's number and the letter
  parent?: string;
  suffix?: string;
  quiz?: false;          // drawn, never asked (lettered stubs under 15 km)
  via?: string[];        // cities and towns it passes through (within 2 km), in order
  parentKm?: number;     // median distance from the parent highway, km
  sections?: { from: string; to: string; km: number }[]; // separate pieces, longest first
  geometry: LineString | MultiLineString;
}

export interface Lake {
  id: string;
  name: string;
  areaKm2: number;
  shared?: boolean;
  osmName?: string;
  osm: string;
  cgndb: string | null;
  tier: number;
  near: { name: string; km: number };
  zones?: string[];
  geometry: Polygon | MultiPolygon;
}

export interface Zone {
  id: string;
  name: string;
  short: string;
  ers: string[];
  erNames: string[];
  bbox: [number, number, number, number];
  geometry: Polygon | MultiPolygon;
}

export type Category = 'places' | 'highways' | 'lakes';
export type Mode = Category | 'mix' | 'misses';

export type Question =
  | { kind: 'places'; item: Place }
  | { kind: 'highways'; item: Highway }
  | { kind: 'lakes'; item: Lake };

export interface Result {
  q: Question;
  guess: LonLat;
  km: number;
  nearest: LonLat;
  score: number;
  hit: boolean;
}
