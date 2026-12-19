import test from 'node:test';
import assert from 'node:assert/strict';
import { planetParameters, projectCoordinate } from '../../src/planet/coordinates.js';
import { graticuleMarkup } from '../../src/planet/graticule.js';
import { projectedGridPlan } from '../../src/planet/grid-plan.js';

for (const projection of ['north', 'south'])
  test(
    projection + ' close-up graticule includes nearby latitudes instead of fixed 15 degree circles',
    () => {
      const p = planetParameters({ editorProjection: projection }),
        latitude = projection === 'north' ? 70 : -70,
        q = projectCoordinate(30, latitude, p);
      const view = { x: q.x - 2500, y: q.y - 1500, w: 5000, h: 3000 };
      const svg = graticuleMarkup(p, view, 0.2);
      const labels = [...svg.matchAll(/>([\d.]+)°[NS]</g)].map((m) => Number(m[1]));
      assert.ok(
        labels.some((value) => Math.abs(value - 70) < 0.1),
        'visible close-up must have nearby parallels: ' + labels,
      );
    },
  );
test('all projected grids keep bounded density and finite local geometry from overview to metre views', () => {
  for (const projection of ['mercator', 'north', 'south'])
    for (const width of [40_000_000, 1_000_000, 100_000, 1000, 10, 1])
      for (const longitude of [0, 30, 179.999]) {
        const p = planetParameters({ editorProjection: projection }),
          latitude = projection === 'south' ? -70 : 70,
          q = projectCoordinate(longitude, latitude, p),
          view = { x: q.x - width / 2, y: q.y - width * 0.35, w: width, h: width * 0.7 };
        const plan = projectedGridPlan(p, view);
        assert.ok(
          plan.lines.length >= 4 && plan.lines.length <= 40,
          JSON.stringify({ projection, width, longitude, count: plan.lines.length }),
        );
        assert.ok(plan.labels.length > 0);
        for (const line of plan.lines)
          for (const point of line.points) assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
        if (width <= 100_000)
          assert.equal(
            new Set(plan.labels.map((label) => label.text)).size,
            plan.labels.length,
            'tiny steps must not round distinct graticule values to the same text',
          );
      }
});
