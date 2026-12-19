import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8');
const dragScene = fs.readFileSync(new URL('../../src/editor/render/drag-scene.js', import.meta.url), 'utf8');

test('complex geometry drags publish at interactive cadence', () => {
  const match = source.match(/const interval = drag\.smartSourceIds\?\.length \? (\d+) : (\d+);/);
  assert.ok(match, 'drag frame gate should have explicit cadence');
  assert.ok(Number(match[1]) <= 32 && Number(match[2]) <= 32,
    `drag cadence is too sparse: ${match.slice(1).join('/') }ms`);
});

test('fast node drag hides every owned scene representation and caches its scan for the gesture', () => {
  assert.match(dragScene, /\[data-id\],\[data-casing\],\[data-label\],\[data-direction\],\[data-width-transition-features\]/);
  assert.match(dragScene, /export function patchDragScene/);
  assert.match(source, /if \(!drag\.fastDragNodes\)/);
  assert.match(source, /for \(const node of drag\.fastDragNodes\)/);
  // Label visibility is exercised against the rendered DOM during native
  // drags in desktop-editor-entry-audit.cjs, including a label absent from
  // the old collision layout. A source assertion forcing labels:false
  // prevented that required behavior without testing index rebuild cost.
  assert.doesNotMatch(source, /querySelectorAll\('\[data-id\]'\)\.forEach\(\(node\) =>/);
});
