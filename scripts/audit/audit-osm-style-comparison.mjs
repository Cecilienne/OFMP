import fs from 'node:fs';
import { categories } from '../../src/editor/model/model.js';
import { sourceCategory, authoredProperties, displayAudit } from './osm-layer-rules.mjs';

const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
const sourceGeometry = new Map(displayAudit().map((row) => [row.id, row]));
const firstSourceLabelZoom = (category) => {
  const mapping = sourceCategory(category);
  for (let zoom = 0; zoom <= 24; zoom++) {
    for (const layer of mapping.layers) {
      const { result } = authoredProperties(mapping, zoom, layer, {
        way_pixels: category.id.startsWith('label_') || category.geometry !== 'point' ? 4096 : 64,
      });
      // OFMP's label object represents Carto text labels. Shield-only rules
      // (the low-zoom place shields) are a different renderer primitive and
      // must not make a text layer appear to start earlier than it can render.
      if (result['text-name']) return zoom;
    }
  }
  return null;
};
const rows = categories.map((category) => {
  const style = bundle.styles[category.id] || {};
  const policy = bundle.policies[category.id] || null;
  const geometry = sourceGeometry.get(category.id);
  const sourceLabelMinZoom = firstSourceLabelZoom(category);
  const label = style.label || {};
  const ranges = bundle.display?.styleRanges?.[category.id] || [];
  const hasStructureTriplet = category.geometry === 'line' &&
    !!style.structureStyles?.ground && !!style.structureStyles?.bridge && !!style.structureStyles?.tunnel;
  const findings = [];
  if (!bundle.styles[category.id]) findings.push('缺少样式');
  if (!policy) findings.push('缺少编辑策略');
  if (category.geometry === 'polygon' && category.group === '建筑' && !ranges.length) findings.push('建筑缺少 z14/z15 填充范围');
  if (category.geometry === 'line' && ['路网', '交通路线'].includes(category.group) && !hasStructureTriplet)
    findings.push('地面/桥梁/隧道结构样式不完整');
  if (sourceLabelMinZoom != null && label.minZoom != null && sourceLabelMinZoom !== Number(label.minZoom))
    findings.push(`文字起始级别 ${label.minZoom}≠OSM ${sourceLabelMinZoom}`);
  return {
    id: category.id,
    name: category.name,
    group: category.group,
    geometry: category.geometry,
    osm: category.osm || {},
    sourceStatus: geometry?.status || 'editor-only',
    sourceGeometryMinZoom: geometry?.minZoom ?? null,
    sourceLabelMinZoom,
    configuredLabelMinZoom: label.minZoom ?? null,
    configuredLabelSizePx: label.sizePx ?? null,
    configuredLabelColor: label.color ?? null,
    configuredLabelHaloColor: label.haloColor ?? null,
    configuredLabelPosition: label.position ?? (category.geometry === 'line' ? 'line' : 'center'),
    configuredLabelWeight: label.weight ?? null,
    configuredLabelPriority: label.priority ?? null,
    configuredLabelCollisionGroup: label.collisionGroup ?? null,
    configuredLabelSpacingPx: label.spacingPx ?? null,
    styleRangeCount: ranges.length,
    hasStructureTriplet,
    allowColor: policy?.allowColor ?? null,
    allowStyle: policy?.allowStyle ?? null,
    allowWidth: policy?.allowWidth ?? null,
    findings,
  };
});
const findings = rows.filter((row) => row.findings.length);
const report = {
  sourceStyle: 'assets/style-presets/osm-carto.style',
  source: 'test-fixtures/osm-carto-source',
  categoryCount: rows.length,
  findingsCount: findings.length,
  rows,
  findings,
};
fs.mkdirSync('.workspace-artifacts/audit-evidence', { recursive: true });
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-style-comparison.json', JSON.stringify(report, null, 2) + '\n');
const md = [
  '# OSM 样式逐图层审计',
  '',
  `已逐项检查 ${rows.length} 个分类：OSM 显示起始级别、文字起始级别和文字属性、样式范围、地面/桥梁/隧道结构样式、颜色/样式/宽度编辑策略。`,
  '',
  '| 分类 | 大图层 | 几何 | OSM 几何起始 | OSM 文字起始 | 当前文字起始 | 文字字号 | 文字颜色 | 描边颜色 | 排列 | 字重 | 优先级 | 碰撞组 | 文字间距 | 样式范围 | 结构三态 | 策略 | 发现 |',
  '|---|---|---|---:|---:|---:|---:|---|---|---|---:|---:|---|---:|---:|---|---|---|',
  ...rows.map((row) => `| ${row.id}（${row.name}） | ${row.group} | ${row.geometry} | ${row.sourceGeometryMinZoom ?? ''} | ${row.sourceLabelMinZoom ?? ''} | ${row.configuredLabelMinZoom ?? ''} | ${row.configuredLabelSizePx ?? ''} | ${row.configuredLabelColor ?? ''} | ${row.configuredLabelHaloColor ?? ''} | ${row.configuredLabelPosition ?? ''} | ${row.configuredLabelWeight ?? ''} | ${row.configuredLabelPriority ?? ''} | ${row.configuredLabelCollisionGroup ?? '全局'} | ${row.configuredLabelSpacingPx ?? ''} | ${row.styleRangeCount} | ${row.hasStructureTriplet ? '有' : ''} | ${row.allowColor === null ? '' : `色${row.allowColor ? '可' : '锁'} / 样${row.allowStyle ? '可' : '锁'} / 宽${row.allowWidth ? '可' : '锁'}`} | ${row.findings.join('；')} |`),
  '',
  `自动发现 ${findings.length} 个需要人工确认或修正的差异，完整逐分类数据见同目录的 JSON。editor-only 分类不按 OSM 缺失对象处理。`,
];
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-style-comparison.md', md.join('\n') + '\n');
console.log(JSON.stringify({ categoryCount: rows.length, findingsCount: findings.length, findings: findings.slice(0, 30) }, null, 2));
