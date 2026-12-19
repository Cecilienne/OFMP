module.exports = async ({ load, run, input, at, click, shot, check, win, wc, wait, setNumber, until, chord }) => {
  const assert = require('node:assert/strict');
  const { pathToFileURL } = require('node:url'),
    path = require('node:path');
  const sketches = await import(pathToFileURL(path.join(__dirname, '../../tests/fixtures/railway-sketches.mjs')).href);
  const ready = () =>
    until("!!document.querySelector('#smoothDialogApply')&&!document.querySelector('#smoothDialogApply').disabled");
  const arc = `Array.from({length:5},(_,i)=>({x:900+7000*Math.sin(i*1.1/4),y:700+7000*(1-Math.cos(i*1.1/4))}))`;
  const openSmooth = async () => {
    await input.key('h');
    if (!await run("document.querySelector('#smoothRealRailway').checked")) await click('#smoothRealRailway');
  };
  const closeSmooth = () => click('#smoothDialog .dialog-close');
  await check('integrated smoothing and one-shot parallel workflow', async () => {
    await load("addFeature(p,'rail',[{x:100,y:200},{x:450,y:200},{x:850,y:240}],{id:'source'});");
    assert.ok(await run("!document.getElementById('railwayTool')"));
    await input.click(await at(320, 200));
    await input.key('h');
    assert.ok(await run("!document.getElementById('smoothTolerance').disabled"));
    await click('#smoothRealRailway');
    await ready();
    assert.ok(await run("document.getElementById('smoothTolerance').closest('label').hidden&&document.querySelector('#smoothDialog .deviation-slider').hidden"));
    assert.deepEqual(await run("[...document.querySelectorAll('#smoothDialog .dialog-actions button')].map(b=>b.textContent)"), ['取消', '应用平滑', '应用平滑并简化']);
    assert.ok(await run("document.getElementById('railwayStatus').nextElementSibling.classList.contains('dialog-actions')&&!document.getElementById('railwaySketch')"));
    await shot('integrated-railway-smoothing');
    await click('#smoothAndSimplifyApply');
    assert.ok(await run("(async()=>{const r=fixture.features[0].extensions.railwayAlignment;const {sampleAlignment}=await import('./src/editor/geometry/alignment/alignment.js');return r&&sampleAlignment(r).length>r.result.length})()"));
    await closeSmooth();
    await openSmooth();
    await ready();
    await click('#smoothRealRailway');
    assert.ok(await run("!document.getElementById('smoothTolerance').disabled"));
    await closeSmooth();
    await click('#parallelRailwayTool');
    await setNumber('#railwayCount', 2);
    await click('#railwayLayoutApply');
    await until("fixture.features.length===3&&!document.getElementById('parallelPathDialog')&&!document.getElementById('parallelRailwayTool').classList.contains('active')");
    await click('#engineeringTool');
    await input.key('y');
    assert.ok(await run("document.querySelector('[data-engineering-guide=spiral]').classList.contains('active')"));
    assert.ok(await run("document.getElementById('hint').textContent.includes('缓和曲线(Y)')"));
    return {};
  });
  await check('sparse high speed sketch previews applies and undo redo use actual editor', async () => {
    await load(`p.extent={width:10000,height:6500};addFeature(p,'rail_highspeed',${arc},{id:'sketch'});`);
    await input.click(await at(1850, 830));
    if (!(await run("__ofmpSelectionSummary().selected.includes('sketch')"))) {
      const a = await run('fixture.features[0].nodes.slice(0,2).map(id=>fixture.nodes[id])');
      await input.click(await at((a[0].x + a[1].x) / 2, (a[0].y + a[1].y) / 2));
    }
    assert.ok(await run("__ofmpSelectionSummary().selected.includes('sketch')"));
    await openSmooth();
    await ready();
    assert.equal(await run("document.querySelector('#railwayPreset').value"), 'highspeed-350');
    assert.ok(await run("!!document.querySelector('[data-railway-preview] path')"));
    await shot('sparse-highspeed-preview');
    const started = Date.now();
    await click('#smoothDialogApply');
    assert.ok(await run('!!fixture.features[0].extensions.railwayAlignment'));
    const geometry = await run('fixture.features[0].extensions.railwayAlignment');
    assert.equal(geometry.pieces.filter((p) => p.type === 'arc').length, 1);
    assert.ok(geometry.pieces.every((p) => Math.max(Math.abs(p.k0), Math.abs(p.k1)) <= 1 / 7000 + 1e-12));
    await shot('sparse-highspeed-applied');
    await chord('ctrl+z');
    await wait(200);
    assert.equal(await run('__ofmpSelectionSummary().selectedFeatures[0].nodes'), 5);
    await chord('ctrl+shift+z');
    await wait(200);
    assert.ok(await run('__ofmpSelectionSummary().selectedFeatures[0].nodes>30'));
    return {
      applyMs: Date.now() - started,
      pieces: geometry.pieces.map((p) => ({
        type: p.type,
        length: p.length,
        radius: p.k0 ? 1 / Math.abs(p.k0) : null,
      })),
    };
  });
  await check('railway hand drawing completes with Tab and fits without following tremor', async () => {
    await load('p.extent={width:5200,height:3500};');
    await click('[data-category=rail] .layer-name');
    await input.key('Tab');
    assert.equal(await run('__ofmpSelectionSummary().tool'), 'line');
    const ps = Array.from({ length: 65 }, (_, i) => {
      const a = (i / 64) * 1.45;
      return {
        x: 700 + 2200 * Math.sin(a),
        y: 450 + 2200 * (1 - Math.cos(a)) + Math.sin(i * 2.3) * 15 * Math.sin((Math.PI * i) / 64),
      };
    });
    await input.down(await at(ps[0].x, ps[0].y));
    for (const p of ps.slice(1)) {
      await input.move(await at(p.x, p.y), 1);
      await wait(6);
    }
    await input.up(await at(ps.at(-1).x, ps.at(-1).y));
    await wait(200);
    await input.key('Tab');
    await openSmooth();
    await setNumber('#railwayRadius', 600);
    await setNumber('#railwayRate', 27.77777778);
    await setNumber('#railwayTangent', 50);
    await ready();
    assert.equal(await run('__ofmpSelectionSummary().tool'), 'select');
    await shot('hand-drawn-preview');
    await click('#smoothDialogApply');
    const geometry = await run('fixture.features[0].extensions.railwayAlignment');
    assert.ok(geometry.pieces.filter((p) => p.type === 'arc').length <= 2);
    assert.ok(geometry.pieces.every((p) => Math.max(Math.abs(p.k0), Math.abs(p.k1)) <= 1 / 600 + 1e-12));
    await shot('hand-drawn-applied');
    return { sourceNodes: geometry.sketch.length, pieces: geometry.pieces.length };
  });
  await check('railway corner continuous bends parameter memory and inspector widths', async () => {
    await load(
      `p.extent={width:8000,height:4300};addFeature(p,'rail_branch',[{x:500,y:750},{x:2000,y:750},{x:3000,y:1750},{x:4500,y:1750},{x:5500,y:750},{x:7000,y:750}],{id:'s'});`,
    );
    await input.click(await at(1200, 750));
    await openSmooth();
    await ready();
    await setNumber('#railwayRadius', 600);
    await setNumber('#railwayRate', 27.77777778);
    await setNumber('#railwayTangent', 65);
    await ready();
    await shot('continuous-bends-preview');
    for (const width of [250, 340, 430]) {
      const handle = await run(
        "(()=>{const r=document.querySelector('.sidebar-resizer.right').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,width:document.querySelector('.inspector').getBoundingClientRect().width}})()",
      );
      await input.drag(handle, { x: handle.x + handle.width - width, y: handle.y }, { steps: 5 });
      await wait(150);
      const boxes = await run(
        "['railwayRadius','railwayRate','railwayTangent'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return{x:r.x,width:r.width}})",
      );
      assert.ok(boxes.every((b) => Math.abs(b.x - boxes[0].x) < 1 && b.width === boxes[0].width));
      await shot('railway-panel-' + width, '.inspector');
    }
    const before = await run('__ofmpSelectionSummary().tool');
    const a = await at(3000, 2500);
    await input.drag(a, { x: a.x + 80, y: a.y - 40 }, { button: 'middle', steps: 8 });
    assert.equal(await run('__ofmpSelectionSummary().tool'), before);
    await closeSmooth();
    await openSmooth();
    assert.equal(await run("Number(document.getElementById('railwayTangent').value)"), 65);
    await click('#smoothDialogApply');
    await shot('continuous-bends-applied');
    await click('[data-tool=draw]');
    assert.ok(await run("!document.querySelector('#smoothDialog[open]')"));
    return {};
  });
  await check('multiple clicked nodes express one arc with long end tangents', async () => {
    await load('p.extent={width:8000,height:5500};');
    await click('[data-category=rail] .layer-name');
    const points = sketches
      .tangentArcSketch({ radius: 2200, angle: 1.4, before: 1800, after: 1400, fractions: [0, 0.17, 0.52, 1] })
      .map((p) => ({ x: p.x + 500, y: p.y + 650 }));
    await input.key('Tab');
    for (const p of points) await input.click(await at(p.x, p.y));
    await input.key('Enter');
    await openSmooth();
    await setNumber('#railwayRadius', 600);
    await setNumber('#railwayRate', 27.777778);
    await setNumber('#railwayTangent', 65);
    await ready();
    assert.equal(await run('__ofmpSelectionSummary().tool'), 'select');
    assert.equal(await run("document.querySelector('#railwayOverviewValue')===null"), true);
    assert.ok(await run("Number(document.querySelector('.railway-editor').dataset.nativeFits)>0"),'actual worker must execute the compiled solver');
    const slider = await run(
      "(()=>{const c=getComputedStyle(document.getElementById('railwayOverview'));return{appearance:c.appearance,background:c.backgroundImage,height:c.height}})()",
    );
    assert.equal(slider.appearance, 'none');
    assert.ok(slider.background.includes('gradient'));
    assert.equal(slider.height, '12px');
    await shot('clicked-multi-node-arc-preview');
    await click('#smoothDialogApply');
    const alignment = await run('fixture.features[0].extensions.railwayAlignment');
    assert.equal(alignment.pieces.filter((p) => p.type === 'arc').length, 1);
    assert.ok(alignment.pieces.filter((p) => p.type === 'line').reduce((s, p) => s + p.length, 0) > 2700);
    await closeSmooth();
    await input.click(await at(6800, 650));
    await shot('clicked-multi-node-arc-result');
    return {
      nodes: alignment.sketch.length,
      pieces: alignment.pieces.map((p) => ({
        type: p.type,
        length: p.length,
        radius: p.k0 ? 1 / Math.abs(p.k0) : null,
      })),
      slider,
    };
  });
  await check('grouped bends across common rough and uneven sketches', async () => {
    const results = [];
    for (const sketch of sketches.railwaySketchCases().filter((c) => c.curves)) {
      const ps = sketch.points.map((p) => ({ x: p.x + 500, y: p.y + 500 }));
      const width = Math.max(...ps.map((p) => p.x)) + 700,
        height = Math.max(...ps.map((p) => p.y)) + 1200;
      await load(
        `p.extent={width:${width},height:${height}};addFeature(p,'rail_branch',${JSON.stringify(ps)},{id:'grouped'});`,
      );
      await input.click(await at((ps[0].x + ps[1].x) / 2, (ps[0].y + ps[1].y) / 2));
      await openSmooth();
      await setNumber('#railwayRadius', 600);
      await setNumber('#railwayRate', 27.777778);
      await setNumber('#railwayTangent', 65);
      await ready();
      await shot('grouped-' + sketch.name.replaceAll(' ', '-') + '-preview');
      await click('#smoothDialogApply');
      const arcs = await run("fixture.features[0].extensions.railwayAlignment.pieces.filter(p=>p.type==='arc').length");
      assert.equal(arcs, sketch.curves, sketch.name);
      await closeSmooth();
      await input.click(await at(width - 200, 300));
      await shot('grouped-' + sketch.name.replaceAll(' ', '-') + '-result');
      results.push({ name: sketch.name, nodes: ps.length, arcs });
    }
    return { sketches: results };
  });
  await check('all preset controls invalid input and cancellation remain coherent', async () => {
    await load(
      `p.extent={width:20000,height:14000};addFeature(p,'rail_highspeed',Array.from({length:11},(_,i)=>({x:700+12000*Math.sin(i/10*1.2),y:600+12000*(1-Math.cos(i/10*1.2))})),{id:'long'});`,
    );
    const ps = await run('fixture.features[0].nodes.slice(0,2).map(id=>fixture.nodes[id])');
    await input.click(await at((ps[0].x + ps[1].x) / 2, (ps[0].y + ps[1].y) / 2));
    await openSmooth();
    await ready();
    const presets = await run(
      "[...document.getElementById('railwayPreset').options].map(o=>o.value).filter(v=>v!=='custom')",
    );
    for (let i = 0; i < presets.length; i++) {
      await click('#railwayRadius');
      await chord('shift+Tab');
      assert.equal(await run('document.activeElement.id'), 'railwayPreset');
      await input.key('Home');
      for (let j = 0; j < i; j++) await input.key('ArrowDown');
      await input.key('Tab');
      await ready();
      assert.equal(await run("document.getElementById('railwayPreset').value"), presets[i]);
      assert.equal(await run('fixture.extensions.railwayTool.preset'), presets[i]);
    }
    await setNumber('#railwayRadius', 0);
    await wait(200);
    assert.equal(await run("document.getElementById('smoothDialogApply').disabled"), true);
    assert.equal(await run("!!document.querySelector('[data-railway-preview]')"), false);
    await input.click(await at((ps[0].x + ps[1].x) / 2, (ps[0].y + ps[1].y) / 2));
    await wait(200);
    assert.equal(await run("document.getElementById('smoothDialogApply').disabled"), true);
    await setNumber('#railwayRadius', 7000);
    await ready();
    await closeSmooth();
    await wait(500);
    assert.equal(await run("!!document.querySelector('[data-railway-preview]')"), false);
    assert.equal(await run("!document.querySelector('[data-railway-tool].active')"), true);
    await openSmooth();
    await ready();
    assert.equal(await run("Number(document.getElementById('railwayRadius').value)"), 7000);
    return { presets };
  });
};
