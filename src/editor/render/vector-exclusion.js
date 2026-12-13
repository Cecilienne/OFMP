import { clip, points } from '../../building/src/parcel-geometry.mjs';
import { surfacePath } from '../geometry/water-surfaces.js';

// Chromium rasterizes SVG luminance masks when printing. Subtract the union
// of the opaque footprints from the map frame so PDF can use a path clip.
export function vectorExclusion(id, { x, y, w, h }, footprints) {
  const frame = [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]];
  const remaining = clip.difference([frame], footprints);
  return `<clipPath id="${id}" clipPathUnits="userSpaceOnUse"><path d="${surfacePath(points(remaining))}" clip-rule="evenodd"/></clipPath>`;
}
