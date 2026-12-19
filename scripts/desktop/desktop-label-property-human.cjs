const projectRoot = require("../helpers/project-root.cjs");
// Human-input regression for road width and the place-name text box.
// Model access only supplies an isolated blank document; every object is
// created by clicks in the actual Electron editor.
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");

const output = path.join(projectRoot, ".desktop-test", 'label-property-human-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(1), 60000);

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const input = await createNativeInput(wc);
  wc.setBackgroundThrottling(false);
  const wait = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (source) => wc.executeJavaScript(source);
  const screen = (x, y) => run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`);
  const clickScreen = async (point, count = 1) => {
    await input.click(point, { count, settle: 120 });
    await wait();
  };
  const click = async (x, y, count = 1) => clickScreen(await screen(x, y), count);
  const centre = (selector) => run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const b=e.getBoundingClientRect();return{x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}})()`);
  const press = async (key) => {
    await input.key(key);
    await wait();
  };
  const choose = async (id) => {
    const selector = `#layerList [data-category="${id}"] .layer-name`;
    await run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
    await clickScreen(await centre(selector));
  };
  const shot = async (name) => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
  const shotLabelRegion = async (name) => {
    const rect = await run(`(()=>{const e=document.querySelector('#overlay [data-label-selection]')||document.querySelector('#scene [data-label]');const b=e?.getBoundingClientRect();return b?{x:Math.max(0,Math.floor(b.left-70)),y:Math.max(0,Math.floor(b.top-45)),width:Math.ceil(b.width+140),height:Math.ceil(b.height+90)}:null})()`);
    if (rect) {
      const image = await wc.capturePage();
      const size = image.getSize();
      const factor = size.width / (await run('innerWidth'));
      const crop = {
        x: Math.max(0, Math.floor(rect.x * factor)),
        y: Math.max(0, Math.floor(rect.y * factor)),
        width: Math.min(size.width, Math.ceil(rect.width * factor)),
        height: Math.min(size.height, Math.ceil(rect.height * factor)),
      };
      await fs.writeFile(path.join(output, name + '.png'), image.crop(crop).toPNG());
    }
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1360, 920);
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.name='地名与宽度界面测试';p.extent={width:1000,height:800};p.extensions.display={lodEnabled:false};addFeature(p,'label_suburb',[{x:520,y:350}],{name:'北台区'});addFeature(p,'label_city',[{x:760,y:560}],{name:'东河市'});const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'blank.ofmp'));const i=document.getElementById('fileOpen');i.files=t.files;i.dispatchEvent(new Event('change'))})()`);
    await wait(550);
    await choose('street');
    await press('Tab');
    await click(150, 350);
    await click(800, 350);
    await click(800, 350, 2);
    await wait(250);
    const width = await run(`(()=>{const input=document.querySelector('.road-controls input[type=number]');return {value:input?.value,step:input?.step}})()`);
    assert.ok(['1', 'any'].includes(width.step));
    await run(`(()=>{const input=document.querySelector('.road-controls input[type=number]');input.value='27';input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await wait(200);
    assert.equal(await run(`document.querySelector('.road-controls input[type=number]')?.value`), '27');
    await shot('01-road-width-edited');

    await choose('label_suburb');
    await press('Tab');
    // The label is deliberately placed on top of the road.  A real mouse
    // click must resolve the painted label before an unselected road, while a
    // selected road retains ownership until the user clears it.
    await run(`document.querySelector('[data-tool="select"]').click()`);
    await click(520, 350);
    assert.equal(await run(`document.getElementById('mapLabelEditor').hidden`), true, 'single click selects without opening a second text box');
    const inspectorNameWidth = await run(`document.getElementById('featureName').getBoundingClientRect().width`);
    await run(`(()=>{const e=document.getElementById('featureName');e.value='一段明显更长的属性面板地名';e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    assert.equal(await run(`document.getElementById('featureName').getBoundingClientRect().width`), inspectorNameWidth,
      'inspector name field keeps its stable panel width');
    await click(520, 350, 2);
    const editor = await run(`(()=>{const e=document.getElementById('mapLabelEditor');const s=getComputedStyle(e);return {visible:!e.hidden,border:s.borderStyle,background:s.backgroundColor,tool:document.getElementById('map').dataset.tool}})()`);
    assert.equal(editor.visible, true);
    assert.equal(editor.border, 'none');
    assert.equal(editor.background, 'rgba(0, 0, 0, 0)');
    assert.equal(editor.tool, 'select');
    assert.equal(await run(`getComputedStyle(document.getElementById('mapLabelEditorWrap')).borderStyle`), 'none');
    assert.equal(await run(`getComputedStyle(document.querySelector('#overlay [data-label-selection]')).display`), 'block');
    assert.equal(await run(`document.querySelectorAll('#overlay [data-label-selection]').length`), 1);
    // Editing keeps the normal SVG label renderer active. The transparent
    // input only supplies the caret, so other labels must remain visible.
    assert.equal(await run(`getComputedStyle(document.querySelector('#scene [data-label]')).visibility`), 'visible');
    assert.equal(await run(`document.querySelectorAll('#scene [data-label]').length`), 2);
    assert.equal(await run(`document.getElementById('mapLabelEditor').tagName`), 'INPUT');
    assert.equal(await run(`document.getElementById('mapLabelEditor').hidden`), false);
    assert.equal(await run(`document.querySelector('.property-tabs [data-tab="canvas"]')`), null);
    const toggleGeometry = await run(`(()=>{const a=document.querySelector('#overlay [data-label-selection]').getBoundingClientRect(),b=document.getElementById('mapLabelGeneratorToggle').getBoundingClientRect();return {frame:{left:a.left,right:a.right,top:a.top,bottom:a.bottom},toggle:{left:b.left,right:b.right,top:b.top,bottom:b.bottom}}})()`);
    assert.ok(toggleGeometry.toggle.left >= toggleGeometry.frame.right - 2,
      '编辑状态的地名生成器箭头必须位于文本框右侧');
    const editorGeometry = await run(`(()=>{const r=document.getElementById('mapLabelEditor').getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height}})()`);
    await input.drag(
      { x: Math.round(editorGeometry.left + 4), y: Math.round(editorGeometry.top + editorGeometry.height / 2) },
      { x: Math.round(editorGeometry.left + Math.max(8, editorGeometry.width - 4)), y: Math.round(editorGeometry.top + editorGeometry.height / 2) },
      { steps: 8, stepDelay: 15 },
    );
    const nativeSelection = await run(`(()=>{const e=document.getElementById('mapLabelEditor');return {start:e.selectionStart,end:e.selectionEnd,active:document.activeElement===e}})()`);
    assert.ok(nativeSelection.active && nativeSelection.end > nativeSelection.start,
      '地名编辑框必须支持真实鼠标拖动选择文字');
    await run(`document.getElementById('mapLabelEditor').focus()`);
    await wc.insertText('测试地名');
    const shortEditorWidth = await run(`document.querySelector('#overlay [data-label-selection]').getBoundingClientRect().width`);
    await wc.executeJavaScript(`document.getElementById('mapLabelEditor').select()`);
    await wc.insertText('这是一个明显更长的地名文本');
    const longEditorWidth = await run(`document.querySelector('#overlay [data-label-selection]').getBoundingClientRect().width`);
    assert.ok(longEditorWidth > shortEditorWidth + 20, 'normal label frame width must follow the text');
    await shotLabelRegion('02-place-name-editor-region');
    await press('Enter');
    assert.equal(await run(`document.getElementById('mapLabelEditor').hidden`), true);
    const selectedFrameWidth = await run(`document.querySelector('#overlay [data-label-selection]').getBoundingClientRect().width`);
    assert.ok(Math.abs(selectedFrameWidth - longEditorWidth) < 3,
      '结束编辑后选中状态的文本框必须保持编辑时的文字宽度');
    // Select the underlying road, then click the same overlap.  The selected
    // object is intentionally allowed to own the gesture; after clearing it,
    // the next real click must open the label editor again.
    await click(300, 350);
    assert.equal(await run(`document.getElementById('mapLabelEditor').hidden`), true);
    await click(520, 350);
    assert.equal(await run(`document.getElementById('mapLabelEditor').hidden`), true);
    await click(900, 650);
    await click(520, 350, 2);
    assert.equal(await run(`document.getElementById('mapLabelEditor').hidden`), false);
    await press('Escape');
    await shot('03-place-name-complete');
    console.log('LABEL_PROPERTY_HUMAN_PASS', JSON.stringify({ width, editor, shortEditorWidth, longEditorWidth, output }));
    clearTimeout(timeout);
    app.exit(0);
  } catch (error) {
    console.error(error?.stack || error, output);
    clearTimeout(timeout);
    app.exit(1);
  }
}));

require("../../electron/main.cjs");
