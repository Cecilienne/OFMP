import assert from 'node:assert/strict';
import test from 'node:test';
import { referenceTouchesBox } from "../../src/editor/ui/engineering-tool.js";

const box = { x: 4, y: 4, x2: 6, y2: 6 };

test('box selection counts reference strokes touched at the border', () => {
  assert.equal(referenceTouchesBox({ type: 'line',
    a: { x: 0, y: 5 }, b: { x: 4, y: 5 } }, box), true);
  assert.equal(referenceTouchesBox({ type: 'line',
    a: { x: 0, y: 0 }, b: { x: 3, y: 3 } }, box), false);
  assert.equal(referenceTouchesBox({ type: 'circle',
    center: { x: 5, y: 5 }, radius: 1 }, box), true);
  assert.equal(referenceTouchesBox({ type: 'circle',
    center: { x: 5, y: 5 }, radius: 5 }, box), false);
});

test('box selection respects the visible arc, not its full circle', () => {
  const upper = { type: 'arc', center: { x: 5, y: 5 }, radius: 2,
    startAngle: Math.PI, endAngle: 0, clockwise: true };
  assert.equal(referenceTouchesBox(upper,
    { x: 4, y: 2.5, x2: 6, y2: 3.5 }), true);
  assert.equal(referenceTouchesBox(upper,
    { x: 4, y: 6.5, x2: 6, y2: 7.5 }), false);
});
