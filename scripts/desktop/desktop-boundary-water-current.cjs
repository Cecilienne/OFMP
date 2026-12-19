const {app}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {createNativeInput}=require('../helpers/desktop-native-input.cjs'),root=require('../helpers/project-root.cjs');
const output=path.join(root,'.desktop-test/engineering-recovery-2026-10-29/interactions-'+Date.now());
app.setPath('userData',path.join(output,'profile'));const timer=setTimeout(()=>app.exit(2),600000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents,input=await createNativeInput(wc),run=async expression=>{
  const r=await wc.debugger.sendCommand('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;
 },wait=(ms=120)=>new Promise(r=>setTimeout(r,ms)),results=[];
 const at=(x,y)=>run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
 const click=async selector=>{const p=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(p);await wait();};
 const shot=async name=>{await wait();const r=await run(`(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`);await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage(r)).toPNG());};
 const load=async code=>{await input.keyUp('Shift');await input.keyUp('Control');await run(`(async()=>{document.querySelectorAll('dialog[open]').forEach(d=>d.close());const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:400,height:300};p.extensions.display.lodEnabled=false;p.extensions.display.snap=false;p.extensions.display.objectDragModifier='shift';${code};window.currentFixture=p;await __ofmpLoadProjectForTest(p)})()`);await wait(250);};
 const check=async(name,fn)=>{if(process.env.OFMP_UI_REAL_ONLY&&!name.startsWith('real complex'))return;console.log('START '+name);try{await fn();results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:e.stack});console.error(e.stack);await shot('failure-'+results.length);}console.log(JSON.stringify(results.at(-1)));await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));};
 try{
  await fs.mkdir(output,{recursive:true});win.setSize(1550,1020);wc.setBackgroundThrottling(false);wc.focus();await wait(700);
  await check('water remains cut around stationary island and nested lake during and after an actual drag',async()=>{
   await load(`addFeature(p,'water',[{x:10,y:10},{x:370,y:10},{x:370,y:280},{x:10,y:280}],{id:'water'});addFeature(p,'island',[{x:160,y:100},{x:280,y:100},{x:280,y:220},{x:160,y:220}],{id:'island'});addFeature(p,'water',[{x:190,y:130},{x:230,y:130},{x:230,y:180},{x:190,y:180}],{id:'lake'})`);
   await input.click(await at(10,70));await input.keyDown('Shift');await input.down(await at(10,70));await input.move(await at(40,80),1);await wait();
   const state=await run(`(()=>{const q=new DOMPoint(170,110),water=[...document.querySelectorAll('#scene [data-id="water"] path,#scene path[data-id="water"]')].filter(n=>n.getAttribute('fill')!=='none');return{count:water.length,waterAtIsland:water.some(n=>n.isPointInFill(q)),islandX:currentFixture.nodes[currentFixture.features.find(f=>f.id==='island').nodes[0]].x,waterX:currentFixture.nodes[currentFixture.features.find(f=>f.id==='water').nodes[0]].x}})()`);
   assert.ok(state.count>0);assert.equal(state.waterAtIsland,false,JSON.stringify(state));assert.equal(state.islandX,160);assert.ok(state.waterX>20);
   await shot('water-during-drag');await input.up(await at(40,80));await input.keyUp('Shift');await wait();await shot('water-after-drag');
  });
  await check('delete a selected project layer with the real Delete key without deleting its objects',async()=>{
   await load(`const f=addFeature(p,'custom_polygon',[{x:100,y:100},{x:220,y:100},{x:220,y:210},{x:100,y:210}],{style:{color:'#aa2277'}});const{saveObjectAsLayer}=await import('./src/editor/model/project-layers.js');window.customLayer=saveObjectAsLayer(p,f,{group:'用地',name:'保留形状'}).layer.id`);
   const id=await run('customLayer');await click(`[data-category="${id}"] .layer-name`);await input.key('Delete');await wait();
   assert.equal(await run('currentFixture.extensions.customLayers.length'),0);assert.equal(await run('currentFixture.features.length'),1);assert.equal(await run('currentFixture.features[0].category'),'custom_polygon');
   await shot('deleted-project-layer-kept-object');
  });
  await check('moving an island updates both the former and current holes during native dragging',async()=>{
   await load(`addFeature(p,'water',[{x:10,y:10},{x:330,y:10},{x:330,y:280},{x:10,y:280}],{id:'water'});addFeature(p,'island',[{x:160,y:100},{x:350,y:100},{x:350,y:220},{x:160,y:220}],{id:'island'})`);
   await input.click(await at(350,140));await input.keyDown('Shift');await input.down(await at(350,140));await input.move(await at(380,150),1);await wait();
   const fill=await run(`(()=>{const water=[...document.querySelectorAll('#scene [data-id="water"] path,#scene path[data-id="water"]')].filter(n=>n.getAttribute('fill')!=='none'),at=(x,y)=>water.some(n=>n.isPointInFill(new DOMPoint(x,y)));return{old:at(170,150),now:at(210,150)}})()`);const state=await run(`({nodes:currentFixture.features.map(f=>[f.id,currentFixture.nodes[f.nodes[0]]]),input:__ofmpInputDebug()})`);console.log(JSON.stringify({fill,state}));assert.equal(fill.old,true,JSON.stringify({fill,state}));assert.equal(fill.now,false);await shot('island-during-drag');await input.up(await at(380,150));await input.keyUp('Shift');
  });
  await check('three presets use the true butt footprint at joined ground-road terminals',async()=>{
   for(const style of ['osm','gray','dark']){
    await load(`const{stylePreset}=await import('./src/editor/model/style-resource.js'),{applyStyleBundle}=await import('./src/editor/model/style-io.js');applyStyleBundle(p,stylePreset('${style}'));addFeature(p,'street',[{x:40,y:150},{x:360,y:150}],{id:'through',level:0,style:{widthM:14}});addFeature(p,'building',[{x:150,y:80},{x:250,y:80},{x:250,y:220},{x:150,y:220}],{level:1});addFeature(p,'street',[{x:200,y:30},{x:200,y:150}],{id:'branch',level:2,style:{widthM:8}})`);
    const mask=await run('document.querySelector("[data-ground-mask=branch]")?.outerHTML');if(!mask)await fs.writeFile(path.join(output,'ground-'+style+'.svg'),await run('document.getElementById("map").outerHTML'));assert.ok(mask,style);assert.ok(!mask.includes('stroke-linecap="round"'),style+' terminal footprint retained round cap');assert.ok(!mask.includes('<circle cx="200" cy="150"'),style+' terminal disk retained');await shot('ground-terminal-'+style);
   }
  });
  await check('administrative face hover previews add/remove edges and click toggles the entire face',async()=>{
   await load(`p.extent={width:240,height:160};p.extensions.display.maxZoom={label_suburb:24};addFeature(p,'label_suburb',[{x:50,y:65}],{id:'place',name:'行政测试'});const e=(id,a,b)=>addFeature(p,'boundary_local',[a,b],{id});e('a',{x:10,y:15},{x:110,y:15});e('b',{x:110,y:15},{x:110,y:115});e('c',{x:110,y:115},{x:10,y:115});e('d',{x:10,y:115},{x:10,y:15});e('e',{x:110,y:15},{x:210,y:15});e('f',{x:210,y:15},{x:210,y:115});e('g',{x:210,y:115},{x:110,y:115});const{setAdminRelation}=await import('./src/editor/model/administrative-boundaries.js');for(const id of ['a','b','c','d'])setAdminRelation(p,p.features[0],p.features.find(f=>f.id===id),true)`);
   const originalRelations=await run('currentFixture.relations.filter(r=>r.a==="place").map(r=>r.b).sort()');
   await input.click(await at(50,65));await wait();
   if(!await run('!!document.querySelector("[data-admin-relations]")?.getClientRects().length'))await click('.property-tabs [data-tab="properties"]');
   await click('[data-admin-relations]');await input.move(await at(160,65));await wait();
   assert.equal(await run('document.querySelector("[data-admin-face]")?.getAttribute("fill")'),'#35eb9a');
   assert.equal(await run('document.querySelector("[data-admin-edge=b]")?.getAttribute("stroke")'),'#f15b65');
   await shot('administrative-face-add-preview');await input.click(await at(160,65));await wait();
   assert.equal(await run('currentFixture.relations.some(r=>r.a==="place"&&r.b==="b")'),false,'shared interior boundary remained associated');
   assert.deepEqual(await run(`(async()=>{const{administrativeProblems}=await import('./src/editor/model/administrative-boundaries.js');return administrativeProblems(currentFixture,currentFixture.features.find(f=>f.id==='place'))})()`),[]);
   assert.equal(await run('document.querySelector("[data-admin-face]")?.getAttribute("fill")'),'#f15b65');
   await shot('administrative-face-remove-preview');await input.click(await at(160,65));await wait();
   assert.deepEqual(await run('currentFixture.relations.filter(r=>r.a==="place").map(r=>r.b).sort()'),originalRelations);
  });
  await check('building-fit slider changes preview, remembers its value and preserves native click output',async()=>{
   await load(`p.extent={width:100,height:100};p.extensions.smartFill={mode:'land',landLayer:'park',land:{ignoreLowRoads:false,excludeLand:false,excludeBuildings:true,buildingGap:0,buildingClearance:0,setback:0,randomness:0,minWidth:0}};addFeature(p,'building',[{x:0,y:10},{x:10,y:10},{x:10,y:30},{x:0,y:30}]);addFeature(p,'building',[{x:0,y:50},{x:15,y:50},{x:15,y:70},{x:0,y:70}])`);
   await click('[data-category=park] .layer-name');await click('#fillTool');await click('.fill-advanced summary');
   assert.equal(await run('document.querySelector("[data-fill-option=buildingFit]").value'),'0.5');
   await click('[data-fill-option=buildingFit]');await fs.writeFile(path.join(output,'building-fit-options.png'),(await wc.capturePage()).toPNG());
   const shapes={};
   for(const [name,key] of [['simple','Home'],['strict','End']]){
    await click('[data-fill-option=buildingFit]');await input.key(key);await input.key('Tab');
    assert.equal(await run('Number(document.querySelector("[data-fill-option=buildingFit]").value)'),name==='simple'?0:1);
    await input.move(await at(50,50));for(let i=0;i<300;i++){if(await run('!!document.querySelector("[data-fill-preview=land]")'))break;await wait(25);}
    shapes[name]=await run('document.querySelector("[data-fill-preview=land]")?.getAttribute("d")');assert.ok(shapes[name]);await shot('building-fit-'+name);
   }
   assert.notEqual(shapes.simple,shapes.strict,'slider did not change visible land outline');
   assert.equal(await run('currentFixture.extensions.smartFill.land.buildingFit'),1);
   await click('#fillTool');await click('#fillTool');assert.equal(await run('Number(document.querySelector("[data-fill-option=buildingFit]").value)'),1,'closing fill lost fit memory');
   await click('[data-fill-option=excludeBuildings]');assert.ok(await run('document.querySelector("[data-fill-option=buildingFit]").disabled'),'fit control remains active when buildings are not excluded');
  });
  if(!process.env.OFMP_UI_SKIP_FILL)await check('real complex save land preview/commit is stable at four building gaps',async()=>{
   const raw=await fs.readFile('C:/Users/18169/Downloads/玭城.ofmp','utf8');await run(`window.currentFixture=${raw};__ofmpLoadProjectForTest(currentFixture)`);
   const center=()=>run(`(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
   for(let i=0;i<100;i++){const z=await run('Math.log2(document.getElementById("map").getScreenCTM().a*156543.033928)');if(Math.floor(z)===18)break;await input.wheel(await center(),z<18?-100:100);}
   await click('#layerSearch');await wc.debugger.sendCommand('Input.insertText',{text:'绿地'});await click('[data-category=park] .layer-name');await click('#fillTool');
   assert.equal(await run('document.getElementById("map").dataset.tool'),'fill');
   for(const key of ['ignoreLowRoads','excludeBuildings'])if(!await run(`document.querySelector('[data-fill-option=${key}]').checked`))await click(`[data-fill-option=${key}]`);
   for(const[x,y]of [[13900,12100],[13993.859,12004.362],[13965,11672.288],[14525.01,11493.14]]){
    for(let i=0;i<60;i++){const a=await at(x,y),b=await center(),dx=b.x-a.x,dy=b.y-a.y;if(Math.hypot(dx,dy)<4)break;await input.drag(b,{x:b.x+Math.max(-220,Math.min(220,dx)),y:b.y+Math.max(-180,Math.min(180,dy))},{button:'middle',steps:5});}
    console.log(JSON.stringify(await run(`({tool:document.getElementById('map').dataset.tool,tab:document.querySelector('.property-tabs .active')?.textContent,status:document.querySelector('[data-fill-status]')?.textContent,target:${JSON.stringify({x,y})}})`)));
    await input.move(await at(x,y));let ready=false;for(let i=0;i<1500;i++){if(await run('!!document.querySelector("[data-fill-preview=land]")')){ready=true;break;}await wait(40);}assert.ok(ready,'no fill at '+x+','+y);
    if(x===13993.859){
     await click('.fill-advanced summary');
     for(const [name,count] of [['simple',0],['strict',20],['moderate',10]]){
      await click('[data-fill-option=buildingFit]');await input.key('Home');for(let i=0;i<count;i++)await input.key('ArrowRight');await input.key('Tab');
      assert.equal(await run('Number(document.querySelector("[data-fill-option=buildingFit]").value)'),count/20);
      await input.move(await at(x,y));for(let i=0;i<500;i++){if(await run('!!document.querySelector("[data-fill-preview=land]")'))break;await wait(30);}assert.ok(await run('!!document.querySelector("[data-fill-preview=land]")'),JSON.stringify(await run(`({name:'${name}',status:document.querySelector('[data-fill-status]')?.textContent,tool:document.getElementById('map').dataset.tool,options:currentFixture.extensions.smartFill,active:document.activeElement?.outerHTML})`)));
      await shot('real-building-fit-'+name);
     }
    }
    const before=await run('currentFixture.features.length'),previewPath=await run('document.querySelector("[data-fill-preview=land]").getAttribute("d")');
    await shot('real-land-'+x);await input.click(await at(x,y));for(let i=0;i<500;i++){if(await run('currentFixture.features.length>'+before))break;await wait(40);}assert.ok(await run('currentFixture.features.length>'+before));
    const actual=await run(`(()=>{const f=currentFixture.features.at(-1);return[f.nodes,...(f.holes||[])].map(r=>r.map(id=>({x:currentFixture.nodes[id].x,y:currentFixture.nodes[id].y})))})()`);
    const expected=previewPath.split('Z').filter(s=>s.trim()).map(part=>{const r=[...part.matchAll(/[ML]([^, ]+),([^MLZ ]+)/g)].map(m=>({x:Number(m[1]),y:Number(m[2])}));if(r.length>1&&Math.hypot(r[0].x-r.at(-1).x,r[0].y-r.at(-1).y)<1e-6)r.pop();return r;});
    assert.deepEqual(actual,expected,'committed land differs from the visible preview');
    await fs.writeFile(path.join(output,'land-'+x+'.json'),JSON.stringify({point:{x,y},preview:expected,actual}));
    if(x===13900){const area=await run(`(()=>{const f=currentFixture.features.at(-1),p=f.nodes.map(id=>currentFixture.nodes[id]);return Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a.x*b.y-b.x*a.y},0))/2})()`);assert.ok(area>2000,'broad empty room fragmented to '+area+'m²');}
   }
  });
  console.log(JSON.stringify({output,results}));clearTimeout(timer);app.exit(results.every(x=>x.pass)?0:1);
 }catch(e){console.error(e);clearTimeout(timer);app.exit(1);}
}));require('../../electron/main.cjs');
