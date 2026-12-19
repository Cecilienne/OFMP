const projectRoot = require("../helpers/project-root.cjs");
// Exercises the Windows path that used to leave OFMP as a dark empty surface
// after switching away and returning. A real minimize/restore is used rather
// than dispatching synthetic DOM visibility events so Chromium rebuilds its
// native compositor surface too.
const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const output = path.join(projectRoot, "scripts", '../.desktop-test/window-resume-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(1), 120000);

function visiblePixels(image) {
  const pixels = image.toBitmap();
  let visible = 0;
  for (let index = 0; index < pixels.length; index += 16) {
    // `toBitmap()` is BGRA. Ignore the known dark window backing colour and
    // count the pale canvas plus toolbar and map content instead.
    const blue = pixels[index];
    const green = pixels[index + 1];
    const red = pixels[index + 2];
    if (red > 70 || green > 70 || blue > 70) visible++;
  }
  return visible / (pixels.length / 16);
}

app.on('browser-window-created', (_, window) => {
  window.webContents.once('did-finish-load', async () => {
    const webContents = window.webContents;
    const run = (code) => webContents.executeJavaScript(code);
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    try {
      await fs.mkdir(output, { recursive: true });
      await wait(350);
      await run(`(async()=>{
        const {createProject,addFeature}=await import('./src/editor/model/model.js');
        const p=createProject();p.name='窗口恢复测试';p.extent={width:800,height:500};
        addFeature(p,'primary',[{x:80,y:420},{x:360,y:180},{x:720,y:300}],{style:{widthM:16}});
        const transfer=new DataTransfer();
        transfer.items.add(new File([JSON.stringify(p)],'window-resume.ofmp'));
        const input=document.getElementById('fileOpen');input.files=transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await wait(700);
      const before = await webContents.capturePage();
      window.minimize();
      await wait(450);
      window.restore();
      window.focus();
      await wait(1000);
      const after = await webContents.capturePage();
      await fs.writeFile(path.join(output, 'before.png'), before.toPNG());
      await fs.writeFile(path.join(output, 'after.png'), after.toPNG());
      assert.equal(webContents.isCrashed(), false, 'the renderer remains alive after restoring the window');
      const domState = await run(`(()=>{
        const state=(element)=>element&&({rect:element.getBoundingClientRect().toJSON(),display:getComputedStyle(element).display,visibility:getComputedStyle(element).visibility});
        const map=document.getElementById('map');
        return {width:map?.clientWidth,height:map?.clientHeight,paths:map?.querySelectorAll('path').length,bodyClass:document.body.className,visible:document.visibilityState,body:state(document.body),header:state(document.querySelector('header')),workspace:state(document.querySelector('.workspace')),main:state(document.querySelector('main')),viewport:state(document.getElementById('viewport')),map:state(map)};
      })()`);
      await fs.writeFile(path.join(output, 'restored-dom.json'), JSON.stringify(domState, null, 2));
      assert.ok(
        domState.width > 100 && domState.height > 100 && domState.paths > 0,
        'the restored renderer retains its map DOM',
      );
      assert.ok(visiblePixels(after) > 0.05, 'the restored compositor displays more than the dark window backing');
      console.log('PASS Windows minimize/restore keeps the editor visible', output);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      await fs.writeFile(path.join(output, 'failure.png'), (await webContents.capturePage()).toPNG());
      console.log(output);
      clearTimeout(timeout);
      app.exit(1);
    }
  });
});

require("../../electron/main.cjs");
