import fs from 'node:fs';
import { displayAudit } from "../audit/osm-layer-rules.mjs";
const file='assets/style-presets/osm-carto.style';
const bundle=JSON.parse(fs.readFileSync(file,'utf8'));
const audit=displayAudit();
for (const row of audit) if (row.status==='authored' && row.minZoom!=null) bundle.display.minZoom[row.id]=row.minZoom;
fs.writeFileSync(file,JSON.stringify(bundle,null,2)+'\n');
fs.mkdirSync('.workspace-artifacts/audit-evidence',{recursive:true});
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-layer-display-levels.json',JSON.stringify(audit,null,2)+'\n');
const cell=(v)=>String(v??'—').replaceAll('|','\\|').replaceAll('\n',' ');
const report = ['# OSM 图层显示级别审计','',
  '阈值取自 test-fixtures/osm-carto-source/project.mml 与 .mss 的实际规则。带 way_pixels、score 或人口条件的条目保留条件说明；no-carto-symbol 与 editor-only 不使用推测值。','',
  '|图层|几何|首个级别|状态|来源/限制|','|---|---|---:|---|---|',
  ...audit.map(r=>`|${cell(r.id)}|${cell(r.geometry)}|${cell(r.minZoom)}|${cell(r.status)}|${cell(r.source||r.note)}|`),''].join('\n');
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-layer-display-levels.md',report);
console.log(JSON.stringify({authored:audit.filter(r=>r.status==='authored').length, unresolved:audit.filter(r=>r.status!=='authored').length},null,2));

