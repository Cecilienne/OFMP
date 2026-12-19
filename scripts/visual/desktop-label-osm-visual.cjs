const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(projectRoot);
const output = path.join(root, '.desktop-test', 'label-osm-visual-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 60000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const run = (code) => wc.executeJavaScript(code);
  const wait = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1360, 920);
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.name='OSM文字布局视觉测试';p.extent={width:1000,height:600};p.extensions.display={lodEnabled:false,labelCollision:true};const road=addFeature(p,'street',[{x:80,y:300},{x:920,y:300}],{name:'中央大道'});road.label={priority:45};road.display={minZoom:0};addFeature(p,'label_city',[{x:500,y:300}],{name:'中心城市',properties:{place:'city'}});addFeature(p,'label_suburb',[{x:500,y:300}],{name:'城区',properties:{place:'suburb'}});addFeature(p,'label_town',[{x:730,y:390}],{name:'东河镇',properties:{place:'town'}});const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'labels.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await wait(1600);
    const state = await run(`(()=>{const labels=[...document.querySelectorAll('#scene text[data-label]')].map(e=>({id:e.dataset.label,text:e.textContent,size:e.getAttribute('font-size'),weight:e.getAttribute('font-weight'),fill:e.getAttribute('fill'),box:(()=>{const b=e.getBoundingClientRect();return{x:b.x,y:b.y,w:b.width,h:b.height}})()}));return {labels,features:window.__ofmpInputDebug().featureNodes,map:(()=>{const b=document.getElementById('map').getBoundingClientRect();return{x:b.x,y:b.y,w:b.width,h:b.height}})()}})()`);
    assert.ok(state.labels.some((x) => x.text === '中心城市'), 'city label is visible');
    assert.ok(!state.labels.some((x) => x.text === '城区'), 'lower-priority overlapping suburb is rejected');
    const road = state.labels.find((x) => x.text === '中央大道');
    assert.ok(road && Number(road.size) < Number(state.labels.find((x) => x.text === '中心城市').size), 'road label uses compact font size');
    const image = await wc.capturePage();
    const size = image.getSize();
    const factor = size.width / (await run('innerWidth'));
    const map = state.map;
    const crop = {x:Math.max(0,Math.floor(map.x*factor)),y:Math.max(0,Math.floor(map.y*factor)),width:Math.min(size.width,Math.ceil(map.w*factor)),height:Math.min(size.height,Math.ceil(map.h*factor))};
    await fs.writeFile(path.join(output,'labels-map-region.png'), image.crop(crop).toPNG());
    await fs.writeFile(path.join(output,'labels-state.json'), JSON.stringify(state,null,2));
    console.log('LABEL_OSM_VISUAL_PASS', JSON.stringify({labels:state.labels.map((x)=>({text:x.text,size:x.size,weight:x.weight,fill:x.fill})),output}));
    clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error('LABEL_OSM_VISUAL_FAIL', error?.stack || error, output); clearTimeout(timeout); app.exit(1); }
}));
require("../../electron/main.cjs");
