import { test } from 'node:test';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import assert from 'node:assert/strict';
import { createProject, addFeature, validateProject, categories } from "../../src/editor/model/model.js";
import { arrowLayout, exportSVG } from "../../src/editor/render/render.js";
import { drivingSide, rememberDrivingSide } from "../../src/editor/model/driving-side.js";
import { setProperty } from "../../src/editor/model/properties.js";
import { gridMarkup } from "../../src/editor/render/grid.js";
import { GROUP_ORDER, orderedGroups, groupName } from "../../src/editor/ui/layer-groups.js";
import { junctionPoints } from "../../src/editor/geometry/junction-points.js";
import { junctions } from "../../src/editor/render/junctions.js";
import { mapSymbol } from "../../src/editor/render/map-symbols.js";

test('driving side inherits globally, overrides per object, and persists for subsequent types', () => {
  const p = createProject();
  const a = addFeature(p, 'secondary', [
    { x: 0, y: 100 },
    { x: 1000, y: 100 },
  ]);
  assert.equal(drivingSide(p, a), 'right');
  p.extensions.display = { drivingSide: 'left' };
  assert.equal(drivingSide(p, a), 'left');
  setProperty(a, 'driving_side', 'right');
  rememberDrivingSide(p, 'right');
  const b = addFeature(p, 'primary', [
    { x: 0, y: 500 },
    { x: 1000, y: 500 },
  ]);
  assert.equal(drivingSide(p, b), 'right');
  const restored = validateProject(JSON.parse(JSON.stringify(p)));
  const c = addFeature(restored, 'street', [
    { x: 0, y: 700 },
    { x: 1000, y: 700 },
  ]);
  assert.equal(drivingSide(restored, c), 'right');
  assert.equal(restored.extensions.display.drivingSide, 'left');
  rememberDrivingSide(restored, '');
  assert.equal(
    drivingSide(
      restored,
      addFeature(restored, 'trunk', [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ]),
    ),
    'left',
  );
  assert.equal(drivingSide(restored, restored.features[0]), 'right');
});

test('two-way arrows swap sides without changing direction or pair spacing', () => {
  const p = createProject();
  const f = addFeature(
    p,
    'primary',
    [
      { x: 0, y: 100 },
      { x: 1000, y: 100 },
    ],
    { style: { widthM: 40 } },
  );
  const right = arrowLayout(p, f, 2);
  p.extensions.display = { drivingSide: 'left' };
  const left = arrowLayout(p, f, 2);
  assert.ok(right.length >= 4);
  assert.equal(left.length, right.length);
  for (let i = 0; i < right.length; i++) {
    assert.equal(left[i].x, right[i].x);
    assert.equal(left[i].angle, right[i].angle);
    assert.equal(left[i].y + right[i].y, 200);
    assert.equal(Math.abs(left[i].y - 100), 10);
  }
});

test('major and minor grid uses constant-size SVG patterns, clipped to the visible canvas', () => {
  const markup = gridMarkup({ width: 1e12, height: 1e12 }, { x: 0, y: 0, w: 1e11, h: 1e11 }, 1e-8);
  assert.equal((markup.match(/<pattern /g) || []).length, 2);
  assert.ok(markup.length < 1200);
  assert.match(markup, /grid-major/);
  assert.match(markup, /grid-minor/);
});

test('sidebar presentation changes without changing persisted group names', () => {
  assert.deepEqual(orderedGroups(categories), GROUP_ORDER);
  assert.equal(groupName('路网'), '道路');
  assert.equal(categories.find((c) => c.id === 'primary').group, '路网');
});

test('airfield lines and footbridges stay in the road group at its end', () => {
  const roads = categories.filter((c) => c.group === '路网');
  const ordinaryMax = Math.max(...roads
    .filter((c) => !['footbridge', 'runway', 'taxiway'].includes(c.id))
    .map((c) => c.order));
  for (const id of ['footbridge', 'runway', 'taxiway']) {
    const c = categories.find((item) => item.id === id);
    assert.equal(c.group, '路网', id);
    assert.ok(c.order > ordinaryMax, `${id} should follow ordinary roads`);
  }
});

test('road crossings stay on the normal paint path without quadratic round patches', () => {
  const p = createProject();
  const side = addFeature(
    p,
    'street',
    [
      { x: 0, y: 200 },
      { x: 300, y: 200 },
    ],
    { style: { widthM: 80 } },
  );
  const main = addFeature(
    p,
    'secondary',
    [
      { x: 300, y: 500 },
      { x: 300, y: 200 },
      { x: 600, y: 0 },
    ],
    { style: { widthM: 40 } },
  );
  const points = junctionPoints(p, [side, main]);
  assert.equal(points.length, 1);
  assert.equal(points[0].segments.size, 3);
  const result = junctions(p, [side, main], 1, {
    width: (f) => f.style.widthM,
    color: (f) => (f === main ? '#ffff00' : '#ffffff'),
    edge: 1,
  });
  assert.equal(result.byFeature.size, 0);
  assert.doesNotMatch(result.borders + result.fills, /data-junction="round"/);
});

test('long segments do not allocate grid cells and all coincident junction participants survive', () => {
  const p = createProject();
  const a = addFeature(p, 'street', [
    { x: -1e9, y: -1e9 },
    { x: 1e9, y: 1e9 },
  ]);
  const b = addFeature(p, 'street', [
    { x: -1e9, y: 1e9 },
    { x: 1e9, y: -1e9 },
  ]);
  const c = addFeature(p, 'street', [
    { x: 0, y: 0 },
    { x: 0, y: 100 },
  ]);
  const points = junctionPoints(p, [a, b, c]);
  assert.equal(points.length, 1);
  assert.equal(points[0].segments.size, 3);
});

test('OSM facility icons are inline and exported without external image dependencies', () => {
  const p = createProject();
  for (const id of ['traffic_signals', 'crossing', 'bus_stop', 'pharmacy', 'rail_crossing']) {
    assert.match(mapSymbol(id, '#545454'), /<path/);
    addFeature(p, id, [{ x: 100, y: 100 }]);
  }
  p.extensions.display = { lodEnabled: false };
  const svg = exportSVG(p, 1000);
  assert.equal((svg.match(/data-map-symbol=/g) || []).length, 5);
  assert.doesNotMatch(svg, /<image/);
});
