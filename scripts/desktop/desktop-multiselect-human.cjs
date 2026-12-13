const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");
app.setPath('userData', path.join(projectRoot, ".desktop-test", 'multiselect-' + Date.now(), 'profile'));
const timer = setTimeout(() => app.exit(2), 45000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc=win.webContents, input=await createNativeInput(wc), wait=(ms=180)=>new Promise(r=>setTimeout(r,ms)), run=(s)=>wc.executeJavaScript(s);
  try {
    const at=async(x,y)=>run(`(()=>{const m=document.getElementById('map'),p=new DOMPoint(${x},${y}).matrixTransform(m.getScreenCTM());return{x:p.x,y:p.y}})()`);
    const offsets = [[0,0],[2,-1],[-2,2],[4,1],[-4,-2]];
    const reload = async () => {
      await run(`(async()=>{
        const {createProject,addFeature}=await import('./src/editor/model/model.js');
        const p=createProject();
        p.name='多选真实输入';
        p.extent={width:1000,height:800};
        p.extensions.display={lodEnabled:false};
        addFeature(p,'street',[{x:100,y:250},{x:400,y:250}]);
        addFeature(p,'street',[{x:600,y:550},{x:900,y:550}]);
        await __ofmpLoadProjectForTest(p);
      })()`);
      await wait();
    };
    // Each attempt starts from a fresh fixture so a missed modifier cannot
    // contaminate later offsets.
    const realClick = async (p, keyValue) => {
      await input.keyDown(keyValue, { code: keyValue === 'Control' ? 'ControlLeft' : 'ShiftLeft' });
      await input.click(p);
      await input.keyUp(keyValue, { code: keyValue === 'Control' ? 'ControlLeft' : 'ShiftLeft' });
    };
    const jitterClick = async (p, keyValue, dx, dy) => {
      const code = keyValue === 'Control' ? 'ControlLeft' : 'ShiftLeft';
      await input.keyDown(keyValue, { code });
      await input.move(p, 0, [keyValue === 'Control' ? 'control' : 'shift']);
      await input.down(p, 'left', 1, [keyValue === 'Control' ? 'control' : 'shift']);
      await wait(24);
      // A human can move a few pixels between press and release. This must
      // remain an additive selection gesture rather than entering path drag.
      const q = { x: p.x + dx, y: p.y + dy };
      await input.move(q, 1, [keyValue === 'Control' ? 'control' : 'shift']);
      await wait(24);
      await input.up(q, 'left', 1, [keyValue === 'Control' ? 'control' : 'shift']);
      await input.keyUp(keyValue, { code });
      await wait(80);
    };
    await reload();
    await input.click(await at(250,250));
    await realClick(await at(750,550), 'Shift');
    const selection = (await run('window.__ofmpInputDebug()')).selected;
    assert.equal(selection.length, 2);
    await realClick(await at(100,250), 'Control');
    let nodeState = await run('window.__ofmpInputDebug()');
    assert.deepEqual(nodeState.selected, selection, 'Ctrl on a selected object’s node must preserve the object selection');
    assert.equal(nodeState.nodeCount, 1);
    await realClick(await at(600,550), 'Shift');
    nodeState = await run('window.__ofmpInputDebug()');
    assert.deepEqual(nodeState.selected, selection, 'Shift must target nodes across selected objects');
    assert.equal(nodeState.nodeCount, 2);
    await realClick(await at(100,250), 'Control');
    nodeState = await run('window.__ofmpInputDebug()');
    assert.deepEqual(nodeState.selected, selection);
    assert.equal(nodeState.nodeCount, 1, 'Ctrl must deselect the node only');
    for (const [dx,dy] of offsets) {
      await reload();
      const a=await at(250,250), b=await at(750,550);
      await run("window.__mods=[];document.getElementById('map').addEventListener('pointerdown',e=>window.__mods.push({ctrl:e.ctrlKey,shift:e.shiftKey}),true)");
      await input.click({x:a.x+dx,y:a.y+dy});
      const beforeCtrl=await run('window.__ofmpInputDebug()');
      if (dx === 0 && dy === 0) await jitterClick({x:b.x-dx,y:b.y+dy}, 'Control', 4, -3);
      else await realClick({x:b.x-dx,y:b.y+dy}, 'Control');
      const ctrl=await run('window.__ofmpInputDebug()');
      const mods=await run('window.__mods');
      assert.equal(ctrl.selected.length,2,`Ctrl click must select two objects at ${dx},${dy}: mods=${JSON.stringify(mods)} before=${JSON.stringify(beforeCtrl)} after=${JSON.stringify(ctrl)}`);
      assert.deepEqual(ctrl.featureNodes, beforeCtrl.featureNodes, 'Selecting an unselected segment must not edit geometry');
    }
    await reload();
    const unselected = await run('window.__ofmpInputDebug()');
    await jitterClick(await at(250,250), 'Control', 4, -3);
    const firstSelected = await run('window.__ofmpInputDebug()');
    assert.equal(firstSelected.selected.length, 1);
    assert.deepEqual(firstSelected.featureNodes, unselected.featureNodes, 'Ctrl must select the first object without adding a node');
    await jitterClick(await at(250,250), 'Control', 4, -3);
    const inserted = await run('window.__ofmpInputDebug()');
    assert.equal(inserted.featureNodes[0].nodes, 3, 'Ctrl drag can still insert a node on a selected segment');
    assert.deepEqual(inserted.featureNodes[1], unselected.featureNodes[1]);
    await reload();
    const a=await at(250,250), b=await at(750,550);
    await input.click(a);
    const beforeShift = await run('window.__ofmpInputDebug()');
    assert.deepEqual(beforeShift.selected, [beforeShift.featureNodes[0].id]);
    await jitterClick(b, 'Shift', -4, 3);
    const shift=await run('window.__ofmpInputDebug()');
    if (shift.selected.length !== 2) { console.error('SHIFT_DEBUG', JSON.stringify({shift,mods:await run('window.__mods')})); throw Error('Shift click must select two objects'); }
    console.log('MULTISELECT_HUMAN_PASS',JSON.stringify({ctrlOffsets:offsets.length,shift:shift.selected})); clearTimeout(timer); app.exit(0);
  } catch(e){console.error('MULTISELECT_HUMAN_FAIL',e?.stack||e);clearTimeout(timer);app.exit(1);}
}));
require("../../electron/main.cjs");
