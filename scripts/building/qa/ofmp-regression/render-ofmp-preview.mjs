import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const argument = (name, fallback) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const inputPath = path.resolve(argument("project", ""));
const outputPath = path.resolve(argument("output", `${inputPath}.svg`));
if (!inputPath) throw new Error("--project=... is required");
const project = JSON.parse(await fs.readFile(inputPath, "utf8"));
const allPoints = Object.values(project.nodes ?? {}).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
const box = allPoints.reduce((result, point) => ({
  minX: Math.min(result.minX, point.x), minY: Math.min(result.minY, point.y),
  maxX: Math.max(result.maxX, point.x), maxY: Math.max(result.maxY, point.y),
}), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
const margin = 12;
const scale = Math.min(1100 / Math.max(1, box.maxX - box.minX), 760 / Math.max(1, box.maxY - box.minY));
const width = (box.maxX - box.minX) * scale + margin * 2;
const height = (box.maxY - box.minY) * scale + margin * 2;
const point = (nodeId) => {
  const node = project.nodes[nodeId];
  return [margin + (node.x - box.minX) * scale, margin + (box.maxY - node.y) * scale];
};
const points = (feature) => (feature.nodes ?? []).map(point).map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[char]));
const polygons = project.features.filter((feature) => feature.geometry === "polygon");
const lines = project.features.filter((feature) => feature.geometry === "line");
const svg = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width.toFixed(1)}" height="${height.toFixed(1)}" viewBox="0 0 ${width.toFixed(1)} ${height.toFixed(1)}">`, `<rect width="100%" height="100%" fill="#fff"/>`, `<g stroke-linejoin="round" stroke-linecap="round">`];
for (const feature of polygons.filter((item) => item.category === "residential")) svg.push(`<polygon points="${points(feature)}" fill="#f2eee8" stroke="#bdb5aa" stroke-width="1"/>`);
for (const feature of lines) {
  const widthM = Number(feature.style?.widthM) || 1;
  svg.push(`<polyline points="${points(feature)}" fill="none" stroke="#d7b35d" stroke-width="${Math.max(1, widthM * scale)}"/>`);
}
for (const feature of polygons.filter((item) => item.category === "building")) svg.push(`<polygon points="${points(feature)}" fill="#aaa69e" stroke="#6e6a64" stroke-width="${Math.max(0.6, 0.7 / Math.max(scale, 0.01))}"/>`);
svg.push(`</g><text x="${margin}" y="${height - 4}" font-family="sans-serif" font-size="12" fill="#555">${esc(project.name ?? "OFMP preview")}</text></svg>`);
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, svg.join("\n"), "utf8");
console.log(outputPath);






