const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, ".desktop-test/interaction", 'run-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let saveIndex = 0,
  savePath;
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timeout = setTimeout(() => {
  console.error('Interaction test timed out');
  app.exit(1);
}, 120000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      results = [];
    const evaluate = (code) => wc.executeJavaScript(code);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
    const click = async (point, count = 1, button = 'left') => {
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(point.x), y: Math.round(point.y) });
      wc.sendInputEvent({
        type: 'mouseDown',
        x: Math.round(point.x),
        y: Math.round(point.y),
        button,
        clickCount: count,
      });
      wc.sendInputEvent({ type: 'mouseUp', x: Math.round(point.x), y: Math.round(point.y), button, clickCount: count });
      await settle();
    };
    const menu = async (label) => {
      const found = await evaluate(
        `(()=>{const button=[...document.querySelectorAll('.popup-menu button')].find(b=>b.querySelector('span')?.textContent===${JSON.stringify(label)});if(!button||button.disabled)return false;button.click();return true;})()`,
      );
      assert.ok(found, 'Menu unavailable: ' + label);
      await settle();
    };
    const save = async () => {
      savePath = path.join(output, 'project-' + ++saveIndex + '.ofmp');
      await evaluate("document.getElementById('save').click()");
      for (let i = 0; i < 100; i++) {
        try {
          return JSON.parse(await fs.readFile(savePath, 'utf8'));
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }
      throw Error('Save failed');
    };
    try {
      await fs.mkdir(output, { recursive: true });
      wc.setBackgroundThrottling(false);
      await evaluate(
        "window.confirm=()=>true;document.getElementById('new').click();document.getElementById('mapWidth').value='1200';document.getElementById('mapHeight').value='800';document.getElementById('resize').click();document.getElementById('snap').checked=false;",
      );
      await settle();
      const rect = await evaluate(
        "(()=>{const r=document.getElementById('map').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()",
      );
      const at = (x, y) => ({ x: rect.x + rect.width * x, y: rect.y + rect.height * y });
      const p0 = at(0.2, 0.35),
        p1 = at(0.4, 0.35),
        p2 = at(0.65, 0.35),
        p3 = at(0.75, 0.55);
      await evaluate("document.querySelector('[data-tool=line]').click()");
      await click(p0);
      await click(p1);
      await click(p2);
      await click(p2, 2);
      let p = await save();
      assert.equal(p.features.length, 1);
      assert.equal(p.features[0].nodes.length, 3, 'Double click duplicated or failed to finish');
      results.push('native-double-click');
      await evaluate(
        "(()=>{const e=document.querySelector('[data-property=oneway]');e.value='yes';e.dispatchEvent(new Event('change',{bubbles:true}));})()",
      );
      await click(p2, 1, 'right');
      await menu('继续绘制');
      await click(p3);
      await click(p3, 2);
      p = await save();
      assert.equal(p.features.length, 1);
      assert.equal(p.features[0].nodes.length, 4);
      assert.equal(p.features[0].properties.oneway, 'yes');
      results.push('continue-preserves-properties');
      await click(p3, 1, 'right');
      await menu('转移选中对象到图层…');
      await menu('路网 / 主干道');
      p = await save();
      assert.equal(p.features[0].category, 'primary');
      assert.equal(p.features[0].properties.oneway, 'yes');
      results.push('context-transfer');
      await click(p1, 1, 'right');
      await menu('删除选中节点');
      p = await save();
      assert.equal(p.features[0].nodes.length, 3);
      await evaluate("document.getElementById('undo').click()");
      p = await save();
      assert.equal(p.features[0].nodes.length, 4);
      results.push('context-node-delete-undo');
      await evaluate("document.querySelector('[data-tool=line]').click()");
      await click(at(0.5, 0.2));
      await click(at(0.5, 0.65));
      await click(at(0.5, 0.65), 2);
      await click(at(0.5, 0.35), 1, 'right');
      await menu('交叉关系…');
      await menu('此线在对方上方');
      p = await save();
      assert.equal(p.relations.length, 1);
      assert.equal(p.relations[0].mode, 'above');
      assert.equal(p.features[0].nodes.filter((id) => p.features[1].nodes.includes(id)).length, 0);
      results.push('context-grade-separation');
      await click(at(0.5, 0.35), 1, 'right');
      await menu('交叉关系…');
      await menu('平面交叉');
      p = await save();
      assert.equal(p.relations[0].mode, 'flat');
      assert.ok(p.features[0].nodes.some((id) => p.features[1].nodes.includes(id)));
      results.push('context-flat-connectivity');
      await evaluate("document.querySelector('[data-tool=polygon]').click()");
      await click(at(0.2, 0.7));
      await click(at(0.3, 0.8));
      await click(at(0.4, 0.7));
      await click(at(0.4, 0.7), 2);
      p = await save();
      assert.equal(p.features.at(-1).geometry, 'polygon');
      assert.equal(p.features.at(-1).nodes.length, 3);
      results.push('polygon-double-click');
      await evaluate("document.getElementById('snapToolbar').click()");
      await menu('　 启用吸附');
      assert.equal(await evaluate("document.getElementById('snap').checked"), true);
      await evaluate("document.getElementById('snapToolbar').click()");
      await menu('　 仅吸附节点');
      assert.equal(await evaluate("document.getElementById('snapNodesOnly').checked"), true);
      results.push('snap-toolbar-options');
      await evaluate(
        "document.getElementById('snap').checked=false;document.querySelector('[data-tool=select]').click()",
      );
      await click(at(0.5, 0.5));
      p = await save();
      const selectedNodes = await evaluate(
        "[...document.querySelectorAll('#overlay [data-node]')].map(e=>e.dataset.node)",
      );
      const selectedRoad = p.features.find(
        (f) =>
          f.geometry === 'line' &&
          f.nodes.length === selectedNodes.length &&
          f.nodes.every((id) => selectedNodes.includes(id)),
      );
      assert.ok(selectedRoad);
      const others = p.features
        .filter((f) => f !== selectedRoad)
        .map((f) => ({ id: f.id, points: f.nodes.map((id) => p.nodes[id]) }));
      const from = at(0.5, 0.35),
        to = at(0.55, 0.4);
      wc.sendInputEvent({
        type: 'mouseDown',
        x: Math.round(from.x),
        y: Math.round(from.y),
        button: 'left',
        clickCount: 1,
      });
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(to.x), y: Math.round(to.y), button: 'left' });
      wc.sendInputEvent({ type: 'mouseUp', x: Math.round(to.x), y: Math.round(to.y), button: 'left', clickCount: 1 });
      await settle();
      p = await save();
      for (const before of others) {
        const f = p.features.find((f) => f.id === before.id);
        assert.deepEqual(
          f.nodes.map((id) => p.nodes[id]),
          before.points,
          'Dragging changed another feature',
        );
      }
      assert.notDeepEqual(p.features.find((f) => f.id === selectedRoad.id).nodes, selectedRoad.nodes);
      results.push('selected-road-only-drag');
      await evaluate("document.getElementById('undo').click()");
      await click(at(0.3, 0.35));
      await evaluate("document.getElementById('setBridge').click()");
      await click(at(0.32, 0.35));
      await click(at(0.58, 0.35));
      p = await save();
      const bridged = p.features.find((f) => f.spans?.length);
      assert.ok(bridged);
      assert.equal(bridged.spans.length, 1);
      assert.ok(bridged.nodes.includes(bridged.spans[0].from));
      assert.ok(bridged.nodes.includes(bridged.spans[0].to));
      results.push('native-two-point-bridge');
      await evaluate("document.getElementById('duplicate').click()");
      p = await save();
      const bridgeCopies = p.features.filter((f) => f.spans?.length);
      assert.equal(bridgeCopies.length, 2);
      for (const f of bridgeCopies) assert.ok(f.spans.every((s) => f.nodes.includes(s.from) && f.nodes.includes(s.to)));
      await evaluate("document.getElementById('undo').click()");
      results.push('bridge-copy-boundaries');
      await click(at(0.3, 0.35));
      const layerPoint = await evaluate(
        "(()=>{const layer=document.querySelector('[data-category=education]');layer.scrollIntoView({block:'center'});const input=document.getElementById('featureName');input.focus();input.select();const r=layer.getBoundingClientRect();return {x:r.x+80,y:r.y+r.height/2};})()",
      );
      await wc.insertText('已自动提交的道路名');
      await click(layerPoint);
      assert.equal(await evaluate("document.querySelector('.layer.current')?.dataset.category"), 'education');
      assert.equal(await evaluate("document.getElementById('featureName')===null"), true);
      p = await save();
      assert.ok(p.features.some((f) => f.name === '已自动提交的道路名'));
      results.push('native-layer-switch-commits-input');
      await evaluate(
        "document.querySelector('[data-category=street]').click();document.querySelector('[data-tool=select]').click()",
      );
      await click(at(0.8, 0.2));
      await click(at(0.8, 0.2), 2);
      assert.equal(await evaluate("document.querySelector('[data-tool=line]').classList.contains('active')"), true);
      await click(at(0.9, 0.25));
      await click(at(0.9, 0.25), 2);
      p = await save();
      assert.equal(p.features.at(-1).nodes.length, 2);
      results.push('native-double-click-start-and-finish');
      await evaluate(
        "document.querySelector('[data-category=metro_station]').click();document.querySelector('[data-tool=draw]').click()",
      );
      await click(at(0.8, 0.75));
      p = await save();
      assert.equal(p.features.at(-1).category, 'metro_station');
      assert.equal(p.features.at(-1).properties.station, 'station');
      assert.ok(await evaluate("document.querySelector('#scene [data-station=metro_station]')!==null"));
      results.push('metro-station-placement');
      await evaluate(
        `(()=>{const input=document.getElementById('fileImport'),dt=new DataTransfer();dt.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 100 50"><path d="M0 0L100 50" stroke="black"/></svg>'],'calibration.svg',{type:'image/svg+xml'}));input.files=dt.files;input.dispatchEvent(new Event('change'));})()`,
      );
      await settle();
      assert.equal(await evaluate("document.getElementById('importDialog').open"), true);
      await evaluate(
        "document.getElementById('scaleMode').value='mm';document.getElementById('importScale').value='10';document.getElementById('confirmImport').click()",
      );
      p = await save();
      assert.ok(Math.abs(p.references.at(-1).width - 2000) < 1e-7);
      assert.ok(Math.abs(p.references.at(-1).height - 1000) < 1e-7);
      results.push('svg-mm-reference-import');
      await evaluate(
        "document.getElementById('openProjectSettings').click();document.getElementById('settingsFit').checked=true;document.getElementById('settingsPadding').value='50';document.getElementById('settingsArrowSpacing').value='100';document.getElementById('applyProjectSettings').click()",
      );
      p = await save();
      assert.equal(p.extensions.display.arrowSpacingPx, 100);
      assert.ok(p.extent.width >= 2100);
      assert.ok(p.extent.height >= 1100);
      assert.equal(p.references[0].x, 50);
      results.push('project-settings-fit-and-arrow-spacing');

      await evaluate("[...document.querySelectorAll('.menu-bar button')].find(b=>b.textContent==='文件').click()");
      await menu('载入示例地图');
      await settle();
      await evaluate("[...document.querySelectorAll('.menu-bar button')].find(b=>b.textContent==='文件').click()");
      await settle();
      await fs.writeFile(path.join(output, 'desktop-v3.png'), (await wc.capturePage()).toPNG());
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log('INTERACTION_PASS', JSON.stringify(results));
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error);
      try {
        await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      } catch {}
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
