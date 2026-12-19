import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, validateProject, removeFeature } from '../../src/editor/model/model.js';
import { deriveSmartProject } from '../../src/smart-roads/model/derived-project.js';
import { detachRoadPart } from '../../src/smart-roads/model/detach-part.js';
import { smartMemberParts } from '../../src/smart-roads/model/smart-member.js';
import {
  reflowSmartRoadMembers,
  expectedMemberPath,
  reverseSmartMember,
  reverseSmartSource,
} from '../../src/smart-roads/model/member-reflow.js';
import { rememberEndTarget, activeEndTarget } from '../../src/smart-roads/geometry/end-target.js';
import { moveNodes, deleteNodes } from '../../src/editor/geometry/node-edit.js';
import { insertAt } from '../../src/editor/geometry/geometry.js';
import { moveObjects, transformObjects, copyObjects, pasteObjects } from '../../src/editor/geometry/object-edit.js';
import { reverseDirection } from '../../src/editor/model/properties.js';
import { applyRoadProfile } from '../../src/smart-roads/model/profile.js';
import {
  splitSmartRoadAt,
  mergeSmartRoadsAtNodes,
  connectSmartRoadCrossings,
} from '../../src/smart-roads/model/smart-topology.js';
import { changeRoadDrivingSide } from '../../src/smart-roads/model/driving-side.js';
import { manualIntervals } from '../../src/smart-roads/model/manual-sections.js';
import { appendContinuation } from '../../src/smart-roads/model/continuation.js';
import { continuationPreviewProject } from '../../src/smart-roads/ui/drawing-preview.js';
import { applySmoothing, smoothPreview } from '../../src/editor/geometry/smooth-line.js';
import { applySimplification, simplifyPreview } from '../../src/editor/geometry/simplify.js';
import { setWholeRoadStructure } from '../../src/smart-roads/model/structure-edit.js';
import { nearestOnPoints } from '../../src/editor/geometry/line-math.js';
import { offsetPath } from '../../src/smart-roads/geometry/offset-path.js';
import { crossSection } from '../../src/smart-roads/geometry/cross-section.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import fs from 'node:fs';
globalThis.crypto ??= webcrypto;
const coords = (p, f) => f.nodes.map((id) => ({ x: p.nodes[id].x, y: p.nodes[id].y }));
const profile = { enabled: true, version: 2, mode: 'undivided', forwardWidth: 10, backwardWidth: 10, medianWidth: 4 };
const materialize = ({ p, f }) => {
  const scene = deriveSmartProject(p);
  for (const child of scene.features.filter(
    (g) => g.extensions?.smartPart?.parent === f.id && g.geometry === 'line' && !p.features.includes(g),
  ))
    detachRoadPart(p, scene, child);
  return p.features.filter((g) => smartMemberParts(g).some((part) => part.parent === f.id) && g.geometry === 'line');
};
function fixture(extraBands) {
  const p = createProject(),
    targets = [100, 600].map((x) =>
      addFeature(
        p,
        'street',
        [
          { x, y: 0 },
          { x, y: 420 },
        ],
        { name: 'foreign ' + x, extensions: { smartRoad: { enabled: false } } },
      ),
    );
  const points = [
    { x: 100, y: 200 },
    { x: 200, y: 225 },
    { x: 300, y: 190 },
    { x: 400, y: 210 },
    { x: 500, y: 190 },
    { x: 600, y: 200 },
  ];
  for (const i of [0, 5])
    Object.assign(points[i], { targetPath: coords(p, targets[i ? 1 : 0]), targetId: targets[i ? 1 : 0].id });
  const f = addFeature(p, 'primary', points, {
    extensions: {
      smartRoad: {
        ...profile,
        ...(extraBands ? { sideLeft: true, sideRight: true, cycleLeft: true, cycleRight: true } : {}),
      },
    },
  });
  const state = {
    p,
    f,
    targets,
    frozen: new Set(),
    expectedTargets: new Map([
      [f.nodes[0], targets[0].id],
      [f.nodes.at(-1), targets[1].id],
    ]),
    foreign: new Map(targets.flatMap((g) => g.nodes.map((id) => [id, { ...p.nodes[id] }]))),
  };
  materialize(state);
  return state;
}
function roundTrip(state) {
  const members = materialize(state);
  for (const member of members) {
    if (member.nodes.length < 3) continue;
    const id = member.nodes[Math.floor(member.nodes.length / 2)],
      before = structuredClone(manualIntervals(state.p, member)),
      q = { ...state.p.nodes[id] };
    moveNodes(state.p, member, [id], { x: 2.25, y: -1.75 });
    moveNodes(state.p, member, [id], { x: -2.25, y: 1.75 });
    assert.ok(Math.hypot(state.p.nodes[id].x - q.x, state.p.nodes[id].y - q.y) < 1e-6);
    assert.deepEqual(manualIntervals(state.p, member), before, 'a move-and-return left a manual edit record');
  }
}
function invariants(state) {
  const { p, f } = state;
  const source = coords(p, f);
  for (const g of p.features) {
    for (const id of g.nodes || [])
      assert.ok(Number.isFinite(p.nodes[id]?.x) && Number.isFinite(p.nodes[id]?.y), 'dangling coordinate');
    for (const part of smartMemberParts(g))
      assert.ok(
        p.features.some((parent) => parent.id === part.parent && parent.extensions?.smartRoad?.enabled),
        'orphan member',
      );
  }
  for (const [id, q] of state.foreign) assert.deepEqual(p.nodes[id], q, 'unrelated target node moved');
  for (const key of ['start', 'end']) {
    const id = f.nodes[key === 'start' ? 0 : f.nodes.length - 1],
      targetId = state.expectedTargets.get(id),
      target = p.features.find((g) => g.id === targetId);
    if (target && nearestOnPoints(coords(p, target), p.nodes[id])?.d < 1e-5)
      assert.ok(activeEndTarget(f, key, source, p), 'a surviving geometric endpoint relation was lost');
    else assert.equal(f.extensions.smartEndTargets?.[key], undefined, 'endpoint relation outlived its road');
  }
  const scene = deriveSmartProject(p),
    seen = new Set();
  for (const child of scene.features.filter((g) => g.extensions?.smartPart?.parent === f.id && g.geometry === 'line')) {
    const path = coords(scene, child),
      forward = JSON.stringify(path.map((q) => [+q.x.toFixed(5), +q.y.toFixed(5)])),
      reverse = JSON.stringify([...path].reverse().map((q) => [+q.x.toFixed(5), +q.y.toFixed(5)])),
      key = [child.category, child.style.widthM, [forward, reverse].sort()[0]].join(':');
    assert.ok(
      !seen.has(key),
      'duplicate derived paths ' +
        JSON.stringify({
          band: child.extensions.smartPart.band,
          category: child.category,
          width: child.style.widthM,
          path,
        }),
    );
    seen.add(key);
  }
  for (const child of p.features.filter(
    (g) => smartMemberParts(g).length === 1 && smartMemberParts(g)[0].parent === f.id && g.geometry === 'line',
  )) {
    const part = smartMemberParts(child)[0],
      expected = expectedMemberPath(p, f, part),
      manual = manualIntervals(p, child);
    if (!expected.length) continue;
    for (const entry of part.baseline || []) {
      const fraction =
        (part.sourceFrom || 0) +
        (part.sourceReversed ? 1 - entry.fraction : entry.fraction) * ((part.sourceTo ?? 1) - (part.sourceFrom || 0));
      if (
        !child.nodes.includes(entry.nodeId) ||
        state.frozen.has(entry.nodeId) ||
        manual.some((r) => fraction >= r.from - 1e-7 && fraction <= r.to + 1e-7)
      )
        continue;
      const projected = nearestOnPoints(expected, p.nodes[entry.nodeId]);
      assert.ok(
        projected && projected.d < 0.03,
        'unedited member interval is no longer equidistant ' +
          JSON.stringify({
            band: part.band,
            distance: projected?.d,
            node: entry.nodeId,
            fraction,
            point: p.nodes[entry.nodeId],
          }),
      );
    }
  }
}
function continuation(s, start) {
  const { p, f } = s,
    old = new Map(p.features.flatMap((g) => g.nodes.map((id) => [id, { ...p.nodes[id] }]))),
    q = p.nodes[f.nodes[start ? 0 : f.nodes.length - 1]],
    dx = start ? -1 : 1;
  // Automatic target alignment is an endpoint constraint, not a permanent
  // manual edit. Once continued it must become the new offset corner; all
  // other old coordinates retain the append-only invariant.
  const previousEnd = f.nodes[start ? 0 : f.nodes.length - 1];
  const released = new Map();
  if (activeEndTarget(f,start?'start':'end',coords(p,f),p))
    for (const child of p.features) for (const part of smartMemberParts(child)) {
      if (part.parent!==f.id || child.geometry!=='line') continue;
      const localStart=start!==!!part.sourceReversed;
      const end=localStart?0:child.nodes.length-1;
      if (!part.baseline?.some(entry=>entry.nodeId===child.nodes[end]&&entry.sourceNodeId===previousEnd) ||
          manualIntervals(p,child).some(range=>range.first<=end&&range.last>=end)) continue;
      released.set(child.nodes[end],part.band);
    }
  const points = [{ ...q }, { x: q.x + dx * 80, y: q.y + 25 }, { x: q.x + dx * 150, y: q.y + 45 }],
    preview = continuationPreviewProject(p, f, f.category, points, start);
  appendContinuation(p, f, points, start);
  s.frozen = new Set(old.keys());
  const bands=crossSection(p,f,f.style?.widthM||p.styles?.[f.category]?.widthM||14);
  for (const [id, point] of old) {
    const band=bands.find(b=>b.id===released.get(id));
    if (!released.has(id) || !band) {
      assert.deepEqual(p.nodes[id], point, 'continuation changed a nonterminal or manually edited coordinate');
      continue;
    }
    const corners=offsetPath(coords(p,f),band.offset,{withSourceIndex:true})
      .filter(point=>point.sourceIndex===f.nodes.indexOf(previousEnd));
    const expected=start?corners.at(-1):corners[0];
    assert.ok(Math.hypot(p.nodes[id].x-expected.x,p.nodes[id].y-expected.y)<1e-6,
      'an automatic attached endpoint must become the continuation corner, not remain a kink');
  }
  const actual = deriveSmartProject(p),
    expected = deriveSmartProject(preview);
  const paths = (scene) =>
    scene.features
      .filter((g) => g.extensions?.smartPart?.parent === f.id && g.geometry === 'line')
      .map((g) => coords(scene, g));
  assert.deepEqual(paths(actual), paths(expected), 'continuation preview differs from commit');
}
const operations = {
  width: (s) => applyRoadProfile(s.p, s.f, { ...s.f.extensions.smartRoad, forwardWidth: 13, backwardWidth: 13 }),
  median: (s) => applyRoadProfile(s.p, s.f, { ...s.f.extensions.smartRoad, medianWidth: 8 }),
  'side-bands': (s) =>
    applyRoadProfile(s.p, s.f, {
      ...s.f.extensions.smartRoad,
      sideLeft: !s.f.extensions.smartRoad.sideLeft,
      sideRight: true,
    }),
  'left-traffic': (s) => changeRoadDrivingSide(s.p, s.f, 'left'),
  'source-drag': (s) => {
    const id = s.f.nodes[Math.floor(s.f.nodes.length / 2)];
    moveNodes(s.p, s.f, [id], { x: 5, y: 15 });
    reflowSmartRoadMembers(s.p, s.f);
  },
  'source-insert': (s) => {
    const a = s.p.nodes[s.f.nodes[1]],
      b = s.p.nodes[s.f.nodes[2]];
    insertAt(s.p, s.f, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, { forceNew: true });
  },
  'source-delete': (s) => {
    assert.ok(s.f.nodes.length > 3);
    deleteNodes(s.p, s.f, [s.f.nodes[2]]);
  },
  'member-drag': (s) => {
    const m = materialize(s)[0];
    moveNodes(s.p, m, [m.nodes[Math.floor(m.nodes.length / 2)]], { x: 4, y: 11 });
  },
  'member-insert': (s) => {
    const m = materialize(s)[0],
      a = s.p.nodes[m.nodes[1]],
      b = s.p.nodes[m.nodes[2]];
    insertAt(s.p, m, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, { forceNew: true });
  },
  'member-delete': (s) => {
    const m = materialize(s)[0];
    assert.ok(m.nodes.length > 3);
    deleteNodes(s.p, m, [m.nodes[2]]);
  },
  'member-reverse': (s) => {
    const m = materialize(s)[0];
    reverseDirection(m);
    reverseSmartMember(m);
  },
  reverse: (s) => {
    const before = new Map(materialize(s).map((m) => [m.id, coords(s.p, m)]));
    reverseSmartSource(s.p, s.f);
    for (const m of materialize(s))
      if (before.has(m.id))
        assert.deepEqual(coords(s.p, m), before.get(m.id), 'source reversal moved a physical member');
  },
  'release-start': (s) => {
    moveNodes(s.p, s.f, [s.f.nodes[0]], { x: 0, y: 95 });
    reflowSmartRoadMembers(s.p, s.f);
  },
  'release-end': (s) => {
    moveNodes(s.p, s.f, [s.f.nodes.at(-1)], { x: 0, y: 95 });
    reflowSmartRoadMembers(s.p, s.f);
  },
  translate: (s) => moveObjects(s.p, [s.f.id], { x: 30, y: 10 }),
  rotate: (s) => transformObjects(s.p, [s.f.id], { rotation: 12, center: { x: 350, y: 200 } }),
  'continue-start': (s) => continuation(s, true),
  'continue-end': (s) => continuation(s, false),
  smooth: (s) => applySmoothing(s.p, smoothPreview(s.p, [s.f.id], 3)),
  simplify: (s) => applySimplification(s.p, simplifyPreview(s.p, [s.f.id], 2)),
  'split-merge': (s) => {
    const index = Math.floor(s.f.nodes.length / 2),
      node = s.f.nodes[index],
      other = splitSmartRoadAt(s.p, s.f, node);
    s.f = mergeSmartRoadsAtNodes(s.p, s.f, other, s.f.nodes.at(-1), other.nodes[0]);
  },
  'merge-new': (s) => {
    const q = s.p.nodes[s.f.nodes.at(-1)],
      other = addFeature(s.p, 'primary', [{ ...q }, { x: q.x + 75, y: q.y + 20 }, { x: q.x + 150, y: q.y + 10 }], {
        extensions: { smartRoad: structuredClone(s.f.extensions.smartRoad) },
      });
    s.f = mergeSmartRoadsAtNodes(s.p, s.f, other, s.f.nodes.at(-1), other.nodes[0]);
  },
  'bridge-member': (s) => setWholeRoadStructure(s.p, materialize(s)[0], 'bridge'),
  'tunnel-member': (s) => setWholeRoadStructure(s.p, materialize(s)[0], 'tunnel'),
  history: (s) => {
    const codec = new HistoryCodec(),
      before = codec.capture(s.p);
    applyRoadProfile(s.p, s.f, { ...s.f.extensions.smartRoad, medianWidth: 12 });
    const after = codec.capture(s.p);
    s.p = codec.restore(before);
    s.f = s.p.features.find((g) => g.id === s.f.id);
    invariants(s);
    s.p = codec.restore(after);
    s.f = s.p.features.find((g) => g.id === s.f.id);
  },
  'attach-start': (s) => attach(s, true),
  'attach-end': (s) => attach(s, false),
  'move-target': (s) => {
    const target = s.targets[1];
    moveObjects(s.p, [target.id], { x: 25, y: 0 });
    for (const id of target.nodes) s.foreign.set(id, { ...s.p.nodes[id] });
  },
  'copy-road': (s) => copy(s, false),
  'copy-road-targets': (s) => copy(s, true),
};
function attach(s, start) {
  const target = s.targets[start ? 0 : 1],
    id = s.f.nodes[start ? 0 : s.f.nodes.length - 1],
    q = s.p.nodes[id],
    x = s.p.nodes[target.nodes[0]].x;
  const moved = moveNodes(s.p, s.f, [id], { x: x - q.x, y: 0 })[0];
  rememberEndTarget(s.f, { ...s.p.nodes[moved], targetId: target.id, targetPath: coords(s.p, target) }, start);
  s.expectedTargets.set(moved, target.id);
  reflowSmartRoadMembers(s.p, s.f);
}
function copy(s, withTargets) {
  const oldTargets = s.targets,
    oldFrozen = s.frozen,
    clip = copyObjects(s.p, [s.f.id, ...(withTargets ? oldTargets.map((f) => f.id) : [])]),
    copies = pasteObjects(s.p, clip, { x: 900, y: 0 });
  s.f = copies.find((f) => f.extensions?.smartRoad?.enabled);
  s.frozen = new Set();
  s.expectedTargets = new Map();
  if (withTargets) {
    for (let i = 0; i < clip.features.length; i++)
      for (let j = 0; j < clip.features[i].nodes.length; j++)
        if (oldFrozen.has(clip.features[i].nodes[j])) s.frozen.add(copies[i].nodes[j]);
    s.targets = oldTargets.map((old) => copies.find((f) => f.name === old.name));
    for (const key of ['start', 'end']) {
      const id = s.f.nodes[key === 'start' ? 0 : s.f.nodes.length - 1],
        target = s.targets.find((target) => nearestOnPoints(coords(s.p, target), s.p.nodes[id])?.d < 1e-5);
      if (target) s.expectedTargets.set(id, target.id);
    }
  }
}
export const operationNames = Object.keys(operations);
// Ordered pairs cover every transition, not merely each standalone command.
// Higher-risk 3/4-step chains are explicit and keep the same invariants after
// every intermediate action. Every run also moves a member away and back.
const sequences = operationNames.flatMap((a) => operationNames.map((b) => [a, b]));
for (const a of ['member-drag', 'member-insert', 'member-delete', 'member-reverse', 'left-traffic'])
  for (const b of ['continue-start', 'continue-end', 'split-merge', 'merge-new'])
    for (const c of ['width', 'median', 'source-drag', 'smooth', 'simplify', 'reverse']) sequences.push([a, b, c]);
for (const end of ['start', 'end'])
  sequences.push([
    'member-drag',
    'continue-' + end,
    'split-merge',
    'source-drag',
    'width',
    'history',
    'continue-' + end,
  ]);
for (const extraBands of [false, true])
  for (const sequence of sequences)
    test(`smart operation sequence bands=${extraBands}: ${sequence.join(' → ')}`, () => {
      if (process.env.OFMP_SEQUENCE_PROGRESS)
        fs.appendFileSync(
          process.env.OFMP_SEQUENCE_PROGRESS,
          JSON.stringify({ extraBands, sequence, start: true }) + '\n',
        );
      const state = fixture(extraBands);
      for (const name of sequence) {
        roundTrip(state);
        if (
          [
            'width',
            'median',
            'side-bands',
            'source-drag',
            'source-insert',
            'source-delete',
            'smooth',
            'simplify',
            'split-merge',
            'merge-new',
            'attach-start',
            'attach-end',
          ].includes(name)
        )
          state.frozen = new Set();
        operations[name](state);
        invariants(state);
      }
      if (process.env.OFMP_SEQUENCE_PROGRESS)
        fs.appendFileSync(
          process.env.OFMP_SEQUENCE_PROGRESS,
          JSON.stringify({ extraBands, sequence, done: true }) + '\n',
        );
    });
