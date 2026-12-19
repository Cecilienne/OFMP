import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { findSnap, commitSnap } from '../../src/editor/geometry/geometry.js';
import { snapTargetPath } from '../../src/smart-roads/geometry/end-target.js';
import { smartRoadNodeSnap } from '../../src/smart-roads/geometry/node-snap.js';
import { offsetPath } from '../../src/smart-roads/geometry/offset-path.js';
import { crossSection } from '../../src/smart-roads/geometry/cross-section.js';
import { connectSmartRoadCrossings } from '../../src/smart-roads/model/smart-topology.js';

for (const direction of ['right', 'left'])
  for (const index of [0, 1, 2])
    for (const bandId of ['forward', 'backward', 'side-Right', 'walk-Left']) {
      test(`physical smart snap ${direction} node ${index} band ${bandId}`, () => {
        const p = createProject();
        p.extensions.display.drivingSide = direction;
        const points = [
          { x: 100, y: 200 },
          { x: 400, y: 220 },
          { x: 750, y: 500 },
        ];
        const source = addFeature(p, 'primary', points, {
          extensions: {
            smartRoad: {
              enabled: true,
              version: 2,
              mode: 'undivided',
              forwardWidth: 40,
              backwardWidth: 40,
              medianWidth: 10,
              sideRight: true,
              sidewalkLeft: true,
            },
          },
        });
        const band = crossSection(p, source, 80).find((b) => b.id === bandId);
        const desired = offsetPath(points, band.offset, { withSourceIndex: true }).find(
          (q) => q.sourceIndex === index,
        );
        const target = addFeature(p, band.category, [desired, { x: desired.x + 40, y: desired.y + 20 }], {
          extensions: { ordinaryRoad: true },
          level: source.level,
        });
        const snapshot = JSON.stringify(p);
        const q = { x: points[index].x + 1, y: points[index].y + 1 };
        const snapped = smartRoadNodeSnap(p, source, points, index, q, (point, member) =>
          findSnap(p, point, {
            source: member,
            tolerance: 4,
            nodesOnly: true,
            filter: (f) => f.id === target.id,
          }),
        );
        assert.ok(snapped?.kind, JSON.stringify({ index, bandId, desired }));
        const next = points.map((v, i) => (i === index ? snapped : v));
        const actual = offsetPath(next, band.offset, { withSourceIndex: true }).find(
          (q) => q.sourceIndex === index,
        );
        assert.ok(Math.hypot(actual.x - desired.x, actual.y - desired.y) < 1e-5);
        assert.equal(snapped.nodeId, undefined, 'the center cannot share the physical member target node');
        assert.equal(JSON.stringify(p), snapshot, 'probing must not modify saved nodes');
      });
    }

test('a locally moved member does not produce a false center snap on its inherited position', () => {
  const p = createProject();
  const source = addFeature(p, 'primary', [
    { x: 100, y: 200 },
    { x: 400, y: 200 },
    { x: 750, y: 200 },
  ]);
  connectSmartRoadCrossings(p, source);
  const child = p.features.find(
    (f) => f.extensions?.smartPart?.parent === source.id && f.extensions.smartPart.band === 'forward',
  );
  p.nodes[child.nodes[1]].y += 30;
  let forwardCalls = 0;
  smartRoadNodeSnap(
    p,
    source,
    source.nodes.map((id) => p.nodes[id]),
    1,
    { x: 401, y: 201 },
    (q, f) => {
      if (q.y > 201 && q.y < 215) forwardCalls++;
      return q;
    },
  );
  assert.equal(forwardCalls, 0);
});

test('a physical-member snap never inserts its center on the target or realigns the whole cross section', () => {
  const p = createProject();
  const source = addFeature(p, 'primary', [
    { x: 100, y: 200 },
    { x: 400, y: 200 },
  ]);
  const target = addFeature(p, 'street', [
    { x: 650, y: 190 },
    { x: 750, y: 290 },
  ]);
  const q = {
    x: 700,
    y: 225,
    kind: 'smart-offset',
    targetId: target.id,
    smartSnap: { band: 'forward', point: { x: 700, y: 240 } },
  };
  const before = JSON.stringify(p);
  assert.deepEqual(commitSnap(p, q, source), { x: 700, y: 225 });
  assert.equal(JSON.stringify(p), before, 'a design node is not an intersection node on the physical target');
  assert.equal(snapTargetPath(p, q), null, 'the physical target must not stretch every derived endpoint');
});

for (const kind of ['interior-node', 'segment', 'point'])
  test(`physical smart snap rejects ${kind}`, () => {
    const p = createProject();
    const points = [
      { x: 100, y: 200 },
      { x: 400, y: 200 },
      { x: 750, y: 200 },
    ];
    const source = addFeature(p, 'primary', points);
    const band = crossSection(p, source, source.style.widthM).find((b) => b.id === 'forward');
    const q = offsetPath(points, band.offset, { withSourceIndex: true }).find((q) => q.sourceIndex === 1);
    const target = addFeature(
      p,
      kind === 'point' ? 'traffic_signals' : 'primary',
      kind === 'point' ? [q] : [{ x: q.x - 50, y: q.y }, q, { x: q.x + 50, y: q.y }],
      { extensions: { ordinaryRoad: true } },
    );
    const hit = {
      ...q,
      kind: kind === 'segment' ? 'segment' : 'node',
      targetId: target.id,
      nodeId: target.nodes[kind === 'point' ? 0 : 1],
    };
    const result = smartRoadNodeSnap(p, source, points, 1, { x: 400.5, y: 200.5 }, () => hit);
    assert.equal(result, null, 'only eligible line endpoints may induce a centreline snap');
  });

test('endpoint search ignores a nearer interior node and still finds an eligible endpoint', () => {
  const p = createProject(),
    source = addFeature(p, 'primary', [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
  const middle = addFeature(
    p,
    'primary',
    [
      { x: -30, y: 10 },
      { x: 0, y: 10 },
      { x: 30, y: 10 },
    ],
    { extensions: { ordinaryRoad: true } },
  );
  const end = addFeature(
    p,
    'primary',
    [
      { x: 3, y: 10 },
      { x: 40, y: 40 },
    ],
    { extensions: { ordinaryRoad: true } },
  );
  const hit = findSnap(
    p,
    { x: 0, y: 10 },
    { source, tolerance: 5, endpointsOnly: true, filter: (f) => f.id !== source.id },
  );
  assert.equal(hit.targetId, end.id);
  assert.equal(hit.nodeId, end.nodes[0]);
  assert.equal(hit.endpoint, true);
  assert.notEqual(hit.targetId, middle.id);
  end.level = 1;
  assert.equal(
    findSnap(
      p,
      { x: 0, y: 10 },
      { source, tolerance: 5, endpointsOnly: true, filter: (f) => f.id === end.id, indexRevision: 1 },
    ).kind,
    undefined,
    'height restrictions are retained',
  );
});
