import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
const { createProject, categories } = await import('../../src/editor/model/model.js');
const { applyStyleBundle } = await import('../../src/editor/model/style-io.js');
const { resolvedStyle, resolvedTextStyle } = await import('../../src/editor/model/style-resolver.js');
const issues = [],
  summaries = [];
for (const name of ['osm-carto', 'gray', 'dark']) {
  const before = createProject(),
    after = createProject();
  applyStyleBundle(
    before,
    JSON.parse(
      await fs.readFile(`.desktop-test/editor-mobile-style-2026-11-01/before/assets/style-presets/${name}.style`),
    ),
    { replace: true },
  );
  applyStyleBundle(after, JSON.parse(await fs.readFile(`assets/style-presets/${name}.style`)), { replace: true });
  let samples = 0;
  for (const c of categories)
    for (const structure of c.geometry === 'line' ? ['ground', 'bridge', 'tunnel'] : ['ground'])
      for (const zoom of [0, 11.9, 12, 12.1, 12.999, 13.5, 14, 14.9, 15.5, 16.5, 17.3, 18.8, 20, 22, 24]) {
        const feature = { category: c.id, geometry: c.geometry, structure, style: {} };
        const a = structuredClone(resolvedStyle(before, feature, zoom)),
          b = structuredClone(resolvedStyle(after, feature, zoom));
        for (const paint of [a, b])
          for (const key of ['structureStyles', 'occlusionStructure', 'paintClass', 'label']) delete paint[key];
        try {
          assert.deepEqual(b, a);
          assert.deepEqual(resolvedTextStyle(after, feature, zoom), resolvedTextStyle(before, feature, zoom));
        } catch {
          issues.push({
            name,
            id: c.id,
            structure,
            zoom,
            differences: [...new Set([...Object.keys(a), ...Object.keys(b)])]
              .filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
              .map((k) => [k, a[k], b[k]]),
          });
        }
        samples++;
      }
  summaries.push({ name, samples });
}
await fs.writeFile(
  '.desktop-test/editor-mobile-style-2026-11-01/preset-equivalence.json',
  JSON.stringify({ summaries, issues }, null, 2),
);
console.log(JSON.stringify({ summaries, issues: issues.length, first: issues.slice(0, 6) }));
assert.equal(issues.length, 0, 'appearance compaction changed effective paint or typography');
