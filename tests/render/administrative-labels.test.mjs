import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ||= webcrypto;
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { setAdminRelation } from "../../src/editor/model/administrative-boundaries.js";
import { stylePreset } from "../../src/editor/model/style-resource.js";
import {
  applyStyleBundle,
  styleBundle,
  validateStyleBundle,
} from "../../src/editor/model/style-io.js";
import { labelLayout } from "../../src/editor/render/tiles.js";
import { drawing } from "../../src/editor/render/render.js";
import {
  resolvedStyle,
  resolvedTextStyle,
} from "../../src/editor/model/style-resolver.js";
import { applyLayerStyleEdit } from "../../src/editor/model/layer-style-edit.js";

test("legacy disabled boundary-name placeholders upgrade on first relationship, while an explicit opt-out survives", () => {
  const p = createProject(),
    edge = addFeature(p, "boundary_state", [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
    ]),
    place = addFeature(p, "label_state", [{ x: 200, y: 100 }], {
      name: "新关联地名",
    });
  p.styles.boundary_state.label = { opacity: 0, minZoom: 0 };
  for (const range of p.extensions.display.styleRanges.boundary_state)
    range.style.label = { opacity: 0, minZoom: 0 };
  setAdminRelation(p, place, edge, true);
  assert.equal(p.styles.boundary_state.label.boundaryNames, true);
  assert.notEqual(p.styles.boundary_state.label.opacity, 0);
  assert.ok(labelLayout(p, [edge], 2 ** 15 / 156543.033928).length);
  p.styles.boundary_state.label.boundaryNames = false;
  for (const range of p.extensions.display.styleRanges.boundary_state)
    range.style.label.boundaryNames = false;
  setAdminRelation(p, place, edge, true);
  assert.equal(labelLayout(p, [edge], 2 ** 15 / 156543.033928).length, 0);
});

for (const preset of ["osm", "gray", "dark"])
  test(`${preset}: unnamed shared boundary renders two side names through the normal label pipeline`, () => {
    const p = createProject();
    applyStyleBundle(p, stylePreset(preset), { replace: true });
    const edge = addFeature(p, "boundary_state", [
      { x: 0, y: 400 },
      { x: 3000, y: 400 },
    ]);
    const a = addFeature(p, "label_state", [{ x: 800, y: 200 }], {
        name: "甲省",
      }),
      b = addFeature(p, "label_state", [{ x: 800, y: 600 }], { name: "乙省" });
    setAdminRelation(p, a, edge, true);
    setAdminRelation(p, b, edge, true);
    const s = 2 ** 15 / 156543.033928;
    const marks = labelLayout(p, [edge], s);
    assert.deepEqual(
      new Set(marks.map((m) => m.name)),
      new Set(["甲省", "乙省"]),
    );
    assert.ok(
      marks.every(
        (m) => m.administrativeSide === 1 || m.administrativeSide === -1,
      ),
    );
    const ys = marks.map((m) => m.points[0].y);
    assert.ok(Math.min(...ys) < 400 && Math.max(...ys) > 400);
    const stations=marks.map(m=>(m.points[0].x+m.points.at(-1).x)/2);
    assert.ok(Math.max(...stations)-Math.min(...stations)<1e-6,'the two side names form one aligned pair');
    const svg = drawing(p, { scale: s, labels: true, references: false });
    assert.match(svg, /data-admin-boundary-label=/);
    assert.equal(
      validateStyleBundle(styleBundle(p)).styles.boundary_state.label
        .boundaryNames,
      true,
    );
  });
test("administrative line text rejects invalid options during style import", () => {
  const b = stylePreset("osm");
  b.styles.boundary_state.label = { boundaryNames: "yes" };
  assert.throws(() => validateStyleBundle(b), /行政/);
});
test("a relation name update invalidates ordinary tile labels without requiring boundary geometry edits", () => {
  const p = createProject(),
    edge = addFeature(p, "boundary_state", [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
    ]),
    place = addFeature(p, "label_state", [{ x: 500, y: 100 }], {
      name: "旧名称",
    });
  setAdminRelation(p, place, edge, true);
  const s = 2 ** 15 / 156543.033928;
  assert.ok(labelLayout(p, [edge], s).some((m) => m.name === "旧名称"));
  place.name = "新名称";
  assert.ok(labelLayout(p, [edge], s).some((m) => m.name === "新名称"));
  setAdminRelation(p, place, edge, false);
  assert.equal(labelLayout(p, [edge], s).length, 0);
});
test("a real layer text edit survives missing ephemeral baselines without flattening unrelated zoom typography", () => {
  const p = createProject(),
    edge = addFeature(p, "boundary_local", [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
    ]);
  p.extensions.display = { ...p.extensions.display };
  const style = structuredClone(p.styles.boundary_local);
  style.label.boundaryNames = false;
  applyLayerStyleEdit(p, "boundary_local", {
    style,
    styleRanges: p.extensions.display.styleRanges.boundary_local,
    minZoom: 12,
    maxZoom: null,
    policies: p.extensions.stylePolicies.boundary_local,
  });
  assert.equal(resolvedTextStyle(p, edge, 18).boundaryNames, false);
  assert.deepEqual(
    p.extensions.display.styleLabelOverridesByLayer.boundary_local,
    ["boundaryNames"],
  );
});
for (const preset of ["gray", "dark"])
  test(`${preset}: administrative paint matches its label across ground/bridge/tunnel and all zoom overrides`, () => {
    const p = createProject();
    applyStyleBundle(p, stylePreset(preset), { replace: true });
    for (const id of [
      "boundary_admin1",
      "boundary_country",
      "boundary_state",
      "boundary_county",
      "boundary_local",
      "boundary_admin10",
    ]) {
      const color = p.styles[id].label.color;
      for (const z of [4, 10, 14, 18, 22])
        for (const structure of ["ground", "elevated", "tunnel"]) {
          const f = addFeature(
            p,
            id,
            [
              { x: 0, y: 0 },
              { x: 1000, y: 0 },
            ],
            { structure },
          );
          assert.equal(
            resolvedStyle(p, f, z).color,
            color,
            `${id} z${z} ${structure}`,
          );
          if (preset === "dark") {
            const paint = resolvedStyle(p, f, z);
            for (const key of ["edgeColor", "backgroundColor"])
              if (paint[key])
                assert.equal(
                  paint[key],
                  p.styles[id].label.haloColor,
                  `${id} ${key}`,
                );
          }
        }
    }
  });
