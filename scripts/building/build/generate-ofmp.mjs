import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  createSeededRandom,
  extractEdgeTarget,
  extractRoadFaces,
  generateOfmpProject,
  insetRing,
  readOfmp,
  readPack,
  readRoadFeatures,
  rectangleRing,
  summarizePlacement,
  writeOfmp,
} from "../../../src/building/src/ofmp-generator.mjs";
import { pointInRing } from "../../../src/building/src/geometry.mjs";
import { boundaryRoadPolicyForStyle, preserveInteriorRoadsForStyle } from "../../../src/building/src/style-boundaries.mjs";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const generatorRoot = path.resolve(scriptDirectory, "../../../src/building");
const argument = (name, fallback = undefined) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const parseCrop = (value) => {
  if (!value) return null;
  const numbers = String(value).split(",").map(Number);
  if (numbers.length !== 4 || !numbers.every(Number.isFinite)) throw new Error("--crop must be minX,minY,maxX,maxY");
  return { minX: numbers[0], minY: numbers[1], maxX: numbers[2], maxY: numbers[3] };
};
const supportedStyles = [
  "japan", "europe", "north-america", "china", "global-mixed-residential",
  "global-commercial", "global-office", "global-industrial",
];
const usage = `OFMP 建筑生成器

用法:
  node scripts/build/generate-ofmp.mjs --project=<存档.ofmp> --style=<风格> [参数]

必需参数:
  --project=路径             输入 OFMP v5 存档；相对路径按当前目录解析
  --style=风格               ${supportedStyles.join(" | ")}

目标区域（二选一）:
  --width=米 --height=米     生成长方形；可用 --road-width 设置四边道路宽度
  --edge-point=x,y           在城市边缘道路附近生成一片小型建筑区
  默认从存档道路图中选取闭合街区，可用 --face-index 选择

常用选项:
  --seed=文字                固定随机结果；省略时每次生成不同结果
  --output=路径              输出 OFMP；默认 output/<style>-generated.ofmp
  --report=路径              JSON 摘要；默认与 OFMP 同名
  --pack=路径                覆盖默认风格模板包路径
  --crop=minX,minY,maxX,maxY 限定闭合街区搜索范围（OFMP 米坐标）
  --face-index=数字          选择闭合街区编号，默认 0
  --min-area=平方米          闭合街区最小面积，默认 2500
  --max-area=平方米          闭合街区最大面积，默认 8000
  --road-width=米            长方形道路宽度，默认 8
  --inner-setback=米         额外内退，默认 0（不做二次退让）
  --quality-first=true|false 优先选择边界匹配较好的模板，默认 true
  --edge-depth=米            城市边缘生成深度，默认 90
  --edge-length=米           城市边缘临街长度上限，默认 120
  --edge-inset=米            城市边缘目标面额外内退，默认 0
  --edge-max-road-distance=米 点击点到可用道路的最大距离，默认 160
  --edge-side=auto|left|right 城市边缘道路侧，默认 auto
  --allow-split=true|false   是否允许使用多个源块拼接
  --include-target=true      将目标面作为要素写入存档
  --help                     显示本帮助
`;
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(usage);
  process.exit(0);
}
const projectArgument = argument("project");
if (!projectArgument) throw new Error(`缺少必需参数 --project。\n\n${usage}`);
const style = argument("style");
if (!style) throw new Error(`缺少必需参数 --style。\n\n${usage}`);
if (!supportedStyles.includes(style)) throw new Error(`不支持的风格 ${style}。可选值：${supportedStyles.join(", ")}`);
const projectPath = path.resolve(projectArgument);
const packPath = path.resolve(argument("pack", path.resolve(generatorRoot, `data/${style}/templates-v1.ogb.br`)));
const outputPath = path.resolve(argument("output", path.resolve(generatorRoot, `output/${style}-generated.ofmp`)));
const reportPath = path.resolve(argument("report", outputPath.replace(/\.ofmp$/i, ".json")));
const seed = argument("seed", null);
const faceIndex = Number(argument("face-index", "0"));
const crop = parseCrop(argument("crop", null));
const edgePointText = argument("edge-point", null);
const generationSeed = edgePointText ? (seed ?? `edge-${randomUUID()}`) : seed;
const parsePoint = (value) => {
  if (!value) return null;
  const numbers = String(value).split(",").map(Number);
  if (numbers.length !== 2 || !numbers.every(Number.isFinite)) throw new Error("--edge-point must be x,y in OFMP project metres");
  return { x: numbers[0], y: numbers[1] };
};
const minArea = Number(argument("min-area", "2500"));
const maxArea = Number(argument("max-area", "8000"));
const width = Number(argument("width", "0"));
const height = Number(argument("height", "0"));
if ((width > 0) !== (height > 0)) throw new Error("--width and --height must be provided together");
const roadWidth = Number(argument("road-width", "8"));
// Road faces already include the road edge (centre-line ± half-width).  Keep
// the optional flag for explicit experiments, but do not add a second default
// setback in normal OFMP generation.
const innerSetback = Number(argument("inner-setback", "0"));
const qualityFirst = argument("quality-first", "true") === "true";
const allowSplit = argument("allow-split", edgePointText ? "false" : "true") === "true";
const majorBoundaryStyle = !preserveInteriorRoadsForStyle(style);

const project = await readOfmp(projectPath);
const pack = await readPack(packPath);
let targetRing;
let roads = [];
let targetSource;
let edgeTarget = null;
if (edgePointText) {
  if (width > 0 || height > 0 || crop) throw new Error("--edge-point cannot be combined with --width, --height or --crop");
  const edge = extractEdgeTarget(project, {
    point: parsePoint(edgePointText),
    depth: Number(argument("edge-depth", "90")),
    length: Number(argument("edge-length", "120")),
    side: argument("edge-side", "auto"),
    maxRoadDistance: Number(argument("edge-max-road-distance", "160")),
    innerSetback: Number(argument("edge-inset", "0")),
    random: createSeededRandom(`${generationSeed}:edge-shape`),
  });
  edgeTarget = edge;
  targetRing = edge.ring;
  roads = edge.roads;
  targetSource = {
    type: "city-edge-patch",
    click: edge.click,
    frontageLengthM: edge.frontageLengthM,
    depthM: edge.depthM,
    maxDepthM: edge.maxDepthM,
    shapeKind: edge.shapeKind,
    frontageMode: edge.frontageMode,
    roadBendDeviationM: edge.roadBendDeviationM,
    side: edge.side,
    nearbyRoad: edge.road,
    buildableAreaM2: edge.areaM2,
    innerSetback: Number(argument("edge-inset", "0")),
  };
} else if (width > 0 && height > 0) {
  const outerRing = rectangleRing(width, height);
  targetRing = insetRing(outerRing, [roadWidth, roadWidth, roadWidth, roadWidth], innerSetback).ring;
  targetSource = { type: "rectangle", width, height, roadWidth, innerSetback };
} else {
  const extracted = extractRoadFaces(project, { crop, minArea, maxArea, minWidth: 8, maxWidth: 500,
    boundaryRoadPolicy: boundaryRoadPolicyForStyle(style), preserveInteriorRoads: preserveInteriorRoadsForStyle(style) });
  const faces = extracted.faces.filter((face) => ["edge-offset", "road-surface-difference"].includes(face.insetMode) && face.aspect <= 4);
  if (!faces.length) throw new Error("No usable road-enclosed face found; pass --width and --height for a rectangle smoke test");
  if (!Number.isInteger(faceIndex) || faceIndex < 0 || faceIndex >= faces.length) throw new Error(`--face-index must be between 0 and ${faces.length - 1}`);
  const face = faces[faceIndex];
  targetRing = face.buildableRing;
  targetSource = { type: "road-face", faceIndex, candidateCount: faces.length, insetMode: face.insetMode, centerlineAreaM2: face.centerlineAreaM2, buildableAreaM2: face.areaM2, edgeWidthsM: face.widths, innerSetback: 0 };
  // Keep road centerlines that enter the inset buildable face, including
  // cul-de-sacs inferred from endpoint connectivity. The outer boundary
  // centerlines remain outside this ring and are intentionally excluded.
  roads = face.innerRoads ?? [];
}

// The selected face already includes half the boundary road width plus the
// inner setback.  Only retain lines that actually enter that buildable face;
// passing the boundary centerlines again would subtract the road clearance a
// second time.  A midpoint test also catches a dead-end whose endpoint starts
// just outside the face and then runs into it.
if ((!width || !height) && (!majorBoundaryStyle || edgePointText)) {
  const roadFeatures = readRoadFeatures(project);
  if (!roads.length) {
    roads = roadFeatures.filter((road) => {
      if (road.points.some((point) => pointInRing(point, targetRing))) return true;
      for (let index = 0; index < road.points.length - 1; index += 1) {
        const a = road.points[index]; const b = road.points[index + 1];
        if (pointInRing({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, targetRing)) return true;
      }
      return false;
    });
  }
}

const result = generateOfmpProject({
  project,
  pack,
  targetRing,
  edgeTarget,
  roads,
  roadClearance: 0,
  seed: generationSeed,
  allowSplit,
  includeTarget: argument("include-target", "false") === "true",
  name: `OFMP direct building fill · ${style}`,
  targetCategory: ["global-office", "global-commercial"].includes(style) ? "commercial" : style === "global-industrial" ? "industrial" : "residential",
  qualityFirst,
});
await writeOfmp(outputPath, result.project);
const summary = {
  mode: "ofmp-direct",
  projectPath,
  outputPath,
  reportPath,
  packPath,
  style,
  qualityFirst,
  allowSplit,
  seed: result.seed,
  targetSource,
  ...summarizePlacement(result.placed, targetRing, roads, targetSource.innerSetback ?? 0),
  inputFeatureCount: project.features?.length ?? 0,
  outputFeatureCount: result.project.features?.length ?? 0,
  preservedFeatureCount: project.features?.length ?? 0,
};
await fs.mkdir(path.dirname(reportPath), { recursive: true });
await fs.writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
console.log(JSON.stringify(summary, null, 2));

