import fs from 'node:fs/promises';
import { editableStyleRanges } from '../../src/editor/model/style-range-authoring.js';
const root = new URL('../../', import.meta.url),
  summaries = [];
for (const name of ['osm-carto', 'gray', 'dark']) {
  const file = new URL(`assets/style-presets/${name}.style`, root);
  const bundle = JSON.parse(
    await fs.readFile(
      new URL(`.desktop-test/editor-mobile-style-2026-11-01/before/assets/style-presets/${name}.style`, root),
      'utf8',
    ),
  );
  let before = 0,
    after = 0;
  const remapped = [];
  const count = (value) =>
    Object.values(value || {}).reduce(
      (n, v) => n + (v && typeof v === 'object' && !Array.isArray(v) ? count(v) : 1),
      0,
    );
  for (const [id, style] of Object.entries(bundle.styles)) {
    const ranges = ((bundle.display.styleRanges ??= {})[id] ??= []);
    before += count(style) + ranges.reduce((n, r) => n + count(r.style), 0);
    let changedPlane = false;
    for (const own of [style, ...ranges.map((r) => r.style)]) {
      if (!own) continue;
      if (own.occlusionStructure) {
        changedPlane = true;
        delete own.occlusionStructure;
      }
      for (const [kind, branch] of Object.entries(own.structureStyles || {})) {
        if (branch.occlusionStructure && branch.occlusionStructure !== kind) changedPlane = true;
        delete branch.occlusionStructure;
      }
    }
    if (changedPlane && ['gray', 'dark'].includes(name)) {
      style.paintClass = 'administrative';
      remapped.push(id);
    }
    editableStyleRanges(style, ranges);
    after += count(style) + ranges.reduce((n, r) => n + count(r.style), 0);
  }
  await fs.writeFile(file, JSON.stringify(bundle, null, 2) + '\n');
  summaries.push({ name, before, after, removed: before - after, remapped });
}
await fs.mkdir(new URL('.desktop-test/editor-mobile-style-2026-11-01/', root), { recursive: true });
await fs.writeFile(
  new URL('.desktop-test/editor-mobile-style-2026-11-01/preset-simplification.json', root),
  JSON.stringify(summaries, null, 2),
);
console.log(JSON.stringify(summaries));
