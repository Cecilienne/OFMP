const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const projectRoot = require("../helpers/project-root.cjs");
const {app,dialog}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {createNativeInput}=require("../helpers/desktop-native-input.cjs");
const output=path.join(projectRoot, "scripts",'../.desktop-test/canvas-smart-defaults-'+Date.now());
app.setPath('userData',path.join(output,'profile'));app.commandLine.appendSwitch('disable-gpu');
let saved='test.ofmp';dialog.showSaveDialog=async(_win,options)=>({canceled:false,filePath:path.join(output,saved||path.basename(options.defaultPath))});
const timeout=setTimeout(()=>{console.error('TIMEOUT');app.exit(1);},150000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  const wc=win.webContents,input=await createNativeInput(wc),results=[],errors=[];
  wc.on('console-message',(_,level,message)=>{if(level>=3)errors.push(message);});
  const run=async code=>{const r=await wc.debugger.sendCommand('Runtime.evaluate',{expression:code,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
  const wait=(ms=160)=>new Promise(r=>setTimeout(r,ms));
  const rect=selector=>run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()`);
  const button=async selector=>{const r=await rect(selector);await input.click({x:r.x+r.width/2,y:r.y+r.height/2});await wait();};
  const textButton=async(selector,text)=>{const r=await run(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(text)}));if(!e)throw Error('Missing '+${JSON.stringify(text)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(r);await wait();};
  const menu=async(name,item)=>{await textButton('.menu-bar > button',name);await textButton('.popup-menu button',item);};
  const screen=(x,y)=>run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`);
  const click=async(x,y,opts)=>{await input.click(await screen(x,y),opts);await wait();};
  const fill=async(selector,text)=>{await button(selector);await input.keyDown('Control');await input.key('a');await input.keyUp('Control');await wc.debugger.sendCommand('Input.insertText',{text:String(text)});await wait();};
  const crop=async(name,selector)=>{const r=await rect(selector);await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage({x:Math.max(0,Math.floor(r.x)),y:Math.max(0,Math.floor(r.y)),width:Math.ceil(r.width),height:Math.ceil(r.height)})).toPNG());};
  const state=()=>run('window.__ofmpInputDebug()');
  const load=async(body='')=>{
    await input.key('Escape');
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {applyStyleBundle,builtInStylePreset}=await import('./src/editor/model/style-io.js');const p=createProject();p.extent={width:600,height:400};applyStyleBundle(p,builtInStylePreset(p,'osm'));p.extensions.display.lodEnabled=false;const canvas=document.createElement('canvas');canvas.width=400;canvas.height=240;const ctx=canvas.getContext('2d');for(let i=0;i<4;i++){ctx.fillStyle=['#dcaf64','#78afa1','#829bc1','#c37b87'][i];ctx.fillRect(i%2*200,Math.floor(i/2)*120,200,120);}ctx.fillStyle='white';ctx.font='32px sans-serif';ctx.fillText('Crop image',110,130);p.references.push({id:'picture',name:'裁剪示例.png',data:canvas.toDataURL(),x:160,y:130,width:240,height:144,rotation:0,opacity:1,visible:true,locked:false});${body};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'crop-style.ofmp'));const e=document.getElementById('fileOpen');e.files=t.files;e.dispatchEvent(new Event('change'));})()`);await wait(500);
  };
  const save=async name=>{saved=name+'.ofmp';await button('#saveAs');for(let i=0;i<30;i++){try{return JSON.parse(await fs.readFile(path.join(output,saved),'utf8'));}catch{await wait(80);}}throw Error('save timeout');};
  const handlePoint=selector=>run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});const p=new DOMPoint(0,0).matrixTransform(e.getScreenCTM());return{x:p.x,y:p.y}})()`);
  const check=async(name,fn)=>{if(process.env.OFMP_LAYER_TEST_FILTER&&!name.includes(process.env.OFMP_LAYER_TEST_FILTER))return;try{await fn();results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:e.stack});await fs.writeFile(path.join(output,name+'-failure.png'),(await wc.capturePage()).toPNG());await input.key('Escape');await run(`document.querySelectorAll('dialog[open]').forEach(d=>d.close())`);}console.log(name,results.at(-1).pass);};
  try{
    await fs.mkdir(output,{recursive:true});win.setSize(1500,1000);wc.focus();await wait(400);
    await check('smart-default-and-target-native-drawing',async()=>{
      await load(`p.references=[];addFeature(p,'street',[{x:430,y:40},{x:550,y:360}]);`);
      await button('[data-category="primary"] .layer-name');
      assert.equal(await run(`document.querySelector('[data-smart-road-enabled]').checked`),true);
      assert.equal(await run(`document.querySelector('[data-smart-road="medianWidth"]').value`),'1');
      await input.key('Tab');assert.equal((await state()).tool,'line');await click(80,200);await input.move(await screen(490,200));await wait();
      await crop('smart-target-preview','#map');
      await click(490,200);await input.key('Enter');await wait(300);
      const p=await save('smart-target');const source=p.features.find(f=>f.extensions?.smartRoad?.enabled);
      assert.ok(source);assert.equal(source.extensions.smartRoad.sideGap,1);
      const target=p.features.find(f=>f.category==='street'),a=p.nodes[target.nodes[0]],b=p.nodes[target.nodes.at(-1)];
      const children=p.features.filter(f=>f.extensions?.smartPart?.parent===source.id&&f.geometry==='line');assert.ok(children.length>=2);
      for(const child of children){const q=p.nodes[child.nodes.at(-1)];const cross=(q.x-a.x)*(b.y-a.y)-(q.y-a.y)*(b.x-a.x);assert.ok(Math.abs(cross)<1e-4,JSON.stringify(q));}
      await crop('smart-target-committed','#map');
    });
    await check('canvas-settings-share-style-value-and-all-planet-views',async()=>{
      await load(`p.references=[];Object.assign(p,(await import('./src/planet/project.js')).createPlanet());p.extensions.styleTheme={background:'#c9b184'};p.extensions.planet.graticule=false;`);
      await wait(1000);await menu('文件','项目设置');assert.equal(await run(`document.querySelector('#projectSettings #canvasColor').value`),'#c9b184');await input.key('Escape');await wait();
      const centerPixel=async selector=>{const r=await rect(selector),shot=await wc.capturePage({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:2,height:2});const data=shot.toBitmap();return {r:data[2],g:data[1],b:data[0]};};
      const checkColor=(q,color)=>{const channels=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16));assert.ok(Math.abs(q.r-channels[0])<8&&Math.abs(q.g-channels[1])<8&&Math.abs(q.b-channels[2])<8,JSON.stringify(q));};
      for(const [view,down]of [['globe',null],['mercator',0],['north',1],['south',2]]){
        if(view==='mercator')await selectPlanetProjection(run, 'last-map');
        if(down!==null){await button('#planetProjection');await input.key('Home');for(let i=0;i<down;i++)await input.key('ArrowDown');await input.key('Enter');await wait(900);}
        await wait(500);checkColor(await centerPixel(view==='globe'?'.planet-globe canvas':'.planet-world-surface'),'#c9b184');
        await crop('canvas-'+view,view==='globe'?'.planet-globe canvas':'#viewport');
      }
      // Import a different packaged canvas colour, using the real import UI.
      await menu('样式','导入样式');await run(`(async()=>{const {styleBundle}=await import('./src/editor/model/style-io.js');const {createStyleArchive}=await import('./src/editor/model/style-package.js');const {createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extensions.styleTheme={background:'#98bacb'};const bytes=createStyleArchive(styleBundle(p));const input=document.getElementById('styleFileImport');const dt=new DataTransfer();dt.items.add(new File([bytes],'canvas.style'));input.files=dt.files;input.dispatchEvent(new Event('change'));})()`);await wait(1200);
      checkColor(await centerPixel('.planet-world-surface'),'#98bacb');await selectPlanetProjection(run, 'globe');await wait(1500);checkColor(await centerPixel('.planet-globe canvas'),'#98bacb');await crop('canvas-globe-imported','.planet-globe canvas');
      await menu('文件','项目设置');assert.equal(await run(`document.querySelector('#projectSettings #canvasColor').value`),'#98bacb');await input.key('Escape');
    });
    assert.deepEqual(errors,[]);await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({output,results},null,2));clearTimeout(timeout);app.exit(results.some(r=>!r.pass)?1:0);
  }catch(e){console.error(e.stack);clearTimeout(timeout);app.exit(1);}
}));
require("../../electron/main.cjs");
