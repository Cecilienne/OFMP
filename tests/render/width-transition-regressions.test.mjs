import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { widthTransitions } from '../../src/editor/render/road-transitions.js';

test('width transition fill carries the same owner metadata as its border', () => {
  const project = createProject();
  const wide = addFeature(project, 'primary', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const narrow = addFeature(project, 'tertiary', [{ x: 100, y: 0 }, { x: 180, y: 0 }]);
  const result = widthTransitions(project, [wide, narrow],
    feature => feature === wide ? 18 : 8,
    feature => feature === wide ? '#112233' : '#445566', 1,
    () => 1, () => true, feature => ({ edgeColor: feature === wide ? '#aa0000' : '#00aa00' }));
  assert.match(result.borders, /data-width-transition-features=/);
  assert.match(result.fills, /data-width-transition-features=/,
    'the taper fill must be removable/redrawn with the same source ownership');
  assert.doesNotMatch(result.fills, /fill="#ffffff"/,
    'a transition must not introduce an opaque white patch');
});
