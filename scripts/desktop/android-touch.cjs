// Drive actual touch input in the Android WebView through its DevTools socket.
// Run with Node 22+ or Electron's Node runtime against the debug APK.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const sdk = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME ||
  path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
const adb = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const adbTarget = process.env.OFMP_ANDROID_SERIAL ? ['-s', process.env.OFMP_ANDROID_SERIAL] : [];
const command = (...args) => execFileSync(adb, [...adbTarget, ...args], { encoding: 'utf8' }).trim();
let seed = Number(process.env.OFMP_TOUCH_SEED || 18291);
const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32);
const jitter = ({ x, y }, radius = 6) => ({
  x: x + (random() * 2 - 1) * radius, y: y + (random() * 2 - 1) * radius,
});
const capture = (name) => {
  const directory = process.env.OFMP_ANDROID_SCREENSHOTS;
  if (directory) writeFileSync(path.join(directory, name + '.png'),
    execFileSync(adb, [...adbTarget, 'exec-out', 'screencap', '-p'], { maxBuffer: 16 * 1024 * 1024 }));
};

async function main() {
  let pid;
  for (let attempt = 0; attempt < 24 && !pid; attempt++) {
    try { pid = command('shell', 'pidof', 'org.ofmp.editor'); }
    catch { await wait(250); }
  }
  assert.ok(pid, 'Android editor process started');
  const port = command('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid);
  let socket;
  try {
    let editorPage;
    for (let attempt = 0; attempt < 100 && !editorPage; attempt++) {
      try {
        const response = await fetch('http://127.0.0.1:' + port + '/json/list');
        editorPage = (await response.json()).find(page => new URL(page.url).pathname === '/index.html');
      } catch { /* WebView advertises its debug socket as it finishes starting. */ }
      if (!editorPage) await wait(250);
    }
    assert.ok(editorPage, 'Android editor WebView started');
    socket = new WebSocket(editorPage.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let id = 0;
    const pending = new Map();
    socket.addEventListener('close', () => {
      for (const request of pending.values()) request.reject(Error('Android WebView disconnected'));
      pending.clear();
    });
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data), request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
      return reply.result.value;
    };
    const touch = (type, points) => send('Input.dispatchTouchEvent', {
      type, touchPoints: points.map((point, id) => ({ ...point, id, radiusX: 5, radiusY: 5, force: 0.55 })),
    });
    const tap = async (point) => {
      await touch('touchStart', [jitter(point)]);
      await wait(35);
      await touch('touchEnd', []);
      await wait(75);
    };
    const drag = async (points, intermediate) => {
      await touch('touchStart', [jitter(points[0])]);
      for (const point of points.slice(1)) {
        await wait(35);
        await touch('touchMove', [jitter(point, 3)]);
      }
      if (intermediate) await intermediate();
      await touch('touchEnd', []);
      await wait(95);
    };
    const button = (selector) => evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el || el.disabled || !el.getClientRects().length) throw Error('Unavailable ' + ${JSON.stringify(selector)});
      el.scrollIntoView({block:'nearest', inline:'nearest'});
      const b = el.getBoundingClientRect(); return { x: b.x + b.width/2, y: b.y + b.height/2 };
    })()`);
    const click = async (selector) => {
      const target = await button(selector);
      await tap(target);
      await wait(235);
    };
    const world = (x, y) => evaluate(`(() => {
      const p = new DOMPoint(${x}, ${y}).matrixTransform(document.querySelector('#map').getScreenCTM());
      return {x:p.x, y:p.y};
    })()`);
    const state = () => evaluate('__ofmpInputDebug()');
    const until = async (expression, label, attempts = 35) => {
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (await evaluate(expression)) return;
        await wait(200);
      }
      throw Error('Timed out: ' + label);
    };
    await until("typeof window.__ofmpLoadProjectForTest === 'function'", 'editor initialization', 300);
    const clickNative = async (attribute, value) => {
      let xml;
      for (let attempt = 0; attempt < 4; attempt++) {
        await wait(280);
        try {
          command('shell', 'uiautomator', 'dump', '/sdcard/ofmp-test-window.xml');
          xml = command('shell', 'cat', '/sdcard/ofmp-test-window.xml');
          const node = xml.match(/<node\b[^>]*>/g)?.find(tag => tag.includes(`${attribute}="${value}"`));
          const bounds = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number);
          if (bounds && bounds[2] > bounds[0] && bounds[3] > bounds[1]) {
            command('shell', 'input', 'tap', String((bounds[0] + bounds[2]) >> 1), String((bounds[1] + bounds[3]) >> 1));
            await wait(350);
            return;
          }
        } catch (error) {
          if (attempt === 3) throw error;
        }
      }
      throw Error('Android control unavailable: ' + value + '\n' + xml?.slice(-4500));
    };
    const downloaded = suffix => command('shell', 'ls', '-1', '/sdcard/Download').split(/\r?\n/)
      .find(name => name.startsWith(suffix[0]) && name.endsWith(suffix[1]));
    const load = (roads = false) => evaluate(`(async () => {
      const {createProject, addFeature} = await import('./src/editor/model/model.js');
      const p = createProject(); p.extent = {width: 1000, height: 500}; p.extensions.display.lodEnabled = false;
      p.defaults.street = {smartRoadEnabled:false};
      if (${roads}) for (const y of [205, 305]) addFeature(p, 'street', [{x:220,y},{x:780,y}]);
      window.__androidFixture = p;
      await __ofmpLoadProjectForTest(p);
      return p.features.map(f=>f.id);
    })()`);
    if (process.env.OFMP_ANDROID_RELEASE_UI === '1') {
      await until("!!document.querySelector('#androidHomeSettings')", 'home controls', 240);
      capture('home');
      await click('#androidHomeSettings');
      await until("document.querySelector('#projectSettings[open]')", 'home settings');
      capture('home-settings');
      await click('#projectSettings .dialog-close');
      await click('#androidHomeAbout');
      await until("document.querySelector('#ofmpAbout[open] details')", 'about and packaged MIT text');
      capture('about');
      await click('#ofmpAboutClose');
      await load(true);
      const mapSettings = async action => {
        await click('#androidProjectSettings');
        await click('#projectSettings .form-tabs button:nth-child(2)');
        await click('#mobileCommand-' + action);
      };
      await mapSettings('history');
      assert.deepEqual(await evaluate("[...document.querySelectorAll('#advancedPanel [data-advanced-tab]')].map(b=>b.dataset.advancedTab)"), ['history','snapshots','nameLibrary']);
      capture('history');
      await click('#closeAdvanced');
      await mapSettings('check');
      assert.equal(await evaluate("document.querySelector('#advancedPanel').hasAttribute('data-mobile-check')"), true);
      assert.equal(await evaluate("!!document.querySelector('#advancedPanel .advanced-tabs')"), false);
      await click('#closeAdvanced');
      await click('#androidLayers');
      const roads = await evaluate("[...document.querySelectorAll('.android-layer-categories button')].find(b=>/^(道路|Roads)$/.test(b.textContent)).dataset.layerColumn");
      await click('[data-layer-column="' + roads + '"]');
      await click('#androidLayers');
      await until("!document.querySelector('.workspace').classList.contains('android-left-open')", 'sidebar closed');
      await wait(300);
      const handle = await button('#androidLayers');
      await touch('touchStart', [handle]);
      await until("document.querySelector('.workspace').classList.contains('android-left-open')", 'hold opens sidebar');
      await wait(320);
      const edge = await evaluate("(()=>{const r=document.getElementById('layerList').getBoundingClientRect();return {x:r.left+r.width*0.3, y:r.bottom-8}})()");
      await touch('touchMove', [edge]);
      await until("document.getElementById('layerList').scrollTop > 40", 'layer list scrolls while holding at the bottom', 55);
      await touch('touchCancel', []);
      await click('#androidLayers');
      await mapSettings('measure');
      if (await evaluate("!!document.querySelector('#projectSettings[open]')")) await click('#projectSettings .dialog-close');
      const vertices = () => evaluate("document.querySelectorAll('#overlay [data-measurement] circle').length");
      const a = await world(180, 150), b = await world(260, 210), c = await world(340, 270);
      await tap(a);
      assert.equal(await vertices(), 1);
      await drag([a, b, c]);
      assert.equal(await vertices(), 2);
      await touch('touchStart', [b]);
      await touch('touchCancel', []);
      assert.equal(await vertices(), 2);
      capture('measure');
      console.log('ANDROID_RELEASE_UI_PASS');
      return;
    }
    if (process.env.OFMP_ANDROID_TOOLS === '1') {
      const orientation = await evaluate("innerWidth > innerHeight ? 'landscape' : 'portrait'");
      const shot = async name => {
        const directory = process.env.OFMP_ANDROID_SCREENSHOTS;
        if (!directory) return;
        await wait(190);
        const image = await send('Page.captureScreenshot', { format:'png' });
        writeFileSync(path.join(directory, orientation + '-' + name + '.png'), Buffer.from(image.data,'base64'));
      };
      await until("document.querySelector('.android-home-library')?.childElementCount && !document.querySelector('.android-startup')",
        'startup hands over to the project library');
      assert.equal(await evaluate("!!document.querySelector('.welcome-slides')"), false);
      await load(true);
      await click('#androidProjectSettings');
      assert.equal(await evaluate("document.querySelector('[data-page=files] #mobileCommand-open svg') != null"), true);
      assert.equal(await evaluate("['save','duplicateProject','import','exportProject','export','exportTerrain'].every(id=>!!document.getElementById('mobileCommand-'+id)) && !document.getElementById('mobileCommand-saveAs')"), true);
      await shot('file-settings');
      await click('#projectSettings .form-tabs button:nth-child(2)');
      assert.equal(await evaluate("document.querySelector('#mobileCommand-grid').hasAttribute('aria-pressed')"), true);
      await shot('map-settings');
      const selectionTab = await evaluate("[...document.querySelectorAll('#projectSettings .form-tabs button')].findIndex(b=>/选择与吸附|Selection and snapping/.test(b.textContent))");
      assert.ok(selectionTab >= 0);
      await click(`#projectSettings .form-tabs button:nth-child(${selectionTab+1})`);
      assert.equal(await evaluate("!!document.querySelector('#setting-snapRadius').closest('.android-settings-card')"), true);
      await shot('snap-settings');
      await click('#projectSettings .dialog-close');
      await click('#androidLayers');
      const drawerWidth = (selector, expected) => evaluate(`(() => {
        const drawer = document.querySelector(${JSON.stringify(selector)});
        return Math.abs(drawer.getBoundingClientRect().width - (${expected})) <= 1;
      })()`);
      assert.equal(await drawerWidth('.layers', 'Math.min(350, innerWidth * .78)'), true);
      const roadCategory = await evaluate(`[...document.querySelectorAll('.android-layer-categories button')].find(b=>/^(道路|Roads)$/.test(b.textContent))?.dataset.layerColumn`);
      await click(`[data-layer-column="${roadCategory}"]`);
      assert.equal(await evaluate(`(() => {
        const visible = document.querySelectorAll('#layerList .layer-section:not([hidden])');
        const buttons = [...document.querySelectorAll('.android-layer-categories button')];
        const search = document.getElementById('layerSearch').getBoundingClientRect();
        const list = document.getElementById('layerList').getBoundingClientRect();
        return visible.length === 1 && visible[0].querySelectorAll('[data-category]').length > 10 &&
          !!visible[0].querySelector('[data-category=street]') &&
          search.bottom < list.top && list.height > 80 &&
          buttons[0].offsetLeft === buttons[1].offsetLeft && buttons[0].offsetTop < buttons[1].offsetTop &&
          !document.querySelector('#layerList [data-action=favorite], #layerList [data-expand]');
      })()`), true);
      await shot('glass-layers');
      await tap(await evaluate("({x:innerWidth-18,y:innerHeight*.4})"));
      await until("!document.querySelector('.workspace').classList.contains('android-left-open')", 'map tap closes layer panel');
      await wait(220);
      const roadPoint = await world(520, 205);
      await tap(roadPoint);
      await until("__ofmpInputDebug().selected.length === 1", 'road selected');
      await wait(220);
      assert.equal(await evaluate("document.querySelector('.workspace').classList.contains('android-right-open')"), false);
      await click('#androidInspector');
      await until("document.querySelector('.workspace').classList.contains('android-right-open')", 'inspector opens');
      assert.equal(await drawerWidth('.inspector', orientation === 'portrait'
        ? 'innerWidth * 4 / 9' : 'Math.min(innerHeight * .86, innerWidth * .48)'), true);
      assert.equal(await evaluate(`(() => {
        const tabs = document.querySelector('.inspector .property-tabs');
        const drawer = tabs.closest('.inspector').getBoundingClientRect();
        const canvas = document.getElementById('viewport').getBoundingClientRect();
        return tabs.scrollWidth === tabs.clientWidth && getComputedStyle(tabs.querySelector('button.active')).backgroundColor !== 'rgba(0, 0, 0, 0)' &&
          Math.abs(canvas.top - drawer.top) < 1 && Math.abs(canvas.bottom - drawer.bottom) < 3 &&
          ['.android-map-actions', '.android-selection-bar'].every(selector=>document.querySelector(selector).getBoundingClientRect().right <= drawer.left);
      })()`), true);
      await shot('glass-inspector');
      await click('#androidInspector');
      await until("!document.querySelector('.workspace').classList.contains('android-right-open')", 'inspector closes');
      await click('#androidInsert');
      const initialNodes = (await state()).featureNodes[0].nodes;
      const insertAtPoint = await world(475, 245);
      await drag([await world(445, 250), insertAtPoint], async () => {
        assert.equal((await state()).featureNodes[0].nodes, initialNodes);
        await shot('insert-preview');
      });
      await until(`__ofmpInputDebug().featureNodes[0].nodes === ${initialNodes + 1}`, 'insert a projected node on release');
      await click('#androidNodeMore');
      assert.equal(await evaluate("document.querySelectorAll('.popup-menu button > svg').length"), 2);
      await click('.popup-menu button:first-child');
      await until("!!document.querySelector('.android-tool-options:not([hidden]) #simplifyDialog')", 'simplify floating toolbar');
      assert.equal(await evaluate(`(() => {
        const dock = document.querySelector('.android-tool-options');
        const label = dock.querySelector('.deviation-slider');
        return dock.offsetHeight <= 54 && !!label.querySelector('output').textContent &&
          dock.querySelector('#androidToolSettings').hidden &&
          getComputedStyle(document.querySelector('.android-selection-bar')).visibility === 'hidden' &&
          !dock.querySelector('#simplifyTolerance').getClientRects().length &&
          !dock.querySelector('h3').getClientRects().length;
      })()`), true);
      const beforeSlider = await evaluate("document.querySelector('#simplifyDialog .android-slider-value').value");
      const slider = await button('#simplifyDialog .deviation-slider input');
      await tap(slider);
      await until(`document.querySelector('#simplifyDialog .android-slider-value').value !== ${JSON.stringify(beforeSlider)}`, 'slider updates its numeric readout');
      await shot('simplify-toolbar');
      await click('#simplifyDialog .button-row button[type=button]');
      await click('#engineeringTool');
      await until("!document.querySelector('#engineeringOptions').hidden", 'engineering toolbar opened');
      assert.equal(await evaluate(`(() => {
        const bar=document.getElementById('engineeringOptions');
        const guides = [...bar.querySelectorAll('.android-engineering-guides button')];
        const actions = [...bar.querySelectorAll('.engineering-actions button[data-engineering-guide]')];
        return bar.parentElement.id === 'viewport' && !bar.querySelector('#engineeringCancel').offsetWidth &&
          guides.length === 5 && actions.length === 3 && [...guides, ...actions].every(b=>!!b.querySelector('svg') && !!b.getAttribute('aria-label')) &&
          !!bar.querySelector('#androidToolSettings') && document.querySelector('.android-tool-options').hidden &&
          bar.offsetHeight <= 54 && bar.scrollWidth <= bar.clientWidth;
      })()`), true);
      await shot('engineering');
      await click('[data-engineering-guide=circle]');
      await click('#engineeringCircleMode');
      await until("!!document.querySelector('#androidOptionPicker[open]')", 'custom circle mode picker');
      await shot('option-picker');
      await click('#androidOptionPicker button[role=option]:last-child');
      assert.equal(await evaluate("document.querySelector('#engineeringCircleMode').value"), 'three-point');
      let firstGuideMidpoint;
      const selectedGuide = () => evaluate("document.querySelector('[data-engineering-handle]')?.dataset.engineeringHandle.split(':')[0]");
      let previousGuide;
      for (const y of [95, 165]) {
        await click('[data-engineering-guide=line]');
        assert.equal(await evaluate("document.querySelector('#engineeringOptions [data-engineering-guide].active')?.dataset.engineeringGuide"), 'line', 'reference drawing mode');
        await tap(await world(280, y));
        await drag([await world(695, y + 18), await world(725, y)]);
        const guide = await selectedGuide();
        assert.ok(guide && guide !== previousGuide, 'created and selected reference at y=' + y + ' ' +
          await evaluate("document.querySelector('[data-engineering-overlay]')?.innerHTML.slice(0, 1600)"));
        previousGuide = guide;
        if (y === 95) firstGuideMidpoint = await evaluate(`(() => {
          const handles = [...document.querySelectorAll('[data-engineering-handle]')];
          return {x: handles.reduce((sum,h)=>sum + +h.getAttribute('cx'),0) / handles.length,
            y: handles.reduce((sum,h)=>sum + +h.getAttribute('cy'),0) / handles.length };
        })()`);
      }
      await click('#androidAddSelection');
      await tap(await world(firstGuideMidpoint.x, firstGuideMidpoint.y));
      await shot('reference-selection');
      const guideIds = await evaluate(`[...new Set([...document.querySelectorAll('[data-engineering-handle]')]
        .map(el=>el.dataset.engineeringHandle.split(':')[0]))]`);
      assert.equal(guideIds.length, 2, 'additive selection keeps both engineering references');
      await click('#androidAddSelection');
      await click('[data-engineering-guide=quick]');
      const quickBar = await evaluate(`(() => {
        const bar = document.querySelector('.android-quick-actions:not([hidden])');
        return { modesHidden: bar?.querySelector('.android-drawing-modes').hidden,
          buttons:bar?.querySelectorAll('.android-drawing-actions > button:not([hidden])').length,
          inside:bar?.parentElement.id === 'androidEngineeringExtra',
          singleDock:document.querySelector('.android-tool-options').hidden,
          above:bar?.getBoundingClientRect().bottom < document.querySelector('.android-engineering-guides').getBoundingClientRect().top,
          automatic:document.getElementById('engineeringQuickAutoPath')?.checked,
          transitionInSettings:!!document.querySelector('.android-tool-settings #engineeringQuickTransitionControl') };
      })()`);
      assert.deepEqual(quickBar, {modesHidden:true,buttons:4,inside:true,singleDock:true,above:true,automatic:true,transitionInSettings:true});
      await shot('quick-drawing');
      const beforeQuick = (await state()).featureCount;
      await tap(await world(320, 45));
      await tap(await world(650, 52));
      await click('#androidFinish');
      await until(`__ofmpInputDebug().featureCount > ${beforeQuick}`, 'quick drawing generates a path by default ' +
        await evaluate("document.getElementById('engineeringStatus').textContent + ' / ' + document.getElementById('toast').textContent"));
      await click('#engineeringTool');
      await click('[data-tool=draw]');
      if (await evaluate("document.getElementById('snap').checked")) await click('#snapToolbar');
      await tap(await world(300,230));
      await until("__ofmpInputDebug().draftCount === 1", 'first point of ordinary drawing');
      await click('#androidDirection');
      assert.equal(await evaluate("document.querySelector('#androidDirection[aria-pressed=true]') !== null && !document.getElementById('androidSnapOff')"), true);
      await tap(await world(650,238));
      await shot('drawing');
      await click('#androidFinish');
      const points = (await state()).featureNodes.at(-1).points;
      assert.ok(Math.abs(points[0].y - points.at(-1).y) < 0.01, 'direction lock makes the new path horizontal');
      await click('[data-tool=draw]');
      if ((await state()).tool !== 'select') await click('[data-tool=draw]');
      for (const [group, tool] of [['road', '[data-road-tool=road-roundabout]'], ['rail', '#turnoutRailwayTool']]) {
        const trigger = await button('#androidGroup-' + group);
        await touch('touchStart', [jitter(trigger)]);
        await touch('touchMove', [{ x:trigger.x, y:trigger.y - 17 }]);
        await until(`!document.getElementById('androidToolSheet-${group}').hidden`, group + ' swipe opens menu');
        assert.equal(await evaluate("getComputedStyle(document.querySelector('.android-selection-bar')).pointerEvents"), 'none');
        await shot(group + '-sheet');
        const action = await button(tool);
        await touch('touchMove', [jitter(action,3)]);
        await touch('touchEnd', []);
        await until(`document.getElementById('androidToolSheet-${group}').hidden`, group + ' swipe closes after choosing');
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(tool)}).classList.contains('active')`), true);
        assert.equal(await evaluate("document.querySelector('.android-tool-options').offsetHeight <= 54"), true);
        await shot(group + '-toolbar');
      }
      assert.equal(await evaluate(`(() => {
        const dock = document.querySelector('.android-tool-options:not([hidden])');
        return !document.querySelector('#properties [data-tab=railway]') &&
          ['#turnoutLock', '#turnoutUnlock'].every(id => !!dock.querySelector(id + ' svg')?.getClientRects().length) &&
          dock.offsetHeight <= 54 && dock.scrollWidth <= dock.clientWidth + 1;
      })()`), true);
      await click('#fillTool');
      await until("!!document.querySelector('.android-tool-options:not([hidden]) [data-fill-type=land] svg')", 'fill floating toolbar');
      assert.equal(await evaluate("document.querySelector('.android-tool-options').offsetHeight <= 54 && !document.querySelector('#properties [data-tab=fill]')"), true);
      assert.equal(await evaluate(`(() => {
        const dock = document.querySelector('.android-tool-options');
        const select = [...dock.querySelectorAll('select')].find(control => control.getClientRects().length);
        return select?.offsetWidth >= 53 && dock.scrollWidth <= dock.clientWidth + 1;
      })()`), true);
      await click('[data-fill-type=building]');
      await until("!!document.querySelector('.android-tool-options [data-fill-type=building][aria-selected=true]')", 'building toolbar');
      assert.equal(await evaluate(`(() => {
        const dock = document.querySelector('.android-tool-options');
        const rows = Array.from(dock.querySelectorAll('button,select')).filter(el => el.offsetWidth)
          .map(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; });
        return dock.offsetHeight <= 54 && dock.scrollWidth <= dock.clientWidth + 1 &&
          Math.max(...rows) - Math.min(...rows) < 3;
      })()`), true);
      await shot('fill-toolbar');
      await click('#fillTool');
      await click('#androidProjectSettings');
      await click('#projectSettings .form-tabs button:nth-child(2)');
      await click('#mobileCommand-snapshots');
      await until("!document.getElementById('advancedPanel').hidden", 'mobile snapshot sheet opens');
      await click('#createSnapshot');
      await click('#snapshotNameDialogApply');
      await until("!!document.querySelector('#advancedPanel [data-restore-snapshot]')", 'snapshot saved on Android');
      await shot('snapshots');
      await click('#closeAdvanced');
      await click('#androidHomeBack');
      await until("!!document.querySelector('#androidExitDialog[open]')", 'return-home dialog');
      await shot('return-home');
      await click('#androidExitDialog button[autofocus]');
      await until("!document.querySelector('#androidExitDialog') && document.querySelector('.android-home').hidden", 'keep editing');
      await click('#androidHomeBack');
      await click('#androidExitDialog .primary');
      await until("!document.querySelector('.android-home').hidden && document.querySelector('.android-home-library article img')?.naturalWidth === 192", 'save and return home');
      for (const [action, id] of [[0, 'newMapSettings'], [1, 'planetSettings']]) {
        await click('#androidHomeAction' + action);
        await until(`!!document.querySelector('#${id}[open]')`, id + ' opens as a mobile sheet');
        await shot(id);
        await click('#' + id + ' .dialog-close');
      }
      await shot('home');
      const project = await evaluate("document.querySelector('.android-home-library article').dataset.projectId");
      const remove = '[id="androidDelete-' + project + '"]';
      await click(remove);
      await shot('delete-project');
      await click('#androidDeleteProject [value=cancel]');
      assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(remove)})`), true);
      await click(remove);
      await click('#androidDeleteProject [value=delete]');
      await until(`!document.querySelector(${JSON.stringify(remove)})`, 'project removed from library');
      assert.equal(await evaluate(`new Promise((resolve,reject) => {
        const request = indexedDB.open('ofmp-project-library');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(['catalog','documents']);
          const records = ['catalog','documents'].map(name => tx.objectStore(name).get(${JSON.stringify(project)}));
          tx.oncomplete = () => { db.close(); resolve(records.every(record => record.result === undefined)); };
        };
      })`), true);
      console.log(JSON.stringify({ orientation, settingsCards:true, sidebarDismissal:true, engineeringAdditive:true,
        optionPicker:true, direction:true, insertionPreview:true, quickAutoPath:true, roadSwipe:true, railSwipe:true, saveAndReturn:true }));
      return;
    }
    if (process.env.OFMP_ANDROID_IMPORT_AUDIT) {
      const files = process.env.OFMP_ANDROID_IMPORT_AUDIT.split(',');
      const ids = [];
      for (const filename of files) {
        await until("!document.querySelector('.android-home').hidden", 'home before import');
        await click('#androidHomeAction2');
        try { await clickNative('text', filename); }
        catch {
          await clickNative('content-desc', 'Show roots');
          await clickNative('text', 'Downloads');
          if (process.env.OFMP_ANDROID_IMPORT_FOLDER) await clickNative('text', process.env.OFMP_ANDROID_IMPORT_FOLDER);
          await clickNative('text', filename);
        }
        await until("document.querySelector('.android-home').hidden", 'imported ' + filename, 175);
        await click('#androidHomeBack');
        await click('#androidExitDialog .primary');
        await until("!document.querySelector('.android-home').hidden", 'saved imported project');
        await until(`document.querySelector('.android-home-library article img')?.naturalWidth === 192 &&
          !${JSON.stringify(ids)}.includes(document.querySelector('.android-home-library article')?.dataset.projectId)`,
          'new archive thumbnail for ' + filename);
        ids.push(await evaluate("document.querySelector('.android-home-library article').dataset.projectId"));
      }
      const results = await evaluate(`(async () => {
        const images = [...document.querySelectorAll('.android-home-library article')]
          .filter(row => ${JSON.stringify(ids)}.includes(row.dataset.projectId));
        return Promise.all(images.map(async row => {
          const img = row.querySelector('img');
          await img.decode();
          const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
          const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
          const pixels = ctx.getImageData(0,0,c.width,c.height).data;
          let colored = 0;
          for (let i=0; i<pixels.length; i+=4)
            if ([0,1,2].some(channel => Math.abs(pixels[i+channel] - pixels[channel]) > 18)) colored++;
          return { name:row.querySelector('input').value, colored, width:c.width, height:c.height, src:img.src };
        }));
      })()`);
      assert.equal(results.length, files.length);
      assert.equal(new Set(results.map(result => result.src)).size, files.length);
      assert.ok(results.every(result => result.width === 192 && result.height === 120 && result.colored > 30));
      capture('home-with-imported-projects');
      console.log(JSON.stringify(results.map(({src, ...result}) => result)));
      return;
    }
    if (process.env.OFMP_ANDROID_VISUAL_AUDIT === '1') {
      const orientation = await evaluate("innerWidth > innerHeight ? 'landscape' : 'portrait'");
      await until("!document.querySelector('.android-home').hidden", 'home');
      await wait(300);
      capture(orientation + '-home');
      await load(true);
      const center = await button('#viewport');
      await until("!document.querySelector('#toast.show')", 'project notification dismissed');
      await click('#androidLayers');
      assert.equal(await evaluate("document.querySelector('#androidLayers').getAttribute('aria-expanded')"), 'true');
      assert.equal(await evaluate(`(() => {
        const section = [...document.querySelectorAll('#layerList .layer-section')].find(s => s.querySelector('.layer'));
        return ['visible','lock','view','opacity'].every(action => {
          const buttons = [...section.querySelectorAll('button[data-action='+action+']')];
          return buttons.length >= 2 && buttons.every(button => button.offsetWidth > 0 &&
            Math.abs(button.getBoundingClientRect().left - buttons[0].getBoundingClientRect().left) <= 1);
        }) && !document.querySelector('[data-android-layer-actions]');
      })()`), true, 'layer action columns are visible and aligned');
      capture(orientation + '-left');
      await click('#androidLayers');
      await tap(await world(430, 205));
      await click('#androidInspector');
      await until("document.querySelector('#androidInspector').getAttribute('aria-expanded') === 'true'", 'object inspector');
      assert.equal(await evaluate("document.activeElement?.closest('.inspector input, .inspector select') != null"),
        false, 'opening the inspector does not focus a field below the tap');
      capture(orientation + '-right');
      await click('#androidInspector');
      await click('#androidProjectSettings');
      await until("!!document.querySelector('#projectSettings[open]')", 'project settings');
      const settingsTab = await evaluate("[...document.querySelectorAll('#projectSettings .form-tabs button')].findIndex(b=>/选择与吸附|Selection and snapping/.test(b.textContent))");
      assert.ok(settingsTab >= 0);
      await click(`#projectSettings .form-tabs button:nth-child(${settingsTab + 1})`);
      capture(orientation + '-settings');
      await click('#projectSettings .dialog-close');
      await until("!document.querySelector('dialog[open]') && !document.querySelector('.workspace.android-right-open')",
        'map ready for wheel input');
      await wait(350);
      const matrixScale = () => evaluate("document.querySelector('#map').getScreenCTM().a");
      const before = await matrixScale(), density = await evaluate('devicePixelRatio');
      await evaluate(`window.__auditWheel = []; window.addEventListener('wheel', event => {
        window.__auditWheel.push({delta: event.deltaY, x:event.clientX, y:event.clientY,
          target:event.target.tagName + '.' + event.target.className + '#' + event.target.id,
          inViewport: !!event.target.closest('#map, [data-ofmp-globe-canvas]')});
      }, {capture: true});`);
      const wheel = value => command('shell','input','mouse','scroll',
        String(Math.round(center.x * density)), String(Math.round(center.y * density)), '--axis', 'VSCROLL,' + value);
      wheel(2);
      await wait(350);
      const zoomIn = await matrixScale();
      assert.ok(zoomIn > before, 'Android mouse wheel zooms in: ' +
        JSON.stringify({before, zoomIn, events: await evaluate('window.__auditWheel')}));
      wheel(-2);
      await wait(350);
      const zoomOut = await matrixScale();
      assert.ok(zoomOut < zoomIn, 'Android mouse wheel zooms out');
      console.log(JSON.stringify({orientation, before, zoomIn, zoomOut, home: true, left: true, right: true, settings: true}));
      return;
    }
    const chooseTool = async (group, selector) => {
      await click('#androidGroup-' + group);
      await click(selector);
    };
    const selectLayer = async (query, selector) => {
      if (await evaluate("document.querySelector('#androidLayers').getAttribute('aria-expanded') === 'false'"))
        await click('#androidLayers');
      await click('#layerSearch');
      await evaluate("document.querySelector('#layerSearch').select()");
      await send('Input.insertText', { text: query });
      await wait(350);
      await click(selector);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector)}).closest('[data-category]').classList.contains('current')`), true,
        'search result becomes the drawing layer even if the keyboard is open: ' + selector);
      await wait(350);
      await click('#androidLayers');
    };
    if (process.env.OFMP_ANDROID_LAYOUT === '1') {
      const orientation = await evaluate("innerWidth > innerHeight ? 'landscape' : 'portrait'");
      const withinScreen = selector => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].every(el => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= innerWidth + 1 &&
          r.top >= -1 && r.bottom <= innerHeight + 1;
      })`);
      await until("!document.querySelector('.android-home').hidden", 'home');
      assert.equal(await withinScreen('.android-home-actions button'), true);
      capture(orientation + '-home');
      await click('#androidHomeAction0');
      await until("!!document.querySelector('#newMapSettings[open]')", 'new map form');
      await click('#newMapSettingsApply');
      await until("document.querySelector('.android-home').hidden", 'created map');
      const ids = await load(true);
      assert.equal(await evaluate("document.querySelector('.android-parked-tools').getClientRects().length"), 0,
        'legacy desktop toolbar consumes no space');
      assert.equal(await evaluate(`(() => {
        const toast = document.getElementById('toast').getBoundingClientRect();
        const viewport = document.getElementById('viewport').getBoundingClientRect();
        return toast.top >= viewport.top && toast.top < viewport.top + viewport.height / 3;
      })()`), true, 'project notifications appear near the top');
      assert.equal(await withinScreen('.android-primary-tools button, .android-map-actions button:not([hidden]), #androidHomeBack'), true);
      assert.equal(await evaluate("document.querySelector('.canvas-bar').getBoundingClientRect().top >= document.querySelector('#viewport').getBoundingClientRect().bottom - 1"), true);
      capture(orientation + '-editor');
      const mapAnchor = await world(500, 245);
      await click('#androidLayers');
      assert.deepEqual(await world(500, 245), mapAnchor, 'opening a sidebar does not move the map');
      await click('#androidLayers');
      await click('#androidGroup-road');
      assert.equal(await evaluate("document.querySelectorAll('#androidToolSheet-road button').length"), 3);
      assert.equal(await withinScreen('#androidToolSheet-road button'), true);
      await click('#androidGroup-rail');
      assert.equal(await evaluate("document.querySelectorAll('#androidToolSheet-rail button').length"), 3);
      await click('#androidGroup-rail');
      await tap(await world(420, 205));
      await until(`__ofmpSelectionSummary().selected.includes(${JSON.stringify(ids[0])})`, 'selected road');
      assert.equal(await evaluate("document.getElementById('androidJoin').disabled"), true);
      assert.equal(await withinScreen('.android-selection-bar > div:not([hidden]) button'), true);
      await click('#androidInsert');
      await tap(await world(420, 205));
      await until('__ofmpSelectionSummary().nodes === 1', 'insert selected node');
      await click('#androidNodeDelete');
      await click('#androidAddSelection');
      await tap(await world(450, 305));
      assert.equal(await evaluate('__ofmpSelectionSummary().selected.length'), 2);
      await click('[data-tool=draw]');
      assert.equal(await evaluate("document.querySelectorAll('[data-mobile-endpoint]').length"), 4);
      const meterPerPixel = await evaluate("1 / document.querySelector('#map').getScreenCTM().a");
      if (meterPerPixel < 8) {
        await tap(await world(220, 205));
        assert.equal(await evaluate("__ofmpInputDebug().draftCount"), 1);
        await click('[data-tool=draw]');
      }
      await click('#androidProjectSettings');
      const settingsTab = await evaluate("[...document.querySelectorAll('#projectSettings .form-tabs button')].findIndex(button => /选择与吸附|Selection and snapping/.test(button.textContent))");
      assert.ok(settingsTab >= 0);
      await click(`#projectSettings .form-tabs button:nth-child(${settingsTab + 1})`);
      assert.equal(await withinScreen('#projectSettings'), true);
      assert.equal(await evaluate("!!document.querySelector('#setting-snapRadius')"), true);
      capture(orientation + '-settings');
      await click('#projectSettings .dialog-close');
      const empty = await world(490, 255);
      await touch('touchStart', [jitter(empty)]);
      await wait(650);
      await touch('touchEnd', []);
      assert.equal(await evaluate("document.querySelectorAll('.popup-menu button').length"), 2);
      await click('#androidHomeBack');
      await until("!!document.querySelector('#androidExitDialog[open]')", 'save prompt');
      await click('#androidExitDialog .primary');
      await until("!document.querySelector('.android-home').hidden && document.querySelectorAll('.android-home-library article').length >= 2", 'saved projects');
      const row = '.android-home-library article:first-child';
      assert.equal(await evaluate(`!!document.querySelector('${row} img')`), true);
      const original = await evaluate(`document.querySelector('${row} input').value`);
      await click(row + ' button[id^=androidDuplicate]');
      await until(`document.querySelector('${row} input').value !== ${JSON.stringify(original)}`, 'duplicated project');
      await click(row + ' button[id^=androidOpen]');
      await until("document.querySelector('.android-home').hidden && __ofmpPerformanceSummary().features === 2", 'reopen copied archive');
      console.log(JSON.stringify({ orientation, home: true, archiveCopy: true, settings: true,
        groups: true, nodeInsert: true, continuation: true, longPress: true }));
      return;
    }
    assert.equal(await evaluate('innerWidth > innerHeight && document.documentElement.classList.contains("android-editor")'), true);
    if (await evaluate("!!document.querySelector('#projectSettings[open]')")) await click('#projectSettings .dialog-close');
    if (process.env.OFMP_ANDROID_NARROW === '1') {
      await evaluate("(async()=> (await import('./src/editor/ui/i18n.js')).setLocale('zh-CN'))()");
      await load();
      assert.ok(await evaluate('innerWidth <= 600'), 'narrow Android landscape profile is active');
      await click('#androidGroup-edit');
      const edit = await button('#androidToolSheet-edit');
      const bottom = await evaluate("document.querySelector('#androidToolSheet-edit').getBoundingClientRect().bottom");
      assert.ok(bottom <= await evaluate('innerHeight') + 1, 'group sheet fits in the viewport');
      await drag([edit, { x: edit.x, y: edit.y - 28 }, { x: edit.x, y: edit.y - 65 }]);
      assert.ok(await evaluate("document.querySelector('#androidToolSheet-edit').scrollTop") > 0, 'tall group is scrollable');
      capture('android-narrow-group');
      await click('#androidProjectSettings');
      await click('#projectSettings .form-tabs button:nth-child(2)');
      const mapPage = await button('.android-settings-commands[data-page=map]');
      await drag([mapPage, { x: mapPage.x, y: mapPage.y - 26 }, { x: mapPage.x, y: mapPage.y - 61 }]);
      assert.ok(await evaluate("document.querySelector('.android-settings-commands[data-page=map]').scrollTop") > 0,
        'map settings scroll vertically on a smaller landscape screen');
      capture('android-narrow-map-settings');
      await click('#projectSettings .dialog-close');
      console.log('Narrow Android landscape tool-group and settings scroll passed');
      return;
    }
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#hint')).display"), 'none');
    const chrome = await evaluate(`(() => {
      const workspace = document.querySelector('.workspace').getBoundingClientRect();
      const viewport = document.querySelector('#viewport');
      return {
        menu: !!document.querySelector('.menu-bar, .window-controls'),
        visible: ['body > header', 'main > footer', '#viewport .zoom', '.active-layer-badge', '.map-caption'].filter(selector =>
          !!document.querySelector(selector)?.getClientRects().length),
        workspaceTop: Math.round(workspace.top),
        unusedBottom: Math.round(workspace.bottom - viewport.getBoundingClientRect().bottom),
        corners: [document.documentElement, document.body, viewport].map(el => getComputedStyle(el).borderRadius),
      };
    })()`);
    capture('android-initial');
    assert.deepEqual(chrome, { menu: false, visible: [], workspaceTop: 0, unusedBottom: 0, corners: ['0px', '0px', '0px'] },
      'canvas uses the full square-cornered editor without desktop chrome');
    assert.equal(await evaluate("(async()=> (await import('./src/geometry-native/index.mjs')).nativeGeometryStats.enabled)()"), true);
    const ids = await load(true);
    await wait(300);
    assert.equal(await evaluate(`(() => {
      const primary = document.querySelector('.android-primary-tools');
      const groups = document.querySelector('.android-tool-groups');
      return primary.childElementCount === 7 && groups.childElementCount === 5 &&
        primary.getBoundingClientRect().bottom <= groups.getBoundingClientRect().top + 1 &&
        document.querySelectorAll('.android-tool-sheet:not([hidden])').length === 0;
    })()`), true, 'two rows of essential controls and collapsed tool groups');
    for (const group of ['edit', 'draw', 'road', 'rail', 'engineering']) {
      await click('#androidGroup-' + group);
      assert.equal(await evaluate(`document.querySelector('#androidToolSheet-${group}').hidden`), false);
      assert.equal(await evaluate(`[...document.querySelector('#androidToolSheet-${group}').children].every(el =>
        el.getBoundingClientRect().height >= 44 && !!el.querySelector('svg') && !!el.textContent.trim())`), true);
    }
    capture('android-group');
    await click('#androidGroup-engineering');
    assert.equal(await evaluate(`(() => {
      const viewport = document.querySelector('#viewport').getBoundingClientRect();
      const left = document.querySelector('#androidLayers').getBoundingClientRect();
      const right = document.querySelector('#androidInspector').getBoundingClientRect();
      return left.left === viewport.left && right.right === viewport.right &&
        Math.abs((left.top + left.bottom) / 2 - (viewport.top + viewport.bottom) / 2) < 1 &&
        left.top === right.top && left.width >= 44 && right.height >= 44;
    })()`), true, 'handles start at the middle of each map edge');
    capture('android-canvas');
    let misses = 0;
    const debug = [];
    for (let i = 0; i < 24; i++) {
      await tap(await world(510, i % 2 ? 305 : 205));
      const current = await state();
      if (current.selected[0] !== ids[i % 2]) {
        misses++;
        if (debug.length < 4) debug.push({ i, tool: current.tool, selection: current.selected.map(id => ids.indexOf(id)), drag: current.drag });
      }
    }
    assert.ok(misses <= 1, `${misses}/24 jittered map taps missed: ${JSON.stringify(debug)}`);
    assert.equal(await evaluate("document.querySelector('#androidInspector').getAttribute('aria-expanded')"), 'false',
      'selecting an object leaves the properties panel closed');
    await click('#androidInspector');
    capture('android-properties');
    await click('#androidInspector');
    assert.equal(await evaluate("document.querySelector('#androidInspector').getAttribute('aria-expanded')"), 'false');
    await tap(await world(510, 305));
    assert.equal(await evaluate("document.querySelector('#androidInspector').getAttribute('aria-expanded')"), 'false',
      'tapping the same object leaves the properties panel closed');
    for (const [control, panel] of [['#androidLayers', '.layers'], ['#androidInspector', '.inspector']]) {
      await click(control);
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('${panel}')).display !== 'none'`), true, control + ' opens');
      const edge = await evaluate(`(() => {
        const b = document.querySelector('${control}').getBoundingClientRect();
        const pane = document.querySelector('${panel}').getBoundingClientRect();
        const grip = document.querySelector('${control} > svg').getBoundingClientRect();
        return Math.abs(grip.left + grip.width / 2 - pane.${control === '#androidLayers' ? 'right' : 'left'});
      })()`);
      assert.ok(edge < 1, control + ' stays on the edge of its open panel');
      if (control === '#androidLayers') {
        assert.equal(await evaluate(`(() => {
          const panel = document.querySelector('.workspace > .layers');
          return getComputedStyle(document.querySelector('.scale')).visibility === 'hidden' &&
            [...panel.querySelectorAll(':scope > .panel-title, :scope > .layer-actions, :scope > .aside-footer')]
              .every(el => !el.getClientRects().length) && !!panel.querySelector('#layerSearch').getClientRects().length;
        })()`), true, 'layers contains the search and data, and hides scale');
        capture('android-layers');
        const scrollPoint = await button('#layerList');
        await drag([scrollPoint, { x: scrollPoint.x, y: scrollPoint.y - 32 }, { x: scrollPoint.x, y: scrollPoint.y - 70 }]);
        assert.ok(await evaluate("document.querySelector('#layerList').scrollTop") > 0, 'layer list scrolls with one finger');
        await click('#layerSearch');
        await send('Input.insertText', { text: 'street' });
        await wait(350);
        assert.equal(await evaluate("document.querySelector('#layerSearch').value"), 'street');
        await click('[data-category=street] .layer-name');
        assert.equal(await evaluate("document.querySelector('[data-category=street]').classList.contains('current')"), true);
        await click('[data-category=street] [data-android-layer-actions]');
        assert.ok(await evaluate("document.querySelectorAll('.popup-menu button').length") >= 3, 'secondary layer actions remain accessible');
        await click('[data-tool=select]');
      }
      await click(control);
      const panelState = await evaluate(`(() => {
        const b = document.querySelector('${control}').getBoundingClientRect();
        return [getComputedStyle(document.querySelector('${panel}')).display, document.querySelector('${control}').getAttribute('aria-expanded'),
          document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.outerHTML.slice(0,180)];
      })()`);
      assert.equal(panelState[0], 'none', JSON.stringify(panelState));
    }
    await click('#androidProjectSettings');
    capture('android-project-settings');
    assert.equal(await evaluate(`(() => {
      const dialog = document.querySelector('#projectSettings[open]');
      const visible = dialog?.querySelector('.android-settings-commands').getBoundingClientRect();
      const bounds = dialog?.getBoundingClientRect();
      return !!dialog && !dialog.querySelector('[id^=key_]') &&
        Math.abs(bounds.x) < 1 && Math.abs(bounds.y) < 1 &&
        Math.abs(bounds.width - innerWidth) < 1 && Math.abs(bounds.height - innerHeight) < 1 &&
        ['new','newPlanet','open','save','saveAs','import','export'].every(id => {
          const b = dialog.querySelector('#mobileCommand-' + id).getBoundingClientRect();
          return b.height >= 44 && b.top >= visible.top && b.left >= visible.left && b.right <= visible.right;
        });
    })()`), true, 'full-screen project settings with touch-sized file commands');
    await click('#projectSettings .form-tabs button:nth-child(2)');
    assert.equal(await evaluate("!!document.querySelector('#mobileCommand-check').getClientRects().length"), true);
    const gridWasOn = await evaluate("document.querySelector('#grid').checked");
    await click('#mobileCommand-grid');
    assert.equal(await evaluate("document.querySelector('#grid').checked"), !gridWasOn, 'project command is dispatched');
    assert.equal(await evaluate("!!document.querySelector('#projectSettings[open]')"), true, 'map toggles keep settings open');
    capture('android-map-settings');
    await click('#mobileCommand-grid');
    await click('#projectSettings .dialog-close');
    const snapWasOn = await evaluate("document.querySelector('#snap').checked");
    await click('#snapToolbar');
    assert.equal(await evaluate("document.querySelector('#snap').checked"), !snapWasOn, 'primary toolbar toggles snapping');
    await click('#snapToolbar');
    await click('#androidGroup-edit');
    await click('#androidBox');
    await drag([await world(150, 150), await world(490, 245), await world(850, 370)]);
    assert.equal((await state()).selected.length, 2, 'box selection with one finger');
    await click('[data-tool=select]');
    await tap(await world(510, 205));
    const before = (await state()).featureNodes.find(f=>f.id === ids[0]).points;
    await drag([await world(510, 205), await world(505, 155), await world(508, 140)]);
    assert.notDeepEqual((await state()).featureNodes.find(f=>f.id === ids[0]).points, before, 'one-finger line drag');

    await load();
    await wait(160);
    await click('#androidGroup-engineering');
    await click('#measureTool');
    await tap(await world(320, 170));
    await tap(await world(640, 230));
    await click('#androidFinish');
    assert.equal(await evaluate("document.querySelector('#androidFinish').disabled && !!document.querySelector('[data-measurement]')"), true,
      'touch can finish a measured distance');
    await click('#androidCancel');
    await click('[data-tool=draw]');
    assert.equal(await evaluate(`[...document.querySelectorAll('.android-drawing-bar button')].every(b =>
      b.textContent.trim() === '' && !!b.querySelector('svg') && !!b.getAttribute('aria-label'))`), true);
    await click('#androidPreview');
    const center = await world(500, 270);
    const zoomBefore = await evaluate("document.querySelector('#map').getScreenCTM().a");
    await touch('touchStart', [jitter({x:center.x-26,y:center.y})]);
    await touch('touchStart', [jitter({x:center.x-26,y:center.y}),jitter({x:center.x+26,y:center.y})]);
    await touch('touchMove', [jitter({x:center.x-42,y:center.y+9}),jitter({x:center.x+70,y:center.y+9})]);
    await touch('touchEnd', []);
    await wait(150);
    assert.equal((await state()).draftCount, 0, 'pinch must not leave a point');
    assert.ok(await evaluate("document.querySelector('#map').getScreenCTM().a") > zoomBefore * 1.25, 'pinch zoom');
    const beforePan = await evaluate("document.querySelector('#map').getScreenCTM().e");
    const pair = [jitter({ x: center.x - 38, y: center.y - 10 }), jitter({ x: center.x + 43, y: center.y - 10 })];
    await touch('touchStart', [pair[0]]);
    await touch('touchStart', pair);
    await touch('touchMove', pair.map(p => ({ x: p.x + 37, y: p.y + 10 })));
    await touch('touchEnd', []);
    await wait(140);
    assert.ok(await evaluate("document.querySelector('#map').getScreenCTM().e") - beforePan > 25, 'two fingers pan without zooming');
    assert.equal((await state()).draftCount, 0);
    await click('#androidGroup-draw');
    await tap(await world(500, 320));
    assert.equal((await state()).draftCount, 0, 'closing a tool group does not add a drawing point');
    await click('#fit');
    await drag([await world(300, 170), await world(350, 195), await world(410, 200)], async () => {
      assert.equal((await state()).draftCount, 0, 'preview never commits during the slide');
    });
    assert.equal((await state()).draftCount, 1, 'preview commits one point on release');
    await tap(await world(650, 260));
    capture('android-drawing');
    await click('#androidUndoNode');
    assert.equal((await state()).draftCount, 1);
    await click('#androidRedoNode');
    assert.equal((await state()).draftCount, 2);
    await click('#androidFinish');
    assert.equal((await state()).featureCount, 1);
    await click('#undo');
    assert.equal((await state()).featureCount, 0, 'undo reverts the completed path');
    await click('#redo');
    assert.equal((await state()).featureCount, 1, 'redo restores the completed path');
    await click('[data-tool=draw]');
    await click('#androidInk');
    await drag([await world(300, 310), await world(380, 325), await world(465, 300), await world(605, 314)]);
    assert.ok((await state()).draftCount >= 3, 'freehand leaves several vertices on release');
    await click('#androidCancel');
    assert.equal((await state()).featureCount, 1);
    assert.equal((await state()).draftCount, 0);

    await click('#androidGroup-engineering');
    await click('#engineeringTool');
    await click('[data-engineering-guide=quick]');
    await click('#androidPreview');
    await drag([await world(370, 185), await world(390, 175), await world(410, 172)]);
    await tap(await world(650, 172));
    await click('#androidUndoNode');
    await click('#androidRedoNode');
    await click('#androidFinish');
    assert.equal(await evaluate("document.querySelector('.android-drawing-bar').hidden"), true);
    await click('[data-engineering-guide=quick]');
    await click('#androidInk');
    await drag([await world(260, 212), await world(395, 232), await world(540, 217), await world(660, 200)]);
    await click('#androidFinish');
    assert.equal(await evaluate("document.querySelector('.android-drawing-bar').hidden"), true);
    await evaluate(`(async () => {
      const { createPlanet } = await import('./src/planet/project.js');
      await __ofmpLoadProjectForTest(createPlanet({ view: 'mercator' }));
    })()`);
    await wait(300);
    assert.equal(await evaluate("document.querySelector('#androidProjectSettings').parentElement.className.includes('planet-toolbar')"), true);
    await click('.planet-toolbar-toggle');
    await click('#androidProjectSettings');
    assert.equal(await evaluate("!!document.querySelector('#projectSettings[open]')"), true, 'settings remains available while the planet toolbar is collapsed');
    await click('#projectSettings .dialog-close');
    await load();
    assert.equal(await evaluate("document.querySelector('#androidProjectSettings').closest('.canvas-bar') !== null"), true);
    if (process.env.OFMP_ANDROID_FILES === '1') {
      const projectName = 'OFMP-Touch-Test-' + Date.now();
      const file = commandName => '#mobileCommand-' + commandName;
      const chooseFileCommand = async (name) => {
        await click('#androidProjectSettings');
        await click(file(name));
      };
      await chooseFileCommand('new');
      await until("!!document.querySelector('#newMapSettings[open]')", 'new map dialog');
      const heightBeforeTyping = await evaluate('innerHeight');
      await click('#newMapSettings input[name=name]');
      await evaluate("document.querySelector('#newMapSettings input[name=name]').select()");
      await send('Input.insertText', { text: projectName });
      assert.equal(await evaluate("document.querySelector('#newMapSettings input[name=name]').value"), projectName);
      await evaluate("document.querySelector('#newMapSettings input[name=name]').blur()");
      await until(`innerHeight >= ${heightBeforeTyping - 1}`, 'soft keyboard closes after editing project name');
      await click('#newMapSettingsApply');
      await until(`document.getElementById('projectName').value === '${projectName}'`, 'new named map');
      const extent = await evaluate("['mapWidth','mapHeight'].map(id => +document.getElementById(id).value)");
      await click('[data-tool=draw]');
      await tap(await world(extent[0] * .36, extent[1] * .39));
      await tap(await world(extent[0] * .62, extent[1] * .54));
      await click('#androidFinish');
      const mapGeometry = (await state()).featureNodes;
      assert.ok(mapGeometry.length > 0, 'test map contains a drawn object');
      await chooseFileCommand('save');
      capture('android-native-save');
      await clickNative('resource-id', 'android:id/button1');
      await until("document.querySelector('#toast').textContent.includes('saved') || document.querySelector('#toast').textContent.includes('已保存')", 'project write');
      const saved = JSON.parse(command('shell', 'cat', '/sdcard/Download/' + projectName + '.ofmp'));
      assert.equal(saved.name, projectName);
      assert.equal(saved.features.length, mapGeometry.length);
      await chooseFileCommand('new');
      await click('#newMapSettingsApply');
      await until(`document.getElementById('projectName').value !== '${projectName}'`, 'new empty map');
      await chooseFileCommand('open');
      await clickNative('text', projectName + '.ofmp');
      await until(`document.getElementById('projectName').value === '${projectName}'`, 'opening saved project');
      assert.deepEqual((await state()).featureNodes, mapGeometry, 'persisted geometry survives reopening');
      await chooseFileCommand('saveAs');
      await clickNative('resource-id', 'android:id/button1');
      await until("document.querySelector('#toast').textContent.includes('saved') || document.querySelector('#toast').textContent.includes('已保存')", 'project copy');
      await chooseFileCommand('export');
      await until("!!document.querySelector('#exportDialog[open]')", 'map export options');
      assert.equal(await evaluate(`(() => {
        const r = document.getElementById('exportDialog').getBoundingClientRect();
        const b = document.getElementById('confirmExport').getBoundingClientRect();
        return r.top === 0 && r.left === 0 && r.right === innerWidth &&
          r.bottom === innerHeight && b.bottom <= innerHeight;
      })()`), true);
      await click('#confirmExport');
      await clickNative('resource-id', 'android:id/button1');
      const exportName = downloaded([projectName, '.svg']);
      assert.ok(exportName, 'SVG exported into Downloads');
      const exported = command('shell', 'cat', "'/sdcard/Download/" + exportName + "'");
      assert.match(exported, /<svg\b/);
      await chooseFileCommand('import');
      await clickNative('text', exportName);
      await until("!!document.querySelector('#importDialog[open]')", 'reading SVG from Android file picker');
      capture('android-import');
      await click('#confirmImport');
      await until("!document.querySelector('#importDialog[open]')", 'placing imported SVG');
      console.log('Android file flow passed: New → Save → New → Open → Save as → Export SVG → Import SVG');
    }
    if (process.env.OFMP_ANDROID_GROUPS === '1') {
      await load();
      await chooseTool('road', '[data-road-tool=road-roundabout]');
      await tap(await world(400, 190));
      await tap(await world(472, 205));
      assert.ok((await state()).featureCount > 0, 'two taps draw a roundabout');
      const roundabouts = (await state()).featureCount;
      await chooseTool('road', '[data-road-tool=road-roundabout]');
      await drag([await world(580, 220), await world(630, 236), await world(656, 265)]);
      assert.equal((await state()).featureCount, roundabouts + 1, 'dragging draws a roundabout from the first contact to the release');
      await click('[data-tool=select]');
      const [left] = await load(true);
      await tap(await world(420, 205));
      assert.equal((await state()).selected[0], left);
      await chooseTool('edit', '#simplifyTool');
      await click('#simplifyDialogApply');
      await tap(await world(421, 205));
      await chooseTool('rail', '#parallelRailwayTool');
      await click('#railwayLayoutApply');
      assert.ok((await state()).featureCount > 2, 'parallel tool creates a new path');
      for (const [group, selector, panel] of [
        ['road', '[data-road-tool=road-join]', '.road-junction-editor'],
        ['road', '[data-road-tool=road-connector]', '.road-junction-editor'],
        ['rail', '#turnoutRailwayTool', '#turnoutReverse'],
        ['rail', '#platformRailwayTool', '#platformDraw'],
        ['road', '#fillTool', '[data-fill-type=land]'],
      ]) {
        await click('[data-tool=select]');
        await chooseTool(group, selector);
        assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(panel)})?.getClientRects().length`), true, selector);
      }
      await click('[data-fill-type=building]');
      await click('[data-fill-type=scatter]');
      await load();
      await selectLayer('traffic_signals', '[data-category=traffic_signals] .layer-name');
      await click('[data-tool=draw]');
      await tap(await world(470, 220));
      assert.equal((await state()).featureNodes[0].category, 'traffic_signals', 'point placement after choosing a layer');
      await load();
      await selectLayer('park', '[data-category=park] .layer-name');
      await click('[data-tool=draw]');
      for (const [x, y] of [[315, 160], [570, 180], [510, 300]]) await tap(await world(x, y));
      await click('#androidFinish');
      assert.equal((await state()).featureNodes[0].category, 'park', 'area placement after choosing a layer');
      const loadRails = () => evaluate(`(async () => {
        const {createProject, addFeature} = await import('./src/editor/model/model.js');
        const p = createProject();
        p.extent = {width: 1000, height: 500};
        p.extensions.display.lodEnabled = false;
        for (const y of [200, 260]) addFeature(p, 'rail', [{x:60,y},{x:940,y}]);
        await __ofmpLoadProjectForTest(p);
      })()`);
      await loadRails();
      await chooseTool('rail', '#turnoutRailwayTool');
      await tap(await world(480, 230));
      await until('__ofmpInputDebug().featureCount > 2', 'touch generates a turnout between two tracks');
      await loadRails();
      await chooseTool('rail', '#platformRailwayTool');
      await click('[data-platform-mode=side]');
      await click('#platformDraw');
      const beforePlatform = await evaluate('innerHeight');
      await tap(await world(300, 175));
      await until("!!document.querySelector('#platformLengthPrompt').getClientRects().length", 'station length appears after the first tap');
      assert.equal(await evaluate("document.activeElement?.id === 'platformLengthPrompt'"), false, 'platform does not open the keyboard on the first tap');
      assert.equal(await evaluate('innerHeight'), beforePlatform, 'platform drafting keeps the canvas in the same place');
      await tap(await world(570, 175));
      await until("__ofmpInputDebug().featureNodes.some(f => f.category === 'platform_area')", 'touch generates a side platform');
      await click('#platformDraw');
      command('shell', 'input', 'keyevent', 'KEYCODE_BACK');
      await until("document.querySelector('#platformDraw').getAttribute('aria-pressed') === 'false'", 'Android Back cancels platform drawing');
      console.log('Android grouped tools passed: roundabout, simplify, parallel paths, turnout, side platform, road/rail/fill inspector actions, points and areas');
    }
    console.log(JSON.stringify({ jitterCssPixels: 6, selectionTaps: 24, misses, twoFingerZoom: true, twoFingerPan: true,
      previewRelease: true, freehand: true, quickDrawing: true, sidebars: true, projectSettings: true, planetSettings: true, wasm: true }));
  } finally {
    if (socket?.readyState === WebSocket.OPEN) {
      const closed = new Promise(resolve => socket.addEventListener('close', resolve, { once: true }));
      socket.close();
      await Promise.race([closed, wait(500)]);
    }
    command('forward', '--remove', 'tcp:' + port);
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });

