import fs from "node:fs/promises";
import context from "../../src/editor/scatter/context-profiles-data.js";
import frontage from "../../src/editor/scatter/frontage-profiles-data.js";
import {usesFrontage}from'../../src/editor/scatter/placement-kinds.js';
const quantile = (a, p) =>
    a.slice().sort((a, b) => a - b)[Math.round((a.length - 1) * p)] || 0,
  lognormal = (a) => ({
    samples: a.length,
    median: quantile(a, 0.5),
    mu: Math.log(quantile(a, 0.5) || 1),
    sigma:
      (Math.log(quantile(a, 0.75) || 1) - Math.log(quantile(a, 0.25) || 1)) /
      1.3489795003921634,
  }),
  groups = new Map(),
  positions = {};
const group = (k) => {
  if (!groups.has(k)) groups.set(k, { gaps: [], depths: [], internal: [] });
  return groups.get(k);
};
for (const row of frontage.frontRows)
  for (const key of [row.group, "*"]) {
    const g = group(key);
    g.depths.push(...row.units.map((u) => u.depth).filter((v) => v > 0));
    for (let i = 1; i < row.units.length; i++) {
      const gap = row.units[i].along - row.units[i - 1].along;
      if (gap > 1e-3) g.gaps.push(gap);
    }
  }
for (const h of context.hosts) {
  const layout = frontage.hosts[h.id]?.layout;
  if (!layout) continue;
  for (const unit of layout.units) {
    if (!unit.inside) continue;
    if (unit.categories.some(usesFrontage)&&unit.front?.normal > 0 && unit.front.normal <= 0.5)
      for (const key of [h.group, "*"])
        group(key).internal.push(unit.front.normal);
    for (const category of unit.categories)
      for (const key of [h.group, "*"]) {
        const name = category + ":" + key;
        positions[name] ??= [];
        positions[name].push([unit.x / layout.width, unit.y / layout.height]);
      }
  }
}
const profiles = {};
for (const [key, g] of groups) {
  const tail = g.internal
      .slice()
      .sort((a, b) => a - b)
      .slice(Math.floor(g.internal.length * 0.9)),
    mean = tail.reduce((a, b) => a + b, 0) / (tail.length || 1);
  profiles[key] = {
    spacing: lognormal(g.gaps.length ? g.gaps : frontage.frontageSpacings),
    depth: lognormal(g.depths.length ? g.depths : group("*").depths),
    internal: {
      mean,
      sd: Math.sqrt(
        tail.reduce((n, x) => n + (x - mean) ** 2, 0) / (tail.length || 1),
      ),
    },
  };
}
const indoor = {};
for (const [key, points] of Object.entries(positions)) {
  const n = points.length,
    mean = [0, 1].map((i) => points.reduce((s, p) => s + p[i], 0) / n),
    cov = [0, 1, 2].map(
      (i) =>
        points.reduce(
          (s, p) =>
            s +
            (p[i === 2 ? 1 : 0] - mean[i === 2 ? 1 : 0]) *
              (p[i === 0 ? 0 : 1] - mean[i === 0 ? 0 : 1]),
          0,
        ) / n,
    );
  indoor[key] = { samples: n, mean, cov };
}
const data = {
  version: 1,
  license: context.license,
  attribution: context.attribution,
  sources: context.sources.concat(context.hostSources),
  profiles,
  indoor,
  drawingCalibration: {
    interiorCandidateProbability: 0.1,
    inwardBayFraction: 1 / 3,
  },
  method:
    "Robust lognormal spacing and near-frontage depths; Gaussian indoor moments; generated coordinates do not copy source slots.",
};
const text = JSON.stringify(data);
await fs.writeFile("src/editor/scatter/shop-spatial-profiles.json", text);
await fs.writeFile(
  "src/editor/scatter/shop-spatial-profiles-data.js",
  "// OSM-derived statistical parameters, ODbL-1.0. © OpenStreetMap contributors.\nexport default " +
    text +
    ";\n",
);
console.log(
  JSON.stringify({
    groups: Object.keys(profiles).length,
    indoorProfiles: Object.keys(indoor).length,
    global: profiles["*"],
  }),
);
