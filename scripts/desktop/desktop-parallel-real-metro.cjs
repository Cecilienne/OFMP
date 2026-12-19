const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const inputFile = process.env.OFMP_COMPLEX_PROJECT || path.join(os.homedir(), 'Downloads', '玭城.ofmp');
const output = path.join(os.tmpdir(), 'ofmp-parallel-metro-' + Date.now());
const savedFile = path.join(output, 'test.ofmp');
const targetId = '995b67d3-8886-4968-979e-b25606b64f95';
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savedFile });
const timeout = setTimeout(() => app.exit(2), 90000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = code => wc.executeJavaScript(code);
  const input = await createNativeInput(wc);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const at = (x, y) => run(`(() => {
    const p = new DOMPoint(${x}, ${y}).matrixTransform(map.getScreenCTM());
    return { x:p.x, y:p.y };
  })()`);
  const click = async selector => input.click(await run(`(() => {
    const rect=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
  })()`));
  const until = async condition => {
    for (let i = 0; i < 90; i++) {
      if (await run(condition)) return;
      await pause(100);
    }
    throw Error('Timed out: ' + condition);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1500, 1000); wc.focus();
    const sourceText = await fs.readFile(inputFile, 'utf8');
    await run(`(async () => {
      const bytes=Uint8Array.from(atob(${JSON.stringify(Buffer.from(sourceText).toString('base64'))}), c=>c.charCodeAt(0));
      const data=JSON.parse(new TextDecoder().decode(bytes));
      window.metroFixture=data;
      await window.__ofmpLoadProjectForTest(data);
    })()`);
    const original = await run(`(() => {
      const p=window.metroFixture, f=p.features.find(f=>f.id===${JSON.stringify(targetId)});
      return { f, points:f.nodes.map(id=>p.nodes[id]) };
    })()`);
    assert.equal(original.f.category, 'metro');
    assert.deepEqual(original.f.spans.map(span => [span.kind, span.level]), [['tunnel', -1], ['tunnel', 4]]);
    const portal = original.points[187], from = original.points[186], after = original.points[190];
    assert.deepEqual(original.points[188], from);
    assert.deepEqual(original.points[189], portal);
    const cursor = await at(portal.x, portal.y);
    await input.move(cursor);
    for (let i = 0; i < 10; i++) await input.wheel(await at(portal.x, portal.y), -200);
    await pause(1000);
    let probe;
    for (const i of [190, 181, 180, 179, 191, 176, 195, 170, 200]) {
      const a = original.points[i], b = original.points[i + 1];
      const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      const hit = await run(`window.__ofmpHitDebug({x:${x},y:${y}})`);
      if (hit?.id !== targetId) continue;
      const screen = await at(x, y);
      if (await run(`document.elementFromPoint(${screen.x},${screen.y})?.closest('#map') != null`)) {
        probe = screen;
        break;
      }
    }
    if (!probe) {
      await fs.writeFile(path.join(output, 'selection.png'), (await wc.capturePage()).toPNG());
      const state = await run(`({selection:window.__ofmpSelectionSummary(),view:map.getAttribute('viewBox'),
        node:document.getElementById('position').textContent,display:window.metroFixture.features.find(f=>f.id==='${targetId}').display})`);
      throw Error('Could not find a visible clickable section: ' + JSON.stringify(state));
    }
    await input.click(probe);
    await until(`window.__ofmpSelectionSummary().selected.includes(${JSON.stringify(targetId)})`);
    await click('#parallelRailwayTool');
    await click('[data-railway-side=center]');
    await click('#railwaySpacing');
    await input.keyDown('Control'); await input.key('a'); await input.keyUp('Control');
    await wc.debugger.sendCommand('Input.insertText', { text:'4.5' });
    await input.key('Tab');
    await until("!!document.querySelector('[data-railway-layout-preview]')");
    const preview = await run(`[...document.querySelectorAll('[data-railway-layout-preview] path')].map(e=>e.getAttribute('d'))`);
    assert.equal(preview.length, 2, 'one centered copy gives two preview tracks');
    await fs.writeFile(path.join(output, 'preview.png'), (await wc.capturePage()).toPNG());
    await click('#railwayLayoutApply');
    await until("!document.querySelector('[data-railway-layout-preview]')");
    const committed = await run(`(() => {
      const project=window.metroFixture, ids=new Set(project.features.filter(f=>f.category==='metro').map(f=>f.id));
      return [...document.querySelectorAll('#scene [data-id]')].filter(e=>ids.has(e.dataset.id))
        .map(e=>[e.dataset.id,!!e.querySelector('[stroke-dasharray]')]);
    })()`);
    const map = await run("map.getBoundingClientRect().toJSON()");
    const crop = { x: Math.round(map.left + 200), y: Math.round(map.top + 130),
      width: Math.round(map.width - 390), height: Math.round(map.height - 300) };
    await input.key('Escape');
    await pause(350);
    await fs.writeFile(path.join(output, 'generated.png'), (await wc.capturePage(crop)).toPNG());
    await input.keyDown('Control'); await input.key('s'); await input.keyUp('Control');
    for (let i = 0; i < 80 && !(await fs.stat(savedFile).catch(() => null)); i++) await pause(250);
    const saved = JSON.parse(await fs.readFile(savedFile, 'utf8'));
    const oldIds = new Set(JSON.parse(sourceText).features.map(f => f.id));
    const tracks = saved.features.filter(f => f.category === 'metro' && (f.id === targetId || !oldIds.has(f.id)));
    assert.equal(tracks.length, 2);
    const measured = tracks.map(f => {
      const positions = new Map(f.nodes.map((id,i) => [id,i]));
      const spans = f.spans.map(span => [span.kind, span.level, positions.get(span.from), positions.get(span.to)]);
      const points = f.nodes.map(id => saved.nodes[id]);
      assert.ok(preview.includes(points.map(({x,y}, i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ')),
        'committed track geometry must match the preview');
      for (const [i, span] of f.spans.entries()) for (const end of ['from', 'to']) {
        const expected = original.points[original.f.nodes.indexOf(original.f.spans[i][end])];
        const actual = saved.nodes[span[end]];
        assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 3,
          `tunnel boundary displaced unexpectedly: ${span.id} ${end}`);
      }
      const start = points[spans[1][2]], next = points[spans[1][2] + 1];
      const direction = (next.x - start.x) * (after.x - portal.x) + (next.y - start.y) * (after.y - portal.y);
      return { f, spans, start, direction };
    });
    for (const { f, spans, start, direction } of measured) {
      assert.deepEqual(spans.map(span => span.slice(0, 2)), [['tunnel', -1], ['tunnel', 4]]);
      assert.equal(spans[1][3], f.nodes.length - 1);
      assert.ok(Math.hypot(start.x - portal.x, start.y - portal.y) < 3, JSON.stringify({start,portal}));
      assert.ok(direction > 0, `Tunnel doubles back after its portal: ${JSON.stringify({id:f.id,spans,direction})}`);
      assert.deepEqual(f.properties, original.f.properties);
      assert.deepEqual(f.style, original.f.style);
      assert.ok(committed.some(([id, dashed]) => id === f.id && dashed), 'tunnel must be rendered dashed');
      assert.ok(committed.some(([id, dashed]) => id === f.id && !dashed), 'surface must be rendered solid');
    }
    const u = { x: after.x - from.x, y: after.y - from.y };
    const length = Math.hypot(u.x, u.y), [a, b] = measured.map(row=>row.start);
    assert.ok(Math.abs(Math.abs(((b.x-a.x)*u.y-(b.y-a.y)*u.x)/length) - 4.5) < .04);
    console.log(JSON.stringify({ output, tracks:measured.map(({f,spans,start})=>({id:f.id,spans,start})) }));
    clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error(error, output); clearTimeout(timeout); app.exit(1); }
}));
require('../../electron/main.cjs');
