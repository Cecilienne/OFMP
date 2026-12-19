import test from 'node:test';
import assert from 'node:assert/strict';
import { globeSelectionGeometry } from '../../src/planet/globe-selection.js';

test('globe crop selection follows a curved geodesic rectangle and stays finite', () => {
  const geometry = globeSelectionGeometry([
    { longitude: 172, latitude: -44 },
    { longitude: -166, latitude: -28 },
  ], 1 / 298.257223563);
  assert.ok(geometry);
  assert.equal(geometry.positions.length, 25 * 25 * 3);
  assert.equal(geometry.indices.length, 24 * 24 * 6);
  assert.equal(geometry.outline.length, 96 * 3);
  assert.ok([...geometry.positions, ...geometry.outline].every(Number.isFinite));
  const first = geometry.outline.slice(0, 3),
    next = geometry.outline.slice(3, 6);
  assert.ok(Math.hypot(first[0] - next[0], first[1] - next[1], first[2] - next[2]) < 0.02,
    'date-line selection should span the short 22° arc');
});

test('selection vertices lie on the same flattened ellipsoid as the globe mesh', () => {
  const flattening = 1 / 298.257223563,
    eccentricitySquared = flattening * (2 - flattening),
    geometry = globeSelectionGeometry([
      { longitude: -6.2, latitude: -43.5 },
      { longitude: -6.1, latitude: -43.4 },
    ], flattening, 24, 1.0002);
  assert.ok(geometry);
  for (let i = 0; i < geometry.positions.length; i += 3) {
    const [x, y, z] = geometry.positions.slice(i, i + 3),
      normalizedRadiusSquared = (x * x + z * z + y * y / (1 - eccentricitySquared)) / (1.0002 ** 2);
    assert.ok(Math.abs(normalizedRadiusSquared - 1) < 1e-10,
      'selection overlay must use the rendered globe’s ellipsoid equation');
  }
});

test('invalid or missing crop bounds clear the globe selection overlay', () => {
  assert.equal(globeSelectionGeometry(null), null);
  assert.equal(globeSelectionGeometry([{ longitude: 0, latitude: 0 }, { longitude: NaN, latitude: 1 }]), null);
});
