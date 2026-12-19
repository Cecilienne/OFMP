const projectRoot = require('../helpers/project-root.cjs');
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

app.commandLine.appendSwitch('disable-gpu');
const output = path.join(projectRoot, '.desktop-test', `shortcut-capture-${Date.now()}`);
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 45000);

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const input = await createNativeInput(wc);
  const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(`(async()=>{try{return await (${code})}catch(e){return {__testError:e.stack}}})()`)
    .then((value) => { if (value?.__testError) throw Error(value.__testError); return value; });
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1100, 780); win.show(); win.focus(); wc.focus(); await wait(250);
    await run(`(async()=>{const {createProject}=await import('./src/editor/model/model.js');const {shortcutSettings}=await import('./src/editor/ui/project-settings.js');const p=createProject();window.__shortcutProject=p;shortcutSettings(p,()=>{},()=>{});})()`);
    const defaultBinding = await run(`document.querySelector('#key_searchLayer')?.dataset.shortcut`);
    assert.equal(defaultBinding, 'space', `default search-layer shortcut should be Space, got ${defaultBinding}`);

    const field = await run(`(()=>{const e=document.querySelector('#key_searchLayer');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await input.click(field);
    // Exercise an arbitrary named key with all three modifiers through Chromium's
    // actual keyboard input path, then verify what the shortcut field captured.
    await input.keyDown('Control'); await input.keyDown('Shift'); await input.keyDown('Alt');
    await input.keyDown('PageUp'); await input.keyUp('PageUp');
    await input.keyUp('Alt'); await input.keyUp('Shift'); await input.keyUp('Control'); await wait();
    let captured = await run(`document.querySelector('#key_searchLayer')?.dataset.shortcut`);
    assert.equal(captured, 'ctrl+shift+alt+pageup', `modifier chord and PageUp should be recordable, got ${captured}`);

    // Modifier-only chords are valid settings too, and their order must not
    // depend on which modifier was pressed first.
    await input.keyDown('Shift'); await input.keyDown('Control'); await input.keyUp('Control'); await input.keyUp('Shift'); await wait();
    captured = await run(`document.querySelector('#key_searchLayer')?.dataset.shortcut`);
    assert.equal(captured, 'ctrl+shift', `Ctrl+Shift alone should be recordable, got ${captured}`);

    await input.keyDown('Shift'); await input.keyDown('Space'); await input.keyUp('Space'); await input.keyUp('Shift'); await wait();
    captured = await run(`document.querySelector('#key_searchLayer')?.dataset.shortcut`);
    assert.equal(captured, 'shift+space', `Shift+Space should be recordable, got ${captured}`);
    await fs.writeFile(path.join(output, 'shortcut-shift-space.png'), (await wc.capturePage()).toPNG());

    await input.keyDown('Control'); await input.keyDown('Space'); await input.keyUp('Space'); await input.keyUp('Control'); await wait();
    captured = await run(`document.querySelector('#key_searchLayer')?.dataset.shortcut`);
    assert.equal(captured, 'ctrl+space', `Ctrl+Space should be recordable, got ${captured}`);

    await input.keyDown('Alt'); await input.keyDown(' '); await input.keyUp(' '); await input.keyUp('Alt'); await wait();
    captured = await run(`document.querySelector('#key_searchLayer')?.dataset.shortcut`);
    assert.equal(captured, 'alt+space', `Alt+Space should be recordable, got ${captured}`);
    const validation = await run(`(async()=>{const {validateSettings}=await import('./src/editor/state/settings.js');validateSettings({shortcuts:{searchLayer:document.querySelector('#key_searchLayer').dataset.shortcut}});return true})()`);
    assert.equal(validation, true, 'captured combinations must also pass project-settings validation');

    const close = await run("(()=>{const r=document.querySelector('#shortcutSettings .dialog-close').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");
    await input.click(close);
    assert.equal(await run("!!document.querySelector('dialog[open]')"), false);
    await run(`(async()=>{const {createProject}=await import('./src/editor/model/model.js');await __ofmpLoadProjectForTest(createProject())})()`);
    await input.keyDown('Shift'); await input.key('Space'); await input.keyUp('Shift');
    assert.equal(await run(`!document.querySelector('.object-search-overlay').hidden`), true, 'Shift+Space opens object search');
    assert.equal(await run(`document.querySelector('.layer-search-overlay[role=search]').hidden`), true);
    await input.key('Escape');
    await input.keyDown('Control'); await input.keyDown('Shift'); await input.key('Space');
    await input.keyUp('Shift'); await input.keyUp('Control');
    assert.equal(await run(`document.querySelector('.object-search-overlay').hidden`), true, 'extra modifier blocks object search');
    await input.keyDown('Alt'); await input.key('Space'); await input.keyUp('Alt');
    assert.equal(await run(`!document.querySelector('.layer-picker') && document.querySelector('.object-search-overlay').hidden`), true, 'Alt+Space does not trigger either constituent');
    await input.key('Space');
    assert.equal(await run(`!document.querySelector('.layer-search-overlay[role=search]').hidden`), true, 'Space opens layer search');
    console.log('SHORTCUT_CAPTURE_PASS', JSON.stringify({ output, defaultBinding, namedKey: 'ctrl+shift+alt+pageup', modifierOnly: 'ctrl+shift', spaceChords: ['shift+space', 'ctrl+space', 'alt+space'], punctuationChord: captured }));
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error('SHORTCUT_CAPTURE_FAIL', error?.stack || error, output);
    clearTimeout(timer); app.exit(1);
  }
}));
require('../../electron/main.cjs');
