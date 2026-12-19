import test from 'node:test';
import assert from 'node:assert/strict';
import { styleLayoutScale } from '../../src/editor/render/style-zoom.js';

test('invalid saved range lists do not prevent style layout', () => {
  const project = { styles: {}, features: [], extensions: { display: {
    styleRanges: { missing: null, invalid: { minZoom: 4 }, valid: [null, { minZoom: 8, style: {} }] },
  } } };
  assert.doesNotThrow(() => styleLayoutScale(project, 1, 1));
});
