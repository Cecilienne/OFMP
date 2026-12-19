import fs from 'node:fs';
import { categories } from '../../src/editor/model/model.js';
import { sourceCategory, authoredProperties, numberValue, carto } from '../audit/osm-layer-rules.mjs';
import { colour } from '../audit/osm-carto-source.mjs';

// Rebuild the editable label rules from the checked-in OSM Carto source.  The
// preset keeps the OFMP JSON shape; only the values inside existing `label`
// objects and zoom ranges are updated.
const file = 'assets/style-presets/osm-carto.style';
const bundle = JSON.parse(fs.readFileSync(file, 'utf8'));
const ranges = bundle.display?.styleRanges || {};
const numeric = value => {
  const n = numberValue(value);
  return Number.isFinite(n) ? n : Number(value);
};
const colourValue = value => {
  const resolved = colour(carto, value);
  if (resolved) return resolved;
  if (typeof value === 'string' && (/^#[0-9a-f]{3,8}$/i.test(value) || /^rgba?\(/i.test(value))) return value;
  return null;
};
const faceStyle = face => {
  const value = String(face || '').toLowerCase();
  return {
    weight: value.includes('bold') ? 700 : 400,
    fontStyle: value.includes('oblique') || value.includes('italic') ? 'italic' : 'normal',
  };
};
const sourceLabel = (category, zoom) => {
  const mapping = sourceCategory(category);
  for (const layer of mapping.layers) {
    const { result, origins } = authoredProperties(mapping, zoom, layer, {
      way_pixels: category.id.startsWith('label_') || category.geometry !== 'point' ? 4096 : 64,
    });
    if (!result['text-name'] && !result['shield-name']) continue;
    const face = faceStyle(result['text-face-name'] || result['shield-face-name']);
    return {
      sizePx: numeric(result['text-size'] ?? result['shield-size']),
      color: colourValue(result['text-fill'] ?? result['shield-fill']),
      // A missing Carto halo is meaningful: it is a label without a stroke.
      haloColor: result['text-halo-fill'] == null && result['shield-halo-fill'] == null
        ? null : colourValue(result['text-halo-fill'] ?? result['shield-halo-fill']),
      haloPx: numeric(result['text-halo-radius'] ?? result['shield-halo-radius']),
      spacingPx: numeric(result['text-spacing'] ?? result['shield-spacing']),
      offsetPx: numeric(result['text-dy'] ?? result['shield-text-dy']),
      wrapWidthPx: numeric(result['text-wrap-width'] ?? result['shield-wrap-width']),
      lineSpacing: numeric(result['text-line-spacing'] ?? result['shield-line-spacing']),
      marginPx: numeric(result['text-margin'] ?? result['shield-margin']),
      position: result['text-placement'] === 'line' ? 'line' : result['text-placement'] === 'interior' ? 'center' : undefined,
      ...face,
      source: origins['text-size'] || origins['text-name'] || origins['shield-name'],
    };
  }
  return null;
};
const labelAt = (category, zoom) => {
  const label = sourceLabel(category, zoom);
  if (!label?.sizePx || !Number.isFinite(label.sizePx)) return { minZoom: 24 };
  const result = { minZoom: zoom, sizePx: label.sizePx, weight: label.weight, fontStyle: label.fontStyle };
  for (const [key, value] of Object.entries({
    color: label.color, haloColor: label.haloColor, haloPx: label.haloPx,
    spacingPx: label.spacingPx, offsetPx: label.offsetPx, dy: label.offsetPx, marginPx: label.marginPx,
    wrapWidthPx: label.wrapWidthPx, lineSpacing: label.lineSpacing, position: label.position,
  })) if ((key === 'haloColor' || value != null) && !(typeof value === 'number' && !Number.isFinite(value))) result[key] = value;
  return result;
};

for (const category of categories) {
  const id = category.id;
  const style = bundle.styles?.[id];
  if (!style) continue;
  let rows = ranges[id];
  // Some editor-only aliases (notably the footbridge, which shares the OSM
  // footway text rule) have no paint LOD table of their own.  Give them the
  // same text bands without inventing a second rendering rule.
  if ((!Array.isArray(rows) || !rows.length) && sourceLabel(category, 16)?.sizePx) {
    rows = ranges[id] = [
      { minZoom: 0, maxZoom: 15.999999, style: {} },
      { minZoom: 16, maxZoom: 16.999999, style: {} },
      { minZoom: 17, maxZoom: 24, style: {} },
    ];
  }
  if (!Array.isArray(rows) || !rows.length) continue;
  const first = Number(rows[0].minZoom);
  const firstTextZoom = rows.map(row => Number(row.minZoom)).find(zoom => Number.isFinite(zoom) && sourceLabel(category, zoom)?.sizePx);
  const initial = sourceLabel(category, firstTextZoom ?? (Number.isFinite(first) ? first : 0));
  if (initial?.sizePx) style.label = { ...(style.label || {}), ...labelAt(category, firstTextZoom ?? first) };
  for (const row of rows) {
    const zoom = Number(row.minZoom);
    if (!Number.isFinite(zoom)) continue;
    row.style ||= {};
    row.style.label = labelAt(category, zoom);
  }
}

fs.writeFileSync(file, JSON.stringify(bundle, null, 2) + '\n');
console.log('Updated label styles from checked-in OSM Carto source.');
