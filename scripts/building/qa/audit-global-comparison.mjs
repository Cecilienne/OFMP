import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const styleArg = process.argv.find((arg) => arg.startsWith("--style="))?.slice("--style=".length) ?? "global-office";
const buildRootArg = process.argv.find((arg) => arg.startsWith("--build-root="))?.slice("--build-root=".length);
const buildRoot = buildRootArg ? path.resolve(root, buildRootArg) : path.join(root, "process/qa/build");
const summaryPath = path.join(root, "output", "qa", "comparisons", `${styleArg}-comparison-extra.json`);
const buildDir = path.join(buildRoot, styleArg);
const summary = JSON.parse(await fs.readFile(summaryPath, "utf8"));
const examples = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "examples-v1.geojson.gz"))).toString("utf8"));
const reference = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "reference-v1.geojson.gz"))).toString("utf8"));

function centroid(ring) {
  const points = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring;
  return [points.reduce((sum, p) => sum + p[0], 0) / Math.max(1, points.length), points.reduce((sum, p) => sum + p[1], 0) / Math.max(1, points.length)];
}

function local(center, point) {
  const cosLat = Math.cos(center[1] * Math.PI / 180);
  return [(point[0] - center[0]) * 111_320 * cosLat, (point[1] - center[1]) * 110_574];
}

function distancePointSegment(point, start, end) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared)) : 0;
  return Math.hypot(point[0] - start[0] - dx * t, point[1] - start[1] - dy * t);
}

function orientation(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a, b, point) {
  return Math.min(a[0], b[0]) - 1e-7 <= point[0] && point[0] <= Math.max(a[0], b[0]) + 1e-7
    && Math.min(a[1], b[1]) - 1e-7 <= point[1] && point[1] <= Math.max(a[1], b[1]) + 1e-7;
}

function intersects(a, b, c, d) {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  if (((abC > 1e-7 && abD < -1e-7) || (abC < -1e-7 && abD > 1e-7))
    && ((cdA > 1e-7 && cdB < -1e-7) || (cdA < -1e-7 && cdB > 1e-7))) return true;
  return (Math.abs(abC) <= 1e-7 && onSegment(a, b, c)) || (Math.abs(abD) <= 1e-7 && onSegment(a, b, d))
    || (Math.abs(cdA) <= 1e-7 && onSegment(c, d, a)) || (Math.abs(cdB) <= 1e-7 && onSegment(c, d, b));
}

function segmentDistance(a, b, c, d) {
  if (intersects(a, b, c, d)) return 0;
  return Math.min(distancePointSegment(a, c, d), distancePointSegment(b, c, d), distancePointSegment(c, a, b), distancePointSegment(d, a, b));
}

function polygonRings(feature) {
  if (feature.geometry?.type === "Polygon") return feature.geometry.coordinates;
  if (feature.geometry?.type === "MultiPolygon") return feature.geometry.coordinates.flatMap((polygon) => polygon);
  return [];
}

function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < ((xj - xi) * (point[1] - yi)) / ((yj - yi) || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

function roadWidth(tags = {}) {
  if (tags.highway === "motorway" || tags.highway === "trunk") return 12;
  if (tags.highway === "primary") return 10;
  if (tags.highway === "secondary") return 8;
  if (tags.highway === "tertiary") return 7;
  if (tags.highway === "residential" || tags.highway === "living_street") return 6;
  if (tags.highway === "service") return 4.5;
  if (tags.highway === "footway" || tags.highway === "path" || tags.highway === "cycleway") return 2.5;
  return 5;
}

function roadsNear(boundary, center) {
  const ring = boundary.map((point) => local(center, point));
  return reference.features.filter((feature) => feature.properties?._feature_kind === "context" && feature.properties?.highway && feature.geometry?.type === "LineString")
    .filter((road) => road.properties?._area_id === currentArea)
    .flatMap((road) => {
      const coords = road.geometry.coordinates.map((point) => local(center, point));
      const pieces = [];
      for (let index = 0; index < coords.length - 1; index += 1) {
        const start = coords[index];
        const end = coords[index + 1];
        const midpoint = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
        const close = pointInRing(midpoint, ring) || ring.slice(0, -1).some((point, edgeIndex) => distancePointSegment(midpoint, point, ring[edgeIndex + 1]) <= 24);
        if (close) pieces.push({ start, end, radius: roadWidth(road.properties) / 2 + 0.5, highway: road.properties.highway });
      }
      return pieces;
    });
}

const generatedByTarget = new Map();
for (const feature of examples.features ?? []) {
  const targetId = feature.properties?._target_block_id;
  if (!targetId) continue;
  if (!generatedByTarget.has(targetId)) generatedByTarget.set(targetId, []);
  generatedByTarget.get(targetId).push(feature);
}

let currentArea = null;
const results = [];
for (const style of summary.styles) {
  for (const item of style.cases) {
    currentArea = item.areaId;
    const reportBoundary = (await fs.readFile(path.join(buildDir, "cleanup-report.json"), "utf8"));
    const report = JSON.parse(reportBoundary);
    const source = report.examples.find((candidate) => candidate.id === item.id);
    const boundary = source.review_boundary_wgs84;
    const center = centroid(boundary);
    const roads = roadsNear(boundary, center);
    const buildings = (generatedByTarget.get(item.id) ?? []).flatMap((feature) => polygonRings(feature).map((ring) => ring.map((point) => local(center, point))));
    let centerlineIntersections = 0;
    let surfaceProximity = 0;
    let minimumDistance = Infinity;
    const proximityDetails = [];
    for (const road of roads) {
      for (const ring of buildings) {
        for (let index = 0; index < ring.length - 1; index += 1) {
          const distance = segmentDistance(ring[index], ring[index + 1], road.start, road.end);
          minimumDistance = Math.min(minimumDistance, distance);
          if (distance === 0) centerlineIntersections += 1;
          if (distance < road.radius) {
            surfaceProximity += 1;
            proximityDetails.push({ highway: road.highway, distanceM: Number(distance.toFixed(2)), estimatedSurfaceRadiusM: Number(road.radius.toFixed(2)) });
          }
        }
      }
    }
    results.push({ id: item.id, areaId: item.areaId, city: item.city, method: item.method, buildings: item.generatedBuildings, roads: roads.length, centerlineIntersections, surfaceProximity, proximityDetails, minimumDistanceM: Number.isFinite(minimumDistance) ? Number(minimumDistance.toFixed(2)) : null });
  }
}
const output = { style: styleArg, cases: results, totals: { cases: results.length, centerlineIntersections: results.reduce((sum, item) => sum + item.centerlineIntersections, 0), surfaceProximity: results.reduce((sum, item) => sum + item.surfaceProximity, 0) } };
const outputPath = path.join(root, "output", "qa", "comparisons", `${styleArg}-comparison-extra-qa.json`);
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
console.log(JSON.stringify(output, null, 2));

