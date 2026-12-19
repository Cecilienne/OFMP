import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelLines, labelMetrics } from '../../src/editor/model/label-layout.js';

test('Cyrillic words are not split into individual characters', () => {
  assert.deepEqual(labelLines('Москва', { sizePx: 12, wrapWidthPx: 20 }), ['Москва']);
  assert.equal(labelMetrics('Москва', 1, { sizePx: 12 }).width, 6 * 12 * 0.58);
});
