import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, categories } from '../../src/editor/model/model.js';
import { applyStyleBundle, builtInStylePreset } from '../../src/editor/model/style-io.js';
import { findSnap, commitSnap } from '../../src/editor/geometry/geometry.js';
import { drawing, featureStyle, lineWidth } from '../../src/editor/render/render.js';
import { labelLayout, arrowLayout } from '../../src/editor/render/tiles.js';
import { comparePaint } from '../../src/editor/geometry/paint-order.js';
import { zoomRangeDimensions } from '../../src/editor/ui/layer-style-editor.js';
import { category } from '../../src/editor/model/model.js';
import { resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { sourceCategory, authoredProperties } from '../../scripts/audit/osm-layer-rules.mjs';

const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
const textAudit = JSON.parse(fs.readFileSync('tests/fixtures/osm-text-style-audit.json', 'utf8'));
const scale = z => 2 ** z / 156543.033928;

test('z15 dense road labels retain several names instead of all being rejected', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const roads = [];
  for (let i = 0; i < 24; i++) {
    roads.push(addFeature(p, i % 6 === 0 ? 'secondary' : 'street', [
      { x: 0, y: i * 140 }, { x: 9000, y: i * 140 + (i % 3) * 12 },
    ], { name: `道路-${i}` }));
  }
  const marks = labelLayout(p, roads, scale(15), { x: 0, y: 0, w: 2400, h: 2400, x2: 2400, y2: 2400 });
  assert.ok(new Set(marks.map(mark => mark.id)).size >= 16, `z15 retained too few labels: ${new Set(marks.map(mark => mark.id)).size}/${roads.length}`);
});

test('smart snapping permits different land-use and building categories in the same family', () => {
  const p = createProject();
  const land = addFeature(p, 'park', [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }]);
  const retail = addFeature(p, 'commercial', [{ x: 100, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }]);
  const building = addFeature(p, 'building', [{ x: 400, y: 0 }, { x: 450, y: 0 }, { x: 450, y: 50 }]);
  const office = addFeature(p, 'building_office', [{ x: 500, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 100 }]);
  assert.equal(findSnap(p, { x: 100, y: 0 }, { source: land, tolerance: 5 }).targetId, retail.id);
  assert.equal(findSnap(p, { x: 500, y: 0 }, { source: building, tolerance: 5 }).targetId, office.id);
  const snapped = commitSnap(p, { x: 100, y: 0, targetId: retail.id, kind: 'node', nodeId: retail.nodes[0] }, land);
  assert.equal(snapped.id, retail.nodes[0]);
});

test('ordinary roads paint above building polygons', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const building = addFeature(p, 'building', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]);
  const road = addFeature(p, 'primary', [{ x: -20, y: 50 }, { x: 120, y: 50 }]);
  const svg = drawing(p, { scale: scale(16), labels: false });
  assert.ok(svg.indexOf(`data-id="${building.id}"`) < svg.indexOf(`data-id="${road.id}"`));
});

test('the shared paint order uses physical grade first, then roads above buildings at equal grade', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const building = addFeature(p, 'building', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]);
  const road = addFeature(p, 'primary', [{ x: -20, y: 50 }, { x: 120, y: 50 }]);
  const order = () => drawing(p, { scale: scale(16), labels: false });
  assert.ok(order().indexOf(`data-id="${building.id}"`) < order().indexOf(`data-id="${road.id}"`));
  road.level = -1;
  assert.ok(order().indexOf(`data-id="${road.id}"`) < order().indexOf(`data-id="${building.id}"`));
  road.level = 1;
  assert.ok(order().indexOf(`data-id="${building.id}"`) < order().indexOf(`data-id="${road.id}"`));
});

test('water is above land-use but below buildings, transport and markers at every physical grade', () => {
  const p = createProject();
  const water = addFeature(p, 'water', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]);
  const land = addFeature(p, 'park', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]);
  const building = addFeature(p, 'building', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]);
  const road = addFeature(p, 'primary', [{ x: -20, y: 50 }, { x: 120, y: 50 }]);
  const tunnel = addFeature(p, 'rail', [{ x: -20, y: 60 }, { x: 120, y: 60 }], { structure: 'tunnel' });
  const marker = addFeature(p, 'label_city', [{ x: 50, y: 50 }], { name: '城市' });
  assert.ok(comparePaint(water, land) > 0, 'water should cover land-use');
  for (const feature of [building, road, tunnel, marker])
    assert.ok(comparePaint(water, feature) < 0, `${feature.category} should paint over water`);
});

test('building names follow the official way_pixels threshold instead of appearing on every footprint', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const small = addFeature(p, 'building_commercial', [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 },
  ], { name: '小商铺' });
  const large = addFeature(p, 'building_commercial', [
    { x: 500, y: 0 }, { x: 1600, y: 0 }, { x: 1600, y: 1100 }, { x: 500, y: 1100 },
  ], { name: '大型商业建筑' });
  const marks = labelLayout(p, [small, large], scale(16), { x: -100, y: -100, w: 1900, h: 1300, x2: 1800, y2: 1200 });
  assert.equal(marks.some(mark => mark.id === small.id), false);
  assert.equal(marks.some(mark => mark.id === large.id), true);
  for (const c of categories.filter(c => c.group === '建筑' && c.geometry === 'polygon' && c.osm?.building)) {
    assert.equal(bundle.styles[c.id]?.label?.areaMinPx, 3000, `${c.id} missing way_pixels threshold`);
    assert.equal(bundle.styles[c.id]?.label?.haloColor, 'rgba(255,255,255,0.6)', `${c.id} missing official halo`);
  }
});

test('place names use authored per-zoom text styles and stop large administrative labels', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const city = addFeature(p, 'label_city', [{ x: 0, y: 0 }], { name: '城市' });
  assert.equal(resolvedTextStyle(p, city, 8).sizePx, 10);
  assert.equal(resolvedTextStyle(p, city, 10).sizePx, 13);
  assert.equal(resolvedTextStyle(p, city, 14).sizePx, 15);
  const country = addFeature(p, 'label_country', [{ x: 100, y: 0 }], { name: '国家' });
  const state = addFeature(p, 'label_state', [{ x: 200, y: 0 }], { name: '省域' });
  assert.equal(resolvedTextStyle(p, country, 10).maxZoom, 10);
  assert.equal(resolvedTextStyle(p, country, 11).maxZoom, 10);
  assert.equal(resolvedTextStyle(p, state, 12).maxZoom, 12);
  assert.equal(resolvedTextStyle(p, state, 13).maxZoom, 12);
});

test('plaza uses the pedestrian surface color at high zoom', () => {
  assert.equal(bundle.styles.plaza.color, bundle.styles.pedestrian.color);
});

test('zoom range appearance exposes geometry-specific fields instead of width for every layer', () => {
  assert.deepEqual(zoomRangeDimensions({ geometry: 'point' }, {}, {}), [['iconSizePx', '图标大小 / px']]);
  assert.deepEqual(zoomRangeDimensions({ geometry: 'polygon' }, {}, {}), [['areaStrokeWidthPx', '描边宽度 / px']]);
  assert.deepEqual(zoomRangeDimensions({ geometry: 'line' }, { allowWidth: false }, { widthPx: 2 }), [['widthPx', '线宽 / px']]);
  assert.deepEqual(zoomRangeDimensions({ geometry: 'line' }, { allowWidth: true }, { widthM: 8 }),
    [['widthM', '宽度 / m'], ['screenFloorPx', '自定义最小屏幕宽度 / px']]);
});

test('the icon tab provides the same simplification controls used by zoom ranges', () => {
  const source = fs.readFileSync(new URL('../../src/editor/ui/layer-style-editor.js', import.meta.url), 'utf8');
  assert.match(source, /bind\('iconShape',\s*'图标形状'/);
  assert.doesNotMatch(source, /iconSimplifyZoom|iconSimplifyShape/);
  assert.match(source, /rangeChoicesFromControls\(\[basic, strokes, areaIcons, text, references\], bindings\)/);
});

test('OSM one-way arrows carry the road-specific arrow color from the active style', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const f = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 5000, y: 0 }], { properties: { oneway: 'yes' } });
  const marks = arrowLayout(p, f, scale(17));
  assert.ok(marks.length);
  assert.equal(marks[0].color, '#543800');
});

test('feature catalog remains classification-only, including plaza and platform', () => {
  for (const feature of categories) {
    for (const key of ['color', 'width', 'widthM', 'widthPx', 'minZoom', 'icon', 'sizePx', 'weight'])
      assert.equal(Object.prototype.hasOwnProperty.call(feature, key), false, `${feature.id} contains paint data ${key}`);
  }
  assert.equal(categories.find(f => f.id === 'plaza')?.osm.highway, 'pedestrian');
  assert.equal(categories.find(f => f.id === 'platform_area')?.osm.railway, 'platform');
});

test('unsupported highway=busway is not presented as a styled OSM layer', () => {
  for (const id of ['busway', 'escape', 'corridor', 'via_ferrata', 'proposed', 'other_road', 'rail_abandoned', 'bus', 'air',
    'civic_admin', 'greenfield', 'industrial_port', 'logging', 'plantation',
    'fairground', 'winter_sports', 'peat_cutting']) {
    assert.equal(categories.some((c) => c.id === id), false, `${id} should not be exposed without an OSM rule`);
    assert.equal(bundle.styles[id], undefined, `${id} should not have a placeholder style`);
  }
  assert.equal(bundle.styles.bus_guideway.color, '#6699ff');
  for (const id of ['hospital_area', 'university', 'college', 'kindergarten', 'parking', 'prison', 'marketplace'])
    assert.equal(category(id).osm.amenity, id === 'hospital_area' ? 'hospital' : id);
});

test('land-use labels are audited against the official polygon text layers', () => {
  const samples = ['park', 'commercial', 'farmland', 'residential', 'wetland', 'plaza', 'reservoir'];
  for (const id of samples) {
    const mapping = sourceCategory(category(id));
    const hasOfficialText = [4, 8, 10, 14, 17].some((zoom) =>
      mapping.layers.some((layer) => authoredProperties(mapping, zoom, layer, { way_pixels: 65536 }).result['text-name']),
    );
    assert.ok(hasOfficialText, `${id} has no mapped OSM text rule: ${mapping.layers.join(', ')}`);
  }
});

test('land-use base text styles match the first official Carto text rule', () => {
  const p=createProject();applyStyleBundle(p,bundle,{replace:true});
  const rows = textAudit.rows.filter((row) => ['用地','水系'].includes(category(row.id)?.group));
  for (const row of rows) {
    const sample = row.samples.find((item) => item.expected?.sizePx);
    if (!sample) continue;
    const expected = sample.expected;
    const actual = resolvedTextStyle(p,{category:row.id,geometry:category(row.id).geometry,style:{},nodes:[]},sample.zoom);
    assert.equal(Number(actual.minZoom), sample.zoom, `${row.id} text min zoom`);
    for (const key of ['sizePx', 'color', 'haloColor', 'haloPx', 'wrapWidthPx', 'lineSpacing', 'position', 'weight', 'fontStyle']) {
      if (expected[key] == null || (typeof expected[key] === 'number' && !Number.isFinite(expected[key]))) continue;
      assert.equal(actual[key], expected[key], `${row.id} text ${key}`);
    }
  }
});

test('fixed-width line styles keep their configured screen width at every zoom', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const fixed = ['rail', 'rail_branch', 'rail_industrial', 'narrow_gauge', 'light_rail', 'metro', 'tram', 'footway', 'cycleway', 'boundary_country'];
  for (const id of fixed) {
    const f = addFeature(p, id, [{ x: 0, y: 0 }, { x: 10000, y: 0 }]);
    for (const zoom of [4, 8, 10, 12, 14, 16, 18, 20]) {
      const s = featureStyle(p, f, scale(zoom));
      if (!(Number(s.widthPx) > 0) || s.renderMode !== 'line') continue;
      const expected = Number(s.widthPx);
      const actual = lineWidth(p, f, scale(zoom)) * scale(zoom);
      assert.ok(Math.abs(actual - expected) < 1e-6, `${id} z${zoom}: ${actual}px != ${expected}px`);
    }
  }
});

test('every locked fixed-width line renders the configured pixel width across zoom bands', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const fixed = categories.filter((c) => c.geometry === 'line' && p.extensions.stylePolicies?.[c.id]?.allowWidth === false);
  for (const c of fixed) {
    const f = addFeature(p, c.id, [{ x: 0, y: 0 }, { x: 1000, y: 0 }]);
    for (const zoom of [4, 8, 10, 12, 14, 16, 18, 20]) {
      const minZoom = Number(p.extensions.display.minZoom?.[c.id] ?? c.minZoom ?? 0);
      const maxZoom = Number(p.extensions.display.maxZoom?.[c.id] ?? 24);
      if (zoom < minZoom || zoom > maxZoom) continue;
      const s = featureStyle(p, f, scale(zoom));
      if (!(Number(s.widthPx) > 0)) continue;
      // Pattern-only Carto symbols (cliff/ridge) are tiled SVG marks rather
      // than strokes; their pixel envelope is audited by the pattern tests.
      if (s.linePattern?.svg) continue;
      const svg = drawing(p, {
        scale: scale(zoom), layoutScale: scale(zoom), labels: false,
        viewport: { x: -100, y: -100, w: 1200, h: 200, x2: 1100, y2: 100 },
      });
      const group = svg.match(new RegExp(`<g data-id="${f.id}"[\\s\\S]*?</g>`))?.[0];
      assert.ok(group, `${c.id} has no rendered fixed-width group at z${zoom}`);
      const match = group.match(/stroke-width="([0-9.]+)"/);
      assert.ok(match, `${c.id} has no stroke width at z${zoom}`);
      const actual = Number(match[1]) * scale(zoom);
      assert.ok(Math.abs(actual - Number(s.widthPx)) < 1e-5,
        `${c.id} z${zoom}: rendered ${actual}px != configured ${s.widthPx}px`);
    }
  }
});

test('a non-road line with an explicit pixel width stays fixed even without renderMode', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  p.styles.custom_line = { color: '#123456', widthPx: 7 };
  const f = addFeature(p, 'custom_line', [{ x: 0, y: 0 }, { x: 1000, y: 0 }]);
  for (const zoom of [6, 12, 18])
    assert.ok(Math.abs(lineWidth(p, f, scale(zoom)) * scale(zoom) - 7) < 1e-9);
});

test('one-way markers default to z17 and use the OSM thin filled marker form', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const f = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 12000, y: 0 }], { properties: { oneway: 'yes' } });
  assert.equal(arrowLayout(p,f,scale(16)).length,0,'project default starts at z17');
  assert.ok(arrowLayout(p, f, scale(17)).length);
  const svg = drawing(p, { scale: scale(17), layoutScale: scale(17), labels: false, viewport: { x: -100, y: -100, w: 12200, h: 200, x2: 12100, y2: 100 } });
  assert.match(svg, /data-direction="[^"]+"[^>]*d="M-6 -0\.5H1V-2\.5L6 0L1 2\.5V0\.5H-6Z"[^>]*fill="/);
  assert.doesNotMatch(svg, /data-direction="[^"]+"[^>]*stroke=/);
});

test('applying the OSM preset replaces stale ranges and layer paint', () => {
  const p = createProject();
  p.styles.primary = { ...p.styles.primary, label: { ...p.styles.primary.label, sizePx: 99, color: '#123456' } };
  p.extensions.display.styleRanges.primary = [{ minZoom: 0, maxZoom: 24, style: { color: '#123456', widthM: 99 } }];
  applyStyleBundle(p, builtInStylePreset(p, 'osm'));
  assert.deepEqual(p.styles.primary, bundle.styles.primary);
  assert.deepEqual(p.extensions.display.styleRanges.primary, bundle.display.styleRanges.primary);
});
