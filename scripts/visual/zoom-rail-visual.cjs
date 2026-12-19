const projectRoot = require("../helpers/project-root.cjs");
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const root=path.join(projectRoot), output=path.join(root,'.desktop-test','zoom-rail-'+Date.now());
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.setPath('userData',path.join(output,'profile'));
const stop=setTimeout(()=>app.exit(2),120000);
app.whenReady().then(async()=>{
  await fs.mkdir(output,{recursive:true});
  const {createProject,addFeature,validateProject}=await import("../../src/editor/model/model.js");
  const {builtInStylePreset,applyStyleBundle}=await import("../../src/editor/model/style-io.js");
  const {drawing}=await import("../../src/editor/render/render.js");
  const win=new BrowserWindow({show:false,useContentSize:true,width:1000,height:560,webPreferences:{sandbox:false}});
  async function capture(p,z,name,focus={x:500/(2**z/156543.033928),y:280/(2**z/156543.033928)}) {
    const s=2**z/156543.033928, v={x:focus.x-500/s,y:focus.y-280/s,w:1000/s,h:560/s};
    const markup=drawing(p,{scale:s,layoutScale:s,viewport:v,labels:true});
    const file=path.join(output,name+'.html');
    await fs.writeFile(file,`<body style="margin:0;background:#f2efe9"><svg width="1000" height="560" viewBox="${v.x} ${v.y} ${v.w} ${v.h}">${markup}</svg><div style="position:absolute;left:16px;top:8px;font:14px 'Segoe UI'">${name}</div></body>`);
    await win.loadFile(file);
    await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    const image=await win.webContents.capturePage();
    await fs.writeFile(path.join(output,name+'.png'),image.toPNG());
    if(name.startsWith('rail'))await fs.writeFile(path.join(output,name+'-bridge.png'),image.crop({x:100,y:175,width:800,height:110}).toPNG());
    if(name.startsWith('rail')&&z>=15)await fs.writeFile(path.join(output,name+'-station.png'),image.crop({x:260,y:385,width:480,height:130}).toPNG());
  }
  for(const z of [11.9,12,12.5,12.99,13,13.1,16,18]) {
    const s=2**z/156543.033928,p=createProject();p.extent={width:1000/s,height:560/s};
    applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
    for(const [kind,y] of [['ground',120],['bridge',225],['tunnel',330]])
      addFeature(p,'rail',[{x:110/s,y:y/s},{x:500/s,y:(y-12)/s},{x:890/s,y:y/s}],{structure:kind,level:kind==='bridge'?1:kind==='tunnel'?-1:0});
    addFeature(p,'metro_station',[{x:500/s,y:420/s}],{name:'人民广场地铁车站'});
    await capture(p,z,'rail-z'+z);
  }
  for(const id of ['metro','light_rail'])for(const z of [13.5,14]) {
    const s=2**z/156543.033928,p=createProject();p.extent={width:1000/s,height:560/s};
    applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
    for(const [kind,y] of [['ground',120],['bridge',225],['tunnel',330]])
      addFeature(p,id,[{x:110/s,y:y/s},{x:500/s,y:(y-12)/s},{x:890/s,y:y/s}],
        {structure:kind,level:kind==='bridge'?1:kind==='tunnel'?-1:0});
    await capture(p,z,'rail-'+id+'-z'+z);
  }
  for(const z of [7,8,10,11,12,14,16]) {
    const s=2**z/156543.033928,p=createProject();p.extent={width:1000/s,height:560/s};
    applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
    for(const [id,y] of [['motorway',100],['primary',210],['tertiary',320],['street',430]]) {
      for(const d of [-10,10])addFeature(p,id,[{x:80/s,y:y/s+d},{x:920/s,y:y/s+d}],{style:{widthM:8}});
    }
    await capture(p,z,'road-z'+z);
  }
  const p=validateProject(JSON.parse(await fs.readFile(path.join(root,'.tmp-user-pinchen.ofmp'),'utf8')));
  applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
  for(const z of [10,12,14,16])await capture(p,z,'saved-z'+z,{x:14050,y:11150});
  console.log('ZOOM_RAIL_VISUAL_PASS',output);
  win.destroy();clearTimeout(stop);app.exit(0);
}).catch(e=>{console.error(e.stack);clearTimeout(stop);app.exit(1);});
