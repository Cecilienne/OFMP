import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const style = process.argv.find((arg) => arg.startsWith("--style="))?.slice("--style=".length) ?? "europe";
const targetId = process.argv.find((arg) => arg.startsWith("--id="))?.slice("--id=".length) ?? "europe-copenhagen-valby-75c98ce";
const buildDir = path.join(root, "process/qa/build", style);
const report = JSON.parse(await fs.readFile(path.join(buildDir, "cleanup-report.json"), "utf8"));
const reference = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "reference-v1.geojson.gz"))).toString("utf8"));
const target = report.examples.find((item) => item.id === targetId);
if (!target) throw new Error(`Target not found: ${targetId}`);

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[character]));
}

function ringCentroid(ring) {
  const points = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring;
  return [points.reduce((sum, point) => sum + point[0], 0) / Math.max(1, points.length), points.reduce((sum, point) => sum + point[1], 0) / Math.max(1, points.length)];
}

function polygons(feature) {
  if (feature.geometry?.type === "Polygon") return feature.geometry.coordinates;
  if (feature.geometry?.type === "MultiPolygon") return feature.geometry.coordinates.flatMap((polygon) => polygon);
  return [];
}

function lineCoordinates(feature) {
  if (feature.geometry?.type === "LineString") return [feature.geometry.coordinates];
  if (feature.geometry?.type === "MultiLineString") return feature.geometry.coordinates;
  return [];
}

function inRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < ((xj - xi) * (point[1] - yi)) / ((yj - yi) || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

const boundary = target.review_boundary_wgs84;
const center = ringCentroid(boundary);
const cosLat = Math.cos(center[1] * Math.PI / 180);
const toLocal = ([lon, lat]) => ({ x: (lon - center[0]) * 111_320 * cosLat, y: (lat - center[1]) * 110_574 });
const localBoundary = boundary.map(toLocal);
const targetFeatures = reference.features.filter((feature) => feature.properties?._area_id === target.area_id);
const localPoints = [...localBoundary];
const near = (point) => {
  const p = toLocal(point);
  return localBoundary.some((vertex) => Math.hypot(vertex.x - p.x, vertex.y - p.y) < 110) || inRing(point, boundary);
};
const majorBoundaryStyles = new Set(["china", "global-office", "global-industrial"]);
const majorHighways = new Set(["tertiary", "tertiary_link", "secondary", "secondary_link", "primary", "primary_link", "trunk", "trunk_link", "motorway", "motorway_link"]);
function affectsBuildingDistribution(feature) {
  const tags = feature.properties ?? {};
  const layer = Number.parseFloat(String(tags.layer ?? "0"));
  if ((Number.isFinite(layer) && layer !== 0) || ["yes", "true"].includes(String(tags.tunnel)) || ["yes", "true"].includes(String(tags.covered))) return false;
  if (majorBoundaryStyles.has(style)) return majorHighways.has(tags.highway) && !["yes", "true"].includes(String(tags.area));
  return Boolean(tags.highway);
}
function roadSegmentsNearBlock(feature) {
  const centerLocal = { x: 0, y: 0 };
  const boundaryLocal = localBoundary;
  const pieces = [];
  for (const line of lineCoordinates(feature)) {
    const localLine = line.map(toLocal);
    for (let index = 0; index < localLine.length - 1; index += 1) {
      const start = localLine[index];
      const end = localLine[index + 1];
      const midpoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
      const closeToBlock = inRing([line[index][0], line[index][1]], boundary) || boundaryLocal.some((vertex, edgeIndex) => {
        const next = boundaryLocal[(edgeIndex + 1) % boundaryLocal.length];
        const dx = next.x - vertex.x;
        const dy = next.y - vertex.y;
        const lengthSquared = dx * dx + dy * dy;
        const fraction = lengthSquared ? Math.max(0, Math.min(1, ((midpoint.x - vertex.x) * dx + (midpoint.y - vertex.y) * dy) / lengthSquared)) : 0;
        return Math.hypot(midpoint.x - (vertex.x + dx * fraction), midpoint.y - (vertex.y + dy * fraction)) <= 24;
      });
      if (!closeToBlock) continue;
      const length = Math.hypot(end.x - start.x, end.y - start.y);
      const halfFraction = length > 44 ? 22 / length : 0.5;
      const t0 = length > 44 ? 0.5 - halfFraction : 0;
      const t1 = length > 44 ? 0.5 + halfFraction : 1;
      const originalStart = line[index];
      const originalEnd = line[index + 1];
      const interpolate = (fraction) => [originalStart[0] + (originalEnd[0] - originalStart[0]) * fraction, originalStart[1] + (originalEnd[1] - originalStart[1]) * fraction];
      pieces.push({ feature, line: [interpolate(t0), interpolate(t1)] });
    }
  }
  return pieces;
}
const buildings = targetFeatures.filter((feature) => feature.properties?._feature_kind === "building" && polygons(feature).some((ring) => ring.some(near)));
const roads = targetFeatures.filter((feature) => feature.properties?._feature_kind === "context" && feature.properties?.highway && affectsBuildingDistribution(feature)).flatMap(roadSegmentsNearBlock);
const buildingInsideTarget = (feature) => polygons(feature).some((ring) => {
  const points = ring.slice(0, -1);
  const centroid = points.reduce((sum, point) => [sum[0] + point[0], sum[1] + point[1]], [0, 0]).map((value) => value / Math.max(1, points.length));
  return inRing(centroid, boundary);
});
for (const feature of buildings) for (const ring of polygons(feature)) for (const point of ring) localPoints.push(toLocal(point));
for (const item of roads) for (const point of item.line) localPoints.push(toLocal(point));
const minX = Math.min(...localPoints.map((point) => point.x));
const maxX = Math.max(...localPoints.map((point) => point.x));
const minY = Math.min(...localPoints.map((point) => point.y));
const maxY = Math.max(...localPoints.map((point) => point.y));
const width = 1200;
const height = 820;
const pad = 48;
const scale = Math.min((width - pad * 2) / Math.max(1, maxX - minX), (height - 132 - pad * 2) / Math.max(1, maxY - minY));
const map = (coordinate) => {
  const point = toLocal(coordinate);
  return { x: pad + (point.x - minX) * scale, y: 82 + pad + (maxY - point.y) * scale };
};
const pathFor = (line) => line.map((point, index) => { const mapped = map(point); return `${index ? "L" : "M"}${mapped.x.toFixed(2)} ${mapped.y.toFixed(2)}`; }).join(" ");
const boundaryMarkup = `<polygon points="${boundary.map((point) => { const mapped = map(point); return `${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`; }).join(" ")}" fill="#fff5e6" fill-opacity="0.45" stroke="#c75b23" stroke-width="3" stroke-dasharray="9 6"/>`;
const roadMarkup = roads.map(({ feature, line }) => {
  const properties = feature.properties ?? {};
  const highlighted = properties._osm_id === 439474617 || (properties.highway === "service" && properties.service === "parking_aisle");
  const minor = ["footway", "path", "cycleway", "steps", "pedestrian"].includes(properties.highway);
  const d = pathFor(line);
  return `<path d="${d}" fill="none" stroke="${highlighted ? "#e28a27" : minor ? "#9da9b5" : "#9d9a95"}" stroke-width="${highlighted ? 5 : minor ? 1.6 : 3}"${minor ? " stroke-dasharray=\"3 2\"" : ""} stroke-linecap="round" stroke-linejoin="round"/>`;
}).join("");
const buildingMarkup = buildings.flatMap((feature) => polygons(feature).map((ring) => {
  const inside = buildingInsideTarget(feature);
  return `<polygon points="${ring.map((point) => { const mapped = map(point); return `${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`; }).join(" ")}" fill="${inside ? "#aaa49a" : "#e7e2d9"}" stroke="${inside ? "#4f4a43" : "#bdb7ad"}" stroke-width="${inside ? 1.4 : 0.8}"/>`;
})).join("");
const highlightedRoads = roads.filter(({ feature }) => feature.properties?._osm_id === 439474617 || (feature.properties?.highway === "service" && feature.properties?.service === "parking_aisle"));
const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<style>
 .title{font:700 24px "Segoe UI",Arial,sans-serif;fill:#302c29}
 .note{font:14px "Segoe UI",Arial,sans-serif;fill:#625b54}
 .legend{font:13px "Segoe UI",Arial,sans-serif;fill:#4e4842}
</style>
<rect width="100%" height="100%" fill="#f7f4ef"/>
<text x="28" y="32" class="title">Original OSM source · ${escapeXml(target.city ?? "") } · ${escapeXml(targetId)}</text>
<text x="28" y="56" class="note">Buildings are original OSM footprints. Dashed orange = extracted target face. Only placement-relevant road segments are shown; orange = service=parking_aisle inside the face.</text>
<g>${roadMarkup}${buildingMarkup}${boundaryMarkup}</g>
<rect x="28" y="${height - 92}" width="18" height="10" fill="#aaa49a" stroke="#4f4a43"/><text x="54" y="${height - 82}" class="legend">original target buildings (${target.osm_buildings})</text>
<rect x="510" y="${height - 92}" width="18" height="10" fill="#e7e2d9" stroke="#bdb7ad"/><text x="536" y="${height - 82}" class="legend">nearby OSM buildings</text>
<line x1="28" y1="${height - 62}" x2="60" y2="${height - 62}" stroke="#9d9a95" stroke-width="3"/><text x="70" y="${height - 57}" class="legend">placement-relevant road segments (${roads.length})</text>
<line x1="510" y1="${height - 62}" x2="542" y2="${height - 62}" stroke="#e28a27" stroke-width="6"/><text x="552" y="${height - 57}" class="legend">${highlightedRoads.length} parking-aisle segment(s)</text>
<text x="28" y="${height - 28}" class="note">OSM target buildings: ${target.osm_buildings}; extracted block area: ${target.block_area_m2.toLocaleString()} m²; internal road segments recorded: ${target.internal_road_segments}</text>
</svg>`;
const outputPath = path.join(root, "output", "qa", "source-cases", "europe-04-source-original.svg");
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, svg);
console.log(JSON.stringify({ outputPath, buildings: buildings.length, roads: roads.length, highlightedParkingAisles: highlightedRoads.length, target: { id: target.id, osmBuildings: target.osm_buildings, areaM2: target.block_area_m2, internalRoadSegments: target.internal_road_segments } }, null, 2));

