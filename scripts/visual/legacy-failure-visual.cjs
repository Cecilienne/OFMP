const { app } = require('electron');
const fs=require('node:fs/promises'),path=require('node:path');
const assert=require('node:assert/strict');
const root=require('../helpers/project-root.cjs'),output=path.join(root,'.desktop-test','legacy-failure-visual-'+Date.now());
app.setPath('userData',path.join(output,'profile'));
const timeout=setTimeout(()=>app.exit(2),60000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  try{
    const wc=win.webContents;win.setSize(1500,1000);await fs.mkdir(output,{recursive:true});await new Promise(resolve=>setTimeout(resolve,300));
    await wc.executeJavaScript(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject(),r=document.getElementById('map').getBoundingClientRect();p.extent={width:r.width/1.12,height:r.height/1.12};p.defaults.primary={smartRoadEnabled:false};p.extensions.display.lodEnabled=false;const road=addFeature(p,'primary',[{x:0,y:400},{x:1000,y:400}],{name:'中央大道',style:{widthM:30}});window.failureVisualProject=p;window.auditLabelIds={road:road.id};await window.__ofmpLoadProjectForTest(p)})()`);
    await new Promise(resolve=>setTimeout(resolve,300));
    await wc.executeJavaScript(`(async()=>{const{addFeature}=await import('./src/editor/model/model.js'),labels=[...document.querySelectorAll('#scene [data-label="'+window.auditLabelIds.road+'"]')],r=labels[Math.min(1,labels.length-1)].getBoundingClientRect(),q=new DOMPoint((r.x+r.right)/2,(r.y+r.bottom)/2).matrixTransform(document.getElementById('map').getScreenCTM().inverse());window.failureVisualAnchor={x:q.x,y:q.y};const city=addFeature(window.failureVisualProject,'label_city',[q],{name:'中心城市',properties:{place:'city'},label:{priority:100}});window.auditLabelIds.city=city.id;await window.__ofmpLoadProjectForTest(window.failureVisualProject)})()`);
    await new Promise(resolve=>setTimeout(resolve,500));
    const result=await wc.executeJavaScript(`(()=>{const read=id=>[...document.querySelectorAll('#scene [data-label="'+id+'"]')].map(e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,x2:r.right,y2:r.bottom}});const road=read(window.auditLabelIds.road),city=read(window.auditLabelIds.city),overlaps=[];for(const a of road)for(const b of city)if(a.x<b.x2&&a.x2>b.x&&a.y<b.y2&&a.y2>b.y)overlaps.push({road:a,city:b});const point=new DOMPoint(window.failureVisualAnchor.x,window.failureVisualAnchor.y).matrixTransform(document.getElementById('map').getScreenCTM());return{scale:document.getElementById('map').getScreenCTM().a,road,city,overlaps,crop:{x:Math.max(0,Math.floor(point.x-200)),y:Math.max(0,Math.floor(point.y-70)),width:450,height:140}}})()`);
    await fs.writeFile(path.join(output,'road-place-overlap.png'),(await wc.capturePage(result.crop)).toPNG());
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(result,null,2));
    assert.ok(result.road.length&&result.city.length,'both label types must still render');
    assert.deepEqual(result.overlaps,[],'default road and place text must not overlap in actual screen pixels');
    console.log(JSON.stringify({output,...result}));clearTimeout(timeout);app.exit(0);
  }catch(error){console.error(error.stack);clearTimeout(timeout);app.exit(1);}
}));
require('../../electron/main.cjs');
