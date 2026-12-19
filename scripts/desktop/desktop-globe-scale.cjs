const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, "scripts", '../.desktop-test/globe-scale-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 90000);

app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const js = (code) => wc.executeJavaScript(code);
    const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
    const screenshot = async (name) => fs.writeFile(path.join(output, name), (await wc.capturePage()).toPNG());
    try {
      await fs.mkdir(output, { recursive: true });
      let ready = false;
      for (let i = 0; i < 100; i++) {
        ready = await js('!!document.querySelector(".start-screen, #new")');
        if (ready) break;
        await wait(100);
      }
      assert.equal(ready, true, 'editor shell did not load');
      const opened = await js(`(() => {
        const start = document.querySelector('[data-start="1"]');
        if (start) start.click();
        else {
          document.getElementById('new')?.click();
          [...document.querySelectorAll('.popup-menu button')].find(button => button.textContent.includes('新建星球'))?.click();
        }
        return !!document.getElementById('planetSettings');
      })()`);
      // A platform may restore the previous workspace with the welcome page
      // disabled; the menu path above still opens the same current dialog.
      if (!opened) {
        await js(`(() => { document.getElementById('new')?.click(); [...document.querySelectorAll('.popup-menu button')].find(button => button.textContent.includes('新建星球'))?.click(); })()`);
      }
      for (let i = 0; i < 80 && !(await js('!!document.getElementById("planetSettings")')); i++) await wait(100);
      assert.equal(await js('!!document.getElementById("planetSettings")'), true, 'planet settings dialog missing');
      await js('document.getElementById("planetSettingsApply").click()');
      for (let i = 0; i < 100 && !(await js('document.body.classList.contains("planet-overview")')); i++) await wait(100);
      assert.equal(await js('document.body.classList.contains("planet-overview")'), true, 'planet overview missing');
      await wait(700);
      assert.equal(await js('document.querySelector("#planetProjection").value'), 'globe');
      assert.equal(await js('document.querySelector(".scale").hidden'), true, 'low-zoom globe scale must be hidden');
      await screenshot('globe-scale-hidden-low-zoom.png');
      const globe = await js('document.querySelector(".planet-globe canvas").getBoundingClientRect().toJSON()');
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(globe.left + globe.width / 2), y: Math.round(globe.top + globe.height / 2) });
      await js(`(() => { const canvas = document.querySelector('.planet-globe canvas'); for (let i = 0; i < 14; i++) canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 })); })()`);
      await wait(450);
      assert.equal(await js('document.querySelector(".scale").hidden'), false, 'zoomed globe scale must be visible');
      await screenshot('globe-scale-visible-high-zoom.png');
      await selectPlanetProjection(js, 'last-map');
      for (let i = 0; i < 80 && !(await js('document.querySelector("#planetProjection").value !== "globe"')); i++) await wait(100);
      assert.equal(await js('document.querySelector(".scale").hidden'), false, 'projected view scale must be visible');
      await screenshot('mercator-scale-visible.png');
      console.log('GLOBE_SCALE_PASS', output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      await screenshot('failure.png').catch(() => {});
      console.error('GLOBE_SCALE_FAIL', error.stack || error, output);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
