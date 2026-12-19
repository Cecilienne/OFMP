const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const{app}=require('electron'),root=require('../helpers/project-root.cjs'),{createNativeInput}=require('../helpers/desktop-native-input.cjs');
const out=path.join(root,'.desktop-test/engineering-refinements-current');
app.setPath('userData',path.join(out,'profile'));
const timer=setTimeout(()=>app.exit(2),120000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents,input=await createNativeInput(wc),run=c=>wc.executeJavaScript(c),wait=(ms=100)=>new Promise(r=>setTimeout(r,ms));
 const control=async s=>{await run(`document.querySelector(${JSON.stringify(s)}).scrollIntoView({block:'nearest'})`);await input.click(await run(`(()=>{const r=document.querySelector(${JSON.stringify(s)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`));};
 const at=(x,y)=>run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
 const shot=async name=>{
  await fs.writeFile(path.join(out,name+'.png'),(await wc.capturePage()).toPNG());
  if(name.startsWith('road-layout')){
   const rect=await run(`(()=>{const r=document.querySelector('.inspector').getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`);
   await fs.writeFile(path.join(out,name+'-panel.png'),(await wc.capturePage(rect)).toPNG());
  }
 };
 const errors=[];wc.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message);});
 try{
  await fs.mkdir(out,{recursive:true});win.setSize(1550,1100);win.setIgnoreMouseEvents(true);wc.focus();await wait(400);
  await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:700};p.extensions.display.lodEnabled=false;
   addFeature(p,'primary',[{x:70,y:350},{x:930,y:350}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:10,backwardWidth:10,medianWidth:2,sideLeft:true,sideRight:true,sidewalkLeft:true,sidewalkRight:true,cycleLeft:true,cycleRight:true}}});await window.__ofmpLoadProjectForTest(p);})()`);
  assert.equal(await run(`document.getElementById('freeTransformTool').disabled`),true);
  await control('#layerList [data-category=primary] .layer-name');await control('[data-tool=select]');
  await input.drag(await at(50,300),await at(950,400));await control('#properties [data-tab=road]');await shot('road-layout');
  assert.equal(await run(`document.getElementById('freeTransformTool').disabled`),false);
  const layouts=[];win.setSize(2000,1100);await wait(150);
  for(const width of[240,320,440]){
   const handle=await run(`(()=>{const r=document.querySelector('.sidebar-resizer.right').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+200,width:document.querySelector('.inspector').getBoundingClientRect().width}})()`);
   await input.drag(handle,{x:handle.x+handle.width-width,y:handle.y});
   const rows=await run(`Array.from(document.querySelectorAll('.smart-road-controls > label')).filter(e=>!e.hidden).map(e=>{const r=e.getBoundingClientRect();return{key:e.querySelector('[data-smart-road]').dataset.smartRoad,y:r.y+r.height/2,height:r.height,width:r.width,overflow:e.scrollWidth>e.clientWidth+1}})`);
   for(const [a,b]of[['sideLeft','sideRight'],['sidewalkLeft','sidewalkRight'],['cycleLeft','cycleRight']])assert.ok(Math.abs(rows.find(r=>r.key===a).y-rows.find(r=>r.key===b).y)<.6);
   assert.ok(rows.filter(r=>/Left|Right/.test(r.key)).every(r=>!r.overflow),JSON.stringify(rows));
   const unique=rows.filter((r,i)=>!i||r.y!==rows[i-1].y),gaps=unique.slice(1).map((r,i)=>r.y-unique[i].y-r.height/2-unique[i].height/2);
   assert.ok(gaps.every(gap=>Math.abs(gap-12)<1),JSON.stringify({width,rows,gaps}));
   layouts.push({width,rows,gaps});await shot('road-layout-'+width);
  }
  await input.click(await run(`(()=>{const r=document.querySelector('.sidebar-resizer.right').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+200}})()`),{count:2});
  if(process.env.OFMP_ENGINEERING_CASE==='layout'){clearTimeout(timer);app.exit(0);return;}
  await input.key('e');await input.key('q');
  await control('#properties [data-tab=engineering]');
  await control('#engineeringQuick-radius');
  const before=await run(`({id:document.activeElement.id,value:document.activeElement.value})`);
  const start=await at(500,500);await input.drag(start,{x:start.x+40,y:start.y+25},{button:'middle'});
  assert.equal(await run(`document.activeElement.id`),before.id);
  assert.equal(await run(`document.activeElement.value`),before.value);
  await input.key('Tab');await input.key('Escape');
  await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;
   addFeature(p,'street',[{x:100,y:300},{x:900,y:300}]);addFeature(p,'metro',[{x:100,y:550},{x:900,y:550}]);await window.__ofmpLoadProjectForTest(p);})()`);
  await control('#layerList [data-category=metro] .layer-name');await input.key('e');await input.key('q');
  const toggleSmart=async()=>{await control('#snapToolbar');await control('.popup-menu > button:nth-child(2)');};
  if(!await run(`document.getElementById('snapSmart').checked`))await toggleSmart();
  const cursor=()=>run(`(()=>{const e=document.querySelector('[data-engineering-quick-preview] circle:last-child');return{x:+e.getAttribute('cx'),y:+e.getAttribute('cy')}})()`);
  await input.move(await at(350,303));await wait();assert.ok(Math.abs((await cursor()).y-303)<1,'metro must not attach to road');
  await input.move(await at(350,553));await wait();assert.ok(Math.abs((await cursor()).y-550)<.1,'metro can attach to metro');
  await toggleSmart();await input.move(await at(355,303));await wait();assert.ok(Math.abs((await cursor()).y-300)<.1,'disabling smart compatibility restores ordinary cross-category snapping');
  await toggleSmart();
  await shot('metro-snap-policy');
  await input.click(await at(150,400));await input.click(await at(360,400));await input.move(await at(570,530));await wait();
  assert.equal(await run(`document.activeElement.getAttribute('aria-label')`),'参考圆半径');
  await input.keyDown('Control');await input.key('a');await input.keyUp('Control');await input.key('5',{text:'5'});
  const panAt=await at(650,650);await input.drag(panAt,{x:panAt.x+35,y:panAt.y-20},{button:'middle'});
  assert.equal(await run(`document.activeElement.getAttribute('aria-label')`),'参考圆半径');
  assert.equal(await run(`document.activeElement.value`),'5');
  await input.key('0',{text:'0'});await input.move({x:panAt.x+40,y:panAt.y-20});await input.key('0',{text:'0'});
  assert.equal(await run(`document.activeElement.value`),'500');await input.key('Enter');
  for(const scale of[1,100,1000]){
   await run(`(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:${1000*scale},height:${800*scale}};p.extensions.display.lodEnabled=false;await window.__ofmpLoadProjectForTest(p);})()`);
   await input.key('e');await input.key('q');
   for(const [x,y]of[[150,400],[360,400],[570,530],[760,390],[880,600]])await input.click(await at(x*scale,y*scale));
   await input.key('Tab');await wait(250);
   assert.equal(await run(`document.querySelector('[data-engineering-guide=quick]').classList.contains('active')`),false,`finish scale ${scale}`);
   assert.ok(await run(`document.querySelectorAll('[data-engineering-handle]').length`)>4,`references scale ${scale}`);
   await shot('long-finished-'+scale);
  }
  await run(`(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:50000,height:30000};p.extensions.display.lodEnabled=false;await window.__ofmpLoadProjectForTest(p);})()`);
  await input.key('e');await input.key('q');
  for(let i=0;i<80;i++)await input.click(await at(2500+i*550,15000+Math.sin(i/8)*3000),{settle:20});
  const started=Date.now();await input.key('Tab');await wait(150);
  assert.equal(await run(`document.querySelector('[data-engineering-guide=quick]').classList.contains('active')`),false);
  const {dialog}=require('electron'),oldSave=dialog.showSaveDialog,savePath=path.join(out,'many-node-route.ofmp');
  dialog.showSaveDialog=async()=>({canceled:false,filePath:savePath});await control('#save');await wait(250);dialog.showSaveDialog=oldSave;
  const saved=JSON.parse(await fs.readFile(savePath,'utf8')),references=Object.values(saved.extensions.engineeringGuides).flat();
  assert.ok(references.length>=79,'Completed long sketch must be persisted as ordinary references');
  await shot('many-nodes-finished');
  await fs.writeFile(path.join(out,'results.json'),JSON.stringify({passed:true,errors,layouts,references:references.length,finishAndSaveMs:Date.now()-started},null,2));assert.equal(errors.length,0,errors.join('\n'));
  clearTimeout(timer);app.exit(0);
 }catch(e){console.error(e,errors);await shot('failure').catch(()=>{});clearTimeout(timer);app.exit(1);}
}));
if(process.env.OFMP_PLATFORM_PACKAGE_ROOT)require(path.join(process.env.OFMP_PLATFORM_PACKAGE_ROOT,'electron/main.cjs'));
else require('../../electron/main.cjs');
