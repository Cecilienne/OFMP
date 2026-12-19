const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const projectRoot = require('../helpers/project-root.cjs');
const { sendNativeSpaceChord } = require('../helpers/desktop-system-keyboard.cjs');

app.commandLine.appendSwitch('disable-gpu');
const output = path.join(projectRoot, '.desktop-test', `shortcut-system-input-${Date.now()}`);
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 60000);

app.on('browser-window-created', (_, win) => {
  const nativeTrace = [];
  win.webContents.on('before-input-event', (_, input) => nativeTrace.push(input));
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const wait = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
    const run = (code) => wc.executeJavaScript(`(async()=>{try{return await (${code})}catch(e){return {__testError:e.stack}}})()`)
      .then(value => { if (value?.__testError) throw Error(value.__testError); return value; });
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1100, 780);
      await run('window.desktop.revealEditorWindow()');
      win.setAlwaysOnTop(true);
      win.show(); win.focus(); wc.focus();
      await wait(500);
      await run(`(async()=>{
        const {createProject,addFeature}=await import('./src/editor/model/model.js');
        const project=createProject();
        const road=addFeature(project,'street',[{x:3000,y:4000},{x:9000,y:4000}]);
        window.__shortcutTestRoad=road.id;
        await __ofmpLoadProjectForTest(project);
        window.__nativeKeyTrace=[];
        for (const type of ['keydown','keyup']) window.addEventListener(type,event=>{
          if(event.code==='Space' || event.key===' ') window.__nativeKeyTrace.push({type,shift:event.shiftKey,ctrl:event.ctrlKey,
            alt:event.altKey,target:event.target?.id});
        },true);
      })()`);
      await sendNativeSpaceChord(win, 'Control+Alt', { trigger: 0x4b });
      const fieldSelector = '#key_searchLayer';
      const setSentinel = async () => run(`(()=>{const e=document.querySelector(${JSON.stringify(fieldSelector)});e.dataset.shortcut='f8';e.value='F8';e.focus();return {focused:document.activeElement===e}})()`);
      const point = await run(`(()=>{const e=document.querySelector(${JSON.stringify(fieldSelector)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
      const input = await createNativeInput(wc);
      const capture = async (modifier, options) => {
        nativeTrace.length = 0;
        await setSentinel();
        await input.click(point);
        const nativeResult = await sendNativeSpaceChord(win, modifier, options);
        await wait(160);
        const result = await run(`(()=>({binding:document.querySelector(${JSON.stringify(fieldSelector)}).dataset.shortcut,trace:window.__nativeKeyTrace.splice(0)}))()`);
        const parts = modifier.toLowerCase().replace('control', 'ctrl').split('+');
        const expected = [...['ctrl', 'shift', 'alt'].filter(part => parts.includes(part)), 'space'].join('+');
        assert.equal(result.binding, expected,
          `${modifier}+Space should be recorded, got ${result.binding}; ${nativeResult}; trace=${JSON.stringify(result.trace)} native=${JSON.stringify(nativeTrace)}`);
        await fs.writeFile(path.join(output, `shortcut-${modifier.toLowerCase()}-space.png`), (await wc.capturePage()).toPNG());
        return { nativeResult, ...result };
      };
      const results = {};
      results.shiftRollover = await capture('Shift', { modifierFirst: true });
      for (const modifier of ['Control', 'Control+Shift', 'Alt+Shift', 'Control+Alt', 'Control+Alt+Shift', 'Shift'])
        results[modifier] = await capture(modifier);
      const applyPoint = await run(`(()=>{
        const r=document.querySelector('#shortcutSettings .dialog-actions button[type=submit]').getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2};
      })()`);
      await input.click(applyPoint);
      await run(`(()=>{
        if (document.querySelector('#shortcutSettings[open]'))
          throw Error(document.querySelector('#shortcutSettings .form-error').textContent);
        document.activeElement?.blur();
      })()`);
      const searchState = () => run(`(()=>({layer:!document.querySelector('.layer-search-overlay[role=search]').hidden,
        object:!document.querySelector('.object-search-overlay').hidden,picker:!!document.querySelector('.layer-picker')}))()`);
      const road = await run(`(()=>{
        const p=new DOMPoint(6000,4000).matrixTransform(document.querySelector('#map').getScreenCTM());
        return {x:p.x,y:p.y};
      })()`);
      await input.click(road);
      assert.equal(await run('__ofmpInputDebug().selected.includes(window.__shortcutTestRoad)'), true);
      await input.key('Alt');
      assert.equal((await searchState()).picker, true, 'standalone Alt is active on the selected road');
      await input.key('Escape');
      await sendNativeSpaceChord(win, 'Control+Shift');
      assert.deepEqual(await searchState(), { layer: false, object: false, picker: false },
        'an additional Ctrl must not match Shift+Space');
      await sendNativeSpaceChord(win, 'Shift');
      assert.deepEqual(await searchState(), { layer: true, object: false, picker: false },
        'the saved Shift+Space must open layer search when Space is released first');
      await input.key('Escape');
      nativeTrace.length = 0;
      await sendNativeSpaceChord(win, 'Shift', { modifierFirst: true });
      const opened = await searchState();
      assert.deepEqual(opened, { layer: true, object: false, picker: false },
        `the saved Shift+Space must open layer search; native=${JSON.stringify(nativeTrace)}`);
      await fs.writeFile(path.join(output, 'search-layers.png'), (await wc.capturePage()).toPNG());
      await input.key('Escape');
      const altResult = await sendNativeSpaceChord(win, 'Alt');
      assert.deepEqual(await searchState(), { layer: false, object: false, picker: false },
        'Alt+Space must leave the standalone Alt and Space actions untouched');
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ passed: true, results, opened, altResult }, null, 2));
      console.log('SHORTCUT_SYSTEM_INPUT_PASS', JSON.stringify({ output, results, opened }));
      clearTimeout(timer); app.exit(0);
    } catch (error) {
      await fs.mkdir(output, { recursive: true });
      await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()).catch(() => {});
      console.error('SHORTCUT_SYSTEM_INPUT_FAIL', error?.stack || error, output);
      clearTimeout(timer); app.exit(1);
    }
  });
});

require('../../electron/main.cjs');
