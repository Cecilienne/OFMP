import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { addFeature, createProject, validateProject } from "../../src/editor/model/model.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { detachRoadPart } from "../../src/smart-roads/model/detach-part.js";
import { appendContinuation } from "../../src/smart-roads/model/continuation.js";
import { continuationPreviewProject } from "../../src/smart-roads/ui/drawing-preview.js";
import { crossSection } from "../../src/smart-roads/geometry/cross-section.js";
import { offsetPath } from "../../src/smart-roads/geometry/offset-path.js";
import { moveNodes, deleteNodes } from "../../src/editor/geometry/node-edit.js";
import { insertAt } from "../../src/editor/geometry/geometry.js";
import { connectPaths } from "../../src/editor/geometry/connect-paths.js";
import { connectSmartRoadCrossings, mergeSmartRoadsAtNodes } from "../../src/smart-roads/model/smart-topology.js";
import { reflowSmartRoadMembers } from "../../src/smart-roads/model/member-reflow.js";
import { manualIntervals } from "../../src/smart-roads/model/manual-sections.js";
import { applyRoadProfile, roadProfile } from "../../src/smart-roads/model/profile.js";
import { smoothPreview, applySmoothing } from "../../src/editor/geometry/smooth-line.js";
import { simplifyPreview, applySimplification } from "../../src/editor/geometry/simplify.js";

globalThis.crypto ??= webcrypto;
const coords = (p, f) => f.nodes.map((id) => ({ x: p.nodes[id].x, y: p.nodes[id].y }));
const snapshot = (p, f) => f.nodes.map((id) => ({ id, ...p.nodes[id] }));
const close = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;

function fixture() {
  const p = createProject();
  const source = addFeature(p, 'primary', Array.from({ length: 12 }, (_, i) =>
    ({ x: i * 90, y: [0, 0, 20, -20, 25, -15, 30, -20, 20, -10, 0, 0][i] })), {
    extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 8,
      backwardWidth: 10, medianWidth: 3, sideLeft: false, sideRight: false } },
  });
  const scene = deriveSmartProject(p, 1);
  const members = ['forward', 'backward'].map((band) => detachRoadPart(p, scene,
    scene.features.find((f) => f.extensions?.smartPart?.parent === source.id &&
      f.extensions.smartPart.band === band)));
  assert.ok(members.every(Boolean), 'both editable carriageways must exist');
  return { p, source, members };
}

function expected(p, source, member) {
  const band = crossSection(p, source, source.style.widthM).find((b) => b.id === member.extensions.smartPart.band);
  assert.ok(band);
  return offsetPath(coords(p, source), band.offset, { withSourceIndex: true });
}

function assertContinuation(p, source, member, old, oldSourceCount, atStart) {
  const all = snapshot(p, member);
  for (const point of old) assert.deepEqual(p.nodes[point.id], { x: point.x, y: point.y }, 'continuation must not move any existing node');
  assert.deepEqual(all.filter((q) => old.some((b) => b.id === q.id)), old, 'old node order and identity must survive');
  const added = all.filter((q) => !old.some((b) => b.id === q.id));
  const sourceAdded = source.nodes.length - oldSourceCount;
  const nominal = expected(p, source, member).filter((q) => atStart
    ? q.sourceIndex < sourceAdded : q.sourceIndex >= oldSourceCount);
  assert.ok(nominal.length >= 2, 'fixture must exercise more than a single extension point');
  for (const point of nominal) assert.ok(added.some((q) => close(q, point)),
    `missing exact offset continuation vertex at source ${point.sourceIndex}: ${JSON.stringify(point)}; added=${JSON.stringify(added)}`);
  // No source-ID lookup and no conditional skip: inspect actual physical segments.
  for (let i = 1; i < nominal.length; i++) {
    const a = added.find((q) => close(q, nominal[i - 1]));
    const b = added.find((q) => close(q, nominal[i]));
    const c = p.nodes[source.nodes[nominal[i - 1].sourceIndex]], d = p.nodes[source.nodes[nominal[i].sourceIndex]];
    const sx = d.x - c.x, sy = d.y - c.y, mx = b.x - a.x, my = b.y - a.y;
    assert.ok(Math.abs(sx * my - sy * mx) / (Math.hypot(sx, sy) * Math.hypot(mx, my)) < 1e-6, 'new derived segment must be parallel');
    assert.equal(Math.abs(member.nodes.indexOf(a.id) - member.nodes.indexOf(b.id)), 1,
      'nominal offset vertices must be adjacent physical nodes, not points hidden elsewhere in the path');
  }
}

function continueAndCheck(p, source, members, atStart) {
  const end = p.nodes[atStart ? source.nodes[0] : source.nodes.at(-1)];
  const sign = atStart ? -1 : 1;
  const drafted = [{ ...end }, { x: end.x + sign * 100, y: end.y + 55 },
    { x: end.x + sign * 210, y: end.y - 25 }, { x: end.x + sign * 300, y: end.y + 5 }];
  const before = members.map((m) => snapshot(p, m)), sourceBefore = snapshot(p, source);
  const correspondingBefore = members.map((m) => m.extensions.smartPart.baseline.find((b) =>
    b.sourceNodeId === sourceBefore[atStart ? 0 : sourceBefore.length - 1].id &&
    m.nodes.includes(b.nodeId)));
  const coversEndpoint = members.map((m) => atStart
    ? (m.extensions.smartPart.sourceFrom ?? 0) < 1e-7 : (m.extensions.smartPart.sourceTo ?? 1) > 1 - 1e-7);
  const preview = continuationPreviewProject(p, source, source.category, drafted, atStart);
  assert.deepEqual(snapshot(p, source), sourceBefore, 'preview must not mutate source');
  members.forEach((m, i) => assert.deepEqual(snapshot(p, m), before[i], 'preview must not mutate members'));
  appendContinuation(p, source, drafted, atStart);
  connectSmartRoadCrossings(p, source);
  assert.deepEqual(snapshot(p, source).filter((q) => sourceBefore.some((b) => b.id === q.id)),
    sourceBefore, 'formal continuation and topology must preserve old source node order, IDs and coordinates');
  for (const [i, member] of members.entries()) {
    const previewMember = preview.features.find((f) => f.id === member.id);
    assert.ok(previewMember, 'preview must include each physical member');
    assert.deepEqual(coords(preview, previewMember), coords(p, member), 'preview and actual commit must agree');
    const paintedPreview = deriveSmartProject(preview).features.find((f) => f.id === previewMember.id);
    const paintedCommit = deriveSmartProject(p).features.find((f) => f.id === member.id);
    assert.ok(paintedPreview && paintedCommit, 'both preview and final scene must actually include the member');
    assert.deepEqual(coords(preview, paintedPreview), coords(p, paintedCommit), 'runtime rendering must use the same physical geometry');
    const corresponding = correspondingBefore[i];
    if (!coversEndpoint[i]) {
      assert.deepEqual(snapshot(p, member), before[i], 'a member not covering this endpoint must remain unchanged');
      continue;
    }
    assert.ok(corresponding, 'original source endpoint must have a durable member relation');
    const oldIndex = before[i].findIndex((q) => q.id === corresponding.nodeId);
    assert.ok(oldIndex >= 0, 'relation must refer to an existing node');
    if (oldIndex === 0 || oldIndex === before[i].length - 1)
      assertContinuation(p, source, member, before[i], sourceBefore.length, atStart);
    else assert.deepEqual(snapshot(p, member), before[i], 'joined end is interior and must not branch');
  }
  validateProject(p);
}

for (const reverseSelection of [false, true]) for (const band of [0, 1]) {
  test(`edited member -> merge smart centrelines (${reverseSelection}/${band}) -> continue and smooth repeatedly`, () => {
    const { p, source, members } = fixture();
    const second = addFeature(p, source.category, [
      { ...p.nodes[source.nodes.at(-1)] }, { x: 1080, y: 0 }, { x: 1170, y: 20 }, { x: 1260, y: 20 },
    ], { extensions: { smartRoad: structuredClone(source.extensions.smartRoad) } });
    const scene = deriveSmartProject(p, 2);
    const secondMembers = ['forward', 'backward'].map((b) => detachRoadPart(p, scene,
      scene.features.find((f) => f.extensions?.smartPart?.parent === second.id && f.extensions.smartPart.band === b)));
    const edited = members[band].nodes[4], original = { ...p.nodes[edited] };
    moveNodes(p, members[band], [edited], { x: 0, y: 25 });
    const first = reverseSelection ? second : source, other = reverseSelection ? source : second;
    mergeSmartRoadsAtNodes(p, first, other, reverseSelection ? second.nodes[0] : source.nodes.at(-1),
      reverseSelection ? source.nodes.at(-1) : second.nodes[0]);
    // Matching member halves now join with their sources. Follow the live
    // physical paths, rather than editing the removed pre-merge half objects.
    const all = p.features.filter(f => f.extensions?.smartPart?.parent === first.id);
    assert.equal(all.length, 2, 'both matching member pairs merge into two complete paths');
    assert.ok(!close(p.nodes[edited], original), 'the local edit remains real');
    for (let round = 0; round < 2; round++) {
      roundTrip(p, all);
      continueAndCheck(p, first, all, false);
      applySmoothing(p, smoothPreview(p, [first.id], 6));
      applySimplification(p, simplifyPreview(p, [first.id], 6));
      continueAndCheck(p, first, all, true);
    }
  });
}

function roundTrip(p, members) {
  for (const member of members) {
    const before = snapshot(p, member), ranges = manualIntervals(p, member);
    const id = member.nodes[Math.floor(member.nodes.length / 2)];
    const original = { ...p.nodes[id] };
    moveNodes(p, member, [id], { x: 11.25, y: -8.5 });
    moveNodes(p, member, [id], { x: -11.25, y: 8.5 });
    assert.ok(close(p.nodes[id], original), 'round-trip drag restores geometry');
    assert.deepEqual(member.nodes, before.map((q) => q.id), 'round-trip drag restores IDs');
    assert.ok(snapshot(p, member).every((q, i) => close(q, before[i])), 'round-trip drag restores coordinates');
    assert.deepEqual(manualIntervals(p, member), ranges, 'round-trip drag must not leave an additional edited interval');
  }
}

for (const band of [0, 1]) for (const atStart of [false, true]) {
  for (const operation of ['move', 'move-end', 'insert', 'delete', 'connect', 'connect-reversed']) {
    test(`real chain ${band}/${atStart}: draw -> ${operation} member -> continue twice from opposite ends`, () => {
      const { p, source, members } = fixture(), member = members[band];
      const id = member.nodes[5];
      if (operation === 'move') moveNodes(p, member, [id], { x: 13, y: 29 });
      if (operation === 'move-end') moveNodes(p, member, [member.nodes[atStart ? 0 : member.nodes.length - 1]], { x: 13, y: 29 });
      if (operation === 'insert') {
        const a = p.nodes[member.nodes[4]], b = p.nodes[id];
        const added = insertAt(p, member, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        moveNodes(p, member, [added], { x: 0, y: 24 });
      }
      if (operation === 'delete') deleteNodes(p, member, [id]);
      if (operation.startsWith('connect')) {
        const node = member.nodes[atStart ? member.nodes.length - 1 : 0], q = p.nodes[node];
        const other = addFeature(p, member.category, [{ ...q }, { x: q.x - 65, y: q.y + 30 }]);
        if (operation === 'connect') connectPaths(p, member, other, node, other.nodes[0]);
        else members[band] = connectPaths(p, other, member, other.nodes[0], node);
      }
      roundTrip(p, members);
      continueAndCheck(p, source, members, atStart);
      roundTrip(p, members);
      continueAndCheck(p, source, members, !atStart);
    });
  }
}

for (const band of [0, 1]) for (const action of ['smooth', 'simplify']) {
  test(`two disjoint member edits leave the middle interval inherited during centreline ${action}, band ${band}`, () => {
    const { p, source, members } = fixture(), member = members[band];
    const ids = [member.nodes[3], member.nodes[8]];
    for (const id of ids) moveNodes(p, member, [id], { x: 0, y: 30 });
    const manual = ids.map((id) => ({ id, ...p.nodes[id] }));
    roundTrip(p, members);
    if (action === 'smooth') applySmoothing(p, smoothPreview(p, [source.id], 12));
    else applySimplification(p, simplifyPreview(p, [source.id], 12));
    for (const q of manual) assert.deepEqual(p.nodes[q.id], { x: q.x, y: q.y }, 'both disjoint edits must survive');
    const middle = expected(p, source, member).filter((q) => q.x > 410 && q.x < 560);
    assert.ok(middle.length > 0, 'fixture has an untouched interval between edits');
    for (const q of middle) assert.ok(coords(p, member).some((actual) => close(actual, q)),
      'the interval between two manual edits follows the updated continuous offset');
    continueAndCheck(p, source, members, false);
    continueAndCheck(p, source, members, true);
  });
}

test('profile changes retain inherited member identities before the next edited-road continuation', () => {
  const { p, source, members } = fixture();
  moveNodes(p, members[0], [members[0].nodes[4]], { x: 0, y: 25 });
  const inheritedIds = [...members[1].nodes];
  applyRoadProfile(p, source, { ...roadProfile(source), forwardWidth: 9, medianWidth: 5 });
  assert.deepEqual(members[1].nodes, inheritedIds, 'profile edits cannot recreate logical node identities');
  continueAndCheck(p, source, members, false);
  continueAndCheck(p, source, members, true);
});

test('continuation rebases explicit source occurrences rather than matching reused raw coordinate IDs', () => {
  const p = createProject();
  const source = addFeature(p, 'primary', [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 50 }, { x: 200, y: 50 },
  ], { extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 8, backwardWidth: 8, medianWidth: 3 } } });
  source.nodes[2] = source.nodes[0];
  const scene = deriveSmartProject(p, 1);
  const member = detachRoadPart(p, scene, scene.features.find((f) =>
    f.extensions?.smartPart?.parent === source.id && f.extensions.smartPart.band === 'forward'));
  moveNodes(p, member, [member.nodes[1]], { x: 0, y: 10 });
  const before = snapshot(p, member);
  appendContinuation(p, source, [{ x: 200, y: 50 }, { x: 260, y: 50 }, { x: 320, y: 80 }]);
  const baseline = member.extensions.smartPart.baseline;
  assert.ok(baseline.every((entry, i) => i === 0 || entry.fraction >= baseline[i - 1].fraction - 1e-7),
    'distinct source occurrences must retain their distinct ordered stations');
  assert.deepEqual(snapshot(p, member).filter((q) => before.some((b) => b.id === q.id)), before,
    'rebasing relations must not modify physical geometry');
});

for (const action of ['smooth', 'simplify']) for (const band of [0, 1]) {
  test(`${action} centreline must also rebuild unedited intervals of edited member ${band}`, () => {
    const { p, source, members } = fixture(), member = members[band];
    const edited = member.nodes[4];
    moveNodes(p, member, [edited], { x: 0, y: 35 });
    roundTrip(p, members);
    const protectedPoint = { ...p.nodes[edited] };
    if (action === 'smooth') applySmoothing(p, smoothPreview(p, [source.id], 18));
    else applySimplification(p, simplifyPreview(p, [source.id], 25));
    assert.deepEqual(p.nodes[edited], protectedPoint, 'manual local geometry must survive');
    const nominal = expected(p, source, member).filter((q) => q.x > 650);
    assert.ok(nominal.length >= 2, 'fixture must include untouched remote intervals');
    for (const q of nominal) assert.ok(coords(p, member).some((a) => close(a, q)),
      `untouched interval omitted from ${action}: expected ${JSON.stringify(q)}`);
    continueAndCheck(p, source, members, false);
  });
}

test('partial member reflow keeps bridge/tunnel span boundaries on surviving physical nodes', () => {
  const { p, source, members } = fixture(), member = members[0];
  const from = member.nodes[4], to = member.nodes[8];
  moveNodes(p, member, [from], { x: 0, y: 25 });
  member.spans = [{ id: crypto.randomUUID(), kind: 'bridge', from, to, level: 1 }];
  moveNodes(p, source, [source.nodes[6]], { x: 0, y: 190 });
  reflowSmartRoadMembers(p, source);
  assert.equal(member.spans[0].from, from, 'a surviving local structure boundary is not reassigned by station changes');
  assert.equal(member.spans[0].to, to, 'a surviving inherited structure boundary is not reassigned by station changes');
  applySmoothing(p, smoothPreview(p, [source.id], 15));
  assert.equal(member.spans[0].from, from, 'local bridge boundary retains its node');
  if (member.nodes.includes(to)) assert.equal(member.spans[0].to, to, 'a surviving bridge boundary retains its node');
  deleteNodes(p, member, [from]);
  applySimplification(p, simplifyPreview(p, [source.id], 15));
  for (const span of member.spans) assert.ok(member.nodes.includes(span.from) && member.nodes.includes(span.to),
    'a structure span cannot reference a removed baseline node');
  validateProject(p);
});

for (const band of [0, 1]) for (const atStart of [false, true]) {
  test(`whole member smoothing -> centreline smoothing/simplification -> alternate continuations ${band}/${atStart}`, () => {
    const { p, source, members } = fixture();
    for (let round = 0; round < 2; round++) {
      const member = members[band];
      roundTrip(p, members);
      const draft = smoothPreview(p, [member.id], 4);
      assert.ok(draft.bends > 0, 'whole member smoothing must actually execute');
      applySmoothing(p, draft);
      const edited = snapshot(p, member);
      applySmoothing(p, smoothPreview(p, [source.id], 7));
      applySimplification(p, simplifyPreview(p, [source.id], 7));
      for (const range of manualIntervals(p, member)) {
        for (const id of member.nodes.slice(range.first + 1, range.last)) {
          const old = edited.find((q) => q.id === id);
          if (old) assert.ok(close(p.nodes[id], old), 'manually smoothed geometry remains local');
        }
      }
      continueAndCheck(p, source, members, atStart);
      roundTrip(p, members);
      continueAndCheck(p, source, members, !atStart);
    }
  });
}

// Every sequence passes through the production continuation, preview and
// post-commit topology functions. The repeated permutations deliberately
// keep edits in place rather than undoing the condition under test.
const sequences = [
  ['member-move', 'source-smooth', 'continue', 'source-simplify', 'continue-other'],
  ['member-insert', 'source-insert', 'continue', 'source-move', 'source-delete', 'continue-other'],
  ['member-delete', 'source-simplify', 'continue-other', 'source-smooth', 'continue'],
  ['member-smooth', 'connect', 'continue-other', 'source-simplify', 'continue'],
  ['connect', 'member-move', 'continue', 'source-smooth', 'source-simplify', 'continue-other'],
  ['source-smooth', 'member-insert', 'continue', 'source-simplify', 'continue-other'],
];
for (const [sequenceIndex, sequence] of sequences.entries()) for (const band of [0, 1]) {
  test(`three-round operation permutation ${sequenceIndex}, member ${band}`, () => {
    const { p, source, members } = fixture();
    const protectedIds = new Map();
    for (let round = 0; round < 3; round++) for (const operation of sequence) {
      const member = members[band];
      roundTrip(p, members);
      const candidates = member.nodes.filter((id) => p.nodes[id].x > 200 && p.nodes[id].x < 450);
      assert.ok(candidates.length, 'the chain retains its locally edited region');
      const id = candidates[Math.floor(candidates.length / 2)];
      if (operation === 'member-move') {
        moveNodes(p, member, [id], { x: 0, y: 12 });
        protectedIds.set(id, { ...p.nodes[id] });
      } else if (operation === 'member-insert') {
        const index = member.nodes.indexOf(id), a = p.nodes[member.nodes[index - 1]], b = p.nodes[id];
        const added = insertAt(p, member, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        moveNodes(p, member, [added], { x: 0, y: 18 });
        protectedIds.set(added, { ...p.nodes[added] });
      } else if (operation === 'member-delete') {
        deleteNodes(p, member, [id]); protectedIds.delete(id);
      } else if (operation === 'member-smooth') {
        applySmoothing(p, smoothPreview(p, [member.id], 5, { [member.id]: candidates })); protectedIds.clear();
      } else if (operation === 'connect' && round === 0) {
        const node = member.nodes[0], q = p.nodes[node];
        const other = addFeature(p, member.category, [{ ...q }, { x: q.x - 50, y: q.y - 35 }]);
        connectPaths(p, member, other, node, other.nodes[0]);
      } else if (operation === 'source-insert') {
        const index = source.nodes.findIndex((node) => p.nodes[node].x > 750);
        const a = p.nodes[source.nodes[index - 1]], b = p.nodes[source.nodes[index]];
        insertAt(p, source, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      } else if (operation === 'source-delete') {
        const id = source.nodes.find((node, i) => i > 2 && i < source.nodes.length - 2 && p.nodes[node].x > 750);
        assert.ok(id, 'source deletion must actually execute');
        deleteNodes(p, source, [id]);
      } else if (operation === 'source-move') {
        const id = source.nodes.find((node, i) => i > 2 && i < source.nodes.length - 2 && p.nodes[node].x > 750);
        moveNodes(p, source, [id], { x: 0, y: 3 }); reflowSmartRoadMembers(p, source);
      } else if (operation === 'source-smooth' || operation === 'source-simplify') {
        if (operation === 'source-smooth') applySmoothing(p, smoothPreview(p, [source.id], 8));
        else applySimplification(p, simplifyPreview(p, [source.id], 8));
        for (const [id, point] of protectedIds) assert.deepEqual(p.nodes[id], point, 'source edit preserves local member edits');
        for (const path of members) {
          const nominal = expected(p, source, path).filter((q) => q.x > 750);
          assert.ok(nominal.length >= 2, 'there must be an untouched remote section');
          for (const q of nominal) assert.ok(coords(p, path).some((a) => close(a, q)),
            `round ${round} ${operation} must rebuild every unedited offset vertex: ${JSON.stringify(q)}`);
        }
      } else if (operation === 'continue' || operation === 'continue-other') {
        continueAndCheck(p, source, members, operation === 'continue-other');
      }
      validateProject(p);
    }
  });
}
