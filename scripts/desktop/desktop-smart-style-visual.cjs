const {app}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const root=require('../helpers/project-root.cjs'),{createNativeInput}=require('../helpers/desktop-native-input.cjs');
const out=path.join(root,'.desktop-test/smart-style-2026-10-28/map-visual-'+Date.now());
app.setPath('userData',path.join(out,'profile'));const timer=setTimeout(()=>app.exit(2),600000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents,input=await createNativeInput(wc),run=s=>wc.executeJavaScript(s),wait=ms=>new Promise(r=>setTimeout(r,ms)),rows=[];
 const until=async s=>{for(let i=0;i<300;i++){if(await run(s))return;await wait(60)}throw Error('timeout '+s)};
 const clickText=async(selector,text)=>{const q=await run(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.trim().startsWith(${JSON.stringify(text)}));if(!e)throw Error('Missing '+${JSON.stringify(text)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(q)};
 const scale=()=>run('document.getElementById("map").getScreenCTM().a');
 const center=()=>run('(()=>{const r=document.getElementById("viewport").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()');
 const zoom=async z=>{const q=await center();for(let i=0;i<80;i++){const now=Math.log2(await scale()*156543.033928);if(Math.floor(now+1e-7)===z)return now;await input.wheel(q,now<z?-100:100)}throw Error('zoom did not settle '+z)};
 const shot=async name=>{await run('document.fonts.ready');await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');const r=await run('(()=>{const r=document.getElementById("viewport").getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()');await fs.writeFile(path.join(out,name+'.png'),(await wc.capturePage(r)).toPNG())};
 try {
  await fs.mkdir(out,{recursive:true});win.setSize(1600,1050);wc.setBackgroundThrottling(false);await until('typeof window.__ofmpLoadProjectForTest==="function"');
  const source=await fs.readFile('C:/Users/18169/Downloads/玭城.ofmp','utf8');await fs.writeFile(path.join(out,'source.ofmp'),source);
  await run(`window.visualSource=${source};window.visualProject=visualSource;window.__ofmpLoadProjectForTest(visualSource)`);
  const stats=await run('({features:visualSource.features.length,nodes:Object.keys(visualSource.nodes).length})');rows.push(stats);
  const origin=await run('new DOMPoint(14500,10800).matrixTransform(document.getElementById("map").getScreenCTM()).toJSON()'),target=await center();
  await input.drag(target,{x:target.x+(target.x-origin.x),y:target.y+(target.y-origin.y)},{button:'middle',steps:12});
  for(const [id,name] of [['osm','使用 OSM 默认样式'],['gray','使用灰色样式'],['dark','使用暗黑样式']]) {
   await clickText('.menu-bar button','样式');await clickText('.popup-menu button',name);await wait(600);
   for(const z of[12,14,16,18]) {await zoom(z);await wait(250);const info=await run('({label:document.getElementById("zoomLabel").textContent,objects:document.querySelectorAll("#scene [data-id]").length,labels:document.querySelectorAll("#scene [data-label]").length,invalid:/NaN|Infinity|undefined/.test(document.getElementById("scene").innerHTML)})');assert.equal(info.invalid,false);assert.ok(info.objects>0);await shot(id+'-save-z'+z);rows.push({preset:id,z,...info});}
  }
  await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1600,height:1000};p.extensions.display.lodEnabled=false;const smart={enabled:true,version:2,mode:'undivided',forwardWidth:10,backwardWidth:10,medianWidth:4};for(const [i,c]of['motorway','primary','tertiary'].entries()){const y=180+i*300;for(const offset of[-7,7])addFeature(p,c,[{x:100,y:y+offset},{x:650,y:y+offset}],{style:{widthM:10},extensions:{smartRoad:{enabled:false}}});addFeature(p,c,[{x:850,y},{x:1400,y}],{extensions:{smartRoad:smart}})}window.visualProject=p;await __ofmpLoadProjectForTest(p)})()`);
  for(const [id,name]of[['osm','使用 OSM 默认样式'],['gray','使用灰色样式'],['dark','使用暗黑样式']]){await clickText('.menu-bar button','样式');await clickText('.popup-menu button',name);for(const z of[14,16]){await zoom(z);await shot(id+'-equal-10m-z'+z);rows.push({preset:id,widthComparison:true,z})}}
  console.log(JSON.stringify({out,rows}));await fs.writeFile(path.join(out,'results.json'),JSON.stringify(rows,null,2));clearTimeout(timer);app.exit(0);
 }catch(e){console.error(e.stack);await fs.writeFile(path.join(out,'error.txt'),e.stack);clearTimeout(timer);app.exit(1)}
}));require('../../electron/main.cjs');
