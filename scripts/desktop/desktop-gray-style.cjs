const {app}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const root=require('../helpers/project-root.cjs'),{createNativeInput}=require('../helpers/desktop-native-input.cjs');
const output=path.join(root,'.desktop-test','gray-style-'+Date.now());app.setPath('userData',path.join(output,'profile'));
const stop=setTimeout(()=>app.exit(2),120000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  const wc=win.webContents,results=[];
  try{
    await fs.mkdir(output,{recursive:true});win.setSize(1500,1000);
    const input=await createNativeInput(wc),wait=()=>new Promise(r=>setTimeout(r,180));
    const read=code=>wc.executeJavaScript(code);
    const click=async selector=>{const q=await read(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();if(!r.width)throw Error('Hidden '+${JSON.stringify(selector)});return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(q);await wait();};
    const text=async(selector,value)=>{const q=await read(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(value)}));if(!e)throw Error('Missing '+${JSON.stringify(value)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(q);await wait();};
    const world=async(x,y)=>{const q=await read(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.querySelector('#map').getScreenCTM());return{x:q.x,y:q.y}})()`);await input.click(q);await wait();};
    const presetShortcut=async digit=>{await input.keyDown('Control');await input.keyDown('Alt');await input.key(digit);await input.keyUp('Alt');await input.keyUp('Control');await wait();};
    const shot=async(name,selector)=>{const rect=await read(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.max(0,Math.floor(r.x)),y:Math.max(0,Math.floor(r.y)),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`);await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage(rect)).toPNG());};
    await wait();await read(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1200,height:800};p.defaults.primary={smartRoadEnabled:false};p.extensions.display.lodEnabled=false;const rail=addFeature(p,'metro',[{x:100,y:300},{x:1100,y:300}],{name:'地铁线路',structure:'tunnel'});const road=addFeature(p,'primary',[{x:600,y:100},{x:600,y:700}],{name:'主干道',style:{widthM:30}});for(const[id,x]of[['rail_station',300],['metro_station',600],['tram_stop',900]])addFeature(p,id,[{x,y:500}],{name:id==='rail_station'?'铁路车站':id==='metro_station'?'地铁车站':'电车站'});window.grayFixture={p,railId:rail.id,roadId:road.id};await __ofmpLoadProjectForTest(p)})()`);await wait();
    await text('.menu-bar > button','样式');await text('.popup-menu button','使用灰色样式');
    assert.equal(await read('grayFixture.p.styles.pedestrian.color'),'#ffffff');
    if (process.argv.includes('--preset-menu')) {
      assert.equal(await read('grayFixture.p.styles.metro.widthPx'),1.5);
      await text('.menu-bar > button','样式');await text('.popup-menu button','使用明亮样式');
      assert.equal(await read('grayFixture.p.extensions.styleTheme.background'),'#f0f3fa');
      assert.equal(await read('grayFixture.p.extensions.display.minZoom.building'),17);
      assert.equal(await read('grayFixture.p.styles.primary.color'),'#ffecba');
      for (const [layer,x] of [['rail_station',300],['metro_station',600],['tram_stop',900]]) {
        await world(x,500);await text('.property-tabs button','对象');await click('#featureColor');
        await input.keyDown('Control');await input.key('a');await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText',{text:'#2fa56a'});await input.key('Tab');await wait();
        assert.equal(await read(`grayFixture.p.features.find(f=>f.category===${JSON.stringify(layer)}).style.color`),'#2fa56a');
        for (const [selector, value] of [['#featureMinZoom','12'],['#featureMaxZoom','18']]) {
          await click(selector);await input.keyDown('Control');await input.key('a');await input.keyUp('Control');
          await wc.debugger.sendCommand('Input.insertText',{text:value});await input.key('Tab');await wait();
        }
        assert.deepEqual(await read(`grayFixture.p.features.find(f=>f.category===${JSON.stringify(layer)}).display`),{minZoom:12,maxZoom:18});
      }
      await shot('bright-map','#map');
      await text('.menu-bar > button','样式');await text('.popup-menu button','使用暗黑样式');
      assert.equal(await read('grayFixture.p.styles.metro.edgeColor'),'#ffffff');
      assert.equal(await read('grayFixture.p.extensions.styleTheme.background'),'#171a1f');
      await presetShortcut('3');
      assert.equal(await read('grayFixture.p.extensions.styleTheme.background'),'#f0f3fa');
      await presetShortcut('4');
      assert.equal(await read('grayFixture.p.extensions.styleTheme.background'),'#171a1f');
      console.log(JSON.stringify({output,pass:true}));clearTimeout(stop);app.exit(0);return;
    }
    assert.equal(await read('grayFixture.p.styles.metro.structureStyles.tunnel.occlusionStructure'),'bridge');
    results.push({name:'menu-imports-actual-gray-resource',pass:true});
    await world(600,300);
    assert.deepEqual(await read('__ofmpInputDebug().selected'),[await read('grayFixture.railId')]);
    results.push({name:'tunnel-remapped-to-bridge-wins-visible-pick',pass:true});
    await text('.property-tabs button','图层');await click('.layer-style-button');
    await text('#layerStyle .form-tabs button','桥梁与隧道');
    assert.equal(await read(`document.querySelectorAll('#layerStyle select[name$="Occlusion"]').length`),3);
    await shot('structure-occlusion-controls','#layerStyle');await input.key('Escape');await wait();
    await click('.layer-style-button');await text('#layerStyle .form-tabs button','桥梁与隧道');
    await click('#layerStyle [name="groundEnabled"]');await click('#layerStyleApply');
    await click('.layer-style-button');await text('#layerStyle .form-tabs button','桥梁与隧道');
    assert.equal(await read(`document.querySelector('#layerStyle [name="groundEnabled"]').checked`),false,'occlusion-only override does not re-enable separate appearance');
    assert.equal(await read('grayFixture.p.styles.metro.structureStyles.ground.occlusionStructure'),'bridge');
    results.push({name:'structure-occlusion-is-independent-of-appearance-toggle',pass:true});
    await input.key('Escape');await wait();
    await world(600,500);await text('.property-tabs button','图层');await click('.layer-style-button');await text('#layerStyle .form-tabs button','图标');
    assert.ok(await read(`document.querySelector('#layerStyle [name="iconStrokeWidthPx"]')!==null`));
    await shot('icon-outline-controls','#layerStyle');
    await click('#layerStyle [name="iconStrokeWidthPx"]');await input.keyDown('Control');await input.key('a');await input.keyUp('Control');await wc.debugger.sendCommand('Input.insertText',{text:'2'});
    await click('#layerStyleApply');await wait();
    assert.ok(await read(`!!document.querySelector('#scene [data-icon-outline="true"][stroke-width="2"]')`),'outline applies to the active zoom immediately');
    results.push({name:'outline-editor-applies-at-current-zoom',pass:true});
    await shot('gray-map','#map');
    await text('.menu-bar > button','样式');await text('.popup-menu button','使用暗黑样式');
    assert.equal(await read('grayFixture.p.extensions.styleTheme.background'),'#282c33');
    results.push({name:'menu-imports-actual-dark-resource',pass:true});
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify({results},null,2));console.log(JSON.stringify({output,results}));clearTimeout(stop);app.exit(0);
  }catch(error){console.error(error.stack);await fs.mkdir(output,{recursive:true});await fs.writeFile(path.join(output,'failure.png'),(await wc.capturePage()).toPNG());await fs.writeFile(path.join(output,'results.json'),JSON.stringify({results,error:error.stack},null,2));console.log(output);clearTimeout(stop);app.exit(1);}
}));require('../../electron/main.cjs');
