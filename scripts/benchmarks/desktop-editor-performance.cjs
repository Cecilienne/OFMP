const {app,dialog}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const root=require('../helpers/project-root.cjs'),{createNativeInput}=require('../helpers/desktop-native-input.cjs');
const source=process.env.OFMP_PERF_PROJECT||'C:/Users/18169/Downloads/玭城.ofmp';
const output=path.join(root,'.desktop-test','editor-performance-'+Date.now());
const fixture=path.join(output,'fixture.ofmp');
require('node:fs').mkdirSync(output,{recursive:true});
require('node:fs').copyFileSync(source,fixture);
app.setPath('userData',path.join(output,'profile'));process.argv.push('--ofmp-resume');
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[fixture]});
const timer=setTimeout(()=>app.exit(2),240000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  const wc=win.webContents,results={},errors=[];
  try{
    await fs.mkdir(output,{recursive:true});win.setSize(1500,1000);win.setPosition(-16000,0);wc.focus();
    const input=await createNativeInput(wc),js=code=>wc.executeJavaScript(code),wait=ms=>new Promise(r=>setTimeout(r,ms));
    wc.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
    const frame=()=>js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    const button=async selector=>{const q=await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(q);await frame();};
    const choose=async id=>{const group=await js(`import('./src/editor/model/model.js').then(m=>m.category(${JSON.stringify(id)}).group)`);if(!await js(`!!document.querySelector('[data-category="${id}"] .layer-name')`))await button(`[data-expand="${group}"]`);await button(`[data-category="${id}"] .layer-name`);};
    const metrics=()=>js(`({features:__ofmpPerformanceSummary().features,scale:document.querySelector('#map').getScreenCTM().a,scene:document.querySelector('#scene').innerHTML.length,labels:document.querySelectorAll('#scene [data-label]').length,paths:document.querySelectorAll('#scene path').length,sourceRebuilds:window.__ofmpSourceViewRebuilds||0})`);
    const profile=async(name,action)=>{
      await wc.debugger.sendCommand('Profiler.enable');await wc.debugger.sendCommand('Profiler.start');
      const start=performance.now();const result=await action();await frame();const milliseconds=performance.now()-start;
      const {profile}=await wc.debugger.sendCommand('Profiler.stop');await fs.writeFile(path.join(output,name+'.cpuprofile'),JSON.stringify(profile));
      const metric=await metrics();results[name]={milliseconds,...metric,result};console.log(name,JSON.stringify(results[name]));return results[name];
    };
    await frame();
    // Measure opening a map in the editor, separately from the welcome-window
    // animation and its asynchronous resize. Only this empty setup is untimed.
    await js(`import('./src/editor/model/model.js').then(m=>__ofmpLoadProjectForTest(m.createProject()))`);
    await wait(500);await frame();
    if (process.env.OFMP_PERF_CAMERA) {
      win.setSize(1500,1000);await wait(400);await frame();
      const project=JSON.parse(await fs.readFile(fixture,'utf8'));
      await profile('load',()=>js(`(async()=>{const value=await desktop.openProject();await __ofmpLoadProjectForTest(JSON.parse(value.data));return __ofmpPerformanceSummary()})()`));
      await wait(650);
      win.setSize(1500,1000);await wait(250);await button('#fit');
      const cells=new Map();
      for (const f of project.features.filter(f=>f.category==='building'&&f.nodes.length)) {
        const p=project.nodes[f.nodes[0]],key=`${Math.floor(p.x/1000)},${Math.floor(p.y/1000)}`;
        cells.set(key,(cells.get(key)||0)+1);
      }
      const [cx,cy]=[...cells].sort((a,b)=>b[1]-a[1])[0][0].split(',').map(Number);
      const anchor={x:cx*1000+500,y:cy*1000+500};
      const at=()=>js(`(()=>{const p=new DOMPoint(${anchor.x},${anchor.y}).matrixTransform(document.querySelector('#map').getScreenCTM());return{x:p.x,y:p.y}})()`);
      const viewport=await js(`(()=>{const r=document.querySelector('#map').getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
      await input.drag(await at(),viewport,{button:'middle',steps:8});await frame();
      const zoom=()=>js(`Math.log2(document.querySelector('#mapCamera').getScreenCTM().a*156543.033928)`);
      const worldCenter=()=>js(`(()=>{const q=new DOMPoint(${viewport.x},${viewport.y}).matrixTransform(document.querySelector('#mapCamera').getScreenCTM().inverse());return{x:q.x,y:q.y}})()`);
      const waitForScene=async()=>{
        for(let attempt=0;attempt<400;attempt++) {
          if(await js(`!document.querySelector('#map').style.transform && !document.querySelector('#mapCamera').hasAttribute('transform')`)) return;
          await wait(25);
        }
        throw Error('Camera did not publish the final scene');
      };
      const sceneHash=()=>js(`crypto.subtle.digest('SHA-256',new TextEncoder().encode(document.querySelector('#scene').innerHTML)).then(bytes=>Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join(''))`);
      const wheel=()=>wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseWheel',...viewport,deltaX:0,deltaY:-100});
      for (const target of [13, 15, 16, 20, 22, 24]) {
        const count=Math.max(1,Math.ceil((target-await zoom())*3));
        await profile('zoom-'+target,async()=>{
          const before=await zoom(), anchorBefore=await worldCenter(), started=performance.now();
          for(let i=0;i<count;i++) await wheel();
          await frame();const response=performance.now()-started;
          const after=await zoom();
          assert.ok(after>before);
          const anchorAfter=await worldCenter();
          const drift=Math.hypot(anchorBefore.x-anchorAfter.x,anchorBefore.y-anchorAfter.y)*2**after/156543.033928;
          assert.ok(drift<1.5,`the zoom keeps its world anchor, drift ${drift}px`);
          await waitForScene();
          return { response, complete:performance.now()-started, count, level:after, drift };
        });
        results['zoom-'+target].sceneHash=await sceneHash();
      }
      await profile('pan',async()=>{
        const box=await js(`document.querySelector('#map').getAttribute('viewBox')`);
        await input.drag(viewport,{x:viewport.x+170,y:viewport.y-90},{button:'middle',steps:12,stepDelay:8});
        await waitForScene();
        assert.notEqual(await js(`document.querySelector('#map').getAttribute('viewBox')`),box);
      });
      results.pan.sceneHash=await sceneHash();
      assert.equal(await js(`import('./src/editor/render/retained-scene.js').then(m=>m.retainedSceneMatches(document.querySelector('#scene')))`),true);
      assert.deepEqual(errors,[]);
      await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
      console.log('PERFORMANCE_RESULT',output);clearTimeout(timer);app.exit(0);return;
    }
    await profile('load',()=>js(`(async()=>{const value=await desktop.openProject();await __ofmpLoadProjectForTest(JSON.parse(value.data));return __ofmpPerformanceSummary()})()`));
    await wait(1000);await frame();
    const count=await js('__ofmpPerformanceSummary().features');
    await profile('fit-frame',async()=>{await button('#fit');});
    await choose('custom_point');await input.key('Tab');await frame();
    await js(`window.performanceLayerRow=document.querySelector('[data-category="custom_point"]')`);
    const viewport=await js(`(()=>{const r=document.querySelector('#map').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
    const anchors=[.3,.5,.7].map(r=>({x:viewport.x+viewport.w*r,y:viewport.y+viewport.h*.4}));
    results.points=[];
    for(let i=0;i<3;i++)results.points.push(await profile('point-'+i,async()=>{await input.click(anchors[i]);}));
    assert.equal(await js('__ofmpPerformanceSummary().features'),count+3,'every point click creates exactly one object');
    assert.equal(await js(`window.performanceLayerRow===document.querySelector('[data-category="custom_point"]')`),true,'unchanged sidebar rows must not be recreated for each geometry edit');
    assert.equal(await js('__ofmpSelectionSummary().tool'),'point');
    await input.key('Escape');await choose('custom_text');await input.key('Tab');await frame();
    await profile('text-create',()=>input.click({x:viewport.x+viewport.w*.55,y:viewport.y+viewport.h*.65}));
    assert.equal(await js(`document.querySelector('#mapLabelEditorWrap').hidden`),false);
    await profile('text-type',async()=>{for(const text of ['性','能','测','试'])await wc.debugger.sendCommand('Input.insertText',{text});});
    assert.equal(await js(`document.querySelector('#mapLabelEditor').value`),'性能测试');
    await profile('text-commit',()=>input.key('Enter'));
    const final=await js('__ofmpInputDebug()');assert.equal(final.featureCount,count+4);assert.ok(final.featureNodes.some(f=>f.name==='性能测试'));
    await input.key('Escape');
    const mapBox=await js(`(()=>{const r=document.querySelector('#map').getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`);
    await fs.writeFile(path.join(output,'final-map.png'),(await wc.capturePage(mapBox)).toPNG());
    assert.deepEqual(errors,[]);results.errors=errors;results.fixture=source;
    if(process.env.OFMP_PERF_DENSE) {
      const p=JSON.parse(await fs.readFile(fixture,'utf8')),cells=new Map();
      for(const f of p.features.filter(f=>f.name&&['primary','secondary','tertiary','street','trunk'].includes(f.category)))
        for(const cell of new Set(f.nodes.map(id=>p.nodes[id]).filter(Boolean).map(q=>`${Math.floor(q.x/1000)},${Math.floor(q.y/1000)}`)))cells.set(cell,(cells.get(cell)||0)+1);
      const location=[...cells].sort((a,b)=>b[1]-a[1])[0][0].split(',').map(Number),center={x:location[0]*1000+500,y:location[1]*1000+500};
      const at=await js(`(()=>{const q=new DOMPoint(${center.x},${center.y}).matrixTransform(document.querySelector('#map').getScreenCTM());return{x:q.x,y:q.y}})()`);
      const middle={x:viewport.x+viewport.w/2,y:viewport.y+viewport.h/2};
      await input.drag(at,middle,{button:'middle',steps:8});await frame();
      const level=()=>js(`Math.log2(document.querySelector('#map').getScreenCTM().a*156543.033928)`);
      for(const target of [14,15,16,17,18]) {
        while(await level()<target-.01)await profile('zoom-'+(await level()).toFixed(2),async()=>{await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseWheel',...middle,deltaX:0,deltaY:-100});await frame();});
        await frame();results['dense-'+target]=await metrics();
        await fs.writeFile(path.join(output,'dense-z'+target+'.png'),(await wc.capturePage(mapBox)).toPNG());
        if(target===15) {
          await choose('custom_point');await input.key('Tab');await frame();
          results['dense-point']=await profile('dense-point',()=>input.click({x:middle.x+100,y:middle.y+50}));
          await input.key('Escape');
          await input.keyDown('Control');await input.key('z');await input.keyUp('Control');await frame();
          for(let i=0;i<200&&await js('__ofmpPerformanceSummary().features')!==count+4;i++)await wait(50);
          const afterUndo=await js('__ofmpPerformanceSummary().features');assert.equal(afterUndo,count+4,'undo removes precisely the dense-view point');
          await input.keyDown('Control');await input.keyDown('Shift');await input.key('z');await input.keyUp('Shift');await input.keyUp('Control');await frame();
          for(let i=0;i<200&&await js('__ofmpPerformanceSummary().features')!==count+5;i++)await wait(50);
          assert.equal(await js('__ofmpPerformanceSummary().features'),count+5,'redo restores the same point');
          const target=await js('__ofmpPerformanceTarget()');assert.ok(target,'dense region exposes an editable path');
          await input.click(target.screen);await frame();
          const handle=await js(`(()=>{const all=[...document.querySelectorAll('[data-node]')].map(e=>e.getBoundingClientRect()).filter(r=>r.width&&r.x>${viewport.x}+15&&r.y>${viewport.y}+15&&r.right<${viewport.x+viewport.w}-15&&r.bottom<${viewport.y+viewport.h}-15);if(!all.length)return null;const r=all[Math.floor(all.length/2)];return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
          assert.ok(handle,'selected path has a visible node');await js('window.__ofmpPerformanceProbe=true');
          await input.drag(handle,{x:handle.x+20,y:handle.y+12},{steps:12,stepDelay:8});await frame();
          assert.equal(await js('window.__ofmpLastDragPerf?.type'),'node');
          results['dense-node-drag']=await js('window.__ofmpLastDragPerf');
          await choose('custom_point');await input.key('Tab');await frame();
          const beforePoint=await metrics();
          const afterPoint=await profile('dense-after-drag-point',()=>input.click({x:middle.x-90,y:middle.y+40}));
          assert.equal(afterPoint.sourceRebuilds,beforePoint.sourceRebuilds,'drawing after a node drag must keep the unchanged source tree');
          await input.key('Escape');
        }
      }
    }
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
    const limits={load:1500,'point-0':600,'point-1':600,'point-2':600,'text-create':900,'text-commit':600};
    const failures=Object.entries(limits).filter(([name,budget])=>results[name].milliseconds>budget).map(([name,budget])=>`${name}: ${Math.round(results[name].milliseconds)}ms > ${budget}ms`);
    if(!process.env.OFMP_PERF_REPORT_ONLY)assert.deepEqual(failures,[],'real-project interaction performance budget');
    console.log('PERFORMANCE_RESULT',output);clearTimeout(timer);app.exit(0);
  }catch(error){console.error(error.stack);await fs.mkdir(output,{recursive:true});await fs.writeFile(path.join(output,'results.json'),JSON.stringify({results,errors,error:error.stack},null,2));await fs.writeFile(path.join(output,'failure.png'),(await wc.capturePage()).toPNG());console.log(output);clearTimeout(timer);app.exit(1);}
}));require(process.env.OFMP_PERF_PACKAGE_ROOT?path.join(process.env.OFMP_PERF_PACKAGE_ROOT,'electron/main.cjs'):'../../electron/main.cjs');
