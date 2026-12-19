import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { executeFill } from '../../src/editor/fill/worker.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { sourceLayoutIdentity } from '../../src/building/src/source-identities.mjs';
import { gunzipSync } from 'node:zlib';
import { polygonArea, selfIntersects } from '../../src/building/src/geometry.mjs';
const distinct = process.argv.includes('--distinct');
const directory = path.resolve('.desktop-test/fill-diversity-audit/' + (distinct ? 'distinct-blocks' : 'variety'));
await fs.mkdir(directory, { recursive: true });
const styles = Object.keys(JSON.parse(await fs.readFile('src/building/manifest.json')).styles);
const style = process.argv.slice(2).find((v) => v && !v.startsWith('--'));
if (!style) {
  for (const name of styles) {
    const run = spawnSync(process.execPath, [process.argv[1], name, ...(distinct ? ['--distinct'] : [])], {
      stdio: 'inherit',
      windowsHide: true,
    });
    if (run.status) process.exit(run.status);
  }
  process.exit(0);
}
const project = JSON.parse(await fs.readFile('.desktop-test/fill-diversity-audit/cleared-generated.ofmp'));
const snapshot = fillSnapshot(project),
  pack = JSON.parse(gunzipSync(await fs.readFile(`src/building/runtime-data/${style}/templates-v1.json.gz`)));
const queries = distinct
  ? JSON.parse(await fs.readFile('.desktop-test/fill-diversity-audit/real-blocks.json')).selected.map((q) => q.point)
  : [
      { x: 15050, y: 9500 },
      { x: 14190, y: 10460 },
      { x: 14525.0063, y: 11386.8537 },
      { x: 13965, y: 11566 },
    ];
const rows = [],
  used = new Set(),
  seenLayouts = new Set();
for (let batch = 0; batch < 24; batch++) {
  const point = queries[batch % queries.length],
    started = performance.now();
  try {
    const result = await executeFill(
      {
        ...(batch === 0 ? { snapshot } : {}),
        revision: 'real-variety-' + style,
        mode: 'building',
        options: {
          style,
          buildingMode: 'block',
          ignoreLowRoads:
            !distinct && (style === 'china' || style === 'global-office' || style === 'global-industrial'),
          excludeLand: false,
          maxBlockArea: 90000,
        },
        point,
        seed: 'real-variety-' + batch,
        usedTemplateIndexes: [...used],
      },
      { loadPack: async () => pack },
    );
    const ids = [...new Set(result.source.map((s) => s.template))],
      keys = ids.map((id) => sourceLayoutIdentity(pack.templates[id]));
    const tiny = result.buildings.flatMap((ring, i) => {
      const size = polygonArea(ring);
      if (size >= 20) return [];
      const ref = result.source[i],
        original = pack.templates[ref.template].buildings[ref.building],
        raw = polygonArea(original.ring_dm.map(([x, y]) => ({ x: x / 10, y: y / 10 })));
      return [{ area: size, raw, template: ref.template, building: ref.building, tags: original.tags }];
    });
    const row = {
      batch,
      point,
      ms: performance.now() - started,
      strategy: result.strategy || result.kind,
      count: result.buildings.length,
      templates: ids,
      reused: ids.filter((id) => used.has(id)),
      duplicateLayouts: keys.filter((key) => seenLayouts.has(key)).length,
      sourceReuse: result.sourceReuse || false,
      invalidFootprints: result.buildings.filter(selfIntersects).length,
      tiny,
    };
    rows.push(row);
    for (const id of ids) used.add(id);
    for (const key of keys) seenLayouts.add(key);
    await fs.writeFile(path.join(directory, style + '-' + batch + '.json'), JSON.stringify({ point, result }));
    console.log(JSON.stringify({ style, ...row }));
  } catch (error) {
    rows.push({ batch, point, error: error.stack });
    console.log(JSON.stringify({ style, batch, error: error.message }));
  }
  await fs.writeFile(
    path.join(directory, style + '.json'),
    JSON.stringify(
      {
        style,
        rows,
        uniqueSources: used.size,
        batches: rows.length,
        errors: rows.filter((r) => r.error).length,
        repeatedBatches: rows.filter((r) => r.reused?.length || r.duplicateLayouts).length,
      },
      null,
      2,
    ),
  );
}
