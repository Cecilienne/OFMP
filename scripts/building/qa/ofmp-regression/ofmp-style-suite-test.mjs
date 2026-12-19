import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {
  addGeneratedBuildingsToOfmpProject,
  insetRing,
  placeTemplate,
  readOfmp,
  readPack,
  rectangleRing,
  summarizePlacement,
  writeOfmp,
} from "../../../../src/building/src/ofmp-generator.mjs";

const cwd = path.resolve(process.cwd());
const generatorRoot = path.basename(cwd).toLowerCase() === "building_generater" ? cwd : path.resolve(cwd, "../OFMP-archive-2026-11-06/deprecated/tools-building_generater");
const argument = (name, fallback) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const projectPath = path.resolve(argument("project", path.resolve(generatorRoot, "../../.tmp-user-pinchen.ofmp")));
const outputDir = path.resolve(argument("output-dir", path.resolve(generatorRoot, "process/qa/ofmp-regression/style-suite")));
const styles = [
  ["japan", "residential"],
  ["europe", "residential"],
  ["north-america", "residential"],
  ["china", "residential"],
  ["global-mixed-residential", "residential"],
  ["global-commercial", "commercial"],
  ["global-office", "commercial"],
  ["global-industrial", "industrial"],
];

const project = await readOfmp(projectPath);
const outerRing = rectangleRing(120, 80);
const edgeWidths = [8, 8, 8, 8];
const inset = insetRing(outerRing, edgeWidths, 0);
const alleyPositions = [35, 70, 105];
const reports = [];

for (const [style, targetCategory] of styles) {
  const packPath = path.resolve(generatorRoot, `data/${style}/templates-v1.ogb.br`);
  const pack = await readPack(packPath);
  const base = { style, targetCategory, packPath, outerWidthM: 120, outerHeightM: 80, roadWidthM: 8, innerSetbackM: 0 };

  const rectangleOutput = path.join(outputDir, `${style}-rectangle.ofmp`);
  let rectanglePlaced = null;
  let rectangleError = null;
  try {
    rectanglePlaced = placeTemplate(pack, inset.ring, { roads: [], roadClearance: 0 });
    const rectangleProject = addGeneratedBuildingsToOfmpProject(project, { ...rectanglePlaced, targetRing: inset.ring }, {
      name: `OFMP style suite rectangle · ${style}`,
      includeTarget: true,
      includeBoundaryRoads: true,
      outerRing,
      boundaryRoadWidth: 8,
      targetCategory,
      targetTags: { landuse: targetCategory },
    });
    rectangleProject.extensions = {
      ...(rectangleProject.extensions ?? {}),
      buildingGenerator: {
        mode: "direct-source-template",
        split: false,
        sourceBlocks: 1,
        sourceTemplateIndex: rectanglePlaced.index,
      },
    };
    await writeOfmp(rectangleOutput, rectangleProject);
  } catch (error) {
    rectangleError = error;
  }

  let alleyPlaced = null;
  let alleyRoad = null;
  let alleyError = null;
  for (const x of alleyPositions) {
    const candidateRoad = { id: `dead-end-${x}`, category: "street", widthM: 6, deadEnd: true, points: [{ x, y: 80 }, { x, y: 48 }] };
    try {
      alleyPlaced = placeTemplate(pack, inset.ring, { roads: [candidateRoad], roadClearance: 1.5 });
      alleyRoad = candidateRoad;
      break;
    } catch (error) {
      alleyError = error;
    }
  }
  const alleyOutput = path.join(outputDir, `${style}-alley.ofmp`);
  let alleySummary;
  if (alleyPlaced) {
    const alleyProject = addGeneratedBuildingsToOfmpProject(project, { ...alleyPlaced, targetRing: inset.ring }, {
      name: `OFMP style suite dead-end alley · ${style}`,
      includeTarget: true,
      includeBoundaryRoads: true,
      outerRing,
      boundaryRoadWidth: 8,
      interiorRoads: [alleyRoad],
      targetCategory,
      targetTags: { landuse: targetCategory },
    });
    alleyProject.extensions = {
      ...(alleyProject.extensions ?? {}),
      buildingGenerator: {
        mode: "direct-source-template-with-alley-clearance",
        split: false,
        sourceBlocks: 1,
        sourceTemplateIndex: alleyPlaced.index,
        translationM: alleyPlaced.translation ?? { x: 0, y: 0 },
      },
    };
    await writeOfmp(alleyOutput, alleyProject);
    const alleyPlacement = summarizePlacement(alleyPlaced, inset.ring, [alleyRoad], 1.5);
    alleySummary = {
      ...alleyPlacement,
      // The geometry regression test intentionally keeps the direct result visible, but
      // marks the cases that must be handed to the compositor. A high
      // cul-de-sac mismatch or a source parcel that occupies less than 70%
      // of the target is never presented as a successful direct match.
      decomposition: {
        mode: alleyPlacement.requiresSeparation ? "direct-source-template-needs-separation" : "direct-source-template-with-alley-clearance",
        split: Boolean(alleyPlacement.requiresSeparation),
        sourceBlocks: 1,
        reason: alleyPlacement.requiresSeparation ? "source-layout-or-area-does-not-cover-target" : null,
      },
      alleyX: alleyRoad.points[0].x,
      output: alleyOutput,
    };
  } else {
    alleySummary = { error: alleyError?.message ?? "no placement", output: null };
  }
  reports.push({
    ...base,
    rectangle: rectanglePlaced ? { ...summarizePlacement(rectanglePlaced, inset.ring, [], 1.5), decomposition: { mode: "direct-source-template", split: false, sourceBlocks: 1 }, output: rectangleOutput } : { error: rectangleError?.message ?? "no placement", output: null },
    alley: alleySummary,
  });
}

await fs.mkdir(outputDir, { recursive: true });
const reportPath = path.join(outputDir, "style-suite.json");
await fs.writeFile(reportPath, `${JSON.stringify({ projectPath, outputDir, reports }, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ projectPath, outputDir, reports, reportPath }, null, 2));






