import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = path.join(root, '.desktop-test/editor-mobile-style-2026-11-01');
const target = path.join(root, '.workspace-artifacts/audit-evidence/editor-mobile-style-2026-11-01');
const read = async (name) => (await fs.readFile(path.join(source, name), 'utf8')).replace(/^\uFEFF/, '');
const json = async (name) => JSON.parse(await read(name));
await fs.mkdir(target, { recursive: true });

async function nativeRun(log, folder) {
  const run = JSON.parse((await read(log)).trim().split(/\r?\n/).findLast((s) => s.startsWith('{"output":')));
  assert.equal(run.errors.length, 0, log);
  assert.ok(run.results.length && run.results.every((r) => r.pass), log);
  const destination = path.join(target, folder);
  await fs.mkdir(destination, { recursive: true });
  for (const entry of await fs.readdir(run.output)) {
    if (entry.endsWith('.png')) await fs.copyFile(path.join(run.output, entry), path.join(destination, entry));
  }
  await fs.writeFile(path.join(destination, 'results.json'), JSON.stringify(run, null, 2));
  return run;
}

const ui = await nativeRun('native-packaged-delivery.log', 'toolbar-style');
const svg = await nativeRun('native-svg-delivery.log', 'svg');
const bus = await nativeRun('bus-native-delivery.log', 'bus-city');
assert.equal(ui.results.length, 9);
assert.equal(svg.results.length, 1);
const full = await read('full-delivery.log');
assert.match(full, /# fail 0\r?\n/);
const suite = Object.fromEntries(['tests', 'pass', 'fail', 'skipped'].map((k) => [k, Number(full.match(new RegExp(`# ${k} (\\d+)`))[1])]));
const release = await json('release-verify.json');
assert.equal(release.mismatch.length, 0);
const executable = await read('packaged-delivery.log');
for (const marker of ['PACKAGED_INITIAL_FILE_PASS', 'PACKAGED_SECOND_FILE_PASS', 'PACKAGED_EXE_PASS']) assert.ok(executable.includes(marker));
const equivalence = await json('preset-equivalence.json');
assert.equal(equivalence.issues.length, 0);
const independent = await json('bus-native-independent-geometry.json');
assert.equal(independent.violations.length, 0);
const city = await json('bus-city-comparison.json');
assert.equal(city.seeds, 12);
for (const row of city.comparisons) for (const k of ['mixedStreetPairs', 'closeSameDirection', 'junctionClearance']) assert.equal(row.after[k], 0);
const osm = JSON.parse(await fs.readFile(path.join(root, '.desktop-test/scatter-city-2026-10-31/bus-validation.json'), 'utf8'));
assert.equal(osm.cases, 60);
for (const row of osm.results) assert.equal(row.violations, 0);
const stats = await json('bus-spatial-statistics.json');
assert.equal(stats.corridorGroups, 132);

const files = [
  'full-delivery.log', 'native-packaged-delivery.log', 'native-svg-delivery.log',
  'bus-native-delivery.log', 'bus-city-delivery.log', 'bus-osm-delivery.log',
  'packaged-delivery.log', 'preset-equivalence.json', 'preset-simplification.json',
  'bus-city-comparison.json', 'bus-spatial-statistics.json',
  'bus-native-independent-geometry.json', 'release-verify.json',
];
for (const name of files) await fs.copyFile(path.join(source, name), path.join(target, name));
await fs.copyFile(path.join(root, '.desktop-test/scatter-city-2026-10-31/bus-validation.json'), path.join(target, 'bus-osm-validation.json'));
const data = JSON.parse(await fs.readFile(path.join(root, 'src/editor/scatter/bus-profiles.json'), 'utf8'));
await fs.writeFile(path.join(target, 'bus-data-provenance.json'), JSON.stringify({ version: data.version, attribution: data.attribution, license: data.license, platforms: data.platforms, sources: data.sources }, null, 2));

const totals = (phase, metric) => city.comparisons.reduce((n, row) => n + row[phase][metric], 0);
const counts = bus.results[0].counts;
const summary = {
  tests: suite, nativeGroups: ui.results.length, svgPresets: 3,
  presetComparisons: equivalence.summaries.reduce((n, s) => n + s.samples, 0),
  presetDifferences: equivalence.issues.length, verifiedPackagedFiles: release.files,
  cityBatches: [counts.bus_stop.count, counts['reroll-1'].count, counts['reroll-2'].count],
  cityExisting: independent.existing, independentGenerated: independent.generated,
  independentViolations: independent.violations.length, osmCases: osm.cases,
  citySeeds: city.seeds,
  cityBefore: Object.fromEntries(['mixedStreetPairs', 'closeSameDirection', 'junctionClearance'].map((k) => [k, totals('before', k)])),
  cityAfter: Object.fromEntries(['mixedStreetPairs', 'closeSameDirection', 'junctionClearance'].map((k) => [k, totals('after', k)])),
};
await fs.writeFile(path.join(target, 'summary.json'), JSON.stringify(summary, null, 2));

const uiNames = ['custom-card', 'delete-node-pointing', 'toolbar-edit-actions', 'touch-multiple-move', 'ranges-1', 'ranges-2', 'ranges-3', 'render-1', 'render-2', 'render-3', 'scatter-panel'];
const figures = [
  ...uiNames.map((name) => [`toolbar-style/${name}.png`, name]),
  ...[1, 2, 3].flatMap((n) => [[`svg/svg-controls-${n}.png`, `SVG 图标页 · 样式 ${n}`], [`svg/svg-render-${n}.png`, `SVG 实际渲染 · 样式 ${n}`]]),
  ...[0, 1, 2].flatMap((r) => [0, 1, 2, 3, 4].map((a) => [`bus-city/bus-round-${r}-area-${a}.png`, `公交站第 ${r + 1} 轮 · 固定样区 ${a + 1}`])),
];
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>OFMP 2026-11-01 实际界面验收</title>
<style>body{font:16px/1.6 system-ui,sans-serif;margin:0;background:#edf0ee;color:#20332e}main{max-width:1500px;margin:auto;padding:24px}h1{font-size:26px}nav{display:flex;flex-wrap:wrap;gap:8px}a{color:#14674d}figure{margin:30px 0;padding:16px;background:white;border:1px solid #ccd6d0;border-radius:8px}figcaption{font-weight:700;margin-bottom:12px}img{display:block;max-width:100%;height:auto}small{font-size:14px}</style>
<main><h1>OFMP 实际界面验收 · 2026-11-01</h1><p>本页包含最终打包版工具栏和三种样式界面，以及存档副本上三轮散布、五个固定样区的全部截图。所有站点按道路和统计规则重新生成；未写入用户原存档。</p><nav>${figures.map(([, title], i) => `<a href="#f${i}">${title}</a>`).join(' · ')}</nav>${figures.map(([src, title], i) => `<figure id="f${i}"><figcaption>${title}</figcaption><a href="${src}"><img loading="lazy" src="${src}" alt="${title}"></a></figure>`).join('\n')}<p><small>公交统计数据来源：© OpenStreetMap contributors，ODbL-1.0。来源网址与指纹见 bus-data-provenance.json。</small></p></main></html>`;
await fs.writeFile(path.join(target, 'gallery.html'), html);
console.log(JSON.stringify({ target, summary }));
