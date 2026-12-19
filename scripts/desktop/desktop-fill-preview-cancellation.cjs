const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'fill-preview-cancellation-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(root,'.desktop-test','fill-diversity-audit','source.ofmp')] });
const timer = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc=win.webContents,input=await createNativeInput(wc),run=s=>wc.executeJavaScript(s),wait=ms=>new Promise(r=>setTimeout(r,ms)),results=[];
  const until=async s=>{for(let i=0;i<1500;i++){if(await run(s))return;await wait(20);}throw Error('Timeout '+s);};
  const at=q=>run(`(()=>{const p=new DOMPoint(${q.x},${q.y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
  const click=async selector=>{const p=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(p);};
  const begin=async()=>{
    await input.move({x:20,y:100});
    await run(`(async()=>{const r=await window.desktop.openProject(),p=JSON.parse(r.data);p.extensions.smartFill={mode:'building',buildingLayer:'building',building:{style:'china',buildingMode:'block',ignoreLowRoads:true,excludeLand:false,excludeBuildings:false,maxBlockArea:1e15}};await window.__ofmpLoadProjectForTest(p)})()`);
    await click('#layerSearch');await input.keyDown('Control');await input.key('a');await input.keyUp('Control');await wc.debugger.sendCommand('Input.insertText',{text:'建筑'});await wait(80);await click('[data-category="building"] .layer-name');await input.key('y');
    await until('document.getElementById("map").dataset.tool==="fill"');await wait(120);
    await run('window.fillCancelTrace.length=0');
    await input.move(await at({x:15000,y:9500}));
    await until('window.fillCancelTrace.some(e=>e.type==="post"&&e.preview)');
    return run('window.fillCancelTrace.find(e=>e.type==="post"&&e.preview).worker');
  };
  const check=async(name,fn)=>{try{await fn();results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:e.stack,trace:await run('window.fillCancelTrace')});}console.log(JSON.stringify(results.at(-1)));await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));};
  try{
    await fs.mkdir(output,{recursive:true});win.setSize(1600,1050);wc.focus();wc.setBackgroundThrottling(false);
    await until('typeof window.__ofmpLoadProjectForTest==="function"');
    await run(`(()=>{const Base=window.Worker;let serial=0;window.fillCancelTrace=[];window.Worker=class extends Base{constructor(...args){super(...args);this.auditId=++serial;this.addEventListener('message',e=>{if(!e.data.plan)window.fillCancelTrace.push({type:'complete',worker:this.auditId,id:e.data.id,at:performance.now()});});}postMessage(m,...rest){window.fillCancelTrace.push({type:'post',worker:this.auditId,id:m.id,preview:!!m.previewOnly,point:m.point,at:performance.now()});return super.postMessage(m,...rest);}terminate(){window.fillCancelTrace.push({type:'terminate',worker:this.auditId,at:performance.now()});return super.terminate();}}})()`);
    await check('moving to another block terminates the obsolete range computation',async()=>{
      const id=await begin();await input.move(await at({x:14200,y:10460}));await wait(90);
      assert.ok(await run(`window.fillCancelTrace.some(e=>e.type==='terminate'&&e.worker===${id})`),'obsolete preview worker kept running after the pointer moved');
      assert.ok(!await run(`window.fillCancelTrace.some(e=>e.type==='complete'&&e.worker===${id})`),'old computation completed instead of being interrupted');
      await until(`(()=>{const p=document.querySelector('[data-fill-preview]');return !!p&&p.isPointInFill(new DOMPoint(14200,10460))})()`);
    });
    await check('leaving the canvas interrupts the active range computation',async()=>{
      const id=await begin();await input.move({x:20,y:100});await wait(90);
      assert.ok(await run(`window.fillCancelTrace.some(e=>e.type==='terminate'&&e.worker===${id})`),'canvas leave kept the old computation alive');
    });
    await check('closing fill interrupts the active range computation',async()=>{
      const id=await begin();await input.key('y');await wait(90);
      assert.ok(await run(`window.fillCancelTrace.some(e=>e.type==='terminate'&&e.worker===${id})`),'closing fill kept the old computation alive');
    });
  }catch(e){results.push({name:'harness',pass:false,error:e.stack});}
  await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({output,results}));clearTimeout(timer);app.exit(results.every(r=>r.pass)?0:1);
}));
require('../../electron/main.cjs');
