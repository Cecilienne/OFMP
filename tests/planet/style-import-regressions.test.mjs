import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import {
  createProject,
  addFeature,
  validateProject,
} from "../../src/editor/model/model.js";
import { createPlanet } from "../../src/planet/project.js";
import { importMap } from "../../src/planet/transfer.js";
import {
  resolvedStyle,
  resolvedTextStyle,
} from "../../src/editor/model/style-resolver.js";
import {
  referenceOpacity,
  referenceVisible,
  referenceLocked,
} from "../../src/editor/model/reference-layer.js";
import {
  applyStyleBundle,
  builtInStylePreset,
} from "../../src/editor/model/style-io.js";
import { HistoryCodec } from "../../src/editor/state/history-codec.js";
import { restoreStyleContext } from "../../src/editor/model/style-context.js";
import { PlanetVectorClient } from "../../src/planet/vector-client.js";
import { minimumZoom } from "../../src/editor/state/settings.js";
import { category } from "../../src/editor/model/model.js";
import {
  archivePlanetEdits,
  planetWindow,
  referenceMaterialization,
  replacePlanetArea,
} from "../../src/planet/atlas.js";

test("reopening local patches inherits the basemap family opacity and controls", () => {
  const p = createPlanet(),
    x = p.extent.width / 2,
    y = p.extent.height / 2;
  p.references = [
    {
      id: "svg",
      kind: "vector",
      data: "source",
      x: x - 1000,
      y: y - 1000,
      width: 2000,
      height: 2000,
      opacity: 1,
    },
    {
      id: "patch",
      sourceReferenceId: "svg",
      kind: "vector",
      data: "patch",
      x: x - 50,
      y: y - 50,
      width: 100,
      height: 100,
      opacity: 1,
    },
  ];
  p.extensions.layers = {
    opacity: { "group:图片": 0.6, "reference:svg": 0.5 },
    locked: ["reference:svg"],
    hidden: [],
    viewOnly: "reference:svg",
  };
  const original = structuredClone(p.extensions.layers);
  archivePlanetEdits(p);
  const local = planetWindow(
    p,
    { x: x - 100, y: y - 100, w: 200, h: 200 },
    { local: true, detached: true },
  );
  for (const r of local.references) {
    assert.equal(referenceOpacity(local, r), 0.3);
    assert.equal(referenceLocked(local, r), true);
    assert.equal(referenceVisible(local, r), true);
  }
  local.extensions.layers.opacity["reference:patch"] = 0.25;
  assert.deepEqual(
    p.extensions.layers,
    original,
    "working layer state mutated the outer planet",
  );
});

test("local SVG editing includes every subpath of the same source element", () => {
  const p = createPlanet(),
    x = p.extent.width / 2,
    y = p.extent.height / 2;
  for (const [id, dx, key] of [
    ["inside", 0, "compound"],
    ["outside", 10000, "compound"],
    ["unrelated", 20000, "other"],
  ])
    addFeature(
      p,
      "svg_path",
      [
        { x: x + dx, y },
        { x: x + dx + 10, y: y + 10 },
      ],
      { id, extensions: { svgSource: { refId: "svg", key } } },
    );
  archivePlanetEdits(p);
  const local = planetWindow(
    p,
    { x: x - 100, y: y - 100, w: 200, h: 200 },
    { local: true, detached: true },
  );
  assert.deepEqual(local.features.map((f) => f.id).sort(), [
    "inside",
    "outside",
  ]);
  assert.ok(
    local.features.every((f) => f.nodes.every((id) => local.nodes[id])),
  );
  const display = planetWindow(
    p,
    { x: x - 100, y: y - 100, w: 200, h: 200 },
    { includeReferences: false },
  );
  assert.deepEqual(
    display.features.map((f) => f.id),
    ["inside"],
    "display windows must keep spatial culling",
  );
});

test("editing an embedded SVG image retains its canonical vector ownership after writeback", () => {
  const p = createPlanet(),
    x = p.extent.width / 2,
    y = p.extent.height / 2;
  p.references = [
    {
      id: "svg",
      kind: "vector",
      data: "original vector",
      x: x - 1000,
      y: y - 1000,
      width: 2000,
      height: 2000,
      opacity: 1,
    },
    {
      id: "child",
      kind: "image",
      sourceSvgId: "svg",
      data: "original embedded image",
      x: x - 1000,
      y: y - 1000,
      width: 2000,
      height: 2000,
      opacity: 1,
    },
  ];
  archivePlanetEdits(p);
  const box = { x: x - 100, y: y - 100, w: 200, h: 200 },
    old = planetWindow(p, box),
    local = planetWindow(p, box, { local: true, detached: true });
  local.extensions = structuredClone(local.extensions);
  const baselines = {};
  for (const r of local.references) {
    Object.assign(r, {
      data: "materialized " + r.id,
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    delete r.projectionMesh;
    baselines[r.id] = referenceMaterialization(r);
  }
  local.extensions.planetOrigin = {
    editMode: "full-geometry",
    materializedReferenceIds: local.references.map((r) => r.id),
    referenceMaterializations: baselines,
  };
  local.references.find((r) => r.id === "child").x += 10;
  replacePlanetArea(p, local, box, old);
  const patch = Object.values(p.extensions.planetAtlas.references).find(
    (r) => r.kind === "image" && r.id !== "child",
  );
  assert.equal(
    patch.sourceSvgId,
    "svg",
    "the patch retained a temporary import UUID",
  );
});

for (const preset of ["osm", "gray", "dark"])
  test(
    "style icon sizes survive a planet workspace round trip: " + preset,
    () => {
      const p = createPlanet();
      applyStyleBundle(p, builtInStylePreset(p, preset), { replace: true });
      const restored = validateProject(structuredClone(p));
      for (const id of Object.keys(p.styles))
        for (const z of [10, 12, 13, 14, 15, 16, 17, 18, 19]) {
          const f = { category: id, geometry: "point", style: {} };
          const before = resolvedStyle(p, f, z),
            after = resolvedStyle(restored, f, z);
          for (const key of [
            "iconSvg",
            "iconSizePx",
            "iconVisible",
            "iconSimplifyZoom",
            "iconSimplifyShape",
          ])
            assert.deepEqual(
              after[key],
              before[key],
              id + " z" + z + " " + key,
            );
          assert.deepEqual(
            resolvedTextStyle(restored, f, z),
            resolvedTextStyle(p, f, z),
            id + " z" + z + " text",
          );
          assert.equal(
            minimumZoom(category(id, p), restored),
            minimumZoom(category(id, p), p),
            id + " start zoom",
          );
        }
    },
  );

test("undo/workspace snapshots preserve the same layer paint precedence", () => {
  const p = createPlanet(),
    history = new HistoryCodec();
  applyStyleBundle(p, builtInStylePreset(p, "gray"), { replace: true });
  p.styles.metro_station.iconSizePx = 27;
  const f = { category: "metro_station", geometry: "point", style: {} };
  const restored = history.restore(history.capture(p));
  assert.deepEqual(resolvedStyle(restored, f, 14), resolvedStyle(p, f, 14));
  assert.ok(
    !Object.keys(restored.extensions).some((key) => key.startsWith("__ofmp")),
  );
  history.reset();
  assert.deepEqual(
    resolvedStyle(history.restore(history.capture(p)), f, 14),
    resolvedStyle(p, f, 14),
  );
});

test("worker updates preserve the same style context as the main renderer", async () => {
  const original = globalThis.Worker;
  class Worker {
    constructor() {
      queueMicrotask(() => this.onmessage({ data: { boot: true } }));
    }
    postMessage(data) {
      this.packet = structuredClone(data);
      queueMicrotask(() =>
        this.onmessage({ data: { id: data.id, ready: true } }),
      );
    }
    terminate() {}
  }
  globalThis.Worker = Worker;
  const client = new PlanetVectorClient();
  try {
    const p = createPlanet();
    applyStyleBundle(p, builtInStylePreset(p, "gray"), { replace: true });
    p.styles.metro_station.iconSizePx = 27;
    for (const update of ["import", "writeback", "undo"]) {
      await client.sync(p, update);
      const packet = client.worker.packet;
      restoreStyleContext(packet.project, packet.styleContext);
      const f = { category: "metro_station", geometry: "point", style: {} };
      assert.deepEqual(
        resolvedStyle(packet.project, f, 14),
        resolvedStyle(p, f, 14),
        update,
      );
    }
  } finally {
    client.dispose();
    globalThis.Worker = original;
  }
});

test("creating a planet retains the preset zoom rules for every layer", () => {
  const flat = createProject(),
    planet = createPlanet();
  assert.deepEqual(
    planet.extensions.display.styleRanges,
    flat.extensions.display.styleRanges,
  );
  for (const id of Object.keys(flat.styles))
    for (const zoom of [10, 12, 14, 15, 16, 18]) {
      const feature = { category: id, geometry: "point", style: {} };
      assert.deepEqual(
        resolvedStyle(planet, feature, zoom),
        resolvedStyle(flat, feature, zoom),
        id + " z" + zoom,
      );
    }
});

test("planet import keeps original pixels and remaps image opacity and SVG ownership", () => {
  const source = createProject(),
    target = createPlanet();
  source.references = [
    {
      id: "svg",
      kind: "vector",
      data: "original SVG bytes",
      svgMarkup: "original markup",
      x: 10,
      y: 20,
      width: 200,
      height: 100,
      opacity: 1,
    },
    {
      id: "image",
      kind: "image",
      sourceSvgId: "svg",
      data: "original image bytes",
      x: 10,
      y: 20,
      width: 200,
      height: 100,
      opacity: 0.8,
    },
  ];
  source.extensions.layers = {
    opacity: {
      "reference:image": 0.5,
      "group:图片": 0.6,
      "reference:svg": 0.7,
    },
    hidden: [],
    locked: ["reference:image"],
  };
  const f = addFeature(source, "svg_path", [
    { x: 0, y: 0 },
    { x: 100, y: 100 },
  ]);
  f.extensions.svgSource = { refId: "svg", key: "path" };
  const maps = importMap(
    target,
    source,
    { x: 1000, y: 2000, w: 400, h: 200, scale: 2 },
    false,
  );
  const image = target.references.find(
    (r) => r.id === maps.refIds.get("image"),
  );
  assert.equal(
    image.data,
    source.references[1].data,
    "do not bake opacity into pixels",
  );
  assert.equal(
    image.opacity,
    source.references[1].opacity,
    "retain reference opacity as authored",
  );
  const importedOpacity =
    (image.opacity ?? 1) *
    (target.extensions.layers?.opacity?.["reference:" + image.id] ?? 1);
  assert.ok(
    Math.abs(importedOpacity - referenceOpacity(source, source.references[1])) <
      1e-9,
    "lost image layer opacity",
  );
  assert.equal(image.sourceSvgId, maps.refIds.get("svg"));
  assert.equal(
    target.features[0].extensions.svgSource.refId,
    maps.refIds.get("svg"),
  );
  assert.ok(target.extensions.layers.locked.includes("reference:" + image.id));
});
