const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/bridge-order-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(1), 60000);
app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      win.webContents.setBackgroundThrottling(false);
      const results = await win.webContents.executeJavaScript(`(async () => {
        const {createProject,addFeature} = await import('./src/editor/model/model.js');
        const {setLineOverlap} = await import('./src/editor/model/line-overlaps.js');
        const {drawing} = await import('./src/editor/render/render.js');
        const baseline = ${process.argv.includes('--baseline')} ? (await import('./src/editor/render/render-mask-baseline.js')).drawing : null;
        const raster = async (markup, scale) => {
          const canvas = document.createElement('canvas');
          canvas.width=400*scale;canvas.height=300*scale;
          const image=new Image();
          const ready=new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;});
          image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+canvas.width+'" height="'+canvas.height+'" viewBox="0 0 400 300">'+markup+'</svg>');
          await ready;
          const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
          return {pixels:ctx.getImageData(0,0,canvas.width,canvas.height).data,png:canvas.toDataURL()};
        };
        const difference=(a,b)=>{let n=0;for(let i=0;i<a.length;i+=4) if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>1)n++;return n;};
        const results=[];
        for(const structure of ['bridge','tunnel']) for(const scale of [1,2,3]) {
          const p=createProject();p.extent={width:400,height:300};p.extensions.display={lodEnabled:false};
          const upper=addFeature(p,'trunk',[{x:40,y:30},{x:180,y:100},{x:280,y:240}]);
          const lower=addFeature(p,'trunk',[{x:20,y:20},{x:370,y:280}]);
          upper.structure=lower.structure=structure;
          upper.style.widthM=24;lower.style.widthM=70;
          upper.properties.oneway=lower.properties.oneway='';
          setLineOverlap(p,upper.id,lower.id);
          const actual=await raster(drawing(p,{scale,labels:false}),scale);
          const old=baseline ? await raster(baseline(p,{scale,labels:false}),scale) : null;
          p.features=[lower,upper];p.extensions.lineOverlaps=[];
          const expected=await raster(drawing(p,{scale,labels:false}),scale);
          results.push({structure,scale,different:difference(actual.pixels,expected.pixels),baseline:old?difference(old.pixels,expected.pixels):null,png:actual.png});
        }
        return results;
      })()`);
      await fs.mkdir(output, { recursive: true });
      for (const result of results) {
        await fs.writeFile(
          path.join(output, result.structure + '-' + result.scale + '.png'),
          Buffer.from(result.png.split(',')[1], 'base64'),
        );
        delete result.png;
        assert.equal(result.different, 0, JSON.stringify(result));
      }
      if (process.argv.includes('--baseline')) assert.ok(results.some((r) => r.baseline > 0));
      console.log(JSON.stringify(results));
      console.log(output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
