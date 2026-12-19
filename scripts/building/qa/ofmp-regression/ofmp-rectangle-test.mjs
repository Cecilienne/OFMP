import path from "node:path";
import process from "node:process";
import {
  addGeneratedBuildingsToOfmpProject,
  insetRing,
  readOfmp,
  readPack,
  rectangleRing,
  placeTemplate,
  readRoadFeatures,
  summarizePlacement,
  writeOfmp,
} from "../../../../src/building/src/ofmp-generator.mjs";
import fs from "node:fs/promises";

const argument = (name, fallback) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const inputPath = path.resolve(argument("project", path.resolve(process.cwd(), "../../.tmp-user-pinchen.ofmp")));
const style = argument("style", "japan");
const width = Number(argument("width", "120"));
const height = Number(argument("height", "80"));
const roadWidth = Number(argument("road-width", "8"));
const innerSetback = Number(argument("inner-setback", "0"));
const packPath = path.resolve(argument("pack", path.resolve(process.cwd(), `data/${style}/templates-v1.ogb.br`)));
const outputPath = path.resolve(argument("output", path.resolve(process.cwd(), `process/qa/ofmp-regression/rectangle-${style}.ofmp`)));
const reportPath = path.resolve(argument("report", path.resolve(process.cwd(), `process/qa/ofmp-regression/rectangle-${style}.json`)));

if (![width, height, roadWidth, innerSetback].every((value) => Number.isFinite(value) && value >= 0) || width <= 0 || height <= 0 || roadWidth <= 0) throw new Error("width, height and road-width must be positive; inner-setback must be non-negative");

const project = await readOfmp(inputPath);
const pack = await readPack(packPath);
const outerRing = rectangleRing(width, height);
const inset = insetRing(outerRing, [roadWidth, roadWidth, roadWidth, roadWidth], innerSetback);
const roads = [];
const placed = placeTemplate(pack, inset.ring, { roads, roadClearance: 0 });
const output = addGeneratedBuildingsToOfmpProject(project, { ...placed, targetRing: inset.ring }, {
  name: `OFMP geometry regression rectangle test · ${style}`,
  includeTarget: true,
  includeBoundaryRoads: true,
  outerRing,
  boundaryRoadWidth: roadWidth,
});
output.extensions = {
  ...(output.extensions ?? {}),
  buildingGenerator: {
    runtime: "ofmp-regression-v1",
    mode: "direct-source-template",
    split: false,
    sourceBlocks: 1,
    sourceTemplateIndex: placed.index,
    sourceProject: path.basename(inputPath),
    style,
    target: "rectangle",
    outerWidthM: width,
    outerHeightM: height,
    boundaryRoadWidthM: roadWidth,
    innerSetbackM: innerSetback,
    insetMode: inset.mode,
  },
};
await writeOfmp(outputPath, output);
const summary = {
  inputPath,
  outputPath,
  packPath,
  outerRing: { widthM: width, heightM: height },
  buildableRing: { widthM: width - roadWidth - innerSetback * 2, heightM: height - roadWidth - innerSetback * 2, mode: inset.mode },
  projectRoadsRead: readRoadFeatures(project).length,
  ...summarizePlacement(placed, inset.ring, roads, innerSetback),
};
await fs.mkdir(path.dirname(reportPath), { recursive: true });
await fs.writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
console.log(JSON.stringify(summary, null, 2));







