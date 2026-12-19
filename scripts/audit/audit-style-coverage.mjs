import fs from 'node:fs';
import { categories } from '../../src/editor/model/model.js';

const stylePath = 'assets/style-presets/osm-carto.style';
const bundle = JSON.parse(fs.readFileSync(stylePath, 'utf8'));
const styles = bundle.styles || {};
const policies = bundle.policies || {};
const groups = new Map();
const issues = [];

for (const category of categories) {
  if (!groups.has(category.group)) groups.set(category.group, []);
  const style = styles[category.id];
  const policy = policies[category.id];
  if (!style) issues.push({ id: category.id, kind: 'missing-style' });
  if (!policy) issues.push({ id: category.id, kind: 'missing-policy' });
  if (style && policy && !('allowWidth' in policy)) issues.push({ id: category.id, kind: 'missing-width-policy' });
  const textOnly = category.group === '标记' || category.id === 'svg_text' ||
    (category.geometry === 'point' && style?.iconVisible === false && style?.label);
  if (style && category.geometry === 'point' && !textOnly && !style.iconSvg && !style.iconVisible && !style.marker && !style.icon) {
    issues.push({ id: category.id, kind: 'point-without-icon-or-marker' });
  }
  if (style && category.geometry === 'line' && !style.styleRanges && !style.color && !style.widthM && !style.widthPx) {
    issues.push({ id: category.id, kind: 'line-without-paint-or-range' });
  }
  groups.get(category.group).push({
    id: category.id,
    name: category.name,
    geometry: category.geometry,
    hasStyleRanges: Array.isArray(style?.styleRanges),
    hasLabelStyle: !!style?.label,
    allowColor: policy?.allowColor ?? null,
    allowStyle: policy?.allowStyle ?? null,
    allowWidth: policy?.allowWidth ?? null,
  });
}

const catalogIds = new Set(categories.map((category) => category.id));
const orphanStyles = Object.keys(styles).filter((id) => !catalogIds.has(id));
const orphanPolicies = Object.keys(policies).filter((id) => !catalogIds.has(id));
const report = {
  source: stylePath,
  categoryCount: categories.length,
  styleCount: Object.keys(styles).length,
  policyCount: Object.keys(policies).length,
  orphanStyles,
  orphanPolicies,
  issues,
  groups: Object.fromEntries([...groups].map(([name, entries]) => [name, {
    count: entries.length,
    point: entries.filter((entry) => entry.geometry === 'point').length,
    line: entries.filter((entry) => entry.geometry === 'line').length,
    polygon: entries.filter((entry) => entry.geometry === 'polygon').length,
    labelStyles: entries.filter((entry) => entry.hasLabelStyle).length,
    entries,
  }])),
};

fs.mkdirSync('.workspace-artifacts/audit-evidence', { recursive: true });
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-style-coverage.json', JSON.stringify(report, null, 2) + '\n');
const lines = [
  '# OSM 样式覆盖审计',
  '',
  `来源：\`${stylePath}\`。分类 ${report.categoryCount} 个，样式 ${report.styleCount} 个，策略 ${report.policyCount} 个。`,
  '',
  '| 大图层 | 分类数 | 点 | 线 | 面 | 含文字样式 |',
  '|---|---:|---:|---:|---:|---:|',
  ...Object.entries(report.groups).map(([name, group]) => `| ${name} | ${group.count} | ${group.point} | ${group.line} | ${group.polygon} | ${group.labelStyles} |`),
  '',
  `孤立样式：${orphanStyles.length}；孤立策略：${orphanPolicies.length}；审计问题：${issues.length}。`,
  '',
  '本报告检查每个分类是否有唯一的 `.style` 样式和策略、几何类型是否有对应绘制信息，以及没有遗留的孤立样式；它不把 OSM Carto 的数据库 SQL 派生对象误算成缺失分类。',
];
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-style-coverage.md', lines.join('\n') + '\n');
console.log(JSON.stringify({
  source: stylePath,
  categoryCount: report.categoryCount,
  styleCount: report.styleCount,
  policyCount: report.policyCount,
  orphanStyles: orphanStyles.length,
  orphanPolicies: orphanPolicies.length,
  issues: issues.length,
  groups: Object.fromEntries(Object.entries(report.groups).map(([name, group]) => [name, group.count])),
}, null, 2));
