import fs from "node:fs";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import { validateProject } from "../../src/editor/model/model.js";
import { applyRoadProfile } from "../../src/smart-roads/model/profile.js";
import { smartMemberParts } from "../../src/smart-roads/model/smart-member.js";
const source = JSON.parse(
    fs.readFileSync("C:/Users/18169/Downloads/玭城.ofmp", "utf8"),
  ),
  ids = source.features
    .filter((f) => f.extensions?.smartRoad?.enabled)
    .map((f) => f.id),
  results = [];
for (const id of ids) {
  try {
    const p = validateProject(structuredClone(source)),
      f = p.features.find((f) => f.id === id),
      family = new Set([
        id,
        ...p.features
          .filter((g) => smartMemberParts(g).some((part) => part.parent === id))
          .map((g) => g.id),
      ]),
      unrelated = new Map(
        p.features
          .filter((g) => !family.has(g.id))
          .flatMap((g) =>
            (g.nodes || []).map((n) => [n, structuredClone(p.nodes[n])]),
          ),
      );
    const old = structuredClone(f.extensions.smartRoad);
    applyRoadProfile(p, f, {
      ...old,
      forwardWidth: Number(old.forwardWidth || 10) + 0.7,
      backwardWidth: Number(old.backwardWidth || 10) + 0.7,
    });
    for (const [n, q] of unrelated)
      assert.deepEqual(p.nodes[n], q, "unrelated coordinates changed " + n);
    applyRoadProfile(p, f, old);
    for (const [n, q] of unrelated)
      assert.deepEqual(
        p.nodes[n],
        q,
        "round trip moved foreign coordinate " + n,
      );
    for (const g of p.features)
      for (const n of g.nodes || [])
        assert.ok(p.nodes[n] && Number.isFinite(p.nodes[n].x), "dangling " + n);
    results.push({ id, name: f.name, pass: true });
  } catch (e) {
    results.push({ id, pass: false, error: e.stack });
  }
}
fs.mkdirSync(".desktop-test/smart-style-2026-10-28", { recursive: true });
fs.writeFileSync(
  ".desktop-test/smart-style-2026-10-28/real-save-smart-audit.json",
  JSON.stringify(
    {
      objects: source.features.length,
      nodes: Object.keys(source.nodes).length,
      results,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    smartRoads: ids.length,
    pass: results.filter((r) => r.pass).length,
    fail: results.filter((r) => !r.pass).length,
  }),
);
if (results.some((r) => !r.pass)) process.exitCode = 1;
