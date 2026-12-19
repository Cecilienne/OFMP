const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const root = path.join(projectRoot);
const output = path.join(root, '.desktop-test', 'line-drag-modifier-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 60000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, input = await createNativeInput(wc), wait = (ms = 120) => new Promise(r => setTimeout(r, ms));
  const run = code => wc.executeJavaScript(code);
  const fixture = async (mode, name, modifier = 'ctrl') => {
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.name=${JSON.stringify(name)};p.extent={width:600,height:300};p.extensions.display={lodEnabled:false,lineDragAction:${JSON.stringify(mode)},objectDragModifier:${JSON.stringify(modifier)}};addFeature(p,'primary',[{x:120,y:150},{x:300,y:150},{x:480,y:150}]);const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'drag.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change'))})()`);
    for (let i=0;i<80;i++) { if (await run(`window.__ofmpMemoryDebug().projectName===${JSON.stringify(name)}`)) break; await wait(50); }
    await run("document.querySelector('[data-tool=select]')?.click()"); await wait(180);
  };
  const at = async (x,y) => run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x+r.width*${x},y:r.y+r.height*${y}}})()`);
  const state = () => run('window.__ofmpInputDebug()');
  try {
    await fs.mkdir(output,{recursive:true});
    // In insert mode, an unmodified drag inserts; Ctrl inverts to moving.
    await fixture('insert','modifier-insert');
    let p = await run(`(()=>{const a=[...document.querySelectorAll('#scene path')].map(e=>{const l=e.getTotalLength();const q=e.getPointAtLength(l*.35);const s=new DOMPoint(q.x,q.y).matrixTransform(e.getScreenCTM());return{x:s.x,y:s.y,l}});return a.find(x=>x.l>10)||null})()`); if(!p) throw Error('no path'); let q = {x:p.x+45,y:p.y+18};
    await input.click(p); await wait(100);
    await input.drag(p,q); let s = await state();
    if (s.featureNodes[0].nodes !== 4) { console.error('DEBUG_PLAIN', JSON.stringify({s,display:await run('window.__ofmpProjectDebug?.()'),settings:await run('window.__ofmpMemoryDebug()')})); throw new Error('plain drag did not insert'); }
    await fixture('insert','modifier-insert-ctrl'); p=await run(`(()=>{const e=[...document.querySelectorAll('#scene path')].find(e=>e.getTotalLength()>10),l=e.getTotalLength(),q=e.getPointAtLength(l*.35),s=new DOMPoint(q.x,q.y).matrixTransform(e.getScreenCTM());return{x:s.x,y:s.y}})()`); q={x:p.x+45,y:p.y+18}; await input.click(p); await wait(100);
    const beforeCtrl = await state();
    await input.drag(p,q,{modifiers:['control']}); s=await state();
    assert.equal(s.featureNodes[0].nodes, 3, 'Ctrl drag moves in insert mode without inserting');
    assert.notDeepEqual(s.featureNodes[0].points, beforeCtrl.featureNodes[0].points, 'Ctrl drag changes line geometry');
    // In move mode, the same real Ctrl gesture inverts to insert.
    await fixture('move','modifier-move-ctrl'); p=await run(`(()=>{const e=[...document.querySelectorAll('#scene path')].find(e=>e.getTotalLength()>10),l=e.getTotalLength(),q=e.getPointAtLength(l*.35),s=new DOMPoint(q.x,q.y).matrixTransform(e.getScreenCTM());return{x:s.x,y:s.y}})()`); q={x:p.x+45,y:p.y+18}; await input.click(p); await wait(100);
    const beforeMove = await state();
    await input.drag(p,q,{modifiers:['control']}); s=await state();
    assert.equal(s.featureNodes[0].nodes, 4, 'Ctrl drag inserts in move mode');
    // Shift is also a supported line modifier when configured. This uses the
    // same real mouse stream as a user (modifier on down/move/up), rather than
    // calling an internal gesture helper. A global Shift-selection shortcut
    // must not swallow the configured line gesture.
    await fixture('insert','modifier-insert-shift','shift');
    p=await run(`(()=>{const e=[...document.querySelectorAll('#scene path')].find(e=>e.getTotalLength()>10),l=e.getTotalLength(),q=e.getPointAtLength(l*.35),s=new DOMPoint(q.x,q.y).matrixTransform(e.getScreenCTM());return{x:s.x,y:s.y}})()`); q={x:p.x+45,y:p.y+18}; await input.click(p); await wait(100);
    const beforeShift = await state();
    await input.drag(p,q,{modifiers:['shift']}); s=await state();
    assert.equal(s.featureNodes[0].nodes, 3, 'configured Shift drag moves in insert mode without inserting');
    assert.notDeepEqual(s.featureNodes[0].points, beforeShift.featureNodes[0].points, 'configured Shift drag changes line geometry');
    console.log('LINE_DRAG_MODIFIER_PASS', JSON.stringify({output})); clearTimeout(timer); app.exit(0);
  } catch (error) { console.error('LINE_DRAG_MODIFIER_FAIL',error); clearTimeout(timer); app.exit(1); }
}));
require("../../electron/main.cjs");
