import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rankTemplates,
  placeTemplate,
  sourceTemplateStatus,
  createSeededRandom,
} from '../../src/building/src/ofmp-generator.mjs';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { sourceLayoutIdentity, expandedSourceExclusions } from '../../src/building/src/source-identities.mjs';

test('layout identity excludes duplicate source windows despite reordered, moved and rotated footprints', () => {
  const source = {
    buildings: [{ ring_dm: rectangle(0, 0, 100, 80) }, { ring_dm: rectangle(130, 30, 60, 120) }],
  };
  const rotated = {
    buildings: [...source.buildings].reverse().map((b) => {
      const raw = b.ring_dm.slice(0, -1).map(([x, y]) => [400 - y, 200 + x]);
      const reordered = [...raw.slice(2), ...raw.slice(0, 2)].reverse();
      return { ring_dm: [...reordered, reordered[0]] };
    }),
  };
  const different = {
    buildings: [{ ring_dm: rectangle(0, 0, 110, 80) }, { ring_dm: rectangle(130, 30, 60, 120) }],
  };
  assert.equal(sourceLayoutIdentity(source), sourceLayoutIdentity(rotated));
  assert.notEqual(sourceLayoutIdentity(source), sourceLayoutIdentity(different));
  assert.deepEqual(expandedSourceExclusions({ templates: [source, rotated, different] }, [0]), [0, 1]);
});

const rectangle = (x, y, w, h) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
  [x, y],
];
const target = rectangle(0, 0, 100, 100).map(([x, y]) => ({ x, y }));

test('excluding the whole ranked shortlist discovers the other eligible source templates', () => {
  const pack = {
    styleFamily: 'japan',
    templates: Array.from({ length: 300 }, (_, index) => ({
      ring_dm: rectangle(0, 0, 1000, 1000),
      buildings: [
        {
          tags: { building: 'house' },
          ring_dm: rectangle(300 + index / 10, 300, 200, 220),
        },
      ],
    })),
  };
  const first = rankTemplates(pack, target),
    excluded = first.map((c) => c.index);
  assert.equal(first.length, 256);
  const next = rankTemplates(pack, target, {
    excludeTemplateIndexes: excluded,
  });
  assert.ok(next.length > 0, 'all remaining sources were hidden behind the cached shortlist');
  assert.ok(next.every((c) => !excluded.includes(c.index)));
  assert.equal(rankTemplates(pack, target).length, 256, 'source exclusions contaminated the ordinary cached query');
});

test('valid Chinese source blocks remain selectable for their exact original parcel', async () => {
  const pack = JSON.parse(
    gunzipSync(await readFile(new URL('../../src/building/runtime-data/china/templates-v1.json.gz', import.meta.url))),
  );
  for (const index of [1087, 3166]) {
    const status = sourceTemplateStatus(pack, index);
    assert.ok(status.withinOwnParcel && status.overlapFree, 'fixture source geometry is not intrinsically valid');
    const ring = pack.templates[index].ring_dm.map(([x, y]) => ({
      x: x / 10,
      y: y / 10,
    }));
    const result = placeTemplate(pack, ring, {
      templateIndexes: [index],
      allowSplit: false,
      random: createSeededRandom('source-self-' + index),
    });
    assert.equal(result.index, index);
  }
});

test('successive fill batches use fresh legal source blocks instead of repeatedly choosing the same shortlist winner', async () => {
  const { executeFill } = await import('../../src/editor/fill/worker.js');
  const pack = {
    styleFamily: 'japan',
    templates: Array.from({ length: 80 }, (_, index) => ({
      ring_dm: rectangle(0, 0, 1000, 1000),
      buildings: [
        {
          tags: { building: 'house' },
          ring_dm: rectangle(250, 300, 180 + index * 2, 220),
        },
      ],
    })),
  };
  const used = new Set(),
    message = {
      snapshot: { extent: { width: 200, height: 200 }, features: [] },
      revision: 'fresh-source-integration',
      mode: 'building',
      options: { style: 'japan', buildingMode: 'draw', maxBlockArea: 1e6 },
      point: { x: 60, y: 60 },
      rings: [rectangle(20, 20, 100, 100).map(([x, y]) => ({ x, y }))],
      seed: 'repeat-query',
    };
  for (let batch = 0; batch < 25; batch++) {
    const result = await executeFill({ ...message, usedTemplateIndexes: [...used] }, { loadPack: async () => pack });
    assert.equal(result.strategy, 'full-source', 'novelty bypassed a legal complete-source placement');
    const ids = new Set(result.source.map((s) => s.template));
    assert.ok(
      [...ids].every((id) => !used.has(id)),
      'batch ' + batch + ' reused source ' + [...ids],
    );
    for (const id of ids) used.add(id);
  }
  assert.ok(used.size >= 25);
  const reset = await executeFill({ ...message, usedTemplateIndexes: [] }, { loadPack: async () => pack });
  const again = await executeFill({ ...message, usedTemplateIndexes: [] }, { loadPack: async () => pack });
  assert.deepEqual(reset.source, again.source, 'usage from another project leaked into source selection');
});

test('reroll can reuse a source elsewhere on the map without reusing this block’s physical layout', async () => {
  const { executeFill } = await import('../../src/editor/fill/worker.js');
  const makeTemplate = (x, houseWidth) => ({
    ring_dm: rectangle(x, 0, 1000, 800),
    buildings: [{ tags: { building: 'house' }, ring_dm: rectangle(x + 270, 210, houseWidth, 250) }],
  });
  const pack = { styleFamily: 'japan', templates: [makeTemplate(0, 240), makeTemplate(1500, 240), makeTemplate(0, 380)] };
  const request = {
    snapshot: { extent: { width: 220, height: 200 }, features: [] },
    revision: 'map-reuse-local-novelty', mode: 'building', options: { style: 'japan', buildingMode: 'draw' },
    point: { x: 60, y: 60 }, rings: [rectangle(20, 20, 100, 80).map(([x, y]) => ({ x, y }))],
    usedTemplateIndexes: [0, 1, 2], avoidTemplateIndexes: [0], avoidGenerationKeys: ['whole:0'],
  };
  for (let seed = 0; seed < 8; seed++) {
    const result = await executeFill({ ...request, seed: `local-novelty-${seed}` }, { loadPack: async () => pack });
    assert.equal(result.generationKey, 'whole:2');
    assert.equal(result.sourceReuse, true);
  }
});

test('real dense-map block does not silently reuse a previous batch when its shortlist changes', async () => {
  const fixture = JSON.parse(await readFile(new URL('../fixtures/fill/repeated-source-block.json', import.meta.url)));
  const { executeFill } = await import('../../src/editor/fill/worker.js');
  const result = await executeFill({
    ...fixture,
    revision: 'real-repeat',
    mode: 'building',
    seed: 'real-variety-9',
    options: {
      style: 'japan',
      buildingMode: 'block',
      ignoreLowRoads: false,
      excludeLand: false,
      maxBlockArea: 90000,
    },
  });
  assert.equal(result.strategy, 'full-source');
  assert.ok(
    result.source.every((s) => !fixture.usedTemplateIndexes.includes(s.template)),
    'fresh source search fell back to an already-used layout',
  );
});

test('open courtyard land retains its main usable patch with a few sharp geometric corners', async () => {
  const f = JSON.parse(await readFile(new URL('../fixtures/fill/courtyard-land-outline.json', import.meta.url))),
    { simplifyLandRings } = await import('../../src/editor/fill/land-simplification.js'),
    { polygon, area, clip, contains } = await import('../../src/editor/fill/geometry.js'),
    result = simplifyLandRings(f.rings, 0.7, f.available, f.context),
    r = result[0];
  assert.ok(contains(result, f.context.point));
  assert.ok(area([polygon(result)]) > 450, 'the courtyard was reduced to a small fragment');
  assert.ok(area(clip.difference([polygon(result)], f.available)) < 0.005);
  assert.ok(r.length <= 8, 'courtyard retained sampled wall contours or rounded corners');
  const loose = simplifyLandRings(f.rings, 0.7, f.available, {
      ...f.context,
      buildingFit: 0,
    }),
    strict = simplifyLandRings(f.rings, 0.7, f.available, {
      ...f.context,
      buildingFit: 1,
    });
  assert.ok(loose[0].length <= r.length, 'loosening the fit reverted to a detailed building silhouette');
  assert.ok(r.length <= strict[0].length, 'strict fitting lost wall detail');
});

test('exhausted source choices preserve a valid whole block and explicitly report reuse instead of abusing fallback', async () => {
  const { executeFill } = await import('../../src/editor/fill/worker.js'),
    pack = {
      styleFamily: 'japan',
      templates: [
        {
          ring_dm: rectangle(0, 0, 1000, 1000),
          buildings: [
            {
              tags: { building: 'house' },
              ring_dm: rectangle(250, 300, 250, 220),
            },
          ],
        },
      ],
    };
  const result = await executeFill(
    {
      snapshot: { extent: { width: 200, height: 200 }, features: [] },
      revision: 'source-exhaustion',
      mode: 'building',
      options: { style: 'japan', buildingMode: 'draw' },
      rings: [rectangle(20, 20, 100, 100).map(([x, y]) => ({ x, y }))],
      point: { x: 60, y: 60 },
      seed: 'exhaustion',
      usedTemplateIndexes: [0],
    },
    { loadPack: async () => pack },
  );
  assert.equal(result.strategy, 'full-source');
  assert.equal(result.sourceReuse, true);
  assert.ok(result.buildings.length);
});

test('automatic single-building fallback also records when the constrained source pool is exhausted', async () => {
  const { executeFill } = await import('../../src/editor/fill/worker.js'),
    r = (x, y, w, h) => rectangle(x, y, w, h).map(([x, y]) => ({ x, y })),
    pack = {
      styleFamily: 'china',
      templates: [
        {
          ring_dm: rectangle(0, 0, 1000, 1000),
          buildings: [
            {
              tags: { building: 'house' },
              ring_dm: rectangle(350, 350, 300, 300),
            },
          ],
        },
      ],
    };
  const result = await executeFill(
    {
      snapshot: {
        extent: { width: 250, height: 250 },
        features: [
          {
            id: 'occupied',
            role: 'building',
            geometry: 'polygon',
            rings: [r(70, 70, 80, 80)],
          },
        ],
      },
      revision: 'fallback-source-exhaustion',
      mode: 'building',
      options: { buildingMode: 'draw', style: 'china' },
      rings: [r(50, 50, 120, 120)],
      point: { x: 60, y: 110 },
      seed: 'post-match-fallback',
      usedTemplateIndexes: [0],
    },
    { loadPack: async () => pack },
  );
  assert.equal(result.buildings.length, 1);
  assert.equal(result.sourceReuse, true);
});

test('self-intersecting source footprints cannot be emitted by complete-block matching', async () => {
  const pack = JSON.parse(
    gunzipSync(
      await readFile(new URL('../../src/building/runtime-data/global-mixed-residential/templates-v1.json.gz', import.meta.url)),
    ),
  );
  for (const index of [53, 1330, 4426]) {
    const target = pack.templates[index].ring_dm.map(([x, y]) => ({
      x: x / 10,
      y: y / 10,
    }));
    assert.throws(
      () =>
        placeTemplate(pack, target, {
          templateIndexes: [index],
          allowSplit: false,
          random: createSeededRandom('invalid-source-' + index),
        }),
      'an invalid original footprint was accepted as a complete source block',
    );
  }
});
