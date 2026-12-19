const projectRoot = require("../helpers/project-root.cjs");
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, ".desktop-test", 'paired-width-' + Date.now());
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(()=>app.exit(2),90000);
app.whenReady().then(async()=>{
  await fs.mkdir(output,{recursive:true});
  const {createProject,addFeature}=await import("../../src/editor/model/model.js");
  const {applyRoadProfile,roadProfile}=await import("../../src/smart-roads/model/profile.js");
  const {applyStyleBundle,builtInStylePreset}=await import("../../src/editor/model/style-io.js");
  const {drawing}=await import("../../src/editor/render/render.js");
  const win=new BrowserWindow({show:false,useContentSize:true,width:1000,height:600});
  const evidence=[];
  for(const z of [12,14,15,16,17]){
    const scale=2**z/156543.033928,p=createProject();
    p.extent={width:1000/scale,height:600/scale};
    applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});p.extensions.display.lodEnabled=false;
    const sources=[];
    for(const [row,widths] of [[0,[22,22]],[1,[4,40]],[2,[40,4]],[3,[8,36]]]){
      const y=(70+row*90)/scale;
      const f=addFeature(p,'secondary',[{x:100/scale,y},{x:900/scale,y}],{name:'总宽44m',style:{widthM:44}});
      applyRoadProfile(p,f,{...roadProfile(f,44),enabled:true,version:2,mode:'undivided',forwardWidth:widths[0],backwardWidth:widths[1],medianWidth:3});sources.push(f);
    }
    const markup=drawing(p,{scale,layoutScale:scale,viewport:{x:0,y:0,w:p.extent.width,h:p.extent.height},labels:false});
    const file=path.join(output,'04-paired-z'+z+'.html');
    await fs.writeFile(file,`<body style="margin:0;overflow:hidden;background:#f2f0e7"><svg width="1000" height="600" viewBox="0 0 ${p.extent.width} ${p.extent.height}">${markup}</svg></body>`);
    await win.loadFile(file);await new Promise(r=>setTimeout(r,350));
    await fs.writeFile(path.join(output,'04-paired-z'+z+'.png'),(await win.webContents.capturePage()).toPNG());
    const measured=await win.webContents.executeJavaScript(`(()=>{const scale=${scale};return ${JSON.stringify(sources.map(f=>f.id))}.map(id=>{const paths=[...document.querySelectorAll('g[data-id="'+id+'"]>path')].filter(e=>e.getAttribute('stroke')==='#f7fabf');const b=paths.map(e=>{const box=e.getBBox(),w=Number(e.getAttribute('stroke-width'))/2;return[box.y-w,box.y+box.height+w]});return(Math.max(...b.map(a=>a[1]))-Math.min(...b.map(a=>a[0])))*scale})})()`);
    evidence.push({z,measured});
  }
  await fs.writeFile(path.join(output,'widths.json'),JSON.stringify(evidence,null,2));
  console.log('PAIRED_WIDTH_EVIDENCE',output,JSON.stringify(evidence));
  for(const row of evidence)for(const width of row.measured)assert.ok(Math.abs(width-row.measured[0])<1e-5,'z'+row.z+': '+row.measured.join(' / '));
  win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e.stack);clearTimeout(timer);app.exit(1)});
