import test from 'node:test';
import assert from 'node:assert/strict';
import { category } from '../../src/editor/model/model.js';
import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { compactStylePreset, presetFiles, readPreset } from '../../scripts/compact-style-presets.mjs';

const rangeProperties = (ranges) => ranges.reduce((sum, range) => {
  const count = (value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.values(value).reduce((total, child) => total + count(child), 0)
    : 1;
  return sum + count(range.style || {});
}, 0);

for (const file of presetFiles) {
  test(`${file}: compact zoom rules keep rendered paint and labels identical`, () => {
    const before = readPreset(file), after = compactStylePreset(before);
    let beforeCount = 0, afterCount = 0;
    for (const id of Object.keys(before.display.styleRanges || {})) {
      const oldRanges = before.display.styleRanges[id], newRanges = after.display.styleRanges[id];
      beforeCount += rangeProperties(oldRanges);
      afterCount += rangeProperties(newRanges);
      assert.ok(newRanges.every((range) => range.style && Object.keys(range.style).length), `${id} has an empty range`);

      for (let zoom = 0; zoom <= 24; zoom += 0.5) {
        for (const structure of ['ground', 'bridge', 'tunnel']) {
          const feature = { category: id, geometry: category(id)?.geometry, structure };
          const oldProject = { styles: before.styles, extensions: { display: { styleRanges: { [id]: oldRanges } } } };
          const newProject = { styles: after.styles, extensions: { display: { styleRanges: { [id]: newRanges } } } };
          const paint = (project) => {
            const result = structuredClone(resolvedStyle(project, feature, zoom));
            // Structure branches have already been applied to the top-level
            // resolved paint. They are authoring metadata and are purposely
            // compacted when they merely repeat the same effective property.
            delete result.structureStyles;
            return result;
          };
          assert.deepEqual(paint(newProject), paint(oldProject), `${id} paint differs at z${zoom} (${structure})`);
          assert.deepEqual(
            resolvedTextStyle(newProject, feature, zoom),
            resolvedTextStyle(oldProject, feature, zoom),
            `${id} labels differ at z${zoom} (${structure})`,
          );
        }
      }
    }
    assert.ok(afterCount <= beforeCount, `compaction increased authored range properties (${beforeCount} -> ${afterCount})`);
  });
}
