const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const root = require('../helpers/project-root.cjs');
const output = path.join(root, '.desktop-test', 'driving-side-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc=win.webContents, run=code=>wc.executeJavaScript(code), input=await createNativeInput(wc), results=[];
  const wait=(ms=160)=>new Promise(resolve=>setTimeout(resolve,ms));
  const at=(x,y)=>run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`);
  const button=async selector=>{const q=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(q);await wait();};
  const textButton=async(text,scope='body')=>{const q=await run(`(()=>{const e=[...document.querySelector(${JSON.stringify(scope)}).querySelectorAll('button')].find(e=>e.getBoundingClientRect().width&&e.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing button '+${JSON.stringify(text)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(q);await wait();};
  const select=async(selector,value)=>{
    const state=()=>run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});return{index:e.selectedIndex,count:e.options.length,target:Array.from(e.options).findIndex(o=>o.value===${JSON.stringify(value)}),value:e.value}})()`);
    let current=await state();assert.ok(current.target>=0);
    while(current.index!==current.target){
      await button(selector);
      await input.key(current.target===0?'Home':current.target===current.count-1?'End':current.target>current.index?'ArrowDown':'ArrowUp');
      await input.key('Enter');await wait();
      const next=await state();assert.notEqual(next.index,current.index,'native selection must reach the requested option');current=next;
    }
    assert.equal(current.value,value);
  };
  const snapshot=()=>run(`(()=>{const p=window.sideFixture;return{global:p.extensions.display.drivingSide,roads:p.features.filter(f=>f.extensions?.smartRoad?.enabled).map(f=>({id:f.id,side:f.properties.driving_side})),members:p.features.filter(f=>f.extensions?.smartPart?.materialized).map(f=>({id:f.id,parent:f.extensions.smartPart.parent,band:f.extensions.smartPart.band,oneway:f.properties.oneway,side:f.properties.driving_side,nodes:f.nodes.map(id=>({id,...p.nodes[id]}))}))}})()`);
  const paint=()=>run(`Array.from(document.querySelectorAll('#scene [data-direction]')).map(e=>e.getAttribute('data-direction')+':'+e.getAttribute('transform')).sort()`);
  const shot=async name=>{const box=await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`);await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage(box)).toPNG());};
  const load=async(explicit=false)=>{await input.key('Escape');await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{deriveSmartProject}=await import('./src/smart-roads/model/derived-project.js');const{detachRoadPart}=await import('./src/smart-roads/model/detach-part.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;p.extensions.display.drivingSide='right';const f=addFeature(p,'primary',[{x:150,y:400},{x:500,y:400},{x:850,y:400}]);Object.assign(f.extensions.smartRoad,{sideLeft:true,sideRight:true,cycleLeft:true,cycleRight:true});const scene=deriveSmartProject(p);for(const child of scene.features.filter(c=>c.extensions?.smartPart?.parent===f.id&&c.geometry==='line'))detachRoadPart(p,scene,child);const child=p.features.find(c=>c.extensions?.smartPart?.band==='forward');p.nodes[child.nodes[1]].y+=20;${explicit?"const g=addFeature(p,'primary',[{x:150,y:650},{x:850,y:650}],{properties:{driving_side:'right'}});const second=deriveSmartProject(p);for(const child of second.features.filter(c=>c.extensions?.smartPart?.parent===g.id&&c.geometry==='line'))detachRoadPart(p,second,child);":""}window.sideFixture=p;await window.__ofmpLoadProjectForTest(p)})()`);await wait();};
  const check=async(name,fn)=>{if(process.env.OFMP_SIDE_FILTER&&!name.includes(process.env.OFMP_SIDE_FILTER))return;try{await fn();results.push({name,pass:true});}catch(error){results.push({name,pass:false,error:error.stack,state:await snapshot()});await shot(name.replace(/\W/g,'-')+'-failed');}console.log(JSON.stringify(results.at(-1)));await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));};
  const checkFlipped=(before,after,parents)=>{assert.equal(after.members.length,before.members.length);for(const old of before.members){const next=after.members.find(f=>f.id===old.id);assert.deepEqual(next.nodes,old.nodes,'changing traffic side must preserve physical nodes '+old.band);assert.equal(next.oneway,parents.has(old.parent)?(old.oneway==='yes'?'-1':old.oneway==='-1'?'yes':old.oneway):old.oneway,'direction '+old.band);}};
  try{
    await fs.mkdir(output,{recursive:true});win.setSize(1500,1000);wc.focus();await wait(500);
    await check('object driving side reverses all inherited materialized members without moving edited nodes',async()=>{
      await load();const before=await snapshot(),rightPaint=await paint();assert.ok(rightPaint.length);await input.click(await at(350,400));
      await select('[data-property="driving_side"]','left');const after=await snapshot();
      assert.equal(after.roads[0].side,'left');checkFlipped(before,after,new Set(before.roads.map(f=>f.id)));await shot('object-left');const leftPaint=await paint();assert.notDeepEqual(leftPaint,rightPaint);
      await select('[data-property="driving_side"]','right');checkFlipped(before,await snapshot(),new Set());
      assert.deepEqual(await paint(),rightPaint);
      await input.keyDown('Control');await input.key('z');await input.keyUp('Control');await wait();
      assert.equal((await run(`window.__ofmpInputDebug()`)).featureCount,before.members.length+1);
      assert.deepEqual(await paint(),leftPaint,'undo restores actual rendered traffic direction');
      await input.keyDown('Control');await input.keyDown('Shift');await input.key('z');await input.keyUp('Shift');await input.keyUp('Control');await wait();
      assert.deepEqual(await paint(),rightPaint,'redo restores actual rendered traffic direction');
    });
    await check('drawing property traffic side applies to the next newly drawn road',async()=>{
      await input.key('Escape');await run(`(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;window.sideFixture=p;await window.__ofmpLoadProjectForTest(p)})()`);await wait();
      await button('[data-category="primary"] .layer-name');await input.key('Tab');await select('[data-property="driving_side"]','left');
      await input.click(await at(200,400));await input.click(await at(800,400));await input.key('Enter');await wait();
      assert.equal((await snapshot()).roads[0].side,'left');await shot('drawing-left');
    });
    await check('global driving side updates inheriting members and preserves explicit object overrides',async()=>{
      await load(true);const before=await snapshot();await textButton('文件');await textButton('项目设置…','.popup-menu');await textButton('道路','#projectSettings');
      await select('#projectSettings #drivingSide','left');const after=await snapshot();assert.equal(after.global,'left');
      checkFlipped(before,after,new Set([before.roads[0].id]));
      await select('#projectSettings #drivingSide','right');checkFlipped(before,await snapshot(),new Set());
      await select('#projectSettings #drivingSide','left');checkFlipped(before,await snapshot(),new Set([before.roads[0].id]));
      await textButton('应用','#projectSettings');await shot('global-left');
    });
    await check('cancel global traffic-side preview restores actual arrows and geometry',async()=>{
      await load(true);const before=await paint();assert.ok(before.length);await textButton('文件');await textButton('项目设置…','.popup-menu');await textButton('道路','#projectSettings');
      await select('#projectSettings #drivingSide','left');assert.notDeepEqual(await paint(),before);await textButton('取消','#projectSettings');await wait();
      assert.deepEqual(await paint(),before);
    });
    console.log(JSON.stringify({output,tests:results.length,failed:results.filter(r=>!r.pass).length}));clearTimeout(timeout);app.exit(results.some(r=>!r.pass)?1:0);
  }catch(error){console.error(error.stack);clearTimeout(timeout);app.exit(1);}
}));
require('../../electron/main.cjs');
