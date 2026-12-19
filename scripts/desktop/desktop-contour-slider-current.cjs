const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const{app}=require('electron'),root=require('../helpers/project-root.cjs'),{createNativeInput}=require('../helpers/desktop-native-input.cjs');
const output=path.join(root,'.desktop-test','contour-slider-current');
app.setPath('userData',path.join(output,'profile'));
const timer=setTimeout(()=>app.exit(2),100000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents,input=await createNativeInput(wc),run=c=>wc.executeJavaScript(c),wait=(ms=150)=>new Promise(r=>setTimeout(r,ms));
 const control=async selector=>input.click(await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`));
 const shot=async n=>fs.writeFile(path.join(output,n+'.png'),(await wc.capturePage()).toPNG());
 const at=async(x,y)=>run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
 const sliders=()=>run(`Array.from(document.querySelectorAll('input[type=range]')).filter(e=>e.getBoundingClientRect().width).map(e=>({id:e.id,appearance:getComputedStyle(e).appearance,background:getComputedStyle(e).backgroundImage,h:e.getBoundingClientRect().height,thumb:getComputedStyle(e,'::-webkit-slider-thumb').backgroundColor}))`);
 try{
  await fs.mkdir(output,{recursive:true});win.setSize(1600,1050);win.setIgnoreMouseEvents(true);wc.focus();await wait(600);
  const raw=JSON.parse(await fs.readFile(process.env.OFMP_CONTOUR_INPUT||'C:/Users/18169/Downloads/玭城.ofmp','utf8'));
  const expected=raw.features.filter(f=>['contour','contour_major'].includes(f.category));
  assert.ok(expected.length>0,'Contour preservation needs a document containing contours');
  const checked=await run(`(async()=>{const{validateProject}=await import('./src/editor/model/model.js');let skipped=0;
   const p=validateProject(${JSON.stringify(raw)},{tolerant:true,onWarning:n=>skipped+=n});await window.__ofmpLoadProjectForTest(p);
   return{skipped,count:p.features.filter(f=>['contour','contour_major'].includes(f.category)).length};})()`);
  assert.equal(checked.count,expected.length);assert.equal(checked.skipped,0);
  await fs.writeFile(path.join(output,'contour-verification.json'),JSON.stringify(checked));
  await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:400};
   addFeature(p,'rail',[{x:100,y:180},{x:200,y:150},{x:350,y:200},{x:500,y:140}]);await window.__ofmpLoadProjectForTest(p);})()`);await wait(400);
  await input.click(await at(280,177));await control('#simplifyTool');await wait();
  assert.ok((await sliders()).every(s=>s.appearance==='none'&&s.background.includes('linear-gradient')&&s.h<=15));await shot('simplify');
  await input.key('Escape');await control('#smoothTool');await wait();
  assert.ok((await sliders()).every(s=>s.appearance==='none'&&s.background.includes('linear-gradient')&&s.h<=15));await shot('smooth');await input.key('Escape');
  await control('#fillTool');await wait();
  const alignment=[];
  for(const width of [1400,1600,1900]){
   win.setSize(width,1050);await wait(250);
   const fields=await run(`(()=>{const label=document.querySelector('.fill-building-fit'),control=label.querySelector('.fill-fit-controls'),range=control.querySelector('input'),row=label.getBoundingClientRect(),slider=range.getBoundingClientRect(),number=document.querySelector('[data-fill-edge-setback]')?.getBoundingClientRect();return{row:{y:row.y,h:row.height},slider:{y:slider.y,h:slider.height},appearance:getComputedStyle(range).appearance}})()`);
   assert.ok(Math.abs(fields.row.y+fields.row.h/2-fields.slider.y-fields.slider.h/2)<1,JSON.stringify(fields));alignment.push({width,...fields});
  }
  await shot('fill-aligned');await fs.writeFile(path.join(output,'results.json'),JSON.stringify({checked,alignment},null,2));
  console.log(output);clearTimeout(timer);app.exit(0);
 }catch(e){console.error(e);await shot('failure').catch(()=>{});clearTimeout(timer);app.exit(1);}
}));
if(process.env.OFMP_PLATFORM_PACKAGE_ROOT)require(path.join(process.env.OFMP_PLATFORM_PACKAGE_ROOT,'electron','main.cjs'));
else require('../../electron/main.cjs');
