const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(projectRoot, ".desktop-test", 'image-edit-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let savedFile;
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savedFile });
const timer = setTimeout(() => { console.error('IMAGE_EDIT_TIMEOUT'); app.exit(1); }, 120000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = code => wc.executeJavaScript(code), input = await createNativeInput(wc), errors = [];
  wc.on('console-message', (_, level, message) => { if (level >= 3) errors.push(message); });
  const wait = (ms=110) => new Promise(resolve=>setTimeout(resolve,ms));
  const screen = (x,y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(p.x),y:Math.round(p.y)}})()`);
  const click = async (x,y) => input.click(await screen(x,y));
  const drag = async (from,to,modifiers=[]) => {
    const a=await screen(from.x,from.y),b=await screen(to.x,to.y);
    await input.drag(a, b, { steps: 8, stepDelay: 20, settle: 140, modifiers });
  };
  const key = async (keyCode,modifiers=[])=>{
    await run('document.activeElement?.blur()');
    if (modifiers.includes('control')) {
      await input.keyDown('Control', { code: 'ControlLeft' });
      await input.key(keyCode);
      await input.keyUp('Control', { code: 'ControlLeft' });
    } else await input.key(keyCode);
    await wait(160);
  };
  const load = async (body='') => {
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:400};p.extensions.display={lodEnabled:false};
      const canvas=document.createElement('canvas');canvas.width=360;canvas.height=240;const ctx=canvas.getContext('2d');
      ctx.fillStyle='#c8dccb';ctx.fillRect(0,0,360,240);ctx.fillStyle='#e8c487';ctx.fillRect(0,0,180,120);ctx.fillStyle='#546f63';ctx.font='24px sans-serif';ctx.fillText('Reference image',28,70);ctx.fillStyle='#7fa3af';ctx.fillRect(190,140,140,75);
      p.references.push({id:'picture',name:'街区参考图.png',data:canvas.toDataURL(),x:170,y:140,width:180,height:120,rotation:0,opacity:1,locked:false,visible:true});${body}
      const dt=new DataTransfer();dt.items.add(new File([JSON.stringify(p)],'image-edit.ofmp'));const input=document.getElementById('fileOpen');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait(500);
  };
  const save = async name => {
    savedFile=path.join(output,name+'.ofmp');await run(`document.getElementById('saveAs').click()`);
    for(let i=0;i<40;i++){try{return JSON.parse(await fs.readFile(savedFile,'utf8'));}catch{await wait(70);}}throw Error('save timeout');
  };
  const mode = async name => {await run(`document.querySelector('[data-transform-mode="${name}"]').click()`);await wait(30);
    assert.equal(await run(`document.querySelector('.transform-tabs .active')?.dataset.transformMode`),name,'transform subtab follows visible fields');};
  const apply = async values => {
    await run(`(()=>{const values=${JSON.stringify(values)},form=document.querySelector('#referenceTransform form');for(const[key,value]of Object.entries(values)){const input=form.elements.namedItem(key);input.value=String(value);input.dispatchEvent(new Event('input',{bubbles:true}));}form.requestSubmit();})()`);await wait(130);
  };
  const close = (a,b,tolerance=.8)=>assert.ok(Math.abs(a-b)<tolerance,`${a} ≠ ${b}`);
  try {
    await fs.mkdir(output,{recursive:true});win.setSize(1400,940);win.setPosition(-10000,-10000);win.show();wc.focus();await wait(500);
    await load();await click(260,200);
    assert.deepEqual(await run(`Array.from(document.querySelectorAll('.property-tabs button'),button=>button.textContent)`),['变换']);
    assert.equal(await run(`document.querySelectorAll('[data-reference-handle]').length`),9);
    assert.equal(await run(`document.querySelector('#toggleReferenceLock')`),null);
    assert.equal(await run(`document.querySelector('#referenceTransform input[name=opacity]')`),null);
    assert.equal(await run(`document.querySelectorAll('[data-reference-selection] circle').length`),0,'icons have no circular badges');
    assert.ok(await run(`document.querySelector('[data-reference-outline]').hasAttribute('stroke-dasharray')`),'selection uses short dashes');
    assert.equal(await run(`getComputedStyle(document.querySelector('.map-label-editor')).backgroundColor`),'rgba(0, 0, 0, 0)','label editor is transparent over the map');
    assert.equal(await run(`document.querySelectorAll('#referenceTransform header, #referenceTransform h3, #referenceTransform .transform-shortcuts, #referenceTransform .transform-reset').length`),0,'no filename, dimensions header or shortcut buttons');
    const chrome=await run(`(()=>{const style=s=>{const c=getComputedStyle(document.querySelector(s));return{font:c.fontSize,bg:c.backgroundColor,border:c.borderColor,radius:c.borderRadius,height:c.height}};const main=document.querySelector('.property-tabs button'),sub=document.querySelector('.transform-tabs button');return{project:style('#projectName'),field:style('#referenceTransform input'),main:style('.property-tabs button'),sub:style('.transform-tabs button'),gap:sub.getBoundingClientRect().top-main.getBoundingClientRect().bottom}})()`);
    assert.deepEqual(chrome.project,chrome.field,'picture numeric inputs use the project-name field style');
    assert.deepEqual(chrome.main,chrome.sub,'primary and secondary tabs share styles');
    assert.ok(chrome.gap>=4&&chrome.gap<=16,'tab content has a deliberate visual gap');
    assert.equal(await run(`getComputedStyle(document.querySelector('.property-tabs')).flexWrap`),'nowrap','inspector tabs stay on one row');
    console.log('UNIFIED_IMAGE_CHROME_PASS',chrome);
    await click(530,340);assert.equal(await run(`!!document.querySelector('[data-reference-selection]')`),false);
    await load(`p.references[0].locked=true;`);await click(260,200);
    assert.equal(await run(`!!document.querySelector('[data-reference-selection]')`),false);
    await load(`addFeature(p,'primary',[{x:100,y:200},{x:500,y:200}],{name:'road-over-image'});`);await click(260,170);await click(260,200);
    assert.equal(await run(`document.getElementById('featureName')?.value`),'road-over-image');
    assert.equal(await run(`document.querySelector('.property-tabs [data-tab="edit"]')`),null,'ordinary objects have no legacy edit tab');
    assert.ok(await run(`document.querySelectorAll('[data-transform-mode]').length`) >= 3,'ordinary objects expose the shared transform panel');
    await run(`document.querySelector('.property-tabs [data-tab="transform"]').click()`);await wait();
    await run(`(()=>{const form=document.querySelector('#objectTransform form');form.elements.namedItem('dx').value='25';form.elements.namedItem('dy').value='-10';form.requestSubmit()})()`);await wait(180);
    const transformed=await save('ordinary-transform');
    assert.ok(transformed.nodes && Object.values(transformed.nodes).some((q)=>q.x===125&&q.y===190),'ordinary transform moves the selected object as one group');
    console.log('IMAGE_SELECTION_AND_ROAD_PRIORITY_PASS');
    for(const[name,hx,hy]of [['nw',-1,-1],['n',0,-1],['ne',1,-1],['e',1,0],['se',1,1],['s',0,1],['sw',-1,1],['w',-1,0]]){
      await load();await click(260,200);
      const start=await run(`(()=>{const handle=document.querySelector('[data-reference-handle="${name}"]');const p=new DOMPoint(0,0).matrixTransform(handle.getCTM()).matrixTransform(document.getElementById('map').getCTM().inverse());return{x:p.x,y:p.y}})()`);
      await drag(start,{x:start.x+hx*20,y:start.y+hy*15});
      const p=await save('handle-'+name),r=p.references[0];
      assert.ok(r.width>0&&r.height>0);
      close(r.x+r.width/2-hx*r.width/2,260-hx*90,25);
      close(r.y+r.height/2-hy*r.height/2,200-hy*60,25);
      if(hx&&hy)close(r.width/r.height,1.5,.01);else{if(!hx)close(r.width,180,25);if(!hy)close(r.height,120,25);}
      await key('Z',['control']);const undone=await save('undo-'+name);close(undone.references[0].width,180);close(undone.references[0].height,120);
    }
    console.log('EIGHT_HANDLES_ANCHOR_AND_UNDO_PASS');
    await load();await click(260,200);await mode('move');await apply({dx:30,dy:-20});
    let p=await save('move'),r=p.references[0];close(r.x,200);close(r.y,120);
    await mode('scale');await apply({scaleX:150});p=await save('scale');r=p.references[0];close(r.width,270);close(r.height,180);
    await run(`const width=document.querySelector('#referenceTransform input[name=width]');width.value='299.12345';width.dispatchEvent(new Event('input',{bubbles:true}));`);
    assert.equal(await run(`document.querySelector('#referenceTransform input[name=width]').value`),'299.12345','editing an absolute dimension does not rewrite the active field');
    await mode('rotate');await apply({rotation:30});await mode('shear');await apply({shearX:20,shearY:15});
    p=await save('affine');r=p.references[0];assert.equal(r.rotation,30);assert.equal(r.shearX,20);assert.equal(r.shearY,15);
    assert.ok((await run(`document.querySelector('#referenceScene image').getAttribute('transform')`)).startsWith('matrix('));
    await click(530,350);await click(r.x+r.width/2,r.y+r.height/2);
    assert.equal(await run(`!!document.querySelector('#referenceTransform')`),true,'affine image remains pickable');
    const dt=JSON.stringify(p);await run(`(()=>{const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(dt)}],'reopen.ofmp'));const i=document.getElementById('fileOpen');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(400);
    await click(r.x+r.width/2,r.y+r.height/2);p=await save('reopened');assert.equal(p.references[0].shearY,15);
    await mode('shear');
    await fs.writeFile(path.join(output,'panel.png'),(await wc.capturePage()).toPNG());
    await mode('rotate');await apply({rotation:0});await mode('shear');await apply({shearX:0,shearY:0});
    await mode('scale');await wait(650);
    await fs.writeFile(path.join(output,'image-editor.png'),(await wc.capturePage()).toPNG());
    console.log('PRECISE_AFFINE_AND_REOPEN_PASS');
    await load();await click(260,200);
    const scale=await run(`document.getElementById('map').getScreenCTM().a`);
    const start={x:260,y:140-32/scale};await drag(start,{x:260+(200-start.y),y:200});
    p=await save('rotation-handle');close(p.references[0].rotation,90,1.5);
    console.log('NATIVE_ROTATION_HANDLE_PASS');
    // An SVG's editable source geometry must share the exact same affine map,
    // including compact undo states after shear and reflection.
    await load(`p.references[0].kind='vector';const f=addFeature(p,'custom_line',[{x:190,y:160},{x:300,y:220}],{name:'svg'});f.extensions={svgSource:{refId:'picture'}};`);
    await click(260,180);await mode('shear');await apply({shearX:25,shearY:15});const sheared=await save('svg-sheared');
    await apply({shearX:35,shearY:-10});const flipped=await save('svg-resheared');
    assert.notDeepEqual(sheared.nodes,flipped.nodes);
    await key('Z',['control']);const restored=await save('svg-undo');assert.deepEqual(restored.nodes,sheared.nodes);
    await run(`document.querySelector('[data-reference-layer] [data-action=opacity]').click()`);await wait();
    assert.equal(await run(`!!document.querySelector('.layer-opacity-popup')`),true,'layer opacity remains available');
    assert.equal(await run(`!!document.querySelector('.layer-opacity-popup .opacity-heading')`),true,'opacity popup uses the shared heading');
    const opacityBefore=await run(`Number(document.querySelector('.layer-opacity-popup input[type=number]').value)`);
    await run(`document.querySelector('.layer-opacity-popup input[type=number]').focus()`);
    await input.key('ArrowUp');
    assert.equal(await run(`Number(document.querySelector('.layer-opacity-popup input[type=number]').value)`),Math.min(100,opacityBefore+1),'opacity uses the shared stepper arrow');
    await run(`const opacity=document.querySelector('.layer-opacity-popup input[type=number]');opacity.value='45';opacity.dispatchEvent(new Event('input',{bubbles:true}));`);await wait();
    const translucent=await save('svg-opacity');assert.equal(translucent.extensions.layers.opacity['reference:picture'],.45);
    await key('Escape');await run(`document.querySelector('[data-reference-layer] [data-action=edit]').click()`);await key('Delete');p=await save('deleted');assert.equal(p.references.length,0);assert.equal(p.features.length,0);
    assert.deepEqual(errors,[]);console.log('SVG_AFFINE_HISTORY_AND_DELETE_PASS');
    console.log('IMAGE_EDIT_PASS',output);clearTimeout(timer);app.exit(0);
  }catch(error){console.error(error,errors);try{await fs.writeFile(path.join(output,'failure.png'),(await wc.capturePage()).toPNG());}catch{}console.error(output);clearTimeout(timer);app.exit(1);}
}));
require(process.env.OFMP_TEST_APP ? path.join(process.env.OFMP_TEST_APP,'electron/main.cjs') : '../electron/main.cjs');
