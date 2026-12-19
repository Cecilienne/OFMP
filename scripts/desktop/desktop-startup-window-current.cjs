const { app } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');

const root = path.resolve(process.env.OFMP_TEST_APP_ROOT || path.resolve(__dirname, '../..'));
const output = path.join(os.tmpdir(), `ofmp-startup-window-${Date.now()}`);
const profile = path.join(output, 'profile');
app.setPath('userData', profile);

let finished = false;
const timer = setTimeout(() => {
  if (finished) return;
  console.error('STARTUP_WINDOW_TIMEOUT', output);
  app.exit(2);
}, 45000);

async function run() {
  await fs.mkdir(profile, { recursive: true });
  await fs.mkdir(output, { recursive: true });
  const { createProject } = await import(pathToFileURL(path.join(root, 'src/editor/model/model.js')).href);
  const projectPath = path.join(profile, 'startup.ofmp');
  await fs.writeFile(projectPath, JSON.stringify(createProject()));
  await fs.writeFile(
    path.join(profile, 'recent-files.json'),
    JSON.stringify({ seen: true, files: [{ path: projectPath, name: 'startup-test', time: Date.now() }] }),
  );

  app.on('browser-window-created', (_, win) => {
    const errors = [];
    const fullscreenEvents = [];
    const fullscreenMessages = [];
    const send = win.webContents.send.bind(win.webContents);
    win.webContents.send = (channel, ...args) => {
      if (channel === 'window-fullscreen') fullscreenMessages.push(args);
      return send(channel, ...args);
    };
    win.on('enter-full-screen', () => fullscreenEvents.push('enter'));
    win.on('leave-full-screen', () => fullscreenEvents.push('leave'));
    win.webContents.on('console-message', (_event, level, message, line, source) => {
      if (level >= 2) errors.push({ level, message, line, source });
    });
    win.webContents.once('did-finish-load', async () => {
      try {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const evaluate = (script) => win.webContents.executeJavaScript(script);
        const until = async (predicate, message) => {
          for (let attempt = 0; attempt < 100; attempt++) {
            if (await predicate()) return;
            await wait(50);
          }
          throw new Error(`Timed out: ${message}`);
        };
        await until(
          () => evaluate("!document.querySelector('.start-screen') && !!navigator.windowControlsOverlay && document.querySelectorAll('.menu-bar.titlebar-menu > button').length === 8 && document.querySelector('#layerList').children.length > 0"),
          'editor chrome and project initialization',
        );
        const startup = await evaluate(`(() => ({
          title: document.title,
          headerHeight: document.querySelector('body > header').getBoundingClientRect().height,
          logoWidth: document.querySelector('.brand img').getBoundingClientRect().width,
          layerGroups: document.querySelector('#layerList').children.length,
          inspectorTabs: [...document.querySelectorAll('#properties .property-tabs button')].map(button => button.dataset.tab),
          hiddenActions: [...document.querySelectorAll('body > div[hidden] > button')].every(button => button.getClientRects().length === 0),
          customWindowButtons: !!document.querySelector('.window-controls'),
          logoDraggable: document.querySelector('.brand > img').draggable,
          logoUserDrag: getComputedStyle(document.querySelector('.brand > img')).webkitUserDrag,
          titlebarOverlay: (() => { const o=navigator.windowControlsOverlay,r=o.getTitlebarAreaRect(); return {visible:o.visible,x:r.x,y:r.y,width:r.width,height:r.height}; })(),
          innerWidth: window.innerWidth,
          screenAvailWidth: window.screen.availWidth,
          radius: getComputedStyle(document.body).borderRadius,
          htmlRadius: getComputedStyle(document.documentElement).borderRadius,
          toolbar: (() => { const b=document.querySelector('.canvas-bar'),t=document.querySelector('#tools'),was=b.classList.contains('compact-icons'); b.classList.remove('compact-icons'); const uncompact={barClient:b.clientWidth,barScroll:b.scrollWidth,toolsClient:t.clientWidth,toolsScroll:t.scrollWidth}; if(was)b.classList.add('compact-icons'); return {compact:was,barClient:b.clientWidth,barScroll:b.scrollWidth,toolsClient:t.clientWidth,toolsScroll:t.scrollWidth,uncompact}; })(),
          workspace: (() => { const r=document.querySelector('.workspace').getBoundingClientRect(); return {width:r.width,height:r.height}; })(),
        }))()`);
        assert.equal(startup.headerHeight, 52, 'combined header stays compact');
        assert.equal(startup.logoWidth, 34, 'brand icon remains bounded');
        assert.ok(startup.layerGroups > 0, 'project layers initialized');
        assert.deepEqual(startup.inspectorTabs, ['road', 'properties', 'layer'], 'the default road layer exposes its inspector tabs');
        assert.equal(startup.hiddenActions, true, 'compatibility action buttons stay invisible');
        assert.equal(startup.customWindowButtons, false, 'caption buttons are supplied by the operating system');
        assert.equal(startup.logoDraggable, false, 'logo SVG cannot be dragged as an image');
        assert.equal(startup.logoUserDrag, 'none', 'Chromium image dragging is disabled for the logo');
        assert.equal(startup.titlebarOverlay.visible, true, 'native Windows caption controls are active');
        assert.ok(startup.titlebarOverlay.height >= 40 && startup.titlebarOverlay.width > 0, 'native titlebar area is present');
        assert.ok(startup.workspace.width > 0 && startup.workspace.height > 0, 'workspace has a usable size');
        assert.equal(startup.innerWidth, Math.min(1520, startup.screenAvailWidth), 'editor opens at the large-toolbar width when the display allows it');
        if (startup.screenAvailWidth >= 1520) assert.equal(startup.toolbar.compact, false, 'large toolbar icons are used when the display allows the startup width');
        assert.equal(startup.radius, '9px', 'frameless window content has rounded corners');
        assert.equal(startup.htmlRadius, '9px', 'rounded clipping is applied at the document edge');

        const layouts = [];
        await wait(500);
        for (const width of [1500, 900, 760, 500, 380, 360]) {
          win.setSize(width, 900);
          await until(
            () => evaluate(`Math.abs(window.innerWidth - ${width}) < 3`),
            `window reaches ${width}px before measuring controls`,
          );
          const layout = await evaluate(`(() => {
            const header=document.querySelector('body > header');
            const menu=document.querySelector('.menu-bar.titlebar-menu');
            const buttons=[...menu.querySelectorAll(':scope > button')];
            const widths=buttons.map(button=>button.getBoundingClientRect().width);
            const menuRect=menu.getBoundingClientRect();
            const nativeArea=window.navigator.windowControlsOverlay.getTitlebarAreaRect();
            return {
              width:header.getBoundingClientRect().width,
              menuButtonWidths:widths,
              menuRight:menuRect.right,
              nativeButtonsLeft:nativeArea.x + nativeArea.width,
              menuViewportWidth:menu.clientWidth,
              menuScrollWidth:menu.scrollWidth,
              menuOverflow:getComputedStyle(menu).overflowX,
              compactToolbar:document.querySelector('.canvas-bar').classList.contains('compact-icons'),
              toolsClient:document.querySelector('#tools').clientWidth,
              toolsScroll:document.querySelector('#tools').scrollWidth,
            };
          })()`);
          assert.equal(layout.menuButtonWidths.length, 8);
          assert.ok(Math.max(...layout.menuButtonWidths) - Math.min(...layout.menuButtonWidths) < 0.1, `menu buttons align at ${width}px`);
          assert.ok(layout.menuButtonWidths.every(value => value >= 28 && value <= 50), `menu button size stays bounded at ${width}px`);
          assert.ok(layout.menuRight <= layout.nativeButtonsLeft + 1, `menu and native window controls do not overlap at ${width}px`);
          assert.ok(layout.menuOverflow === 'auto' || layout.menuScrollWidth <= layout.menuViewportWidth + 1, `narrow menu stays horizontally accessible at ${width}px`);
          layouts.push({ width, ...layout });
        }

        win.maximize();
        await until(() => win.isMaximized(), 'native caption button maximize state is available');
        await until(() => evaluate("document.body.dataset.maximized === 'true' && getComputedStyle(document.body).borderRadius === '0px'"), 'maximized window uses square corners');
        const maximized = { native: win.isMaximized(), radius: await evaluate("getComputedStyle(document.body).borderRadius") };
        win.unmaximize();
        await until(() => !win.isMaximized(), 'native caption button restore state is available');
        await until(() => evaluate("document.body.dataset.maximized === 'false' && getComputedStyle(document.body).borderRadius === '9px'"), 'restored window returns to rounded corners');
        win.setFullScreen(true);
        await until(() => win.isFullScreen(), 'system fullscreen is available');
        await until(() => evaluate("document.body.dataset.fullscreen === 'true' && getComputedStyle(document.body).borderRadius === '0px'"), 'fullscreen uses square corners');
        const fullscreen = { native: win.isFullScreen(), radius: await evaluate("getComputedStyle(document.body).borderRadius") };
        win.setFullScreen(false);
        await until(() => !win.isFullScreen(), 'system fullscreen exits');
        await until(() => evaluate("document.body.dataset.fullscreen === 'false' && getComputedStyle(document.body).borderRadius === '9px'"), 'windowed state returns to rounded corners');

        assert.deepEqual(errors, [], 'startup has no renderer console errors');
        const result = { startup, layouts, maximized, fullscreen, errors, output };
        await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
        await fs.writeFile(path.join(output, 'startup.png'), (await win.webContents.capturePage()).toPNG());
        console.log('STARTUP_WINDOW_PASS', JSON.stringify(result));
        finished = true;
        clearTimeout(timer);
        app.exit(0);
      } catch (error) {
        console.error('STARTUP_WINDOW_FAIL', error.stack || error, JSON.stringify({ errors, output }));
        finished = true;
        clearTimeout(timer);
        app.exit(1);
      }
    });
  });
  require(path.join(root, 'electron/main.cjs'));
}

run().catch((error) => {
  console.error('STARTUP_WINDOW_FAIL', error.stack || error, output);
  finished = true;
  clearTimeout(timer);
  app.exit(1);
});
