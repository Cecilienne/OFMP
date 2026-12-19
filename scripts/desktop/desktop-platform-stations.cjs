const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const{app}=require('electron'),root=require('../helpers/project-root.cjs'),{createNativeInput}=require('../helpers/desktop-native-input.cjs');
const output=path.join(root,'.desktop-test','platform-stations');
app.setPath('userData',path.join(output,'ui-profile'));
const timeout=setTimeout(()=>app.exit(2),300000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents,input=await createNativeInput(wc),run=c=>wc.executeJavaScript(c),wait=(ms=120)=>new Promise(r=>setTimeout(r,ms));
 const control=async selector=>input.click(await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`));
 const at=async p=>run(`(()=>{const p=new DOMPoint(${p.x},${p.y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
 const shot=async name=>fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage()).toPNG());
 const load=async p=>{await run(`window.__ofmpLoadProjectForTest(${JSON.stringify(p)})`);await wait(400);};
 const overview=async()=>{await control('#fit');await wait(200);};
 const zoomTo=async(p,steps=6)=>{await overview();await input.wheel(await at(p),-100*steps);await wait(250);};
 try{
  win.setSize(1640,1100);win.setIgnoreMouseEvents(true);wc.focus();await wait(600);
  const results=[];
  for(const name of ['tokyo','paris-est','shanghai-hongqiao']){
   const p=JSON.parse(await fs.readFile(path.join(output,name+'-input.ofmp'),'utf8'));
   const targets=JSON.parse(await fs.readFile(path.join(output,name+'-targets.json'),'utf8'));
   const geometry=await import('../../src/editor/geometry/alignment/platform.js'),model=await import('../../src/editor/model/platforms.js');
   const rs=model.platformRails(p),usable=[];
   for(const t of targets){const pick=geometry.platformPick(rs,t,'island',50),plan=pick&&geometry.platformPlan(rs,pick,{...geometry.PLATFORM_DEFAULTS.island,length:t.length});
    if(plan&&plan.length>40&&Math.max(...plan.width)>1)usable.push({start:plan.center[0],end:plan.center.at(-1),length:plan.length});}
   await load(p);await control('#platformRailwayTool');
   let count=0;
   for(const target of usable.slice(0,14)){
    await zoomTo(target.start,6);await control('#platformDraw');await input.click(await at(target.start));
    const fraction=0.05,near={x:target.start.x+(target.end.x-target.start.x)*fraction,y:target.start.y+(target.end.y-target.start.y)*fraction};
    await input.move(await at(near));await wait(100);await control('#platformLengthPrompt');
    for(const digit of String(Math.round(target.length)))await input.key(digit,{text:digit});
    await input.key('Enter');await wait(180);
    const actual=await run(`window.__ofmpInputDebug().featureNodes.filter(f=>f.category==='platform_area').length`);
    assert.equal(actual,++count,`${name} platform ${count}`);
    if(count===1||count===6)await shot(name+'-detail-'+count);
   }
   assert.ok(count>=10,`${name}: only ${count} usable station gaps`);
   await overview();await shot(name+'-overview');
   const sample=usable[Math.min(4,usable.length-1)];await zoomTo({x:(sample.start.x+sample.end.x)/2,y:(sample.start.y+sample.end.y)/2},5);
   await shot(name+'-platform-bank');results.push({name,count});console.log(name,count);
   await control('#platformRailwayTool');
  }
  // Compare equal-length, equal-maximum-width layouts at an inspectable scale.
  for(const shape of ['straight','belly']){
   const geometry=await import('../../src/editor/geometry/alignment/platform.js'),model=await import('../../src/editor/model/model.js');
   const p=model.createProject();p.extent={width:1000,height:400};p.extensions.display.lodEnabled=false;
   for(const y of [180,185,190,195,200,205])model.addFeature(p,'rail',[{x:20,y},{x:980,y}]);
   p.extensions.platformTool={mode:'island',island:{...geometry.PLATFORM_DEFAULTS.island,width:12,minWidth:6,maxWidth:12,shape}};
   await load(p);await control('#platformRailwayTool');await zoomTo({x:350,y:192.5},2);await control('#platformDraw');
   await input.click(await at({x:350,y:192.5}));await input.move(await at({x:370,y:192.5}));await control('#platformLengthPrompt');
   for(const digit of '300')await input.key(digit,{text:digit});await input.key('Enter');await wait(250);
   await zoomTo({x:350,y:192.5},4);await shot(shape+'-throat-detail');
   await zoomTo({x:500,y:192.5},3);await shot(shape+'-body-detail');
   await control('#platformRailwayTool');
  }
  await fs.writeFile(path.join(output,'ui-results.json'),JSON.stringify(results,null,2));
  clearTimeout(timeout);app.exit(0);
 }catch(e){console.error(e);await shot('ui-failure').catch(()=>{});clearTimeout(timeout);app.exit(1);}
}));
require('../../electron/main.cjs');
