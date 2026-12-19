const {app}=require('electron'),fs=require('node:fs/promises'),path=require('node:path');
const root=require('../helpers/project-root.cjs'),output=path.join(root,'.desktop-test/refinements-2026-10-28/external-'+Date.now());
app.setPath('userData',path.join(output,'profile'));
const file=path.join(root,'.desktop-test/refinements-2026-10-28/文件 打开.ofmp');process.argv.push(file);
const timeout=setTimeout(()=>app.exit(2),30000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  try{await fs.mkdir(output,{recursive:true});for(let i=0;i<150;i++){const name=await win.webContents.executeJavaScript('document.getElementById("projectName")?.value');if(name==='外部文件测试'){console.log('EXTERNAL_FILE_PASS');clearTimeout(timeout);return app.exit(0)}await new Promise(r=>setTimeout(r,100))}throw Error('EXE argument did not open the project')}catch(error){console.error(error.stack);clearTimeout(timeout);app.exit(1)}
}));require('../../electron/main.cjs');
