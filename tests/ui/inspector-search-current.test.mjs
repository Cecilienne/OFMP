import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { searchObjects } from "../../src/editor/ui/object-search.js";
import {
  objectPropertyAllowed,
  resolvedStyle,
} from "../../src/editor/model/style-resolver.js";
import { DEFAULT_SETTINGS } from "../../src/editor/state/settings.js";
import { lockIcon, eyeIcon } from "../../src/editor/ui/icons.js";
test("object search ranks category order and smart sources ahead of same-layer children", () => {
  const p = createProject();
  for (const [id, category, extensions] of [
    ["small", "street", {}],
    ["derived", "primary", { smartPart: { parent: "source" } }],
    ["source", "primary", { smartRoad: { enabled: true } }],
  ])
    addFeature(
      p,
      category,
      [
        { x: 1, y: 1 },
        { x: 50, y: 1 },
      ],
      { id, name: "测试", extensions },
    );
  assert.deepEqual(
    searchObjects(p, "测试").map((f) => f.id),
    ["source", "derived", "small"],
  );
  assert.equal(searchObjects(p, "").length, 0);
});
test("endpoint settings remain individually editable under locked layer paint", () => {
  const p = createProject(),
    f = addFeature(
      p,
      "primary",
      [
        { x: 1, y: 1 },
        { x: 5, y: 5 },
      ],
      { style: { startCap: "square", endCap: "butt" } },
    );
  p.extensions.stylePolicies.primary.allowStyle = false;
  assert.ok(objectPropertyAllowed(p, f, "startCap"));
  assert.equal(resolvedStyle(p, f).startCap, "square");
  assert.equal(resolvedStyle(p, f).endCap, "butt");
});
test("icons distinguish both states and search pagination has a persisted default", () => {
  assert.notEqual(lockIcon(true), lockIcon(false));
  assert.notEqual(eyeIcon(true), eyeIcon(false));
  assert.equal(DEFAULT_SETTINGS.objectSearchRows, 8);
});
