import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ||= webcrypto;
import {
  createProject,
  addFeature,
  categories,
} from "../../src/editor/model/model.js";
import {
  roadProfile,
  applyRoadProfile,
  toggleSmartRoad,
  drawingRoadProfile,
} from "../../src/smart-roads/model/profile.js";
import { settings } from "../../src/editor/state/settings.js";
import { shortcutSettingFields } from "../../src/editor/ui/project-settings.js";

test("turning smart road off uses a single main carriageway width", () => {
  const p = createProject();
  const f = addFeature(p, "motorway", [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  applyRoadProfile(p, f, {
    ...roadProfile(f),
    forwardWidth: 9,
    backwardWidth: 9,
    medianWidth: 3,
  });
  applyRoadProfile(p, f, { ...roadProfile(f), enabled: false });
  assert.equal(f.style.widthM, 9);
});
for (const drawing of [false, true])
  test(`${drawing ? "drawing defaults" : "existing object"}: repeated smart mode conversions never double or halve width`, () => {
    const p = createProject();
    p.defaults.primary = { smartRoadEnabled: false, style: { widthM: 11 } };
    const f = addFeature(p, "primary", [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ]);
    const target = drawing ? "primary" : f;
    for (let i = 0; i < 4; i++) {
      toggleSmartRoad(p, target, true);
      const profile = drawing
        ? drawingRoadProfile(p, "primary", 11)
        : roadProfile(f);
      assert.equal(profile.forwardWidth, 11);
      assert.equal(profile.backwardWidth, 11);
      toggleSmartRoad(p, target, false);
      assert.equal(
        drawing ? p.defaults.primary.style.widthM : f.style.widthM,
        11,
      );
    }
  });

test("draw and continue always share one configured shortcut", () => {
  const p = createProject();
  p.extensions.display.shortcuts = { draw: "q", continue: "tab" };
  assert.equal(settings(p).shortcuts.continue, "q");
  const fields = shortcutSettingFields(p);
  assert.equal(
    fields.some((f) => f.id === "key_continue"),
    false,
  );
  assert.equal(fields.find((f) => f.id === "key_draw").label, "绘制");
});

test("only level-specific administrative boundaries and meaningful facilities are offered", () => {
  assert.equal(
    categories.some((c) => c.id === "boundary"),
    false,
  );
  assert.equal(
    categories.some((c) => c.id === "label_poi"),
    false,
  );
  for (let level = 1; level <= 10; level++)
    assert.ok(
      categories.some(
        (c) =>
          c.osm?.boundary === "administrative" &&
          Number(c.osm.admin_level) === level,
      ),
      "admin" + level,
    );
});
