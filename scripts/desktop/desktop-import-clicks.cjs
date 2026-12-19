const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, ".desktop-test", 'import-clicks-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => { console.error('TIMEOUT'); app.exit(1); }, 120000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = code => wc.executeJavaScript(code);
  const wait = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
  const point = (x,y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(p.x),y:Math.round(p.y)}})()`);
  const click = async (x,y,count=1,jitter=0,modifiers=[]) => {
    const p = await point(x,y);
    wc.sendInputEvent({type:'mouseMove',...p}); await wait(25);
    wc.sendInputEvent({type:'mouseDown',...p,button:'left',clickCount:count,modifiers}); await wait(40);
    if(jitter) {wc.sendInputEvent({type:'mouseMove',x:p.x+jitter,y:p.y,modifiers:['leftButtonDown']}); await wait(40);}
    wc.sendInputEvent({type:'mouseUp',x:p.x+jitter,y:p.y,button:'left',clickCount:count,modifiers}); await wait();
  };
  const key = async keyCode => {await run('document.activeElement?.blur()');wc.sendInputEvent({type:'keyDown',keyCode});wc.sendInputEvent({type:'keyUp',keyCode});await wait();};
  const load = async () => {
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:400};p.extensions.display={lodEnabled:false};
      addFeature(p,'primary',[{x:50,y:100},{x:550,y:100}],{name:'click-road'});
      const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'clicks.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(400);
  };
  const imports = {
    image: `const canvas=document.createElement('canvas');canvas.width=600;canvas.height=400;canvas.getContext('2d').fillRect(0,0,600,400);const blob=await new Promise(r=>canvas.toBlob(r));d.items.add(new File([blob],'clicks.png',{type:'image/png'}));`,
    svg: `d.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><path d="M10 200L590 200" stroke="black" stroke-width="20"/><rect x="0" y="0" width="600" height="400" fill="none" stroke="red"/></svg>'],'clicks.svg',{type:'image/svg+xml'}));`
  };
  try {
    await fs.mkdir(output,{recursive:true});win.setSize(1400,940);
    win.setPosition(-10000,-10000);win.show();wc.setBackgroundThrottling(false);wc.focus();await wait(700);
    await run(`window.clickTrace=[];for(const t of ['pointerdown','pointerup','pointercancel','click','dblclick','dragstart','lostpointercapture'])window.addEventListener(t,e=>{if(document.getElementById('map').contains(e.target))clickTrace.push({t,x:e.clientX,y:e.clientY,target:e.target.tagName,id:e.target.id,parent:e.target.parentElement?.id,detail:e.detail,buttons:e.buttons,tool:document.getElementById('map').dataset.tool})},true);`);
    const kinds=['none','image','svg','redraw','redraw-hit'];
    if(process.env.OFMP_CLICK_FIXTURE) kinds.push('large-svg');
    for(const kind of kinds) {
      if(kind==='large-svg') {
        const imported=JSON.parse(await fs.readFile(process.env.OFMP_CLICK_FIXTURE,'utf8'));
        const factor=600/imported.extent.width;
        imported.features=imported.features.filter(f=>f.extensions?.svgSource);
        for(const q of Object.values(imported.nodes)){q.x*=factor;q.y*=factor;}
        for(const ref of imported.references){ref.x*=factor;ref.y*=factor;ref.width*=factor;ref.height*=factor;}
        for(const f of imported.features){if(f.style?.widthM)f.style.widthM*=factor;for(const k of Object.keys(f.extensions?.svgTextBox||{}))f.extensions.svgTextBox[k]*=factor;}
        imported.extent={width:600,height:400};imported.extensions.layers={};imported.extensions.display={lodEnabled:false};
        await run(`(async()=>{const{addFeature}=await import('./src/editor/model/model.js');const p=${JSON.stringify(imported)};
          addFeature(p,'primary',[{x:50,y:100},{x:550,y:100}],{name:'click-road'});
          const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'large-clicks.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        await wait(2200);console.log('LARGE_SVG_FIXTURE',imported.features.length,Object.keys(imported.nodes).length);
      }else await load();
      if(imports[kind] || kind==='redraw') {await run(`(async()=>{const d=new DataTransfer();${imports[kind]||imports.image}const i=document.getElementById('fileImport');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(300);await run("document.getElementById('confirmImport').click()");await wait(600);}
      if(kind==='image') {
        await run("document.querySelector('[data-reference-layer] [data-action=lock]').click()");await wait();
        assert.equal(await run("document.querySelector('#referenceTransform input').disabled"),false,'first unlock enables image editing');
        const start=await point(300,330);
        wc.sendInputEvent({type:'mouseMove',...start});wc.sendInputEvent({type:'mouseDown',...start,button:'left',clickCount:1});await wait(40);
        wc.sendInputEvent({type:'mouseMove',x:start.x+15,y:start.y,modifiers:['leftButtonDown']});await wait(60);
        wc.sendInputEvent({type:'mouseUp',x:start.x+15,y:start.y,button:'left',clickCount:1});await wait(200);
        assert.ok(await run("Number(document.querySelector('#referenceTransform .transform-note').textContent.match(/X ([^ ]+)/)[1])>1"),'image still moves through geometric hit detection');
        console.log('IMAGE_NATIVE_DRAG_PASS');
      }
      if(kind==='redraw') await run(`window.redrawReference=()=>{const group=document.getElementById('referenceScene');group.innerHTML=group.innerHTML;};document.getElementById('map').addEventListener('pointerdown',redrawReference);`);
      // Smart members and other painted hit surfaces opt back into SVG pointer
      // events. Async scene updates can remove that pressed surface as well.
      if(kind==='redraw-hit') await run(`window.redrawHit=()=>{const group=document.getElementById('scene');group.innerHTML=group.innerHTML;};for(const p of document.querySelectorAll('#scene [data-id],#scene [data-casing]'))p.style.pointerEvents='visiblePainted';document.getElementById('map').addEventListener('pointerdown',redrawHit);`);
      for(let i=0;i<6;i++) {
        await click(300,100,1,i%3);
        assert.equal(await run("document.getElementById('featureName')?.value"),'click-road',kind+' select '+i);
        await click(300,300);
      }
      if(kind==='redraw-hit') {
        const trace=await run('clickTrace');
        assert.equal(trace.some(e=>e.t==='click'&&Math.abs(e.y-trace[0].y)<3),false,'regression really withholds native road clicks');
        console.log('SELECTION_WITHOUT_NATIVE_CLICK_PASS');
      }
      await click(300,100);await key('Tab');
      const counts=[];
      for(let i=0;i<8;i++) {await click(80+i*50,280,1,[0,1,2,4,5,6,8,1][i]);counts.push(await run("document.querySelectorAll('#overlay > circle[stroke=\"#2e8565\"]').length"));}
      // Keep both event traces and actual rendered draft geometry for diagnosis.
      const overlay=await run("document.getElementById('overlay').innerHTML");
      await fs.writeFile(path.join(output,kind+'-overlay.txt'),overlay);
      await fs.writeFile(path.join(output,kind+'-trace.json'),JSON.stringify(await run('clickTrace'),null,2));
      console.log('CLICKS',kind,counts,await run("document.getElementById('map').dataset.tool"));
      assert.deepEqual(counts,[1,2,3,4,5,6,7,8],kind+' every click adds one draft node');
      await key('Escape');await click(300,300);await click(300,300,2);
      assert.equal(await run("document.getElementById('map').dataset.tool"),'line',kind+' double-click');await key('Escape');
      if(kind==='redraw') await run("document.getElementById('map').removeEventListener('pointerdown',redrawReference)");
      if(kind==='redraw-hit') await run("document.getElementById('map').removeEventListener('pointerdown',redrawHit)");
      await run('clickTrace=[]');
    }
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:400};p.extensions.display={lodEnabled:false};addFeature(p,'primary',[{x:50,y:100},{x:550,y:100}],{name:'first'});addFeature(p,'primary',[{x:50,y:200},{x:550,y:200}],{name:'second'});const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'multi.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(400);
    await click(300,100);await click(300,200,1,0,['control']);
    assert.equal(await run("document.getElementById('selectionBadge').textContent"),'2 个对象','Ctrl adds exactly one object');
    await click(300,200,1,0,['control']);
    assert.equal(await run("document.getElementById('featureName')?.value"),'first','Ctrl removes exactly one object');
    await click(550,100,1,0,['control']);
    assert.equal(await run("document.getElementById('selectionBadge').textContent"),'1 个节点');
    await click(550,100,1,0,['control']);
    assert.equal(await run("document.getElementById('selectionBadge').textContent"),'1 个对象','Ctrl removes exactly one node');
    console.log('OBJECT_AND_NODE_MULTISELECT_PASS');
    console.log('IMPORT_CLICKS_PASS',output);clearTimeout(timer);app.exit(0);
  }catch(error){console.error(error);await fs.writeFile(path.join(output,'failure-trace.json'),JSON.stringify(await run('clickTrace'),null,2));await fs.writeFile(path.join(output,'failure.png'),(await wc.capturePage()).toPNG());console.error(output);clearTimeout(timer);app.exit(1);}
}));
require(process.env.OFMP_TEST_APP ? path.join(process.env.OFMP_TEST_APP,'electron/main.cjs') : '../electron/main.cjs');
