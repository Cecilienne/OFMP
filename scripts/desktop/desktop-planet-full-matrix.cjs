const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/planet-full-matrix-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const savePath = path.join(output, 'matrix.ofmp');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timer = setTimeout(() => { console.error('planet matrix timeout'); app.exit(1); }, 180000);
app.on('browser-window-created', (_, win) => {
  const errors = [];
  win.webContents.on('console-message', (_, level, message) => { if (level >= 3) errors.push(message); });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents; wc.setBackgroundThrottling(false);
    await wc.executeJavaScript('window.addEventListener("error",e=>console.error("ERRSTACK",e.error?.stack||e.message));window.addEventListener("unhandledrejection",e=>console.error("REJSTACK",e.reason?.stack||e.reason));');
    const js = code => wc.executeJavaScript(code);
    const wait = (ms = 100) => new Promise(r => setTimeout(r, ms));
    const point = (x,y) => js('(()=>{const r=document.getElementById("map").getBoundingClientRect();return {x:r.left+r.width*' + x + ',y:r.top+r.height*' + y + '}})()');
    const click = async (x,y,count=1) => { for (const type of ['mouseMove','mouseDown','mouseUp']) wc.sendInputEvent({type,x:Math.round(x),y:Math.round(y),button:'left',clickCount:count}); await wait(120); };
    const mapClick = async (x,y) => { const p=await point(x,y); await click(p.x,p.y); };
    const press = async key => { wc.sendInputEvent({type:'keyDown',keyCode:key}); wc.sendInputEvent({type:'keyUp',keyCode:key}); await wait(180); };
    const save = async () => { await js('document.getElementById("save").click()'); for(let i=0;i<100;i++){try{return JSON.parse(await fs.readFile(savePath,'utf8'));}catch{await wait(30);}} throw Error('save timeout'); };
    const importSource = async (tag,lon,lat) => {
      const image = tag === 'A'
        ? 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2NCIgaGVpZ2h0PSI2NCI+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiBmaWxsPSIjZDY2YTVjIi8+PHBhdGggZD0iTTAgMEw2NCA2NE02NCAwTDAgNjQiIHN0cm9rZT0id2hpdGUiIHN0cm9rZS13aWR0aD0iOCIvPjwvc3ZnPg=='
        : 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2NCIgaGVpZ2h0PSI2NCI+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiBmaWxsPSIjNGY4ZmQxIi8+PHBhdGggZD0iTTAgMEw2NCA2NE02NCAwTDAgNjQiIHN0cm9rZT0id2hpdGUiIHN0cm9rZS13aWR0aD0iOCIvPjwvc3ZnPg==';
      // Keep the fixture itself valid in every projection.  A small image
      // placed at ±75° exercises only one cap and makes an empty opposite cap
      // indistinguishable from a rendering regression.  The 20 Mm source
      // spans both polar bands while remaining well inside the Mercator
      // world, so every projection screenshot contains a visible layer.
      await js('(async()=>{const {createProject,addFeature}=await import("./src/editor/model/model.js");const p=createProject();p.extent={width:20000000,height:20000000};addFeature(p,"primary",[{x:7000000,y:10000000},{x:13000000,y:10000000}],{name:'+JSON.stringify(tag+' road')+'});addFeature(p,"water",[{x:8000000,y:9000000},{x:10000000,y:9000000},{x:10000000,y:11000000},{x:8000000,y:11000000}],{name:'+JSON.stringify(tag+' water')+'});const image='+JSON.stringify(image)+';p.references.push({id:'+JSON.stringify(tag.toLowerCase()+'-base')+',kind:"image",x:9000000,y:9000000,width:2000000,height:2000000,data:image,previewData:image,opacity:'+(tag==='A'?'0.8':'0.55')+',visible:true,name:'+JSON.stringify('底图'+tag)+'});const file=new File([JSON.stringify(p)],'+JSON.stringify(tag+'.ofmp')+');const dt=new DataTransfer();dt.items.add(file);const input=document.querySelector("#viewport input[type=file]");input.files=dt.files;input.dispatchEvent(new Event("change"));})()');
      await wait(300);
      for(let i=0;i<60 && !(await js('!!document.getElementById("planetPlacement")?.open'));i++) await wait(100);
      assert.equal(await js('!!document.getElementById("planetPlacement")?.open'),true,tag+' placement');
      await js('document.getElementById("longitude").value='+lon+';document.getElementById("latitude").value='+lat+';document.getElementById("planetPlacementApply").click()'); await wait(900);
    };
    const projection = async value => { await js('(()=>{const e=document.querySelector("#planetProjection");e.value='+JSON.stringify(value)+';e.dispatchEvent(new Event("change",{bubbles:true}))})()'); await wait(value==='mercator'?550:1000); assert.equal(await js('document.querySelector("#planetProjection").value'),value); };
    const waitFlatPreview = async () => {
      for (let i = 0; i < 80; i++) {
        if (await js('(()=>{const a=document.querySelector(".planet-vector-overlay[aria-label=\\"星球只读地图预览\\"]")?.getAttribute("src")||"";const b=document.querySelector(".planet-raster-overlay")?.getAttribute("src")||"";return a.length>20||b.length>20})()')) return;
        await wait(150);
      }
      throw Error('flat preview timeout');
    };
    const rasterPlacement = async () => js(`(async()=>{
      const image=document.querySelector('.planet-raster-overlay');
      if(!image?.src) throw Error('missing raster overlay');
      if(!image.complete) await new Promise((resolve,reject)=>{image.addEventListener('load',resolve,{once:true});image.addEventListener('error',reject,{once:true})});
      const canvas=document.createElement('canvas');
      canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
      const context=canvas.getContext('2d',{willReadFrequently:true});
      context.drawImage(image,0,0);
      const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
      const groups={red:{count:0,x:0,y:0},blue:{count:0,x:0,y:0}};
      for(let y=0;y<canvas.height;y++) for(let x=0;x<canvas.width;x++) {
        const at=(y*canvas.width+x)*4,r=pixels[at],g=pixels[at+1],b=pixels[at+2],a=pixels[at+3];
        if(a<20) continue;
        const group=r>b+25&&r>g+15?groups.red:b>r+25&&b>g+10?groups.blue:null;
        if(group){group.count++;group.x+=x;group.y+=y;}
      }
      const rect=image.getBoundingClientRect(),world=document.querySelector('.planet-world-surface').getBoundingClientRect();
      for(const group of Object.values(groups)) if(group.count){
        group.x=rect.left+(group.x/group.count)/canvas.width*rect.width;
        group.y=rect.top+(group.y/group.count)/canvas.height*rect.height;
      }
      return {groups,image:{left:rect.left,top:rect.top,width:rect.width,height:rect.height,naturalWidth:canvas.width,naturalHeight:canvas.height},world:{left:world.left,top:world.top,width:world.width,height:world.height}};
    })()`);
    const assertMercatorRasterPlacement = async () => {
      const placement=await rasterPlacement(),{groups,world}=placement;
      const expectedA=world.left+(-35+180)/360*world.width;
      const expectedB=world.left+(55+180)/360*world.width;
      assert.ok(groups.red.count>20,'basemap A has visible pixels '+JSON.stringify(placement));
      assert.ok(groups.blue.count>20,'basemap B has visible pixels '+JSON.stringify(placement));
      assert.ok(Math.abs(groups.red.x-expectedA)<world.width*.04,
        `basemap A displaced: ${groups.red.x} expected ${expectedA}`);
      assert.ok(Math.abs(groups.blue.x-expectedB)<world.width*.04,
        `basemap B displaced: ${groups.blue.x} expected ${expectedB}`);
    };
    // Inspect the pixels actually displayed by Chromium, independently of the
    // SVG path data. Correct atlas/node coordinates alone do not prove that a
    // large SVG image was placed/scaled correctly on the screen.
    const assertVectorNodePlacement = async (name) => {
      // Close any transient layer popup before sampling the rendered scene.
      // Its shadow is outside the map and can otherwise mask the vector pixels
      // that this assertion is meant to locate.
      await press('Escape');
      const project = await save();
      const expected = await js(`(async()=>{
        const {planetWindow}=await import('./src/planet/atlas.js');
        const map=document.getElementById('map'),v=map.viewBox.baseVal;
        const p=planetWindow(${JSON.stringify(project)},{x:v.x,y:v.y,w:v.width,h:v.height});
        const matrix=map.getScreenCTM(),r=map.getBoundingClientRect();
        const boxes=p.features.filter(f=>f.category==='water').map(f=>{
          const points=f.nodes.map(id=>new DOMPoint(p.nodes[id].x,p.nodes[id].y).matrixTransform(matrix));
          return {id:f.id,x:Math.min(...points.map(q=>q.x)),y:Math.min(...points.map(q=>q.y)),
            x2:Math.max(...points.map(q=>q.x)),y2:Math.max(...points.map(q=>q.y))};
        });
        return {boxes,map:{x:r.x,y:r.y,x2:r.right,y2:r.bottom},width:innerWidth,height:innerHeight,
          markup:await fetch(document.querySelector('.planet-vector-overlay[aria-label="星球只读地图预览"]').getAttribute('src')).then(r=>r.text())};
      })()`);
      const screenshot=await wc.capturePage(),size=screenshot.getSize(),pixels=screenshot.toBitmap();
      await fs.writeFile(path.join(output,name+'-node-placement.png'),screenshot.toPNG());
      await fs.writeFile(path.join(output,name+'-vectors.svg'),expected.markup);
      const counts=expected.boxes.map(()=>0);let stray=0,total=0;
      for(let y=0;y<size.height;y++)for(let x=0;x<size.width;x++){
        const sx=x*expected.width/size.width,sy=y*expected.height/size.height;
        if(sx<expected.map.x||sx>expected.map.x2||sy<expected.map.y||sy>expected.map.y2)continue;
        const at=(y*size.width+x)*4;
        // Water is rendered by the active style as #aad3df.  Match a small
        // tolerance so anti-aliasing and device-scale conversion do not turn
        // a correctly rendered edge into a false negative.
        if(Math.abs(pixels[at]-170)>18||Math.abs(pixels[at+1]-211)>18||Math.abs(pixels[at+2]-223)>18)continue;
        total++;
        const i=expected.boxes.findIndex(b=>sx>=b.x-2&&sx<=b.x2+2&&sy>=b.y-2&&sy<=b.y2+2);
        if(i<0)stray++;else counts[i]++;
      }
      const evidence={boxes:expected.boxes,counts,total,stray};
      await fs.writeFile(path.join(output,name+'-node-placement.json'),JSON.stringify(evidence,null,2));
      assert.ok(expected.boxes.length>=2,'two imported water geometries');
      assert.ok(counts.every(n=>n>5),`object node coordinates disagree with rendered screen position: ${JSON.stringify(evidence)}`);
      assert.ok(stray<=4,`water pixels rendered outside actual node geometry: ${JSON.stringify(evidence)}`);
    };
    const layerMatrix = async () => {
      const ids=await js('[...document.querySelectorAll("[data-planet-reference]")].map(e=>e.dataset.planetReference)');
      assert.ok(ids.length>=2,'multiple basemaps');
      for (const id of ids) {
        const sel='[data-planet-reference="'+id+'"]';
        await js('document.querySelector('+JSON.stringify(sel+' [data-action="opacity"]')+').click()'); await wait(80);
        assert.equal(await js('!!document.querySelector(".layer-opacity-popup")'),true,'opacity popup');
        await js('(()=>{const p=document.querySelector(".layer-opacity-popup input[type=range]");p.value=63;p.dispatchEvent(new Event("input",{bubbles:true}));p.dispatchEvent(new Event("change",{bubbles:true}));document.body.click()})()'); await wait(90);
      }
      const a=ids[0],b=ids[1];
      await js('document.querySelector('+JSON.stringify('[data-planet-reference="'+a+'"] [data-action="visible"]')+').click()'); await wait(100);
      assert.equal(await js('document.querySelector('+JSON.stringify('[data-planet-reference="'+a+'"]')+').classList.contains("off")'),true,'hidden state');
      await js('document.querySelector('+JSON.stringify('[data-planet-reference="'+a+'"] [data-action="visible"]')+').click()');
      await js('document.querySelector('+JSON.stringify('[data-planet-reference="'+b+'"] [data-action="view"]')+').click()'); await wait(100);
      assert.equal(await js('document.querySelector('+JSON.stringify('[data-planet-reference="'+b+'"] [data-action="view"]')+').classList.contains("on")'),true,'view only');
      await js('document.querySelector('+JSON.stringify('[data-planet-reference="'+b+'"] [data-action="view"]')+').click()');
      await js('document.querySelector('+JSON.stringify('[data-planet-reference="'+a+'"]')+').dispatchEvent(new MouseEvent("click",{bubbles:true,detail:1}))'); await wait(100);
    };
    const editProjection = async name => {
      await js('document.querySelector("[data-planet=edit]").click()');
      const a=await point(.12,.12), b=await point(.88,.88);
      await click(a.x,a.y); await click(b.x,b.y); await press('Enter'); await wait(1100);
      assert.equal(await js('document.querySelector("[data-planet=save-edit]").hidden'),false,name+' edit');
      assert.equal(await js('!!document.querySelector("[data-category=\\"primary\\"]")'),true,name+' local layers');
      await js('document.querySelector("[data-category=\\"primary\\"]")?.click()');
      if (await js('!!document.querySelector("[data-tool=\\"line\\"]")')) { await js('document.querySelector("[data-tool=\\"line\\"]").click()'); await mapClick(.18,.18); await mapClick(.82,.22); await press('Enter'); await wait(250); }
      await js('document.querySelector("[data-planet=save-edit]").click()'); await wait(1400);
      assert.equal(await js('document.querySelector("[data-planet=save-edit]").hidden'),true,name+' writeback');
      const p=await save(); assert.ok(Object.keys(p.extensions.planetAtlas.features).length>=4,name+' features');
    };
    try {
      await fs.mkdir(output,{recursive:true}); await wait(450);
      await js('document.querySelector("[data-start=\\"1\\"]").click()'); await js('document.getElementById("planetSettingsApply").click()'); await wait(950);
      await selectPlanetProjection(js, 'last-map'); await wait(300);
      await importSource('A',-35,0); await importSource('B',55,0);
      let saved=await save(); await fs.writeFile(path.join(output,'pre-edit.ofmp'),JSON.stringify(saved,null,2)); assert.equal(saved.coordinateSystem.type,'planet'); assert.ok(Object.keys(saved.extensions.planetAtlas.features).length>=4); assert.ok(Object.keys(saved.extensions.planetAtlas.references).length>=2);
      await layerMatrix();
      await waitFlatPreview();
      await assertVectorNodePlacement('mercator-before-edit');
      for(const name of ['mercator','north','south']) { await projection(name); await layerMatrix(); await waitFlatPreview(); if(name==='mercator') { const data=await js('document.querySelector(".planet-raster-overlay").src'); if(data.startsWith('data:')) await fs.writeFile(path.join(output,'mercator-raster.png'),Buffer.from(data.split(',')[1],'base64')); await assertMercatorRasterPlacement(); } await fs.writeFile(path.join(output,name+'-map.png'),(await wc.capturePage()).toPNG()); await editProjection(name); await layerMatrix(); await selectPlanetProjection(js, 'globe'); await wait(1300); await fs.writeFile(path.join(output,name+'-globe.png'),(await wc.capturePage()).toPNG()); await selectPlanetProjection(js, 'last-map'); await waitFlatPreview(); }
      const final=await save(); assert.ok(Object.keys(final.extensions.planetAtlas.references).length>=2); assert.ok(final.extensions.layers?.opacity); assert.equal(errors.length,0,errors.join('\\n'));
      await fs.writeFile(path.join(output,'matrix-result.json'),JSON.stringify({projections:['mercator','north','south'],features:Object.keys(final.extensions.planetAtlas.features).length,references:Object.keys(final.extensions.planetAtlas.references).length,errors},null,2));
      console.log('PLANET_FULL_MATRIX_PASS',output); clearTimeout(timer); app.exit(0);
    } catch(e) { await fs.writeFile(path.join(output,'failure.png'),(await wc.capturePage()).toPNG()).catch(()=>{}); console.error(e.stack||e,errors,output); clearTimeout(timer); app.exit(1); }
  });
});
require("../../electron/main.cjs");

