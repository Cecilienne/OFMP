import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import {
  exportPreferences,
  exportLayerTree,
  exportLayerSelected,
  exportStroke,
} from '../../src/editor/render/export-options.js';
import { renderExportMap, exportLayerWrapper } from '../../src/editor/render/export-map.js';
import { osmZoom } from '../../src/editor/state/settings.js';
const fixture = () => {
  const p = createProject();
  p.extent = { width: 400, height: 300 };
  addFeature(
    p,
    'street',
    [
      { x: 20, y: 100 },
      { x: 300, y: 100 },
    ],
    { id: 'road', extensions: { smartRoad: { enabled: false } } },
  );
  addFeature(
    p,
    'building',
    [
      { x: 100, y: 110 },
      { x: 200, y: 110 },
      { x: 200, y: 180 },
      { x: 100, y: 180 },
    ],
    { id: 'building' },
  );
  return p;
};
test('PDF keeps ground casings as vector paths even when a building separates their painter groups', () => {
  const p = fixture();
  p.features[0].level = -1;
  addFeature(p, 'street', [{ x: 170, y: 20 }, { x: 210, y: 280 }], {
    id: 'upper-road', level: 1, extensions: { smartRoad: { enabled: false } },
  });
  const options = { ...exportPreferences(p).normal, zoom: 19 };
  const normal = renderExportMap(p, 800, 'normal', options);
  assert.match(normal, /<mask id="ground-casing-fusion"/);
  const pdf = renderExportMap(p, 800, 'normal', options, { groupLayers: false, vectorClips: true });
  assert.match(pdf, /<clipPath id="ground-casing-fusion"/);
  assert.match(pdf, /data-ground-casings="true" clip-path="url\(#ground-casing-fusion\)"/);
  assert.doesNotMatch(pdf, /<mask id="ground-casing-fusion"/);
});
test('line map defaults only to roads and metric stroke is independent from physical width and output pixels', () => {
  const p = fixture(),
    o = exportPreferences(p).line;
  o.widths.street = 1.8;
  const svg = renderExportMap(p, 800, 'line', o);
  assert.match(svg, /data-id="road"/);
  assert.doesNotMatch(svg, /data-id="building"/);
  assert.match(svg, /stroke-width="1.8"/);
  assert.match(svg, /stroke="#000000"/);
  assert.match(svg, /fill="#ffffff"/);
  const wider = renderExportMap(p, 4000, 'line', o);
  assert.match(wider, /stroke-width="1.8"/);
  assert.doesNotMatch(wider, /text|image|data-label=/);
  p.features[0].style.widthM = 80;
  assert.equal(renderExportMap(p, 800, 'line', o), svg);
});
test('normal and line settings are isolated and common image settings are shared', () => {
  const p = fixture(),
    a = exportPreferences(p);
  a.shared.width = 3200;
  a.shared.quality = 83;
  a.normal.zoom = 15;
  a.normal.format = 'png';
  a.normal.layers.street = false;
  a.line.zoom = 19;
  a.line.widths.street = 2.2;
  a.mode = 'line';
  const b = exportPreferences(p, JSON.parse(JSON.stringify(a)));
  assert.deepEqual(a, b);
  assert.equal(exportLayerSelected(p, 'line', b.line, 'street'), true);
  assert.equal(exportLayerSelected(p, 'normal', b.normal, 'street'), false);
});
test('every export leaf defaults to five metres and separate layers retain independent widths', () => {
  const p = fixture(),
    saved = exportPreferences(p);
  for (const group of exportLayerTree(p))
    for (const leaf of group.layers) assert.equal(exportStroke(p, saved.line, leaf.id), 5);
  saved.line.layers.building = true;
  saved.line.widths.street = 3;
  saved.line.widths.building = 8;
  const svg = renderExportMap(p, 800, 'line', saved.line);
  assert.match(svg, /data-id="road"[^>]*stroke-width="3"/);
  assert.match(svg, /data-id="building"[^>]*stroke-width="8"/);
  const restored = exportPreferences(p, saved);
  assert.equal(restored.line.widths.street, 3);
  assert.equal(restored.line.widths.building, 8);
  const migrated = exportPreferences(p, {
    line: { widths: { 路网: 2.2, street: 7 } },
  }).line;
  assert.equal(migrated.widths.street, 7);
  assert.equal(migrated.widths.tertiary, 2.2);
  assert.equal(exportStroke(p, migrated, 'building'), 5);
});
test('SVG fragments carry category/layer hierarchy while preserving the compositing order', () => {
  const p = fixture(),
    o = exportPreferences(p).normal;
  o.zoom = 18;
  const svg = renderExportMap(p, 800, 'normal', o);
  assert.match(svg, /xmlns:inkscape=/);
  assert.match(svg, /inkscape:groupmode="layer"/);
  assert.match(svg, /data-export-category="路网"/);
  assert.match(svg, /data-export-layer="street"/);
  assert.match(svg, /data-export-category="建筑"/);
  assert.match(svg, /data-export-layer="building"/);
  assert.ok(svg.indexOf('data-id="building"') < svg.indexOf('data-id="road"'));
  o.layers.street = false;
  const filtered = renderExportMap(p, 800, 'normal', o);
  assert.doesNotMatch(filtered, /data-id="road"/);
});

test('editable SVG has one layer per map layer and retains inherited masks and transforms', () => {
  const p = fixture(), wrap = exportLayerWrapper(p);
  const road = p.features.find((f) => f.id === 'road'), building = p.features.find((f) => f.id === 'building');
  const svg = wrap.finish(`<svg xmlns="http://www.w3.org/2000/svg"><defs><mask id="casing-mask"><path d="M0 0h10v10Z" fill="white"/></mask></defs><g transform="translate(7 8)" fill="none">${wrap(road, '<path id="casing"/>')}${wrap(building, '<path id="building"/>')}<g mask="url(#casing-mask)">${wrap(road, '<path id="surface"/>')}</g>${wrap(building, '<text id="label">Name</text>')}</g></svg>`);
  assert.equal([...svg.matchAll(/data-export-layer="street"/g)].length, 1);
  assert.equal([...svg.matchAll(/data-export-layer="building"/g)].length, 1);
  assert.equal([...svg.matchAll(/data-export-category="路网"/g)].length, 1);
  assert.equal([...svg.matchAll(/id="casing-mask"/g)].length, 1);
  assert.match(svg, /transform="translate\(7 8\)" fill="none"><g mask="url\(#casing-mask\)"><path id="surface"/);
  assert.match(svg, /<text id="label">Name<\/text>/);
  assert.doesNotMatch(svg, /ofmp-export-open|<use\b|<image\b/);
});

test('only line-map exports consolidate semantic layers; normal exports preserve painter planes', () => {
  const p = fixture(), options = exportPreferences(p);
  options.line.layers.building = true;
  const line = renderExportMap(p, 800, 'line', options.line);
  for (const id of ['street', 'building'])
    assert.equal([...line.matchAll(new RegExp(`data-export-layer="${id}"`, 'g'))].length, 1);
  const normal = renderExportMap(p, 800, 'normal', options.normal);
  const originalOrder = renderExportMap(p, 800, 'normal', options.normal, { editableLayers: false });
  assert.equal(normal, originalOrder);
});
test('all project categories and image layers are included in the checkbox tree', () => {
  const p = fixture();
  p.references.push({ id: 'image', name: '底图' });
  const tree = exportLayerTree(p);
  assert.ok(tree.some((g) => g.layers.some((l) => l.id === 'reference:image')));
  assert.ok(tree.some((g) => g.layers.some((l) => l.id === 'ferry')));
  assert.ok(tree.some((g) => g.layers.some((l) => l.id === 'custom_text')));
  p.references.push({
    id: 'vector',
    name: 'indexed.svg',
    kind: 'vector',
    svgMarkup: '<svg/>',
  });
  addFeature(
    p,
    'svg_path',
    [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ],
    { extensions: { svgSource: { refId: 'vector', key: 'path' } } },
  );
  assert.equal(
    exportLayerTree(p).some((g) => g.layers.some((l) => l.id === 'reference:vector')),
    false,
    'indexed SVG must not have a duplicate reference checkbox',
  );
});
test('chosen display z does not shrink label pixels with the full-canvas export scale', () => {
  const p = fixture();
  addFeature(p, 'custom_text', [{ x: 200, y: 200 }], {
    name: '导出文字',
    style: { label: { sizePx: 14 } },
  });
  const o = exportPreferences(p).normal;
  o.zoom = 18;
  const originalZoom = osmZoom(0.1);
  for (const width of [400, 1600]) {
    const svg = renderExportMap(p, width, 'normal', o),
      sizes = [...svg.matchAll(/font-size="([\d.e+-]+)"/g)].map((m) => (Number(m[1]) * width) / p.extent.width);
    assert.ok(
      sizes.some((px) => Math.abs(px - 14) < 0.01),
      `text is rendered at ${sizes.join(',')} px`,
    );
    assert.equal(osmZoom(0.1), originalZoom, 'export changed the editor zoom context');
  }
});
