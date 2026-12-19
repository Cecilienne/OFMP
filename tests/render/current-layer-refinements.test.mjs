import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { stylePreset } from '../../src/editor/model/style-resource.js';
import { applyStyleBundle } from '../../src/editor/model/style-io.js';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { labelLayout } from '../../src/editor/render/tiles.js';
import { GROUP_ORDER } from '../../src/editor/ui/layer-groups.js';
import { categories } from '../../src/editor/model/model.js';
import { lineGlyphAnglesFit } from '../../src/editor/render/text-collision.js';

test('custom categories precede imported SVG categories', () =>
  assert.ok(GROUP_ORDER.indexOf('自定义') < GROUP_ORDER.indexOf('矢量对象')));
for (const preset of ['osm', 'gray', 'dark'])
  test(`${preset}: z13 labels fit short eligible roads and tolerate westward bends`, () => {
    const p = createProject();
    applyStyleBundle(p, stylePreset(preset), { replace: true });
    const scale = 2 ** 13 / 156543.033928;
    const roads = Array.from({ length: 8 }, (_, i) =>
      addFeature(
        p,
        'primary',
        [
          { x: 2000, y: i * 600 },
          { x: 1000, y: i * 600 - 1 },
          { x: 0, y: i * 600 + 1 },
        ],
        { name: `道路${i}` },
      ),
    );
    const marks = labelLayout(p, roads, scale);
    assert.ok(new Set(marks.map((m) => m.id)).size >= 6, `eligible z13 westbound names: ${marks.length}/8`);
  });
test('dark background is near black and named junction facilities use white on black', () => {
  const b = stylePreset('dark');
  assert.ok(parseInt(b.theme.background.slice(1, 3), 16) <= 28);
  for (const id of ['bridge_name', 'motorway_junction', 'junction'])
    if (b.styles[id]) {
      assert.equal(b.styles[id].label.color, '#ffffff', id);
      assert.equal(b.styles[id].label.haloColor, '#000000', id);
    }
});
test('a short line name is measured as text, without the 28px text editing target floor', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'primary',
      [
        { x: 0, y: 0 },
        { x: 300, y: 0 },
      ],
      { name: '路' },
    );
  assert.equal(labelLayout(p, [f], 2 ** 13 / 156543.033928).length, 1);
});
for (const id of ['gray', 'dark'])
  test(`${id}: every road arrow follows the neutral palette`, () => {
    const p = stylePreset(id);
    for (const c of categories.filter((c) => c.group === '路网'))
      assert.equal(p.styles[c.id].arrowColor, id === 'gray' ? '#46525e' : '#394754', c.id);
  });
for (const preset of ['osm', 'gray', 'dark'])
  test(`${preset}: gentle accumulated curvature is allowed when consecutive glyph angles fit`, () => {
    const p = createProject();
    applyStyleBundle(p, stylePreset(preset), { replace: true });
    const points = Array.from({ length: 91 }, (_, i) => {
      const angle = ((i - 45) * Math.PI) / 180;
      return { x: 900 * Math.sin(angle), y: 900 * (1 - Math.cos(angle)) };
    });
    const f = addFeature(p, 'primary', points, { name: '弯曲道路示例' });
    assert.ok(
      labelLayout(p, [f], 2 ** 13 / 156543.033928).length > 0,
      'total bend cannot replace the per-character curvature rule',
    );
  });
test('per-character curvature still rejects a right angle between adjacent glyphs', () => {
  assert.equal(
    lineGlyphAnglesFit(
      [
        { x: 0, y: 0 },
        { x: 30, y: 0 },
        { x: 30, y: 30 },
      ],
      [10, 10, 10, 10, 10, 10],
    ),
    false,
  );
});
