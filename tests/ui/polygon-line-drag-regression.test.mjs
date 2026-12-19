import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('polygon edge drag uses the shared line gesture before area movement', () => {
  const source = fs.readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8');
  const lineDrag = source.indexOf('const lineDrag =');
  const lineCapture = source.indexOf('if (lineDrag) {', lineDrag);
  const areaMove = source.indexOf("if (tool === 'box' || !target || (areaInterior", lineDrag);
  assert.ok(lineDrag >= 0 && lineCapture >= 0 && areaMove >= 0 && lineCapture < areaMove,
    'polygon edge insertion must be resolved before the area move/box branch');
  assert.match(source.slice(lineDrag, lineCapture), /pathGestureCandidateAt/);
});

test('plain object clicks preserve smart-centre priority among same-layer roads', () => {
  const source = fs.readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8');
  assert.match(source, /function hit\(q, preferSelected = false, smartCenterMode = 'all'\)/);
  assert.match(source, /let target = hit\(q, true, 'same-layer'\)/,
    'plain object clicks should retain centreline priority over roads on the same layer');
  assert.match(source, /const sameLayerSmartCentre = smartCenterMode === 'same-layer'/,
    'same-layer priority must be applied inside visual candidate resolution');
});
