#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';

function arg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.slice(2).find((v) => v.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const input = arg('project');
const output = arg('output');
const pad = Number(arg('pad', '180'));
if (!input || !output) {
  throw new Error('usage: crop-ofmp-render.mjs --project=input.ofmp --output=cropped.ofmp [--pad=180]');
}

const project = JSON.parse(await fs.readFile(input, 'utf8'));
const getPoint = (id) => project.nodes?.[id];
const buildingFeatures = project.features.filter((feature) => feature.category === 'building');
const buildingPoints = buildingFeatures.flatMap((feature) =>
  (feature.nodes ?? []).map(getPoint).filter(Boolean),
);
if (buildingPoints.length === 0) {
  throw new Error('project contains no building features');
}

const buildingBox = {
  minX: Math.min(...buildingPoints.map((p) => p.x)),
  maxX: Math.max(...buildingPoints.map((p) => p.x)),
  minY: Math.min(...buildingPoints.map((p) => p.y)),
  maxY: Math.max(...buildingPoints.map((p) => p.y)),
};
const box = {
  minX: buildingBox.minX - pad,
  maxX: buildingBox.maxX + pad,
  minY: buildingBox.minY - pad,
  maxY: buildingBox.maxY + pad,
};

const featureBox = (feature) => {
  const points = (feature.nodes ?? []).map(getPoint).filter(Boolean);
  if (points.length === 0) return null;
  return {
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxY: Math.max(...points.map((p) => p.y)),
  };
};
const intersects = (a, b) =>
  a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;

const features = project.features.filter((feature) => {
  const bounds = featureBox(feature);
  return bounds && intersects(bounds, box);
});
const nodeIds = new Set(features.flatMap((feature) => feature.nodes ?? []));
// OFMP's camera starts from the local extent origin. Translate the retained
// nodes with the crop, otherwise the renderer would fit an empty viewport at
// (0, 0) while the retained features still lived at the source coordinates.
const nodes = Object.fromEntries([...nodeIds].map((id) => {
  const point = project.nodes[id];
  return [id, { x: point.x - box.minX, y: point.y - box.minY }];
}));
const cropped = {
  ...project,
  name: `${project.name} · local QA crop`,
  extent: {
    ...project.extent,
    width: box.maxX - box.minX,
    height: box.maxY - box.minY,
  },
  nodes,
  features,
};

await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, JSON.stringify(cropped));
console.log(JSON.stringify({
  input,
  output,
  pad,
  sourceFeatures: project.features.length,
  croppedFeatures: features.length,
  croppedBuildings: features.filter((feature) => feature.category === 'building').length,
  croppedNodes: nodeIds.size,
  buildingBox,
  cropBox: box,
}, null, 2));
