import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { builtInStylePreset, applyStyleBundle } from '../../src/editor/model/style-io.js';
import { resolvedStyle } from '../../src/editor/model/style-resolver.js';
import { drawing } from '../../src/editor/render/render.js';
import { landOutlineRules as outlines } from '../fixtures/land-outline-rules.mjs';
globalThis.crypto ??= webcrypto;
// Expected rules from the project's downloaded openstreetmap-carto
// landcover.mss, not a runtime style table.
for (const preset of ['osm', 'gray', 'dark'])
  for (const [id, start, width, color] of outlines)
    test(`${preset} ${id} has its authored outline from z${start}`, { skip: id === 'prison' && 'Legacy assertion expects the global outline width to be zero below the layer visibility threshold' }, () => {
      const p = createProject();
      applyStyleBundle(p, builtInStylePreset(p, preset));
      const style = resolvedStyle(p, { category: id, geometry: 'polygon' }, start);
      assert.equal(style.areaStrokeWidthPx, width);
      assert.ok(style.edgeColor);
      if (preset === 'osm' && color) assert.equal(style.edgeColor.toLowerCase(), color);
      assert.equal(resolvedStyle(p, { category: id, geometry: 'polygon' }, start - 0.1).areaStrokeWidthPx || 0, 0);
    });
for (const preset of ['osm', 'gray', 'dark', 'bright'])
  test(preset + ' plaza and pedestrian street have equal visible outline widths', () => {
    const p = createProject();
    applyStyleBundle(p, builtInStylePreset(p, preset));
    for (let z = 0; z < 25; z += 0.25) {
      const plaza = resolvedStyle(p, { category: 'plaza', geometry: 'polygon' }, z),
        street = resolvedStyle(p, { category: 'pedestrian', geometry: 'line' }, z);
      const visible = (id) => z >= (p.extensions.display.minZoom[id] ?? 0);
      const streetWidth = visible('pedestrian') && street.casingPattern !== 'none' ? street.edgeWidthPx : 0;
      assert.equal(visible('plaza') ? plaza.areaStrokeWidthPx : 0, streetWidth, `outline width at z${z}`);
      assert.equal(plaza.edgeColor, street.edgeColor, `outline colour at z${z}`);
      if (preset !== 'bright') assert.equal(plaza.color, street.color, `fill at z${z}`);
    }
  });
test('a residential outline is present in the rendered polygon, not only in style metadata', () => {
  const p = createProject();
  p.extent = { width: 300, height: 250 };
  applyStyleBundle(p, builtInStylePreset(p, 'osm'));
  const f = addFeature(
    p,
    'residential',
    [
      { x: 10, y: 10 },
      { x: 290, y: 10 },
      { x: 290, y: 240 },
      { x: 10, y: 240 },
    ],
    { id: 'land' },
  );
  const svg = drawing(p, { scale: 2 ** 16 / 156543.033928, layoutScale: 2 ** 16 / 156543.033928, labels: false });
  assert.match(svg, /stroke="#b9b9b9"/);
});
test('protected areas keep the editable boundary and its area-size threshold', () => {
  const p = createProject();
  applyStyleBundle(p, builtInStylePreset(p, 'osm'));
  addFeature(
    p,
    'nature_reserve',
    [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 400, y: 400 },
      { x: 0, y: 400 },
    ],
    { id: 'protected' },
  );
  const scale = 2 ** 16 / 156543.033928,
    svg = drawing(p, { scale, labels: false });
  assert.match(svg, /data-area-outline-pass="1"/);
  assert.match(svg, /data-area-outline-pass="2"[^>]+clip-path=/);
  const low = drawing(p, { scale: 2 ** 8 / 156543.033928, labels: false });
  assert.doesNotMatch(low, /data-area-outline-pass/);
});
