// Source: OSM Carto roads.mss #roads-text-ref[-low-zoom/-minor],
// scripts/generate_shields.py and the checked-in official shield SVG samples.
import fs from 'node:fs';
import { categories } from '../../src/editor/model/model.js';
const minZoom = { motorway: 10, trunk: 11, primary: 11, secondary: 12, tertiary: 13 };
const ink = { motorway: '#620728', trunk: '#5f1c0c', primary: '#503000', secondary: '#364000', tertiary: '#444444' };
const mix = (color, white) =>
  '#' +
  color
    .slice(1)
    .match(/../g)
    .map((c) =>
      Math.round(parseInt(c, 16) * (1 - white) + 255 * white)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
for (const name of ['osm-carto', 'gray', 'dark']) {
  const file = new URL(`../../assets/style-presets/${name}.style`, import.meta.url),
    bundle = JSON.parse(fs.readFileSync(file));
  for (const c of categories.filter((c) => c.geometry === 'line')) {
    const style = bundle.styles[c.id];
    if (!style) continue;
    const major = Object.hasOwn(minZoom, c.id),
      minor = ['street', 'unclassified', 'track', 'runway', 'taxiway'].includes(c.id);
    let fill = '#f1f1f1',
      stroke = '#c6c6c6';
    if (major && name === 'osm-carto') {
      const svg = fs.readFileSync(
        new URL(`../../test-fixtures/osm-carto-source/symbols/shields/${c.id}_4x1.svg`, import.meta.url),
        'utf8',
      );
      fill = svg.match(/\bfill="([^"]+)"/)[1];
      stroke = svg.match(/\bstroke="([^"]+)"/)[1];
    } else if (major) {
      fill = mix(style.color, 0.72);
      stroke = mix(style.edgeColor || style.color, 0.45);
    }
    style.roadRef = {
      enabled: major || minor,
      placement: minor ? 'line' : 'shield',
      minZoom: major ? minZoom[c.id] : 15,
      maxZoom: 24,
      sizePx: 10,
      fontWidthPx: 6.2,
      fontHeightPx: 12.1,
      color: name === 'osm-carto' ? ink[c.id] || '#333333' : '#30363c',
      fillColor: fill,
      strokeColor: stroke,
      strokeWidthPx: 1,
      radiusPx: 2,
      paddingXPx: 4,
      paddingYPx: 2,
      spacingPx: minor ? 760 : 760,
      repeatDistancePx: major ? 400 : 50,
      marginPx: major ? 40 : 0,
      maxChars: 11,
      maxRows: 4,
    };
    for (const r of bundle.display?.styleRanges?.[c.id] || []) {
      const z = r.minZoom ?? 0;
      r.style.roadRef = {
        sizePx: major ? (z >= 18 ? 12 : z >= 16 ? 11 : 10) : z >= 17 ? 11 : z >= 16 ? 9 : 8,
        ...(major
          ? { fontWidthPx: z >= 18 ? 6.9 : z >= 16 ? 6.1 : 6.2, fontHeightPx: z >= 18 ? 15.1 : z >= 16 ? 14.1 : 12.1 }
          : {}),
      };
    }
  }
  fs.writeFileSync(file, JSON.stringify(bundle, null, 2) + '\n');
}
