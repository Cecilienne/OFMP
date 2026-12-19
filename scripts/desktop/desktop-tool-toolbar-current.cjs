const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/tool-toolbar-2026-10-31/run-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 240000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const input = await createNativeInput(wc);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const results = [],
      errors = [];
    wc.on('console-message', (_, level, message) => {
      if (level === 3) errors.push(message);
    });
    const run = async (expression) => {
      const result = await wc.debugger.sendCommand('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (result.exceptionDetails)
        throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const until = async (expression) => {
      for (let i = 0; i < 300; i++) {
        if (await run(expression)) return;
        await wait(50);
      }
      throw Error('timeout ' + expression);
    };
    const center = (selector) =>
      run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
    const click = async (selector) => {
      await input.click(await center(selector));
      await wait(100);
    };
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const hover = async (selector) => {
      // A Windows focus/resize event can dismiss a tooltip independently of
      // its pointer target. Re-enter through native input before retrying.
      for (let attempt = 0; attempt < 3; attempt++) {
        await input.move(await at(300, 300));
        await input.move(await center(selector));
        await wait(440);
        if (await run(`(()=>{const t=document.getElementById('toolToolbarTooltip');return !t.hidden&&t.firstElementChild.textContent===document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-label')})()`)) return;
      }
      throw Error('tooltip did not appear: ' + selector);
    };
    const state = () => run('__ofmpSelectionSummary()');
    const number = async (selector, value) => {
      await click(selector);
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text: String(value) });
      await input.key('Tab');
    };
    const shot = async (name) => {
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
      wc.invalidate();
      await wait(100);
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    };
    const load = async (body = '') => {
      await input.key('Escape');
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:420};p.extensions.display.snap=false;p.extensions.display.lodEnabled=false;${body};window.fixture=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await wait(280);
    };
    const line = (id, y, category = 'street', extra = '') =>
      `addFeature(p,'${category}',[{x:80,y:${y}},{x:220,y:${y}},{x:360,y:${y}},{x:520,y:${y}}],{id:'${id}',extensions:{smartRoad:{enabled:false}},${extra}});`;
    const check = async (name, fn) => {
      try {
        results.push({ name, pass: true, ...(await fn()) });
      } catch (error) {
        results.push({ name, pass: false, error: error.stack });
        await shot('failure-' + results.length);
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ results, errors }, null, 2));
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      win.setPosition(-16000, 0);
      wc.setBackgroundThrottling(false);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      await wait(3000);
      await load(line('a', 140));
      await until('!document.getElementById("toast").classList.contains("show")');
      await input.move(await at(300, 300));
      await check(
        'all 23 toolbar actions have distinct vector icons, accessible names and no visible text',
        async () => {
          const buttons = await run(
            `[...document.querySelectorAll('.canvas-bar button')].map(b=>({name:b.getAttribute('aria-label'),description:b.getAttribute('aria-description'),title:b.title,text:b.textContent.trim(),svg:b.querySelector('svg')?.innerHTML}))`,
          );
          assert.equal(buttons.length, 23);
          for (const b of buttons) {
            assert.ok(b.name);
            assert.ok(b.description);
            assert.equal(b.title, '');
            assert.equal(b.text, '');
            assert.ok(b.svg);
          }
          assert.equal(new Set(buttons.map((b) => b.svg)).size, buttons.length);
          await hover('[data-road-tool="road-join"]');
          assert.equal(await run('document.querySelector("#toolToolbarTooltip strong").textContent'), '生成接入道');
          assert.equal(
            await run('document.querySelector("#toolToolbarTooltip > div").textContent'),
            '将所选单向支路平滑接入目标路径',
          );
          assert.ok(
            await run(
              `(()=>{const t=document.querySelector('#toolToolbarTooltip'),h=t.firstElementChild;return !t.hidden&&getComputedStyle(h).fontSize===getComputedStyle(t.lastElementChild).fontSize&&Number(getComputedStyle(h).fontWeight)>=700})()`,
            ),
          );
          await shot('toolbar-hover');
          const rect = await run(
            `(()=>{const r=document.querySelector('.canvas-bar').getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:145}})()`,
          );
          await fs.writeFile(path.join(output, 'toolbar-detail.png'), (await wc.capturePage(rect)).toPNG());
          await hover('[data-road-tool="road-connector"]');
          await shot('channel-circular-arc');
          await fs.writeFile(path.join(output, 'channel-detail.png'), (await wc.capturePage(rect)).toPNG());
          return { buttons: buttons.map((b) => b.name) };
        },
      );
      await check('toolbar remains inside the canvas at normal and narrow window widths', async () => {
        for (const width of [1500, 1200, 1000]) {
          win.setSize(width, 1000);
          await wait(300);
          assert.ok(
            await run(
              `(()=>{const bar=document.querySelector('.canvas-bar').getBoundingClientRect();return [...document.querySelectorAll('.canvas-bar button')].every(b=>{const r=b.getBoundingClientRect();return r.left>=bar.left&&r.right<=bar.right+1&&r.top>=bar.top&&r.bottom<=bar.bottom+1})})()`,
            ),
            'toolbar overflow at ' + width,
          );
          await shot('toolbar-width-' + width);
        }
        win.setSize(1500, 1000);
        await wait(300);
      });
      await check('activating and deactivating insert preserves multiple selected objects', async () => {
        await load(line('a', 100) + line('b', 260));
        await input.click(await at(280, 100));
        await input.keyDown('Control');
        await input.click(await at(280, 260));
        await input.keyUp('Control');
        const before = await state();
        assert.equal(before.selected.length, 2);
        await click('[data-tool="insert"]');
        assert.deepEqual((await state()).selected, before.selected);
        assert.equal((await state()).tool, 'insert');
        assert.equal(await run('getComputedStyle(document.getElementById("map")).cursor'), 'crosshair');
        await shot('insert-selected');
        await click('[data-tool="insert"]');
        assert.deepEqual((await state()).selected, before.selected);
        assert.equal((await state()).tool, 'select');
      });
      await check('entering insert preserves selected nodes and reuses I selected-segment priority', async () => {
        await load(line('a', 140));
        await input.click(await at(160, 140));
        await input.click(await at(80, 140));
        await input.keyDown('Shift');
        await input.click(await at(220, 140));
        await input.keyUp('Shift');
        const before = await state();
        assert.equal(before.nodes, 2);
        await click('[data-tool="insert"]');
        assert.deepEqual((await state()).selected, before.selected);
        assert.equal((await state()).nodes, before.nodes);
        assert.equal((await state()).nodeOwner, before.nodeOwner);
        await input.click(await at(150, 240));
        const nodes = await run('fixture.features[0].nodes.map(id=>fixture.nodes[id])');
        assert.equal(nodes.length, 5);
        assert.ok(Math.abs(nodes[1].x - 150) < 2);
        assert.equal(nodes[1].y, 140);
        assert.equal((await state()).tool, 'insert');
      });
      for (const method of ['toolbar', 'keyboard'])
        await check('same selected-line projection for ' + method, async () => {
          await load(line('selected', 100) + line('nearby', 260));
          await input.click(await at(280, 100));
          if (method === 'toolbar') {
            await click('[data-tool="insert"]');
            await input.click(await at(300, 260));
          } else {
            await input.move(await at(300, 260));
            await input.key('i');
          }
          assert.equal(await run('fixture.features[0].nodes.length'), 5);
          assert.equal(await run('fixture.features[1].nodes.length'), 4);
          assert.equal((await state()).nodeOwner, 'selected');
        });
      for (const category of ['street', 'primary', 'building', 'custom_polygon'])
        await check('unselected ' + category + ' accepts repeat clicks without moving existing nodes', async () => {
          const polygon = ['building', 'custom_polygon'].includes(category);
          await load(
            polygon
              ? `addFeature(p,'${category}',[{x:80,y:100},{x:520,y:100},{x:520,y:280},{x:80,y:280}],{id:'target'});`
              : line('target', 100, category),
          );
          const before = await run('JSON.parse(JSON.stringify(fixture.nodes))');
          await click('[data-tool="insert"]');
          await input.click(await at(160, 100));
          await input.click(await at(420, 100));
          assert.equal(await run('fixture.features[0].nodes.length'), 6);
          const after = await run('fixture.nodes');
          for (const [id, point] of Object.entries(before)) assert.deepEqual(after[id], point);
          assert.equal((await state()).tool, 'insert');
        });
      await check('locked and hidden paths are skipped by both I and insertion tool', async () => {
        await load(
          line('locked', 100, 'primary') +
            line('hidden', 180, 'secondary') +
            line('free', 260) +
            `p.extensions.layers={locked:['primary'],hidden:['secondary']};`,
        );
        await click('[data-tool="insert"]');
        await input.click(await at(300, 100));
        assert.equal(await run('fixture.features.find(f=>f.id==="locked").nodes.length'), 4);
        assert.equal(await run('fixture.features.find(f=>f.id==="hidden").nodes.length'), 4);
        assert.equal(await run('fixture.features.find(f=>f.id==="free").nodes.length'), 5);
      });
      await check('empty project click is harmless and middle-drag pans without inserting', async () => {
        await load();
        await click('[data-tool="insert"]');
        await input.click(await at(200, 200));
        assert.equal(await run('fixture.features.length'), 0);
        await load(line('a', 140));
        await click('[data-tool="insert"]');
        const before = await run('document.getElementById("map").getAttribute("viewBox")');
        const from = await at(280, 140);
        await input.drag(from, { x: from.x + 55, y: from.y + 30 }, { button: 'middle', steps: 5 });
        assert.notEqual(await run('document.getElementById("map").getAttribute("viewBox")'), before);
        assert.equal(await run('fixture.features[0].nodes.length'), 4);
        assert.equal((await state()).tool, 'insert');
      });
      await check('Escape exits insertion; select, draw, undo and redo remain usable', async () => {
        await load(line('a', 140));
        await click('[data-tool="insert"]');
        await input.click(await at(280, 140));
        await input.key('Escape');
        assert.equal((await state()).tool, 'select');
        await click('#undo');
        await input.click(await at(280, 140));
        await until('__ofmpSelectionSummary().selectedFeatures[0]?.nodes===4');
        await click('#redo');
        await until('__ofmpSelectionSummary().selectedFeatures[0]?.nodes===5');
        await click('[data-tool="draw"]');
        assert.equal((await state()).tool, 'line');
        assert.equal((await state()).selected.length, 0);
        await click('[data-tool="select"]');
        assert.equal((await state()).tool, 'select');
      });
      await check('tooltips work for all buttons, keyboard focus, and dismiss on Escape or click', async () => {
        await load(line('a', 140));
        const selectors = await run(
          `[...document.querySelectorAll('.canvas-bar button')].map(b=>b.id?'#'+b.id:b.dataset.tool?'[data-tool="'+b.dataset.tool+'"]':'[data-road-tool="'+b.dataset.roadTool+'"]')`,
        );
        await input.move(await at(300, 300));
        for (const selector of selectors) {
          await hover(selector);
          assert.equal(await run('document.getElementById("toolToolbarTooltip").hidden'), false, selector);
          assert.equal(
            await run('document.querySelector("#toolToolbarTooltip strong").textContent'),
            await run(`document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-label')`),
          );
        }
        await input.key('Escape');
        assert.ok(await run('document.getElementById("toolToolbarTooltip").hidden'));
        await click('#freeTransformTool');
        await input.keyDown('Shift');
        await input.key('Tab');
        await input.keyUp('Shift');
        await wait(50);
        assert.equal(await run('document.activeElement.dataset.tool'), 'draw');
        assert.equal(await run('document.querySelector("#toolToolbarTooltip strong").textContent'), '绘制对象');
        assert.ok(await run('!document.getElementById("toolToolbarTooltip").hidden'));
        await shot('keyboard-tooltip');
        // Chromium's character event is part of a physical Enter press. The
        // usual key helper covers shortcut keydown/up only.
        await input.keyDown('Enter');
        await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
          type: 'char',
          text: '\r',
          unmodifiedText: '\r',
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 13,
        });
        await input.keyUp('Enter');
        assert.equal((await state()).tool, 'line');
        assert.ok(await run('document.getElementById("toolToolbarTooltip").hidden'));
      });
      await check('object rotation icons are exclusive and apply clockwise and counterclockwise geometry', async () => {
        await load(`addFeature(p,'building',[{x:80,y:100},{x:180,y:100},{x:180,y:160},{x:80,y:160}],{id:'house'});`);
        await input.click(await at(130, 130));
        await click('[data-tab="transform"]');
        await click('#objectTransform [data-transform-mode="rotate"]');
        assert.equal(await run('document.querySelector("#objectTransform .transform-direction-field").textContent'), '');
        assert.equal(await run('document.querySelector("#objectTransform [data-rotation-direction]").getBoundingClientRect().height'), 22);
        assert.ok(await run(`(()=>{const field=document.querySelector('#objectTransform [name=rotation]').getBoundingClientRect(),buttons=document.querySelector('#objectTransform .transform-direction-buttons').getBoundingClientRect(),apply=document.querySelector('#objectTransform .transform-actions button').getBoundingClientRect(),form=document.querySelector('#objectTransform .transform-form').getBoundingClientRect();window.rotationApplyWidth=apply.width;return field.right<buttons.left&&Math.abs(field.y+field.height/2-buttons.y-buttons.height/2)<2&&apply.width<form.width*.6})()`));
        await number('#objectTransform [name="rotation"]', 90);
        await click('#objectTransform [data-rotation-direction="clockwise"]');
        assert.equal(
          await run(
            'document.querySelectorAll("#objectTransform [data-rotation-direction][aria-pressed=true]").length',
          ),
          1,
        );
        await shot('object-clockwise');
        await click('#objectTransform .transform-actions .primary');
        let point = await run('fixture.nodes[fixture.features[0].nodes[0]]');
        assert.ok(Math.abs(point.x - 160) < 1e-6 && Math.abs(point.y - 80) < 1e-6, JSON.stringify(point));
        await click('#objectTransform [data-rotation-direction="counterclockwise"]');
        await click('#objectTransform [data-rotation-direction="counterclockwise"]');
        assert.equal(
          await run(
            'document.querySelectorAll("#objectTransform [data-rotation-direction][aria-pressed=true]").length',
          ),
          1,
        );
        await shot('object-counterclockwise');
        await click('#objectTransform .transform-actions .primary');
        point = await run('fixture.nodes[fixture.features[0].nodes[0]]');
        assert.ok(Math.abs(point.x - 80) < 1e-6 && Math.abs(point.y - 100) < 1e-6);
        await click('#objectTransform [data-transform-mode="move"]');
        await click('#objectTransform [data-transform-mode="rotate"]');
        assert.equal(
          await run(
            'document.querySelector("#objectTransform [data-rotation-direction=counterclockwise]").getAttribute("aria-pressed")',
          ),
          'true',
        );
      });
      await check('object aspect lock toggles, synchronizes proportions, and survives panel changes', async () => {
        await click('#objectTransform [data-transform-mode="scale"]');
        assert.ok(await run('Math.abs(document.querySelector("#objectTransform .transform-actions button").getBoundingClientRect().width-window.rotationApplyWidth)<1'));
        assert.equal(
          await run('document.querySelector("#objectTransform .transform-aspect-control").textContent'),
          '保持宽高比例',
        );
        assert.equal(
          await run('document.querySelector("#objectTransform [data-transform-link]").getBoundingClientRect().width'),
          22,
        );
        assert.equal(await run('document.querySelector("#objectTransform [data-transform-link]").getBoundingClientRect().height'), 22);
        assert.equal(
          await run('getComputedStyle(document.querySelector("#objectTransform [data-transform-link] svg")).width'),
          '16px',
        );
        await click('#objectTransform .transform-aspect-control');
        assert.equal(
          await run('document.querySelector("#objectTransform [data-transform-link]").getAttribute("aria-pressed")'),
          'false',
        );
        await number('#objectTransform [name="scaleX"]', 200);
        assert.equal(await run('document.querySelector("#objectTransform [name=scaleY]").value'), '100');
        await shot('object-aspect-unlocked');
        await click('#objectTransform [data-transform-link]');
        assert.equal(await run('document.querySelector("#objectTransform [name=scaleY]").value'), '200');
        await click('#objectTransform [data-transform-mode="move"]');
        await click('#objectTransform [data-transform-mode="scale"]');
        assert.equal(
          await run('document.querySelector("#objectTransform [data-transform-link]").getAttribute("aria-pressed")'),
          'true',
        );
        await shot('object-aspect-locked');
        await click('#objectTransform .transform-actions .primary');
        const nodes = await run('fixture.features[0].nodes.map(id=>fixture.nodes[id])');
        assert.equal(Math.max(...nodes.map((p) => p.x)) - Math.min(...nodes.map((p) => p.x)), 200);
        assert.equal(Math.max(...nodes.map((p) => p.y)) - Math.min(...nodes.map((p) => p.y)), 120);
      });
      await check('insert owns clicks even with the remembered transform inspector and its edge handles', async () => {
        await load(`addFeature(p,'building',[{x:80,y:100},{x:180,y:100},{x:180,y:160},{x:80,y:160}],{id:'house'});`);
        await input.click(await at(130, 130));
        await click('[data-tab="transform"]');
        const before = await run('JSON.parse(JSON.stringify(fixture.nodes))');
        await click('[data-tool="insert"]');
        await input.click(await at(130, 100));
        assert.equal(await run('fixture.features[0].nodes.length'), 5);
        const after = await run('fixture.nodes');
        for (const [id, point] of Object.entries(before)) assert.deepEqual(after[id], point);
        const point = await at(130, 100);
        assert.equal(
          await run(`getComputedStyle(document.elementFromPoint(${point.x},${point.y})).cursor`),
          'crosshair',
        );
      });
      await check('insert on a smart-road source keeps original source nodes stationary', async () => {
        await load(
          `addFeature(p,'primary',[{x:80,y:140},{x:520,y:140}],{id:'smart',extensions:{smartRoad:{enabled:true,mode:'divided',forwardWidth:10,backwardWidth:10,medianWidth:4}}});`,
        );
        const before = await run('JSON.parse(JSON.stringify(fixture.nodes))');
        await click('[data-tool="insert"]');
        await input.click(await at(220, 140));
        await input.click(await at(360, 140));
        assert.equal(await run('fixture.features.find(f=>f.id==="smart").nodes.length'), 4);
        const after = await run('fixture.nodes');
        for (const [id, point] of Object.entries(before)) assert.deepEqual(after[id], point);
        await shot('insert-smart-road');
      });
      await check(
        'reference image shares direction and ratio icons, memory and actual transform behavior',
        async () => {
          await load(
            `const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#b0cabe"/><path d="M20 80L90 20L180 80" fill="none" stroke="#527363" stroke-width="4"/></svg>';p.references.push({id:'image',name:'测试底图',kind:'raster',x:150,y:130,width:200,height:100,opacity:1,data:'data:image/svg+xml;base64,'+btoa(svg)});`,
          );
          await input.click(await at(220, 170));
          await until('!!document.querySelector("#referenceTransform")');
          await click('#referenceTransform [data-transform-mode="rotate"]');
          await click('#referenceTransform [data-rotation-direction="counterclockwise"]');
          await number('#referenceTransform [name="rotation"]', 30);
          await click('#referenceTransform .transform-actions .primary');
          assert.equal(await run('fixture.references[0].rotation'), -30);
          await click('#referenceTransform [data-rotation-direction="clockwise"]');
          await click('#referenceTransform .transform-actions .primary');
          assert.equal(await run('fixture.references[0].rotation'), 30);
          assert.equal(
            await run(
              'document.querySelectorAll("#referenceTransform [data-rotation-direction][aria-pressed=true]").length',
            ),
            1,
          );
          await shot('reference-rotation-icons');
          await click('#referenceTransform [data-transform-mode="scale"]');
          await click('#referenceTransform [data-transform-link]');
          await number('#referenceTransform [name="scaleX"]', 150);
          assert.equal(await run('document.querySelector("#referenceTransform [name=scaleY]").value'), '100');
          await click('#referenceTransform [data-transform-link]');
          assert.equal(await run('document.querySelector("#referenceTransform [name=scaleY]").value'), '150');
          await click('#referenceTransform .transform-actions .primary');
          assert.equal(await run('fixture.references[0].width'), 300);
          assert.equal(await run('fixture.references[0].height'), 150);
          await shot('reference-aspect-lock');
        },
      );
      await check('new toolbar groups, names, transform navigation and reverse command', async () => {
        assert.deepEqual(await run(`[...document.querySelector('#tools').children].map(e=>e.tagName==='I'?'|':e.id||e.dataset.tool||e.dataset.roadTool)`), ['select','draw','freeTransformTool','|','insert','joinPaths','breakPaths','|','simplifyTool','smoothTool','booleanTool','holeTool','reverseTool','|','road-join','road-connector','road-roundabout','|','engineeringTool','fillTool']);
        assert.deepEqual(await run(`[...document.querySelector('.canvas-bar > div:last-child').children].map(e=>e.id||e.dataset.tool)`), ['orthogonalTool','box','snapToolbar','measureTool','undo','redo','fit']);
        await load(line('a',140));
        await input.click(await at(280,140));
        const first = await run('fixture.features[0].nodes[0]');
        await click('#reverseTool');
        assert.equal(await run('fixture.features[0].nodes.at(-1)'), first);
        await click('#freeTransformTool');
        assert.equal(await run('document.querySelector(".property-tabs .active").dataset.tab'), 'transform');
        await shot('reorganized-toolbar');
      });
      await check('hole contour selection deletes only that hole and supports multiple holes', async () => {
        await load(`const f=addFeature(p,'park',[{x:50,y:50},{x:550,y:50},{x:550,y:370},{x:50,y:370}],{id:'surface'});f.holes=[];for(let k=0;k<2;k++){const ring=[];for(const [i,q]of [{x:130+k*200,y:140},{x:230+k*200,y:140},{x:230+k*200,y:240},{x:130+k*200,y:240}].entries()){const id='h'+k+'-'+i;p.nodes[id]=q;ring.push(id);}f.holes.push(ring);}`);
        await input.click(await at(180,140));
        assert.equal((await state()).nodes,4);
        await input.keyDown('Shift'); await input.click(await at(380,140)); await input.keyUp('Shift');
        assert.equal((await state()).nodes,8);
        await input.keyDown('Shift'); await input.click(await at(380,140)); await input.keyUp('Shift');
        assert.equal((await state()).nodes,4);
        assert.ok(await run('[...document.querySelectorAll("#overlay [data-node]")].every(e=>e.dataset.ring==="1")'));
        await shot('hole-only-selection');
        const outer=await run('JSON.stringify(fixture.features[0].nodes)');
        await input.key('Delete');
        assert.equal(await run('fixture.features[0].holes.length'),1);
        assert.equal(await run('JSON.stringify(fixture.features[0].nodes)'),outer);
        await input.click(await at(380,140)); await input.key('Delete');
        assert.equal(await run('fixture.features[0].holes.length'),0);
        assert.equal(await run('fixture.features.length'),1);
        await click('#undo');
        await input.click(await at(380,140));
        assert.equal((await state()).nodes,4);
      });
      assert.equal(errors.length, 0, errors.join('\n'));
      console.log(
        JSON.stringify({ output, passed: results.filter((r) => r.pass).length, total: results.length, errors }),
      );
      clearTimeout(timer);
      app.exit(results.every((r) => r.pass) ? 0 : 1);
    } catch (error) {
      console.error(error);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require(
  process.env.OFMP_TOOLBAR_PACKAGED
    ? path.join(root, 'release/1.0.0/OFMP-win32-x64/resources/app/electron/main.cjs')
    : '../../electron/main.cjs',
);
