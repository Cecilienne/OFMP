import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {
  addGeneratedBuildingsToOfmpProject,
  extractRoadFaces,
  placeTemplate,
  readOfmp,
  readPack,
  summarizePlacement,
  writeOfmp,
} from "../../../../src/building/src/ofmp-generator.mjs";
import { polygonCentroid } from "../../../../src/building/src/geometry.mjs";

const argument = (name, fallback) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const parseCrop = (value) => {
  const numbers = String(value).split(",").map(Number);
  if (numbers.length !== 4 || !numbers.every(Number.isFinite)) throw new Error("--crop must be minX,minY,maxX,maxY");
  return { minX: numbers[0], minY: numbers[1], maxX: numbers[2], maxY: numbers[3] };
};

const inputPath = path.resolve(argument("project", path.resolve(process.cwd(), "../../.tmp-user-pinchen.ofmp")));
const style = argument("style", "japan");
const crop = parseCrop(argument("crop", "13800,10000,15400,11600"));
const minArea = Number(argument("min-area", "2500"));
const maxArea = Number(argument("max-area", "8000"));
const faceIndex = Number(argument("face-index", "0"));
const randomValue = process.argv.find((arg) => arg.startsWith("--random="))?.slice("--random=".length);
const packPath = path.resolve(argument("pack", path.resolve(process.cwd(), `data/${style}/templates-v1.ogb.br`)));
const outputPath = path.resolve(argument("output", path.resolve(process.cwd(), `process/qa/ofmp-regression/real-face-${style}.ofmp`)));
const reportPath = path.resolve(argument("report", path.resolve(process.cwd(), `process/qa/ofmp-regression/real-face-${style}.json`)));

const project = await readOfmp(inputPath);
const pack = await readPack(packPath);
const extracted = extractRoadFaces(project, { crop, minArea, maxArea, minWidth: 8, maxWidth: 500 });
const candidates = extracted.faces
  .filter((face) => ["edge-offset", "road-surface-difference"].includes(face.insetMode) && face.aspect <= 4 && face.areaM2 >= minArea && face.areaM2 <= maxArea)
  .sort((a, b) => a.areaM2 - b.areaM2);
if (!candidates.length) throw new Error("No convex edge-offset road face passed the real-face filters");
if (!Number.isInteger(faceIndex) || faceIndex < 0 || faceIndex >= candidates.length) throw new Error(`--face-index must be between 0 and ${candidates.length - 1}`);

const face = candidates[faceIndex];
const boundaryRoads = face.ring.slice(0, -1).map((point, index) => ({
  id: `face-edge-${index}`,
  widthM: Number(face.widths[index]) || 5,
  points: [point, face.ring[index + 1]],
}));
// The target ring has already been inset by half of each boundary road width
// plus the requested inner setback. Passing those same centerlines as
// collision roads a second time rejects legitimate source footprints near the
// edge and can translate the whole source block to one side. Internal lanes
// must still be supplied here when present. The face extractor now retains
// those lanes, including inferred cul-de-sacs, so this regression cannot
// silently validate a building layout against an empty road list.
const roads = face.innerRoads ?? [];
const placementOptions = { roads, roadClearance: 0 };
if (randomValue != null) {
  const value = Number(randomValue);
  if (!Number.isFinite(value) || value < 0 || value >= 1) throw new Error("--random must be a number in [0,1)");
  placementOptions.random = () => value;
}
const placed = placeTemplate(pack, face.buildableRing, placementOptions);
const output = addGeneratedBuildingsToOfmpProject(project, { ...placed, targetRing: face.buildableRing }, {
  name: `OFMP geometry regression real road face test · ${style}`,
  includeTarget: true,
  includeBoundaryRoads: true,
  boundaryRing: face.ring,
  boundaryWidths: face.widths,
  boundaryCategory: "street",
});
output.extensions = {
  ...(output.extensions ?? {}),
  buildingGenerator: {
    runtime: "ofmp-regression-v1",
    sourceProject: path.basename(inputPath),
    style,
    target: "saved-road-face",
    crop,
    faceIndex,
    candidateCount: candidates.length,
    insetMode: face.insetMode,
    centerlineAreaM2: face.centerlineAreaM2,
    buildableAreaM2: face.areaM2,
    edgeWidthsM: face.widths,
  },
};
await writeOfmp(outputPath, output);

const center = polygonCentroid(face.buildableRing);
const summary = {
  inputPath,
  outputPath,
  packPath,
  crop,
  candidateCount: candidates.length,
  faceIndex,
  face: {
    center,
    insetMode: face.insetMode,
    centerlineAreaM2: Number(face.centerlineAreaM2.toFixed(2)),
    buildableAreaM2: Number(face.areaM2.toFixed(2)),
    aspect: Number(face.aspect.toFixed(3)),
    edgeWidthsM: face.widths.map((value) => Number(value.toFixed(2))),
  },
  ...summarizePlacement(placed, face.buildableRing, roads, 1.5),
  extractedRoadCount: extracted.roads.length,
};
await fs.mkdir(path.dirname(reportPath), { recursive: true });
await fs.writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
console.log(JSON.stringify(summary, null, 2));







