import { footprintBounds, textCollides } from './text-collision.js';
import { DynamicBoundsIndex } from './bounds-index.js';

const svgBoxes = new Map();

// Share the SVG frame with painting so rectangular and offset viewBoxes use
// the same scale and centre in both rendering and collision detection.
export function iconSvgBox(svg) {
  const root = String(svg || '').trim().match(/^<svg\b([^>]*)>/i)?.[1] || '';
  if (svgBoxes.has(root)) return svgBoxes.get(root);
  const viewBox = root.match(/\bviewBox\s*=\s*(["'])([^"']+)\1/i)?.[2]
    ?.trim().split(/[\s,]+/).map(Number);
  const width = Number(root.match(/\bwidth\s*=\s*(["'])([^"']+)\1/i)?.[2]);
  const height = Number(root.match(/\bheight\s*=\s*(["'])([^"']+)\1/i)?.[2]);
  const box = viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0
    ? viewBox : width > 0 && height > 0 ? [0, 0, width, height] : null;
  if (svgBoxes.size >= 256) svgBoxes.clear();
  svgBoxes.set(root, box);
  return box;
}

export function iconBounds(anchor, scale, size, svg, outline = 0, fallbackHeight = size) {
  const viewBox = svg && iconSvgBox(svg);
  const width = viewBox && !(size > 0) ? viewBox[2] : Number(size);
  const height = viewBox ? width * (viewBox[3] / viewBox[2]) : Number(fallbackHeight);
  if (!(width > 0 && height > 0 && scale > 0) || !Number.isFinite(width + height + outline)) return null;
  // A one-pixel gap remains between two symbols, after accounting for their
  // independent outline strokes.
  const x = (width / 2 + outline + 0.5) / scale;
  const y = (height / 2 + outline + 0.5) / scale;
  return { x: anchor.x - x, y: anchor.y - y, x2: anchor.x + x, y2: anchor.y + y };
}

// The label pass has already chosen positions. Keep fixed place names, then
// resolve cross-layer icons against the actual oriented glyph footprints.
// Same-layer-only icons, manual overlap and a symbol's own caption are exempt.
export function rejectedIcons(candidates, scale, labels = [], hiddenLabels = new Set()) {
  const rejected = new Set();
  if (!candidates.length || (candidates.length < 2 && !labels.length)) return rejected;
  let text;
  if (labels.length && candidates.some(c => c.mode === 'cross')) {
    text = new DynamicBoundsIndex(64 / scale);
    for (const mark of labels) {
      if (!mark.footprints?.length || mark.allowOverlap || mark.collisionGroup || mark.kind === 'arrow') continue;
      text.insert(mark, mark, footprintBounds(mark.footprints));
    }
  }
  const acrossLayers = new DynamicBoundsIndex(32 / scale);
  const layers = new Map();
  // Persisted IDs provide a stable tiebreaker across viewports, tiles and export.
  candidates.sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const { id, category, mode, box, priority } of candidates) {
    if (!layers.has(category)) layers.set(category, new DynamicBoundsIndex(32 / scale));
    const layer = layers.get(category);
    if (layer.query(box).length || (mode === 'cross' && acrossLayers.query(box).length)) {
      rejected.add(id);
      continue;
    }
    if (mode === 'cross' && text) {
      const footprint = { footprints:[{ x:(box.x+box.x2)/2, y:(box.y+box.y2)/2,
        ux:1, uy:0, hx:(box.x2-box.x)/2, hy:(box.y2-box.y)/2 }] };
      const hits = text.query(box).filter(m => m.id !== id && !hiddenLabels.has(m) && textCollides(m, footprint));
      if (hits.some(m => m.fixedLabel || m.priority >= priority)) {
        rejected.add(id);
        continue;
      }
      for (const mark of hits) hiddenLabels.add(mark);
    }
    layer.insert(id, id, box);
    if (mode === 'cross') acrossLayers.insert(id, id, box);
  }
  return rejected;
}
