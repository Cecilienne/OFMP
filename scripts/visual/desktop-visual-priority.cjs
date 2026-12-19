const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.resolve('.desktop-test/visual-priority-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = (code) => wc.executeJavaScript(code), wait = (ms = 180) => new Promise(r => setTimeout(r, ms));
  const input = await createNativeInput(wc);
  wc.on('console-message', (_, level, message) => console.error('RENDERER', level, message));
  const failures = [], cases = [];
  const click = async (x, y) => { await input.click({x, y}, { settle: 100 }); };
  const fixture = async (name, order) => run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.name=${JSON.stringify(name)};p.extent={width:1000,height:800};p.extensions.display={lodEnabled:false,bridgeMinZoom:0};${order.map(x=>`{const f=addFeature(p,'${x.category}',${['rail_station','metro_station','rail_crossing'].includes(x.category)?'[{x:500,y:400}]':'[{x:100,y:400},{x:900,y:400}]'});f.structure='${x.structure||'ground'}';f.level=${x.level||0};p.styles.${x.category}={...(p.styles.${x.category}||{}),color:'${x.color}',widthM:${x.widthM||18},widthPx:${x.widthPx||30}};}`) .join('')}const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'visual.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const point = () => run(`(()=>{const m=document.getElementById('map'),p=new DOMPoint(500,400).matrixTransform(m.getScreenCTM());return{x:Math.round(p.x),y:Math.round(p.y)}})()`);
  const inspect = (x,y) => run(`(()=>{const rows=document.elementsFromPoint(${x},${y}).map(e=>{const a=e.closest('[data-id],[data-casing]');return a?{id:a.dataset.id||a.dataset.casing,tag:e.tagName,stroke:e.getAttribute('stroke'),width:e.getAttribute('stroke-width')}:null}).filter(Boolean);const d=window.__ofmpInputDebug();const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM().inverse());return {top:rows[0]?.id||null,stack:rows.slice(0,8),hit:window.__ofmpHitDebug(q),selected:d.selected,features:d.featureNodes}})()`);
  try { await fs.mkdir(output,{recursive:true}); win.setSize(1360,920);
    const fixtures=[
      {name:'ground-order',order:[{category:'street',color:'#e4b45b',widthM:22},{category:'rail',color:'#25323a',widthPx:30}]},
      {name:'bridge-over-road',expected:'rail',order:[{category:'street',color:'#e4b45b',widthM:24},{category:'rail',color:'#25323a',widthPx:12,structure:'bridge',level:1}]},
      {name:'tunnel-under-road',order:[{category:'street',color:'#e4b45b',widthM:24},{category:'rail',color:'#25323a',widthPx:30,structure:'tunnel',level:-1}]},
      {name:'wide-rail',expected:'rail',order:[{category:'street',color:'#e4b45b',widthM:18},{category:'rail',color:'#25323a',widthPx:60}]},
      {name:'rail-station-overlap',expected:'rail_station',order:[{category:'street',color:'#e4b45b',widthM:28},{category:'rail',color:'#25323a',widthPx:32},{category:'rail_station',color:'#ffffff',widthPx:10}]},
      {name:'rail-crossing-overlap',expected:'rail_crossing',order:[{category:'street',color:'#e4b45b',widthM:28},{category:'rail',color:'#25323a',widthPx:32},{category:'rail_crossing',color:'#ffffff',widthPx:10}]},
      {name:'metro-station-overlap',expected:'metro_station',order:[{category:'street',color:'#e4b45b',widthM:28},{category:'rail',color:'#25323a',widthPx:32},{category:'metro_station',color:'#ffffff',widthPx:10}]},
      {name:'three-way-overlap',order:[{category:'street',color:'#e4b45b',widthM:28},{category:'rail',color:'#25323a',widthPx:32,structure:'bridge',level:2},{category:'tram',color:'#d34d4d',widthPx:18,structure:'bridge',level:3}]},
    ];
    const offsets = [[0,0],[1,0],[-1,0],[0,1],[0,-1],[3,2],[-3,2],[6,0],[-6,0],[0,6],[0,-6]];
    for (const fixtureCase of fixtures) {
      // Reload the same fixture for each offset. A real click must never
      // mutate a path, but isolating offsets prevents one failed gesture from
      // changing the geometry used by the next random sample and makes the
      // report identify the first failing input precisely.
      for (const [dx, dy] of offsets) {
        await fixture(fixtureCase.name, fixtureCase.order);
        await wait(500);
        const p = await point();
        if (fixtureCase.name === 'wide-rail' && dx === 0 && dy === 0)
          await fs.writeFile(path.join(output, 'wide-rail.png'), (await wc.capturePage()).toPNG());
        await click(p.x + dx, p.y + dy);
        const result = await inspect(p.x + dx, p.y + dy),
          item = { fixture: fixtureCase.name, offset: { dx, dy }, ...result };
        cases.push(item);
        if (!result.selected.length || (fixtureCase.expected && !result.selected.some((id) => result.features.find((f) => f.id === id)?.category === fixtureCase.expected))) {
          failures.push(item);
          await fs.writeFile(path.join(output, `failure-${failures.length}.png`), (await wc.capturePage()).toPNG());
        }
      }
      await fixture(fixtureCase.name, fixtureCase.order);
      await wait(500);
      const p = await point();
      await click(p.x + 18, p.y);
      await click(p.x, p.y);
      const repeat = { fixture: fixtureCase.name, phase: 'after-selection', ...(await inspect(p.x, p.y)) };
      cases.push(repeat);
      if (!repeat.selected.length) failures.push(repeat);
    }
    await fs.writeFile(path.join(output,'report.json'),JSON.stringify({cases,failures},null,2));console.log('VISUAL_PRIORITY_FAILURES',failures.length);for(const f of failures.slice(0,50))console.log('VISUAL_PRIORITY_FAIL',JSON.stringify(f));console.log('VISUAL_PRIORITY_OUTPUT',output);clearTimeout(timeout);app.exit(failures.length?1:0);
  } catch(error){console.error('VISUAL_PRIORITY_FATAL',error?.stack||error,output);clearTimeout(timeout);app.exit(2);}
}));
require("../../electron/main.cjs");
