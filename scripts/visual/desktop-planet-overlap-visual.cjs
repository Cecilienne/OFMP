const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, "scripts", '../.desktop-test/planet-overlap-visual-' + Date.now());
const geotiffPath = path.resolve(projectRoot, "test-fixtures/global-blue-marble-8km.tif");
app.setPath('userData', path.join(output, 'profile'));
const savePath = path.join(output, 'overlap.ofmp');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timer = setTimeout(() => app.exit(2), 180000);

app.on('browser-window-created', (_, win) => {
  const errors = [];
  win.webContents.on('console-message', event => { if (event.level >= 3) errors.push(event.message); });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const js = code => wc.executeJavaScript(code).catch(error => { throw Error(`renderer: ${error.message}`); });
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const key = async keyCode => {
      wc.sendInputEvent({ type: 'keyDown', keyCode });
      wc.sendInputEvent({ type: 'keyUp', keyCode });
      await wait(120);
    };
    const click = async (x, y) => {
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp'])
        wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
      await wait(140);
    };
    const waitRender = async () => {
      for (let i = 0; i < 100; i++) {
        const ready = await js(`(() => {
          const href = document.querySelector('.planet-vector-overlay[aria-label="星球只读地图预览"]')?.getAttribute('src') || '';
          const raster = document.querySelector('.planet-raster-overlay')?.getAttribute('src') || '';
          return href.length > 20 || raster.length > 20;
        })()`);
        if (ready) { await wait(250); return; }
        await wait(150);
      }
      throw Error('planet projection did not render');
    };
    const cropMap = async label => {
      const shot = await wc.capturePage();
      const size = shot.getSize();
      const map = await js('document.getElementById("map").getBoundingClientRect().toJSON()');
      const factor = size.width / await js('innerWidth');
      const crop = {
        x: Math.max(0, Math.floor(map.x * factor)),
        y: Math.max(0, Math.floor(map.y * factor)),
        width: Math.min(size.width, Math.ceil(map.width * factor)),
        height: Math.min(size.height, Math.ceil(map.height * factor)),
      };
      await fs.writeFile(path.join(output, label + '.png'), shot.crop(crop).toPNG());
      await fs.writeFile(path.join(output, label + '-full.png'), shot.toPNG());
    };
    const cropElement = async (selector, label) => {
      const shot = await wc.capturePage();
      const size = shot.getSize();
      const rect = await js(`document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect().toJSON()`);
      if (!rect) throw Error(`visual element missing: ${selector}`);
      const factor = size.width / await js('innerWidth');
      const crop = {
        x: Math.max(0, Math.floor(rect.x * factor)),
        y: Math.max(0, Math.floor(rect.y * factor)),
        width: Math.min(size.width, Math.ceil(rect.width * factor)),
        height: Math.min(size.height, Math.ceil(rect.height * factor)),
      };
      await fs.writeFile(path.join(output, label + '.png'), shot.crop(crop).toPNG());
    };
    const selectProjection = async value => {
      await js(`(() => { const select = document.querySelector('.planet-toolbar select[aria-label="编辑投影"]'); if (!select) throw Error('projection control missing'); select.value = ${JSON.stringify(value)}; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await wait(value === 'mercator' ? 700 : 1800);
      assert.equal(await js('document.querySelector(".planet-toolbar select[aria-label=\\"编辑投影\\"]").value'), value);
      await waitRender();
    };
    const importSource = async (name, color, longitude, latitude, kind = 'svg') => {
      const source = await js(`(async () => {
        const { createProject } = await import('./src/editor/model/model.js');
        const project = createProject();
        project.extent = { width: 4000000, height: 4000000 };
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const context = canvas.getContext('2d');
        context.fillStyle = ${JSON.stringify(color)};
        context.fillRect(0, 0, 256, 256);
        context.strokeStyle = '#ffffff'; context.lineWidth = 14;
        context.beginPath(); context.moveTo(0, 0); context.lineTo(256, 256); context.stroke();
        context.beginPath(); context.moveTo(256, 0); context.lineTo(0, 256); context.stroke();
        const png = canvas.toDataURL('image/png');
        const svg = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="${color}"/><circle cx="128" cy="128" r="88" fill="none" stroke="#fff" stroke-width="14"/><path d="M0 0L256 256M256 0L0 256" stroke="#fff" stroke-width="8"/></svg>');
        const data = ${kind === 'png' ? 'png' : 'svg'};
        project.references.push({ id: ${JSON.stringify(name.toLowerCase())}, kind: 'image', name: ${JSON.stringify(name)}, data, previewData: data, x: 0, y: 0, width: 4000000, height: 4000000, opacity: 1, visible: true });
        const file = new File([JSON.stringify(project)], ${JSON.stringify(name + '.ofmp')});
        const transfer = new DataTransfer(); transfer.items.add(file);
        const input = document.getElementById('fileImport');
        if (!input) throw Error('file import input missing');
        input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      assert.equal(source, true);
      for (let i = 0; i < 80 && !(await js('!!document.querySelector("#planetPlacement[open]")')); i++) await wait(100);
      assert.equal(await js('!!document.querySelector("#planetPlacement[open]")'), true, `${name} placement dialog`);
      await js(`document.getElementById('longitude').value=${longitude};document.getElementById('latitude').value=${latitude};document.getElementById('planetPlacementApply').click()`);
      await wait(1000);
    };
    const importGeoTiff = async () => {
      const bytes = (await fs.readFile(geotiffPath)).toString('base64');
      await js(`(() => { const bytes = Uint8Array.from(atob(${JSON.stringify(bytes)}), c => c.charCodeAt(0)); const transfer = new DataTransfer(); transfer.items.add(new File([bytes], 'global-blue-marble-8km.tif', { type: 'image/tiff' })); const input = document.getElementById('fileImport'); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      for (let i = 0; i < 120; i++) {
        const state = await js(`(() => ({
          dialog: !!document.getElementById('importDialog')?.open,
          progress: !!document.querySelector('#operationProgress:not([hidden])'),
          text: document.querySelector('#operationProgress span')?.textContent || '',
          layers: document.querySelectorAll('[data-planet-reference]').length,
        }))()`);
        if (!state.dialog && !state.progress && state.layers >= 4) return;
        await wait(250);
      }
      throw Error('GeoTIFF import did not finish');
    };
    const loadFixture = async () => {
      const serialized = await js(`(async () => {
        const { createPlanet } = await import('./src/planet/project.js');
        const { projectCoordinate } = await import('./src/planet/coordinates.js');
        const { archivePlanetEdits } = await import('./src/planet/atlas.js');
        const project = createPlanet({ name: 'Overlap visual fixture' });
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const context = canvas.getContext('2d');
        const makePng = (color) => { context.fillStyle = color; context.fillRect(0, 0, 256, 256); context.strokeStyle = '#fff'; context.lineWidth = 14; context.beginPath(); context.moveTo(0, 0); context.lineTo(256, 256); context.stroke(); context.beginPath(); context.moveTo(256, 0); context.lineTo(0, 256); context.stroke(); return canvas.toDataURL('image/png'); };
        const svg = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#cf6b5d"/><circle cx="128" cy="128" r="88" fill="none" stroke="#fff" stroke-width="14"/><path d="M0 0L256 256M256 0L0 256" stroke="#fff" stroke-width="8"/></svg>');
        const center = (longitude, latitude) => projectCoordinate(longitude, latitude, project.extensions.planet);
        const place = (id, name, data, longitude, latitude, kind = 'image') => { const q = center(longitude, latitude); return { id, name, kind, data, ...(kind === 'vector' ? { svgMarkup: data } : {}), x: q.x - 2000000, y: q.y - 2000000, width: 4000000, height: 4000000, opacity: 1, visible: true }; };
        project.references.push(place('north-svg', 'North SVG', svg, 0, 70, 'vector'), place('north-png', 'North PNG', makePng('#4c8fd4'), 7, 70), place('south-png', 'South PNG', makePng('#d2a548'), 0, -70));
        archivePlanetEdits(project);
        project.extensions.planet.view = 'map';
        project.extensions.planet.editorProjection = 'mercator';
        return JSON.stringify(project);
      })()`);
      await fs.writeFile(path.join(output, 'fixture.ofmp'), serialized);
      await js(`(() => { const input = document.getElementById('fileOpen'); const transfer = new DataTransfer(); transfer.items.add(new File([${JSON.stringify(serialized)}], 'overlap-fixture.ofmp', { type: 'application/json' })); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      for (let i = 0; i < 100; i++) {
        if (await js('document.body.classList.contains("planet-overview")')) return;
        await wait(100);
      }
      throw Error('planet fixture did not open');
    };
    try {
      await fs.mkdir(output, { recursive: true });
      await wait(900);
      await loadFixture();
      await wait(900);
      // Two different raster formats overlap in the northern cap; a third
      // image covers the southern cap. The GeoTIFF then exercises the same
      // compositor with a georeferenced source image over both hemispheres.
      await importGeoTiff();
      const refs = await js('[...document.querySelectorAll("[data-planet-reference]")].map(e => e.dataset.planetReference)');
      assert.ok(refs.length >= 4, `expected four image layers, got ${refs.length}`);
      await selectProjection('mercator');
      // Select a basemap through the same row click used by a user.  This
      // verifies the shared transform inspector and captures the actual UI,
      // including the rewritten opacity control, instead of only testing DOM
      // state behind the map.
      const firstRow = `[data-planet-reference="${refs[0]}"]`;
      const rowRect = await js(`document.querySelector(${JSON.stringify(firstRow)}).getBoundingClientRect().toJSON()`);
      await click(rowRect.left + Math.min(48, rowRect.width / 2), rowRect.top + rowRect.height / 2);
      await wait(300);
      assert.equal(await js('!!document.querySelector("#properties .property-tabs")'), true, 'planet reference inspector missing');
      const inspectorState = await js('(() => { const e=document.querySelector(".inspector"); const r=e?.getBoundingClientRect(); return { classes: document.body.className, rect: r && {x:r.x,y:r.y,w:r.width,h:r.height}, display:e && getComputedStyle(e).display, grid:document.querySelector(".workspace")?.style.gridTemplateColumns }; })()');
      console.log('planet inspector state', JSON.stringify(inspectorState));
      await cropElement('.layers', 'planet-layer-sidebar');
      const layerLayout = await js(`(() => [...document.querySelectorAll('.layers .layer-group, .layers .layer[data-planet-reference]')].map(row => ({className: row.className, row: row.getBoundingClientRect().toJSON(), actions: row.querySelector('.layer-group-actions')?.getBoundingClientRect().toJSON()})))()`);
      await fs.writeFile(path.join(output, 'layer-layout.json'), JSON.stringify(layerLayout, null, 2));
      const actionRights = layerLayout.map((row) => row.actions?.right).filter(Number.isFinite);
      assert.ok(actionRights.length >= 6 && Math.max(...actionRights) - Math.min(...actionRights) < 0.75, 'layer action clusters must share one right edge');
      await cropElement('.inspector', 'planet-reference-transform');
      const opacityRect = await js(`document.querySelector(${JSON.stringify(firstRow + ' [data-action="opacity"]')}).getBoundingClientRect().toJSON()`);
      await click(opacityRect.left + opacityRect.width / 2, opacityRect.top + opacityRect.height / 2);
      await wait(100);
      await cropElement('.layer-opacity-popup', 'planet-opacity-popup');
      await js('document.body.click()');
      const editRect = await js(`document.querySelector(${JSON.stringify(firstRow + ' [data-action="edit"]')}).getBoundingClientRect().toJSON()`);
      await click(editRect.left + editRect.width / 2, editRect.top + editRect.height / 2);
      await wait(200);
      assert.equal(await js('!!document.querySelector("#properties .property-tabs [data-tab=transform]")'), true, 'planet edit tab missing');
      await cropMap('mercator-overlap');
      await selectProjection('north');
      await cropMap('north-overlap');
      await selectProjection('south');
      await cropMap('south-overlap');
      // Toggle opacity and visibility on actual UI controls and ensure a new
      // render is produced in each projection rather than leaving a stale
      // raster on screen.
      for (const projection of ['mercator', 'north', 'south']) {
        await selectProjection(projection);
        const row = `[data-planet-reference="${refs[0]}"]`;
        await js(`document.querySelector(${JSON.stringify(row + ' [data-action="opacity"]')}).click()`);
        await wait(80);
        assert.equal(await js('!!document.querySelector(".layer-opacity-popup")'), true);
        await js('(() => { const input = document.querySelector(".layer-opacity-popup input[type=range]"); input.value = 35; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); document.body.click(); })()');
        await waitRender();
        await js(`document.querySelector(${JSON.stringify(row + ' [data-action="visible"]')}).click()`);
        await waitRender();
        assert.equal(await js(`document.querySelector(${JSON.stringify(row)}).classList.contains('off')`), true);
        await js(`document.querySelector(${JSON.stringify(row + ' [data-action="visible"]')}).click()`);
        await waitRender();
        await cropMap(projection + '-after-layer-toggle');
      }
      // The globe view has no stable linear scale at whole-globe extent; the
      // control must be absent rather than showing a misleading value.
      await js('document.querySelector(".planet-view-switch [data-view=globe]").click()');
      await wait(900);
      assert.equal(await js('!!document.querySelector(".scale") && !document.querySelector(".scale").hidden'), false, 'globe scale bar should be hidden at whole-globe view');
      await cropMap('globe-overlap');
      const saved = await js('document.getElementById("save").click(); true');
      await wait(500);
      assert.ok(saved);
      assert.equal(errors.length, 0, errors.join('\n'));
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ projections: ['mercator', 'north', 'south'], references: refs.length, errors }, null, 2));
      console.log('PLANET_OVERLAP_VISUAL_PASS', output);
      clearTimeout(timer); app.exit(0);
    } catch (error) {
      await fs.writeFile(path.join(output, 'failure-full.png'), (await wc.capturePage()).toPNG()).catch(() => {});
      await fs.writeFile(path.join(output, 'failure-state.json'), JSON.stringify(await js(`(() => ({
        dialogs: [...document.querySelectorAll('dialog')].map(d => ({id:d.id, open:d.open, text:d.textContent.slice(0,240)})),
        notices: [...document.querySelectorAll('[role=alert], .toast, .notification')].map(e => e.textContent),
        body: document.body.innerText.slice(-1200)
      }))()`).catch(() => ({ unavailable: true })), null, 2)).catch(() => {});
      if (errors.length) console.error('renderer console:', errors.join('\n'));
      console.error('PLANET_OVERLAP_VISUAL_FAIL', error.stack || error, output);
      clearTimeout(timer); app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
