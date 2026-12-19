import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compactRangeAppearance, normalizeStyleZoomRanges } from '../../src/editor/model/style-range-authoring.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const files = ['osm-carto.style', 'gray.style', 'dark.style'];

function removeRangeReferences(value, stats) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  for (const key of Object.keys(value)) {
    if (key === 'roadRef') {
      delete value[key];
      stats.attributes++;
    } else removeRangeReferences(value[key], stats);
  }
}

for (const file of files) {
  const location = path.join(root, 'assets/style-presets', file);
  const preset = JSON.parse(fs.readFileSync(location, 'utf8'));
  const stats = { attributes: 0, ranges: 0 };
  for (const [id, ranges] of Object.entries(preset.display?.styleRanges || {})) {
    const before = ranges.length;
    for (const range of ranges) removeRangeReferences(range.style, stats);
    compactRangeAppearance(preset.styles?.[id] || {}, ranges);
    normalizeStyleZoomRanges(ranges);
    stats.ranges += before - ranges.length;
  }

  // OSM Carto declares the residential tunnel dash continuously from z13.
  // The converted preset had a z21 hole and repeated the same structure rule
  // at z22-24. Keep the tunnel/bridge rule once for the complete interval.
  if (file === 'osm-carto.style') {
    const ranges = preset.display.styleRanges.street || [];
    const base = ranges.find((range) => range.minZoom === 13 && range.maxZoom === 20);
    const repeated = ranges.find((range) => range.minZoom === 22 && range.maxZoom === 24);
    if (base && repeated?.style?.structureStyles) {
      base.maxZoom = 24;
      delete repeated.style.structureStyles;
    }
    normalizeStyleZoomRanges(ranges);
  }

  fs.writeFileSync(location, `${JSON.stringify(preset, null, 2)}\n`);
  console.log(`${file}: removed ${stats.attributes} range numbering attributes, deleted ${stats.ranges} empty ranges`);
}
