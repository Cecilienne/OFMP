const projectRoot = require("../helpers/project-root.cjs");
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createNativeInput}=require("../helpers/desktop-native-input.cjs");
const output=path.join(projectRoot, ".desktop-test",'facilities-'+Date.now());
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.setPath('userData',path.join(output,'profile'));
const timeout=setTimeout(()=>app.exit(2),120000);
app.on('browser-window-created',(_,win)=>{
  if(win.__facilitySheet)return;
  win.webContents.once('did-finish-load',async()=>{
    if(win.__facilitySheet)return;
    const wc=win.webContents,wait=(n=150)=>new Promise(r=>setTimeout(r,n));
    try{
      await fs.mkdir(output,{recursive:true});win.setSize(1400,940);wc.focus();await wait(600);
      const run=s=>wc.executeJavaScript(`(async()=>{return (${s})})()`);
      const input=await createNativeInput(wc);
      const button=async selector=>{
        const p=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
        await input.click(p);await wait();
      };
      const at=(x,y)=>run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
      const state=()=>run('window.__ofmpInputDebug()');
      const load=async()=>{
        await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:350};p.extensions.display={lodEnabled:false};const rail=addFeature(p,'rail',[{x:60,y:120},{x:540,y:120}]);window.__rail=rail.id;const dt=new DataTransfer();dt.items.add(new File([JSON.stringify(p)],'facility-test.ofmp'));const el=document.getElementById('fileOpen');el.files=dt.files;el.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(450);
      };
      const results=[];
      await load();await button('[data-tool="select"]');
      assert.equal(await run(`Array.from(document.querySelectorAll('.layer-group')).some(e=>e.textContent.includes('车站'))`),false);
      for(const id of ['rail_station','metro_station','rail_crossing']){
        assert.equal(await run(`document.querySelector('[data-category="${id}"] [data-action="favorite"]').textContent`),'★');
      }
      results.push('station-group-removed-and-favorites-present');
      await input.move(await at(250,190));await input.key('s');await wait();
      assert.equal(await run(`!!document.querySelector('.layer-picker')`),true);
      assert.ok(await run(`document.querySelector('.layer-picker').textContent.includes('边界')`));
      await fs.writeFile(path.join(output,'special-lines-shortcut.png'),(await wc.capturePage()).toPNG());
      await input.key('Escape');results.push('S-selects-special-lines');
      for(const id of ['rail_station','metro_station','rail_crossing']){
        await load();await button(`[data-category="${id}"] .layer-name`);
        await button('[data-tool="draw"]');
        await input.click(await at(250,210));
        let s=await state();assert.equal(s.featureNodes.length,2);
        const point=s.featureNodes.find(f=>f.points.length===1);
        assert.ok(point);assert.ok(Math.abs(point.points[0].y-210)<2);
        await input.drag(await at(250,210),await at(300,250));
        s=await state();const moved=s.featureNodes.find(f=>f.id===point.id).points[0];
        assert.ok(Math.abs(moved.y-250)<2,'facility must move off the railway');
        await input.drag(await at(300,250),await at(300,123));
        s=await state();const near=s.featureNodes.find(f=>f.id===point.id).points[0];
        assert.ok(Math.abs(near.y-123)<1,'facility must not snap to the nearby track');
        await button('[data-tool="select"]');await input.click(await at(420,120));
        await input.drag(await at(540,120),await at(540,160));
        s=await state();assert.deepEqual(s.featureNodes.find(f=>f.id===point.id).points[0],near);
        results.push(id+'-independent-placement-and-movement');
      }
      await run(`document.querySelector('aside.layers').scrollTop=0`);
      const layerRect=await run(`(()=>{const r=document.querySelector('aside.layers').getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`);
      await fs.writeFile(path.join(output,'layer-panel.png'),(await wc.capturePage(layerRect)).toPNG());
      // Contact sheets render through the production renderer, then use actual
      // Chromium screenshots and ink bounding boxes to check all retained icons.
      const {categories,createProject,addFeature}=await import("../../src/editor/model/model.js");
      const {applyStyleBundle,builtInStylePreset}=await import("../../src/editor/model/style-io.js");
      const {drawing}=await import("../../src/editor/render/render.js");
      const {resolvedStyle}=await import("../../src/editor/model/style-resolver.js");
      const icons=categories.filter(c=>c.group==='设施'), cols=7, cellW=152,cellH=94;
      const sheet=new BrowserWindow({show:false,useContentSize:true,width:cols*cellW,height:Math.ceil(icons.length/cols)*cellH+40,webPreferences:{sandbox:false}});
      sheet.__facilitySheet=true;
      for(const preset of ['osm','default']){
        let body='';
        for(const [i,c] of icons.entries()){
          const p=createProject();
          if(preset==='osm')applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
          const z=preset==='osm' ? [19,18,17,16,15,14,13,12].find(z=>resolvedStyle(p,{category:c.id},z).iconVisible!==false) : 19;
          assert.ok(z,'no visible zoom for '+c.id);
          const scale=2**z/156543.033928;p.extent={width:cellW/scale,height:cellH/scale};
          addFeature(p,c.id,[{x:cellW/2/scale,y:34/scale}]);
          body+=`<svg x="${i%cols*cellW}" y="${Math.floor(i/cols)*cellH+36}" width="${cellW}" height="${cellH}" viewBox="0 0 ${cellW/scale} ${cellH/scale}">${drawing(p,{scale,layoutScale:scale,labels:false})}<text x="${cellW/2/scale}" y="${76/scale}" text-anchor="middle" font-size="${12/scale}" fill="#263e48" font-family="Microsoft YaHei">${c.name}</text></svg>`;
        }
        const file=path.join(output,'facilities-'+preset+'.html');
        await fs.writeFile(file,`<body style="margin:0;background:#f2f0e7"><svg width="${cols*cellW}" height="${Math.ceil(icons.length/cols)*cellH+40}"><text x="20" y="23" font-family="Microsoft YaHei" font-size="15">设施 · ${icons.length} 个真实 OSM 图标 · ${preset}</text>${body}</svg></body>`);
        await sheet.loadFile(file);await wait(180);
        const bounds=await sheet.webContents.executeJavaScript(`Array.from(document.querySelectorAll('[data-map-symbol]')).map(e=>{const b=e.getBoundingClientRect();return{id:e.dataset.mapSymbol,width:b.width,height:b.height}})`);
        assert.equal(bounds.length,icons.length);
        for(const b of bounds)assert.ok(b.width>0&&b.height>0,'invisible icon '+b.id);
        await fs.writeFile(path.join(output,'facilities-'+preset+'.png'),(await sheet.webContents.capturePage()).toPNG());
        results.push(preset+'-all-'+icons.length+'-icons-render');
      }
      for(const z of [14,18]){
        const scale=2**z/156543.033928,p=createProject();p.extent={width:1064/scale,height:820/scale};
        applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
        let captions='';
        const lines=['cliff','ridge','arete','embankment','groyne','breakwater','pipeline','goods_conveyor','city_wall','power_line'];
        for(const [i,id] of lines.entries()){
          const y=68+i*56;
          addFeature(p,id,[{x:210/scale,y:y/scale},{x:510/scale,y:(y-5)/scale},{x:760/scale,y:(y+8)/scale},{x:1010/scale,y:y/scale}]);
          captions+=`<text x="20" y="${y+4}" font-family="Microsoft YaHei" font-size="13">${categories.find(c=>c.id===id).name}</text>`;
        }
        for(const [i,id] of ['platform_area','building_train_station','airport_terminal','bridge_area'].entries()){
          const x=50+i*260;addFeature(p,id,[{x:x/scale,y:670/scale},{x:(x+185)/scale,y:670/scale},{x:(x+185)/scale,y:735/scale},{x:x/scale,y:735/scale}]);
          captions+=`<text x="${x}" y="765" font-family="Microsoft YaHei" font-size="13">${categories.find(c=>c.id===id).name}</text>`;
        }
        sheet.setContentSize(1064,820);
        const file=path.join(output,`new-lines-areas-z${z}.html`);
        await fs.writeFile(file,`<body style="margin:0;background:#f2efe9"><svg width="1064" height="820" viewBox="0 0 ${1064/scale} ${820/scale}">${drawing(p,{scale,layoutScale:scale,labels:false})}</svg><svg style="position:absolute;left:0;top:0" width="1064" height="820"><text x="20" y="25" font-size="16" font-family="Microsoft YaHei">新增特殊线条与建筑 · OSM · z${z}</text>${captions}</svg></body>`);
        await sheet.loadFile(file);await wait(180);
        await fs.writeFile(path.join(output,`new-lines-areas-z${z}.png`),(await sheet.webContents.capturePage()).toPNG());
      }
      sheet.destroy();
      await fs.writeFile(path.join(output,'results.json'),JSON.stringify({passed:results.length,results},null,2));
      console.log('FACILITY_NATIVE_PASS',JSON.stringify({output,passed:results.length}));clearTimeout(timeout);app.exit(0);
    }catch(e){console.error(e.stack);await fs.mkdir(output,{recursive:true});await fs.writeFile(path.join(output,'failure.png'),(await wc.capturePage()).toPNG());clearTimeout(timeout);app.exit(1);}
  });
});
require("../../electron/main.cjs");
