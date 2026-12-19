import test from 'node:test';
import assert from 'node:assert/strict';
import { geographicCoordinate, planetParameters, projectCoordinate } from '../../src/planet/coordinates.js';
import { groundDrag, groundFrame, groundTransform, localPlanetCoordinates } from '../../src/planet/ground-transform.js';

const near = (value, expected, tolerance = 0.001) =>
  assert.ok(Math.abs(value - expected) <= tolerance, `${value} versus ${expected}`);

test('translation carries the same ground metres to another latitude and across the date line', () => {
  const planet = planetParameters();
  const source = groundFrame({ longitude: 179.99, latitude: 5 }, planet);
  const target = groundFrame({ longitude: 180.01, latitude: 65 }, planet);
  const move = groundTransform(source, planet, { destination: target.center });
  const a = source.inverse({ x: -2000, y: 100 });
  const b = source.inverse({ x: 2000, y: 100 });
  const shifted = [a, b].map(move);
  near(target.forward(shifted[0]).x, -2000);
  near(target.forward(shifted[1]).x, 2000);
  near(target.forward(shifted[1]).y, 100);
  assert.ok(shifted[1].longitude > 180);
  const displayWidth = ([left, right]) =>
    projectCoordinate(right.longitude, right.latitude, planet).x -
    projectCoordinate(left.longitude, left.latitude, planet).x;
  assert.ok(displayWidth(shifted) > 2.3 * displayWidth([a, b]));
});

test('rotation, resize handles and shear operate in ground coordinates', () => {
  const planet = planetParameters({ radius: 3800000, flattening: 0.07 });
  const frame = groundFrame({ longitude: -72, latitude: -54 }, planet);
  const transform = groundTransform(frame, planet, { scaleX: 2, rotation: 90, shearY: 45 });
  const result = frame.forward(transform(frame.inverse({ x: 30, y: 10 })));
  near(result.x, -70);
  near(result.y, 60);
  const box = { x: -100, y: -60, width: 200, height: 120 };
  const drag = groundDrag(frame, planet, box, 'e', frame.inverse({ x: 100, y: 0 }),
    frame.inverse({ x: 150, y: 0 }));
  near(frame.forward(drag(frame.inverse({ x: -100, y: 0 }))).x, -100);
  near(frame.forward(drag(frame.inverse({ x: 100, y: 0 }))).x, 150);
});

test('a local edit accounts for both projected origin and placement scale', () => {
  const planet = planetParameters({ editorProjection: 'north' });
  const box = { x: 10000000, y: 9000000 };
  const local = localPlanetCoordinates({
    extent: { width: 1000 }, extensions: { planetWorkspaceScale: 3,
      planetOrigin: { editMode: 'full-geometry', planet, box } },
  });
  const point = { x: 200, y: 220 };
  const geo = local.toGeo(point);
  assert.deepEqual(geo, geographicCoordinate({ x: box.x + 600, y: box.y + 660 }, planet));
  near(local.fromGeo(geo).x, point.x);
  near(local.fromGeo(geo).y, point.y);
});
