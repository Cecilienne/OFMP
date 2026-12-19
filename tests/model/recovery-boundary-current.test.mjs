import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from "../../src/editor/model/model.js";
import {
  disconnectLineAt,
  splitLineAt,
  mergeLines,
} from "../../src/editor/geometry/geometry.js";
import { connectPaths } from "../../src/editor/geometry/connect-paths.js";
import {
  maintainAdministrativeBoundaries,
  primeAdministrativeTopology,
  setAdminRelation,
  adminBoundaries,
  administrativeProblems,
} from "../../src/editor/model/administrative-boundaries.js";
import * as layers from "../../src/editor/model/project-layers.js";
import * as admin from "../../src/editor/model/administrative-boundaries.js";
import {
  waterDragDependencies,
  waterSurfaceLayout,
  containsWaterSurface,
} from "../../src/editor/geometry/water-surfaces.js";
import { drawing } from "../../src/editor/render/render.js";
import {
  guideGeometryKey,
  mergeRecoveredGuides,
  inferTranslation,
} from "../../scripts/audit/recover-engineering-current.mjs";
const ring = (a) => a.map(([x, y]) => ({ x, y }));
test("manual administrative disconnect remains two segments after topology maintenance and reopening", () => {
  const p = createProject(),
    f = addFeature(
      p,
      "boundary_local",
      ring([
        [0, 0],
        [100, 0],
        [200, 0],
      ]),
    );
  primeAdministrativeTopology(p);
  disconnectLineAt(p, f, f.nodes[1]);
  maintainAdministrativeBoundaries(p);
  assert.equal(
    p.features.length,
    2,
    "automatic degree-two merging undid the explicit split",
  );
  const reopened = JSON.parse(JSON.stringify(p));
  maintainAdministrativeBoundaries(reopened);
  assert.equal(reopened.features.length, 2);
});
test("explicit administrative node splitting also survives maintenance, and rejoining clears the internal seam", () => {
  for (const join of ["connect", "merge"]) {
    const p = createProject(),
      f = addFeature(
        p,
        "boundary_local",
        ring([
          [0, 0],
          [100, 0],
          [200, 0],
        ]),
      );
    primeAdministrativeTopology(p);
    const other = splitLineAt(p, f, f.nodes[1]);
    maintainAdministrativeBoundaries(p);
    assert.equal(
      p.features.length,
      2,
      "the split-node entrance was immediately auto-merged",
    );
    if (join === "connect")
      connectPaths(p, f, other, f.nodes.at(-1), other.nodes[0]);
    else mergeLines(p, f, other);
    assert.deepEqual(
      f.extensions.administrativeManualEnds,
      {},
      "an internal manual seam leaked to an unrelated outer endpoint",
    );
  }
});
test("water drag dependencies include islands and nested lakes for moving either land or water", () => {
  const p = createProject(),
    w = addFeature(
      p,
      "water",
      ring([
        [0, 0],
        [300, 0],
        [300, 300],
        [0, 300],
      ]),
    ),
    i = addFeature(
      p,
      "island",
      ring([
        [80, 80],
        [200, 80],
        [200, 200],
        [80, 200],
      ]),
    ),
    lake = addFeature(
      p,
      "water",
      ring([
        [100, 100],
        [150, 100],
        [150, 150],
        [100, 150],
      ]),
    );
  for (const f of [w, i, lake]) {
    const deps = waterDragDependencies(p, [f]);
    const mini = { ...p, features: [...new Set([f, ...deps])] };
    const layout = waterSurfaceLayout(mini);
    assert.ok(deps.includes(i), "moving water lost its island dependency");
    assert.equal(containsWaterSurface(layout, w, { x: 90, y: 90 }), false);
    assert.equal(containsWaterSurface(layout, lake, { x: 120, y: 120 }), true);
  }
});
test("deleting a saved custom layer preserves all objects and their effective appearance", () => {
  assert.equal(typeof layers.deleteProjectLayer, "function");
  for (const type of [
    "custom_point",
    "custom_line",
    "custom_polygon",
    "custom_text",
  ]) {
    const p = createProject(),
      pts =
        type === "custom_line"
          ? ring([
              [0, 0],
              [40, 10],
            ])
          : type === "custom_polygon"
            ? ring([
                [0, 0],
                [40, 0],
                [40, 40],
                [0, 40],
              ])
            : ring([[20, 20]]),
      f = addFeature(p, type, pts, {
        name: "kept",
        style: {
          color: "#aa2277",
          paintClass: "road",
          label: { color: "#eeeeee" },
        },
      });
    if (type === "custom_polygon")
      f.extensions.circle = { center: { x: 20, y: 20 }, radius: 20 };
    const { layer } = layers.saveObjectAsLayer(p, f, {
      group: "设施",
      name: "saved",
    });
    layers.deleteProjectLayer(p, layer.id);
    assert.equal(p.features.length, 1);
    assert.equal(f.category, type);
    assert.equal(f.name, "kept");
    assert.equal(f.style.color, "#aa2277");
    assert.equal(f.style.paintClass, f.geometry === "point" ? "road" : "entity");
    assert.equal(p.extensions.customLayers.length, 0);
    assert.equal(p.styles[layer.id], undefined);
  }
});
test("administrative faces add adjacent space by cancelling shared interior edges, then subtract it", () => {
  assert.equal(typeof admin.administrativeFaceAt, "function");
  assert.equal(typeof admin.toggleAdministrativeFace, "function");
  const p = createProject(),
    place = addFeature(p, "label_suburb", ring([[50, 50]]), { name: "区" }),
    edge = (a, b) => addFeature(p, "boundary_local", ring([a, b]));
  const a = edge([0, 0], [100, 0]),
    b = edge([100, 0], [100, 100]),
    c = edge([100, 100], [0, 100]),
    d = edge([0, 100], [0, 0]);
  const e = edge([100, 0], [200, 0]),
    f = edge([200, 0], [200, 100]),
    g = edge([200, 100], [100, 100]);
  for (const x of [a, b, c, d]) setAdminRelation(p, place, x, true);
  const face = admin.administrativeFaceAt(p, place, { x: 150, y: 50 });
  assert.ok(face);
  assert.equal(face.related, false);
  const preview = admin.toggleAdministrativeFace(p, place, face, {
    preview: true,
  });
  assert.ok(preview.add.includes(e.id));
  assert.ok(preview.remove.includes(b.id));
  admin.toggleAdministrativeFace(p, place, face);
  assert.equal(adminBoundaries(p, place).length, 6);
  assert.equal(
    admin.administrativeFaceAt(p, place, { x: 150, y: 50 }).related,
    true,
  );
  assert.deepEqual(administrativeProblems(p, place), []);
  admin.toggleAdministrativeFace(
    p,
    place,
    admin.administrativeFaceAt(p, place, { x: 150, y: 50 }),
  );
  assert.deepEqual(
    new Set(adminBoundaries(p, place).map((x) => x.id)),
    new Set([a, b, c, d].map((x) => x.id)),
  );
});
test("ground fusion masks use the actual butt endpoint and never an unconditional round cap", () => {
  const p = createProject();
  p.extent = { width: 400, height: 300 };
  addFeature(
    p,
    "street",
    ring([
      [20, 150],
      [380, 150],
    ]),
    { level: 0, style: { widthM: 12 } },
  );
  addFeature(
    p,
    "building",
    ring([
      [150, 80],
      [250, 80],
      [250, 220],
      [150, 220],
    ]),
    { level: 1 },
  );
  const branch = addFeature(
    p,
    "street",
    ring([
      [200, 30],
      [200, 150],
    ]),
    { level: 2, style: { widthM: 8 } },
  );
  const svg = drawing(p, { scale: 1, labels: false });
  const mask = svg.match(
    new RegExp(
      '<(?:g|path) data-ground-mask="' + branch.id + '"[^]*?(?:</g>|/>)',
    ),
  )?.[0];
  assert.ok(mask);
  assert.doesNotMatch(
    mask,
    /stroke-linecap="round"/,
    "round footprint erases the through-road edge beyond a suppressed branch end",
  );
  assert.doesNotMatch(
    mask,
    /<circle cx="200" cy="150"/,
    "a joined end must not reintroduce a terminal disk through layer paint policy",
  );
});
test("recovery deduplicates translated geometry and remaps dependent curve supports", () => {
  const p = createProject();
  p.extensions.engineeringGuides = {
    road: [
      { id: "live", type: "line", a: { x: 10, y: 10 }, b: { x: 30, y: 10 } },
    ],
    rail: [],
  };
  const old = {
    id: "old",
    type: "line",
    a: { x: 0, y: 0 },
    b: { x: 20, y: 0 },
  };
  const curve = {
    id: "curve",
    type: "spiral",
    from: "old",
    points: [
      { x: 20, y: 0 },
      { x: 25, y: 5 },
    ],
  };
  const report = mergeRecoveredGuides(p, [
    { time: 10, transform: { x: 10, y: 10 }, guides: { road: [old, curve] } },
  ]);
  assert.equal(report.added.road, 1);
  assert.equal(report.duplicates.road, 1);
  assert.equal(p.extensions.engineeringGuides.road[1].from, "live");
  assert.deepEqual(p.extensions.engineeringGuides.road[1].points, [
    { x: 30, y: 10 },
    { x: 35, y: 15 },
  ]);
  assert.equal(
    guideGeometryKey(old),
    guideGeometryKey({ ...old, a: old.b, b: old.a }),
  );
});
