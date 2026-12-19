import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {categories} from "../../src/editor/model/model.js";
const points=JSON.parse(fs.readFileSync('test-fixtures/osm-carto-source/point-audit.json'));
const symbolRoot=path.resolve('..','OFMP-assets-archive','map-symbols');
const manifest=JSON.parse(fs.readFileSync(path.join(symbolRoot,'sources.json')));
const cartoSha=JSON.parse(fs.readFileSync('test-fixtures/osm-carto-source/tree.json')).sha;
const bounds=JSON.parse(fs.readFileSync('test-fixtures/osm-carto-source/icon-bounds.json'));
const rows=categories.filter(c=>c.group==='设施').map(c=>{
  const entry=points.find(e=>e.id===c.id), step=entry?.steps.filter(s=>s.visible).at(-1);
  if(!step)return {id:c.id,name:c.name,missing:true};
  if(!step.file)return {id:c.id,name:c.name,library:'OSM Carto geometry',shape:'circle',size:step.size,
    source:`https://github.com/openstreetmap-carto/openstreetmap-carto/blob/${cartoSha}/amenity-points.mss`,
    note:'官方以 marker-width/circle 定义，按相同参数生成内联 SVG。'};
  const library=step.library||'osm-carto',file=library+'/'+path.basename(step.file);
  const asset=manifest.files.find(f=>f.file===file);
  if(!asset)throw Error('No provenance for '+c.id);
  const hash=createHash('sha256').update(fs.readFileSync(path.join(symbolRoot,file))).digest('hex');
  if(hash!==asset.sha256)throw Error('Icon hash mismatch '+file);
  const source=asset.source||(library==='osm-carto'?`https://github.com/openstreetmap-carto/openstreetmap-carto/blob/${cartoSha}/${step.file}`:
    library==='temaki'?`https://github.com/rapideditor/temaki/blob/main/icons/${path.basename(file)}`:null);
  if(!source)throw Error('Missing source URL '+c.id);
  asset.source=source;
  return {id:c.id,name:c.name,library,file,sha256:hash,source,sourceRule:entry.source,
    ...(entry.iconPreset?{idPreset:entry.iconPreset}:{}),bounds:bounds[step.file],notes:entry.limitations};
});
const missing=rows.filter(r=>r.missing);
if(missing.length)throw Error('Unmatched facilities: '+missing.map(r=>r.id).join(', '));
const report={total:rows.length,unmatched:[],deleted:[],facilities:rows};
fs.mkdirSync('.workspace-artifacts/audit-evidence', { recursive: true });
fs.writeFileSync('.workspace-artifacts/audit-evidence/facility-icons.json',JSON.stringify(report,null,2)+'\n');
fs.writeFileSync(path.join(symbolRoot,'sources.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({total:rows.length,carto:rows.filter(r=>r.library==='osm-carto').length,
  id:rows.filter(r=>r.idPreset).length,geometry:rows.filter(r=>r.shape).length,missing:0,deleted:0}));
