import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { polygon, clip, area, contains } from '../../src/editor/fill/geometry.js';
const ring = (coords) => coords.map(([x, y]) => ({ x, y }));
for (const excludeBuildings of [false, true])
  test(
    'land excludes the physical dead-end road without dividing its surrounding room, excludeBuildings=' +
      excludeBuildings,
    async () => {
      const p = createProject();
      p.extent = { width: 400, height: 350 };
      for (const coords of [
        [
          [20, 20],
          [380, 20],
          [380, 330],
          [20, 330],
          [20, 20],
        ],
        [
          [20, 150],
          [230, 150],
        ],
      ])
        addFeature(p, 'tertiary', ring(coords), {
          style: { widthM: 12 },
          extensions: { smartRoad: { enabled: false } },
        });
      const result = await executeFill({
        snapshot: fillSnapshot(p),
        revision: 'deadend-' + excludeBuildings,
        mode: 'land',
        point: { x: 130, y: 230 },
        options: { ignoreLowRoads: false, excludeBuildings, randomness: 0 },
        previewOnly: true,
      });
      assert.ok(result?.rings?.length);
      const road = polygon([
        ring([
          [40, 147],
          [220, 147],
          [220, 153],
          [40, 153],
        ]),
      ]);
      assert.ok(
        area(clip.intersection([polygon(result.rings)], [road])) < 0.01,
        'a topological leaf is still an occupied physical road',
      );
      for (const q of [
        { x: 130, y: 130 },
        { x: 130, y: 170 },
      ])
        assert.ok(contains(result.rings, q), 'the road spur must not discard either side of the surrounding room');
      assert.ok(!contains(result.rings, { x: 22, y: 230 }), 'through boundary road must remain excluded');
      assert.equal(
        await executeFill({
          revision: 'deadend-' + excludeBuildings,
          mode: 'land',
          point: { x: 130, y: 150 },
          options: { ignoreLowRoads: false, excludeBuildings, randomness: 0 },
          previewOnly: true,
        }),
        null,
      );
    },
  );
