const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, "scripts", '../.desktop-test/land-water-hole-' + Date.now());
const fixturePath = path.join(output, 'fixture.ofmp');
app.setPath('userData', path.join(output, 'profile'));
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixturePath] });

const timer = setTimeout(() => {
  console.error('Timed out');
  app.exit(1);
}, 60000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    win.hide();
    win.webContents.setBackgroundThrottling(false);
    const wc = win.webContents;
    const run = (code) => wc.executeJavaScript(code);
    const wait = () => new Promise((resolve) => setTimeout(resolve, 320));
    const screen = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:Math.round(q.x),y:Math.round(q.y)};})()`,
      );
    const click = async (x, y) => {
      const point = await screen(x, y);
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
      await wait();
    };
    const drag = async (a, b) => {
      const start = await screen(...a);
      const end = await screen(...b);
      wc.sendInputEvent({ type: 'mouseMove', ...start });
      wc.sendInputEvent({ type: 'mouseDown', ...start, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseMove', ...end });
      wc.sendInputEvent({ type: 'mouseUp', ...end, button: 'left', clickCount: 1 });
      await wait();
    };

    try {
      await fs.mkdir(output, { recursive: true });
      const fixture = await run(`(async()=>{
        const model=await import('./src/editor/model/model.js');
        const project=model.createProject();
        project.extent={width:1000,height:1000};
        project.extensions.display={lodEnabled:false};
        model.addFeature(project,'sea',[{x:100,y:100},{x:900,y:100},{x:900,y:900},{x:100,y:900}],{name:'海洋'});
        model.addFeature(project,'island',[{x:300,y:300},{x:700,y:300},{x:700,y:700},{x:300,y:700}],{name:'岛屿'});
        return JSON.stringify(project);
      })()`);
      await fs.writeFile(fixturePath, fixture);
      await run("document.getElementById('open').click()");
      await wait();
      await wait();

      const centerStack = await run(`(()=>{
        const map=document.getElementById('map');
        const q=new DOMPoint(500,500).matrixTransform(map.getScreenCTM());
        return document.elementsFromPoint(q.x,q.y)
          .map(element=>element.closest?.('[data-id]')?.dataset.id)
          .filter(Boolean);
      })()`);
      assert.deepEqual(centerStack, [], 'the sea must not own the painted island interior');

      await click(500, 500);
      assert.equal(await run("document.getElementById('selectionBadge').textContent"), '未选择');

      await click(300, 500);
      assert.equal(await run("document.getElementById('selectionBadge').textContent"), '1 个对象');
      assert.equal(await run("document.getElementById('featureCategory').value"), 'island');

      await click(500, 500);
      await drag([450, 450], [550, 550]);
      assert.equal(await run("document.getElementById('selectionBadge').textContent"), '未选择');

      console.log('PASS: land is a real water hole for painting, point selection and box selection');
      console.log(output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      console.log(output);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);

require("../../electron/main.cjs");
