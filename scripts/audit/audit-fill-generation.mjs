import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { webcrypto } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { executeFill } from '../../src/editor/fill/worker.js';
globalThis.crypto ??= webcrypto;
const baselineArg = process.argv.find((x) => x.startsWith('--baseline=')),
  reportArg = process.argv.find((x) => x.startsWith('--baseline-report=')),
  previous = reportArg ? JSON.parse(await fs.readFile(reportArg.slice(18), 'utf8')) : [],
  baseline = baselineArg
    ? await import(pathToFileURL(path.resolve(baselineArg.slice(11), 'src/editor/fill/worker.js')))
    : null,
  output = path.resolve('.desktop-test/fill-generation-audit'),
  results = [];
await fs.mkdir(output, { recursive: true });
const box = (x, y, w, h) => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ],
  cross = [
    { x: 480, y: 100 },
    { x: 520, y: 100 },
    { x: 520, y: 280 },
    { x: 700, y: 280 },
    { x: 700, y: 320 },
    { x: 520, y: 320 },
    { x: 520, y: 500 },
    { x: 480, y: 500 },
    { x: 480, y: 320 },
    { x: 300, y: 320 },
    { x: 300, y: 280 },
    { x: 480, y: 280 },
  ];
for (const style of [
  'japan',
  'europe',
  'north-america',
  'china',
  'global-mixed-residential',
  'global-commercial',
  'global-office',
  'global-industrial',
]) {
  const raw = JSON.parse(gunzipSync(await fs.readFile('src/building/runtime-data/' + style + '/templates-v1.json.gz'))),
    loadPack = async () => raw;
  for (const kind of ['large', 'complex']) {
    const rings = [kind === 'large' ? box(200, 610, 1000, 500) : cross],
      point = kind === 'large' ? { x: 700, y: 650 } : { x: 500, y: 300 },
      request = {
        snapshot: {
          extent: { width: 2000, height: 1500 },
          features: [
            {
              id: 'frontage',
              category: 'tertiary',
              role: 'road',
              geometry: 'line',
              widthM: 8,
              kinds: ['ground'],
              rings: [
                [
                  { x: 100, y: 600 },
                  { x: 1600, y: 600 },
                ],
              ],
            },
          ],
        },
        revision: style + kind,
        mode: 'building',
        options: { style, buildingMode: 'draw', roadClearance: 2, pathClearance: 0.5 },
        point,
        rings,
        seed: 'generation-audit-' + style,
      };
    const row = { style, kind },
      saved = previous.find((row) => row.style === style && row.kind === kind);
    if (saved?.before) row.before = saved.before;
    for (const [name, worker] of [...(baseline ? [['before', baseline.executeFill]] : []), ['after', executeFill]]) {
      const start = performance.now();
      try {
        const result = await worker(request, { loadPack });
        row[name] = {
          pass: !!result?.buildings.length,
          count: result?.buildings.length,
          area: result?.area,
          edge: result?.edge,
          kind: result?.kind,
          types: result?.source?.reduce((counts, item) => {
            const type = item.tags?.building || 'unavailable';
            counts[type] = (counts[type] || 0) + 1;
            return counts;
          }, {}),
          ms: performance.now() - start,
        };
      } catch (error) {
        row[name] = { pass: false, error: error.message, ms: performance.now() - start };
      }
    }
    results.push(row);
    console.log(JSON.stringify(row));
    await fs.writeFile(path.join(output, 'generation-matrix.json'), JSON.stringify(results, null, 2));
  }
}
console.log(
  JSON.stringify({
    cases: results.length,
    beforeFailures: baseline || previous.length ? results.filter((r) => !r.before.pass).length : null,
    afterFailures: results.filter((r) => !r.after.pass).length,
  }),
);
if (results.some((r) => !r.after.pass)) process.exitCode = 1;
