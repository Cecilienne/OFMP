const projectRoot = require("../helpers/project-root.cjs");
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.join(projectRoot),output=path.join(root,'.desktop-test','saved-width-'+Date.now());
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.setPath('userData',path.join(output,'profile'));
const timer=setTimeout(()=>app.exit(2),120000);
app.whenReady().then(async()=>{
  await fs.mkdir(output,{recursive:true});
  const {drawing}=await import("../../src/editor/render/render.js");
  const {deriveSmartProject}=await import("../../src/smart-roads/model/derived-project.js");
  const fixture=JSON.parse(await fs.readFile(path.join(root,'test-fixtures/road-width-saved-overrides.ofmp.json'),'utf8'));
  const saved=JSON.parse(await fs.readFile(process.env.OFMP_WIDTH_SAVE||'C:/Users/18169/Downloads/pinchen.ofmp','utf8'));
  const win=new BrowserWindow({show:false,useContentSize:true,width:1000,height:650});
  const evidence=[];
  for(const z of [12,14,15,17]){
    const scale=2**z/156543.033928;
    // Preserve the saved coordinates and paints. Each crop shows the actual
    // stored road, rather than rebuilding a clean profile from panel values.
    const sources=fixture.features.filter(f=>f.extensions?.smartRoad?.enabled);
    const panes=sources.map((f,i)=>{
      const q=fixture.nodes[f.nodes[Math.floor(f.nodes.length/2)]];
      const viewport={x:q.x-480/scale,y:q.y-115/scale,w:960/scale,h:230/scale};
      return `<div>${i===0?'同宽道路 A':'同宽道路 B（存档中含旧屏幕宽度属性）'} · 双向各 8m / 间隔 1m / Z${z}</div><svg width="960" height="230" viewBox="${viewport.x} ${viewport.y} ${viewport.w} ${viewport.h}">${drawing(fixture,{scale,layoutScale:scale,viewport,labels:false,references:false})}</svg>`;
    }).join('');
    const file=path.join(output,'compare-z'+z+'.html');
    await fs.writeFile(file,`<body style="margin:20px;background:#f2f0e7;font:14px Segoe UI">${panes}</body>`);
    await win.loadFile(file);await new Promise(r=>setTimeout(r,250));
    await fs.writeFile(path.join(output,'compare-z'+z+'.png'),(await win.webContents.capturePage()).toPNG());
    const scene=deriveSmartProject(fixture);
    const childIds=sources.map(f=>scene.smartBands.get(f.id).map(c=>c.id));
    const widths=await win.webContents.executeJavaScript(`(()=>{const ids=${JSON.stringify(childIds)},svgs=[...document.querySelectorAll('svg')];return ids.map((group,i)=>group.map(id=>{const elements=[...svgs[i].querySelectorAll('g')].filter(g=>g.getAttribute('data-smart-child')===id||g.getAttribute('data-id')===id);const paths=elements.flatMap(e=>[...e.querySelectorAll('path')]).filter(p=>p.getAttribute('stroke')==='#f7fabf');if(!paths.length)throw new Error('missing saved path '+id);return Math.min(...paths.map(p=>Number(p.getAttribute('stroke-width'))))*${scale}}))})()`);
    evidence.push({z,widths});
    // Also capture the entire original project around the affected roads.
    const viewport={x:14700-500/scale,y:8900-325/scale,w:1000/scale,h:650/scale};
    const full=path.join(output,'latest-z'+z+'.html');
    await fs.writeFile(full,`<body style="margin:0"><svg width="1000" height="650" viewBox="${viewport.x} ${viewport.y} ${viewport.w} ${viewport.h}">${drawing(saved,{scale,layoutScale:scale,viewport,references:false})}</svg>`);
    await win.loadFile(full);await new Promise(r=>setTimeout(r,300));
    await fs.writeFile(path.join(output,'latest-z'+z+'.png'),(await win.webContents.capturePage()).toPNG());
  }
  await fs.writeFile(path.join(output,'widths.json'),JSON.stringify(evidence,null,2));
  console.log('SAVED_WIDTH_VISUAL',output,JSON.stringify(evidence));
  for(const row of evidence)for(let i=0;i<2;i++)assert.ok(Math.abs(row.widths[0][i]-row.widths[1][i])<1e-7,`Z${row.z} saved roads differ: ${JSON.stringify(row.widths)}`);
  win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e.stack);clearTimeout(timer);app.exit(1)});
