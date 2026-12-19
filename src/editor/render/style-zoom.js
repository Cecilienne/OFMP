import { osmZoom } from '../state/settings.js';
import { displayZoomOverride } from '../state/display-zoom.js';
import { areaIconArea } from './area-icon.js';
const plans = new WeakMap(),
  FACTOR = 156543.033928;

// Expensive layout remains quantized, but authored fractional starts/stops are
// real boundaries. Rendering and interaction use the same representative zoom
// on either side, rather than painting an integer cache and picking live rules.
export function styleLayoutScale(project, scale, layoutScale = scale, revision = 0) {
  if (displayZoomOverride() != null) return layoutScale;
  let plan = plans.get(project);
  if (!plan || plan.revision !== revision) {
    const starts = new Set(),
      ends = new Set(),
      number = (set, value) => {
        if (value != null && Number.isFinite(Number(value))) set.add(Number(value));
      };
    const text = (label) => {
      number(starts, label?.minZoom);
      number(ends, label?.maxZoom);
    };
    const ranges = (value) => {
      for (const r of Array.isArray(value) ? value : []) {
        if (!r || typeof r !== 'object') continue;
        number(starts, r.minZoom);
        if (r.maxZoom != null) number(starts, Math.floor(r.maxZoom) + 1);
        text(r.style?.label);
        marker(r.style?.areaIcon);
      }
    };
    const marker = (icon) => {
      number(starts, icon?.minZoom);
      number(ends, icon?.maxZoom);
    };
    const display = project.extensions?.display || {};
    Object.values(display.minZoom || {}).forEach((v) => number(starts, v));
    Object.values(display.maxZoom || {}).forEach((v) => number(ends, v));
    for (const style of Object.values(project.styles || {})) {
      text(style.label);
      marker(style.areaIcon);
    }
    Object.values(display.styleRanges || {}).forEach(ranges);
    const areaThresholds = new Map();
    for (const [id, list] of Object.entries(display.styleRanges || {}))
      for (const range of Array.isArray(list) ? list : []) if (Number(range?.style?.areaIcon?.minAreaPx) > 0) {
        if (!areaThresholds.has(id)) areaThresholds.set(id, new Set());
        areaThresholds.get(id).add(Number(range.style.areaIcon.minAreaPx));
      }
    for (const feature of project.features || []) {
      number(starts, feature.display?.minZoom);
      number(ends, feature.display?.maxZoom);
      text(feature.label);
      text(feature.style?.label);
      ranges(feature.styleRanges);
      const layerIcon = project.styles?.[feature.category]?.areaIcon, objectIcon = feature.style?.areaIcon;
      marker(objectIcon);
      if (feature.geometry !== 'polygon') continue;
      const layerThresholds = areaThresholds.get(feature.category);
      if (!layerThresholds && !(layerIcon?.minAreaPx > 0) && !(objectIcon?.minAreaPx > 0) && !feature.styleRanges?.length)
        continue;
      const thresholds = new Set(layerThresholds);
      if (layerIcon?.minAreaPx > 0) thresholds.add(Number(layerIcon.minAreaPx));
      if (objectIcon?.minAreaPx > 0) thresholds.add(Number(objectIcon.minAreaPx));
      for (const range of feature.styleRanges || []) {
        const threshold = Number(range.style?.areaIcon?.minAreaPx);
        if (threshold > 0) thresholds.add(threshold);
      }
      if (thresholds.size) {
        const area = areaIconArea(project, feature);
        if (area > 0)
          for (const threshold of thresholds)
            number(starts, Math.log2(FACTOR * Math.sqrt(threshold / area)) + 1e-8);
      }
    }
    plan = {
      revision,
      starts: [...starts].sort((a, b) => a - b),
      ends: [...ends].sort((a, b) => a - b),
    };
    plans.set(project, plan);
  }
  const actual = osmZoom(scale),
    base = Math.min(actual, osmZoom(layoutScale));
  let zoom = base;
  for (const start of plan.starts) {
    if (start > actual) break;
    if (start > zoom) zoom = start;
  }
  for (const end of plan.ends) {
    if (end >= actual) break;
    if (end >= zoom) zoom = Math.min(actual, end + 1e-8);
  }
  return 2 ** zoom / FACTOR;
}
