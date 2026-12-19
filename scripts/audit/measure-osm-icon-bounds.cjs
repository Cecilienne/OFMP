const projectRoot = require("../helpers/project-root.cjs");
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs/promises');const path=require('node:path');
const root=path.join(projectRoot);
const symbolRoot=path.resolve(root,'..','OFMP-assets-archive','map-symbols');
app.commandLine.appendSwitch('disable-gpu');
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:false}});
  await win.loadURL('data:text/html,<body></body>');
  const paths=JSON.parse(await fs.readFile(path.join(root,'test-fixtures/osm-carto-source/point-assets.json'),'utf8'));
  const result={};
  for(const file of paths){
    const raw=await fs.readFile(path.join(symbolRoot,/^(temaki|maki)\//.test(file)?file.split('/')[0]:'osm-carto',path.basename(file)),'utf8');
    const svg=raw.match(/<svg\b[\s\S]*?<\/svg>/i)?.[0];
    result[file]=await win.webContents.executeJavaScript(`(()=>{document.body.innerHTML=${JSON.stringify(svg)};const r=document.querySelector('svg').getBBox();return{x:r.x,y:r.y,width:r.width,height:r.height}})()`);
  }
  await fs.writeFile(path.join(root,'test-fixtures/osm-carto-source/icon-bounds.json'),JSON.stringify(result,null,2));
  console.log('ICON_BOUNDS_MEASURED',paths.length);app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
