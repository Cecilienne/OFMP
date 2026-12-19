const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");

const output = path.join(projectRoot, ".desktop-test", 'smart-two-regressions-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let saveFile;
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saveFile });
const timer = setTimeout(() => app.exit(1), 90000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const input = await createNativeInput(wc);
  const run = (code) => wc.executeJavaScript(code);
  const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const at = (x, y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(p.x),y:Math.round(p.y)}})()`);
  const center = (selector) => run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  const clickSelector = async (selector, count = 1) => input.click(await center(selector), { count });
  const click = async (x, y, count = 1) => input.click(await at(x, y), { count });
  const drag = async (x1, y1, x2, y2) => {
    await input.drag(await at(x1, y1), await at(x2, y2), { steps: 28 });
  };
  const key = async (keyCode) => input.key(keyCode, { keyCode: keyCode === 'Enter' ? 13 : keyCode === 'Escape' ? 27 : 9 });
  const load = async (mode = null, version = 2, overlap = false) => {
    const name = `smart-regression-${mode}-${version}-${Date.now()}`;
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');const p=createProject();p.name=${JSON.stringify(name)};p.extent={width:500,height:300};p.extensions.display={lodEnabled:false};p.defaults.primary={smartRoadEnabled:true,smartRoad:{version:2,mode:'undivided',forwardWidth:10,backwardWidth:10,medianWidth:0}};if(${JSON.stringify(mode)}){const f=addFeature(p,'primary',[{x:50,y:150},{x:450,y:150}],{extensions:{smartRoad:{enabled:true,mode:${JSON.stringify(mode)},version:${version},forwardWidth:10,backwardWidth:10,medianWidth:${mode === 'divided' ? 4 : 0},sideRight:true,sideWidth:6,sideGap:3}}});connectSmartRoadCrossings(p,f)}if(${overlap})addFeature(p,'primary',[{x:20,y:155},{x:480,y:155}],{extensions:{smartRoad:{enabled:false}}});const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'fixture.ofmp'));const input=document.getElementById('fileOpen');input.files=d.files;input.dispatchEvent(new Event('change'))})()`);
    for (let i = 0; i < 40; i++) {
      if (await run(`window.__ofmpMemoryDebug().projectName===${JSON.stringify(name)} && document.getElementById('map').dataset.tool==='select'`)) break;
      await wait(100);
    }
    assert.equal(await run(`window.__ofmpMemoryDebug().projectName`), name);
    await wait(200);
    await clickSelector('[data-category=primary] .layer-name');
    await wait();
    assert.equal(await run("document.querySelector('.layer.current')?.dataset.category"), 'primary');
  };
  const draftPaths = () => run(`new Set([...document.querySelectorAll('#overlay [data-smart-preview] [data-smart-child]')].map(e=>e.dataset.smartChild).filter(id=>id.startsWith('runtime:'))).size`);
  // Read the actual painted member path.  This deliberately avoids hard-coded
  // world coordinates: a real drag starts where Chromium hit-tests a visible
  // derived carriageway after layout, clipping and zoom have been applied.
  const paintedDerivedMember = () => run(`(() => {
    const rows = [...document.querySelectorAll('#scene [data-smart-child]')].flatMap(group =>
      [...group.querySelectorAll('path')].map(path => {
        if (!path.getTotalLength || path.getTotalLength() < 1) return null;
        const at = path.getPointAtLength(path.getTotalLength() / 2);
        const screen = new DOMPoint(at.x, at.y).matrixTransform(path.getScreenCTM());
        return { id: group.dataset.smartChild, x: screen.x, y: screen.y, worldY: at.y,
          stroke: path.getAttribute('stroke'), width: path.getAttribute('stroke-width') };
      }).filter(Boolean));
    return rows.sort((a,b) => Math.abs(b.worldY - 150) - Math.abs(a.worldY - 150))[0] || null;
  })()`);
  const save = async (name) => {
    saveFile = path.join(output, name + '.ofmp');
    await clickSelector('#saveAs');
    for (let i = 0; i < 40; i++) {
      try { return JSON.parse(await fs.readFile(saveFile, 'utf8')); } catch { await wait(100); }
    }
    throw new Error('Save did not complete');
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1400, 940);
    await wait(700);
    for (const route of ['button', 'tab', 'toolbar', 'double-click', 'layer-picker']) {
      await load();
      assert.equal(await run(`document.querySelector('[data-smart-road-enabled]').checked`), true);
      assert.equal(await run(`document.querySelector('[data-smart-road=mode]').closest('label').hidden`), true);
      assert.equal(await run(`document.querySelector('[data-smart-road=medianWidth]').closest('label').hidden`), false);
      if (route === 'button') await clickSelector('[data-tool=draw]');
      else {
        await run(`document.activeElement?.blur()`);
        if (route === 'tab') await key('Tab');
        if (route === 'toolbar') await clickSelector('[data-tool=draw]');
        if (route === 'double-click') { await click(70, 210); await click(70, 210, 2); }
        if (route === 'layer-picker') {
          await key('R');
          assert.equal(await run(`document.body.classList.contains('picking-layer')`), true, route);
          await click(70, 210);
        }
      }
      assert.equal(await run(`document.getElementById('map').dataset.tool`), 'line');
      await click(50, 150); await click(450, 150);
      assert.equal(await draftPaths(), 2, route + ' has two directional draft paths');
      if (route === 'button') {
        await run(`(()=>{const i=document.querySelector('[data-smart-road=forwardWidth]');i.value='14';i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        await wait();
        assert.equal(await run(`!!document.querySelector('#overlay [data-smart-preview] path[stroke-width="14"]')`), true);
        await run(`(()=>{const i=document.querySelector('[data-smart-road=medianWidth]');i.value='6';i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        await wait();
        const forwardDraft = await run(`document.querySelector('#overlay [data-smart-preview] [data-smart-child*=":forward:"] path[stroke-width="14"]')?.getAttribute('d')`);
        assert.ok(Math.abs(Number(forwardDraft.match(/^M[^,]+,([^ ]+)/)[1]) - 160) < .5, 'median width separates the two live carriageways');
        await clickSelector('[data-smart-road-enabled]');await wait();
        assert.equal(await draftPaths(), 0, 'switching the unfinished road to ordinary updates the draft');
        await clickSelector('[data-smart-road-enabled]');await wait();
        assert.equal(await draftPaths(), 2, 'switching back updates the same draft');
        await run(`(()=>{const i=document.querySelector('[data-smart-road=forwardWidth]');i.value='12';i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        await wait();
        await input.move(await at(450, 150));await wait();
        await fs.writeFile(path.join(output, 'live-draft.png'), (await wc.capturePage()).toPNG());
      }
      await run(`document.activeElement?.blur()`);
      await key('Enter');
      const saved = await save('draw-' + route);
      const sources = saved.features.filter(f => f.extensions?.smartRoad?.enabled);
      assert.equal(sources.length, 1, route + ' saves an intelligent source');
      assert.equal(sources[0].extensions.smartRoad.mode, 'undivided');
      if (route === 'button') assert.equal(sources[0].extensions.smartRoad.medianWidth, 6);
      const main = saved.features.filter(f => f.extensions?.smartPart?.parent === sources[0].id && f.extensions.smartPart.role === 'main');
      assert.equal(main.length, 2, route + ' saves two actual carriageways');
      assert.deepEqual(new Set(main.map(f => f.properties.oneway)), new Set(['yes', '-1']));
      console.log('DRAW_ROUTE_PASS', route);
      if (route === 'button') {
        await click(300, 150);
        await input.move(await at(450, 150));await wait();
        await key('Tab');
        assert.equal(await run(`document.getElementById('map').dataset.tool`), 'line');
        await click(480, 150);
        await run(`(()=>{const i=document.querySelector('[data-smart-road=forwardWidth]');i.value='13';i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        await wait();
        assert.equal(await run(`!!document.querySelector('#overlay [data-smart-preview] path[stroke-width="13"]')`), true, 'continuation reads the input before it is committed');
        await run(`document.querySelector('[data-smart-road=forwardWidth]').dispatchEvent(new Event('change',{bubbles:true}))`);
        await wait();
        await run(`document.activeElement?.blur()`);await key('Enter');
        const continued = await save('continued');
        const source = continued.features.find(f => f.extensions?.smartRoad?.enabled);
        assert.equal(source.nodes.length, 3, 'continuation keeps one centreline');
        assert.equal(continued.features.filter(f => f.extensions?.smartPart?.parent === source.id && f.extensions.smartPart.role === 'main').length, 2);
        console.log('CONTINUATION_PASS');
      }
    }
    for (const [mode, version] of [['undivided', 2], ['undivided', 1], ['divided', 1]]) {
      await load(mode, version);
      await clickSelector('#engineeringTool');
      await click(300, 150);
      assert.equal(await run(`document.querySelector('[data-smart-road-enabled]')?.checked`), true, 'centreline selects the intelligent source');
      await click(170, mode === 'undivided' && version === 1 ? 159 : mode === 'divided' ? 157 : 155);
      assert.notEqual(await run(`document.querySelector('[data-smart-road-enabled]')?.checked`), true, 'main carriageway is independently selectable');
      const selectedPath = await run(`document.querySelector('#overlay path[stroke="#23876c"]')?.getAttribute('d')`);
      const p = await at(390, 240);await input.move(p);await wait();
      assert.equal(await run(`document.querySelector('#overlay path[stroke="#23876c"]')?.getAttribute('d')`), selectedPath, 'mouse release ends the gesture');
      await click(300, 150);
      assert.equal(await run(`document.querySelector('[data-smart-road-enabled]')?.checked`), true, 'source remains reachable after selecting a main member');
      await click(180, mode === 'divided' ? 168 : 166);
      assert.notEqual(await run(`document.querySelector('[data-smart-road-enabled]')?.checked`), true, 'frontage is independently selectable');
      await click(300, 150);
      assert.equal(await run(`document.querySelector('[data-smart-road-enabled]')?.checked`), true, 'source remains reachable after selecting frontage');
      console.log('SELECTION_PASS', mode, version);
    }
    await load('undivided', 2);
    await clickSelector('#engineeringTool');
    await click(300, 150);
    assert.equal(await run(`document.querySelector('[data-smart-road-enabled]')?.checked`), true);
    const beforeNodes = await run(`document.querySelector('[data-category="primary"]')?.dataset.category && window.__ofmpMemoryDebug().featureCount`);
    await drag(170, 160, 190, 160);
    await key('Enter');
    const dragSaved = await save('smart-member-drag');
    const dragSource = dragSaved.features.find((f) => f.extensions?.smartRoad?.enabled);
    assert.ok(dragSource && dragSource.nodes.length === 3, `derived member edge drag inserts a source node (${beforeNodes})`);
    console.log('SMART_MEMBER_DRAG_PASS');
    // This is the regression that the old desktop script did not exercise.
    // It selected a fixed coordinate and issued one coalesced move, which can
    // pass even when the rendered derived road never receives a drag. Here we
    // locate the actual painted child after layout, then drag it through
    // browser-level mouse moves. A persisted derived member is an ordinary
    // editable path, so the source centreline must remain unchanged.
    await load('undivided', 2);
    await clickSelector('#engineeringTool');
    await wait(250);
    const painted = await paintedDerivedMember();
    assert.ok(painted && Number.isFinite(painted.x) && Number.isFinite(painted.y), 'a visible derived carriageway must be found');
    await input.click({ x: painted.x, y: painted.y });
    await input.drag({ x: painted.x, y: painted.y }, { x: painted.x + 36, y: painted.y + 8 }, { steps: 32 });
    await key('Enter');
    const realSaved = await save('real-derived-member-drag');
    const realSource = realSaved.features.find((f) => f.extensions?.smartRoad?.enabled);
    const realMembers = realSaved.features.filter((f) => f.extensions?.smartPart?.parent === realSource?.id);
    assert.ok(realSource && realMembers.some((f) => f.nodes.length >= 3), 'real derived-member drag must insert a node into the painted member');
    assert.equal(realSource.nodes.length, 2, 'dragging a persisted derived member must not edit the source centreline');
    console.log('REAL_DERIVED_MEMBER_DRAG_PASS', painted.id);
    // A selected ordinary path must keep ownership at a visual overlap. The
    // test selects it at its exposed end, then starts the real drag on the
    // overlapping smart carriageway with native pointer events.
    await load('undivided', 2, true);
    await click(30, 155);
    await drag(300, 155, 334, 166);
    await key('Enter');
    const overlapSaved = await save('ordinary-overlap-drag');
    const overlapOrdinary = overlapSaved.features.find((f) => !f.extensions?.smartRoad?.enabled && !f.extensions?.smartPart);
    const overlapSource = overlapSaved.features.find((f) => f.extensions?.smartRoad?.enabled);
    assert.ok(overlapOrdinary && overlapOrdinary.nodes.length >= 3,
      'selected ordinary path owns an overlapping drag');
    assert.equal(overlapSource.nodes.length, 2,
      'overlapping drag must not be claimed by the smart source');
    console.log('ORDINARY_OVERLAP_DRAG_PASS');
    await fs.writeFile(path.join(output, 'centreline.png'), (await wc.capturePage()).toPNG());
    console.log('SMART_TWO_REGRESSIONS_PASS', output, wc.getURL());
    clearTimeout(timer);app.exit(0);
  } catch (error) {
    console.error('SMART_TWO_REGRESSIONS_FAILED', error);
    try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
    clearTimeout(timer);app.exit(1);
  }
}));
require(process.env.OFMP_TEST_APP ? path.join(process.env.OFMP_TEST_APP, 'electron/main.cjs') : '../electron/main.cjs');
