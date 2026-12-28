import { transportRank } from '../state/settings.js';
import { category } from '../model/model.js';
import { isRail } from '../model/catalog.js';
import { lineFamily, resolvedStyle } from '../model/style-resolver.js';

// Appearance and topology keep the real structure. Only painter planes use
// the authored remapping, shared by all line families and structure fragments.
export const paintStructure = (project, feature, zoom = null) => {
  return structureForStyle(feature, project ? resolvedStyle(project, feature, zoom) : feature?.style);
};
function structureForStyle(feature, style) {
  // Explicit painter classes replace legacy structure remapping. Physical
  // structure still controls bridges, deck geometry and topology.
  return (
    (style?.paintClass && style.paintClass !== 'default' ? null : style?.occlusionStructure) ||
    feature?.structure ||
    'ground'
  );
}

// Structure is the primary vertical band; level only orders objects within it.
export const structureRank = (structure) =>
  structure === 'tunnel' ? -1 : ['bridge', 'elevated'].includes(structure) ? 1 : 0;
export const compareGrade = (a, b) =>
  structureRank(a.structure) - structureRank(b.structure) || (a.level || 0) - (b.level || 0);
export const gradeKey = (f) => `${structureRank(f.structure)}:${f.level || 0}`;
export const PAINT_CLASSES = Object.freeze([
  ['bottom', '置底'],
  ['above-images', '置底但高于图片'],
  ['land', '用地'],
  ['water', '水系'],
  ['entity', '实体'],
  ['administrative', '行政区划'],
  ['below-icons', '置顶但低于点图标'],
  ['top', '置顶'],
]);
const order = {
  bottom: 0, 'above-images': 1, land: 2, water: 3, entity: 4,
  administrative: 6, 'below-icons': 7, top: 9,
};
const legacyEntities = ['building', 'road', 'rail'];
const pointClasses = new Set(['marker', 'land', 'water', 'administrative', 'entity', ...legacyEntities]);
export const POINT_ICON_PAINT_BAND = 8;
const stationLayers = new Set(['rail_station', 'rail_halt', 'metro_station', 'tram_stop', 'platform_area', 'platform_point']);
const railwayForeground = (f, context) => context?.railwayEditing &&
  (isRail(f.category) || stationLayers.has(f.category));

function normalizePaintClass(value) {
  if (legacyEntities.includes(value)) return 'entity';
  if (value === 'marker') return 'below-icons';
  return Object.hasOwn(order, value) ? value : null;
}

export const validPaintClass = (value) =>
  value === 'default' || value === 'marker' || legacyEntities.includes(value) || Object.hasOwn(order, value);

export function migrateGeometryPaintClass(style, ranges) {
  const update = (record) => {
    if (legacyEntities.includes(record?.paintClass) || record?.paintClass === 'marker')
      record.paintClass = normalizePaintClass(record.paintClass);
  };
  const updateStyle = (record) => {
    update(record);
    if (record?.structureStyles)
      for (const branch of Object.values(record.structureStyles)) update(branch);
  };
  updateStyle(style);
  if (Array.isArray(ranges)) for (const range of ranges) updateStyle(range?.style);
}

export const paintClass = (f, project = null, zoom = null, context = null) => {
  const style = project ? resolvedStyle(project, f, zoom) : f.style;
  return classForStyle(f, project, style, context);
};

// Preserve category defaults when detaching a style. Waterways retain their
// structure-dependent default, unless the user explicitly assigned a plane.
export function retainPaintClass(style, source, project) {
  if (source.geometry === 'line' && style.lineFamily === 'water') return;
  style.paintClass = paintClass(source, project);
}

function classForStyle(f, project, style, context) {
  if (f.geometry !== 'point' && railwayForeground(f, context)) return 'top';
  const authored = style?.paintClass;
  // Keep the painter planes already stored on point and text objects.
  if (f.geometry === 'point') return pointClasses.has(authored) ? authored : 'marker';
  const chosen = normalizePaintClass(authored);
  if (chosen) return chosen;
  const layer = category(f.category, project);
  if (layer?.group === '行政区划' || layer?.osm?.boundary === 'administrative' ||
      String(f.category || '').startsWith('boundary_')) return 'administrative';
  if (f.category === 'power_line') return 'administrative';
  if (trafficArea(f)) return 'entity';
  // A transparent military overlay can cross buildings. A solid land fill
  // (including older saved styles) must remain underneath them.
  if (f.category === 'military' && (style?.fillPattern || style?.fillOpacity < 1 || style?.opacity < 1))
    return 'entity';
  if (f.category === 'glacier') return 'water';
  if (layer?.group === '水系' || (f.geometry === 'line' && style?.lineFamily === 'water')) {
    if (f.geometry === 'line' && structureRank(f.structure) > 0) return 'entity';
    return 'water';
  }
  if (layer?.group === '用地' && !f.extensions?.roadSurface && !f.extensions?.smartPart?.role?.startsWith('junction-'))
    return 'land';
  return 'entity';
}

const bandFor = (kind) => order[kind] ?? (kind === 'marker' ? POINT_ICON_PAINT_BAND : order.entity);
export const paintBand = (f, project = null, zoom = null, context = null) => bandFor(paintClass(f, project, zoom, context));

// Return one total order for both drawing and picking. Structure fragments
// use their own grade, never the height of the unsplit source path.
export const trafficArea = f => f.geometry === 'polygon' &&
  (f.category === 'platform_area' || f.category === 'plaza');

// Viewport simplification discards offscreen bends. Preserve the area of the
// original geometry on the transient copy, never on the saved feature.
export const sourceArea = Symbol('source area');
export function netArea(project, f) {
  if (f[sourceArea] !== undefined) return f[sourceArea];
  // Translate to the first vertex to avoid cancellation at world coordinates.
  function area(ids) {
    if (!ids?.length) return 0;
    const origin = project.nodes[ids[0]];
    if (!origin) return 0;
    let prev = origin, sum = 0;
    for (let i = 1; i < ids.length; i++) {
      const next = project.nodes[ids[i]];
      if (!next) return 0;
      sum += (prev.x - origin.x) * (next.y - origin.y) - (prev.y - origin.y) * (next.x - origin.x);
      prev = next;
    }
    return Math.abs(sum) / 2;
  }
  let total = area(f.nodes);
  for (const hole of f.holes || []) total -= area(hole);
  return Math.max(0, total);
}

const belowRoads = new Set(['fence','wall','hedge','retaining_wall','city_wall','cliff','ridge','arete',
  'embankment']);
function detailOrder(f, layer, kind, style) {
  const id = f.category;
  if (kind === 'water') {
    if (id === 'sea' || id === 'island') return 0;
    if (id === 'mud') return 3;
    return f.geometry === 'line' ? 1 : 2;
  }
  if (kind === 'administrative') {
    if (id === 'power_line') return 1;
    if (id === 'nature_reserve') return 2;
    return -Number(layer?.osm?.admin_level || 0);
  }
  if (id === 'groyne' || id === 'breakwater') return -6;
  if (id === 'bridge_area') return -5;
  if (id === 'military') return -4;
  if (belowRoads.has(id)) return -3;
  if (id === 'ferry') return -2;
  if (trafficArea(f)) return -1;
  if (id === 'taxiway') return 3;
  if (id === 'runway') return 4;
  if (f.geometry === 'line' && lineFamily(f, style || {}) === 'rail') return 2;
  return 0;
}

function paintKey(f, project, zoom, context) {
  const layer = category(f.category, project);
  const level = f.level || 0;
  const style = project ? resolvedStyle(project, f, zoom) : f.style;
  const kind = classForStyle(f, project, style, context);
  const rank = structureRank(project ? structureForStyle(f, style) : f.structure);
  const building = kind === 'entity' && layer?.group === '建筑' && !trafficArea(f);
  // Keep negative ground levels behind ordinary buildings, and show tunnel
  // markings over building footprints without raising them above surface roads.
  let grade = rank;
  if (kind === 'entity' && !rank && level < 0) grade = -3;
  if (!rank && !level && (building || f.category === 'groyne' || f.category === 'breakwater')) grade = -2;
  const surface = f.extensions?.roadSurface || f.extensions?.smartPart?.role;
  const detail = surface === 'junction-surface' ? -0.5 :
    surface === 'junction-island' ? 0.5 : detailOrder(f, layer, kind, style);
  const byArea = f.geometry === 'polygon';
  return [
    bandFor(kind),
    Number(f.geometry === 'point' && !!railwayForeground(f, context)),
    grade, level, detail,
    byArea && project?.nodes ? -netArea(project, f) : 0,
    f.geometry === 'line' ? transportRank(f.category) : 0,
  ];
}
function compareKeys(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
export const comparePaint = (a, b, project = null, zoom = null, context = null) =>
  compareKeys(paintKey(a, project, zoom, context), paintKey(b, project, zoom, context));

export function preparedPaintOrder(project = null, zoom = null, context = null) {
  const keys = new WeakMap();
  const key = (f) => {
    if (!keys.has(f)) keys.set(f, paintKey(f, project, zoom, context));
    return keys.get(f);
  };
  return (a, b) => compareKeys(key(a), key(b));
}
