// Category -> official Carto layer and SQL-derived attributes. Thresholds are
// read from project.mml AND MSS, never from the preset being audited.
import fs from 'node:fs';
import { categories } from "../../src/editor/model/model.js";
import { readCarto, properties } from "./osm-carto-source.mjs";
export const sourceDirectory = 'test-fixtures/osm-carto-source';
export const carto = readCarto(sourceDirectory);
const mml = fs.readFileSync(`${sourceDirectory}/project.mml`, 'utf8');
export const layerBounds = new Map([...mml.matchAll(/^  - id: ([\w-]+)\r?\n([\s\S]*?)(?=^  - id: |$(?![\s\S]))/gm)].map(m => [
  '#' + m[1], { min: Number(m[2].match(/^      minzoom: (\d+)/m)?.[1] ?? 0), max: Number(m[2].match(/^      maxzoom: (\d+)/m)?.[1] ?? 24) },
]));
const supplementaryTags = {
  residential: { landuse: 'residential' }, park: { leisure: 'park' }, industrial: { landuse: 'industrial' },
  education: { amenity: 'school' }, river: { waterway: 'river' }, water: { natural: 'water' },
  ferry: { route: 'ferry' }, rail_preserved: { railway: 'rail', preserved: 'yes' },
};
export function sourceCategory(c) {
  const tags = supplementaryTags[c.id] || c.osm || {};
  const [key, value] = Object.entries(tags)[0] || [];
  const attrs = { ...tags, name: '样例文字', ref: 'A1', feature: key === 'shop' ? 'shop' : `${key}_${value}`, int_access: 'yes',
    int_surface: 'paved', int_intermittent: 'no', int_bridge_tunnel: 'no', is_building: 'no', service: 'INT-normal',
    station: c.id === 'metro_station' ? 'subway' : null, information: c.id === 'information' ? 'board' : null };
  let layers = [], note = '';
  if (c.id.startsWith('label_')) {
    const place = c.id.slice(6);
    if (place === 'poi') return { tags: {}, attrs, layers, note: '兴趣点是编辑器泛化文字分类，没有唯一 OSM 标签。' };
    attrs.place = place;
    // OSM SQL category=1 is city/town, category=2 is village. City/town score
    // depends on population + capital rank; enumerate that condition below.
    attrs.category = place === 'city' ? 1 : 2;
    attrs.score = place === 'city' ? 100000 : 1000;
    layers = place === 'country' ? ['#country-names'] : place === 'state' ? ['#state-names'] :
      ['city', 'town'].includes(place) ? ['#placenames-medium', '#placenames-small'] : ['#placenames-small'];
    note = ['country', 'state'].includes(place) ? '还受行政区域像素面积限制。' :
      ['city', 'town'].includes(place) ? '还受人口与首府加权得分限制；表中列首个可显示级别。' : '';
    return { tags: { place }, attrs, layers, note };
  }
  if (c.geometry === 'point') {
    layers = ['station', 'halt', 'tram_stop', 'subway_entrance'].includes(tags.railway) || tags.aerialway === 'station'
      ? ['#stations'] : c.id === 'tree' ? ['#trees'] :
      c.id === 'power_tower' ? ['#power-towers'] : c.id === 'rail_crossing' ? ['#railway-crossings'] :
      ['#amenity-points', '#amenity-low-priority', '#text-point', '#text-low-priority'];
  } else if (c.group === '路网' || c.id === 'footbridge') {
    attrs.link = value?.endsWith('_link') ? 'yes' : 'no';
    if (attrs.link === 'yes') attrs.feature = `highway_${value.slice(0, -5)}`;
    layers = ['#roads-low-zoom', '#roads-fill', '#roads-casing',
      ...(tags.highway && ['footway', 'cycleway', 'path', 'track', 'steps'].includes(tags.highway)
        ? ['#paths-text-name'] : ['#roads-text-name'])];
    if (c.id === 'construction') note = '未指定 construction 子类型，使用 OSM 通用在建道路规则。';
  } else if (tags.railway && c.geometry === 'line') {
    layers = ['#roads-low-zoom', '#roads-fill', '#railways-text-name'];
    if (tags.preserved === 'yes') layers = ['#roads-fill'];
  } else if (tags.aeroway && c.geometry === 'line') layers = ['#aeroways'];
  else if (tags.route === 'ferry') layers = ['#ferry-routes', '#ferry-routes-text'];
  else if (tags.waterway && c.geometry === 'line') {
    layers = ['#water-lines', '#water-lines-text', ...(tags.waterway === 'river' ? ['#water-lines-low-zoom'] : [])];
  } else if (tags.admin_level) layers = ['#admin-low-zoom', '#admin-mid-zoom', '#admin-high-zoom'];
  else if (['cliff','ridge','arete'].includes(tags.natural) || tags.man_made === 'embankment') layers = ['#cliffs'];
  else if (['groyne','breakwater'].includes(tags.man_made)) layers = ['#piers-line'];
  else if (['pipeline','goods_conveyor'].includes(tags.man_made)) layers = ['#aerialways'];
  else if (tags.power === 'line') layers = ['#power-line'];
  else if (tags.barrier && c.geometry === 'line') layers = ['#barriers'];
  else if (c.id === 'platform_area') layers = ['#highway-area-casing', '#highway-area-fill', '#roads-area-text-name'];
  else if (c.id === 'bridge_area') layers = ['#bridge'];
  else if (c.group === '建筑') layers = ['#buildings', '#building-text'];
  else if (c.geometry === 'polygon') {
    // Carto paints polygon labels in the point-text layers using
    // ST_PointOnSurface. Keeping these layers in the audit is important:
    // the fill layer alone says nothing about whether a named land-use area
    // receives a label at z10+.
    layers = ['#landcover-low-zoom', '#landcover', '#landuse-overlay', '#text-poly-low-zoom', '#text-point'];
    if (tags.natural === 'water' || tags.natural === 'glacier' || ['reservoir', 'basin'].includes(tags.landuse)) layers = ['#water-areas', '#text-poly-low-zoom', '#text-point'];
    if (tags.highway === 'pedestrian' && tags.area === 'yes') layers.push('#roads-area-text-name');
    if (tags.leisure === 'marina') layers.push('#marinas-area');
    if (tags.leisure === 'nature_reserve') layers.push('#protected-areas');
    if (tags.natural === 'wetland') { attrs.int_wetland = 'yes'; layers.push('#landcover-area-symbols'); }
    if (tags.natural === 'mud') layers.push('#landcover-area-symbols');
    const lowLanduse = ['forest', 'farmland', 'residential', 'commercial', 'retail', 'industrial', 'meadow', 'grass', 'village_green', 'vineyard', 'orchard'];
    const lowNatural = ['wood', 'sand', 'scree', 'shingle', 'bare_rock', 'heath', 'grassland', 'scrub'];
    if (!lowLanduse.includes(tags.landuse) && !lowNatural.includes(tags.natural)) layers = layers.filter(layer => layer !== '#landcover-low-zoom');
  }
  if (!key || !value) layers = [];
  if (c.id === 'education') note = '泛化教育用地按 amenity=school；不同教育标签各自有规则。';
  return { tags, attrs, layers, note };
}
export function authoredProperties(mapping, zoom, layer, extras = {},keys=null) {
  const bounds = layerBounds.get(layer);
  if (!bounds || zoom < bounds.min || zoom > bounds.max) return { result: {}, origins: {} };
  return properties(carto, { ...mapping.attrs, zoom, ...extras }, layer,keys);
}
export function numberValue(value, depth = 0) {
  if (depth > 12 || value == null) return NaN;
  const expression = String(value).replace(/@[\w-]+/g, name => `(${numberValue(carto.variables.get(name), depth + 1)})`);
  if (!/^[\d.\s()+*/eE-]+$/.test(expression)) return NaN;
  try { return Function(`"use strict";return (${expression})`)(); } catch { return NaN; }
}
export function displayAudit() {
  return categories.map(c => {
    const mapping = sourceCategory(c), observations = [];
    for (let zoom = 0; zoom <= 22; zoom++) for (const layer of mapping.layers) {
      // Area thresholds are part of OSM rules. Earliest possible display is
      // evaluated over their explicit buckets, not a guessed area threshold.
      const samples = c.geometry === 'polygon' || c.id.startsWith('label_') ? [0.01, 1, 4, 64, 1024, 4096, 65536] : [64];
      for (const way_pixels of samples) {
        const { result, origins } = authoredProperties(mapping, zoom, layer, { way_pixels });
        const paintKeys = c.id.startsWith('label_') ? ['text-name', 'shield-name'] : c.geometry === 'polygon' ? ['polygon-fill', 'polygon-pattern-file', ...Object.keys(result).filter(key=>/(^|\/)line-color$/.test(key))] :
          c.geometry === 'point' ? ['marker-file', 'marker-width'] : ['line-pattern-file',...Object.keys(result).filter(key => /(^|\/)line-color$/.test(key))];
        const key = paintKeys.find(key => result[key] && result[key] !== 'none' &&
          !(c.geometry === 'line' && origins[key]?.includes('::halo')));
        if (key) observations.push({ zoom, source: origins[key], key, value: result[key], area: way_pixels });
      }
    }
    let first = observations[0];
    // Some point categories have an authored name but no symbol at all.
    // Retain that distinction rather than inventing a point-icon threshold.
    if (!first && c.geometry === 'point' && !c.id.startsWith('label_')) for (let zoom=0;zoom<=22&&!first;zoom++) {
      for (const layer of ['#text-point', '#text-low-priority']) {
        const {result,origins}=authoredProperties(mapping,zoom,layer,{way_pixels:64});
        if (result['text-name']) { first={zoom,source:origins['text-name']};break; }
      }
    }
    const constraints = [...new Set(observations.flatMap(o => o.source?.match(/\[(?:way_pixels|score|population)[^\]]+\]/g) || []))];
    return { id: c.id, name: c.name, group: c.group, geometry: c.geometry, tags: mapping.tags,
      minZoom: first?.zoom ?? null, source: first?.source ?? null, constraints, note: mapping.note,
      status: !mapping.layers.length ? 'editor-only' : first ? 'authored' : 'no-carto-symbol' };
  });
}
