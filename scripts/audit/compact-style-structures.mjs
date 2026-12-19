import fs from "node:fs";
import { compactStructureStyles } from "../../src/editor/model/style-authoring.js";
import {
  sourceCategory,
  authoredProperties,
  numberValue,
} from "./osm-layer-rules.mjs";
import { categories } from "../../src/editor/model/model.js";
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b),
  report = [];
for (const preset of ["osm-carto", "gray", "dark"]) {
  const path = `assets/style-presets/${preset}.style`,
    bundle = JSON.parse(fs.readFileSync(path)),
    counts = { preset, redundant: 0, casings: 0 };
  for (const [id, style] of Object.entries(bundle.styles)) {
    const ranges = bundle.display.styleRanges[id] || [];
    const size = JSON.stringify(style).length;
    compactStructureStyles(style, ranges);
    counts.redundant += size - JSON.stringify(style).length;
    for (const range of ranges)
      for (const [kind, part] of Object.entries(
        range.style?.structureStyles || {},
      )) {
        for (const key of Object.keys(part)) {
          const inherited =
            style.structureStyles?.[kind]?.[key] ??
            range.style[key] ??
            style[key];
          if (equal(part[key], inherited)) {
            delete part[key];
            counts.redundant++;
          }
        }
        if (!Object.keys(part).length) delete range.style.structureStyles[kind];
      }
    const c = categories.find((c) => c.id === id);
    if (!c?.osm?.highway || bundle.policies[id]?.allowWidth !== true) continue;
    const mapping = sourceCategory(c),
      keys = new Set(["line-width"]);
    for (const range of ranges) {
      const z = Math.max(0, Math.floor(range.minZoom));
      const casing = numberValue(
        authoredProperties(mapping, z, "#roads-casing", {}, keys).result[
          "line-width"
        ],
      );
      const fill = numberValue(
        authoredProperties(mapping, z, "#roads-fill", {}, keys).result[
          "line-width"
        ],
      );
      const edge = (casing - fill) / 2;
      if (
        Number.isFinite(edge) &&
        edge > 0 &&
        range.style.renderMode !== "line"
      ) {
        range.style.edgeWidthPx = Number(edge.toFixed(4));
        counts.casings++;
      }
    }
  }
  fs.writeFileSync(path, JSON.stringify(bundle, null, 2) + "\n");
  report.push(counts);
}
console.log(JSON.stringify(report));
