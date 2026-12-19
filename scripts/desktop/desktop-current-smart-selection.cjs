const projectRoot = require("../helpers/project-root.cjs");
const {app}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createNativeInput}=require("../helpers/desktop-native-input.cjs");
const output=path.join(projectRoot, ".desktop-test",'current-smart-selection-'+Date.now());
app.setPath('userData',path.join(output,'profile'));
const timer=setTimeout(()=>app.exit(2),60000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents,input=await createNativeInput(wc),run=s=>wc.executeJavaScript(s),wait=(ms=160)=>new Promise(r=>setTimeout(r,ms));
 const failures=[],results=[];
 try{
  await fs.mkdir(output,{recursive:true});
  const load=async()=>{await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display={...p.extensions.display,lodEnabled:false};const f=addFeature(p,'primary',[{x:100,y:350},{x:900,y:350}],{extensions:{smartRoad:{enabled:true,mode:'divided',forwardWidth:16,backwardWidth:16,medianWidth:12}}});connectSmartRoadCrossings(p,f);const other=addFeature(p,'street',[{x:100,y:600},{x:900,y:600}],{extensions:{smartRoad:{enabled:false}}});window.__fixture={source:f.id,other:other.id};const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'smart-select.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(650);};
  const at=(x,y)=>run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`);
  for(const key of ['Shift','Control']){
   await load();const other=await at(400,600),center=await at(400,350),ids=await run('window.__fixture');
   await input.click(other);await input.click(center,{modifiers:[key==='Shift'?'shift':'control']});
   const before=await run('window.__ofmpInputDebug()');
   await input.click(center,{modifiers:[key==='Shift'?'shift':'control']});
   const after=await run('window.__ofmpInputDebug()');
   results.push({key,ids,before,after});
   try{assert.deepEqual(new Set(before.selected),new Set([ids.source,ids.other]));assert.deepEqual(after.selected,[ids.other]);}catch(e){failures.push({key,error:e.message});}
   await wait(120);const image=await wc.capturePage();await fs.writeFile(path.join(output,key+'.png'),image.toPNG());
  }
  for(const kind of ['bridge','tunnel']){
   await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display={lodEnabled:false};const f=addFeature(p,'primary',[{x:100,y:350},{x:500,y:350},{x:900,y:350}],{extensions:{smartRoad:{enabled:true,mode:'divided',forwardWidth:16,backwardWidth:16,medianWidth:60}}});connectSmartRoadCrossings(p,f);const child=p.features.find(g=>g.extensions?.smartPart?.band==='forward');child.spans=[{id:'test-span',kind:'${kind}',level:1,from:child.nodes[0],to:child.nodes[1]}];window.__fixture={child:child.id,y:p.nodes[child.nodes[0]].y};const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'span.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(650);
   const fixture=await run('window.__fixture');await input.click(await at(300,fixture.y));
   const state=await run('window.__ofmpInputDebug()');results.push({kind,state});
   try{assert.equal(state.selectedSpan?.spanId,'test-span');assert.equal(state.selectedSpan?.featureId,fixture.child);}catch(e){failures.push({kind,error:e.message});}
  }
  await fs.writeFile(path.join(output,'results.json'),JSON.stringify({results,failures},null,2));
  console.log(failures.length?'CURRENT_SMART_SELECTION_FAIL':'CURRENT_SMART_SELECTION_PASS',JSON.stringify({output,results,failures}));clearTimeout(timer);app.exit(failures.length?1:0);
 }catch(e){console.error(e.stack||e);clearTimeout(timer);app.exit(1);}
}));
require("../../electron/main.cjs");
