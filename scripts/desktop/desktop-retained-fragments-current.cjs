const {app}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const root=require('../helpers/project-root.cjs'),output=path.join(root,'.desktop-test/style-width-workflow-2026-11-02/retained-native-'+Date.now());app.setPath('userData',path.join(output,'profile'));
const timeout=setTimeout(()=>app.exit(2),120000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents;try{
  win.setPosition(-16000,0);win.setSize(1600,1100);wc.setBackgroundThrottling(false);
  const project=JSON.parse(await fs.readFile(path.join(root,'.desktop-test/scatter-display-roads-2026-11-01/source.ofmp'),'utf8'));
  const result=await wc.executeJavaScript(`(async()=>{
   const{validateProject,addFeature}=await import('./src/editor/model/model.js'),{drawing}=await import('./src/editor/render/render.js'),{updateRetainedScene,retainedSceneMatches}=await import('./src/editor/render/retained-scene.js');
   const p=validateProject(${JSON.stringify(project)});p.extensions.display.lodEnabled=false;
   const plans=[],capture=()=>{let parts;drawing(p,{scale:.2,labels:false,references:false,background:false,sceneParts:value=>parts=value});plans.push(parts)};
   capture();addFeature(p,'building',[{x:100,y:100},{x:115,y:100},{x:115,y:120},{x:100,y:120}],{id:'benchmark-added-building'});capture();
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 '+p.extent.width+' '+p.extent.height);svg.style.cssText='position:fixed;left:0;top:0;width:1200px;height:800px;pointer-events:none';document.body.append(svg);
   const rows=[];for(const method of['full','structured','full','structured']){
    const host=document.createElementNS(svg.namespaceURI,'g');svg.replaceChildren(host);const input=parts=>method==='structured'?parts:{geometry:parts.geometry,decorations:parts.decorations};updateRetainedScene(host,input(plans[0]));host.getBBox();
    const samples=[];for(let i=0;i<8;i++){const parts=plans[(i+1)%2],start=performance.now();updateRetainedScene(host,input(parts));host.getBBox();samples.push(performance.now()-start);if(!retainedSceneMatches(host))throw Error('Retained fragment tree differs from full output');}rows.push({method,samples});
   }svg.remove();return{features:p.features.length,bytes:plans[0].geometry.length,rows};
  })()`);
  await fs.mkdir(output,{recursive:true});await fs.writeFile(path.join(output,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({output,features:result.features,bytes:result.bytes,rows:result.rows.map(r=>({method:r.method,mean:r.samples.reduce((a,b)=>a+b)/r.samples.length}))}));
  clearTimeout(timeout);app.exit(0);
 }catch(error){console.error(error);clearTimeout(timeout);app.exit(1);}
}));require('../../electron/main.cjs');
