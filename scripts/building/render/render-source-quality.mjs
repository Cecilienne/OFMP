import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const catalogDir = path.join(root, "process/catalog");
const baseAreas = JSON.parse(await fs.readFile(path.join(catalogDir, "areas.json"), "utf8"));
const growthAreas = JSON.parse(await fs.readFile(path.join(catalogDir, "growth-areas.json"), "utf8"));
const areas = [...baseAreas, ...growthAreas];
const areaId = process.argv.find((arg) => arg.startsWith("--area="))?.slice("--area=".length);
if (!areaId) throw new Error("Pass --area=<area-id>.");
const area = areas.find((item) => item.id === areaId);
if (!area) throw new Error(`Unknown area: ${areaId}`);
const sourcePath = path.join(root, "process/source", `${areaId}.json.gz`);
const source = JSON.parse(gunzipSync(await fs.readFile(sourcePath)).toString("utf8"));
const [south, west, north, east] = area.bbox;
const width = 1000;
const height = Math.round(width * (north - south) / ((east - west) * Math.cos(((south + north) / 2) * Math.PI / 180)));
const toSvg = ({ lon, lat }) => ({ x: (lon - west) / (east - west) * width, y: height - (lat - south) / (north - south) * height });
const roads = [];
const buildings = [];
for (const element of source.elements ?? []) {
  if (!element.geometry?.length) continue;
  const points = element.geometry.map(toSvg);
  if (element.tags?.building && element.nodes?.[0] === element.nodes?.at(-1) && points.length >= 4) {
    buildings.push(`<polygon points="${points.map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ")}" fill="#d4d0c9" stroke="#625d56" stroke-width="1"/>`);
  } else if (element.tags?.highway && points.length >= 2) {
    const alley = element.tags.highway === "service" && ["alley", "parking_aisle"].includes(element.tags.service);
    const pathData = points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(" ");
    roads.push(`<path d="${pathData}" fill="none" stroke="${alley ? "#d38543" : "#c5c2bd"}" stroke-width="${alley ? 2.3 : 1.6}" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + 52}" viewBox="0 0 ${width} ${height + 52}"><rect width="100%" height="100%" fill="#fbfaf7"/><text x="12" y="22" font-family="Arial,sans-serif" font-size="15" fill="#333">${area.city} · ${area.district} · © OpenStreetMap contributors</text><g transform="translate(0,40)">${roads.join("")}${buildings.join("")}</g><text x="12" y="${height + 40}" font-family="Arial,sans-serif" font-size="11" fill="#655e54">orange: mapped service alley / parking aisle · ${buildings.length} closed building ways · ${roads.length} highway ways</text></svg>`;
const outPath = path.join(root, "process/qa", `source-quality-${areaId}.svg`);
await fs.mkdir(path.dirname(outPath), { recursive: true });
await fs.writeFile(outPath, svg);
console.log(JSON.stringify({ image: outPath, buildings: buildings.length, roads: roads.length }));

