import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import {
  createProject,
  addFeature,
  projectCategories,
  validateProject,
  category,
} from '../../src/editor/model/model.js';
import { saveObjectAsLayer, mergeProjectLayers } from '../../src/editor/model/project-layers.js';
import { drawing } from '../../src/editor/render/render.js';
import { styleBundle, applyStyleBundle } from '../../src/editor/model/style-io.js';
import { readStyleFile } from '../../src/editor/model/style-package.js';
import { stylePreset } from '../../src/editor/model/style-resource.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { createPlanet } from '../../src/planet/project.js';
import { importMap, cropMap, placementBox } from '../../src/planet/transfer.js';
import { archivePlanetEdits, planetWindow, replacePlanetArea } from '../../src/planet/atlas.js';

const fixture = (kind = 'custom_point') => {
  const p = createProject();
  p.extent = { width: 1000, height: 800 };
  const options = {
    style: { color: '#3377aa', iconSizePx: 14 },
    styleRanges: [{ minZoom: 12, style: { color: '#5588cc' } }],
    display: { minZoom: 10, maxZoom: 23 },
  };
  const f = addFeature(
    p,
    kind,
    [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 150, y: 200 },
    ],
    options,
  );
  return { p, f, options };
};
test('save a project layer converts only the identical custom object type/appearance and makes it a favorite', () => {
  const { p, f, options } = fixture();
  const b = addFeature(p, 'custom_point', [{ x: 600, y: 200 }], structuredClone(options));
  const other = addFeature(p, 'custom_point', [{ x: 700, y: 200 }], { style: { color: '#ff0000' } });
  const result = saveObjectAsLayer(p, f, { group: '设施', name: '教学楼标记' });
  assert.deepEqual(new Set(result.converted), new Set([f.id, b.id]));
  assert.notEqual(other.category, result.layer.id);
  assert.equal(projectCategories(p).at(-1).name, '教学楼标记');
  assert.ok(p.extensions.display.favorites.includes(result.layer.id));
  assert.equal(
    projectCategories(createProject()).some((c) => c.id === result.layer.id),
    false,
    'must never leak into another project',
  );
  assert.equal(category(result.layer.id, p).geometry, 'point');
  assert.match(drawing(p, { scale: 1, background: false }), /教学楼标记|data-id=/);
});
test('new layer metadata and paint survive validation, history, new drawing, preset changes and style export', () => {
  for (const kind of ['custom_point', 'custom_line', 'custom_polygon', 'custom_text']) {
    const { p, f } = fixture(kind);
    const { layer } = saveObjectAsLayer(p, f, {
      group: kind === 'custom_text' ? '标记' : '设施',
      name: kind,
    });
    const codec = new HistoryCodec(),
      restored = validateProject(codec.restore(codec.capture(p)));
    assert.equal(projectCategories(restored).at(-1).id, layer.id);
    assert.equal(
      addFeature(restored, layer.id, [
        { x: 500, y: 500 },
        { x: 550, y: 550 },
        { x: 500, y: 550 },
      ]).category,
      layer.id,
    );
    assert.equal(
      Object.hasOwn(styleBundle(restored).styles, layer.id),
      false,
      'project layers are not portable style definitions',
    );
    const before = structuredClone(restored.styles[layer.id]);
    applyStyleBundle(restored, stylePreset('gray'), { replace: true });
    assert.deepEqual(restored.styles[layer.id], before, 'applying a preset cannot delete user layer paint');
  }
});

test('old circle layers reopen as custom polygons and keep geometry and appearance', () => {
  const { p, f } = fixture('custom_polygon');
  const circle = { center: { x: 150, y: 150 }, radius: 75 };
  f.category = 'custom_circle';
  f.extensions.circle = circle;
  delete f.styleRanges;
  delete f.display;
  p.styles.custom_circle = { color: '#003355', edgeColor: '#999999' };
  p.extensions.display.minZoom.custom_circle = 4;
  (p.extensions.display.maxZoom ??= {}).custom_circle = 20;
  p.extensions.display.styleRanges.custom_circle = [{ minZoom: 7, maxZoom: 9, style: { opacity: 0.6 } }];
  p.extensions.layers = { hidden: ['custom_circle'], locked: ['custom_circle'], viewOnly: 'custom_circle' };
  const nodes = [...f.nodes];
  validateProject(p);
  assert.equal(category('custom_circle', p), undefined);
  assert.equal(f.category, 'custom_polygon');
  assert.deepEqual(f.nodes, nodes);
  assert.deepEqual(f.extensions.circle, circle);
  assert.equal(f.style.color, '#3377aa');
  assert.equal(f.style.edgeColor, '#999999');
  assert.deepEqual(f.display, { minZoom: 4, maxZoom: 20 });
  assert.equal(f.styleRanges[0].style.opacity, 0.6);
  assert.deepEqual(p.extensions.layers, { hidden: [], locked: [], viewOnly: null });
  const { layer } = saveObjectAsLayer(p, f, { group: '设施', name: '历史圆' });
  assert.equal(layer.drawMode, 'circle');

  const oldBundle = stylePreset('gray');
  oldBundle.styles.custom_circle = { color: '#003355' };
  oldBundle.theme.layerOrder.push('custom_circle');
  const result = readStyleFile(new TextEncoder().encode(JSON.stringify(oldBundle)));
  assert.equal(result.styles.custom_circle, undefined);
  assert.ok(!result.theme.layerOrder.includes('custom_circle'));
});
test('project merges deduplicate matching definitions and isolate UUID collisions with different appearances', () => {
  const { p: source, f } = fixture();
  const { layer } = saveObjectAsLayer(source, f, { group: '设施', name: '图层' });
  const target = createProject();
  const a = mergeProjectLayers(target, source),
    b = mergeProjectLayers(target, source);
  assert.equal(a.get(layer.id), b.get(layer.id));
  assert.equal(target.extensions.customLayers.length, 1);
  const changed = structuredClone(source);
  changed.styles[layer.id].color = '#ffffff';
  const c = mergeProjectLayers(target, changed);
  assert.notEqual(c.get(layer.id), layer.id);
  assert.equal(target.extensions.customLayers.length, 2);
  assert.equal(source.extensions.customLayers[0].id, layer.id);
});
test('merging real features, geographic import, projected windows and crops preserve all user layer definitions', () => {
  const { p: source, f } = fixture();
  const { layer } = saveObjectAsLayer(source, f, { group: '设施', name: '地理标记' });
  const unused = addFeature(source, 'custom_text', [{ x: 700, y: 700 }], { style: { color: '#eeeeee' } });
  const second = saveObjectAsLayer(source, unused, { group: '标记', name: '项目文字' }).layer;
  const merged = createProject();
  importMap(merged, source, { x: 10, y: 20, w: 1000, h: 800, scale: 1 }, false);
  assert.equal(merged.features[0].category, layer.id);
  assert.equal(projectCategories(merged).filter((c) => c.id === layer.id).length, 1);
  const planet = createPlanet(),
    box = placementBox(source, planet.extensions.planet, { longitude: 30, latitude: 25 });
  importMap(planet, source, box);
  archivePlanetEdits(planet);
  const window = planetWindow(planet, box);
  assert.ok(projectCategories(window).some((c) => c.id === layer.id));
  const cropped = cropMap(window, box);
  assert.ok(projectCategories(cropped).some((c) => c.id === second.id));
  const extra = addFeature(cropped, 'custom_point', [{ x: 300, y: 300 }], { style: { color: '#ee4455' } });
  const created = saveObjectAsLayer(cropped, extra, { group: '设施', name: '裁剪内新增' }).layer;
  replacePlanetArea(planet, cropped, box);
  assert.ok(projectCategories(planet).some((c) => c.id === created.id));
  assert.ok(Object.values(planet.extensions.planetAtlas.features).some((f) => f.category === created.id));
  validateProject(JSON.parse(JSON.stringify(planet)));
});
