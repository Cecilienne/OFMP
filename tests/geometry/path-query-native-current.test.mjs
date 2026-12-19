import test from 'node:test';
import assert from 'node:assert/strict';
import { measuredPath, pathHit, withPathQueryScope } from '../../src/editor/geometry/alignment/turnout.js';
import { nativeGeometryStats, nativePrepareSegments, nativeDisposeSegments, nativeNearestSegments, nativeTransverseSegments, setNativeGeometryEnabled } from '../../src/geometry-native/index.mjs';
import { transverseHit } from '../../src/editor/geometry/alignment/platform.js';

test('native nearest-path candidates preserve exact JS projection and source-index ties', () => {
  let seed = 91238;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const enabled = nativeGeometryStats.enabled;
  const indices = nativeGeometryStats.indices;
  try {
    for (const count of [8, 16, 180]) for (const offset of [0, 18000, 2e7, -1e9]) {
      const points = Array.from({ length: count }, (_, i) => ({ x: offset + (i % 13) * 7, y: offset + Math.sin(i * .4) * 300 }));
      points.splice(5, 0, { ...points[4] }); // zero-length edges retain source index gaps
      points.push({ ...points[0] }, { ...points[1] }); // duplicated/shared edges
      const path = measuredPath(points);
      setNativeGeometryEnabled(true);
      const prepared = nativePrepareSegments(path.segments, { preserveRecords: true, minimumCount: 8 });
      assert.ok(prepared, 'requires the compiled native index');
      assert.ok(nativeNearestSegments(prepared, points[0])?.length, 'requires native nearest query export');
      nativeDisposeSegments(prepared);
      withPathQueryScope(() => {
        for (const q of [...points, ...Array.from({ length: 400 }, () => ({ x: offset + random() * 200 - 50, y: offset + random() * 1000 - 500 }))]) {
          setNativeGeometryEnabled(false);
          const js = pathHit(path, q);
          setNativeGeometryEnabled(true);
          assert.deepEqual(pathHit(path, q), js, `projection at ${JSON.stringify(q)}`);
        }
      });
    }
    assert.equal(nativeGeometryStats.indices, indices, 'preview-scoped native indices must be released');
  } finally { setNativeGeometryEnabled(enabled); }
});

test('native transverse queries preserve curved, intersecting and shared-endpoint hits', () => {
  const enabled = nativeGeometryStats.enabled, indices = nativeGeometryStats.indices;
  try {
    for (const count of [8, 16, 180]) for (const offset of [0, 18000, 2e7, -1e9]) {
      const points = Array.from({ length: count + 1 }, (_, i) => ({ x: offset + Math.sin(i * .13) * 100, y: offset + Math.cos(i * .29) * 170 }));
      const path = measuredPath(points);
      setNativeGeometryEnabled(true);
      const prepared = nativePrepareSegments(path.segments, { preserveRecords: true, minimumCount: 8 });
      assert.ok(prepared);
      assert.ok(Array.isArray(nativeTransverseSegments(prepared, { ...points[0], angle: .2 }, { x: -Math.sin(.2), y: Math.cos(.2) }, 250)), 'requires the compiled transverse query');
      nativeDisposeSegments(prepared);
      withPathQueryScope(() => {
        for (let i = 0; i < 900; i++) {
          const pose = i < points.length ? { ...points[i], angle: i * .02 } : { x: offset + Math.sin(i) * 250, y: offset + Math.cos(i * .31) * 200, angle: i * .17 };
          setNativeGeometryEnabled(false);
          const js = transverseHit(path, pose, 250);
          setNativeGeometryEnabled(true);
          assert.deepEqual(transverseHit(path, pose, 250), js, `intersection at ${JSON.stringify(pose)}`);
        }
      });
    }
    assert.equal(nativeGeometryStats.indices, indices);
  } finally { setNativeGeometryEnabled(enabled); }
});
