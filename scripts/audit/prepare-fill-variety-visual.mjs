import fs from 'node:fs/promises';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { addGeneratedBuilding } from '../../src/editor/fill/result.js';
globalThis.crypto ??= webcrypto;
const output = path.resolve('.desktop-test/fill-diversity-audit/variety-visual');
await fs.mkdir(output, { recursive: true });
const base = JSON.parse(await fs.readFile('.desktop-test/fill-diversity-audit/cleared-generated.ofmp')),
  cases = [];
for (const style of Object.keys(JSON.parse(await fs.readFile('src/building/manifest.json')).styles)) {
  const p = structuredClone(base),
    batches = ['china', 'global-commercial'].includes(style) ? [6, 13, 21, 23] : [6, 21];
  for (const batch of batches) {
    const { result } = JSON.parse(
      await fs.readFile(`.desktop-test/fill-diversity-audit/distinct-blocks/${style}-${batch}.json`),
    );
    for (let i = 0; i < result.buildings.length; i++)
      addGeneratedBuilding(p, result.buildings[i], result.source[i], result);
  }
  const project = path.join(output, style + '.ofmp');
  await fs.writeFile(project, JSON.stringify(p));
  for (const batch of batches) {
    const { result } = JSON.parse(
        await fs.readFile(`.desktop-test/fill-diversity-audit/distinct-blocks/${style}-${batch}.json`),
      ),
      points = result.rings.flat(),
      bounds = {
        minX: Math.min(...points.map((p) => p.x)) - 10,
        maxX: Math.max(...points.map((p) => p.x)) + 10,
        minY: Math.min(...points.map((p) => p.y)) - 10,
        maxY: Math.max(...points.map((p) => p.y)) + 10,
      };
    cases.push({
      name: style + '-block-' + batch,
      pass: true,
      project,
      bounds,
      count: result.buildings.length,
      kind: result.strategy,
    });
  }
}
await fs.writeFile(path.join(output, 'cases.json'), JSON.stringify(cases, null, 2));
