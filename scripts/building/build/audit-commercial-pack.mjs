import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeBlockPack, decodeBlockPack } from "../../../src/building/src/binary-pack.mjs";
import { traditionalCommercialEvidence, traditionalCommercialThresholds } from "../../../src/building/src/global-style-classifier.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/building");
const arg = (name, fallback) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const input = path.resolve(arg("input", path.join(root, "data/global-commercial/templates-v1.ogb.br")));
const output = path.resolve(arg("output", input));
const auditDir = path.resolve(arg("audit-dir", path.join(root, "../../../OFMP-archive-2026-11-06/deprecated/experiments/building_generater-workbench/realness-20261025/commercial-cleanup")));
const bytes = await fs.readFile(input);
const pack = decodeBlockPack(bytes);
if (pack.styleFamily !== "global-commercial") throw new Error("Expected a traditional-commercial pack");
const areaOf = b => Math.abs(b.ring_dm.slice(1).reduce((sum, p, i) => sum + b.ring_dm[i][0] * p[1] - p[0] * b.ring_dm[i][1], 0)) / 200;
const rejected = [];
const templates = pack.templates.filter((t, originalIndex) => {
  const parcelArea=areaOf({ring_dm:t.ring_dm});
  const evidence=traditionalCommercialEvidence(t.buildings,areaOf,parcelArea);
  if (evidence.accepted) return true;
  rejected.push({ originalIndex, ...evidence, buildingCount: t.buildings.length });
  return false;
});
// Decoded frontage coordinates are already anchored at zero. Reconstruct the
// encoder's endpoint fields without changing any relative footprint geometry.
const frontageSegments = pack.frontageSegments
  .filter(t => traditionalCommercialEvidence(t.buildings, areaOf, t.buildings.reduce((sum,b)=>sum+areaOf(b),0)).accepted)
  .map(t => ({ ...t, start_dm: [0, 0], end_dm: t.endDelta_dm,
    ...(t.roadKind === "highway" ? { highway: t.roadType } : t.roadKind === "service" ? { service: t.roadType } : {}) }));
const encoded = encodeBlockPack({ ...pack, templates, frontageSegments });
const verified = decodeBlockPack(encoded.compressed);
if (JSON.stringify(verified.templates) !== JSON.stringify(templates)) throw new Error("Pack round trip changed source geometry or tags");
await fs.mkdir(auditDir, { recursive: true });
await fs.writeFile(path.join(auditDir, "templates-before.ogb.br"), bytes, { flag: "wx" });
const report = { thresholds: traditionalCommercialThresholds, highRiseDefinition: "building:levels >=8 or height >=28m; footprint-area share", before: pack.templates.length, retained: templates.length, rejected: rejected.length, frontageBefore: pack.frontageSegments.length, frontageRetained: frontageSegments.length, bytes: encoded.compressed.length, records: rejected };
await fs.writeFile(path.join(auditDir, "audit.json"), JSON.stringify(report, null, 2));
await fs.writeFile(output, encoded.compressed);
if (output === input) {
  const manifestPath = path.join(root, "manifest.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  Object.assign(manifest.styles[pack.styleFamily], { templateCount: templates.length, templateBuildings: templates.reduce((n, t) => n + t.buildings.length, 0), binaryBytes: encoded.compressed.length,
    sourceStatus: `${templates.length} complete traditional-commercial templates; each face has coverage >=35%, explicit traditional-commercial footprint share >=50%, incompatible footprint share <=25%, and explicitly high-rise footprint <=25% (8 levels or 28m). Unknown-use buildings are retained only alongside a verified commercial majority.` });
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}
console.log(JSON.stringify({ ...report, records: undefined }, null, 2));
