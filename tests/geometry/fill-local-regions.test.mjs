import test from 'node:test';
import assert from 'node:assert/strict';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { buildingTarget } from '../../src/editor/fill/targets.js';
import { contains, polygon, area } from '../../src/editor/fill/geometry.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { localRegions } from '../../src/editor/fill/local-regions.js';
import { clip, close, offset } from '../../src/editor/fill/geometry.js';
// Outline traced from the reported preview: a long arm above a triangular
// pocket, joined through an opening much wider than the old minimum width.
const outline = [
  [248, 130],
  [267, 133],
  [278, 143],
  [284, 157],
  [264, 240],
  [265, 253],
  [278, 266],
  [281, 281],
  [278, 296],
  [267, 306],
  [257, 319],
  [228, 383],
  [223, 390],
  [226, 399],
  [292, 435],
  [298, 452],
  [292, 467],
  [138, 603],
  [123, 607],
  [111, 603],
  [101, 588],
  [111, 538],
  [162, 367],
  [198, 252],
  [234, 143],
];
for (const scale of [0.25, 1, 4])
  for (const mode of ['land', 'building'])
    test('building pockets cut a distant arm; land without excluded buildings retains it ' + mode + ' ' + scale, () => {
      const ring = outline.map(([x, y]) => ({ x: x * scale, y: y * scale })),
        q = { x: 190 * scale, y: 480 * scale },
        far = { x: 221 * scale, y: 250 * scale },
        options = { minWidth: 0, minArea: 1, simplify: 0, setback: 0, randomness: 0, excludeBuildings: false },
        source = {
          extent: { width: 600 * scale, height: 650 * scale },
          features:
            mode === 'land'
              ? [
                  {
                    id: 'surrounding',
                    role: 'land',
                    geometry: 'polygon',
                    rings: [
                      [
                        { x: 0, y: 0 },
                        { x: 600 * scale, y: 0 },
                        { x: 600 * scale, y: 650 * scale },
                        { x: 0, y: 650 * scale },
                      ],
                      ring,
                    ],
                  },
                ]
              : [
                  {
                    id: 'existing-house',
                    role: 'building',
                    geometry: 'polygon',
                    rings: [
                      [
                        { x: 248 * scale, y: 180 * scale },
                        { x: 252 * scale, y: 180 * scale },
                        { x: 252 * scale, y: 184 * scale },
                        { x: 248 * scale, y: 184 * scale },
                      ],
                    ],
                  },
                ],
        },
        index = parcelIndex(source, options, mode),
        target = mode === 'land' ? parcelAt(index, q) : buildingTarget(index, [ring], q);
      assert.ok(target);
      assert.ok(contains(target.rings, q));
      assert.equal(contains(target.rings, far), mode==='land', 'only building generation may cut a road-only narrow passage');
      if(mode==='building')assert.ok(target.area < area([polygon([ring])]) * 0.85);
    });

test('a small leftover courtyard in a huge block is not replaced by a city-edge target', async () => {
  const box = (x, y, w, h) => [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
    snapshot = {
      extent: { width: 2000, height: 1400 },
      features: [
        {
          id: 'road',
          category: 'tertiary',
          role: 'road',
          geometry: 'line',
          widthM: 8,
          kinds: ['ground'],
          rings: [
            [
              { x: 100, y: 600 },
              { x: 1600, y: 600 },
            ],
          ],
        },
        {
          id: 'already-generated',
          role: 'building',
          geometry: 'polygon',
          rings: [box(600, 620, 200, 200), box(650, 650, 100, 100)],
        },
      ],
    };
  const result = await executeFill({
    snapshot,
    revision: 'leftover-courtyard',
    mode: 'building',
    options: { buildingMode: 'block', minWidth: 8 },
    point: { x: 700, y: 670 },
    previewOnly: true,
  });
  assert.ok(result);
  assert.equal(result.edge, false, 'small residual pocket was replaced by the large-block edge workflow');
  assert.ok(result.area > 9000);
  assert.equal(contains(result.rings, { x: 700, y: 730 }), true);
});

test('local decomposition preserves convex blocks, holes, area and non-overlap across rotations', () => {
  const box = (x, y, w, h) =>
    close([
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ]);
  const shapes = [
    [box(0, 0, 200, 100)],
    [box(0, 0, 300, 200), box(100, 50, 100, 100)],
    [close(outline.map(([x, y]) => ({ x, y })))],
  ];
  for (const poly of shapes)
    for (const angle of [0, 0.3, 1.1]) {
      const rings = poly.map((r) =>
          r.map((q) => ({
            x: q.x * Math.cos(angle) - q.y * Math.sin(angle),
            y: q.x * Math.sin(angle) + q.y * Math.cos(angle),
          })),
        ),
        input = [polygon(rings)],
        regions = localRegions(input, { minArea: 1 }),
        geometries = regions.map(polygon),
        total = area(input),
        merged = clip.union(...geometries);
      assert.ok(
        area(clip.difference(input, merged)) < Math.max(0.2, total * 1e-5),
        'decomposition discarded usable area',
      );
      // Integer intersections can round by a millimetre on a rotated boundary.
      // Reject any intrusion with a 2 mm interior, rather than treating a long
      // sub-millimetre sliver as an actual out-of-bounds region.
      assert.ok(area(offset(clip.difference(merged, input), -0.002)) < 1e-6, 'decomposition escaped input');
      for (let i = 0; i < geometries.length; i++)
        for (let j = 0; j < i; j++)
          assert.ok(area(clip.intersection(geometries[i], geometries[j])) < 0.01, 'regions overlap');
      if (poly.length === 1 && poly[0].length === 5)
        assert.equal(regions.length, 1, 'convex rectangle was arbitrarily divided');
    }
});

test('warm local-region queries have identical results to a fresh index', () => {
  const ring = outline.map(([x, y]) => ({ x, y })),
    s = {
      extent: { width: 600, height: 650 },
      features: [
        {
          id: 'surrounding',
          role: 'land',
          geometry: 'polygon',
          rings: [
            [
              { x: 0, y: 0 },
              { x: 600, y: 0 },
              { x: 600, y: 650 },
              { x: 0, y: 650 },
            ],
            ring,
          ],
        },
      ],
    },
    opts = { minWidth: 0, minArea: 1, simplify: 0, setback: 0, randomness: 0, excludeBuildings: false },
    cached = parcelIndex(s, opts, 'land');
  for (const point of [
    { x: 190, y: 480 },
    { x: 221, y: 250 },
    { x: 190, y: 480 },
  ]) {
    const a = parcelAt(cached, point),
      b = parcelAt(parcelIndex(s, opts, 'land'), point);
    assert.deepEqual(a?.rings, b?.rings);
    assert.equal(a?.area, b?.area);
  }
});

test('rounded narrow-part boundaries do not leave artificial hairline cuts inside a pocket', () => {
  const ring = outline.map(([x, y]) => ({ x, y })),
    box = [
      { x: 0, y: 0 },
      { x: 600, y: 0 },
      { x: 600, y: 650 },
      { x: 0, y: 650 },
    ];
  for (const mode of ['land', 'building']) {
    const index = parcelIndex(
        {
          extent: { width: 600, height: 650 },
          features: [
            { id: 'surrounding', role: mode === 'land' ? 'land' : 'building', geometry: 'polygon', rings: [box, ring] },
          ],
        },
        { seed: 'image-pocket' },
        mode,
      ),
      target = mode === 'land'
        ? parcelAt(index, { x: 190, y: 480 })
        : buildingTarget(index, [ring], { x: 190, y: 480 });
    assert.ok(target);
    for (const r of target.rings)
      for (let i = 0; i < r.length - 1; i++) {
        const a = r[i],
          b = r[(i + 1) % (r.length - 1)],
          c = r[(i + 2) % (r.length - 1)];
        assert.ok(
          !(Math.hypot(a.x - c.x, a.y - c.y) < 0.03 && Math.hypot(a.x - b.x, a.y - b.y) > 1),
          'millimetre slit draws a long stray edge in ' + mode,
        );
      }
  }
});
