const projectRoot = require("../helpers/project-root.cjs");
const {app}=require('electron');const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {createNativeInput}=require("../helpers/desktop-native-input.cjs");
const out=path.join(projectRoot, ".desktop-test",'current-area-'+Date.now());app.setPath('userData',path.join(out,'profile'));app.commandLine.appendSwitch('force-device-scale-factor','1');const timer=setTimeout(()=>app.exit(2),60000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents,run=s=>wc.executeJavaScript(s),input=await createNativeInput(wc),wait=(ms=160)=>new Promise(r=>setTimeout(r,ms));
 try{await fs.mkdir(out,{recursive:true});win.setSize(1400,950);
 const load=async(coincident=false)=>{await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display={lodEnabled:false};const f=addFeature(p,'water',[{x:200,y:200},{x:800,y:200},{x:800,y:450},{x:200,y:450}]);f.openPath=true;if(${coincident}){p.nodes.end={...p.nodes[f.nodes[0]]};f.nodes.push('end');}window.__faceId=f.id;const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'area.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(600);};
 const at=(x,y)=>run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`);
 const capture=async(name)=>{await wait(150);const rect=await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`);const im=await wc.capturePage(rect);assert.ok(!im.isEmpty());await fs.writeFile(path.join(out,name+'.png'),im.toPNG());};
 for(const coincident of [false,true]){await load(coincident);await input.click(await at(500,200));await capture('open-'+coincident);await input.key('j');await wait();const state=await run('window.__ofmpInputDebug()');assert.equal(state.faces[0].openPath,false);assert.equal(state.faces[0].nodes.length,4);await capture('closed-'+coincident);}
 await load();await input.click(await at(500,200));await input.move(await at(200,450));await wait();await input.key('Tab');await wait();assert.ok((await run('window.__ofmpInputDebug()')).continuing);
 await input.click(await at(200,200));await input.click(await at(200,200),{count:2});await wait();
 const state=await run('window.__ofmpInputDebug()');assert.equal(state.faces[0].openPath,false);assert.equal(new Set(state.faces[0].nodes).size,state.faces[0].nodes.length);await capture('double-click-closed');
 console.log('CURRENT_AREA_NATIVE_PASS',JSON.stringify({out,state}));clearTimeout(timer);app.exit(0);
 }catch(e){console.error('CURRENT_AREA_NATIVE_FAIL',e.stack||e);clearTimeout(timer);app.exit(1);}
}));require("../../electron/main.cjs");
