const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path');
const root = require('../helpers/project-root.cjs');
const output = path.join(root, '.desktop-test', 'planet-alpha-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 90000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  try {
    await fs.mkdir(output, { recursive: true });
    const result = await win.webContents.executeJavaScript(`(async()=>{
      const THREE=await import('./assets/vendor/three/three.module.js');
      const {GeographicRasterScene}=await import('./src/planet/raster-renderer.js');
      const {projectedRasterFrame}=await import('./src/planet/raster-geography.js');
      const {vectorImage}=await import('./src/planet/vector-image.js');
      const {planetParameters,planetExtent}=await import('./src/planet/coordinates.js');
      const renderer=new THREE.WebGLRenderer({alpha:true,antialias:false,preserveDrawingBuffer:true});
      renderer.setSize(320,128);renderer.setClearColor('#ffffff',1);
      const xml='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="128"><g fill="white" fill-opacity=".6"><rect x="16.2" y="12.2" width="90.4" height="25.4"/><circle cx="170.3" cy="24.3" r="13.2"/></g><text x="16" y="85" font-size="23" font-family="Microsoft YaHei,sans-serif" fill="#333333" stroke="rgba(255,255,255,.6)" stroke-width="4" stroke-linejoin="round" paint-order="stroke">通阳区 新岛区</text><circle cx="255" cy="77" r="12" fill="#0099cc" stroke="white" stroke-width="3"/></svg>';
      const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(xml);await image.decode();
      const source=document.createElement('canvas');source.width=320;source.height=128;source.getContext('2d').drawImage(image,0,0);
      const results=[],gallery=document.createElement('canvas');gallery.width=640;gallery.height=128*36;
      const gc=gallery.getContext('2d');
      for(const projection of ['mercator','north','south'])for(const kind of ['vector','image'])for(const background of ['#ffffff','#aed3de','#555555'])for(const opacity of [1,.35]){
        renderer.setClearColor(background,1);
        const planet=planetParameters({editorProjection:projection}),extent=planetExtent(planet),box={x:extent.width/2-160,y:extent.height/2-64,w:320,h:128};
        const input=kind==='vector'?await vectorImage(new TextEncoder().encode(xml)):image;
        const scene=new GeographicRasterScene(renderer);await scene.setLayers([{id:'label',image:input,opacity,frame:projectedRasterFrame(planet,box)}],planet);
        const view={...box,x:box.x+.37,y:box.y+.21};scene.updateFlat(view,planet);renderer.clear();scene.render();
        const expected=document.createElement('canvas');expected.width=320;expected.height=128;
        const ec=expected.getContext('2d',{willReadFrequently:true});ec.fillStyle=background;ec.fillRect(0,0,320,128);ec.globalAlpha=opacity;ec.drawImage(source,-.37,-.21);
        const actual=document.createElement('canvas');actual.width=320;actual.height=128;const ac=actual.getContext('2d',{willReadFrequently:true});ac.drawImage(renderer.domElement,0,0);
        const a=ac.getImageData(0,0,320,128).data,e=ec.getImageData(0,0,320,128).data;
        let whiteEdgeDarkPixels=0,textDarkFringe=0,maxError=0,maxTextError=0,maxIconInteriorError=0,maxSample=null;
        for(let y=0;y<115;y++)for(let x=5;x<280;x++){
          const i=(y*320+x)*4,d=e[i]-a[i];for(let c=0;c<3;c++){const error=Math.abs(e[i+c]-a[i+c]);if(x<220&&y>48)maxTextError=Math.max(maxTextError,error);if(x>=250&&x<=259&&y>=72&&y<=81)maxIconInteriorError=Math.max(maxIconInteriorError,error);if(error>maxError){maxError=error;maxSample={x,y,actual:[...a.slice(i,i+4)],expected:[...e.slice(i,i+4)]}}}
          if(background==='#ffffff'&&y<45&&a[i]<248)whiteEdgeDarkPixels++;
          if(y>48&&e[i]>248&&d>15)textDarkFringe++;
        }
        const row=results.length;gc.drawImage(expected,0,row*128);gc.drawImage(actual,320,row*128);
        // Chromium rasterizes curved SVG shape edges differently on canvas
        // and texture upload. Keep their full difference as diagnostic data;
        // assert the actual icon color, every text pixel and white alpha edges.
        results.push({projection,kind,background,opacity,whiteEdgeDarkPixels,textDarkFringe,maxTextError,maxIconInteriorError,maxError,maxSample,pass:whiteEdgeDarkPixels===0&&textDarkFringe===0&&maxTextError<=4&&maxIconInteriorError<=4});scene.dispose();
      }
      renderer.dispose();return{results,png:gallery.toDataURL().split(',')[1]};
    })()`);
    await fs.writeFile(path.join(output,'comparison.png'),Buffer.from(result.png,'base64'));
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(result.results,null,2));
    console.log(JSON.stringify({output,results:result.results},null,2));
    clearTimeout(timer);app.exit(result.results.every(r=>r.pass)?0:1);
  } catch(error){console.error(error);clearTimeout(timer);app.exit(1);}
}));
require('../../electron/main.cjs');
