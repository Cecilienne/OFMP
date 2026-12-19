const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {app,ipcMain}=require('electron'),root=require('../helpers/project-root.cjs');
const out=path.join(root,'.desktop-test/startup-load-current');
app.setPath('userData',path.join(out,'profile'));
const timer=setTimeout(()=>app.exit(2),20000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 try{
  await fs.mkdir(out,{recursive:true});
  const result=await win.webContents.executeJavaScript(`(async()=>{
    const{createProject,addFeature}=await import('./src/editor/model/model.js');
    const p=createProject();p.name='User opened this document';const f=addFeature(p,'rail',[{x:100,y:100},{x:400,y:100}]);
    await window.__ofmpLoadProjectForTest(p);await new Promise(r=>setTimeout(r,3500));
    return{expected:f.id,actual:window.__ofmpInputDebug().featureNodes.map(f=>f.id)};
  })()`);
  assert.deepEqual(result.actual,[result.expected]);
  await fs.writeFile(path.join(out,'results.json'),JSON.stringify({passed:true,...result},null,2));
  console.log('A late recovery kept the explicitly opened document');clearTimeout(timer);app.exit(0);
 }catch(e){console.error(e);clearTimeout(timer);app.exit(1);}
}));
if(process.env.OFMP_PLATFORM_PACKAGE_ROOT)require(path.join(process.env.OFMP_PLATFORM_PACKAGE_ROOT,'electron/main.cjs'));
else require('../../electron/main.cjs');
ipcMain.removeHandler('recover');
ipcMain.handle('recover',async()=>{
 const {createProject,addFeature}=await import('../../src/editor/model/model.js');
 const p=createProject();p.name='Late recovery';addFeature(p,'street',[{x:0,y:0},{x:200,y:200}]);
 await new Promise(r=>setTimeout(r,2000));return{data:JSON.stringify(p),time:Date.now(),path:'late-test-recovery.ofmp'};
});
