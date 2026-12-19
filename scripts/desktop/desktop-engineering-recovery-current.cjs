const {app}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {createNativeInput}=require('../helpers/desktop-native-input.cjs');
const root=require('../helpers/project-root.cjs'),output=path.join(root,'.desktop-test/engineering-recovery-2026-10-29/native-'+Date.now());
app.setPath('userData',path.join(output,'profile'));
const timer=setTimeout(()=>app.exit(2),180000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  const wc=win.webContents,input=await createNativeInput(wc),run=code=>wc.executeJavaScript(code),wait=(ms=180)=>new Promise(r=>setTimeout(r,ms)),results=[];
  const click=async selector=>{const q=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(q);await wait();};
  try{
    await fs.mkdir(output,{recursive:true});win.setSize(1500,1000);wc.focus();await wait(700);
    for(const name of process.env.OFMP_RECOVERED?['recovered-preview.ofmp']:['pinchen.ofmp','玭城.修复前-20261025T133736Z.ofmp','玭城.ofmp']){
      const file=process.env.OFMP_RECOVERED?path.join(root,'.desktop-test/engineering-recovery-2026-10-29',name):path.join('C:/Users/18169/Downloads',name),raw=await fs.readFile(file,'utf8'),p=JSON.parse(raw);
      for(const [scope,layer]of [['road','primary'],['rail','rail']]){
        try{
          if(!await run('document.getElementById("engineeringOptions").hidden'))await click('#engineeringTool');
          await run(`(async()=>{window.guideFixture=${raw};await __ofmpLoadProjectForTest(guideFixture)})()`);
          await click(`[data-category="${layer}"] .layer-name`);
          await input.key('e');await wait(350);
          const result=await run(`(()=>{const g=document.querySelector('[data-engineering-references]');return{active:!document.getElementById('engineeringOptions').hidden,paths:g?.querySelectorAll(':scope > path').length||0,circles:g?.querySelectorAll(':scope > circle').length||0,html:g?.outerHTML.length||0,phase:document.getElementById('engineeringPhase').textContent}})()`);
          const list=p.extensions.engineeringGuides[scope];
          assert.equal(result.active,true);assert.equal(result.paths+result.circles,list.filter(g=>!g.invalid).length,JSON.stringify(result));
          const rect=await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`);
          await fs.writeFile(path.join(output,name+'-'+scope+'.png'),(await wc.capturePage(rect)).toPNG());
          results.push({name,scope,count:list.length,...result,pass:true});
        }catch(e){results.push({name,scope,pass:false,error:e.stack});console.error(e.stack);}
      }
    }
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({output,results}));clearTimeout(timer);app.exit(results.every(x=>x.pass)?0:1);
  }catch(e){console.error(e);clearTimeout(timer);app.exit(1);}
}));
require('../../electron/main.cjs');
