import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { categories, createProject, addFeature } from '../../src/editor/model/model.js';
import { sourceCategory, authoredProperties, numberValue, carto } from './osm-layer-rules.mjs';
import { colour } from './osm-carto-source.mjs';
import { resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { applyStyleBundle } from '../../src/editor/model/style-io.js';
import { osmZoom } from '../../src/editor/state/settings.js';

const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
const colourValue = (value) => colour(carto, value) ||
  (typeof value === 'string' && (/^#[0-9a-f]{6}$/i.test(value) || /^rgba?\(/i.test(value)) ? value.toLowerCase() :
    (typeof value === 'string' && /^@[\w-]+$/.test(value) ? carto.variables.get(value) : null));
const numeric = (value) => {
  const n = numberValue(value);
  return Number.isFinite(n) ? n : Number(value);
};
const sourceText = (category, zoom) => {
  const mapping = sourceCategory(category);
  for (const layer of mapping.layers) {
    const { result, origins } = authoredProperties(mapping, zoom, layer, {
      // Point rules use a small representative geometry.  Feeding them a
      // polygon-sized way_pixels value incorrectly activates area-only text
      // branches (for example parking names at z14 instead of z18).
      way_pixels: category.id.startsWith('label_') || category.geometry !== 'point' ? 4096 : 64,
    });
    if (!result['text-name'] && !result['shield-name']) continue;
    const face = String(result['text-face-name'] || '').toLowerCase();
    return {
      layer,
      source: origins['text-size'] || origins['text-name'],
      sizePx: numeric(result['text-size']),
      color: colourValue(result['text-fill']),
      haloColor: colourValue(result['text-halo-fill']),
      haloPx: numeric(result['text-halo-radius']),
      spacingPx: numeric(result['text-spacing']),
      offsetPx: numeric(result['text-dy']),
      marginPx: numeric(result['text-margin']),
      wrapWidthPx: numeric(result['text-wrap-width']),
      lineSpacing: numeric(result['text-line-spacing']),
      position: result['text-placement'] === 'line' ? 'line' : result['text-placement'] === 'interior' ? 'center' : undefined,
      weight: face.includes('bold') ? 700 : 400,
      fontStyle: face.includes('oblique') || face.includes('italic') ? 'italic' : 'normal',
    };
  }
  return null;
};
const pointFor = (category) => category.geometry === 'polygon'
  ? [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]
  : category.geometry === 'line' ? [{ x: 0, y: 0 }, { x: 100, y: 0 }] : [{ x: 0, y: 0 }];
const close = (a, b) => a == null || b == null || (!Number.isFinite(a) && !Number.isFinite(b)) || Math.abs(a - b) < 1e-6;
const rows = [];
for (const category of categories) {
  const mapping = sourceCategory(category);
  if (!mapping.layers.length) continue;
  const p = createProject();
  // The audit must resolve the active OSM preset, rather than the editor's
  // generic defaults.  Without this, a default label that happens to share a
  // few values with OSM can make a completely wrong preset report as passing.
  applyStyleBundle(p, bundle, { replace: true });
  let feature;
  try { feature = addFeature(p, category.id, pointFor(category), { name: '样例文字' }); } catch { continue; }
  const samples = [];
  for (let zoom = 0; zoom <= 24; zoom += 1) {
    const expected = sourceText(category, zoom);
    if (!expected?.sizePx || !Number.isFinite(expected.sizePx)) continue;
    // resolvedTextStyle consumes OSM zoom, while the renderer's scale helper
    // is only needed at the final canvas stage. Passing a metres-per-pixel
    // scale here silently selected the first style range for every level.
    const actual = resolvedTextStyle(p, feature, zoom);
    const mismatch = [];
    for (const key of ['sizePx', 'color', 'haloColor', 'haloPx', 'spacingPx', 'offsetPx', 'marginPx', 'wrapWidthPx', 'lineSpacing', 'position', 'weight', 'fontStyle']) {
      const a = key === 'offsetPx' ? (actual.offsetPx ?? actual.dy ?? actual.textDy) : actual[key], b = expected[key];
      if (b == null || (typeof b === 'number' && !Number.isFinite(b))) continue;
      if (key === 'color' || key === 'haloColor') {
        const actualMissing = a == null || String(a).toLowerCase() === 'none';
        const expectedMissing = b == null || String(b).toLowerCase() === 'none';
        if (actualMissing !== expectedMissing || (!actualMissing && String(a).toLowerCase() !== String(b).toLowerCase()))
          mismatch.push({ key, actual: a ?? null, expected: b ?? null });
      } else if (key === 'position' || key === 'fontStyle') {
        if (a !== b) mismatch.push({ key, actual: a ?? null, expected: b });
      } else if (!close(Number(a), Number(b))) mismatch.push({ key, actual: a ?? null, expected: b });
    }
    samples.push({ zoom, source: expected.source, layer: expected.layer, expected,
      actual: Object.fromEntries(['sizePx','color','haloColor','haloPx','spacingPx','offsetPx','marginPx','wrapWidthPx','lineSpacing','position','weight','fontStyle','collisionGroup']
        .map(key => [key, key === 'offsetPx' ? (actual.offsetPx ?? actual.dy ?? actual.textDy) : actual[key]])), mismatch });
  }
  const mismatches = samples.filter((sample) => sample.mismatch.length);
  rows.push({ id: category.id, name: category.name, group: category.group, geometry: category.geometry, samples, mismatches });
}
const mismatches = rows.filter((row) => row.mismatches.length);
const report = {
  source: 'test-fixtures/osm-carto-source',
  officialSources: {
    stations: 'https://raw.githubusercontent.com/openstreetmap-carto/openstreetmap-carto/master/style/stations.mss',
    buildings: 'https://raw.githubusercontent.com/openstreetmap-carto/openstreetmap-carto/master/style/buildings.mss',
    placenames: 'https://raw.githubusercontent.com/openstreetmap-carto/openstreetmap-carto/master/style/placenames.mss',
    addressing: 'https://raw.githubusercontent.com/openstreetmap-carto/openstreetmap-carto/master/style/addressing.mss',
    roads: 'https://raw.githubusercontent.com/openstreetmap-carto/openstreetmap-carto/master/style/roads.mss',
  },
  categoryCount: rows.length, mismatchCategoryCount: mismatches.length, rows, mismatches,
};
fs.mkdirSync('.workspace-artifacts/audit-evidence', { recursive: true });
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-text-style-audit.json', JSON.stringify(report, null, 2) + '\n');
const md = [
  '# OSM 逐图层文字样式审计',
  '',
  `对 ${rows.length} 个有官方文字规则的分类，按每个 OSM 文字级别核对字号、颜色、文字描边、偏移、沿线间距、换行宽度、行距和字重。当前发现 ${mismatches.length} 个分类存在差异。`,
  '',
  '对照的官方源：`stations.mss`、`buildings.mss`、`placenames.mss`、`addressing.mss`、`roads.mss`（当前主分支原始文件）；本地快照位于 `test-fixtures/osm-carto-source/`。',
  '',
  '下表列出每一个有官方文字规则的分类；“通过”表示所有采样级别均与官方源一致。',
  '',
  '| 分类 | 大图层 | 首个文字级别 | 采样级别数 | OSM 文字（字号 / 颜色 / 排列 / 避让） | 当前文字（字号 / 颜色 / 排列 / 避让） | 状态 | 差异字段 |',
  '|---|---|---:|---:|---|---|---|---|',
  ...rows.map((row) => {
    const first = row.samples.find((sample) => sample.mismatch.length || sample.source)?.zoom;
    const sample = row.samples.find((item) => item.expected?.sizePx) || {};
    const formatText = value => value?.sizePx == null ? '' : `${value.sizePx}px / ${value.color ?? '无'} / ${value.position ?? 'center（默认点标记）'} / ${value.collisionGroup ?? '全局'}`;
    const fields = [...new Set(row.mismatches.flatMap((sample) => sample.mismatch.map((m) => m.key)))];
    return `| ${row.id}（${row.name}） | ${row.group} | ${first ?? ''} | ${row.samples.length} | ${formatText(sample.expected)} | ${formatText(sample.actual)} | ${row.mismatches.length ? '需修正' : '通过'} | ${fields.join('、')} |`;
  }),
  '',
  '完整的每个级别、官方来源规则和当前值保存在同目录 JSON；没有官方文字规则的编辑器自定义分类不被当作 OSM 差异。',
];
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-text-style-audit.md', md.join('\n') + '\n');
console.log(JSON.stringify({ categoryCount: rows.length, mismatchCategoryCount: mismatches.length, mismatches: mismatches.map((row) => ({ id: row.id, name: row.name, fields: [...new Set(row.mismatches.flatMap((sample) => sample.mismatch.map((m) => m.key)))] })) }, null, 2));
