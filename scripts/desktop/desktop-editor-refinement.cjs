const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, ".desktop-test", 'editor-refinement-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let savedFile;
dialog.showSaveDialog = async () => ({canceled:false,filePath:savedFile});
const timer = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 90000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = (code) => wc.executeJavaScript(code);
  const wait = (ms = 140) => new Promise((resolve) => setTimeout(resolve, ms));
  const point = (x,y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(p.x),y:Math.round(p.y)}})()`);
  const click = async (x,y,count=1) => {
    const p = await point(x,y);
    wc.sendInputEvent({type:'mouseMove',...p});
    wc.sendInputEvent({type:'mouseDown',...p,button:'left',clickCount:count});
    wc.sendInputEvent({type:'mouseUp',...p,button:'left',clickCount:count});
    await wait();
  };
  const key = async (keyCode,modifiers=[]) => {
    await run("if(!document.querySelector('dialog[open]')) document.activeElement?.blur()");
    wc.sendInputEvent({type:'keyDown',keyCode,modifiers});
    wc.sendInputEvent({type:'keyUp',keyCode,modifiers}); await wait();
  };
  const load = async (body, extent = {width:600,height:400}) => {
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const p=createProject();p.name='refinement-'+Date.now();p.extent=${JSON.stringify(extent)};
      p.extensions.display={lodEnabled:false};${body}
      const input=document.getElementById('fileOpen');
      const transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(p)],'test.ofmp'));
      input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait(400);
  };
  const save = async (name) => {
    savedFile=path.join(output,name+'.ofmp');
    await run("document.getElementById('saveAs').click()");
    for(let i=0;i<40;i++){try{return JSON.parse(await fs.readFile(savedFile,'utf8'))}catch{await wait(75)}}
    throw Error('Save timeout');
  };
  const importSVG = async (svg) => {
    await run(`(()=>{const d=new DataTransfer();d.items.add(new File([${JSON.stringify(svg)}],'source.svg',{type:'image/svg+xml'}));const i=document.getElementById('fileImport');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await wait(250);
    await run("document.getElementById('confirmImport').click()");await wait(350);
  };
  try {
    await fs.mkdir(output,{recursive:true});
    win.setSize(1400,940);win.setPosition(-10000,-10000);win.show();wc.setBackgroundThrottling(false);wc.focus();await wait(700);
    await load("addFeature(p,'service',[{x:100000,y:100000},{x:500000,y:100000}],{name:'low-zoom'});",{width:600000,height:400000});
    await click(300000,100000);
    assert.equal(await run("document.getElementById('featureName')?.value"),'low-zoom');
    assert.equal(await run("document.querySelector('[data-smart-road-enabled]')===null"),true,'ordinary roads have no smart checkbox');
    await importSVG('<svg xmlns="http://www.w3.org/2000/svg" width="600000" height="400000"><path d="M100000 200000L500000 200000" fill="none" stroke="black" stroke-width="20000"/></svg>');
    await click(300000,100000);
    assert.equal(await run("document.getElementById('featureName')?.value"),'low-zoom','ordinary road still selectable after SVG import');
    await click(300000,205000);await click(300000,205000,2);
    assert.equal(await run("document.getElementById('map').dataset.tool"),'line','double-click on SVG enters ordinary drawing');
    await key('Escape');
    await click(350000,205000);await key('Tab');
    assert.equal(await run("document.getElementById('map').dataset.tool"),'line','Tab on SVG uses same drawing route');
    await key('Escape');
    console.log('LOW_ZOOM_SVG_PICK_AND_DRAW_PASS');

    await run(`(async()=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=2;canvas.getContext('2d').fillRect(0,0,2,2);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve));const transfer=new DataTransfer();transfer.items.add(new File([blob],'background.png',{type:'image/png'}));
      const input=document.getElementById('fileImport');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(250);
    assert.equal(await run("document.getElementById('importPlacement').value"),'origin','initial and remembered import placement is top-left');
    await run("document.getElementById('sourceUnit').value='width';document.getElementById('sourceUnit').dispatchEvent(new Event('change'));document.getElementById('importScale').value='600000';document.getElementById('confirmImport').click()");await wait(400);
    await run("document.querySelector('[data-reference-layer] [data-action=lock]').click()");await wait();
    await click(300000,100000);
    assert.equal(await run("document.getElementById('featureName')?.value"),'low-zoom','unlocked selected background does not intercept roads above it');
    await click(300000,205000);await click(300000,205000,2);
    assert.equal(await run("document.getElementById('map').dataset.tool"),'line','double-click works after both image and SVG import');await key('Escape');
    await run(`(()=>{const transfer=new DataTransfer();transfer.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><path d="M0 0L2 2"/></svg>'],'again.svg',{type:'image/svg+xml'}));const input=document.getElementById('fileImport');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(250);
    assert.equal(await run("document.getElementById('sourceUnit').value"),'width');
    assert.equal(await run("document.getElementById('importScale').value"),'600000');
    await key('Escape');console.log('IMAGE_PICK_AND_IMPORT_MEMORY_PASS');

    await load("const f=addFeature(p,'primary',[{x:50,y:180},{x:250,y:180},{x:550,y:180}],{name:'bridge'});f.spans=[{id:'bridge',from:f.nodes[0],to:f.nodes[1],kind:'bridge',level:3}];");
    assert.equal(await run("document.getElementById('referenceScene').children.length"),0,'opening a project without references clears the old image layer');
    await click(150,180);
    assert.equal(await run("document.querySelectorAll('[data-selected-span]').length"),1,'default insert-on-drag click selects bridge interval');
    assert.equal(await run("document.getElementById('structureLevelPrompt').hidden"),false);
    const initialPrompt = await run("(()=>{const r=document.getElementById('structureLevelPrompt').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()");
    const selectedAt = await point(150,180);
    assert.ok(Math.hypot(initialPrompt.x-selectedAt.x,initialPrompt.y-selectedAt.y)<120,'height prompt initially appears near selection');
    wc.sendInputEvent({type:'keyDown',keyCode:'Control',modifiers:['control']});await wait(300);
    assert.equal(await run("document.querySelector('#overlay [stroke=\"#1886bb\"]')===null"),true,'holding Ctrl shows no blue preview line');
    wc.sendInputEvent({type:'keyUp',keyCode:'Control'});await wait();
    const mouse = await point(500,270);wc.sendInputEvent({type:'mouseMove',...mouse});await wait();
    const prompt = await run("(()=>{const r=document.getElementById('structureLevelPrompt').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2,width:r.width,height:r.height}})()");
    assert.ok(Math.hypot(prompt.x-initialPrompt.x,prompt.y-initialPrompt.y)<1,'height prompt remains fixed as cursor moves away');
    wc.sendInputEvent({type:'mouseMove',x:Math.round(prompt.x),y:Math.round(prompt.y)});await wait();
    const hover = await run("(()=>{const r=document.getElementById('structureLevelPrompt').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()");
    assert.ok(Math.hypot(hover.x-prompt.x,hover.y-prompt.y)<1,'height prompt does not flee on hover');
    await key('Up');
    assert.equal(await run("document.querySelector('#structureLevelPrompt output').textContent"),'1','Up changes selected object level and synchronizes the prompt');
    const afterLevel = await run("(()=>{const r=document.getElementById('structureLevelPrompt').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()");
    assert.ok(Math.hypot(afterLevel.x-prompt.x,afterLevel.y-prompt.y)<1,'level change and redraw do not reposition the prompt');
    await fs.writeFile(path.join(output,'height-prompt.png'),(await wc.capturePage()).toPNG());
    await key('Delete');
    let p=await save('deleted-span');assert.equal(p.features.length,1);assert.equal(p.features[0].spans.length,0);
    await key('Delete');p=await save('deleted-road');assert.equal(p.features.length,0);
    await load("const f=addFeature(p,'primary',[{x:50,y:180},{x:250,y:180},{x:550,y:180}],{name:'bridge'});f.spans=[{id:'bridge',from:f.nodes[0],to:f.nodes[1],kind:'bridge'}];");
    await click(450,180);await key('Delete');p=await save('ordinary-object-delete');assert.equal(p.features.length,0,'outside interval Delete removes object');
    console.log('SPAN_DELETE_AND_HEIGHT_POSITION_PASS');

    await load("const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');const f=addFeature(p,'primary',[{x:50,y:180},{x:550,y:180}],{name:'smart-height',structure:'bridge',level:3,extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:8,backwardWidth:8,medianWidth:2}}});connectSmartRoadCrossings(p,f);");
    await click(150,180);
    assert.equal(await run("document.getElementById('featureLevel')===null"),true,'smart design centreline has no height input');
    assert.equal(await run("document.getElementById('structureLevelPrompt').hidden"),true,'smart design centreline has no height popup');
    await key('Up');p=await save('smart-height-source');
    assert.equal(p.features.find(f=>f.extensions?.smartRoad?.enabled).level,3,'Up leaves source legacy compatibility data unchanged');
    await click(150,185);
    assert.equal(await run("document.getElementById('featureLevel')!==null"),true,'real intelligent road member owns height');
    assert.equal(await run("document.getElementById('structureLevelPrompt').hidden"),false);
    await key('Up');p=await save('smart-height-member');
    assert.equal(p.features.find(f=>f.extensions?.smartRoad?.enabled).level,3);
    assert.equal(p.features.filter(f=>f.extensions?.smartPart?.role==='main' && f.level===4).length,1,'only selected real path changes height');
    console.log('SMART_HEIGHT_OWNERSHIP_PASS');

    await run("document.getElementById('engineeringTool').click();document.querySelector('[data-engineering-guide=select]').click()");await wait();
    await key('Escape');assert.equal(await run("document.getElementById('engineeringOptions').hidden"),true,'Esc in edit exits engineering');
    await run("document.getElementById('engineeringTool').click();document.querySelector('[data-engineering-guide=line]').click()");await wait();
    await click(120,300);await key('Escape');
    assert.equal(await run("document.getElementById('engineeringOptions').hidden"),false,'Esc cancels reference drawing into edit');
    assert.equal(await run("document.querySelector('[data-engineering-guide=select]').classList.contains('active')"),true);
    await key('Escape');assert.equal(await run("document.getElementById('engineeringOptions').hidden"),true);
    console.log('ENGINEERING_ESCAPE_PASS');

    await load("addFeature(p,'island',[{x:50,y:60},{x:260,y:60},{x:260,y:280},{x:50,y:280}]);addFeature(p,'island',[{x:150,y:120},{x:360,y:120},{x:360,y:330},{x:150,y:330}]);");
    await click(70,60);
    const second=await point(350,330);
    wc.sendInputEvent({type:'mouseMove',...second});
    wc.sendInputEvent({type:'mouseDown',...second,button:'left',clickCount:1,modifiers:['control']});
    wc.sendInputEvent({type:'mouseUp',...second,button:'left',clickCount:1,modifiers:['control']});await wait();
    assert.match(await run("document.getElementById('hint').textContent.split('\\n')[0]"),/布尔\(F\)/);
    await key('F');
    const bounds=await run("(()=>{const d=document.getElementById('areaDialog');const r=d.getBoundingClientRect();return{open:d.open,right:r.right,cy:r.top+r.height/2,iw:innerWidth,ih:innerHeight}})()");
    assert.equal(bounds.open,true);assert.ok(Math.abs(bounds.iw-bounds.right-12)<3);assert.ok(Math.abs(bounds.cy-bounds.ih/2)<3);
    await fs.writeFile(path.join(output,'boolean-dialog.png'),(await wc.capturePage()).toPNG());await key('Escape');
    await load("addFeature(p,'street',[{x:50,y:180},{x:250,y:184},{x:550,y:180}]);");
    await click(150,182);await key('G');assert.equal(await run("document.getElementById('simplifyDialog')?.open"),true);
    await key('G');assert.equal(await run("!!document.getElementById('simplifyDialog')"),false);
    await key('H');assert.equal(await run("document.getElementById('smoothDialog')?.open"),true);await key('Escape');
    console.log('GEOMETRY_SHORTCUTS_AND_DIALOGS_PASS');
    await run("document.getElementById('openProjectSettings').click()");await wait();
    assert.ok(await run("document.getElementById('projectSettings').getBoundingClientRect().width>=800"));await key('Escape');
    assert.equal(await run("[...document.querySelectorAll('.canvas-bar button')].every(button=>button.title && !/Ctrl\\+|Shift\\+|\\(Tab\\)|\\(M\\)|\\(J\\)|\\(P\\)/.test(button.title))"),true,'toolbar hover tips explain functionality instead of listing shortcuts');
    console.log('EDITOR_REFINEMENT_PASS',output);clearTimeout(timer);app.exit(0);
  } catch(error) {
    console.error('EDITOR_REFINEMENT_FAILED',error);
    try{await fs.writeFile(path.join(output,'failure.png'),(await wc.capturePage()).toPNG())}catch{}
    clearTimeout(timer);app.exit(1);
  }
}));
require(process.env.OFMP_TEST_APP ? path.join(process.env.OFMP_TEST_APP,'electron/main.cjs') : '../electron/main.cjs');
