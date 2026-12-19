const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const root = path.join(projectRoot);
const output = path.join(root, '.desktop-test', 'width-save-' + Date.now());
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  try {
    await fs.mkdir(output, { recursive: true }); win.setSize(1440, 960);
    const wc = win.webContents, run = async code => {
      try { return await wc.executeJavaScript(code); }
      catch (error) { console.error('RENDERER_SCRIPT', code.slice(0, 220)); throw error; }
    };
    wc.on('console-message', (_, ...args) => console.log('RENDERER', ...args));
    wc.setBackgroundThrottling(false);
    const input = await createNativeInput(wc);
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const raw = Buffer.from(await fs.readFile(process.env.OFMP_WIDTH_SAVE || path.join(root, '.tmp-user-pinchen.ofmp'))).toString('base64');
    // Open the actual saved geometry through the normal importer. Apply the
    // current preset only to this test session; never overwrite the save.
    await run(`(async()=>{const p=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(${JSON.stringify(raw)}),c=>c.charCodeAt(0))));${process.env.OFMP_WIDTH_SAVE?'':"const {applyStyleBundle,builtInStylePreset}=await import('./src/editor/model/style-io.js');applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});"}const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'pinchen.ofmp'));const e=document.getElementById('fileOpen');e.files=d.files;e.dispatchEvent(new Event('change'))})()`);
    for (let n = 0; n < 120 && await run(`window.__ofmpMemoryDebug().projectName!=='pinchen'`); n++) await wait(500);
    assert.equal(await run(`window.__ofmpMemoryDebug().projectName`),'pinchen');
    await wait(500);
    const position = await run(`(()=>{const map=document.getElementById('map'),r=map.getBoundingClientRect(),q=new DOMPoint(${process.env.OFMP_WIDTH_SAVE?'14700,8900':'14050,11150'}).matrixTransform(map.getScreenCTM());return{from:{x:q.x,y:q.y},to:{x:r.left+r.width/2,y:r.top+r.height/2}}})()`);
    await input.drag(position.from, position.to, { button: 'middle' });
    const center = selector => run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
    const zoom = () => run(`Number(document.getElementById('zoomLabel').textContent.split('Z ')[1].split(' ·')[0])`);
    const evidence = [];
    for (const target of [12, 14, 15, 17]) {
      for (let n = 0; n < 30 && await zoom() !== target; n++) {
        await input.click(await center(await zoom() < target ? '#zoomIn' : '#zoomOut'));
        await wait(180);
      }
      assert.equal(await zoom(),target);
      await wait(600);
      const rect = await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:Math.floor(r.left),y:Math.floor(r.top),width:Math.floor(r.width),height:Math.floor(r.height)}})()`);
      const image = await wc.capturePage();
      await fs.writeFile(path.join(output, '04-pinchen-native-z' + target + '.png'), image.crop(rect).toPNG());
      evidence.push(await run(`({zoom:document.getElementById('zoomLabel').textContent,features:window.__ofmpMemoryDebug().featureCount,screenScale:document.getElementById('map').getScreenCTM().a})`));
    }
    await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(evidence, null, 2));
    console.log('WIDTH_SAVE_NATIVE_PASS', output); clearTimeout(timer); app.exit(0);
  } catch (e) { console.error(e.stack); clearTimeout(timer); app.exit(1); }
}));
require("../../electron/main.cjs");
