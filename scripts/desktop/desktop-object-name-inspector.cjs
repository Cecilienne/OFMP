const root = require('../helpers/project-root.cjs');
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const output = path.join(root, '.desktop-test', `object-name-inspector-${Date.now()}`);
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 60000);

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const input = await createNativeInput(wc);
  const wait = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (source) => wc.executeJavaScript(source);
  const click = async (x, y) => { await input.click({ x, y }, { settle: 150 }); await wait(); };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1500, 950);
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display={...(p.extensions.display||{}),snap:false,lodEnabled:false};addFeature(p,'primary',[{x:100,y:350},{x:900,y:350}],{id:'test-road',name:'测试道路'});const transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(p)],'name-inspector.ofmp'));const file=document.getElementById('fileOpen');file.files=transfer.files;file.dispatchEvent(new Event('change'))})()`);
    await wait(700);
    await run(`document.querySelector('[data-tool="select"]')?.click()`);
    const point = await run(`(()=>{const p=new DOMPoint(500,350).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(p.x),y:Math.round(p.y)}})()`);
    await click(point.x, point.y);
    await wait(300);
    await run(`document.querySelector('#properties .property-tabs [data-tab="properties"]')?.click()`);
    await wait();
    const diagnostic = await run(`(()=>{const field=document.querySelector('#properties .name-generator-field'),input=document.getElementById('featureName'),wrap=document.querySelector('#properties .name-generator-input-wrap'),other=document.getElementById('featureCategory'),button=document.querySelector('[data-name-generator-target="featureName"]'),svg=button?.querySelector('svg');const rect=e=>{const r=e?.getBoundingClientRect();return r?{x:r.x,y:r.y,width:r.width,height:r.height,centerY:r.top+r.height/2,left:r.left,right:r.right}:null};return{editingLabel:document.body.hasAttribute('data-editing-label'),selected:document.querySelector('#count')?.textContent,field:rect(field),input:rect(input),wrap:rect(wrap),other:rect(other),button:rect(button),icon:rect(svg),iconPath:svg?.querySelector('path')?.getAttribute('d'),activeTab:document.querySelector('#properties .property-tabs [aria-selected="true"]')?.dataset.tab,fieldText:field?.textContent}})()`);
    assert.ok(diagnostic.field && diagnostic.input, `selected object should expose its existing name field: ${JSON.stringify(diagnostic)}`);
    assert.equal(diagnostic.editingLabel, false, 'ordinary object inspection must not remain in label-edit mode');
    assert.ok(Math.abs(diagnostic.icon.centerY - diagnostic.input.centerY) <= 2, `name-generator icon should align to input center: ${JSON.stringify(diagnostic)}`);
    assert.ok(diagnostic.icon.height >= 18, `name-generator sparkle should be text-sized: ${JSON.stringify(diagnostic)}`);
    assert.ok(Math.abs(diagnostic.wrap.left - diagnostic.other.left) <= 1 && Math.abs(diagnostic.wrap.right - diagnostic.other.right) <= 1,
      `name field and other property controls should align: ${JSON.stringify(diagnostic)}`);
    await run(`(()=>{const input=document.getElementById('featureName');input.value='名称可编辑';input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await wait(200);
    assert.equal(await run(`document.getElementById('featureName')?.value`), '名称可编辑', 'the existing name field still edits the selected object');
    const pane = await run(`(()=>{const r=document.querySelector('#properties .property-tab-pane[data-tab="properties"]').getBoundingClientRect();return{x:Math.max(0,Math.floor(r.left)),y:Math.max(0,Math.floor(r.top)),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`);
    await fs.writeFile(path.join(output, 'object-tab.png'), (await wc.capturePage(pane)).toPNG());
    console.log('OBJECT_NAME_INSPECTOR_PASS', JSON.stringify({ diagnostic, output }));
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error(error?.stack || error, output);
    try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
    clearTimeout(timer); app.exit(1);
  }
}));

require('../../electron/main.cjs');
