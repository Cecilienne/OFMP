import fs from "node:fs/promises";
import {usesFrontage}from'../../src/editor/scatter/placement-kinds.js';
import data from "../../src/editor/scatter/context-profiles-data.js";
import {
  preparedContext,
  hostBasis,
  hostPoint,
} from "../../src/editor/scatter/context-geometry.js";
import { frontageRayDepth } from "../../src/editor/scatter/frontage-geometry.js";
import { projection } from "../../src/editor/scatter/segment.js";
const D = ".desktop-test/scatter-frontages-2026-10-31",
  hosts = {},
  observations = [];
const quantile = (xs, p) =>
  xs.slice().sort((a, b) => a - b)[Math.round((xs.length - 1) * p)] || 0;
for (const source of [...data.sources, ...data.hostSources]) {
  const fixture = JSON.parse(
      await fs.readFile(`${D}/${source.site}.fixture.json`, "utf8"),
    ),
    context = preparedContext(fixture),
    byId = new Map(context.buildings.map((h) => [h.feature.id, h]));
  let n = 0;
  for (const h of data.hosts.filter((h) => h.site === source.site)) {
    const host = byId.get(h.id);
    if (!host) throw Error("missing complete host " + h.id);
    const rings = host.feature.rings,
      center = hostPoint(rings),
      basis = hostBasis(rings, context.nearestRoad(center)),
      faces = context.frontages(host),
      planBasis = hostBasis(rings, context.nearestFrontage(center)),
      units = new Map(),
      record = {
        layout: { width: planBasis.width, height: planBasis.height, units: [] },
        distance: context.nearestFrontage(center)?.d ?? null,
        faces: faces.map((f) => [
          f.category,
          +f.distance.toFixed(4),
          +f.length.toFixed(4),
        ]),
        slots: {},
      };
    for (const [category, slots] of Object.entries(h.slots))
      record.slots[category] = slots.map((slot) => {
        const p = basis.point(slot[0], slot[1]),
          coords = planBasis.project(p),
          key = Math.round(coords.x * 1000) + ":" + Math.round(coords.y * 1000);
        if (!units.has(key))
          units.set(key, {
            id: key,
            x: +coords.x.toFixed(4),
            y: +coords.y.toFixed(4),
            inside: slot[2],
            categories: [],
          });
        units.get(key).categories.push(category);
        const ranked = faces
            .map((f) => ({ f, q: projection(f, p) }))
            .sort((a, b) => a.q.d2 - b.q.d2),
          face = ranked[0]?.f;
        if (!face) return null;
        const along =
            ((p.x - face.a.x) * face.ux + (p.y - face.a.y) * face.uy) /
            face.length,
          depth = (p.x - face.a.x) * face.nx + (p.y - face.a.y) * face.ny,
          ray = frontageRayDepth(rings, face, along);
        if (depth >= 0 && ray < 1e-8) return null;
        const normal = depth >= 0 ? depth / ray : depth;
        units.get(key).front = {
          face: faces.indexOf(face),
          category: face.category,
          distance: face.distance,
          along: along * face.length,
          depth,
          normal,
        };
        observations.push({
          category,
          group: h.group,
          bank: h.hasBank || h.group === "bank",
          street: face.category,
          distance: face.distance,
          normal,
          inside: slot[2],
        });
        return [face.category, +along.toFixed(5), +normal.toFixed(5), slot[2]];
      });
    record.layout.units = [...units.values()];
    hosts[h.id] = record;
    n++;
  }
  console.log(source.site, n);
}
const models = {};
for (const category of Object.keys(data.business)) {
  const samples = observations.filter((o) => o.category === category),
    edges = [
      ...new Set([
        0,
        ...[0.25, 0.5, 0.75, 0.9].map((p) =>
          quantile(
            samples.map((o) => o.distance),
            p,
          ),
        ),
      ]),
    ].sort((a, b) => a - b),
    groups = {};
  const group = (g) =>
    groups[g] || (groups[g] = { hosts: 0, length: 0, count: 0, classes: {} });
  const cell = (g, c) =>
    g.classes[c] ||
    (g.classes[c] = {
      lengths: Array(edges.length).fill(0),
      counts: Array(edges.length).fill(0),
    });
  for (const h of data.hosts) {
    const f = hosts[h.id];
    for (const key of [
      "*",
      h.group,
      ...(h.hasBank && h.group !== "bank" ? ["bank"] : []),
    ]) {
      const g = group(key);
      g.hosts++;
      for (const [c, d, l] of f.faces) {
        g.length += l;
        cell(g, c).lengths[edges.slice(1).filter((e) => d >= e).length] += l;
      }
    }
  }
  for (const q of samples)
    for (const key of [
      "*",
      q.group,
      ...(q.bank && q.group !== "bank" ? ["bank"] : []),
    ]) {
      const g = group(key);
      g.count++;
      cell(g, q.street).counts[
        edges.slice(1).filter((e) => q.distance >= e).length
      ]++;
    }
  models[category] = {
    edges,
    groups,
    depthQuantiles: Object.fromEntries(
      [0.1, 0.25, 0.5, 0.75, 0.9].map((p) => [
        p,
        quantile(
          samples.filter((q) => q.inside && q.normal >= 0).map((q) => q.normal),
          p,
        ),
      ]),
    ),
  };
}
const frontUnits = [];
for (const h of data.hosts)
  for (const u of hosts[h.id].layout.units) {
    const f = u.front,
      categories = u.categories.filter(usesFrontage);
    if (!u.inside || !f || f.depth < 0 || !categories.length) continue;
    if (categories.some((c) => f.normal <= models[c].depthQuantiles["0.5"]))
      frontUnits.push({ h, u, f });
  }
const frontDepth90 = quantile(
    frontUnits.map((q) => q.f.depth),
    0.9,
  ),
  rowGroups = new Map(),
  gaps = [];
for (const q of frontUnits.filter((q) => q.f.depth <= frontDepth90)) {
  const key = q.h.id + ":" + q.f.face;
  if (!rowGroups.has(key)) rowGroups.set(key, []);
  rowGroups.get(key).push(q);
}
for (const qs of rowGroups.values()) {
  qs.sort((a, b) => a.f.along - b.f.along);
  for (let i = 1; i < qs.length; i++) {
    const gap = qs[i].f.along - qs[i - 1].f.along;
    if (gap > 1e-3) gaps.push(gap);
  }
}
const frontageSpacing = quantile(gaps, 0.5),
  frontRows = [];
for (const qs of rowGroups.values()) {
  const first = qs[0],
    origin = first.f.along;
  frontRows.push({
    source: first.h.id,
    site: first.h.site,
    group: first.h.group,
    street: first.f.category,
    spacing: frontageSpacing,
    width: qs.at(-1).f.along - origin + frontageSpacing,
    units: qs.map((q) => ({
      along: q.f.along - origin + frontageSpacing / 2,
      depth: q.f.depth,
      categories: q.u.categories,
      id: q.u.id,
    })),
  });
}
const output = {
  version: 3,
  frontRows,
  frontDepth90,
  frontageSpacing,
  frontageSpacings: gaps.filter(
    (g) => g >= quantile(gaps, 0.25) && g <= quantile(gaps, 0.75),
  ),
  license: "ODbL-1.0",
  attribution: "© OpenStreetMap contributors",
  contextVersion: data.version,
  sources: [...data.sources, ...data.hostSources],
  hosts,
  models,
};
await fs.writeFile(
  "src/editor/scatter/frontage-profiles.json",
  JSON.stringify(output),
);
await fs.writeFile(
  "src/editor/scatter/frontage-profiles-data.js",
  "// OSM-derived frontage database, ODbL-1.0. © OpenStreetMap contributors. Generated by fit-scatter-frontages.mjs.\nexport default " +
    JSON.stringify(output) +
    ";\n",
);
await fs.writeFile(
  D + "/statistics.json",
  JSON.stringify(
    {
      hosts: Object.keys(hosts).length,
      observations: observations.length,
      sources: output.sources,
      models,
    },
    null,
    2,
  ),
);
console.log(
  "fitted",
  Object.keys(hosts).length,
  "hosts",
  observations.length,
  "POIs",
);
