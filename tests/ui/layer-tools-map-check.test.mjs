import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, categories } from "../../src/editor/model/model.js";
import { compatibleSnap, findSnap } from "../../src/editor/geometry/geometry.js";
import { dragSnap } from "../../src/editor/geometry/drag-snap.js";
import { scaleMarkup } from "../../src/editor/ui/editor-ui.js";
import * as checks from "../../src/editor/validation/map-check.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { detachRoadPart } from "../../src/smart-roads/model/detach-part.js";
import { suppressSmartMember } from "../../src/smart-roads/model/smart-member.js";
import { mergeSmartRoadsAtNodes } from "../../src/smart-roads/model/smart-topology.js";
import { appendContinuation } from "../../src/smart-roads/model/continuation.js";
import { markDetachedPartOverride } from "../../src/smart-roads/model/detach-part.js";
import { continuationPreviewProject } from "../../src/smart-roads/ui/drawing-preview.js";
globalThis.crypto ??= webcrypto;
const point = (x, y) => ({ x, y });
test('map check repairs empty smart roads while preserving generated and materialized members', () => {
  const p = createProject();
  const add = y => addFeature(p, 'primary', [point(0, y), point(200, y)], {
    extensions: { smartRoad: { enabled: true, mode: 'undivided', forwardWidth: 5, backwardWidth: 5 } },
  });
  const empty = add(20), generated = add(50), retained = add(80);
  const scene = deriveSmartProject(p);
  for (const child of scene.smartBands.get(empty.id)) {
    const member = detachRoadPart(p, scene, child);
    suppressSmartMember(p, member);
    p.features = p.features.filter(f => f !== member);
  }
  detachRoadPart(p, scene, scene.smartBands.get(retained.id)[0]);
  const issues = checks.inspectMap(p).filter(issue => issue.code === 'empty-smart-road');
  assert.deepEqual(issues.map(issue => issue.features), [[empty.id]]);
  assert.equal(issues[0].severity, 'warning');
  assert.equal(issues[0].fixable, true);
  assert.equal(checks.repairMapIssue(p, { ...issues[0], features: [generated.id] }), false);
  assert.equal(checks.repairMapIssue(p, issues[0]), true);
  assert.ok(p.features.includes(generated) && p.features.includes(retained));
  assert.ok(!p.features.includes(empty));
});
test('all water categories share drawing and dragging snap policy, with same-layer restriction', () => {
  const water = categories.filter((c) => c.group === '水系');
  assert.ok(water.length > 2);
  for (const a of water)
    for (const b of water) assert.ok(compatibleSnap({ category: a.id }, { category: b.id }), a.id + ' -> ' + b.id);
  const p = createProject(),
    river = addFeature(p, 'river', [point(0, 0), point(100, 0)]),
    stream = addFeature(p, 'stream', [point(101, 1), point(200, 1)]);
  assert.equal(findSnap(p, point(101, 1), { source: river, tolerance: 5 }).targetId, stream.id);
  assert.equal(dragSnap(p, [river], point(100, 0), { tolerance: 5 })?.targetId, stream.id);
  assert.equal(
    findSnap(p, point(101, 1), { source: river, tolerance: 5, sameLayer: true, filter: (f) => f !== river }).targetId,
    undefined,
  );
  assert.equal(dragSnap(p, [river], point(100, 0), { tolerance: 5, sameLayer: true }), null);
  assert.equal(compatibleSnap({ category: 'river' }, { category: 'primary' }), false);
});
test('point objects can snap to the interior of a line while dragging with smart snapping off', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', [point(100, 100), point(300, 100)]);
  const bench = addFeature(project, 'bench', [point(200, 103)]);
  const q = project.nodes[bench.nodes[0]];
  const config = { smart: false, tolerance: 5, source: bench, excludeNode: bench.nodes[0] };
  const expected = { x: 200, y: 100, targetId: road.id, kind: 'segment' };
  assert.deepEqual(findSnap(project, q, config), expected);
  assert.deepEqual(dragSnap(project, [bench], q, config), { ...expected, d: 3, dx: 0, dy: -3 });
  assert.equal(dragSnap(project, [bench], q, { ...config, smart: true }), null);
  assert.equal(dragSnap(project, [bench], q, { ...config, sameLayer: true }), null);
  assert.equal(dragSnap(project, [bench], q, { ...config, nodesOnly: true }), null);
});
test('scale numbers are centred on their ticks at all zooms', () => {
  for (const scale of [0.001, 0.03, 1, 12])
    for (const label of scaleMarkup(scale).matchAll(/<text [^>]+>/g)) assert.match(label[0], /text-anchor="middle"/);
});
test('map check accepts closed lines and explicit/implicit polygon closure', () => {
  const p = createProject();
  addFeature(p, 'street', [point(0, 0), point(100, 0), point(100, 100), point(0, 100), point(0, 0)]);
  addFeature(p, 'water', [point(300, 0), point(400, 0), point(400, 100), point(300, 100), point(300, 0)]);
  assert.equal(checks.inspectMap(p).filter((i) => ['self-intersection', 'repeated-node'].includes(i.code)).length, 0);
});
test('map check detects geometrically duplicate paths despite collinear vertices and direction', () => {
  const p = createProject(),
    a = addFeature(p, 'street', [point(0, 0), point(200, 0)], { name: '保留名称' }),
    b = addFeature(p, 'street', [point(200, 0), point(100, 0), point(0, 0)]);
  const issue = checks.inspectMap(p).find((i) => i.code === 'duplicate-object');
  assert.ok(issue);
  assert.equal(issue.fixable, true);
  assert.equal(checks.repairMapIssue(p, issue), true);
  assert.ok(p.features.includes(a));
  assert.ok(!p.features.includes(b));
  assert.ok(!checks.inspectMap(p).some((i) => i.code === 'duplicate-object'));
});
test('map check repairs adjacent repeated nodes while retaining valid geometry and named metadata', () => {
  const p = createProject(),
    f = addFeature(p, 'street', [point(0, 0), point(100, 0), point(100, 0), point(200, 0)], { name: '路名' });
  const issue = checks.inspectMap(p).find((i) => i.code === 'repeated-node');
  assert.equal(issue?.fixable, true);
  assert.equal(checks.repairMapIssue(p, issue), true);
  assert.equal(f.nodes.length, 3);
  assert.equal(f.name, '路名');
  assert.ok(!checks.inspectMap(p).some((i) => i.code === 'repeated-node'));
  assert.equal(checks.repairMapIssue(p, issue), false, 'stale repair is harmless');
});
test('co-located different place names are not duplicate objects; invalid coordinates do not crash inspection', () => {
  const p = createProject();
  addFeature(p, 'label_city', [point(0, 0)], { name: '甲' });
  addFeature(p, 'label_city', [point(0, 0)], { name: '乙' });
  assert.ok(!checks.inspectMap(p).some((i) => i.code === 'duplicate-object'));
  p.nodes[p.features[0].nodes[0]].x = NaN;
  assert.ok(checks.inspectMap(p).some((i) => i.code === 'invalid-coordinate'));
});
for (const reverseA of [false, true])
  for (const reverseB of [false, true])
    test(`smart merge joins physical derived paths (${reverseA}, ${reverseB}) and preserves edits`, () => {
      const p = createProject(),
        config = {
          extensions: {
            smartRoad: {
              enabled: true,
              mode: 'divided',
              forwardWidth: 8,
              backwardWidth: 8,
              medianWidth: 3,
              sideLeft: false,
              sideRight: false,
            },
          },
        };
      const a = addFeature(
        p,
        'primary',
        reverseA ? [point(200, 0), point(100, 0), point(0, 0)] : [point(0, 0), point(100, 0), point(200, 0)],
        structuredClone(config),
      );
      const b = addFeature(
        p,
        'primary',
        reverseB ? [point(400, 0), point(300, 0), point(200, 0)] : [point(200, 0), point(300, 0), point(400, 0)],
        structuredClone(config),
      );
      const scene = deriveSmartProject(p);
      for (const f of scene.features.filter((f) => ['forward', 'backward'].includes(f.extensions?.smartPart?.band)))
        detachRoadPart(p, scene, f);
      const before = p.features.filter((f) => f.extensions?.smartPart),
        edited = before[0],
        id = edited.nodes[1];
      p.nodes[id].y += 4;
      const saved = { ...p.nodes[id] };
      mergeSmartRoadsAtNodes(
        p,
        a,
        b,
        a.nodes[reverseA ? 0 : a.nodes.length - 1],
        b.nodes[reverseB ? b.nodes.length - 1 : 0],
      );
      const children = p.features.filter((f) => f.extensions?.smartPart?.parent === a.id);
      assert.equal(children.length, 2, 'matching physical band halves become one path');
      assert.deepEqual(p.nodes[id], saved, 'local edit survives joining');
      for (const child of children) {
        assert.ok(child.extensions.smartPart.sourceFrom < 1e-7);
        assert.ok(child.extensions.smartPart.sourceTo > 1 - 1e-7);
      }
      const snapshots = new Map(children.flatMap((f) => f.nodes.map((id) => [id, { ...p.nodes[id] }])));
      const extension = [point(400, 0), point(500, 0), point(600, 0)];
      const preview = continuationPreviewProject(p, a, a.category, extension, false);
      appendContinuation(p, a, extension, false);
      for (const [id, q] of snapshots) assert.deepEqual(p.nodes[id], q, 'continuation preserves existing nodes');
      for (const child of children)
        assert.deepEqual(
          child.nodes.map((id) => p.nodes[id]),
          preview.features.find((f) => f.id === child.id).nodes.map((id) => preview.nodes[id]),
          'merged member preview equals commit',
        );
    });
for (const override of ['category', 'width'])
  test('smart merge does not join mismatching member ' + override, () => {
    const p = createProject(),
      config = {
        extensions: {
          smartRoad: {
            enabled: true,
            mode: 'divided',
            forwardWidth: 8,
            backwardWidth: 8,
            medianWidth: 3,
            sideLeft: false,
            sideRight: false,
          },
        },
      };
    const a = addFeature(p, 'primary', [point(0, 0), point(100, 0), point(200, 0)], structuredClone(config));
    const b = addFeature(p, 'primary', [point(200, 0), point(300, 0), point(400, 0)], structuredClone(config));
    const scene = deriveSmartProject(p);
    const other = detachRoadPart(
      p,
      scene,
      scene.features.find((f) => f.extensions?.smartPart?.parent === b.id && f.extensions.smartPart.band === 'forward'),
    );
    if (override === 'category') other.category = 'street';
    else other.style.widthM = 5;
    markDetachedPartOverride(other, override);
    mergeSmartRoadsAtNodes(p, a, b, a.nodes.at(-1), b.nodes[0]);
    const members = p.features.filter((f) => f.extensions?.smartPart?.parent === a.id);
    assert.equal(members.length, 3, 'matching runtime half joins, mismatching half stays separate');
    assert.ok(members.includes(other));
    assert.equal(override === 'category' ? other.category : other.style.widthM, override === 'category' ? 'street' : 5);
    assert.ok(!a.extensions.smartRoadRemovedMembers.some((r) => r.band === 'backward'), 'joining is not suppression');
  });
test('map check repairs unnamed first duplicate, closes no editing gaps and rejects stale duplicate repairs', () => {
  const p = createProject(),
    a = addFeature(p, 'water', [point(0, 0), point(200, 0), point(200, 100), point(0, 100)]),
    b = addFeature(p, 'water', [point(200, 100), point(100, 100), point(0, 100), point(0, 0), point(200, 0)], {
      name: '湖名',
      openPath: true,
    });
  const issue = checks.inspectMap(p).find((i) => i.code === 'duplicate-object');
  assert.ok(issue);
  const id = b.nodes[0],
    saved = { ...p.nodes[id] };
  p.nodes[id].x += 5;
  assert.equal(checks.repairMapIssue(p, issue), false);
  Object.assign(p.nodes[id], saved);
  assert.equal(checks.repairMapIssue(p, issue), true);
  assert.ok(!p.features.includes(a));
  assert.ok(p.features.includes(b));
  assert.equal(b.openPath, true);
});
test('map check detects endpoint on segment interior, but skips shared topology and grade separation', () => {
  const p = createProject(),
    a = addFeature(p, 'street', [point(0, 0), point(200, 0)]),
    b = addFeature(p, 'street', [point(100, 0), point(100, 100)]);
  assert.equal(checks.inspectMap(p).filter((i) => i.code === 'unjoined-endpoint').length, 1);
  b.level = 1;
  b.structure = 'bridge';
  assert.equal(checks.inspectMap(p).filter((i) => i.code === 'unjoined-endpoint').length, 0);
});
