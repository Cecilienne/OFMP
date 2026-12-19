const projectRoot = require("../helpers/project-root.cjs");
// Fixtures are loaded through the file-open path. All gestures use Chromium
// Input, and assertions inspect the rendered DOM/state rather than handlers.
const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const output = path.join(projectRoot, ".desktop-test", 'requirements-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const results = [];
const timer = setTimeout(() => { console.error('REQUIREMENTS_TIMEOUT', output); app.exit(2); }, 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  wc.on('console-message', (_event, ...args) => { fs.appendFile(path.join(output,'renderer-console.txt'),JSON.stringify(args)+'\n').catch(()=>{}); });
  const run = (code) => wc.executeJavaScript(code);
  const input = await createNativeInput(wc);
  const wait = (ms = 160) => new Promise((resolve) => setTimeout(resolve, ms));
  const center = (selector) => run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  const button = async (selector) => { await input.click(await center(selector)); await wait(); };
  const screen = (x, y) => run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`);
  const click = async (x, y, options) => { await input.click(await screen(x, y), options); await wait(); };
  const load = async (body) => {
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {applyStyleBundle,builtInStylePreset}=await import('./src/editor/model/style-io.js');const p=createProject();p.extent={width:1000,height:800};applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});p.extensions.display.lodEnabled=false;${body};const dt=new DataTransfer();dt.items.add(new File([JSON.stringify(p)],'acceptance.ofmp'));const e=document.getElementById('fileOpen');e.files=dt.files;e.dispatchEvent(new Event('change'))})()`);
    await wait(550);
  };
  const shot = async (name, selector = '#map') => {
    const rect = await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.max(0,Math.floor(r.left)),y:Math.max(0,Math.floor(r.top)),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`);
    const image = await wc.capturePage();
    const size = image.getSize(), ratio = size.width / await run('innerWidth');
    const x = Math.floor(rect.x * ratio), y = Math.floor(rect.y * ratio);
    await fs.writeFile(path.join(output, name + '.png'), image.crop({x,y,width:Math.min(size.width-x,Math.ceil(rect.width*ratio)),height:Math.min(size.height-y,Math.ceil(rect.height*ratio))}).toPNG());
  };
  const check = async (name, fn) => {
    try { await fn(); results.push({name,status:'pass'}); console.log('PASS',name); }
    catch (error) { results.push({name,status:'fail',error:error.stack}); console.error('FAIL',name,error.message); await shot(name+'-failure').catch(()=>{}); }
  };
  try {
    await fs.mkdir(output,{recursive:true}); win.setSize(1440,960); wc.setBackgroundThrottling(false);
    await check('01-uniform-paint-inspector', async () => {
      await load(`addFeature(p,'primary',[{x:140,y:330},{x:850,y:330}],{name:'统一橙色道路',style:{color:'#ffffff',edgeColor:'#ffffff',pattern:'dashed'},label:{sizePx:30,spacingPx:60},extensions:{smartRoad:{enabled:false}}});addFeature(p,'rail_station',[{x:500,y:530}],{name:'统一蓝色车站',style:{color:'#ff0000'}})`);
      await click(340,330);
      assert.ok(await run(`!!document.querySelector('.property-tabs')`),'选中对象后属性选项卡仍存在');
      assert.ok(await run(`!!document.querySelector('[data-road-width]')`),'道路对象仍可编辑宽度');
      assert.ok(await run(`!!document.querySelector('[data-property="oneway"]')`),'道路对象仍可编辑通行方向');
      await button('.property-tabs [data-tab="style"]');
      assert.ok(await run(`!!document.querySelector('[data-style="startCap"]')`),'对象样式页仍保留起点形状');
      assert.ok(await run(`!!document.querySelector('[data-style="endCap"]')`),'对象样式页仍保留终点形状');
      await fs.writeFile(path.join(output,'01-state.json'),JSON.stringify(await run(`({state:window.__ofmpInputDebug(),scene:document.querySelector('#scene').innerHTML,props:document.querySelector('#properties').innerHTML})`),null,2));
      assert.equal(await run(`!!document.getElementById('featureColor')`),false,'统一图层没有单独改色入口');
      assert.equal(await run(`!!document.getElementById('featureMinZoom')`),false,'非地名对象没有独立显示级别入口');
      const controls = await run(`[...document.querySelectorAll('#properties [data-label],#properties [data-style],#arrowSpacing')].filter(e=>!e.closest('[hidden]')).map(e=>e.dataset.label||e.dataset.style||e.id)`);
      assert.ok(!controls.includes('sizePx'),'统一的字号只在图层设置');
      assert.ok(controls.includes('startCap')&&controls.includes('endCap'),'图层未规定的端点形状仍能逐对象设置');
      assert.ok(await run(`!!document.querySelector('#scene path[stroke="#fcd6a4"]')`),'对象残留白色不覆盖橙色图层');
      const textSize = await run(`(()=>{const e=document.querySelector('#scene [data-label]');return Number(e.getAttribute('font-size'))*e.getScreenCTM().a})()`);
      assert.ok(Math.abs(textSize-10)<0.2,'最终道路文字是图层规定的10px，而非对象残留30px: '+textSize);
      await shot('01-uniform-paint-map'); await shot('01-uniform-paint-inspector','.inspector');
      await button('.property-tabs [data-tab="road"]');
      assert.equal(await run(`document.querySelector('[data-road-width]').value`),'18','缺少图层widthM时按分类读取宽度，不中断面板构建');
      await button('[data-road-width]');
      await input.keyDown('Control'); await input.key('a'); await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText',{text:'28'}); await input.key('Tab'); await wait();
      assert.equal(await run(`document.querySelector('[data-road-width]').value`),'28','实际键盘修改道路宽度成功');
      await button('[data-property="oneway"]'); await input.key('Home'); await input.key('ArrowDown'); await input.key('ArrowDown'); await input.key('Enter'); await wait();
      assert.equal(await run(`document.querySelector('[data-property="oneway"]').value`),'yes','实际键盘修改通行方向成功');
      await shot('01-road-editable-controls','.inspector');
      await button('.property-tabs [data-tab="style"]');
      await button('[data-style="endCap"]'); await input.key('Home'); await input.key('ArrowDown'); await input.key('Enter'); await wait();
      assert.equal(await run(`document.querySelector('[data-style="endCap"]').value`),'butt','实际键盘修改尽头形状成功');
      await shot('01-endpoint-editable-controls','.inspector');
      await click(500,530);
      assert.equal(await run(`!!document.getElementById('featureColor')`),false);
      await button('.property-tabs [data-tab="properties"]');
      await shot('01-uniform-station-inspector','.inspector');
    });
    const inspectorCases = [
      {id:'primary',fields:['ref','description','oneway','driving_side','lanes','maxspeed','surface','access','lit']},
      {id:'footway',fields:['ref','description','oneway','surface','access','lit'],absent:['lanes','maxspeed','driving_side']},
      {id:'rail',fields:['ref','description','oneway','driving_side','highspeed','tracks','gauge','electrified','usage','operator','maxspeed']},
      {id:'metro',fields:['ref','description','oneway','driving_side','operator','from','to','service','interval']},
      {id:'rail_station',fields:['ref','description','operator','network','lines','station','wheelchair']},
      {id:'building',fields:['ref','description','building:levels','height','building','access']},
      {id:'tree',fields:['ref','description','leaf_type','height','species']},
      {id:'education',fields:['ref','description','education','operator']},
      {id:'river',fields:['ref','description','intermittent','flow']},
      {id:'water',fields:['ref','description','intermittent','water']},
      {id:'boundary_country',fields:['ref','description','disputed'],absent:['admin_level']},
      {id:'label_city',fields:['ref','description','population'],label:true},
      {id:'fuel',fields:['ref','description','access','operator']},
      {id:'primary',fields:['ref','description','oneway'],closed:true},
    ];
    for (const item of inspectorCases) await check('01-properties-'+item.id+(item.closed?'-closed':''),async()=>{
      await load(`const {category}=await import('./src/editor/model/model.js');const id=${JSON.stringify(item.id)};const kind=category(id).geometry;const pts=kind==='point'?[{x:440,y:390}]:kind==='polygon'?[{x:220,y:230},{x:800,y:230},{x:800,y:600},{x:220,y:600}]:[{x:220,y:390},{x:800,y:390}];const f=addFeature(p,id,pts,{name:'属性验收',extensions:{smartRoad:{enabled:false}}});${item.closed?'f.nodes.push(f.nodes[0]);':''}p.extensions.display.minZoom[id]=0;`);
      await click(440,['building','education','water'].includes(item.id)?230:390);
      assert.ok(await run(`!!document.querySelector('.property-tabs')`),'属性选项卡存在');
      const actual=await run(`[...document.querySelectorAll('#properties [data-property]')].map(e=>e.dataset.property)`);
      for(const key of item.fields)assert.ok(actual.includes(key),item.id+' 应保留 '+key);
      for(const key of item.absent||[])assert.ok(!actual.includes(key),item.id+' 不应出现 '+key);
      if(item.label){
        assert.ok(await run(`!!document.querySelector('#featureMinZoom')`),'地名可编辑最小显示级别');
        assert.ok(await run(`!!document.querySelector('#featureMaxZoom')`),'地名可编辑最大显示级别');
        assert.equal(await run(`!!document.querySelector('#featureLevel,#structure')`),false,'地名不提供道路高度结构控件');
      } else assert.equal(await run(`!!document.querySelector('#featureMinZoom,#featureMaxZoom')`),false,'普通对象没有独立显示级别');
      if(['building','education','water'].includes(item.id))assert.equal(await run(`!!document.querySelector('#featureWidth,[data-road-width]')`),false,'面对象不提供宽度');
      if(item.closed)assert.equal(await run(`!!document.querySelector('[data-style="startCap"],[data-style="endCap"]')`),false,'闭合线路不提供尽头样式');
      const tab=item.id==='primary'&&!item.closed?'road':'properties';
      await button('.property-tabs [data-tab="'+tab+'"]');
      await shot('01-properties-'+item.id+(item.closed?'-closed':''),'.inspector');
    });
    await check('01-mixed-object-controls',async()=>{
      await load(`const a=addFeature(p,'primary',[{x:160,y:260},{x:840,y:260}],{name:'甲',style:{widthM:9},label:{offsetPx:12,position:'left'},extensions:{smartRoad:{enabled:false}}});a.style.endCap='butt';const b=addFeature(p,'primary',[{x:160,y:530},{x:840,y:530}],{name:'乙',style:{widthM:23},label:{offsetPx:-8,position:'right'},extensions:{smartRoad:{enabled:false}}});b.style.endCap='square';`);
      await click(440,260); await click(440,530,{modifiers:['control']});
      assert.equal(await run(`window.__ofmpInputDebug().selected.length`),2,'Ctrl真实点击保留两个对象');
      await button('.property-tabs [data-tab="road"]');
      assert.equal(await run(`document.querySelector('[data-road-width]').value`),'','不同宽度显示混合值');
      await button('.property-tabs [data-tab="style"]');
      assert.equal(await run(`document.querySelector('[data-style="endCap"]').value`),'__mixed__','不同尽头形状显示混合值');
      assert.equal(await run(`document.querySelector('[data-label="offsetPx"]').value`),'','不同文字偏移显示混合值');
      assert.equal(await run(`document.querySelector('[data-label="position"]').value`),'__mixed__','不同文字位置显示混合值');
      await shot('01-mixed-object-controls','.inspector');
    });
    await check('01-smart-road-controls',async()=>{
      await load(`const {applyRoadProfile,roadProfile}=await import('./src/smart-roads/model/profile.js');const f=addFeature(p,'primary',[{x:180,y:390},{x:840,y:390}],{name:'智能道路选项'});applyRoadProfile(p,f,{...roadProfile(f),enabled:true,mode:'divided',sideLeft:false,sideRight:false,sidewalkLeft:false,sidewalkRight:false,cycleLeft:false,cycleRight:false});`);
      await click(440,390);
      await button('.property-tabs [data-tab="road"]');
      const visible=key=>run(`(()=>{const e=document.querySelector('[data-smart-road="${key}"]');return !!e&&!e.closest('label').hidden})()`);
      for(const key of ['mode','forwardWidth','backwardWidth','medianWidth','medianGreen','sideLeft','sideRight','sidewalkLeft','sidewalkRight','cycleLeft','cycleRight','vergeWidth'])assert.ok(await visible(key),'智能道路应保留 '+key);
      for(const key of ['sideWidth','sideGap','sideGreen','sideType','sideStructure','sidewalkWidth','cycleWidth'])assert.equal(await visible(key),false,'未启用附属线路时隐藏 '+key);
      for(const [toggle,dependents] of [['sideLeft',['sideWidth','sideGap','sideGreen','sideType','sideStructure']],['sidewalkRight',['sidewalkWidth']],['cycleLeft',['cycleWidth']]]){
        const selector='[data-smart-road="'+toggle+'"]';
        await run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`); await button(selector);
        for(const key of dependents)assert.ok(await visible(key),'启用附属线路后显示 '+key);
      }
      await run(`document.querySelector('[data-smart-road="mode"]').scrollIntoView({block:'center'})`);
      await shot('01-smart-road-controls','.inspector');
    });
    await check('02-osm-point-icons',async()=>{
      await load(`const {category}=await import('./src/editor/model/model.js');const ids=['rail_station','metro_station','fuel','hospital','bar','pub','cinema','theatre','clinic','hotel','museum','supermarket','convenience','bakery','clothes','hairdresser','townhall','courthouse','camp_site','caravan_site','picnic_site','viewpoint','peak','spring','lighthouse','windmill','water_tower','tower','power_tower','school','zoo','mall'];for(let i=0;i<ids.length;i++)addFeature(p,ids[i],[{x:120+(i%8)*110,y:200+Math.floor(i/8)*135}],{name:ids[i]==='rail_station'?'北台站':ids[i]==='metro_station'?'地铁站':category(ids[i]).name});p.extensions.display.styleRanges={};`);
      const marks=await run(`(()=>{const map=document.getElementById('map');return [...document.querySelectorAll('#scene [data-map-symbol],#scene [data-station]')].map(e=>{const b=e.getBBox(),m=e.getScreenCTM();const q=new DOMPoint(b.x+b.width/2,b.y+b.height/2).matrixTransform(m);const parent=e.closest('[data-id]');const a=new DOMPoint(0,0).matrixTransform(parent.getScreenCTM());return{id:e.dataset.mapSymbol||e.dataset.station,dx:q.x-a.x,dy:q.y-a.y}})})()`);
      assert.ok(marks.length>=29,'所有有官方点图标的分类均渲染: '+marks.length);
      for(const mark of marks)assert.ok(Math.abs(mark.dx)<.1&&Math.abs(mark.dy)<.1,'图标中心对应对象点: '+JSON.stringify(mark));
      assert.equal(await run(`!!document.querySelector('[data-map-symbol="school"]')`),false);
      const stationText=await run(`[...document.querySelectorAll('#scene text')].filter(e=>['北台站','地铁站'].includes(e.textContent)).map(e=>({fill:e.getAttribute('fill'),y:Number(e.getAttribute('y'))}))`);
      assert.equal(stationText.length,2);for(const t of stationText){assert.equal(t.fill,'#4958ad');assert.ok(t.y>200);}
      await shot('02-osm-point-icons-map');
    });
    await check('03-bridge-tunnel-structures',async()=>{
      await load(`const bridge=addFeature(p,'primary',[{x:150,y:260},{x:850,y:260}],{name:'桥梁'});bridge.structure='bridge';bridge.spanId='bridge-acceptance';const tunnel=addFeature(p,'primary',[{x:150,y:500},{x:850,y:500}],{name:'隧道'});tunnel.structure='tunnel';tunnel.spanId='tunnel-acceptance';`);
      const structures=await run(`(()=>[...document.querySelectorAll('#scene [data-casing]')].map(e=>({html:e.outerHTML,bridge:e.getAttribute('data-bridge'),tunnel:e.getAttribute('data-tunnel')})))()`);
      const bridge=structures.find(e=>e.bridge==='bridge-acceptance');
      const tunnel=structures.find(e=>e.tunnel==='tunnel-acceptance');
      assert.ok(bridge,'桥梁结构已渲染');
      assert.match(bridge.html,/stroke="#000000"/,'桥梁使用黑色边框');
      assert.doesNotMatch(bridge.html,/data-bridge-symbol=/,'桥梁不再使用旧横杠符号');
      assert.ok(tunnel,'隧道结构已渲染');
      assert.match(tunnel.html,/stroke-dasharray="[^"]*4[^"]*2/,'隧道边框使用4/2点划线');
      await shot('03-bridge-tunnel-map');
    });
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
    console.log('REQUIREMENTS_RESULT',JSON.stringify({output,results}));
    clearTimeout(timer); app.exit(results.some(x=>x.status==='fail')?1:0);
  } catch(error) { console.error(error); clearTimeout(timer); app.exit(1); }
}));
require("../../electron/main.cjs");
