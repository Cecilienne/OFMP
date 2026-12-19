import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const base='.desktop-test/editor-round-2026-10-31',destination='.workspace-artifacts/audit-evidence/editor-round-2026-10-31';
await fs.mkdir(destination,{recursive:true});
const records={};
for(const [key,file]of Object.entries({editor:'native-round-after-rollback.log',facilities:'native-existing-statistical.log',city:'native-city-statistical.log'})){
 const lines=(await fs.readFile(path.join(base,file),'utf8')).trim().split(/\r?\n/),record=JSON.parse(lines.findLast(line=>line.startsWith('{"output"')));
 assert.ok(record.results.length&&record.results.every(r=>r.pass),file);assert.deepEqual(record.errors,[],file);
 const folder=path.join(destination,key);await fs.mkdir(folder,{recursive:true});
 for(const name of await fs.readdir(record.output))if(name.endsWith('.png')||name==='results.json')await fs.copyFile(path.join(record.output,name),path.join(folder,name));
 await fs.copyFile(path.join(base,file),path.join(destination,key+'-native.log'));records[key]=record;
}
for(const file of ['full-statistical-final.log','statistical-final-targeted.log','performance.json','facility-catalog-sync.json','style-rollback.json','release-verify.json','packaged-final.log','shop-host-statistics.json','shop-host-city-validation.json','clothes-row-replay.log','clothes-statistical-replay.log'])await fs.copyFile(path.join(base,file),path.join(destination,file));
await fs.writeFile(path.join(destination,'native-results.json'),JSON.stringify(records,null,2)+'\n');
await fs.writeFile(path.join(destination,'README.md'),`# 本轮验收证据\n\n- editor：三样式 SVG 导入、样式回退检查、失败工具状态、右键菜单与快捷键、行政关系、正交、两种填充的边界开关，共 ${records.editor.results.length} 组。\n- facilities：设施、范围、已有设施抑制、预览与提交、实际 OSM 样区，共 ${records.facilities.results.length} 组。\n- city：真实存档副本整城散布、近景及多种街区、信号灯与公交站，共 ${records.city.results.length} 组。\n- performance.json：同图成对计算耗时与等价性检查。\n- full-after-rollback.log：回退后的完整自动测试。\n- style-rollback.json：按用户要求回退样式，保留图标页与 SVG 渲染的文件核对。\n- packaged-final.log：实际 EXE 通过启动文件及再次打开文件检查。\n\n图片为原生界面截图。商场中央比例属于绘图校准，不能视为真实室内店铺平面。旧的过度内收结果未收入当前结果目录。\n`);
console.log(JSON.stringify({destination,groups:Object.values(records).reduce((n,r)=>n+r.results.length,0),city:records.city.output}));
