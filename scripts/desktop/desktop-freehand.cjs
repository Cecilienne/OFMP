const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(projectRoot, ".desktop-test", 'freehand-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let savedFile;
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savedFile });
const timer = setTimeout(() => { console.error('TIMEOUT'); app.exit(1); }, 120000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = code => wc.executeJavaScript(code);
  // All pointer gestures in this harness use the DevTools Input domain.  The
  // old sendInputEvent version could not carry a held-button state on move,
  // so a drag was observed as a series of hover events and missed the real
  // freehand path intermittently.
  const input = await createNativeInput(wc);
  const errors = [];
  wc.on('console-message', (_, level, message) => { if (level >= 3) errors.push(message); });
  const wait = (ms = 90) => new Promise(resolve => setTimeout(resolve, ms));
  const point = (x, y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(p.x),y:Math.round(p.y)}})()`);
  const key = async (keyCode, modifiers = []) => {
    await run('document.activeElement?.blur()');
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await wait();
  };
  const click = async (x, y) => {
    const p = await point(x, y);
    await input.click(p, { settle: 40 });
  };
  const draft = () => run(`Array.from(document.querySelectorAll('#overlay > circle[stroke="#2e8565"]'),c=>({x:+c.getAttribute('cx'),y:+c.getAttribute('cy')}))`);
  const stroke = async points => {
    const first = await point(points[0].x, points[0].y);
    await input.move(first); await wait(40);
    await input.down(first); await wait(130);
    for (const q of points.slice(1)) {
      await input.move(await point(q.x, q.y), 1);
      await wait(12);
    }
    assert.equal(await run(`!!document.querySelector('[data-freehand-preview]')`), true, 'held drawing has a live stroke');
    await input.up(await point(points.at(-1).x, points.at(-1).y));
    await wait(160);
    assert.equal(await run(`!!document.querySelector('[data-freehand-preview]')`), false, 'release removes raw preview');
  };
  const load = async (body = '') => {
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:400};p.extensions.display={lodEnabled:false};${body}
      const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'freehand.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait(500);
    await run(`document.querySelector('[data-category="primary"]').click();document.getElementById('snap').checked=false;`);
  };
  const save = async name => {
    savedFile = path.join(output, name + '.ofmp'); await run(`document.getElementById('saveAs').click()`);
    for (let i = 0; i < 40; i++) { try { return JSON.parse(await fs.readFile(savedFile, 'utf8')); } catch { await wait(75); } }
    throw Error('Save timeout');
  };
  const noisy = Array.from({ length: 65 }, (_, i) => ({ x: 100 + i * 4, y: 150 + 30 * Math.sin(i / 15) + (i % 2 ? 1 : -1) }));
  try {
    await fs.mkdir(output, { recursive: true }); win.setSize(1400, 940);
    win.setPosition(-10000, -10000); win.show(); wc.setBackgroundThrottling(false); wc.focus(); await wait(700);
    await load(); await key('Tab'); await click(50, 150);
    const first = await draft(); assert.equal(first.length, 1);
    await stroke(noisy); const fitted = await draft();
    assert.ok(fitted.length > 8 && fitted.length < 65);
    assert.deepEqual(fitted[0], first[0], 'point-drawn prefix is preserved');
    await click(450, 200); assert.equal((await draft()).length, fitted.length + 1);
    await key('Z', ['control']); assert.deepEqual(await draft(), fitted, 'undo removes the last point');
    await key('Z', ['control']); assert.deepEqual(await draft(), first, 'undo removes one whole hand-drawn segment');
    await stroke(noisy); await click(450, 200); await key('Enter');
    let saved = await save('mixed'); assert.equal(saved.features.length, 1);
    let points = saved.features[0].nodes.map(id => saved.nodes[id]);
    assert.ok(points.length > 8); assert.ok(Math.abs(points[0].x - 50) < 1);
    assert.ok(Math.abs(points.at(-1).x - 450) < 1);
    console.log('MIXED_AND_STROKE_UNDO_PASS', points.length);

    // A layer chooser can remain open until this very press starts drawing.
    await load(); await key('R');
    assert.equal(await run(`document.body.classList.contains('picking-layer')`), true);
    await stroke(noisy);
    assert.equal(await run(`document.body.classList.contains('picking-layer')`), false);
    assert.equal(await run(`document.getElementById('map').dataset.tool`), 'line');
    await key('Enter'); saved = await save('picker'); assert.equal(saved.features.length, 1);
    console.log('LAYER_PICKER_FREEHAND_PASS');

    await load(`addFeature(p,'primary',[{x:50,y:60},{x:160,y:60}],{name:'continued'});`);
    await click(100, 60);
    wc.sendInputEvent({ type: 'mouseMove', ...await point(160, 60) }); await wait(); await key('Tab');
    assert.equal((await draft()).length, 1, 'continuation begins at the existing end');
    await stroke(Array.from({ length: 50 }, (_, i) => ({ x: 160 + i * 4, y: 60 + 30 * (1 - Math.cos(i / 15)) })));
    await key('Enter'); saved = await save('continued'); assert.equal(saved.features.length, 1);
    points = saved.features[0].nodes.map(id => saved.nodes[id]);
    assert.deepEqual(points.slice(0, 2), [{ x: 50, y: 60 }, { x: 160, y: 60 }]);
    assert.ok(points.length > 5); console.log('CONTINUATION_FREEHAND_PASS');

    // Snap a released stroke to an existing node without snapping every raw
    // sample sideways to roads during the held gesture.
    await load(`addFeature(p,'primary',[{x:420,y:230},{x:550,y:230}],{name:'snap-target'});`);
    await run(`document.getElementById('snap').checked=true`); await key('Tab');
    await stroke(Array.from({ length: 50 }, (_, i) => ({ x: 100 + i * 320 / 49, y: 170 + i * 60 / 49 + 8 * Math.sin(i * Math.PI / 49) })));
    await key('Enter'); saved = await save('snapped');
    const target = saved.features.find(f => f.name === 'snap-target'), drawn = saved.features.find(f => f.id !== target.id);
    assert.equal(drawn.nodes.at(-1), target.nodes[0], 'stroke endpoint shares the snapped path node');
    console.log('FREEHAND_ENDPOINT_SNAP_PASS');

    await load();
    await run(`document.querySelector('[data-category="park"]').click()`); await key('Tab');
    await stroke(Array.from({ length: 91 }, (_, i) => ({ x: 230 + 80 * Math.cos(i * Math.PI / 45), y: 200 + 80 * Math.sin(i * Math.PI / 45) })));
    await key('Enter'); saved = await save('polygon');
    assert.equal(saved.features[0].geometry, 'polygon'); assert.ok(saved.features[0].nodes.length > 15);
    const areaPoints = saved.features[0].nodes.map(id => saved.nodes[id]);
    assert.ok(Math.hypot(areaPoints[0].x - areaPoints.at(-1).x, areaPoints[0].y - areaPoints.at(-1).y) > .1,
      'the implicit polygon closing edge has no duplicate coincident node');
    console.log('AREA_FREEHAND_PASS');

    await load(); await key('Tab'); await click(70, 70);
    const origin = await point(200, 200);
    await input.down(origin, 'middle');
    await input.move({ x: origin.x + 20, y: origin.y }, 4); await wait();
    await input.up({ x: origin.x + 20, y: origin.y }, 'middle');
    assert.equal((await draft()).length, 1, 'middle-button panning adds no stroke or node');
    await key('Escape');
    await key('Tab');
    const cancelAt = await point(80, 100);
    await input.down(cancelAt); await wait(130);
    await input.move(await point(220, 130), 1); await wait();
    await key('Escape');
    await input.up(await point(220, 130)); await wait();
    assert.equal((await draft()).length, 0);
    assert.equal(await run(`!!document.querySelector('[data-freehand-preview]')`), false, 'cancelled gesture leaves no stroke');
    assert.equal(await run(`document.getElementById('map').dataset.tool`), 'select');
    // Import is real PNG data, including its usual selected/locked layer state.
    await run(`(async()=>{const c=document.createElement('canvas');c.width=600;c.height=400;const b=await new Promise(r=>c.toBlob(r));const d=new DataTransfer();d.items.add(new File([b],'freehand.png',{type:'image/png'}));const i=document.getElementById('fileImport');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait(250); await run(`document.getElementById('confirmImport').click()`); await wait(400);
    await run(`document.querySelector('[data-category="primary"]').click()`); await key('Tab');
    await stroke(noisy); await key('Enter'); saved = await save('material');
    assert.equal(saved.references.length, 1); assert.equal(saved.features.length, 1);
    console.log('MATERIAL_FREEHAND_AND_PAN_PASS');
    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(output, 'result.png'), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
    console.log('FREEHAND_PASS', output); clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error(error, errors); await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
    console.error(output); clearTimeout(timer); app.exit(1);
  }
}));
require(process.env.OFMP_TEST_APP ? path.join(process.env.OFMP_TEST_APP, 'electron/main.cjs') : '../electron/main.cjs');
