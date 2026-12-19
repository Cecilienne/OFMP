const {app,BrowserWindow}=require('electron'),fs=require('node:fs/promises'),path=require('node:path');
const root=require('../helpers/project-root.cjs'),output=path.join(root,'.desktop-test/platform-simplify-commit');
app.setPath('userData',path.join(output,'profile'));
const timer=setTimeout(()=>app.exit(2),60000);
app.whenReady().then(async()=>{
  const{drawing}=await import('../../src/editor/render/render.js');
  const win=new BrowserWindow({width:1500,height:850,useContentSize:true,show:false});
  for(const tag of ['before','after'])for(const{name,project,focus}of JSON.parse(await fs.readFile(path.join(output,tag+'-scenes.json'),'utf8'))){
    const minX=Math.min(...focus.map(p=>p.x)),maxX=Math.max(...focus.map(p=>p.x)),minY=Math.min(...focus.map(p=>p.y)),maxY=Math.max(...focus.map(p=>p.y));
    const w=Math.max(maxX-minX+180,(maxY-minY+180)*1500/820),h=w*820/1500,viewport={x:(minX+maxX-w)/2,y:(minY+maxY-h)/2,w,h},scale=1500/w;
    const file=path.join(output,name+'.html');
    await fs.writeFile(file,`<body style="margin:0;background:#f2f0e9;font:18px sans-serif"><div style="height:30px">${name}</div><svg width="1500" height="820" viewBox="${viewport.x} ${viewport.y} ${w} ${h}">${drawing(project,{scale,layoutScale:scale,viewport,labels:false,references:false})}</svg></body>`);
    await win.loadFile(file);await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await fs.writeFile(path.join(output,name+'.png'),(await win.webContents.capturePage()).toPNG());
  }
  win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timer);app.exit(1)});
