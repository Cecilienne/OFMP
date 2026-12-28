import { netArea } from '../geometry/paint-order.js';

export function areaFillOpacity(project, feature, style, scale) {
  if (style.areaFillMinAreaPx > 0 && netArea(project, feature) * scale * scale < style.areaFillMinAreaPx) return 0;
  return style.fillOpacity ?? 1;
}

export function areaOutlineVisible(project, feature, style, scale) {
  if (!(Number(style.areaStrokeMinAreaPx) > 0)) return true;
  const area = netArea(project, feature);
  return area * scale * scale >= Number(style.areaStrokeMinAreaPx);
}

export function areaOutlinePaths(project, feature, style, scale, path, maskInterior = false) {
  const width = Number(style.areaStrokeWidthPx ?? 0);
  const halo = Number(style.areaInnerWidthPx || 0);
  if (!(width > 0 || halo > 0) || !areaOutlineVisible(project, feature, style, scale)) return [];
  const side = style.areaStrokePosition && style.areaStrokePosition !== 'center' ? style.areaStrokePosition : null;
  const passes = [];
  if (width > 0) passes.push({
    side,
    d: path,
    color: style.edgeColor || '#baa99b',
    // The mask removes the inside half of a centered SVG stroke.
    width: width * (side || maskInterior ? 2 : 1) / scale,
    opacity: Math.max(0, Math.min(1, style.areaStrokeOpacity ?? 1)),
    index: 1,
  });
  if (halo > 0) passes.push({
    index: 2, side: 'inside', width: 2 * halo / scale,
    opacity: Math.max(0, Math.min(1, style.areaStrokeOpacity ?? 1)), color: style.edgeColor || '#baa99b',
  });
  return passes;
}
