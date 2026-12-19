const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const root = path.join(projectRoot);
const output = path.join(root, '.desktop-test', 'name-generator-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(1), 60000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const input = await createNativeInput(wc);
  const run = async (code) => {
    try { return await wc.executeJavaScript(code); }
    catch (error) { console.error('RENDERER_EVAL_FAILED', code); throw error; }
  };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const click = async (x, y, count = 1) => {
    await input.click({ x, y }, { count, settle: 500 });
    await wait(500);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1360, 920);
    await run(`(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();p.name='地名生成器关闭流程';p.extent={width:1000,height:800};p.extensions.display={...(p.extensions.display||{}),snap:false,lodEnabled:false};const transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(p)],'name-generator.ofmp'));const file=document.getElementById('fileOpen');file.files=transfer.files;file.dispatchEvent(new Event('change'))})()`);
    await wait(550);
    await run("document.querySelector('[data-category=\\\"label_suburb\\\"]').click();document.querySelector('[data-tool=draw]').click()");
    const rect = await run("(()=>{const r=document.getElementById('map').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
    const x = Math.round(rect.x + rect.w * .5), y = Math.round(rect.y + rect.h * .5);
    await click(x, y);
    await run("document.getElementById('mapLabelEditor').value='原始地名'");
    await input.key('Enter');
    await wait(250);
    await run("document.querySelector('[data-tool=select]').click()");
    await click(x, y);
    assert.equal(await run("!!document.getElementById('featureName')"), true);
    const fieldAlignment = await run(`(()=>{const a=document.querySelector('.name-generator-input-wrap').getBoundingClientRect(),b=[...document.querySelectorAll('#properties .property-tab-pane label:not(.name-generator-field) input, #properties .property-tab-pane label:not(.name-generator-field) select')].find(e=>e.getClientRects().length)?.getBoundingClientRect();if(!b)throw Error('no visible comparison field');return {name:{left:a.left,right:a.right,width:a.width},other:{left:b.left,right:b.right,width:b.width}}})()`);
    assert.ok(Math.abs(fieldAlignment.name.left - fieldAlignment.other.left) <= 1 && Math.abs(fieldAlignment.name.right - fieldAlignment.other.right) <= 1,
      `name input group should align with the other fields: ${JSON.stringify(fieldAlignment)}`);
    const selectedMapButton = await run(`(()=>{const b=document.getElementById('mapLabelGeneratorToggle'),r=b.getBoundingClientRect();return {hidden:b.hidden,target:b.dataset.nameGeneratorTarget,x:r.left+r.width/2,y:r.top+r.height/2}})()`);
    assert.equal(selectedMapButton.hidden, false, 'selecting a place label displays its map generator button');
    assert.equal(selectedMapButton.target, 'featureName', 'selected-label generator edits the selected object directly');
    await click(Math.round(x + 120), Math.round(y + 100));
    assert.equal(await run("document.getElementById('mapLabelGeneratorToggle').hidden"), true,
      'clearing the label selection hides its map generator button');
    await click(x, y);
    assert.equal(await run("document.getElementById('mapLabelGeneratorToggle').hidden"), false,
      'reselecting the place label restores its map generator button');
    await fs.writeFile(path.join(output, 'object-name-alignment.png'), (await wc.capturePage()).toPNG());
    await click(Math.round(selectedMapButton.x), Math.round(selectedMapButton.y));
    await wait(4500);
    assert.equal(await run("document.querySelectorAll('.name-generator-result').length"), 10);
    assert.equal(await run("document.body.hasAttribute('data-editing-label')"), false,
      'opening the selected-label generator does not start text editing');
    assert.equal(await run("document.getElementById('mapLabelEditor').hidden"), true,
      'selected-label generator works without the inline text editor');
    assert.equal(await run("getComputedStyle(document.querySelector('.name-generator-popover')).borderRadius"), '0px');
    await fs.writeFile(path.join(output, 'object-popup.png'), (await wc.capturePage()).toPNG());
    const before = await run("[...document.querySelectorAll('.name-generator-name')].map(x=>x.textContent).join('|')");
    await run("document.querySelector('[data-name-generator-refresh]').click()");
    const after = await run("[...document.querySelectorAll('.name-generator-name')].map(x=>x.textContent).join('|')");
    assert.notEqual(before, after, 'refresh generates a new batch');
    const firstName = await run("document.querySelector('.name-generator-name').textContent");
    await run("document.querySelector('.name-generator-name').click()");
    await wait(200);
    assert.equal(await run("document.getElementById('featureName')?.value || document.getElementById('mapLabelEditor')?.value"), firstName, 'clicking a name applies it');
    assert.equal(await run("document.querySelector('.name-generator-apply')"), null, 'separate apply button removed');
    await run("document.querySelector('[data-name-generator-target=featureName]').click()");
    await wait(2200);
    await run("(()=>{const s=document.querySelector('[data-name-generator-country]');s.value='EN';s.dispatchEvent(new Event('change',{bubbles:true}))})()");
    await wait(350);
    assert.equal(await run("document.querySelectorAll('.name-generator-result').length"), 10, 'latin option generates names');
    await run("document.querySelector('.name-generator-name').click()");
    await wait(200);
    assert.equal(await run("document.activeElement?.id"), 'featureName');
    assert.equal(await run("document.activeElement?.selectionStart === document.activeElement?.value.length"), true);
    await run("document.querySelector('[data-name-generator-close]')?.click();document.querySelector('.menu-bar > button').click();[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('项目设置')).click()");
    await wait(120);
    await run("(()=>{const i=document.getElementById('nameGeneratorCount');if(!i) throw Error('nameGeneratorCount field missing');i.value='4';i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('projectSettings').querySelector('form').requestSubmit()})()");
    await wait(350);
    await click(x, y, 2);
    assert.equal(await run("document.getElementById('mapLabelEditor').hidden"), false);
    await run("document.getElementById('mapLabelGeneratorToggle').click()");
    await wait(250);
    assert.equal(await run("document.querySelector('.name-generator-popover')?.hidden"), false);
    assert.equal(await run("document.querySelectorAll('.name-generator-result').length"), 4);
    await run("document.querySelector('.name-generator-name').click()");
    await wait(500);
    assert.equal(await run("document.getElementById('mapLabelEditor').hidden"), true,
      'applying a generated label closes the map text editor');
    assert.equal(await run("document.body.hasAttribute('data-editing-label')"), false,
      'applying a generated label clears the inline editing state');
    assert.equal(await run("document.querySelector('.name-generator-popover')?.hidden"), true,
      'applying a generated label closes the generator');
    const appliedMapName = await run("document.getElementById('mapLabelEditor').value");
    assert.equal(await run("document.getElementById('featureName')?.value"), appliedMapName,
      'the inspector name field returns with the generated label');
    assert.equal(await run("document.getElementById('mapLabelGeneratorToggle').hidden"), false,
      'the map generator button remains available while its label is selected');

    const assertLabelEditorClosed = async (route) => {
      const state = await run(`(()=>({body:document.body.dataset.editingLabel||null,editorHidden:document.getElementById('mapLabelEditor').hidden,buttonHidden:document.getElementById('mapLabelGeneratorToggle').hidden,target:document.getElementById('mapLabelGeneratorToggle').dataset.nameGeneratorTarget,selected:document.querySelector('#count')?.textContent,selectionFrames:[...document.querySelectorAll('[data-label-selection]')].map(e=>e.dataset.labelSelection),name:document.getElementById('featureName')?.value,tool:document.getElementById('map').dataset.tool,focus:document.activeElement?.id}))()`);
      assert.equal(await run("document.getElementById('mapLabelEditor').hidden"), true, `${route}: map editor hidden`);
      assert.equal(await run("document.body.hasAttribute('data-editing-label')"), false, `${route}: stale editing flag cleared`);
      assert.equal(await run("document.getElementById('mapLabelGeneratorToggle').hidden"), false, `${route}: selected-label generator remains visible ${JSON.stringify(state)}`);
      assert.equal(await run("document.getElementById('mapLabelGeneratorToggle').dataset.nameGeneratorTarget"), 'featureName',
        `${route}: selected-label generator switches back to object-name editing`);
      assert.equal(await run("getComputedStyle(document.querySelector('.name-generator-field')).display !== 'none'"), true,
        `${route}: inspector name field restored`);
    };
    const openMapGenerator = async () => {
      await click(x, y, 2);
      assert.equal(await run("document.getElementById('mapLabelEditor').hidden"), false, 'double click starts inline label editing');
      const toggle = await run("(()=>{const r=document.getElementById('mapLabelGeneratorToggle').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()");
      await click(Math.round(toggle.x), Math.round(toggle.y));
      await wait(350);
      assert.equal(await run("document.querySelector('.name-generator-popover')?.hidden"), false, 'inline generator opens');
    };
    await openMapGenerator();
    const closeButton = await run("(()=>{const r=document.querySelector('[data-name-generator-close]').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await click(Math.round(closeButton.x), Math.round(closeButton.y));
    await wait(180);
    await assertLabelEditorClosed('close button');

    await openMapGenerator();
    await input.key('Escape');
    await wait(180);
    await assertLabelEditorClosed('Escape');

    await openMapGenerator();
    const inspectorTab = await run("(()=>{const r=document.querySelector('#properties .property-tabs [data-tab=properties]').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await click(Math.round(inspectorTab.x), Math.round(inspectorTab.y));
    await wait(180);
    await assertLabelEditorClosed('outside click');

    await openMapGenerator();
    const toggle = await run("(()=>{const r=document.getElementById('mapLabelGeneratorToggle').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await click(Math.round(toggle.x), Math.round(toggle.y));
    await wait(180);
    await assertLabelEditorClosed('toggle');

    await openMapGenerator();
    await input.key('Enter');
    await wait(180);
    await assertLabelEditorClosed('ending map edit while generator is open');
    await fs.writeFile(path.join(output, 'map-label-generator-close-restored.png'), (await wc.capturePage()).toPNG());
    console.log('NAME_GENERATOR_PASS', JSON.stringify({ output }));
    clearTimeout(timeout); app.exit(0);
  } catch (error) {
    console.error(error);
    try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
    clearTimeout(timeout); app.exit(1);
  }
}));
require("../../electron/main.cjs");
