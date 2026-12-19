import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, removeFeatures } from '../../src/editor/model/model.js';
import { deriveSmartProject } from '../../src/smart-roads/model/derived-project.js';
import { detachRoadPart } from '../../src/smart-roads/model/detach-part.js';
import { moveNodes } from '../../src/editor/geometry/node-edit.js';
import { moveObjects, transformObjects } from '../../src/editor/geometry/object-edit.js';
import { reflowSmartRoadMembers } from '../../src/smart-roads/model/member-reflow.js';
import { crossSection } from '../../src/smart-roads/geometry/cross-section.js';
import { offsetPath } from '../../src/smart-roads/geometry/offset-path.js';
import { manualIntervals } from '../../src/smart-roads/model/manual-sections.js';
import { prepareAffineSelection, applyAffineSelection } from '../../src/editor/geometry/affine-selection.js';
const profile = { enabled: true, version: 2, mode: 'undivided', forwardWidth: 10, backwardWidth: 10, medianWidth: 4 };
globalThis.crypto ??= webcrypto;
for (const materialized of [false, true])
  for (const atStart of [false, true])
    for (const action of ['node', 'whole-object'])
      test(`endpoint is released immediately ${materialized}/${atStart}/${action}`, () => {
        const p = createProject(),
          path = [
            { x: 250, y: -100 },
            { x: 350, y: 100 },
          ],
          points = [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 300, y: 0, targetPath: path },
          ];
        if (atStart) points.reverse();
        const f = addFeature(p, 'primary', points, { extensions: { smartRoad: structuredClone(profile) } });
        if (materialized) {
          const scene = deriveSmartProject(p);
          for (const g of scene.features.filter((g) => g.extensions?.smartPart?.parent === f.id))
            detachRoadPart(p, scene, g);
        }
        const old = structuredClone(p),
          end = f.nodes[atStart ? 0 : f.nodes.length - 1];
        if (action === 'node') moveNodes(p, f, [end], { x: 0, y: 70 });
        else moveObjects(p, [f.id], { x: 0, y: 70 });
        reflowSmartRoadMembers(p, f);
        assert.equal(
          f.extensions.smartEndTargets?.[atStart ? 'start' : 'end'],
          undefined,
          'stale endpoint target remains active',
        );
        const scene = deriveSmartProject(p),
          band = crossSection(p, f, f.style.widthM).find((b) => b.id === 'forward');
        const expected = offsetPath(
          f.nodes.map((id) => p.nodes[id]),
          band.offset,
        )[atStart ? 0 : f.nodes.length - 1];
        const child = scene.features.find(
          (g) => g.extensions?.smartPart?.parent === f.id && g.extensions.smartPart.band === 'forward',
        );
        const actual = scene.nodes[child.nodes[atStart ? 0 : child.nodes.length - 1]];
        assert.ok(
          Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-5,
          JSON.stringify({ actual, expected }),
        );
        assert.ok(Object.keys(old.nodes).length > 0);
      });
for (const legacy of [false, true])
  test('moving a target road releases incoming attachments, legacy=' + legacy, () => {
    const p = createProject(),
      path = [
        { x: 250, y: -100 },
        { x: 350, y: 100 },
      ],
      target = addFeature(p, 'street', path, { extensions: { smartRoad: { enabled: false } } });
    const f = addFeature(
      p,
      'primary',
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 300, y: 0, targetPath: path, ...(legacy ? {} : { targetId: target.id }) },
      ],
      { extensions: { smartRoad: structuredClone(profile) } },
    );
    moveObjects(p, [target.id], { x: 50, y: 0 });
    assert.equal(f.extensions.smartEndTargets?.end, undefined);
  });
test('rotating an entire smart family preserves inherited member identity', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'primary',
      [
        { x: 0, y: 0 },
        { x: 100, y: 20 },
        { x: 300, y: 0 },
      ],
      { extensions: { smartRoad: structuredClone(profile) } },
    ),
    scene = deriveSmartProject(p);
  const children = scene.features
    .filter((g) => g.extensions?.smartPart?.parent === f.id)
    .map((g) => detachRoadPart(p, scene, g));
  transformObjects(p, [f.id], { rotation: 23, center: { x: 100, y: 100 } });
  for (const child of children)
    assert.deepEqual(manualIntervals(p, child), [], 'rigid rotation created a spurious manual interval');
});
for (const action of ['delete-target', 'affine-drag'])
  test('all editing entrances release saved endpoints: ' + action, () => {
    const p = createProject(),
      path = [
        { x: 250, y: -100 },
        { x: 350, y: 100 },
      ],
      target = addFeature(p, 'street', path, { extensions: { smartRoad: { enabled: false } } }),
      f = addFeature(
        p,
        'primary',
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 300, y: 0, targetPath: path, targetId: target.id },
        ],
        { extensions: { smartRoad: structuredClone(profile) } },
      ),
      scene = deriveSmartProject(p);
    for (const child of scene.features.filter((g) => g.extensions?.smartPart?.parent === f.id))
      detachRoadPart(p, scene, child);
    let prepared,
      before = { x: 0, y: -50, width: 300, height: 100 };
    if (action === 'delete-target') removeFeatures(p, [target.id]);
    else {
      prepared = prepareAffineSelection(p, [f.id]);
      applyAffineSelection(prepared, before, { ...before, y: 20 });
    }
    assert.equal(f.extensions.smartEndTargets?.end, undefined);
    const band = crossSection(p, f, f.style.widthM).find((b) => b.id === 'forward'),
      expected = offsetPath(
        f.nodes.map((id) => p.nodes[id]),
        band.offset,
      ).at(-1),
      child = p.features.find(
        (g) => g.extensions?.smartPart?.parent === f.id && g.extensions.smartPart.band === 'forward',
      ),
      actual = p.nodes[child.nodes.at(-1)];
    assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-5, JSON.stringify({ actual, expected }));
    if (prepared) {
      applyAffineSelection(prepared, before, { ...before, y: 40 });
      const next = offsetPath(
          f.nodes.map((id) => p.nodes[id]),
          band.offset,
        ).at(-1),
        now = p.nodes[child.nodes.at(-1)];
      assert.ok(
        Math.hypot(now.x - next.x, now.y - next.y) < 1e-5,
        'the second gesture frame retained replaced node references',
      );
    }
  });
