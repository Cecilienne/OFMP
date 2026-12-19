const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{app}=require('electron');
const root=require('../helpers/project-root.cjs'),{createNativeInput}=require('../helpers/desktop-native-input.cjs'),out=path.join(root,'.desktop-test/turnout-platform-round');
app.setPath('userData',path.join(out,'profile'));const timer=setTimeout(()=>app.exit(2),120000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents,input=await createNativeInput(wc),wait=(ms=120)=>new Promise(r=>setTimeout(r,ms)),run=async expression=>{const r=await wc.debugger.sendCommand('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const control=async s=>input.click(await run(`(()=>{const e=document.querySelector(${JSON.stringify(s)});if(!e)throw Error('missing '+${JSON.stringify(s)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`));
 const at=async(x,y)=>run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
 const chord=async key=>{await input.keyDown('Control');await input.key(key);await input.keyUp('Control');await wait();};
 const shot=async name=>fs.writeFile(path.join(out,name+'.png'),(await wc.capturePage()).toPNG());const errors=[],timings=[];wc.on('console-message',(_,level,msg)=>{if(level>=3)errors.push(msg)});
 try{
  await fs.mkdir(out,{recursive:true});win.setSize(1600,1000);win.setIgnoreMouseEvents(true);wc.focus();await wait(600);
  await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1200,height:700};p.extensions.display.lodEnabled=false;p.extensions.display.snap=true;for(const[id,y]of[['a',250],['b',260],['c',270],['d',280]])addFeature(p,'rail',[{x:30,y},{x:1170,y}],{id});window.fixture=p;await __ofmpLoadProjectForTest(p)})()`);await wait(300);
  await input.wheel(await at(600,250),-400);await wait(200);await input.click(await at(600,250));assert.deepEqual(await run('window.__ofmpInputDebug().selected'),['a']);await chord('1');
  assert.ok(await run(`document.querySelector('#properties [data-tab=railway].active')`));assert.ok(await run(`document.querySelector('#railwaySpacing')`));assert.equal(await run(`document.querySelectorAll('[data-railway-lock]').length`),0);await shot('parallel-right-tab');
  await input.key('Escape');await chord('3');await control('#platformLock');await wait();
  assert.equal(await run(`document.querySelector('[data-railway-lock="a"]').getAttribute('stroke')`),'#d45757');
  await chord('2');assert.equal(await run(`document.querySelector('[data-railway-lock="a"]').getAttribute('stroke')`),'#269b70');
  await control('#turnoutLock');await wait();assert.equal(await run(`document.querySelector('[data-railway-lock="a"]').getAttribute('stroke')`),'#d45757');
  await control('#turnoutUnlock');await wait();assert.equal(await run(`document.querySelector('[data-railway-lock="a"]').getAttribute('stroke')`),'#269b70');await shot('independent-turnout-lock');
  await chord('3');assert.equal(await run(`document.querySelector('[data-railway-lock="a"]').getAttribute('stroke')`),'#d45757');await chord('2');
  for(let i=0;i<3;i++){
   await input.move(await at(600,255));await wait(140);assert.ok(await run(`document.querySelector('[data-railway-layout-preview] path')`));
   await shot('duplicate-candidate-'+i);await input.key('Enter');await wait(180);assert.equal(await run(`fixture.features.filter(f=>f.extensions?.railwayTurnout).length`),i+1);
  }
  assert.deepEqual(new Set(await run(`fixture.features.at(-1).extensions.railwayTurnout.sources`)),new Set(['b','c']));
  await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1400,height:700};p.extensions.display.lodEnabled=false;p.extensions.display.snap=false;for(let i=0;i<40;i++)addFeature(p,'rail',Array.from({length:801},(_,j)=>({x:30+j*1340/800,y:180+i*4.8+45*Math.sin(j/800*Math.PI)})),{id:'r'+i});window.fixture=p;await __ofmpLoadProjectForTest(p)})()`);await wait(300);await chord('2');
  for(let i=0;i<12;i++){
   const start=performance.now();await input.move(await at(650+i*3,180+12.5*4.8+45*Math.sin((650+i*3-30)/1340*Math.PI)));
   await run(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);timings.push(performance.now()-start);
   assert.ok(await run(`document.querySelector('[data-railway-layout-preview] path')`));
  }
  await shot('dense-yard-preview');const before=Date.now();await input.key('Enter');await wait(160);const commit=Date.now()-before;
  assert.equal(await run(`fixture.features.filter(f=>f.extensions?.railwayTurnout).length`),1);await shot('dense-yard-generated');
  assert.ok(Math.max(...timings)<1500,JSON.stringify(timings));assert.ok(commit<2000,`commit ${commit}`);assert.equal(errors.length,0,errors.join('\n'));
  await fs.writeFile(path.join(out,'results.json'),JSON.stringify({passed:true,timings,commit,errors},null,2));console.log(JSON.stringify({timings,commit}));clearTimeout(timer);app.exit(0);
 }catch(e){console.error(e);await shot('failure').catch(()=>{});clearTimeout(timer);app.exit(1);}
}));
if(process.env.OFMP_PLATFORM_PACKAGE_ROOT)require(path.join(process.env.OFMP_PLATFORM_PACKAGE_ROOT,'electron/main.cjs'));else require('../../electron/main.cjs');
