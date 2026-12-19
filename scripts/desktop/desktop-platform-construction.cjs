const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const{app}=require('electron'),root=require('../helpers/project-root.cjs'),{createNativeInput}=require('../helpers/desktop-native-input.cjs');
const output=path.join(root,'.desktop-test','platform-construction');
app.setPath('userData',path.join(output,'ui-profile'));
const timeout=setTimeout(()=>app.exit(2),360000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents,input=await createNativeInput(wc),run=async expression=>{const r=await wc.debugger.sendCommand('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;},wait=(ms=100)=>new Promise(r=>setTimeout(r,ms));
 const control=async selector=>input.click(await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();if(!r.width)throw Error('hidden: '+${JSON.stringify(selector)});return{x:r.x+r.width/2,y:r.y+r.height/2}})()`));
 const at=async p=>run(`(()=>{const p=new DOMPoint(${p.x},${p.y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
 const shot=async name=>{
  await input.click(await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x+20,y:r.y+20}})()`));
  await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage()).toPNG());
  const crop=await run(`(()=>{const map=document.getElementById('map').getBoundingClientRect(),lines=[...document.querySelectorAll('[data-platform-center]')].map(e=>e.getBoundingClientRect());if(!lines.length)return null;
   const x=Math.max(map.x,Math.min(...lines.map(r=>r.x))-100),y=Math.max(map.y,Math.min(...lines.map(r=>r.y))-100),x2=Math.min(map.right,Math.max(...lines.map(r=>r.right))+100),y2=Math.min(map.bottom,Math.max(...lines.map(r=>r.bottom))+100);
   return{x:Math.ceil(x),y:Math.ceil(y),width:Math.floor(x2-x),height:Math.floor(y2-y)};})()`);
  if(crop?.width>0&&crop.height>0)await fs.writeFile(path.join(output,name+'-crop.png'),(await wc.capturePage(crop)).toPNG());
 };
 const zoomTo=async(p,steps=5)=>{await control('#fit');await wait(120);await input.wheel(await at(p),-100*steps);await wait(180);};
 const setNumber=async(selector,value)=>{await control(selector);await input.keyDown('Control');await input.key('a');await input.keyUp('Control');for(const text of String(value))await input.key(text,{text});await input.key('Tab');assert.equal(await run(`Number(document.querySelector(${JSON.stringify(selector)}).value)`),value);};
 const trackPoint=async(id,x)=>run(`(async()=>{const {measuredPath}=await import('./src/editor/geometry/alignment/turnout.js');const {transverseHit}=await import('./src/editor/geometry/alignment/platform.js');const f=window.__ofmpInputDebug().featureNodes.find(f=>f.id===${JSON.stringify(id)});return transverseHit(measuredPath(f.points),{x:${x},y:0,angle:0},2000);})()`);
 const reports=[];
 try{
  await fs.mkdir(output,{recursive:true});win.setSize(1640,1100);win.setIgnoreMouseEvents(true);wc.focus();await wait(600);
  for(const [name,count,length,width,shape]of [['edited-fish',6,300,12,'belly'],['hongqiao',16,450,12,'straight'],['tokyo',10,300,8,'straight'],['paris-est',15,280,9,'straight'],['fish-belly',5,300,12,'belly'],['curve-fish',6,300,12,'belly'],['curve-fish-terminal',6,440,12,'belly']]){
   if(process.env.OFMP_PLATFORM_CASE&&process.env.OFMP_PLATFORM_CASE!==name)continue;
   await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.name=${JSON.stringify(name+'-constructed')};p.extent={width:2200,height:1050};p.extensions.display.lodEnabled=false;
    p.extensions.platformTool={mode:'island',island:{width:${width},shape:${JSON.stringify(shape)},minWidth:6,maxWidth:${width},radius:300,rate:100,clearance:1.7}};
    const name=${JSON.stringify(name)},end=name==='paris-est'||name.includes('terminal')?1340:2160;
    let ps=name==='tokyo'?Array.from({length:81},(_,i)=>{const x=40+2120*i/80;return{x,y:600+Math.sqrt(8000**2-(x-1100)**2)-Math.sqrt(8000**2-1060**2)}}):[{x:40,y:600},{x:end,y:600}];
    if(name.startsWith('curve-fish')){const terminal=name.includes('terminal'),r=terminal?800:1300,to=terminal?1340:1980,mid=(120+to)/2,half=(to-120)/2;
      ps=Array.from({length:101},(_,i)=>{const x=120+(to-120)*i/100;return{x,y:400+Math.sqrt(r*r-(x-mid)**2)-Math.sqrt(r*r-half*half)}});}
    addFeature(p,'rail',ps);window.fixture=p;await window.__ofmpLoadProjectForTest(p);})()`);await wait(350);
   const initial=await run(`window.__ofmpInputDebug().featureNodes.find(f=>f.category==='rail').id`);
   await input.click(await at(await trackPoint(initial,1000)));await control('#parallelRailwayTool');
   await setNumber('#railwaySpacing',4.8);await setNumber('#railwayCount',count*2-1);await control('#railwayLayoutApply');await wait(200);
   const ids=await run(`window.__ofmpInputDebug().featureNodes.filter(f=>f.category==='rail').sort((a,b)=>a.points[0].y-b.points[0].y).map(f=>f.id)`);
   assert.equal(ids.length,count*2);
   if(name==='edited-fish'){
    const id=ids[2];await run(`(()=>{const f=window.__ofmpInputDebug().featureNodes.find(f=>f.id===${JSON.stringify(id)});window.__editedTrack=f.id;})()`);
    // Fixture preparation intentionally damages one source railway, rather than
    // replacing the station algorithm with a prepared result.
    const {dialog}=require('electron'),oldSave=dialog.showSaveDialog,temp=path.join(output,'edited-source.ofmp');
    dialog.showSaveDialog=async()=>({canceled:false,filePath:temp});await control('#save');await wait(200);dialog.showSaveDialog=oldSave;
    const data=JSON.parse(await fs.readFile(temp,'utf8')),f=data.features.find(f=>f.id===id),a=data.nodes[f.nodes[0]],b=data.nodes[f.nodes.at(-1)];
    f.nodes=[f.nodes[0],...[[750,a.y],[1000,a.y-17],[1260,a.y]].map(([x,y],i)=>{const id='fixture-edit-'+i;data.nodes[id]={x,y};return id;}),f.nodes.at(-1)];
    delete f.extensions?.railwayAlignment;
    await run(`(()=>{const p=${JSON.stringify(data)};window.fixture=p;return __ofmpLoadProjectForTest(p);})()`);await wait(250);
   }
   await control('#platformRailwayTool');
   const durations=[];
   for(let i=0;i<count;i++){
    const startX=name==='paris-est'?1060+(i%4)*8:name.includes('terminal')?1060+(i%2)*8:1050-length/2;
    const a=await trackPoint(ids[i*2],startX),b=await trackPoint(ids[i*2+1],startX),start={x:startX,y:(a.y+b.y)/2};
    await zoomTo(start,5);await control('#platformDraw');await input.click(await at(start));
    await input.move(await at({x:start.x+15,y:start.y}));await wait(100);
    await control('#platformLengthPrompt');
    let entered='';for(const text of String(length)){
     await input.key(text,{text});entered+=text;
     assert.equal(await run(`document.getElementById('platformLengthPrompt').value`),entered,`${name}: progressive length input`);
    }
    const before=Date.now();await input.key('Enter');await wait(160);durations.push(Date.now()-before);
    assert.equal(await run(`window.__ofmpInputDebug().featureNodes.filter(f=>f.category==='platform_area').length`),i+1,`${name} ${i+1}`);
    assert.deepEqual(new Set(await run(`fixture.features.filter(f=>f.extensions?.railwayPlatform).at(-1).extensions.railwayPlatform.tracks`)),new Set([ids[i*2],ids[i*2+1]]),name+' expected host pair '+i);
    for(const id of [ids[i*2],ids[i*2+1]]){
     const q=await trackPoint(id,startX+15);await input.click(await at(q));
     assert.ok((await run('window.__ofmpInputDebug().selected')).includes(id),`${name}: track selection ${i} ${id} `+JSON.stringify(await run('(()=>{const s=window.__ofmpInputDebug();return{tool:s.tool,selected:s.selected,nodes:s.nodes}})()')));
     await control('#platformLock');
     assert.equal(await run(`document.querySelector('[data-railway-lock="${id}"]').getAttribute('stroke')`),'#d45757');
    }
    if(i===3||i===count-1){await zoomTo({x:startX+30,y:start.y},6);await shot(name+'-platform-edges-'+(i+1));}
   }
   await control('#fit');await shot(name+'-overall');
   const centerX=name==='paris-est'||name.includes('terminal')?1200:1050;
   const lo=await trackPoint(ids[0],centerX),hi=await trackPoint(ids.at(-1),centerX),mid={x:centerX,y:(lo.y+hi.y)/2};
   await zoomTo(mid,3);await shot(name+'-station-body');
   await zoomTo({x:centerX-length/2-70,y:mid.y},4);await shot(name+'-throat');
   const {dialog}=require('electron'),previousSave=dialog.showSaveDialog;
   const savePath=path.join(output,name+'-ui.ofmp');
   dialog.showSaveDialog=async()=>({canceled:false,filePath:savePath});
   await control('#save');await wait(350);dialog.showSaveDialog=previousSave;
   await zoomTo({x:centerX,y:mid.y},5);
   const cleanCrop=await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`);
   await control('#platformRailwayTool');await wait(120);
   await fs.writeFile(path.join(output,name+'-clean-detail.png'),(await wc.capturePage(cleanCrop)).toPNG());
   const report={name,count,durations};reports.push(report);
   await fs.writeFile(path.join(output,name+'-ui-results.json'),JSON.stringify(report,null,2));
   console.log(name,count);
  }
  await fs.writeFile(path.join(output,'ui-results.json'),JSON.stringify(reports,null,2));clearTimeout(timeout);app.exit(0);
 }catch(e){console.error(e);await shot('ui-failure').catch(()=>{});clearTimeout(timeout);app.exit(1);}
}));
if(process.env.OFMP_PLATFORM_PACKAGE_ROOT)require(path.join(process.env.OFMP_PLATFORM_PACKAGE_ROOT,'electron','main.cjs'));
else require('../../electron/main.cjs');
