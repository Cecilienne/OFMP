import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offsetPath, curveConnector } from "../../src/smart-roads/geometry/offset-path.js";

test('offset preview tolerates repeated drawing points and preserves both endpoints', () => {
  const input = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ];
  assert.deepEqual(offsetPath(input, 10), [
    { x: 0, y: 10 },
    { x: 100, y: 10 },
  ]);
  assert.deepEqual(offsetPath(input, -10), [
    { x: 0, y: -10 },
    { x: 100, y: -10 },
  ]);
  assert.equal(input.length, 3);
});

test('sharp and reversing corners stay bounded rather than creating long spikes', () => {
  for (const end of [
    { x: 0, y: 0 },
    { x: 0, y: 0.01 },
  ]) {
    const result = offsetPath([{ x: 0, y: 0 }, { x: 100, y: 0 }, end], 10);
    assert.ok(result.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
    assert.ok(result.every((p) => Math.abs(p.x) <= 140 && Math.abs(p.y) <= 40));
  }
});

test('connector follows endpoint travel directions and has a bounded preview resolution', () => {
  const result = curveConnector({ x: 0, y: 0, dx: 1, dy: 0 }, { x: 100, y: 100, dx: 0, dy: 1 });
  assert.deepEqual(result[0], { x: 0, y: 0 });
  assert.deepEqual(result.at(-1), { x: 100, y: 100 });
  assert.ok(result[1].x > result[1].y);
  assert.ok(100 - result.at(-2).y > 100 - result.at(-2).x);
  assert.equal(
    curveConnector({ x: 0, y: 0, dx: 1, dy: 0 }, { x: 100, y: 0, dx: 1, dy: 0 }, { steps: 1e9 }).length,
    257,
  );
});
