const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const output = path.join(projectRoot, ".desktop-test", 'smart-click-diagnostic-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const saved = path.join(output, 'map.ofmp');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
const timer = setTimeout(() => app.exit(1), 30000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  wc.on('console-message', (_e, details) => console.log('CONSOLE', details?.message || details));
  const run = (code) => wc.executeJavaScript(code);
  const wait = (ms=150) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    await fs.mkdir(output, { recursive: true });
    await run(`document.querySelector('[data-start="0"]').click();document.querySelector('#projectSettingsApply').click()`);
    await wait(300);
    await run(`document.querySelector('[data-category=primary]').click()`);
    const state = () => run(`({ inputs: [...document.querySelectorAll('[data-smart-road-enabled]')].map(input=>({checked:input.checked,html:input.outerHTML})),mode:document.querySelector('[data-smart-road=mode]')?.value,memory:window.__ofmpMemoryDebug() })`);
    console.log('BEFORE', await state());
    console.log('CLICK', await run(`(()=>{const input=document.querySelector('[data-smart-road-enabled]');input.addEventListener('change',()=>console.log('TOGGLE_CHANGE',input.checked));input.click();return{checked:input.checked,connected:input.isConnected}})()`));
    await wait(250);
    console.log('AFTER', await state());
    await run(`document.getElementById('save').click()`);
    await wait(300);
    console.log('DEFAULTS', JSON.parse(await fs.readFile(saved,'utf8')).defaults.primary);
    await run(`document.querySelector('[data-tool=draw]').click()`);
    await wait(150);
    const rect = await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
    for (const fraction of [.3,.7]) {
      const point={x:Math.round(rect.x+rect.w*fraction),y:Math.round(rect.y+rect.h*.5)};
      wc.sendInputEvent({type:'mouseMove',...point});
      wc.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1});
      wc.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1});
      await wait(150);
    }
    wc.sendInputEvent({type:'keyDown',keyCode:'Enter'});wc.sendInputEvent({type:'keyUp',keyCode:'Enter'});
    await wait(200);
    console.log('DRAWN',await state());
    await run(`document.getElementById('save').click()`);await wait(300);
    console.log('FEATURES',JSON.parse(await fs.readFile(saved,'utf8')).features.map(f=>({id:f.id,category:f.category,extensions:f.extensions,style:f.style})));
    clearTimeout(timer);app.exit(0);
  } catch(error) { console.error(error);clearTimeout(timer);app.exit(1); }
}));
require("../../electron/main.cjs");
