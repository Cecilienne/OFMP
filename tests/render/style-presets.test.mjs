import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import { builtInStylePreset, validateStyleBundle, styleBundle, applyStyleBundle } from "../../src/editor/model/style-io.js";
import { drawing } from "../../src/editor/render/render.js";
import { lineWidth } from "../../src/editor/render/render.js";
import { labelLayout } from "../../src/editor/render/tiles.js";
import { geometryPaintedAtZoom, VectorTileCache } from "../../src/editor/render/tiles.js";
import { STYLE_PRESETS } from "../../src/editor/model/style-resource.js";
import { applyLayerStyleEdit } from '../../src/editor/model/layer-style-edit.js';
import { BASE_CATEGORIES } from '../../src/editor/model/catalog.js';

test('preset resources have no generated JavaScript style copy', () => {
  assert.equal(fs.existsSync('src/editor/model/style-presets.js'), false);
  for (const name of fs.readdirSync('scripts/build')) {
    if (!name.endsWith('.mjs')) continue;
    assert.doesNotMatch(fs.readFileSync('scripts/build/' + name, 'utf8'), /writeFile(?:Sync)?\([^\n]*style-presets\.js/);
  }
});

test('all built-in presets show crossings from z18, after traffic signals', () => {
  for (const preset of ['osm-carto', 'gray', 'dark', 'bright']) {
    const project = createProject();
    const style = JSON.parse(fs.readFileSync(`assets/style-presets/${preset}.style`, 'utf8'));
    applyStyleBundle(project, style, { replace: true });
    const crossing = addFeature(project, 'crossing', [{ x: 50, y: 50 }]);
    const signal = addFeature(project, 'traffic_signals', [{ x: 100, y: 100 }]);
    assert.equal(geometryPaintedAtZoom(project, crossing, 17.99), false, preset);
    assert.equal(geometryPaintedAtZoom(project, crossing, 18), true, preset);
    assert.equal(geometryPaintedAtZoom(project, signal, 17), true, preset);
  }
});
import { createPlanet } from "../../src/planet/project.js";
import { resolvedStyle,resolvedTextStyle } from "../../src/editor/model/style-resolver.js";
import { propertyFields } from "../../src/editor/model/properties.js";
import { transferObjects } from "../../src/editor/geometry/object-edit.js";

test('inline icon root paint attributes survive sanitization instead of turning black', () => {
  const p = createProject();
  addFeature(p, 'cafe', [{ x: 100, y: 100 }]);
  p.extensions.display.minZoom.cafe = 0;
  p.styles.cafe = { color: '#734a08', iconSvg: '<svg viewBox="0 0 14 14" fill="#734a08" stroke="#0092da" stroke-width="1.5"><path d="M0 0H14V14Z"/></svg>' };
  const svg = drawing(p, { scale: zoomScale(18), labels: false });
  assert.match(svg, /data-style-icon="svg"[^>]*fill="#734a08"/);
  assert.match(svg, /data-style-icon="svg"[^>]*stroke="#0092da"/);
});

test('point style ranges can switch from a dot to the formal SVG icon', () => {
  const p = createProject();
  addFeature(p, 'cafe', [{ x: 100, y: 100 }]);
  p.extensions.display.minZoom.cafe = 0;
  p.styles.cafe = { color: '#c77400', iconSizePx: 14, iconSvg: '<svg viewBox="0 0 14 14"><path d="M0 0H14V14Z"/></svg>' };
  p.extensions.display.styleRanges.cafe = [
    { minZoom: 12, maxZoom: 16.999, style: { iconVisible: true, iconShape: 'circle', iconSizePx: 4 } },
    { minZoom: 17, maxZoom: 24, style: { iconVisible: true, iconShape: 'custom', iconSizePx: 14 } },
  ];
  const low = drawing(p, { scale: zoomScale(16), labels: false });
  const high = drawing(p, { scale: zoomScale(17), labels: false });
  assert.match(low, /<circle r="2"/);
  assert.match(high, /data-style-icon="svg"/);
});

test('point styles use one icon with a configurable low-zoom simplification', () => {
  const p = createProject();
  addFeature(p, 'cafe', [{ x: 100, y: 100 }]);
  p.extensions.display.minZoom.cafe = 0;
  p.styles.cafe = {
    color: '#c77400',
    iconSizePx: 14,
    iconShape: 'custom',
    iconSvg: '<svg viewBox="0 0 14 14"><path d="M0 0H14V14H0Z"/></svg>',
  };
  p.extensions.display.styleRanges.cafe = [
    { minZoom: 0, maxZoom: 16, style: { iconVisible: true, iconShape: 'square' } },
  ];
  const low = drawing(p, { scale: zoomScale(16), labels: false });
  const high = drawing(p, { scale: zoomScale(17.01), layoutScale: zoomScale(16), labels: false });
  assert.match(low, /data-icon-shape="square"/);
  assert.doesNotMatch(low, /data-style-icon="svg"/);
  assert.match(high, /data-style-icon="svg"/);
});

test('legacy point and parking appearances migrate once to editable zoom rules', () => {
  const p = createProject();
  p.extensions.display.minZoom.cafe = 0;
  p.styles.cafe = { color: '#c77400', iconSimplifyShape: 'square', iconSimplifyZoom: 17 };
  p.extensions.display.styleRanges.cafe = [
    { minZoom: 16, maxZoom: 16, style: { iconMode: 'formal', iconSimplifyZoom: 0 } },
  ];
  p.styles.parking.areaIcon = { enabled: true, minZoom: 17, largeAreaEnabled: true, largeAreaMinZoom: 14, largeAreaPixels: 750 };
  p.extensions.display.styleRanges.parking = [];
  validateProject(p);
  assert.equal(p.styles.cafe.iconShape, 'custom');
  assert.equal(p.styles.cafe.iconSimplifyZoom, undefined);
  assert.deepEqual(p.extensions.display.styleRanges.cafe, [{ minZoom: 0, maxZoom: 15, style: { iconShape: 'square' } }]);
  assert.equal(p.styles.parking.areaIcon.minZoom, 14);
  assert.deepEqual(p.extensions.display.styleRanges.parking, [{ minZoom: 14, maxZoom: 16, style: { areaIcon: { minAreaPx: 750 } } }]);
  const saved = JSON.stringify(p);
  validateProject(p);
  assert.equal(JSON.stringify(p), saved);
});

test('opening a project repairs the fixed-width stock plaza but keeps an authored width rule', () => {
  const broken = () => {
    const p = createProject();
    p.styles.plaza.edgeColor = '#808080';
    p.styles.plaza.areaStrokeWidthPx = 1;
    p.extensions.display.styleRanges.plaza = p.extensions.display.styleRanges.plaza
      .filter(range => range.style.areaStrokeWidthPx === undefined);
    return p;
  };
  const p = validateProject(broken());
  assert.equal(p.styles.plaza.edgeColor, p.styles.pedestrian.edgeColor);
  assert.equal(p.styles.plaza.areaStrokeWidthPx, 0.8);
  assert.ok(p.extensions.display.styleRanges.plaza.some(range => range.style.areaStrokeWidthPx === 0.6));
  const edited = broken();
  edited.extensions.display.styleRanges.plaza.push({ minZoom: 16, maxZoom: 17, style: { areaStrokeWidthPx: 3 } });
  validateProject(edited);
  assert.equal(edited.styles.plaza.areaStrokeWidthPx, 1);
  assert.ok(edited.extensions.display.styleRanges.plaza.some(range => range.style.areaStrokeWidthPx === 3));
});

test('explicit tunnel surface color is used literally and its casing has a separate pattern', () => {
  const p = createProject();
  const f = addFeature(p, 'primary', points([0, 0], [1000, 0]));
  f.structure = 'tunnel';
  p.styles.primary = { structureStyles: { tunnel: { color: '#fbe7c5', pattern: 'solid', edgeColor: '#808080', casingPattern: 'dashed', casingDashArray: [4, 2], dashUnits: 'px' } } };
  const svg = drawing(p, { scale: 2, labels: false });
  assert.match(svg, /stroke="#fbe7c5"/);
  assert.match(svg, /stroke="#808080"[^>]*stroke-dasharray="2 1"/);
});

const points = (...pairs) => pairs.map(([x, y]) => ({ x, y }));
const zoomScale = (z) => 2 ** z / 156543.033928;

function fixture() {
  const p = createProject();
  p.extent = { width: 12000, height: 8000 };
  addFeature(p, 'park', points([300, 300], [11600, 300], [11600, 2200], [300, 2200]));
  addFeature(p, 'water', points([4200, 700], [7600, 700], [7600, 1800], [4200, 1800]));
  addFeature(p, 'building', points([7000, 3000], [8500, 3000], [8500, 4300], [7000, 4300]));
  addFeature(p, 'motorway', points([200, 5200], [3500, 4400], [6200, 5200], [11800, 4000]), { name: '高速公路' });
  addFeature(p, 'primary', points([200, 6000], [4000, 6000], [11800, 6500]), { name: '主干道' });
  const rail = addFeature(p, 'rail', points([800, 900], [3500, 3000], [8000, 3000], [11200, 1800]), { name: '铁路' });
  rail.spans = [{ id: 'rail-bridge', kind: 'bridge', from: rail.nodes[1], to: rail.nodes[2], level: 1 }];
  const tunnel = addFeature(p, 'metro', points([800, 7200], [4200, 5200], [8000, 7200], [11200, 5200]), { name: '地铁' });
  tunnel.spans = [{ id: 'metro-tunnel', kind: 'tunnel', from: tunnel.nodes[1], to: tunnel.nodes[2], level: -1 }];
  addFeature(p, 'river', points([100, 2800], [3500, 2500], [7000, 2800], [11800, 2500]));
  addFeature(p, 'cafe', [{ x: 9200, y: 3400 }], { name: '咖啡馆' });
  addFeature(p, 'label_city', [{ x: 6000, y: 900 }], { name: '示例城市' });
  addFeature(p, 'label_neighbourhood', [{ x: 9000, y: 4700 }], { name: '社区' });
  return p;
}

for (const id of ['osm']) {
  test(`${id} preset imports, renders and round-trips`, () => {
    const p = fixture();
    const bundle = builtInStylePreset(p, id);
    validateStyleBundle(bundle);
    applyStyleBundle(p, bundle, { replace: true });
    validateProject(p);
    assert.equal(p.extensions.styleTheme.background, STYLE_PRESETS[id].theme.background);
    assert.ok(p.extensions.display.styleRanges.motorway.length >= 2);
    const close = drawing(p, { scale: zoomScale(16), layoutScale: zoomScale(16), labels: true });
    const overview = drawing(p, { scale: zoomScale(7), layoutScale: zoomScale(7), labels: true });
    assert.match(close, /data-casing=/);
    assert.match(close, /data-(?:bridge|tunnel)=/);
    assert.match(close, /stroke-dasharray=/);
    // Official Carto shows gastronomic symbols from z17 (a dot), with the
    // detailed SVG starting at z18; the old z16 assertion encoded a wrong zoom.
    assert.doesNotMatch(close, /data-map-symbol="cafe"/);
    assert.match(drawing(p, { scale: zoomScale(18), labels: false }), /data-map-symbol="cafe"/);
    assert.match(close, /data-label=/);
    assert.match(overview, /data-rail-simple|stroke-width=/);
    const reimport = createProject();
    applyStyleBundle(reimport, JSON.parse(JSON.stringify(styleBundle(p, bundle.name))), { replace: true });
    assert.deepEqual(reimport.extensions.styleTheme, p.extensions.styleTheme);
    assert.deepEqual(reimport.extensions.display.styleRanges, p.extensions.display.styleRanges);
    assert.deepEqual(reimport.styles.metro, p.styles.metro);
  });
}

test('published OSM JSON preset validates and retains the non-proprietary icon note', () => {
  for (const file of ['assets/style-presets/osm-carto.style']) {
    const bundle = JSON.parse(fs.readFileSync(file, 'utf8'));
    validateStyleBundle(bundle);
    assert.equal(bundle.version, 2);
    assert.match(bundle.theme.attribution, /开源|专有/);
  }
});

test('published OSM zoom gaps do not make a secondary link jump in screen width', () => {
  const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
  const p = createProject();
  const link = addFeature(p, 'secondary_link', points([0, 0], [1000, 0]));
  applyStyleBundle(p, bundle, { replace: true });
  const widths = [14, 15, 16].map((zoom) => {
    const scale = zoomScale(zoom);
    const svg = drawing(p, { scale, layoutScale: scale, labels: false });
    const match = svg.match(new RegExp(`data-id="${link.id}"[\\s\\S]*?stroke-width="([0-9.]+)"`));
    assert.ok(match, `missing secondary link at z${zoom}`);
    return Number(match[1]) * scale;
  });
  assert.ok(widths[0] > 0 && widths[1] > 0 && widths[2] > 0);
  assert.ok(widths.every((value, index) => !index || value / widths[index - 1] < 1.5),
    `screen width jumped across a style gap: ${widths.join(', ')}`);
});

test('custom SVG point icons are emitted by the normal style path', () => {
  const p = fixture();
  applyStyleBundle(p, builtInStylePreset(p, 'osm'), { replace: true });
  p.styles.cafe.iconSvg = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
  p.styles.cafe.iconSizePx = 10;
  p.styles.cafe.iconVisible = true;
  p.extensions.display.minZoom.cafe = 0;
  p.extensions.display.styleRanges.cafe = [{ minZoom: 0, maxZoom: 16, style: { iconShape: 'circle' } }];
  assert.match(drawing(p,{scale:zoomScale(16.9),layoutScale:zoomScale(16.9)}),/data-icon-shape="circle"/);
  p.styles.cafe.iconShape = 'custom';
  const svg = drawing(p, { scale: zoomScale(17), layoutScale: zoomScale(17) });
  assert.match(svg, /data-style-icon="svg"/);
  assert.match(svg, /data-style-icon="svg"[^>]*transform="scale\(1\) translate\(-5 -5\)"/);
});

test('OSM line styles keep independent ground, bridge and tunnel presentation', () => {
  const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
  for (const id of ['motorway', 'primary', 'secondary', 'rail', 'metro']) {
    for (const structure of ['bridge', 'tunnel']) assert.ok(bundle.styles[id]?.structureStyles?.[structure] ||
      bundle.display.styleRanges[id].some(range => range.style?.structureStyles?.[structure]), `${id} lacks ${structure} overrides`);
  }
  const p = createProject();
  const bridge = addFeature(p, 'primary', points([100, 500], [900, 500]));
  bridge.structure = 'bridge';
  bridge.spanId = 'bridge-1';
  const tunnel = addFeature(p, 'primary', points([100, 700], [900, 700]));
  tunnel.structure = 'tunnel';
  tunnel.spanId = 'tunnel-1';
  applyStyleBundle(p, bundle, { replace: true });
  for(const range of p.extensions.display.styleRanges.primary){range.style.structureStyles??={};range.style.structureStyles.bridge={...range.style.structureStyles.bridge,color:'#123456'};range.style.structureStyles.tunnel={...range.style.structureStyles.tunnel,color:'#654321'};}
  const svg = drawing(p, { scale: zoomScale(16), layoutScale: zoomScale(16), labels: false });
  assert.match(svg, /data-bridge="bridge-1"/);
  assert.match(svg, /data-tunnel="tunnel-1"/);
  assert.match(svg, /#123456/);
  assert.match(svg, /#654321/);
  assert.match(svg, /stroke-dasharray=/);
});

test('administrative levels are separate layers and no longer expose admin-level editing', () => {
  const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
  for (const id of ['boundary_country', 'boundary_state', 'boundary_county', 'boundary_local', 'boundary_admin3', 'boundary_admin5', 'boundary_admin7', 'boundary_admin9', 'boundary_admin10']) {
    assert.ok(bundle.styles[id], `${id} style is missing`);
    assert.ok(bundle.display.minZoom[id] >= 0, `${id} display level is missing`);
    assert.equal(propertyFields(id).some((field) => field.key === 'admin_level'), false);
  }
  assert.deepEqual(bundle.styles.boundary_country.secondaryDashArray, [36, 2, 8, 2]);
  assert.deepEqual(bundle.styles.boundary_state.secondaryDashArray, [16, 4, 3, 4, 3, 4]);
  for (const id of ['boundary_admin3', 'boundary_admin5', 'boundary_admin7', 'boundary_admin9', 'boundary_admin10'])
    assert.ok(Array.isArray(bundle.styles[id].dashArray) && bundle.styles[id].dashArray.length >= 4, `${id} dash pattern is missing`);
  assert.equal(propertyFields('boundary').some((field) => field.key === 'admin_level'), false);
  validateStyleBundle(bundle);
});

test('station squares are centred and text-only Carto facilities use sourced iD icons', () => {
  const p = createProject();
  const rail = addFeature(p, 'rail_station', [{ x: 100, y: 100 }]);
  const metro = addFeature(p, 'metro_station', [{ x: 300, y: 100 }]);
  const school = addFeature(p, 'education', [{ x: 450, y: 50 },{x:550,y:50},{x:550,y:150},{x:450,y:150}]);
  applyStyleBundle(p, JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8')), { replace: true });
  const svg = drawing(p, { scale: zoomScale(17), layoutScale: zoomScale(17), labels: false });
  const railMark = svg.match(new RegExp(`<g data-id="${rail.id}"[\\s\\S]*?<\\/g>`))?.[0] || '';
  const metroMark = svg.match(new RegExp(`<g data-id="${metro.id}"[\\s\\S]*?<\\/g>`))?.[0] || '';
  assert.match(railMark, /<rect/);
  assert.match(metroMark, /<rect/);
  assert.doesNotMatch(railMark, /<circle/);
  const schoolMark = svg.match(new RegExp(`<g data-area-icon="${school.id}"[\\s\\S]*?<\\/g>`))?.[0] || '';
  assert.equal(schoolMark, '');
  assert.equal(p.styles.education.areaIcon.enabled, false);
});

test('OSM preset keeps station zoom rules, blue labels below squares, and per-layer tunnel centres', () => {
  const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
  assert.equal(bundle.styles.rail_station.color, '#7981b0');
  assert.equal(bundle.styles.metro_station.color, '#7981b0');
  assert.equal(bundle.styles.rail_station.label.position, 'below');
  assert.equal(bundle.styles.metro_station.label.position, 'below');
  assert.equal(bundle.styles.rail_station.label.minZoom, 14);
  assert.equal(bundle.styles.metro_station.label.minZoom, 15);
  assert.equal(resolvedStyle({styles:bundle.styles,extensions:{display:bundle.display}}, {category:'rail_station'},12).iconSizePx,4);
  assert.equal(resolvedStyle({styles:bundle.styles,extensions:{display:bundle.display}}, {category:'metro_station'},14).iconSizePx,6);
  assert.equal(bundle.styles.metro.pattern, 'solid');
  assert.equal((bundle.styles.metro.structureStyles?.ground?.pattern ?? bundle.styles.metro.pattern), 'solid');
  assert.equal((bundle.styles.metro.structureStyles?.bridge?.pattern ?? bundle.styles.metro.pattern), 'solid');
  const tunnel=resolvedStyle({styles:bundle.styles,extensions:{display:bundle.display}}, {category:'metro',geometry:'line',structure:'tunnel'},18);
  assert.equal(tunnel.pattern,'dashed');assert.deepEqual(tunnel.dashArray,[5,3]);assert.equal(tunnel.casingPattern,'none');
  for (const id of ['motorway', 'primary', 'secondary']) {
    assert.equal(bundle.policies[id].allowColor, false);
    assert.notEqual(bundle.policies[id].allowLabelPriority, true);
    assert.equal(bundle.policies[id].allowWidth, true);
  }
  for (const id of ['rail', 'metro']) {
    assert.equal(bundle.policies[id].allowColor, false);
    assert.notEqual(bundle.policies[id].allowLabelPriority, true);
    assert.equal(bundle.policies[id].allowWidth, false);
  }
});

test('station zoom ranges remain authoritative after a prior layer style revision', () => {
  const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
  const p = {
    styles: structuredClone(bundle.styles),
    extensions: { display: structuredClone(bundle.display) },
  };
  p.extensions.display.styleRevision = 9;
  Object.defineProperty(p.extensions.display, '__ofmpBaselineRanges', {
    value: p.extensions.display.styleRanges,
    enumerable: false,
  });
  Object.defineProperty(p.extensions.display, '__ofmpBaselineStyles', {
    value: structuredClone(bundle.styles),
    enumerable: false,
  });
  for (const z of [12, 13])
    assert.equal(geometryPaintedAtZoom(p, { category: 'metro_station', geometry: 'point' }, z), false);
  assert.equal(resolvedStyle(p, { category: 'metro_station' }, 14).iconSizePx, 6);
  assert.equal(resolvedStyle(p, { category: 'metro_station' }, 16).iconSizePx, 6);
  assert.equal(resolvedStyle(p, { category: 'rail_station' }, 12).iconSizePx, 4);
  assert.equal(resolvedStyle(p, { category: 'rail_station' }, 15).iconSizePx, 9);
  assert.equal(resolvedStyle(p, { category: 'rail' }, 8).widthPx, 0.8);
  assert.equal(resolvedStyle(p, { category: 'rail' }, 12).widthPx, 2);
});

test('OSM road labels remain visible at their official starting zooms', () => {
  const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
  assert.equal(bundle.styles.motorway.label.minZoom, 13);
  assert.equal(bundle.styles.secondary.label.minZoom, 13);
  assert.equal(bundle.styles.tertiary.label.minZoom, 14);
  assert.equal(bundle.styles.street.label.minZoom, 15);
  assert.equal(bundle.styles.service.label.minZoom, 16);
  assert.equal(bundle.styles.rail.label.minZoom, 17);
  assert.equal(bundle.styles.rail_highspeed.label.minZoom, 11);
});

test('OSM road label sizes follow the authored Carto zoom bands', () => {
  const p=createProject();
  applyStyleBundle(p,JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style','utf8')),{replace:true});
  const expected={
    motorway:[[13,10],[14,11],[15,12],[17,13],[19,12]],
    secondary:[[13,10],[14,11],[15,12],[17,13],[19,12]],
    tertiary:[[14,11],[17,13],[19,12]],
    street:[[15,10],[16,11],[17,13],[19,12]],
    service:[[16,11],[17,13]],
  };
  for(const [category,bands] of Object.entries(expected)){
    const f=addFeature(p,category,[{x:0,y:0},{x:5000,y:0}],{name:'道路文字'});
    for(const [z,size] of bands){
      const mark=labelLayout(p,[f],zoomScale(z))[0];
      assert.ok(mark,`${category} label missing at z${z}`);
      assert.equal(mark.size,size,`${category} label size at z${z}`);
    }
  }
});

test('linear transport labels keep a visible Carto halo at every authored zoom band', () => {
  const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
  for (const id of ['motorway','trunk','primary','secondary','tertiary','street','service','path','rail','river','canal']) {
    const base = bundle.styles[id]?.label;
    if (!base || base.position !== 'line') continue;
    assert.ok(base.haloColor && base.haloColor !== 'none', `${id} base label halo`);
    for (const range of bundle.display.styleRanges?.[id] || []) {
      if (range.style?.label?.minZoom >= 24) continue;
      const label=resolvedTextStyle({styles:bundle.styles,extensions:{display:bundle.display}}, {category:id,geometry:'line'},range.minZoom);
      assert.ok(label.haloColor && label.haloColor !== 'none', `${id} z${range.minZoom} label halo`);
    }
  }
});

test('panning a scene rebuilds the label viewport instead of leaving a label-free cache entry', () => {
  const p = createProject();
  p.extent = { width: 2400, height: 700 };
  addFeature(p, 'street', [{ x: 50, y: 350 }, { x: 2350, y: 350 }], { name: '横向道路名称' });
  const cache = new VectorTileCache();
  const scale = zoomScale(16);
  const left = drawing(p, { cache, revision: 1, scale, layoutScale: scale, viewport: { x: 0, y: 0, w: 1200, h: 700 }, labels: true });
  const right = drawing(p, { cache, revision: 1, scale, layoutScale: scale, viewport: { x: 1200, y: 0, w: 1200, h: 700 }, labels: true });
  assert.match(left, /data-label=/);
  assert.match(right, /data-label=/);
});

test('OSM administrative boundary layers use their published zoom bands and pixel dash units', () => {
  const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
  assert.deepEqual(bundle.display.minZoom, {
    ...bundle.display.minZoom,
    boundary_country: 4,
    boundary_state: 4,
    boundary_admin3: 4,
    boundary_county: 10,
    boundary_local: 12,
    boundary_admin5: 8,
    boundary_admin7: 11,
    boundary_admin9: 13,
    boundary_admin10: 14,
  });
  for (const id of ['boundary_country','boundary_state','boundary_admin3','boundary_admin5','boundary_admin7','boundary_admin9','boundary_admin10'])
    assert.equal(bundle.styles[id].dashUnits, 'px', `${id} dash units must remain screen pixels`);
});

test('bridge names begin at the requested z15 threshold', () => {
  const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
  assert.equal(bundle.display.minZoom.bridge_name, 15);
  assert.equal(bundle.styles.bridge_name.label.minZoom, 15);
  assert.equal(bundle.display.styleRanges.bridge_name[0].minZoom, 15);
});

test('water line widths follow world scale instead of a fixed screen stroke', () => {
  const p = createProject();
  const river = addFeature(p, 'river', points([0, 0], [1000, 0]), { style: { widthM: 12 } });
  applyStyleBundle(p, JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8')), { replace: true });
  const close = lineWidth(p, river, zoomScale(16)) * zoomScale(16);
  const overview = lineWidth(p, river, zoomScale(8)) * zoomScale(8);
  assert.ok(close > overview, `river screen width should scale down: ${close} <= ${overview}`);
  assert.ok(overview >= 0.8, `river must retain a readable low-zoom floor: ${overview}`);
});

test('width-capable OSM road layers keep remembered object widths while fixed rail paint stays fixed', () => {
  const p = createProject();
  const primary = addFeature(p, 'primary', points([0, 0], [1000, 0]), { style: { widthM: 99, widthPx: 99 } });
  const rail = addFeature(p, 'rail', points([0, 100], [1000, 100]), { style: { widthM: 99, widthPx: 99 } });
  applyStyleBundle(p, JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8')), { replace: true });
  const style = resolvedStyle(p, primary, 16);
  const railStyle = resolvedStyle(p, rail, 16);
  assert.equal(p.extensions.stylePolicies.primary.allowWidth, true);
  assert.equal(style.widthM, 99);
  assert.equal(p.extensions.stylePolicies.rail.allowWidth, false);
  assert.notEqual(railStyle.widthM, 99);
  assert.equal(style.color, '#fcd6a4');
});

test('layer paint wins over stale object paint, including structure edges', () => {
  const p = createProject();
  const f = addFeature(p, 'primary', points([0, 0], [1000, 0]), {
    style: { color: '#ffffff', edgeColor: '#ff00ff', pattern: 'dashed', structureStyles: { bridge: { edgeColor: '#00ff00' } } },
  });
  f.structure = 'bridge';
  applyStyleBundle(p, JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8')), { replace: true });
  const style = resolvedStyle(p, f, 16);
  assert.equal(style.color, '#fcd6a4');
  assert.equal(style.edgeColor, '#000000');
  assert.equal(style.pattern, 'solid');
  assert.equal(style.bridgeSymbol, undefined);
});

test('transferring a painted road drops the source layer paint before the destination batch is rendered', () => {
  const p = createProject();
  const source = addFeature(p, 'primary', points([0, 0], [1000, 0]), {
    style: { color: '#ffffff', edgeColor: '#ff00ff', pattern: 'dashed' },
  });
  const neighbour = addFeature(p, 'primary', points([0, 40], [1000, 40]));
  applyStyleBundle(p, JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8')), { replace: true });
  transferObjects(p, [source], 'secondary', { preserveAttributes: true });
  assert.equal(source.category, 'secondary');
  const svg = drawing(p, { scale: 1, labels: false });
  assert.doesNotMatch(svg, /#ff00ff|#ffffff/);
  assert.match(svg, /stroke="#f7fabf"/);
  assert.match(svg, new RegExp(`data-id="${neighbour.id}"`));
});

test('bridge structure paint emits the official black casing without invented crossbars', () => {
  const p = createProject();
  const f = addFeature(p, 'primary', points([0, 0], [1000, 0]));
  f.structure = 'bridge';
  applyStyleBundle(p, JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8')), { replace: true });
  const svg = drawing(p, { scale: 1, layoutScale: 1, labels: false });
  assert.doesNotMatch(svg, /data-bridge-symbol=/);
  assert.match(svg, /data-casing="[^"]+"[^>]*>[\s\S]*stroke="#000000"/);
});

test('place-name display ranges are independent from polygon/line styling', () => {
  const p = fixture();
  applyStyleBundle(p, builtInStylePreset(p, 'osm'), { replace: true });
  p.extensions.display.minZoom.label_city=10;p.extensions.display.maxZoom.label_city=12;
  const city = p.features.find((f) => f.category === 'label_city');
  assert.equal(labelLayout(p, [city], zoomScale(9)).length, 0);
  assert.equal(labelLayout(p, [city], zoomScale(11)).length, 1);
  assert.equal(labelLayout(p, [city], zoomScale(13)).length, 0);
  validateStyleBundle(styleBundle(p, 'label ranges'));
});

test('one place display range controls its text without painting an extra point marker', () => {
  const p = createProject();
  const city = addFeature(p, 'label_city', [{ x: 100, y: 100 }], { name: '早显城市' });
  city.display={minZoom:4,maxZoom:6};
  const svg = drawing(p, { scale: zoomScale(5), layoutScale: zoomScale(5), labels: true });
  assert.match(svg, new RegExp(`data-label="${city.id}"`));
  assert.doesNotMatch(svg, new RegExp(`data-map-symbol|data-id="${city.id}"`));
  const hidden=drawing(p,{scale:zoomScale(7),layoutScale:zoomScale(7),labels:true});
  assert.doesNotMatch(hidden,new RegExp(`data-label="${city.id}"`));
});

test('label collision groups isolate only explicitly grouped labels', () => {
  const p = createProject();
  p.extensions.display.maxZoom.label_city=24;
  p.extensions.display.maxZoom.label_village=24;
  const a = addFeature(p, 'label_city', [{ x: 100, y: 100 }], { name: '甲' });
  const b = addFeature(p, 'label_village', [{ x: 100, y: 100 }], { name: '乙' });
  p.styles.label_city = { label: { collisionGroup: 'places-a', priority: 50, maxZoom:24 } };
  p.styles.label_village = { label: { collisionGroup: 'places-b', priority: 40 } };
  assert.equal(labelLayout(p, [a, b], 1).length, 2);
  p.styles.label_village.label.collisionGroup = 'places-a';
  assert.equal(labelLayout(p, [a, b], 1).length, 1);
});

test('polygon fill patterns and canvas colors are exported and rendered', () => {
  const p = createProject();
  const area = addFeature(p, 'park', points([0, 0], [400, 0], [400, 300], [0, 300]));
  p.styles.park = { fillPattern: { type: 'crosshatch', size: 16, color: '#456789', opacity: 0.6 } };
  p.extensions.styleTheme = { background: '#123456' };
  const svg = drawing(p, { scale: 1, layoutScale: 1, labels: false });
  assert.match(svg, /<pattern[^>]+id="fill-pattern-0"/);
  assert.match(svg, /fill="url\(#fill-pattern-0\)"/);
  assert.match(svg, /fill="#123456"/);
  const bundle = styleBundle(p, 'patterns');
  validateStyleBundle(bundle);
  const copy = createProject();
  applyStyleBundle(copy, bundle, { replace: true });
  assert.deepEqual(copy.styles.park.fillPattern, p.styles.park.fillPattern);
  assert.equal(copy.extensions.styleTheme.background, '#123456');
  assert.ok(area);
});

test('OSM preset uses upstream tiles in their intended zoom bands and shares identical paint definitions', () => {
  const p = createProject();
  applyStyleBundle(p, builtInStylePreset(p, 'osm'), { replace: true });
  const forest = addFeature(p, 'forest', points([0, 0], [1000, 0], [1000, 1000], [0, 1000]));
  addFeature(p, 'forest', points([1100, 0], [2100, 0], [2100, 1000], [1100, 1000]));
  const wetland = addFeature(p, 'wetland', points([0, 1200], [1000, 1200], [1000, 2100], [0, 2100]));
  const sand = addFeature(p, 'sand', points([2200, 0], [2500, 0], [2500, 500], [2200, 500]));
  assert.equal(resolvedStyle(p, forest, 12.99).fillPattern, undefined);
  assert.equal(resolvedStyle(p, forest, 13).fillPattern.width, 256);
  assert.match(resolvedStyle(p, wetland, 13).fillPattern.svg, /href="data:image\/png;base64,iVBORw0KGgo/);
  assert.equal(resolvedStyle(p, sand, 17).fillPattern, undefined);
  const scale = 2 ** 17 / 156543.033928;
  const svg = drawing(p, { scale, labels: false });
  assert.equal(svg.match(/<pattern\b/g)?.length, 2);
  assert.match(svg, /<image[^>]+href="data:image\/png;base64,iVBORw0KGgo/);
  applyLayerStyleEdit(p, 'forest', {
    style: p.styles.forest, preserveRangeOverrides: true,
    minZoom: p.extensions.display.minZoom.forest, policies: p.extensions.stylePolicies.forest,
    styleRanges: [...p.extensions.display.styleRanges.forest, { minZoom: 17, maxZoom: 24, style: { fillPattern: { type: 'solid' } } }],
  });
  validateStyleBundle(styleBundle(p));
  assert.equal(drawing(p, { scale, labels: false }).match(/<pattern\b/g)?.length, 1);
});

test('preset texture sources are global and gray and dark buildings start at z15', () => {
  for (const [id, preset] of Object.entries(STYLE_PRESETS)) {
    for (const ranges of Object.values(preset.display.styleRanges))
      for (const { style } of ranges) {
        assert.equal(style.fillPattern?.svg, undefined);
        assert.equal(style.linePattern?.svg, undefined);
      }
    if (id !== 'osm')
      for (const layer of BASE_CATEGORIES.filter(({ group }) => group === '建筑'))
        assert.equal(preset.display.minZoom[layer.id], id === 'bright' ? 17 : 15, layer.id);
  }
  const p = createProject();
  applyStyleBundle(p, builtInStylePreset(p, 'osm'), { replace: true });
  const style = p.styles.flowerbed.fillPattern;
  const flowerbed = { category: 'flowerbed', geometry: 'polygon' };
  assert.equal(resolvedStyle(p, flowerbed, 14.99).fillPattern, undefined);
  assert.equal(resolvedStyle(p, flowerbed, 16.99).fillPattern.svg, style.lowZoomSvg);
  assert.equal(resolvedStyle(p, flowerbed, 17).fillPattern.svg, style.svg);
});

test('line render mode emits one authored screen stroke without a structure span', () => {
  const p = fixture();
  applyStyleBundle(p, builtInStylePreset(p, 'osm'), { replace: true });
  p.styles.rail.renderMode = 'line';
  const rail = p.features.find((f) => f.category === 'rail');
  rail.spans = [];
  const railId = rail.id;
  const svg = drawing(p, { scale: zoomScale(16), layoutScale: zoomScale(16), labels: false });
  assert.doesNotMatch(svg, new RegExp(`data-casing="${railId}"`));
  assert.match(svg, new RegExp(`data-id="${railId}"[^>]*><path[^>]+stroke-width="[\\d.]+"`));
});

test('editing a layer style is reflected on the next render without rebuilding the project', () => {
  const p = createProject();
  const primary = addFeature(p, 'primary', points([0, 20], [300, 20]));
  const before = drawing(p, { scale: 1, layoutScale: 1, labels: false });
  assert.doesNotMatch(before, /stroke="#123456"/);
  p.styles.primary = { ...(p.styles.primary || {}), color: '#123456' };
  const after = drawing(p, { scale: 1, layoutScale: 1, labels: false });
  assert.match(after, /stroke="#123456"/);
  assert.ok(primary);
});

test('the same theme survives local, Mercator-sized and globe project render paths', () => {
  const local = fixture();
  applyStyleBundle(local, builtInStylePreset(local, 'osm'), { replace: true });
  assert.doesNotThrow(() => drawing(local, { scale: zoomScale(10), layoutScale: zoomScale(10) }));
  const mercatorSized = fixture();
  mercatorSized.coordinateSystem = { type: 'local', unit: 'm', projection: 'mercator' };
  applyStyleBundle(mercatorSized, builtInStylePreset(mercatorSized, 'osm'), { replace: true });
  assert.doesNotThrow(() => drawing(mercatorSized, { scale: zoomScale(8), layoutScale: zoomScale(8) }));
  const globe = createPlanet({ oceanWorld: true });
  applyStyleBundle(globe, builtInStylePreset(globe, 'osm'), { replace: true });
  assert.doesNotThrow(() => drawing(globe, { scale: 1 / 256, layoutScale: 1 / 256, labels: false }));
});
