import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import {
  createProject,
  addFeature,
  categories,
} from "../../src/editor/model/model.js";
import {
  findSnap,
  commitSnap,
  insertAt,
} from "../../src/editor/geometry/geometry.js";
import { appendContinuation } from "../../src/smart-roads/model/continuation.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { roadEdgeWidth } from "../../src/editor/render/road-width.js";
import { applyStyleBundle } from "../../src/editor/model/style-io.js";
import { crossSection } from "../../src/smart-roads/geometry/cross-section.js";
import { reflowSmartRoadMembers } from "../../src/smart-roads/model/member-reflow.js";
import { applyRoadProfile } from "../../src/smart-roads/model/profile.js";
import { connectSmartRoadCrossings } from "../../src/smart-roads/model/smart-topology.js";
import { manualIntervals } from "../../src/smart-roads/model/manual-sections.js";
const profile = {
  enabled: true,
  version: 2,
  mode: "undivided",
  forwardWidth: 10,
  backwardWidth: 10,
  medianWidth: 4,
};
for (const at of [0, 1, 2])
  test(
    "explicit Ctrl insertion on a smart source preserves old nodes and inherited members, vertex " +
      at,
    () => {
      const p = createProject(),
        f = addFeature(
          p,
          "primary",
          [
            { x: 100, y: 100 },
            { x: 300, y: 160 },
            { x: 500, y: 100 },
          ],
          { extensions: { smartRoad: structuredClone(profile) } },
        );
      connectSmartRoadCrossings(p, f);
      const old = f.nodes.map((id) => ({ id, ...p.nodes[id] })),
        node = insertAt(p, f, old[at], { forceNew: true });
      assert.ok(!old.some((q) => q.id === node));
      p.nodes[node].y += 30;
      reflowSmartRoadMembers(p, f);
      for (const q of old) assert.deepEqual(p.nodes[q.id], { x: q.x, y: q.y });
      for (const member of p.features.filter(
        (g) => g.extensions?.smartPart?.parent === f.id,
      )) {
        assert.ok(member.nodes.every((id) => Number.isFinite(p.nodes[id]?.x)));
        assert.deepEqual(manualIntervals(p, member), []);
      }
    },
  );
test("a pre-existing generated target vertex keeps its identity after repeated source width changes", () => {
  const p = createProject(),
    target = addFeature(
      p,
      "primary",
      [
        { x: 0, y: 100 },
        { x: 293, y: 100 },
        { x: 307, y: 100 },
        { x: 600, y: 100 },
      ],
      { extensions: { smartRoad: { enabled: false } } },
    );
  const ids = [...target.nodes];
  for (const id of ids.slice(1, -1))
    Object.assign(p.nodes[id], {
      generatedBy: "road-crossing",
      generatedFor: "an-older-unrelated-road",
    });
  const source = addFeature(
    p,
    "primary",
    [
      {
        x: 300,
        y: 100,
        targetPath: target.nodes.map((id) => ({ ...p.nodes[id] })),
      },
      { x: 300, y: 300 },
    ],
    { extensions: { smartRoad: structuredClone(profile) } },
  );
  connectSmartRoadCrossings(p, source);
  for (const width of [15, 8, 22, 10]) {
    applyRoadProfile(p, source, {
      ...source.extensions.smartRoad,
      forwardWidth: width,
      backwardWidth: width,
    });
    connectSmartRoadCrossings(p, source);
    for (const id of ids)
      assert.ok(
        target.nodes.includes(id) && p.nodes[id],
        "an older target vertex was pruned",
      );
  }
});
test("administrative boundary default order follows increasing admin_level", () => {
  const levels = categories
    .filter((c) => c.osm?.boundary === "administrative")
    .map((c) => Number(c.osm.admin_level));
  assert.deepEqual(
    levels,
    [...levels].sort((a, b) => a - b),
  );
});
for (const kind of ["node", "segment"])
  test(
    "smart design anchors never reuse or insert a physical target node: " +
      kind,
    () => {
      const p = createProject(),
        target = addFeature(
          p,
          "primary",
          [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
          { extensions: { ordinaryRoad: true, smartRoad: { enabled: false } } },
        ),
        source = {
          category: "primary",
          geometry: "line",
          level: 0,
          extensions: { smartRoad: profile },
        },
        q =
          kind === "node"
            ? {
                x: 0,
                y: 0,
                kind: "node",
                targetId: target.id,
                nodeId: target.nodes[0],
              }
            : {
                x: 50,
                y: 0,
                kind: "segment",
                targetId: target.id,
                i: 0,
                t: 0.5,
              },
        before = structuredClone(target.nodes),
        nodes = structuredClone(p.nodes),
        saved = commitSnap(p, q, source);
      assert.equal(
        saved.id,
        undefined,
        "a design anchor was welded to a physical road node",
      );
      assert.deepEqual(
        target.nodes,
        before,
        "snapping the design centre split the target road",
      );
      assert.deepEqual(p.nodes, nodes);
      const road = addFeature(p, "primary", [saved, { x: 50, y: 100 }], {
        extensions: { smartRoad: profile },
      });
      p.nodes[road.nodes[0]].x += 30;
      assert.deepEqual(
        target.nodes.map((id) => p.nodes[id]),
        before.map((id) => nodes[id]),
      );
    },
  );
test("smart continuation detaches an explicitly supplied foreign physical id while preserving original source nodes", () => {
  const p = createProject(),
    target = addFeature(
      p,
      "primary",
      [
        { x: 300, y: 0 },
        { x: 300, y: 100 },
      ],
      { extensions: { smartRoad: { enabled: false } } },
    ),
    source = addFeature(
      p,
      "primary",
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
      { extensions: { smartRoad: profile } },
    ),
    old = source.nodes.map((id) => ({ id, ...p.nodes[id] })),
    saved = structuredClone(p.nodes[target.nodes[0]]);
  appendContinuation(p, source, [
    { ...p.nodes[source.nodes.at(-1)], id: source.nodes.at(-1) },
    { ...saved, id: target.nodes[0] },
  ]);
  assert.notEqual(source.nodes.at(-1), target.nodes[0]);
  for (const q of old) assert.deepEqual(p.nodes[q.id], { x: q.x, y: q.y });
  p.nodes[source.nodes.at(-1)].y += 20;
  assert.deepEqual(p.nodes[target.nodes[0]], saved);
});
for (const preset of ["osm-carto", "gray", "dark"])
  for (const type of ["motorway", "trunk", "primary", "tertiary"])
    test(
      preset +
        " equal physical road widths have equal casing whether ordinary, generated or materialized: " +
        type,
      () => {
        const p = createProject();
        applyStyleBundle(
          p,
          JSON.parse(
            fs.readFileSync("assets/style-presets/" + preset + ".style"),
          ),
          { replace: true },
        );
        p.extensions.display.lodEnabled = false;
        const source = addFeature(
            p,
            type,
            [
              { x: 0, y: 0 },
              { x: 300, y: 0 },
            ],
            { extensions: { smartRoad: profile } },
          ),
          ordinary = addFeature(
            p,
            type,
            [
              { x: 0, y: 100 },
              { x: 300, y: 100 },
            ],
            {
              style: { widthM: 10 },
              extensions: { smartRoad: { enabled: false } },
            },
          );
        const scene = deriveSmartProject(p),
          member = scene.features.find(
            (f) =>
              f.extensions?.smartPart?.parent === source.id &&
              f.extensions.smartPart.role === "main",
          );
        assert.ok(member);
        for (const z of [8, 10, 12, 13, 14, 15, 16, 17, 19]) {
          const scale = 2 ** z / 156543.033928;
          assert.ok(
            Math.abs(
              roadEdgeWidth(scene, member, scale) -
                roadEdgeWidth(scene, ordinary, scale),
            ) *
              scale <
              1e-7,
            `z${z}: smart and ordinary casing differ`,
          );
        }
      },
    );
for (const angle of [0, 0.3, -0.4])
  test(
    "attached smart family stays inherited and never drags its unrelated target, angle " +
      angle,
    () => {
      const p = createProject(),
        target = addFeature(
          p,
          "primary",
          [
            { x: 80, y: 100 },
            { x: 293, y: 100 },
            { x: 300, y: 100 },
            { x: 307, y: 100 },
            { x: 520, y: 100 },
          ],
          { extensions: { smartRoad: { enabled: false } } },
        ),
        original = new Map(target.nodes.map((id) => [id, { ...p.nodes[id] }]));
      const path = target.nodes.map((id) => ({ ...p.nodes[id] })),
        source = addFeature(
          p,
          "primary",
          [
            { x: 300, y: 100, targetPath: path },
            { x: 300 + angle * 100, y: 200 },
            { x: 300 + angle * 200, y: 300 },
          ],
          { extensions: { smartRoad: profile } },
        );
      connectSmartRoadCrossings(p, source);
      const members = p.features.filter(
        (f) => f.extensions?.smartPart?.parent === source.id,
      );
      assert.equal(members.length, 2);
      for (const member of members)
        assert.deepEqual(
          manualIntervals(p, member),
          [],
          "automatic attachment was falsely marked as a manual edit",
        );
      for (let i = 0; i < 3; i++) {
        applyRoadProfile(p, source, {
          ...source.extensions.smartRoad,
          forwardWidth: 15 + i,
          backwardWidth: 15 + i,
          medianWidth: 4,
        });
        for (const member of members) {
          const near = member.nodes.map((id) => p.nodes[id]);
          assert.ok(
            near.every(
              (q) => q && Number.isFinite(q.x) && Number.isFinite(q.y),
            ),
          );
          assert.ok(
            Math.abs(near[0].y - 100) < 1e-5,
            "profile update drops the target intersection " +
              JSON.stringify({
                i,
                band: member.extensions.smartPart.band,
                near,
                source: source.nodes.map((id) => p.nodes[id]),
              }),
          );
          assert.deepEqual(
            manualIntervals(p, member),
            [],
            "a width edit leaves a permanent manual record",
          );
        }
        for (const id of original.keys())
          assert.ok(
            target.nodes.includes(id),
            "an original target node lost its identity",
          );
        assert.ok(
          target.nodes.every((id) => Math.abs(p.nodes[id]?.y - 100) < 1e-7),
          "the target road was bent by source reflow",
        );
        for (const [id, q] of original)
          assert.deepEqual(
            p.nodes[id],
            q,
            "changing a source changed an existing target vertex",
          );
        p.nodes[source.nodes[0]].x += 2;
        p.nodes[source.nodes[1]].x += 3;
        reflowSmartRoadMembers(p, source);
        connectSmartRoadCrossings(p, source);
        for (const id of original.keys())
          assert.ok(
            target.nodes.includes(id),
            "an original target node lost its identity",
          );
        assert.ok(
          target.nodes.every((id) => Math.abs(p.nodes[id]?.y - 100) < 1e-7),
          "the target road was bent by source reflow",
        );
        for (const [id, q] of original)
          assert.deepEqual(
            p.nodes[id],
            q,
            "dragging a smart source dragged an unrelated target vertex",
          );
      }
    },
  );
