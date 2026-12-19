const projectRoot = require("../helpers/project-root.cjs");
const {app}=require('electron');
const fs=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createNativeInput}=require("../helpers/desktop-native-input.cjs");
app.commandLine.appendSwitch('disable-gpu');
const output=path.join(projectRoot, "scripts",'../.desktop-test/orthogonal-engineering-'+Date.now());
app.setPath('userData',path.join(output,'profile'));
const timeout=setTimeout(()=>app.exit(1),240000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  const wc=win.webContents, input=await createNativeInput(wc), results=[];
  const wait=(ms=140)=>new Promise(resolve=>setTimeout(resolve,ms));
  const run=s=>wc.executeJavaScript(s);
  const at=(x,y)=>run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
  const button=async selector=>{const p=await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(p);};
  const check=async(name,fn)=>{if(process.env.OFMP_ACTION_TEST_FILTER&&!name.includes(process.env.OFMP_ACTION_TEST_FILTER))return;try{await fn();results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:e.message,state:await run(`({state:window.__ofmpInputDebug(),toast:document.getElementById('toast').textContent,phase:document.getElementById('engineeringPhase').textContent,issues:document.getElementById('engineeringStatus').textContent})`)});await fs.writeFile(path.join(output,name+'-failure.png'),(await wc.capturePage()).toPNG());}};
  const load=async(body='',config={})=>{await input.key('Escape');await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.name='正交与工程';p.extent={width:600,height:450};p.extensions.display={lodEnabled:false,...${JSON.stringify(config)}};${body};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'actions.ofmp'));const e=document.getElementById('fileOpen');e.files=t.files;e.dispatchEvent(new Event('change'))})()`);await wait(350);};
  const state=()=>run('window.__ofmpInputDebug()');
  const click=async(x,y,options)=>input.click(await at(x,y),options);
  const choose=async id=>{await run(`document.querySelector('[data-category="${id}"] .layer-name').scrollIntoView({block:'center'})`);await button(`[data-category="${id}"] .layer-name`);};
  const crop=async(name,selector)=>{const r=await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`);await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage(r)).toPNG());};
  try{
    await fs.mkdir(output,{recursive:true});win.setSize(1500,980);await load();
    await button('#engineeringTool');
    for(const [i,action] of ['line','circle','arc','trim','box'].entries()){
      await button('[data-engineering-guide="select"]');
      await input.key('F'+(i+1),{keyCode:112+i});await wait();
      await check('F'+(i+1)+'-'+action,async()=>assert.ok(await run(`document.querySelector('[data-engineering-guide="${action}"]').classList.contains('active')`)));
    }
    await button('[data-engineering-guide="select"]');await input.key('y');await wait();
    await check('Q-spiral',async()=>assert.ok(await run(`document.querySelector('[data-engineering-guide="spiral"]').classList.contains('active')`)));
    await check('engineering-hint',async()=>{const text=await run(`document.getElementById('hint').textContent`);for(const key of ['F1','F2','F3','F4','F5','Q','Enter/E'])assert.ok(text.includes(key),key+' missing');});
    await check('engineering-button-order',async()=>assert.deepEqual(await run(`[...document.querySelectorAll('#engineeringOptions [data-engineering-guide]')].map(b=>b.dataset.engineeringGuide)`),['select','line','circle','arc','trim','box','spiral','path']));
    await crop('engineering-toolbar','#engineeringOptions');
    await crop('engineering-hints','#hint');
    await check('circle-and-arc-minimum-radius-warnings',async()=>{
      await input.key('F2',{keyCode:113});await click(160,130);await click(176,130);
      assert.ok(await run(`document.querySelector('[data-engineering-warning]')`));
      await crop('circle-radius-warning','#viewport');
      await input.key('F3',{keyCode:114});await click(320,150);await click(336,150);await click(320,166);
      assert.equal(await run(`document.querySelectorAll('[data-engineering-warning]').length`),2);
      await crop('engineering-parameters','aside.inspector');
      await button('#engineeringIgnoreWarnings');
      assert.equal(await run(`document.querySelectorAll('[data-engineering-warning]').length`),0);
    });
    await check('engineering-shortcut-can-return-from-map-drawing',async()=>{
      await button('[data-tool="draw"]');assert.equal((await state()).tool,'line');
      await input.key('F1',{keyCode:112});await wait();
      assert.ok(await run(`document.querySelector('[data-engineering-guide="line"]').classList.contains('active')`));
    });
    await button('#engineeringCancel');
    await check('orthogonal-toggle-keeps-current-tool',async()=>{
      const before=await run(`document.getElementById('map').dataset.tool`);
      await input.key('d');await wait();
      assert.equal(await run(`document.getElementById('orthogonalTool')?.getAttribute('aria-pressed')`),'true');
      assert.equal(await run(`document.getElementById('map').dataset.tool`),before);
    });
    await check('orthogonal-rectangle-real-mouse',async()=>{
      await load();await choose('building');await input.key('Tab');
      if(await run(`document.getElementById('orthogonalTool').getAttribute('aria-pressed')!=='true'`))await input.key('d');
      for(const q of [[100,100],[300,100],[302,250],[102,248],[102,102]])await click(...q);
      const s=await state();assert.equal(s.featureNodes.length,1);
      const pts=s.featureNodes[0].points;assert.equal(pts.length,4);
      assert.ok(Math.abs(pts[0].y-pts[1].y)<1e-6);
      assert.ok(Math.abs(pts[1].x-pts[2].x)<1e-6);
      assert.ok(Math.abs(pts[2].y-pts[3].y)<1e-6);
      assert.ok(Math.abs(pts[3].x-pts[0].x)<1e-6);
      await crop('orthogonal-building','#viewport');
      await button('[data-tool="select"]');await input.key('d');
    });
    await check('rotated-orthogonal-line-real-mouse',async()=>{
      await load();await choose('street');await input.key('Tab');await input.key('d');
      for(const q of [[100,100],[220,220],[131,305],[26,195]])await click(...q);
      await input.key('Enter');const pts=(await state()).featureNodes[0].points;
      for(let i=2;i<pts.length;i++){
        const u={x:pts[1].x-pts[0].x,y:pts[1].y-pts[0].y},v={x:pts[i].x-pts[i-1].x,y:pts[i].y-pts[i-1].y};
        assert.ok(Math.min(Math.abs(u.x*v.y-u.y*v.x),Math.abs(u.x*v.x+u.y*v.y))<1e-6);
      }
      await crop('rotated-orthogonal-line','#viewport');await button('[data-tool="select"]');await input.key('d');
    });
    await check('orthogonal-cancel-snap-modifier-and-release',async()=>{
      await load();await choose('street');await input.key('Tab');await input.key('d');
      await click(100,100);await click(300,100);
      await input.keyDown('Control');await click(330,220);await input.keyUp('Control');
      await click(335,320);await input.key('Enter');
      const pts=(await state()).featureNodes[0].points;
      assert.ok(Math.abs(pts[2].x-330)<1 && Math.abs(pts[2].y-220)<1,'held Ctrl must allow an unconstrained point');
      assert.ok(Math.abs(pts[3].x-pts[2].x)<1e-6,'release must restore the orthogonal constraint');
      await button('[data-tool="select"]');await input.key('d');
    });
    await check('orthogonal-uses-configured-cancel-snap-modifier',async()=>{
      await load('',{drawSnapModifier:'shift'});await choose('street');await input.key('Tab');await input.key('d');
      await click(100,100);await click(300,100);
      await input.keyDown('Shift');await click(330,220);await input.keyUp('Shift');await click(335,320);await input.key('Enter');
      const pts=(await state()).featureNodes[0].points;
      assert.ok(Math.abs(pts[2].x-330)<1 && Math.abs(pts[2].y-220)<1);assert.ok(Math.abs(pts[3].x-pts[2].x)<1e-6);
      await button('[data-tool="select"]');await input.key('d');
    });
    const connectorFixture=`addFeature(p,'service',[{x:60,y:130},{x:500,y:130}],{properties:{oneway:'yes'}});addFeature(p,'service',[{x:300,y:40},{x:300,y:300}],{properties:{oneway:'yes'}});`;
    await check('repeat-L-confirms-channelization',async()=>{
      await load(connectorFixture);await input.key('l');await click(180,130);await click(300,240);await input.move(await at(300,130));await wait();
      assert.ok(await run(`document.querySelector('[data-road-junction-preview="road-connector"] path')`));
      await input.key('l');await wait();assert.equal((await state()).featureCount,3);assert.equal((await state()).tool,'select');
      await crop('channelization-confirmed','#viewport');
    });
    await check('repeat-K-confirms-join',async()=>{
      await load(`addFeature(p,'service',[{x:60,y:300},{x:520,y:300}],{properties:{oneway:'yes'}});addFeature(p,'service',[{x:300,y:60},{x:300,y:300}],{properties:{oneway:'yes'}});`);
      await input.key('k');await click(430,300);await click(300,180);await input.move(await at(300,300));await wait();
      assert.ok(await run(`document.querySelector('[data-road-junction-preview="road-join"] path')`));
      const before=(await state()).featureNodes;await input.key('k');await wait();
      assert.equal((await state()).tool,'select');assert.notDeepEqual((await state()).featureNodes,before);
      await crop('join-confirmed','#viewport');
    });
    await check('repeat-O-confirms-roundabout',async()=>{
      await load();await input.key('o');await click(300,220);await input.move(await at(370,220));await click(370,220);await input.key('o');await wait();
      assert.equal((await state()).featureCount,1);assert.equal((await state()).tool,'select');
      await crop('roundabout-confirmed','#viewport');
    });
    await check('J-connects-nearest-ends-real-selection',async()=>{
      await load(`addFeature(p,'street',[{x:60,y:100},{x:220,y:100}]);addFeature(p,'street',[{x:480,y:160},{x:260,y:160}]);`);
      await click(130,100);await click(380,160,{modifiers:['control']});assert.equal((await state()).selected.length,2);
      await input.key('j');await wait();const s=await state();assert.equal(s.featureCount,1);assert.equal(s.featureNodes[0].points.length,4);
      await crop('nearest-paths-connected','#viewport');
    });
    await check('J-connects-multiple-paths-ignoring-isolated-path',async()=>{
      await load(`addFeature(p,'street',[{x:50,y:100},{x:220,y:100}]);addFeature(p,'street',[{x:220,y:100},{x:350,y:170}]);addFeature(p,'street',[{x:350,y:170},{x:500,y:170}]);addFeature(p,'street',[{x:100,y:320},{x:400,y:320}]);`);
      await click(130,100);await click(280,132,{modifiers:['control']});await click(420,170,{modifiers:['control']});await click(250,320,{modifiers:['control']});
      assert.equal((await state()).selected.length,4);await input.key('j');await wait();
      const s=await state();assert.equal(s.featureCount,2);assert.ok(s.featureNodes.some(f=>f.points.length===4));
    });
    await check('custom-engineering-and-orthogonal-shortcuts',async()=>{
      await load('',{shortcuts:{engineeringLine:'f8',orthogonal:'ctrl+d'}});await button('#engineeringTool');
      await input.key('F8',{keyCode:119});await wait();assert.ok(await run(`document.querySelector('[data-engineering-guide="line"]').classList.contains('active')`));
      await button('#engineeringCancel');await input.keyDown('Control');await input.key('d');await input.keyUp('Control');await wait();
      assert.equal(await run(`document.getElementById('orthogonalTool').getAttribute('aria-pressed')`),'true');
      await input.keyDown('Control');await input.key('d');await input.keyUp('Control');
    });
    for(const key of ['e','Enter'])await check('engineering-trims-terminal-overlap-before-generation-'+key,async()=>{
      await load(`addFeature(p,'street',[{x:60,y:100},{x:220,y:100}]);addFeature(p,'street',[{x:360,y:240},{x:550,y:240}]);p.extensions.engineeringGuides={road:[{id:'route',type:'polyline',points:[{x:80,y:100},{x:220,y:100},{x:360,y:240},{x:500,y:240}]}],rail:[]};`);
      await choose('street');await button('#engineeringTool');await click(290,170);
      await input.key(key);await wait();const s=await state();assert.equal(s.featureCount,3);
      assert.deepEqual(s.featureNodes.at(-1).points,[{x:220,y:100},{x:360,y:240}]);
      await crop('engineering-overlap-trimmed-'+key,'#viewport');await button('#engineeringCancel');
    });
    for(const useReference of [false,true])await check('clicked-segment-candidates-first-'+(useReference?'reference-path':'path-path'),async()=>{
      await load(`${useReference ? `p.extensions.engineeringGuides={road:[{id:'horizontal',type:'line',a:{x:60,y:120},b:{x:220,y:120}}],rail:[]};` : `addFeature(p,'street',[{x:60,y:120},{x:220,y:120},{x:230,y:300}]);`}addFeature(p,'street',[{x:350,y:40},{x:350,y:220},{x:520,y:230}]);`);
      await choose('street');await button('#engineeringTool');await input.key('y');await click(140,120);await click(350,170);await wait(2200);
      assert.ok(await run(`document.querySelectorAll('.engineering-candidate').length>0`));
      const lines=await run(`[...document.querySelectorAll('[data-engineering-references] > path[stroke="#496a5a"]')].map(e=>{const l=e.getTotalLength();const a=e.getPointAtLength(0),b=e.getPointAtLength(l);return{dx:b.x-a.x,dy:b.y-a.y}})`);
      assert.equal(lines.length,2);assert.ok(Math.abs(lines[0].dy)<1e-5,'first support must use the clicked horizontal segment');
      assert.ok(Math.abs(lines[1].dx)<1e-5,'second support must use the clicked vertical segment');
      await crop('clicked-support-candidates-'+useReference,'#viewport');await button('#engineeringCancel');
    });
    await check('radius-warning-does-not-cover-radius-text',async()=>{
      await load(`p.extensions.engineeringGuides={road:[{id:'circle',type:'circle',center:{x:160,y:130},radius:16}],rail:[]};`);
      await choose('street');await button('#engineeringTool');
      const overlaps=await run(`(()=>{const a=document.querySelector('[data-engineering-warning] circle').getBoundingClientRect();return [...document.querySelectorAll('[data-engineering-radius] text')].some(e=>{const b=e.getBoundingClientRect();return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top})})()`);
      assert.equal(overlaps,false,'warning circle must not obscure radius text');
      await crop('radius-warning-label-spacing','#viewport');
    });
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
    console.log(JSON.stringify({output,results},null,2));clearTimeout(timeout);app.exit(results.some(r=>!r.pass)?1:0);
  }catch(e){console.error(e.stack);clearTimeout(timeout);app.exit(1);}
}));
require("../../electron/main.cjs");
