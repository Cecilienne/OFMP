import fs from 'node:fs';
import { landOutlineRules } from '../../tests/fixtures/land-outline-rules.mjs';
import { BASE_CATEGORIES } from '../../src/editor/model/catalog.js';

function shade(hex, lightness, saturation = 0) {
  const rgb = hex
      .replace('#', '')
      .match(/../g)
      .map((x) => parseInt(x, 16) / 255),
    max = Math.max(...rgb),
    min = Math.min(...rgb),
    delta = max - min,
    l = (max + min) / 2;
  let h = 0,
    s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
  if (delta) {
    if (max === rgb[0]) h = ((rgb[1] - rgb[2]) / delta) % 6;
    else if (max === rgb[1]) h = (rgb[2] - rgb[0]) / delta + 2;
    else h = (rgb[0] - rgb[1]) / delta + 4;
    h = (h * 60 + 360) % 360;
  }
  const L = Math.max(0, Math.min(1, l + lightness)),
    S = Math.max(0, Math.min(1, s + saturation)),
    c = (1 - Math.abs(2 * L - 1)) * S,
    x = c * (1 - Math.abs(((h / 60) % 2) - 1)),
    m = L - c / 2;
  const out =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return (
    '#' +
    out
      .map((v) =>
        Math.round((v + m) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}
// These expressions are copied from landcover.mss. Other themes retain the
// same outline geometry/zooms and shade their own fill rather than borrow
// pale Carto colors that are illegible on a dark map.
const leisure = shade('#c8facc', 0.05);
const expressions = {
  allotments: ['#c9e1bf', -0.1, -0.1],
  education: ['#ffffe5', -0.35],
  hospital_area: ['#ffffe5', -0.35],
  university: ['#ffffe5', -0.35],
  college: ['#ffffe5', -0.35],
  kindergarten: ['#ffffe5', -0.35],
  religious: ['#d0d0d0', -0.3],
  parking: ['#eeeeee', -0.4, 0.2],
  recreation_ground: [leisure, -0.6],
  playground: [leisure, -0.6],
  sports_centre: [leisure, -0.35],
  stadium: [leisure, -0.35],
  pitch: ['#88e0be', -0.2, -0.1],
  track_area: ['#88e0be', -0.2, -0.1],
  swimming_pool: ['#aad3df', -0.2, 0.2],
  quarry: ['#c5c3c3', -0.1],
  prison: ['#888888', 0],
  military: ['#ff5555', 0],
  nature_reserve: ['#008000', 0],
};
const reports = [];
function splitRanges(ranges, stops) {
  return ranges.flatMap((r) => {
    let min = Number(r.minZoom ?? 0),
      max = Number(r.maxZoom ?? 24);
    const cuts = stops.filter((z) => z > min && z <= max).sort((a, b) => a - b),
      result = [];
    for (const cut of [...cuts, max + 0.000001]) {
      result.push({ ...structuredClone(r), minZoom: min, maxZoom: Math.min(max, cut - 0.000001) });
      min = cut;
    }
    return result;
  });
}
for (const name of ['osm-carto', 'gray', 'dark']) {
  const file = `assets/style-presets/${name}.style`,
    bundle = JSON.parse(fs.readFileSync(file)),
    ranges = bundle.display.styleRanges;
  for (const [id, zoom, width, explicit] of landOutlineRules) {
    const root = bundle.styles[id];
    if (!root) throw Error('missing layer ' + id);
    const rule = expressions[id],
      edge =
        name === 'osm-carto' ? explicit || shade(...rule) : shade(root.color, name === 'dark' ? 0.14 : -0.16, -0.05);
    root.areaStrokeWidthPx = 0;
    root.edgeColor = edge;
    ranges[id] = splitRanges(ranges[id] || [{ minZoom: 0, maxZoom: 24, style: {} }], [zoom]);
    for (const range of ranges[id])
      Object.assign(range.style, { areaStrokeWidthPx: range.minZoom >= zoom ? width : 0, edgeColor: edge });
    if (id === 'prison') {
      root.areaStrokeMinAreaPx = 75;
      root.areaStrokeOpacity = 0.329;
      for (const range of ranges[id]) Object.assign(range.style, { edgeColor: edge, areaStrokeOpacity: 0.329 });
    }
    if (id === 'military') {
      ranges[id] = splitRanges(ranges[id], [15]);
      root.areaStrokeMinAreaPx = 0;
      for (const range of ranges[id])
        Object.assign(range.style, {
          areaStrokeWidthPx: range.minZoom >= 15 ? 2 : range.minZoom >= 8 ? 1 : 0,
          areaStrokeMinAreaPx: range.minZoom < 13 ? 900 : 0,
          edgeColor: edge,
          areaStrokeOpacity: 0.24,
        });
    }
    if (id === 'nature_reserve') {
      root.areaStrokeMinAreaPx = 750;
      root.extraStrokes = [];
      ranges[id] = splitRanges(ranges[id], [8, 9, 10, 12, 14]);
      for (const range of ranges[id]) {
        const z = range.minZoom;
        range.style.edgeColor = edge;
        range.style.areaStrokeOpacity = 0.25;
        range.style.areaStrokeWidthPx = z >= 10 ? 0 : z >= 9 ? 1.5 : z >= 8 ? 1.2 : 0;
        range.style.extraStrokes =
          z < 10
            ? []
            : [
                {
                  color: edge,
                  widthPx: z >= 14 ? 6 : z >= 12 ? 4 : 3.6,
                  offsetPx: z >= 14 ? -2 : z >= 12 ? -1 : -0.9,
                  opacity: 0.15,
                },
                { color: edge, widthPx: z >= 12 ? 2 : 1.8, opacity: 0.15 },
              ];
      }
    }
  }
  const road = bundle.styles.pedestrian,
    roadRanges = ranges.pedestrian || [];
  bundle.styles.plaza.color = road.color;
  bundle.styles.plaza.edgeColor = road.edgeColor;
  bundle.styles.plaza.areaStrokeWidthPx = 2 * road.edgeWidthPx;
  ranges.plaza = splitRanges(
    ranges.plaza || [{ minZoom: 0, maxZoom: 24, style: {} }],
    roadRanges.map((r) => r.minZoom),
  );
  for (const range of ranges.plaza) {
    const style =
      roadRanges.filter((r) => range.minZoom >= r.minZoom && range.minZoom <= r.maxZoom).at(-1)?.style || {};
    Object.assign(range.style, {
      color: style.color || road.color,
      edgeColor: style.edgeColor || road.edgeColor,
      areaStrokeWidthPx: 2 * (style.edgeWidthPx ?? road.edgeWidthPx),
    });
  }
  fs.writeFileSync(file, JSON.stringify(bundle, null, 2) + '\n');
  for (const c of BASE_CATEGORIES.filter((c) => c.group === '用地')) {
    const rule = landOutlineRules.find((r) => r[0] === c.id);
    reports.push({
      preset: name,
      id: c.id,
      name: c.name,
      rule: rule
        ? `Carto landcover.mss: z${rule[1]}+, ${rule[2]}px`
        : c.id === 'plaza'
          ? 'same as pedestrian street'
          : 'no additional outline specified by landcover.mss',
      edgeColor: bundle.styles[c.id]?.edgeColor || null,
    });
  }
}
fs.writeFileSync('.desktop-test/fill-smart-2026-10-29/land-outline-audit.json', JSON.stringify(reports, null, 2));
console.log(
  `Audited ${reports.length} layer/preset combinations; restored ${landOutlineRules.length} outline classes per preset.`,
);
