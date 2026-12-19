import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { saveObjectAsLayer } from '../../src/editor/model/project-layers.js';
import { comparePaint } from '../../src/editor/geometry/paint-order.js';
import { containsWaterSurface, waterSurfaceLayout } from '../../src/editor/geometry/water-surfaces.js';
import { drawing } from '../../src/editor/render/render.js';
import {
  objectAppearanceFromCategory,
  applyObjectStyleEdit,
} from '../../src/editor/model/layer-style-edit.js';
const coords = [
  { x: 100, y: 100 },
  { x: 400, y: 100 },
  { x: 400, y: 400 },
  { x: 100, y: 400 },
];
for (const kind of ['custom_point', 'custom_line', 'custom_polygon'])
  test(kind + ' explicit land priority survives saving as a layer and new objects', () => {
    const p = createProject();
    p.extensions.display.lodEnabled = false;
    const building = addFeature(p, 'building', coords, { id: 'building' });
    const f = addFeature(p, kind, kind === 'custom_point' ? [{ x: 200, y: 200 }] : coords, {
      id: 'custom',
      style: { paintClass: 'land', color: '#ff0000', iconSizePx: 20 },
    });
    assert.ok(comparePaint(f, building, p) < 0);
    let svg = drawing(p, { scale: 1, labels: false });
    assert.ok(svg.indexOf('data-id="custom"') < svg.indexOf('data-id="building"'));
    const { layer } = saveObjectAsLayer(p, f, { group: '设施', name: '低层对象' });
    const next = addFeature(p, layer.id, kind === 'custom_point' ? [{ x: 250, y: 250 }] : coords, {
      id: 'new',
    });
    validateProject(p);
    assert.ok(comparePaint(next, building, p) < 0);
    svg = drawing(p, { scale: 1, labels: false });
    assert.ok(svg.indexOf('data-id="new"') < svg.indexOf('data-id="building"'));
  });
test('copying appearance also copies the source layer cartographic plane', () => {
  const p = createProject(),
    f = addFeature(p, 'custom_polygon', coords, { style: { paintClass: 'marker' } });
  applyObjectStyleEdit(f, objectAppearanceFromCategory(p, 'building'));
  assert.equal(f.style.paintClass, 'entity');
});
test('custom text also respects its chosen paint plane, including after saving as a text layer', () => {
  const p = createProject();
  p.extensions.display.lodEnabled = false;
  addFeature(p, 'building', coords, { id: 'building' });
  const f = addFeature(p, 'custom_text', [{ x: 200, y: 200 }], {
    id: 'low-text',
    name: '低层文字',
    style: { paintClass: 'land' },
  });
  let svg = drawing(p, { scale: 1 });
  assert.ok(svg.indexOf('data-label="low-text"') < svg.indexOf('data-id="building"'));
  const { layer } = saveObjectAsLayer(p, f, { group: '标记', name: '低层文字图层' });
  addFeature(p, layer.id, [{ x: 250, y: 250 }], { id: 'new-text', name: '新增文字' });
  svg = drawing(p, { scale: 1 });
  assert.ok(svg.indexOf('data-label="new-text"') < svg.indexOf('data-id="building"'));
});

test('the eight line and area planes straddle the base map, reference, icons and text', () => {
  const p = createProject();
  p.extensions.display.lodEnabled = false;
  p.references.push({ id: 'ref', x: 0, y: 0, width: 500, height: 500, data: 'data:image/png;base64,AA==' });
  const line = coords.slice(0, 2);
  const add = (category, id, points, paintClass, structure = 'ground') =>
    addFeature(p, category, points, { id, structure, style: { paintClass, color: '#ff0000' } });
  add('custom_polygon', 'bottom', coords, 'bottom');
  add('custom_line', 'above-images', line, 'above-images', 'bridge');
  add('custom_polygon', 'land', coords, 'land');
  add('custom_line', 'water', line, 'water');
  add('primary', 'entity', line, 'entity');
  add('boundary_admin1', 'admin', line, undefined, 'bridge');
  add('custom_polygon', 'below-icons', coords, 'below-icons');
  add('custom_point', 'point', [coords[0]], undefined);
  p.styles.boundary_admin3.paintClass = 'top';
  add('boundary_admin3', 'top-admin', line, undefined, 'tunnel');
  addFeature(p, 'custom_text', [coords[0]], { id: 'text', name: 'Text' });
  let scene;
  const svg = drawing(p, { scale: 1, sceneParts: (parts) => { scene = parts; } });
  const keys = [
    'data-id="bottom"', 'd="M0 0H', '<image ', 'data-id="above-images"', 'data-id="land"',
    'data-id="water"', 'data-id="entity"', 'data-id="admin"', 'data-id="below-icons"',
    'data-id="point"', 'data-id="top-admin"', 'data-label="text"',
  ];
  let previous = -1;
  for (const key of keys) {
    const index = svg.indexOf(key);
    assert.ok(index > previous, key + ' paints above ' + keys[keys.indexOf(key) - 1]);
    previous = index;
  }
  assert.match(scene.bottom, /data-id="bottom"/);
  assert.doesNotMatch(scene.geometry, /data-id="(?:bottom|top-admin)"/);
  assert.match(scene.decorations, /data-top-paint=.*data-id="top-admin".*data-label="text"/);
  assert.doesNotMatch(drawing(p, { background: false, externalBackground: true }), /data-id="bottom"/);
});

test('moving an island out of the water plane paints the area and stops cutting a hole in the sea', () => {
  const p = createProject();
  p.extensions.display.lodEnabled = false;
  const sea = addFeature(p, 'sea', coords.map(q => ({ x: q.x * 4, y: q.y * 4 })));
  const island = addFeature(p, 'island', coords.map(q => ({ x: q.x + 400, y: q.y + 400 })), { id: 'island' });
  const center = { x: 650, y: 650 };
  assert.equal(containsWaterSurface(waterSurfaceLayout(p), sea, center), false);
  p.styles.island.paintClass = 'top';
  assert.equal(containsWaterSurface(waterSurfaceLayout(p), sea, center), true);
  assert.match(drawing(p), /data-top-paint=.*data-id="island"[^>]*fill="#/);
});
