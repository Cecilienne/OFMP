import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { fillSnapshot } from "../../src/editor/fill/snapshot.js";
import { executeFill } from "../../src/editor/fill/worker.js";
import {
  contains,
  clip,
  area,
  polygon,
} from "../../src/editor/fill/geometry.js";
import {
  administrativeFaceIndex,
  administrativeFaceAt,
  toggleAdministrativeFace,
  adminBoundaries,
  administrativeProblems,
} from "../../src/editor/model/administrative-boundaries.js";
import { embeddedSvg } from "../../src/editor/render/svg-embed.js";
import { drawing } from "../../src/editor/render/render.js";
import { settings, DEFAULT_SETTINGS } from "../../src/editor/state/settings.js";
import { COMMAND_DEFAULTS } from "../../src/editor/input/command-shortcuts.js";
import { operationHint } from "../../src/editor/ui/operation-hints.js";
import { arrangeContextMenu } from "../../src/editor/ui/context-menu-order.js";
import { parcelIndex } from "../../src/editor/fill/parcels.js";
import { editStyleProperty } from "../../src/editor/model/style-authoring.js";
const box = (x, y, w, h) => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
    { x, y },
  ],
  road = (p, points, widthM = 1) =>
    addFeature(p, "tertiary", points, {
      style: { widthM },
      extensions: { smartRoad: { enabled: false } },
    }),
  options = {
    ignoreLowRoads: false,
    excludeBuildings: true,
    excludeLand: true,
    buildingClearance: 0,
    buildingGap: 0,
    setback: 0,
    randomness: 0,
    minWidth: 8,
  },
  fill = (p, point, mode, extra = {}) =>
    executeFill({
      snapshot: fillSnapshot(p),
      revision: crypto.randomUUID(),
      mode,
      point,
      options: { ...options, ...extra },
      previewOnly: true,
    });
for (const mode of ["land", "building"]) {
  test(
    mode +
      ": existing land / road narrow tail is excluded without needing an existing building",
    async () => {
      const p = createProject();
      p.extent = { width: 120, height: 200 };
      road(p, box(0, 0, 120, 200));
      addFeature(p, "park", box(5, 100, 115, 100).slice(0, -1));
      const result = await fill(p, { x: 60, y: 50 }, mode);
      assert.ok(result);
      assert.ok(!contains(result.rings, { x: 2, y: 160 }));
    },
  );
  test(
    mode +
      ": existing land / building slit is removed while broad free space survives",
    async () => {
      const p = createProject();
      p.extent = { width: 220, height: 220 };
      road(p, box(0, 0, 220, 220));
      addFeature(p, "park", box(20, 60, 60, 100).slice(0, -1));
      addFeature(p, "building", box(84, 60, 60, 100).slice(0, -1));
      const result = await fill(p, { x: 170, y: 110 }, mode);
      assert.ok(result);
      assert.ok(contains(result.rings, { x: 170, y: 110 }));
      assert.ok(
        area(
          clip.intersection(
            [polygon(result.rings)],
            [polygon([box(80.1, 70, 3.8, 80)])],
          ),
        ) < 0.03,
      );
    },
  );
  for (const category of [
    "boundary_country",
    "boundary_county",
    "boundary_local",
  ])
    test(
      mode +
        ": real " +
        category +
        " cuts the parcel only when the administrative constraint is enabled",
      async () => {
        const p = createProject();
        p.extent = { width: 220, height: 220 };
        road(p, box(10, 10, 200, 200), 4);
        addFeature(
          p,
          category,
          [
            { x: 110, y: 10 },
            { x: 110, y: 210 },
          ],
          { id: "admin" },
        );
        addFeature(p, "park", box(25, 140, 50, 40).slice(0, -1));
        addFeature(p, "building", box(145, 25, 30, 40).slice(0, -1));
        const snapshot = fillSnapshot(p);
        assert.equal(
          snapshot.features.find((f) => f.id === "admin").role,
          "admin",
        );
        assert.equal(snapshot.features.find((f) => f.id === "admin").widthM, 0);
        const yes = await fill(p, { x: 60, y: 70 }, mode, {
            administrative: true,
          }),
          no = await fill(p, { x: 60, y: 70 }, mode, { administrative: false });
        assert.ok(yes && no);
        assert.ok(!contains(yes.rings, { x: 160, y: 100 }));
        assert.ok(contains(no.rings, { x: 160, y: 100 }));
      },
    );
}
test("a county can add and remove a neighbourhood face without an administrative-level conflict", () => {
  const p = createProject(),
    place = addFeature(p, "label_city", [{ x: 30, y: 30 }], {
      properties: { admin_level: "6" },
    });
  const line = addFeature(p, "boundary_local", box(0, 0, 100, 100), {
      id: "community",
    }),
    index = administrativeFaceIndex(p, place),
    face = administrativeFaceAt(p, place, { x: 50, y: 50 }, index);
  assert.ok(face);
  toggleAdministrativeFace(p, place, face);
  assert.deepEqual(
    adminBoundaries(p, place).map((f) => f.id),
    [line.id],
  );
  assert.equal(
    administrativeProblems(p, place).some(
      (p) => p.code === "admin-level-conflict",
    ),
    false,
  );
  toggleAdministrativeFace(
    p,
    place,
    administrativeFaceAt(p, place, { x: 50, y: 50 }, index),
  );
  assert.equal(adminBoundaries(p, place).length, 0);
});
const svg =
  '<svg viewBox="10 20 100 80"><defs><linearGradient id="paint"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient><path id="shape" d="M10 20h100v80H10z"/></defs><use href="#shape" fill="url(#paint)"/></svg>';
test("imported SVG artwork retains its viewBox and local gradient/use references with distinct IDs", () => {
  const a = embeddedSvg(svg, "first"),
    b = embeddedSvg(svg, "second");
  assert.deepEqual(a.box, [10, 20, 100, 80]);
  assert.match(a.body, /href="#first-shape"/);
  assert.match(a.body, /url\(#first-paint\)/);
  assert.doesNotMatch(b.body, /first-paint/);
});
test("custom SVG texture has a viewBox and stays the configured pixel size at different map scales", () => {
  const p = createProject();
  p.extensions.display.lodEnabled = false;
  const f = addFeature(p, "custom_polygon", box(0, 0, 100, 100).slice(0, -1), {
    style: { color: "#fff", fillPattern: { type: "svg", svg, size: 12 } },
  });
  for (const scale of [1, 4]) {
    const text = drawing(p, { scale, labels: false });
    assert.match(text, /viewBox="10 20 100 80"/);
    assert.match(
      text,
      new RegExp('patternUnits="userSpaceOnUse" width="' + 12 / scale + '"'),
    );
    assert.match(text, /href="#fill-pattern-0-shape"/);
  }
});
test("F enters smart fill, old F boolean bindings migrate, command defaults do not collide and Ctrl chords stay out of hints", () => {
  const p = createProject();
  p.extensions.display.shortcuts = { boolean: "f", fill: "y" };
  const keys = settings(p).shortcuts;
  assert.equal(keys.fill, "f");
  assert.equal(keys.boolean, "ctrl+shift+b");
  const named = Object.entries({
      ...DEFAULT_SETTINGS.shortcuts,
      ...COMMAND_DEFAULTS,
    }).filter(([k, v]) => v && v.includes("+") && k !== "continue"),
    seen = new Map();
  for (const [name, binding] of named) {
    assert.ok(!seen.has(binding), name + " / " + seen.get(binding));
    seen.set(binding, name);
  }
  const hint = operationHint({ shortcuts: { ...keys, connector: "ctrl+l" } });
  assert.doesNotMatch(hint, /Ctrl\+/);
  assert.match(hint, /填充\(F\)/);
});
test("context tools use standard names, meaningful groups and no repeated separators", () => {
  const rows = arrangeContextMenu(
    [
      { label: "合并选中节点" },
      { separator: true },
      { label: "粘贴到当前图层" },
      { label: "在选中节点拆线" },
      { label: "原位粘贴" },
      { label: "新增节点" },
    ],
    settings(createProject()).shortcuts,
    (s) => s || "",
  );
  assert.deepEqual(
    rows.filter((r) => !r.separator).map((r) => r.label),
    ["插入节点", "拆分线路", "连接路径", "粘贴", "粘贴到原位置"],
  );
  assert.equal(rows[0].separator, undefined);
  assert.equal(rows.at(-1).separator, undefined);
});

test("prepared exclusions invalidate after in-place building and water edits", () => {
  const s = {
      extent: { width: 300, height: 300 },
      features: [
        {
          id: "b",
          role: "building",
          category: "building",
          geometry: "polygon",
          rings: [box(30, 30, 20, 20)],
        },
        {
          id: "w",
          role: "water",
          category: "water",
          geometry: "polygon",
          rings: [box(130, 30, 20, 20)],
        },
      ],
    },
    cache = new Map(),
    build = () => parcelIndex(s, {}, "building", () => {}, cache);
  const first = build(),
    again = build();
  assert.deepEqual(again.groups, first.groups);
  assert.deepEqual(again.wet, first.wet);
  const oldGroups = JSON.stringify(first.groups),
    oldWater = JSON.stringify(first.wet);
  for (const q of s.features[0].rings[0]) q.x += 40;
  const movedBuilding = build();
  assert.notEqual(JSON.stringify(movedBuilding.groups), oldGroups);
  assert.deepEqual(movedBuilding.wet, first.wet);
  for (const q of s.features[1].rings[0]) q.y += 40;
  const movedWater = build();
  assert.notEqual(JSON.stringify(movedWater.wet), oldWater);
  assert.deepEqual(movedWater.groups, movedBuilding.groups);
});


test("a solid choice in a single zoom range masks the SVG main stroke and retains the secondary stroke", () => {
  const style = {
    pattern: "dashed",
    linePattern: { svg: "<svg/>" },
    secondaryPattern: "dashed",
  };
  editStyleProperty(style, [], ["pattern"], "solid");
  assert.equal(style.pattern, "solid");
  assert.equal(style.linePattern.svg, "");
  assert.equal(style.secondaryPattern, "dashed");
});
