import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import {
  preparePack,
  rankTemplates,
  placeTemplate,
  createSeededRandom,
  sourceTemplateStatus,
} from '../../src/building/src/ofmp-generator.mjs';
import { polygonArea, selfIntersects } from '../../src/building/src/geometry.mjs';
import { isPrimaryBuilding } from '../../src/building/src/source-buildings.mjs';
import { sourceLayoutIdentity } from '../../src/building/src/source-identities.mjs';

const out = path.resolve('.desktop-test/fill-diversity-audit/library');
await fs.mkdir(out, { recursive: true });
const manifest = JSON.parse(await fs.readFile('src/building/manifest.json'));
const style = process.argv[2];
if (!style) {
  for (const name of Object.keys(manifest.styles)) {
    const result = spawnSync(process.execPath, [process.argv[1], name], { stdio: 'inherit', windowsHide: true });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
  const reports = await Promise.all(
    Object.keys(manifest.styles).map((n) => fs.readFile(path.join(out, n + '.json'), 'utf8').then(JSON.parse)),
  );
  await fs.writeFile(
    path.join(out, 'all-styles.json'),
    JSON.stringify(
      reports.map((r) => r.summary),
      null,
      2,
    ),
  );
  process.exit(0);
}
if (!Object.hasOwn(manifest.styles, style)) throw Error('Unknown source style');
const pack = JSON.parse(gunzipSync(await fs.readFile(`src/building/runtime-data/${style}/templates-v1.json.gz`)));
const metres = (r) => (r || []).map(([x, y]) => ({ x: x / 10, y: y / 10 }));
const hash = (s) => createHash('sha256').update(s).digest('hex');
const started = performance.now(),
  rows = [],
  groups = new Map();
preparePack(pack);
for (const [index, template] of pack.templates.entries()) {
  const ring = metres(template.ring_dm),
    buildings = template.buildings.map((b) => metres(b.ring_dm)),
    row = {
      index,
      area: polygonArea(ring),
      buildings: buildings.length,
      primary: template.buildings.filter((b, i) => isPrimaryBuilding(b, buildings[i])).length,
      plotSelfIntersects: selfIntersects(ring),
      invalidBuildings: buildings.filter((r) => selfIntersects(r) || polygonArea(r) < 0.001).length,
    };
  row.footprintKey = hash(sourceLayoutIdentity(template));
  const group = groups.get(row.footprintKey) || [];
  group.push(index);
  groups.set(row.footprintKey, group);
  const ranked = rankTemplates(pack, ring, { templateIndexes: [index] });
  row.eligible = ranked.some((r) => r.index === index);
  row.originalGeometry = sourceTemplateStatus(pack, index);
  if (row.eligible) {
    try {
      const placed = placeTemplate(pack, ring, {
        templateIndexes: [index],
        allowSplit: false,
        random: createSeededRandom('library-self-' + index),
        cacheCandidates: false,
      });
      row.selfPlacement = placed.index === index;
      row.selfPlacementRetention = placed.buildingAreaRetention;
    } catch (error) {
      row.selfPlacement = false;
      row.reason = error.message;
    }
  } else row.reason = row.primary ? 'not-registered-for-own-parcel' : 'no-primary-building';
  rows.push(row);
  if ((index + 1) % 250 === 0 || index === pack.templates.length - 1) {
    const summary = {
      style,
      raw: pack.templates.length,
      checked: rows.length,
      complete: rows.length === pack.templates.length,
      eligible: rows.filter((r) => r.eligible).length,
      selfPlaceable: rows.filter((r) => r.selfPlacement).length,
      identityValid: rows.filter(
        (r) =>
          r.originalGeometry.withinOwnParcel &&
          r.originalGeometry.overlapFree &&
          !r.invalidBuildings &&
          !r.plotSelfIntersects,
      ).length,
      identityValidButSearchFailed: rows.filter(
        (r) =>
          r.originalGeometry.withinOwnParcel &&
          r.originalGeometry.overlapFree &&
          !r.invalidBuildings &&
          !r.plotSelfIntersects &&
          !r.selfPlacement,
      ).length,
      uniqueFootprintLayouts: groups.size,
      plotSelfIntersections: rows.filter((r) => r.plotSelfIntersects).length,
      templatesWithInvalidBuildings: rows.filter((r) => r.invalidBuildings).length,
      ms: performance.now() - started,
    };
    await fs.writeFile(
      path.join(out, style + '.json'),
      JSON.stringify({ summary, duplicateGroups: [...groups.values()].filter((g) => g.length > 1), rows }, null, 2),
    );
    console.log(JSON.stringify(summary));
  }
}
