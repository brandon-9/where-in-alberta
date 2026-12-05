import type { Highway } from './types';

// Short, sourced explanations of Alberta highway numbering.
// Sources (see DATA_SOURCES.md):
//  - alberta.ca/highway-network (Transportation and Economic Corridors): primary routes use a shield
//    marker and connect larger communities; secondary routes use an oval marker and connect smaller
//    communities to primary routes; Highways 1 and 16 carry Trans-Canada maple-leaf markers.
//  - "List of Alberta provincial highways" (Wikipedia, citing Alberta Transportation progress charts):
//    1–216 is the core network; 201 and 216 are compounded from 2+1 and 2+16; 500/600 run east–west
//    with numbers rising northward; 700/800 run north–south with numbers rising eastward; 900s are
//    newer/planned extensions or realignments.
//  - The direction rules were re-checked against OSM geometry by scripts/build-data.mjs
//    (results in scripts/data-report.json and DATA_SOURCES.md). The split lines quoted below come
//    from that check: 500s lie at 49.1–52.4°N, 600s at 52.3–58.2°N (Red Deer ≈ 52.3°N);
//    700s lie west of ~113.6°W, 800s east of ~113.8°W (Calgary/Red Deer/Edmonton ≈ 113.5–114.1°W).

export interface Explainer { badge: string; lines: string[] }

const axisWord = { ew: 'east–west', ns: 'north–south', diag: 'diagonally' } as const;

export function seriesLabel(h: Highway): string {
  if (h.ref === '1' || h.ref === '16') return 'Trans-Canada';
  if (h.series === 'core') return 'Core 1–216';
  if (h.series === '900') return '900s';
  return `${h.series}s · secondary`;
}

export function explainHighway(h: Highway): Explainer {
  const n = +h.ref;
  const lines: string[] = [];
  const ends = h.from.label === h.to.label && h.from.label.endsWith(' border') ? `along ${h.from.label}`
    : h.from.name === h.to.name && h.from.label.endsWith(h.from.name) && h.to.label.endsWith(h.to.name)
      ? `around ${h.from.name}` : `from ${h.from.label} to ${h.to.label}`;
  const thisOne = `This one runs ${axisWord[h.axis]}, ${ends}, about ${h.lenKm} km in Alberta.`;

  if (h.ref === '201' || h.ref === '216') {
    const other = h.ref === '201' ? '1' : '16';
    const city = h.ref === '201' ? 'Calgary' : 'Edmonton';
    lines.push(`${h.ref} is a ring-road number built from two highways: 2 and ${other} → ${h.ref}.`);
    lines.push(`It loops around ${city}, where Highway 2 crosses Highway ${other}.`);
    return { badge: 'Ring road', lines };
  }
  if (h.series === 'core') {
    if (n === 1 || n === 16) {
      lines.push(`Hwy ${n} is a Trans-Canada route: signed with a maple-leaf marker, not the usual shield.`);
    } else {
      lines.push(`1–216 is the core network: main routes linking bigger towns, signed with a shield.`);
    }
    lines.push(`Core numbers don't encode direction: Hwy 1 and 3 both run east–west, Hwy 2 runs north–south.`);
    lines.push(thisOne);
    return { badge: n === 1 || n === 16 ? 'Trans-Canada' : 'Core 1–216', lines };
  }
  if (h.series === '500' || h.series === '600') {
    lines.push(`500–986 roads are the local/rural network, signed with an oval.`);
    lines.push(`500s & 600s run east–west, and the number climbs as you head north: 500s south of about Red Deer, 600s north of it.`);
    lines.push(h.band ? `So ${h.ref} sits around the latitude of ${h.band.name}. ${thisOne.replace('This one runs east–west, ', 'It runs ')}` : thisOne);
    return { badge: `${h.series}s: east–west`, lines };
  }
  if (h.series === '700' || h.series === '800') {
    lines.push(`500–986 roads are the local/rural network, signed with an oval.`);
    lines.push(`700s & 800s run north–south, and the number climbs as you head east: 700s west of the Calgary–Red Deer–Edmonton line, 800s east of it.`);
    lines.push(h.band ? `So ${h.ref} runs roughly in line with ${h.band.name}. ${thisOne.replace('This one runs north–south, ', 'It runs ')}` : thisOne);
    return { badge: `${h.series}s: north–south`, lines };
  }
  lines.push(`900s are newer or planned roads that extend or realign another highway (e.g. 901 is tied to Hwy 1; 986 extends 686).`);
  lines.push(thisOne);
  return { badge: '900s: extensions', lines };
}
