import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { applyStyleBundle, validateStyleBundle } from '../../src/editor/model/style-io.js';
import { stylePreset } from '../../src/editor/model/style-resource.js';
import { labelLayout, VectorTileCache } from '../../src/editor/render/tiles.js';
import { drawing } from '../../src/editor/render/render.js';
import { resolvedStyle } from '../../src/editor/model/style-resolver.js';
import { applyLayerStyleEdit } from '../../src/editor/model/layer-style-edit.js';
import { createStyleArchive, readStyleFile } from '../../src/editor/model/style-package.js';
for (const preset of ['osm', 'gray', 'dark'])
  test(`${preset} numbered unnamed roads use the official shield zoom thresholds and sizes`, () => {
    const p = createProject();
    applyStyleBundle(p, stylePreset(preset), { replace: true });
    for (const [id, min] of Object.entries({ motorway: 10, trunk: 11, primary: 11, secondary: 12, tertiary: 13 })) {
      const f = addFeature(
        p,
        id,
        [
          { x: 0, y: 0 },
          { x: 400000, y: 0 },
        ],
        { properties: { ref: 'G123' } },
      );
      assert.equal(labelLayout(p, [f], 2 ** (min - 1) / 156543.033928).filter((m) => m.kind === 'shield').length, 0);
      for (const [z, size] of [
        [min, 10],
        [16, 11],
        [18, 12],
      ]) {
        const marks = labelLayout(p, [f], 2 ** z / 156543.033928, {
          x: 0,
          y: -100000,
          w: 400000,
          h: 200000,
          x2: 400000,
          y2: 100000,
        });
        assert.ok(marks.length > 0, id + ' z' + z);
        assert.ok(marks.every((m) => m.name === 'G123' && m.size === size));
      }
    }
  });
test('reference colors, rounded frame and imported zoom rules survive portable style export', () => {
  const p = createProject();
  applyStyleBundle(p, stylePreset('osm'), { replace: true });
  const f = addFeature(
    p,
    'primary',
    [
      { x: 0, y: 0 },
      { x: 3000, y: 0 },
    ],
    { properties: { ref: 'S8;G12' } },
  );
  const ref = resolvedStyle(p, f, 16).roadRef;
  assert.equal(ref.fillColor, '#f6e4cf');
  assert.equal(ref.strokeColor, '#d4b894');
  const svg = drawing(p, { scale: 2 ** 16 / 156543.033928 });
  assert.match(svg, /data-road-ref=/);
  assert.match(svg, />S8<\/tspan>/);
  assert.match(svg, />G12<\/tspan>/);
  assert.deepEqual(
    readStyleFile(createStyleArchive(stylePreset('osm'))).styles.primary.roadRef,
    stylePreset('osm').styles.primary.roadRef,
  );
  applyLayerStyleEdit(p, 'primary', {
    style: { ...p.styles.primary, roadRef: { ...p.styles.primary.roadRef, sizePx: 15, fillColor: '#abcdef' } },
    styleRanges: p.extensions.display.styleRanges.primary,
    policies: p.extensions.stylePolicies.primary,
    minZoom: 5,
  });
  for (const z of [13, 16, 18]) {
    assert.equal(resolvedStyle(p, f, z).roadRef.sizePx, 15);
    assert.equal(resolvedStyle(p, f, z).roadRef.fillColor, '#abcdef');
  }
});
test('invalid reference limits are rejected and unsafe text is escaped', () => {
  const b = stylePreset('osm');
  b.styles.primary.roadRef.maxRows = 0;
  assert.throws(() => validateStyleBundle(b), /编号/);
  const p = createProject(),
    f = addFeature(
      p,
      'primary',
      [
        { x: 0, y: 0 },
        { x: 3000, y: 0 },
      ],
      { properties: { ref: '<script>' } },
    );
  assert.ok(!drawing(p, { scale: 1 }).includes('<script>'));
});
test('reference collision margin changes the real exclusion region, including outside the painted frame', () => {
  const p = createProject(),
    roads = [0, 200].map((y, i) =>
      addFeature(
        p,
        'primary',
        [
          { x: 0, y },
          { x: 2000, y },
        ],
        { properties: { ref: 'S' + i } },
      ),
    );
  p.styles.primary.roadRef.marginPx = 0;
  const small = labelLayout(p, roads, 1).length;
  p.styles.primary.roadRef.marginPx = 120;
  const large = labelLayout(p, roads, 1).length;
  assert.ok(small > large, `margin must change placements: ${small} vs ${large}`);
});
test('reference frame painted extent matches the screen extent used by collision and hit testing', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'primary',
      [
        { x: 0, y: 0 },
        { x: 3000, y: 0 },
      ],
      { properties: { ref: 'G123' } },
    ),
    scale = 2 ** 16 / 156543.033928;
  const mark = labelLayout(p, [f], scale).find((m) => m.kind === 'shield'),
    svg = drawing(p, { scale });
  const attributes = svg.match(/<g data-road-ref="[^"]+"[^>]*><rect ([^>]+)\/>/)[1];
  const width = Number(attributes.match(/\bwidth="([^"]+)"/)[1]),
    stroke = Number(attributes.match(/\bstroke-width="([^"]+)"/)[1]);
  assert.ok(Math.abs((width + stroke) * scale - mark.widthPx) < 1e-7);
});
test('individually editable layer objects own both zoom limits while locked layers keep layer limits', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'primary',
      [
        { x: 0, y: 0 },
        { x: 1000, y: 0 },
      ],
      { name: '单独显示', properties: { ref: 'G123' }, display: { minZoom: 10, maxZoom: 14 } },
    ),
    cache = new VectorTileCache();
  p.extensions.stylePolicies.primary.allowStyle = true;
  p.extensions.stylePolicies.primary.allowVisibility = true;
  assert.ok(cache.layout(p, 1, 2 ** 13 / 156543.033928).features.includes(f));
  assert.ok(!cache.layout(p, 2, 2 ** 15 / 156543.033928).features.includes(f));
  assert.equal(
    labelLayout(p, [f], 2 ** 15 / 156543.033928).length,
    0,
    'hidden objects cannot leave a reference shield behind',
  );
  p.extensions.stylePolicies.primary.allowStyle = false;
  assert.ok(!cache.layout(p,3,2**15/156543.033928).features.includes(f),'visibility permission is independent from paint permission');
  p.extensions.stylePolicies.primary.allowVisibility = false;
  assert.ok(cache.layout(p, 4, 2 ** 15 / 156543.033928).features.includes(f));
});
test('enabling references on a layer with no authored reference fields uses the editor defaults', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'primary',
      [
        { x: 0, y: 0 },
        { x: 10000, y: 0 },
      ],
      { properties: { ref: 'S12' } },
    );
  p.styles.primary.roadRef = { enabled: true };
  for (const range of p.extensions.display.styleRanges.primary) delete range.style.roadRef;
  assert.equal(labelLayout(p, [f], 2 ** 12 / 156543.033928).length, 0);
  const marks = labelLayout(p, [f], 2 ** 13 / 156543.033928);
  assert.ok(marks.length);
  assert.equal(marks[0].size, 10);
});
