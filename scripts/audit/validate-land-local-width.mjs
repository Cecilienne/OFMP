import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import { executeFill } from '../../src/editor/fill/worker.js';
if (!process.env.OFMP_LAND_BASELINE) throw Error('Set OFMP_LAND_BASELINE to the archived app resource directory.');
const baseline = path.resolve(process.env.OFMP_LAND_BASELINE);
const before=await fs.readFile(path.join(baseline,'src/editor/fill/parcels.js'));
if(before.equals(await fs.readFile('src/editor/fill/parcels.js')))throw Error('基线与当前版本相同。请用 OFMP_LAND_BASELINE 指向保留的旧版完整资源目录，避免把当前版本与自身比较。');
const {executeFill:previous}=await import(pathToFileURL(path.join(baseline,'src/editor/fill/worker.js')).href);
const folder = '.desktop-test/land-round-2026-10-31',
  snapshot = JSON.parse(await fs.readFile(folder + '/map-snapshot.json', 'utf8'));
const queries = [
    ['hai-west', { x: 14670, y: 11640 }],
    ['hai-east', { x: 14730, y: 11640 }],
    ['jiang-north', { x: 15070, y: 10430 }],
    ['jiang-south', { x: 15100, y: 10460 }],
  ],
  results = [];
for (const ignoreLowRoads of [false, true])
  for (const [name, point] of queries) {
    const row = { name, point, ignoreLowRoads };
    for (const [label, run] of [
      ['before', previous],
      ['after', executeFill],
    ]) {
      let last = performance.now(),
        start = last;
      const stages = [];
      const result = await run(
        {
          snapshot,
          revision: 'local-width-' + label,
          mode: 'land',
          point,
          options: { ignoreLowRoads, excludeLand: true, excludeBuildings: true },
          previewOnly: true,
        },
        {
          onStage: (stage) => {
            const now = performance.now();
            stages.push({ stage, ms: now - last });
            last = now;
          },
        },
      );
      row[label] = {
        result,
        ms: performance.now() - start,
        area: result?.area,
        nodes: result?.rings?.map((r) => r.length),
        stages,
      };
    }
    results.push(row);
    console.log(
      JSON.stringify({
        name,
        ignoreLowRoads,
        before: { ms: row.before.ms, area: row.before.area, nodes: row.before.nodes },
        after: { ms: row.after.ms, area: row.after.area, nodes: row.after.nodes },
      }),
    );
    await fs.writeFile(folder + '/actual-map-comparison.json', JSON.stringify({ results }, null, 2));
  }
