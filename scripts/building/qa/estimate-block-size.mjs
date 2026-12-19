import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { decodeBlockPack, encodeBlockPack } from "../../../src/building/src/binary-pack.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/building");
const packs = [
  ["japan", "process/qa/build/japan/templates-v1.json.gz"],
  ["europe", "process/qa/build/europe/templates-v1.json.gz"],
  ["north-america", "process/qa/build/north-america/templates-v1.json.gz"],
  ["china", "process/qa/build/china/templates-v1.json.gz"],
];

function quantile(values, fraction) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}

function closeRing(ring) {
  return ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1];
}

function equalsRelativeRing(source, decoded, anchor) {
  return source.length === decoded.length && source.every(([x, y], index) =>
    x - anchor[0] === decoded[index][0] && y - anchor[1] === decoded[index][1]);
}

function packedTags(tags) {
  const keys = [
    "building", "building:levels", "building:min_level", "building:use", "height", "min_height",
    "roof:shape", "roof:levels", "roof:height", "roof:material", "roof:colour", "roof:color",
    "building:material", "building:colour", "building:color",
  ];
  const result = Object.fromEntries(keys.filter((key) => typeof tags?.[key] === "string" && tags[key].length).map((key) => [key, tags[key]]));
  if (!result.building) result.building = "yes";
  return JSON.stringify(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

const results = [];
for (const [style, relativePath] of packs) {
  const compressedJson = await fs.readFile(path.join(root, relativePath));
  const text = gunzipSync(compressedJson).toString("utf8");
  const pack = JSON.parse(text);
  const encodedFull = encodeBlockPack(pack);
  const encodedCore = encodeBlockPack({ ...pack, frontageSegments: [] });
  const decoded = decodeBlockPack(encodedFull.compressed);
  const buildings = pack.templates.reduce((sum, block) => sum + block.buildings.length, 0);
  const vertices = pack.templates.reduce((sum, block) => sum + block.ring_dm.length - 1 + block.buildings.reduce((buildingSum, building) => buildingSum + building.ring_dm.length - 1, 0), 0);
  const standaloneBytes = pack.templates.map((block) => encodeBlockPack({ ...pack, templates: [block], frontageSegments: [] }).compressed.length);
  const yardCandidates = style === "north-america" ? pack.templates.filter((block) => {
    const areaSquareMeters = block.area_dm2 / 100;
    const landPerBuilding = areaSquareMeters / Math.max(1, block.buildings.length);
    return block.density <= 0.35 && block.buildings.length >= 4 && landPerBuilding >= 250;
  }).length : undefined;
  if (decoded.templates.length !== pack.templates.length || decoded.frontageSegments.length !== (pack.frontageSegments ?? []).length) {
    throw new Error(`${style}: binary round trip changed block/frontage counts`);
  }
  const blockGeometryMatches = decoded.templates.every((block, index) => {
    const source = pack.templates[index];
    const anchor = source.ring_dm[0];
    return closeRing(block.ring_dm)
      && equalsRelativeRing(source.ring_dm, block.ring_dm, anchor)
      && block.buildings.length === source.buildings.length
      && block.buildings.every((building, buildingIndex) => {
        const sourceBuilding = source.buildings[buildingIndex];
        return closeRing(building.ring_dm)
          && equalsRelativeRing(sourceBuilding.ring_dm, building.ring_dm, anchor)
          && packedTags(sourceBuilding.tags) === JSON.stringify(Object.entries(building.tags).sort(([a], [b]) => a.localeCompare(b)));
      });
  });
  const frontageGeometryMatches = decoded.frontageSegments.every((frontage, index) => {
    const source = pack.frontageSegments[index];
    const [startX, startY] = source.start_dm;
    const [endX, endY] = source.end_dm;
    return frontage.endDelta_dm[0] === endX - startX
      && frontage.endDelta_dm[1] === endY - startY
      && frontage.buildings.length === source.buildings.length
      && frontage.buildings.every((building, buildingIndex) => {
        const sourceBuilding = source.buildings[buildingIndex];
        return closeRing(building.ring_dm)
          && equalsRelativeRing(sourceBuilding.ring_dm, building.ring_dm, source.start_dm)
          && packedTags(sourceBuilding.tags) === JSON.stringify(Object.entries(building.tags).sort(([a], [b]) => a.localeCompare(b)));
      });
  });
  if (!blockGeometryMatches || !frontageGeometryMatches) throw new Error(`${style}: binary round trip changed a coordinate, visual tag, or ring`);

  results.push({
    style,
    eligibleBlocks: pack.templates.length,
    buildings,
    northAmericanYardCandidates: yardCandidates,
    meanBuildingsPerBlock: Number((buildings / pack.templates.length).toFixed(1)),
    meanVerticesPerBlock: Number((vertices / pack.templates.length).toFixed(1)),
    sourceJsonGzipBytes: compressedJson.length,
    sourceJsonGzipBytesPerBlock: Math.round(compressedJson.length / pack.templates.length),
    binaryCoreBrotliBytes: encodedCore.compressed.length,
    binaryCoreBytesPerBlock: Math.round(encodedCore.compressed.length / pack.templates.length),
    binaryFullBrotliBytes: encodedFull.compressed.length,
    binaryFullBytesPerBlock: Math.round(encodedFull.compressed.length / pack.templates.length),
    binaryFullRawBytes: encodedFull.raw.length,
    frontageSamples: encodedFull.frontageCount,
    standaloneBlockBrotliBytes: {
      p10: quantile(standaloneBytes, 0.1),
      median: quantile(standaloneBytes, 0.5),
      p90: quantile(standaloneBytes, 0.9),
    },
    dropFromJsonPercent: Number((100 * (1 - encodedFull.compressed.length / compressedJson.length)).toFixed(1)),
  });
}

console.log(JSON.stringify({
  coordinatePrecision: "0.1 m local coordinates; no latitude/longitude in the binary pack",
  retainedFields: "block and building rings, building class plus selected geometry/roof/height tags, anonymous frontage samples",
  removedFields: "OSM IDs, area/city/district names, source bounding boxes, arbitrary non-visual tags",
  results,
}, null, 2));


