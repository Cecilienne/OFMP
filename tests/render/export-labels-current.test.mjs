import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { labelLayout } from '../../src/editor/render/tiles.js';
import { containsPoint } from '../../src/editor/geometry/rings.js';
import { drawing, exportSVG } from '../../src/editor/render/render.js';
import { builtInStylePreset, applyStyleBundle } from '../../src/editor/model/style-io.js';
const rect = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
for (const preset of ['osm', 'gray', 'dark']) {
  test(preset + ' aerialway station names start at the official z14', () => {
    const p = createProject();
    applyStyleBundle(p, builtInStylePreset(p, preset));
    const f = addFeature(p, 'aerialway_station', [{ x: 500, y: 500 }], { name: '索道站' });
    assert.ok(labelLayout(p, [f], 2 ** 14 / 156543.033928).some((m) => m.id === f.id));
  });
  test(preset + ' ferry names actually render at z13, not only at z24', () => {
    const p = createProject();
    applyStyleBundle(p, builtInStylePreset(p, preset));
    const f = addFeature(
      p,
      'ferry',
      [
        { x: 0, y: 200 },
        { x: 20000, y: 200 },
      ],
      { name: '轮渡航线' },
    );
    assert.ok(labelLayout(p, [f], 2 ** 13 / 156543.033928).some((m) => m.id === f.id));
    assert.equal(labelLayout(p, [f], 2 ** 12 / 156543.033928).length, 0);
  });
  test(
    preset + ' plaza appears at z15 and fuses with a visible pedestrian street',
    () => {
      const p = createProject();
      applyStyleBundle(p, builtInStylePreset(p, preset));
      p.extent = { width: 600, height: 500 };
      addFeature(
        p,
        'pedestrian',
        [
          { x: 0, y: 220 },
          { x: 500, y: 220 },
        ],
        { style: { widthM: 20 }, extensions: { smartRoad: { enabled: false } } },
      );
      addFeature(p, 'plaza', rect(200, 215, 100, 160), { id: 'plaza-under-test' });
      for (const z of [14, 14.7])
        assert.doesNotMatch(
          drawing(p, { scale: 2 ** z / 156543.033928, labels: false }),
          /data-id="plaza-under-test"/,
          `plaza is hidden at z${z}`,
        );
      for (const z of [15, 15.5, 16, 17, 19]) {
        const scale = 2 ** z / 156543.033928;
        const outline = /data-id="plaza-under-test" data-area-outline-pass="1"[^>]*stroke-width="([^"]+)"/.exec(
          drawing(p, { scale, labels: false }),
        );
        const map = drawing(p, { scale, labels: false });
        if (preset === 'gray' && z < 16) {
          assert.equal(outline, null, `z${z}`);
          assert.doesNotMatch(map, /data-outline-fusion/, `z${z}`);
        } else {
          assert.ok(outline, `z${z}`);
          assert.ok(Math.abs(Number(outline[1]) * scale - (z < 17 ? 1.2 : 1.6)) < 1e-8, `z${z}`);
          assert.match(map, /data-outline-fusion/, `z${z}`);
        }
      }
    },
  );
}
test('water label anchors and glyph boxes respect islands just like painted water', () => {
  const p = createProject();
  p.extent = { width: 1000, height: 1000 };
  p.extensions.display.lodEnabled = false;
  const water = addFeature(p, 'water', rect(0, 0, 1000, 1000), { name: '测试湖', label: { sizePx: 14 } });
  const island = addFeature(p, 'island', rect(180, 180, 640, 640));
  const marks = labelLayout(p, p.features, 1).filter((m) => m.id === water.id);
  assert.ok(marks.length, 'a large water body must retain a water label');
  for (const mark of marks) {
    assert.equal(containsPoint(p, island, mark), false, 'water text sits on the island');
    for (const q of [
      { x: mark.box.x, y: mark.box.y },
      { x: mark.box.x2, y: mark.box.y2 },
    ])
      assert.equal(containsPoint(p, island, q), false);
  }
});
test('explicit export z controls visibility independently of output resolution', () => {
  const p = createProject();
  p.extent = { width: 1000, height: 800 };
  const f = addFeature(p, 'custom_point', [{ x: 200, y: 200 }], {
    style: { iconSizePx: 12 },
    display: { minZoom: 17 },
  });
  for (const width of [400, 4000]) {
    assert.doesNotMatch(
      exportSVG(p, width, () => true, false, { zoom: 16 }),
      new RegExp('data-id="' + f.id + '"'),
    );
    assert.match(
      exportSVG(p, width, () => true, false, { zoom: 18 }),
      new RegExp('data-id="' + f.id + '"'),
    );
  }
});
test('exported shared-casing masks use XML attributes rather than HTML-only boolean attributes', () => {
  const p = createProject();
  p.extensions.display.lodEnabled = false;
  for (const level of [-1, 1])
    addFeature(
      p,
      'street',
      [
        { x: 10, y: 100 },
        { x: 1000, y: 100 },
      ],
      { level, extensions: { smartRoad: { enabled: false } } },
    );
  addFeature(p, 'building', rect(50, 50, 200, 200), { level: 0 });
  assert.doesNotMatch(exportSVG(p, 800), /\sdata-[\w-]+(?=\s|>)(?!\s*=)/);
});
