const root = require('../helpers/project-root.cjs');
const {app}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {createNativeInput}=require('../helpers/desktop-native-input.cjs');
const output=path.join(root,'.desktop-test','object-style-'+Date.now());
app.setPath('userData',path.join(output,'profile'));app.commandLine.appendSwitch('disable-gpu');
const timer=setTimeout(()=>app.exit(2),180000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents,input=await createNativeInput(wc),results=[];
 const run=s=>wc.executeJavaScript(s),wait=(ms=150)=>new Promise(r=>setTimeout(r,ms));
 const check=async(name,fn)=>{try{await fn();results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:e.stack});} };
 const at=(x,y)=>run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.querySelector('#map').getScreenCTM());return{x:q.x,y:q.y}})()`);
 const button=async s=>{const q=await run(`(()=>{const r=document.querySelector(${JSON.stringify(s)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(q);};
 const load=async(body,setting='insert')=>{await run(`(async()=>{document.querySelectorAll('dialog[open]').forEach(d=>d.close());const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:450};p.extensions.display={lodEnabled:false,lineDragAction:${JSON.stringify(setting)},snapEnabled:false};${body};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'test.ofmp'));const e=document.querySelector('#fileOpen');e.files=t.files;e.dispatchEvent(new Event('change'));})()`);await wait(350);await button('[data-tool="select"]');};
 const state=()=>run('window.__ofmpInputDebug()');
 const crop=async(name,s)=>{const r=await run(`(()=>{const r=document.querySelector(${JSON.stringify(s)}).getBoundingClientRect();return{x:Math.max(0,Math.floor(r.x)),y:Math.max(0,Math.floor(r.y)),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`);await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage(r)).toPNG());};
 try{
 await fs.mkdir(output,{recursive:true});win.setSize(1440,1000);await wait(300);
 for(const id of ['residential','building','water','custom_polygon']) for(const selected of [false,true]) await check(`${id}-${selected?'selected':'unselected'}-edge-insert`,async()=>{
   await load(`addFeature(p,${JSON.stringify(id)},[{x:120,y:120},{x:460,y:120},{x:460,y:340},{x:120,y:340}]);`);
   if(selected)await input.click(await at(280,220));
   await input.drag(await at(280,120),await at(280,80),{steps:8});
   const f=(await state()).featureNodes[0];assert.equal(f.nodes,5,'edge drag must insert a fifth node');
   assert.deepEqual(f.points.filter(q=>q.x<150),[{x:120,y:120},{x:120,y:340}],'existing corners must not move');
 });
 await check('orthogonal-reference-click-is-consumed',async()=>{
   await load(`addFeature(p,'building',[{x:120,y:120},{x:460,y:120},{x:460,y:340},{x:120,y:340}]);`);
   await run(`document.querySelector('[data-category="street"] .layer-name').scrollIntoView({block:'center'})`);await button('[data-category="street"] .layer-name');await input.key('Tab');await input.key('d');
   await input.click(await at(180,390));
   await input.keyDown('Shift');await input.move(await at(280,120));await wait();await input.click(await at(280,120));await input.keyUp('Shift');await input.key('Enter');
   assert.equal((await state()).featureCount,1,'reference click must not commit a new road');
 });
 for(const [id,tab,kind] of [['custom_point','图标','icon'],['custom_polygon','填充','texture']]) await check(`${kind}-svg-import-render`,async()=>{
   await run(`document.querySelectorAll('dialog').forEach(d=>{d.close();d.remove()})`);
   await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {layerStyleDialog}=await import('./src/editor/ui/layer-style-editor.js');window.auditProject=createProject();window.auditFeature=addFeature(auditProject,${JSON.stringify(id)},[{x:100,y:100},{x:300,y:100},{x:300,y:300}].slice(0,${id==='custom_point'?1:3}));layerStyleDialog(auditProject,${JSON.stringify(id)},v=>{window.auditApplied=v},{feature:auditFeature});})()`);
   const svgPath=path.join(output,'square.svg');
   await fs.writeFile(svgPath,'\ufeff<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#e31583"/></svg>');
   await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog',{enabled:true});
   let chooserSeen=false,chooserError=null;
   const chooser=async(_event,method,params)=>{
    if(method!=='Page.fileChooserOpened')return;
    chooserSeen=true;
    try{await wc.debugger.sendCommand('DOM.setFileInputFiles',{files:[svgPath],backendNodeId:params.backendNodeId});}catch(e){chooserError=e;}
   };
   wc.debugger.on('message',chooser);
   const index=await run(`[...document.querySelectorAll('#objectStyle .form-tabs button')].findIndex(b=>b.textContent===${JSON.stringify(tab)})`);await button(`#objectStyle .form-tabs button:nth-child(${index+1})`);await button(`#${kind}Import`);await wait();
   wc.debugger.removeListener('message',chooser);await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog',{enabled:false});
   assert.ok(chooserSeen,'actual browser file chooser must open');if(chooserError)throw chooserError;
   assert.match(await run(`document.querySelector('[name="${kind}Svg"]').value`),/<svg/);
   await crop(kind+'-import','#objectStyle');await button('#objectStyleApply');
   assert.match(await run(`JSON.stringify(window.auditApplied)`),/square.svg/);
   const pixels=await run(`(async()=>{
     const {applyObjectStyleEdit}=await import('./src/editor/model/layer-style-edit.js');const {drawing}=await import('./src/editor/render/render.js');
     applyObjectStyleEdit(auditFeature,auditApplied);auditProject.extent={width:400,height:400};auditProject.extensions.display.lodEnabled=false;
     const c=document.createElement('canvas');c.id='auditCanvas';c.width=400;c.height=400;c.style='position:fixed;top:100px;left:400px;z-index:99999;background:white';document.body.append(c);
     const img=new Image();img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">'+drawing(auditProject,{scale:1,labels:false})+'</svg>');await img.decode();const ctx=c.getContext('2d');ctx.drawImage(img,0,0);const a=ctx.getImageData(0,0,400,400).data;let n=0;for(let i=0;i<a.length;i+=4)if(a[i]>200&&a[i+1]<40&&a[i+2]>70)n++;return n;
   })()`);
   assert.ok(pixels>10,'imported SVG must paint final canvas pixels, got '+pixels);await crop(kind+'-canvas','#auditCanvas');await run(`document.querySelector('#auditCanvas').remove()`);
   await run(`document.querySelector('#objectStyle')?.remove()`);
 });
 await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({output,results},null,2));
 clearTimeout(timer);app.exit(results.every(r=>r.pass)?0:1);
 }catch(e){console.error(e.stack,output);clearTimeout(timer);app.exit(1);}
}));require('../../electron/main.cjs');
