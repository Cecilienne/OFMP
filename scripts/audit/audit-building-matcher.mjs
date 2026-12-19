import fs from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import * as current from '../../src/building/src/ofmp-generator.mjs';
import { isPrimaryBuilding } from '../../src/building/src/source-buildings.mjs';
const before = await import(
    pathToFileURL(path.resolve('.desktop-test/fill-coherence-baseline/src/building/src/ofmp-generator.mjs'))
  ),
  output = path.resolve('.desktop-test/fill-coherence-audit');
await fs.mkdir(output, { recursive: true });
const report = [];
for (const style of ['japan', 'china', 'europe']) {
  const raw = JSON.parse(gunzipSync(await fs.readFile('src/building/runtime-data/' + style + '/templates-v1.json.gz')));
  raw.templates = raw.templates.filter((t) => t.buildings.some((b) => isPrimaryBuilding(b)));
  current.preparePack(raw);
  before.preparePack(raw);
  const rows = [];
  for (let i = 0; i < 8; i++) {
    const w = 25 + i * 13,
      h = 30 + i * 7,
      ring = [
        { x: 100, y: 100 },
        { x: 100 + w, y: 100 },
        { x: 100 + w, y: 100 + h },
        { x: 100, y: 100 + h },
        { x: 100, y: 100 },
      ],
      row = { w, h };
    let baseline;
    for (const [name, api] of [
      ['before', before],
      ['after', current],
    ]) {
      const start = performance.now(),
        result = api.rankTemplates(raw, ring);
      row[name] = performance.now() - start;
      const signature = result.map((r) => [
        r.index,
        r.score,
        r.preferredAngle,
        r.preferredScale,
        r.preferredTranslation.x,
        r.preferredTranslation.y,
      ]);
      if (name === 'before') baseline = signature;
      else assert.deepEqual(signature, baseline, 'exact lower-bound shortlist changed its result');
    }
    rows.push(row);
  }
  const sum = (key) => rows.reduce((n, row) => n + row[key], 0);
  report.push({ style, cases: rows.length, before: sum('before'), after: sum('after'), sameResults: true, rows });
  console.log(JSON.stringify(report.at(-1)));
}
await fs.writeFile(path.join(output, 'matcher-performance.json'), JSON.stringify(report, null, 2));
