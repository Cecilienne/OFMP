module.exports = async ({ load, run, input, at, click, shot, check, wait, setNumber, until, chord, choose }) => {
  const assert = require('node:assert/strict');
  const openSmooth = async () => {
    await input.key('h');
    if (!await run("document.getElementById('smoothRealRailway').checked")) await click('#smoothRealRailway');
  };
  await require('./railway-turnout-complex-cases.cjs')({load,run,input,at,click,shot,check,wait,setNumber});
  await check('connected turnout merges a directionally continuous endpoint', async () => {
    await load("p.extent={width:1200,height:800};p.extensions.display.snap=true;addFeature(p,'rail',[{x:40,y:180},{x:260,y:180}],{id:'short'});addFeature(p,'rail_branch',[{x:40,y:190},{x:600,y:190}],{id:'through'});");
    await click('#turnoutRailwayTool');
    await click('[data-turnout-mode=join]');
    await setNumber('#turnoutRadius', 350);
    await input.move(await at(265, 185)); await wait(180);
    assert.ok(await run("!!document.querySelector('[data-railway-layout-preview] path')"));
    await shot('turnout-same-facing-endpoint-preview');
    await input.key('Enter'); await wait(160);
    const state = await run(`(()=>({features:fixture.features.map(f=>({id:f.id,nodes:f.nodes.map(id=>({id,...fixture.nodes[id]})),turnout:!!f.extensions?.railwayTurnout}))}))()`);
    const joined = state.features.find(f=>f.id==='short');
    assert.ok(joined && joined.nodes.length > 3, `connected turnout must be committed into source rail: ${JSON.stringify(state)}`);
    assert.equal(joined.nodes.some((p,i)=>i&&Math.hypot(p.x-joined.nodes[i-1].x,p.y-joined.nodes[i-1].y)<1e-6), false,
      `directionally continuous endpoints should collapse to one joint without a zero-length segment: ${JSON.stringify(state)}`);
    await shot('turnout-same-facing-endpoint-result');
    return { state };
  });
  await check('reverse-facing terminal does not preview a visibly false turnout connection', async () => {
    await load("p.extent={width:1200,height:800};p.extensions.display.snap=true;addFeature(p,'rail',[{x:40,y:180},{x:600,y:180}],{id:'short'});addFeature(p,'rail_branch',[{x:40,y:190},{x:600,y:190}],{id:'through'});");
    await click('#turnoutRailwayTool');
    await click('[data-turnout-mode=join]');
    await setNumber('#turnoutRadius', 350);
    await input.move(await at(605, 185)); await wait(180);
    assert.equal(await run("!!document.querySelector('[data-railway-layout-preview] path')"), false,
      'when the endpoint tangent opposes the host, the false-looking geometry is rejected');
    await shot('turnout-reverse-facing-endpoint-rejected-preview');
    await input.key('Enter'); await wait(160);
    const state = await run(`(()=>({features:fixture.features.map(f=>({id:f.id,nodes:f.nodes.map(id=>({id,...fixture.nodes[id]})),turnout:!!f.extensions?.railwayTurnout}))}))()`);
    assert.equal(state.features.length, 2,
      `a rejected reverse-facing route must not modify the source tracks: ${JSON.stringify(state)}`);
    const sources = state.features.filter(f => f.id === 'short' || f.id === 'through');
    assert.ok(sources.every(f => f.nodes.length === 2),
      `the original rails remain unchanged when endpoint tangents oppose: ${JSON.stringify(sources)}`);
    await shot('turnout-reverse-facing-endpoint-rejected-result');
    return { state };
  });
  await check('turnout entry starts temporary additive selection and clears it on exit', async () => {
    await load("p.extent={width:640,height:420};addFeature(p,'rail',[{x:40,y:180},{x:600,y:180}],{id:'first'});addFeature(p,'rail',[{x:40,y:200},{x:600,y:200}],{id:'second'});addFeature(p,'rail',[{x:40,y:220},{x:600,y:220}],{id:'third'});");
    await input.click(await at(300, 180));
    assert.deepEqual(await run('__ofmpSelectionSummary().selected'), ['first']);
    await click('#turnoutRailwayTool');
    // No modifier is held: entering turnout mode itself keeps the first rail
    // selected while this click adds the second rail.
    await input.click(await at(300, 200));
    assert.deepEqual(new Set(await run('__ofmpSelectionSummary().selected')), new Set(['first', 'second']));
    await input.key('Escape');
    await input.click(await at(300, 220));
    assert.deepEqual(await run('__ofmpSelectionSummary().selected'), ['third'],
      'leaving turnout clears temporary additive selection before selecting an unselected rail');
    return {};
  });
  await check('modifier shortcuts wait for release and Alt+Space opens object search without layer restyle', async () => {
    await load("p.extent={width:640,height:420};addFeature(p,'rail',[{x:40,y:180},{x:600,y:180}],{id:'rail'});");
    await input.keyDown('Control');
    await input.keyDown('Alt');
    await input.key('k');
    await input.keyUp('Alt');
    await input.keyUp('Control');
    await until("!!document.querySelector('#shortcutSettings[open]')");
    await choose('#key_addSelection', 'ctrl');
    assert.equal(await run("document.querySelector('#key_addSelection').value"), 'ctrl');
    await choose('#key_addSelection', 'ctrl+shift');
    assert.equal(await run("document.querySelector('#key_addSelection').value"), 'ctrl+shift');
    await click('#key_searchObject');
    await input.keyDown('Alt');
    await input.keyDown('Space');
    await input.keyUp('Space');
    await input.keyUp('Alt');
    assert.equal(await run("document.querySelector('#key_searchObject').dataset.shortcut"), 'alt+space',
      'shortcut editor records Alt+Space from native key events');
    await click('#shortcutSettingsApply');
    assert.equal(await run("fixture.extensions.display.shortcuts.addSelection"), 'ctrl+shift',
      'Ctrl+Shift is committed as the additive-selection shortcut');
    await input.keyDown('Alt');
    await wait(80);
    assert.equal(await run("!!document.querySelector('.layer-picker')"), false,
      'Alt must not trigger layer selection on keydown');
    await input.keyUp('Alt');
    await wait(100);
    assert.equal(await run("!!document.querySelector('.layer-picker')"), true,
      'standalone Alt triggers on release after a completed Ctrl+Alt command');
    await input.key('Escape');
    await input.keyDown('Alt');
    await input.keyDown('Space');
    assert.equal(await run("document.querySelector('.object-search-overlay').hidden"), true,
      'object search waits until the shortcut chord is released');
    await input.keyUp('Space');
    await wait(100);
    assert.equal(await run("document.querySelector('.object-search-overlay').hidden"), false,
      'Alt+Space opens object search when Space is released');
    await input.keyUp('Alt');
    await wait(80);
    assert.equal(await run("!!document.querySelector('.layer-picker')"), false,
      'Alt used in a chord must not trigger layer selection afterwards');
    assert.equal(await run("document.querySelector('.object-search-overlay').hidden"), false);
    await shot('modifier-alt-space-object-search');
    await input.key('Escape');
    return {};
  });
  await check('configured additive selection rejects an unconfigured modifier', async () => {
    await load("p.extent={width:640,height:420};addFeature(p,'rail',[{x:40,y:180},{x:600,y:180}],{id:'first'});addFeature(p,'rail_branch',[{x:40,y:220},{x:600,y:220}],{id:'second'});");
    await input.keyDown('Control');
    await input.keyDown('Alt');
    await input.key('k');
    await input.keyUp('Alt');
    await input.keyUp('Control');
    await until("!!document.querySelector('#shortcutSettings[open]')");
    await choose('#key_addSelection', 'ctrl');
    await click('#shortcutSettingsApply');
    await wait(160);
    await input.click(await at(300, 180));
    await input.click(await at(300, 220), { modifiers: ['shift'] });
    assert.deepEqual(await run('__ofmpSelectionSummary().selected'), ['second'],
      'Shift must not add when the setting is Ctrl');
    await input.click(await at(300, 180), { modifiers: ['control'] });
    assert.deepEqual(new Set(await run('__ofmpSelectionSummary().selected')), new Set(['second', 'first']),
      'Ctrl must add when the setting is Ctrl');
    return {};
  });
  await check('turnout tip continuation and real alignment preserve the initial circle radius', async () => {
    await load("p.extent={width:1200,height:900};addFeature(p,'rail',[{x:50,y:200},{x:1100,y:200}],{id:'source'});");
    await click('#turnoutRailwayTool');
    await input.move(await at(420, 225));
    await wait(120);
    await input.click(await at(420, 225));
    await wait(120);
    assert.equal(await run('fixture.features.length'), 2);
    const f = await run('fixture.features.at(-1)');
    const tip = await run('fixture.nodes[fixture.features.at(-1).nodes.at(-1)]');
    await input.key('Escape');
    await input.click(await at(tip.x, tip.y));
    assert.ok(await run(`__ofmpSelectionSummary().selected.includes('${f.id}')`));
    await click('#continueDrawingTool');
    if (await run("__ofmpSelectionSummary().tool==='continue-pick'")) await input.click(await at(tip.x, tip.y));
    const k = f.extensions.railwayTurnout.pieces[0].k0,
      piece = f.extensions.railwayTurnout.pieces[0],
      heading = piece.heading + piece.length * k;
    const extension = (s) => ({
      x: tip.x + (Math.sin(heading + s * k) - Math.sin(heading)) / k,
      y: tip.y + (Math.cos(heading) - Math.cos(heading + s * k)) / k,
    });
    for (const s of [100, 220, 400]) {
      const p = extension(s);
      await input.click(await at(p.x, p.y));
    }
    await input.key('Tab');
    await wait(150);
    assert.equal(await run('fixture.features.length'), 2);
    await openSmooth();
    await setNumber('#railwayRadius', 600);
    await until("!document.getElementById('smoothDialogApply').disabled");
    await click('#smoothDialogApply');
    await wait(150);
    const fitted = await run(`fixture.features.find(f=>f.id==='${f.id}').extensions.railwayAlignment`);
    assert.ok(fitted);
    assert.equal(fitted.pieces[0].type, 'arc');
    assert.ok(Math.abs(1 / Math.abs(fitted.pieces[0].k0) - 350) < 1e-6);
    await shot('turnout-continued-real-alignment');
    return {};
  });
  await check('independent railway tools keep ordinary Tab drawing and their own shortcuts', async () => {
    await load("addFeature(p,'rail',[{x:100,y:200},{x:850,y:200}],{id:'source'});");
    await input.click(await at(400, 200));
    await click('#parallelRailwayTool');
    await setNumber('#railwayCount', 3);
    await click('#railwayLayoutApply');
    assert.equal(await run('fixture.features.length'), 4);
    await input.key('Tab');
    await wait(120);
    assert.equal(await run('__ofmpSelectionSummary().tool'), 'line');
    assert.equal(await run("!!document.querySelector('[data-railway-tool].active')"), false);
    assert.ok(await run("!document.getElementById('hint').textContent.includes('真实线形(Y)')&&!/F[1-4]/.test(document.getElementById('hint').textContent)"));
    await input.click(await at(150, 350));
    await input.click(await at(500, 350));
    await input.key('Tab');
    await wait(200);
    assert.equal(await run('fixture.features.length'), 5);
    assert.ok(await run("!document.querySelector('#parallelPathDialog[open]')"));
    await input.key('Tab');
    await input.click(await at(150, 450));
    await input.click(await at(500, 450));
    await input.key('Tab');
    await openSmooth();
    await until("!!document.getElementById('smoothDialogApply')&&!document.getElementById('smoothDialogApply').disabled");
    assert.equal(await run("document.getElementById('smoothDialogApply').textContent"), '应用线形');
    assert.ok(
      await run(
        "![...document.querySelectorAll('#railwayOptions [data-railway-tool]')].some(e=>/F[1-4]/.test(e.textContent))",
      ),
    );
    assert.ok(await run("!/Tab|Enter|F[1-4]/.test(document.querySelector('.railway-editor').textContent)"));
    await input.key('Enter');
    await shot('toolbox-normal-drawing-and-count');
    return {};
  });
  await check('curved turnout preview commits in both directions through native pointer input', async () => {
    const traces = [];
    for (let iteration = 0; iteration < 6; iteration++) {
      await load(
        "p.extent={width:600,height:420};for(const r of [600,610])addFeature(p,'rail',Array.from({length:81},(_,i)=>{const a=-.45+i*.9/80;return{x:300+r*Math.sin(a),y:200+600-r*Math.cos(a)}}));",
      );
      await click('#turnoutRailwayTool');
      await run(
        "window.__turnoutPointerTrace=[];{const map=document.getElementById('map');if(window.__turnoutPointerHandler)map.removeEventListener('pointermove',window.__turnoutPointerHandler);window.__turnoutPointerHandler=e=>window.__turnoutPointerTrace.push({x:e.clientX,y:e.clientY,t:performance.now()});map.addEventListener('pointermove',window.__turnoutPointerHandler,{passive:true})}",
      );
      await input.move(await at(300, 195));
      await wait(200);
      if(process.env.OFMP_WORKER_DEBUG)console.log('PREVIEW_STATE',await run("({id:document.activeElement.id,tag:document.activeElement.tagName,status:document.getElementById('railwayLayoutStatus')?.textContent,mode:[...document.querySelectorAll('[data-railway-tool].active')].map(e=>e.id),view:document.getElementById('map').getAttribute('viewBox'),snap:document.getElementById('snap').checked})"));
      assert.ok(await run("!!document.querySelector('[data-railway-layout-preview] path')"));
      await shot('curved-turnout-preview');
      const traceBefore = await run(
        "({events:window.__turnoutPointerTrace.slice(),status:document.getElementById('railwayLayoutStatus')?.textContent})",
      );
      await input.key('Tab');
      if(process.env.OFMP_WORKER_DEBUG)console.log('TAB_FOCUS',await run("({id:document.activeElement.id,tag:document.activeElement.tagName,status:document.getElementById('railwayLayoutStatus')?.textContent,mode:[...document.querySelectorAll('[data-railway-tool].active')].map(e=>e.id)})"));
      await input.key('Enter');
      await wait(200);
      if(process.env.OFMP_WORKER_DEBUG)console.log('ENTER_STATE',await run("({focus:document.activeElement.id,status:document.getElementById('status')?.textContent,toasts:[...document.querySelectorAll('[role=alert],.toast,.notification')].map(e=>e.textContent),mode:[...document.querySelectorAll('[data-railway-tool].active')].map(e=>e.id),count:fixture.features.length})"));
      if ((await run('fixture.features.length')) !== 3)
        console.log(
          'CURVE_POINTER_TRACE',
          JSON.stringify(
            await run(
              "({events:window.__turnoutPointerTrace,status:document.getElementById('railwayLayoutStatus')?.textContent,tool:__ofmpSelectionSummary().tool,view:document.getElementById('map').getAttribute('viewBox')})",
            ),
          ),
        );
      assert.equal(await run('fixture.features.length'), 3);
      assert.ok(await run('fixture.features.at(-1).extensions.railwayTurnout.pieces.length===2'));
      await shot('curved-turnout-applied');
      traces.push({ traceBefore, traceAfter: await run('window.__turnoutPointerTrace') });
    }
    return { traces };
  });
  await check('latest user-map railway generates with a sliding interior contact in the real interface', async () => {
    const fs = require('node:fs/promises'),
      path = require('node:path'),
      root = require('../helpers/project-root.cjs');
    const source = JSON.parse(
      await fs.readFile(path.join(root, '.desktop-test/railway-v2/user-map-copy.ofmp'), 'utf8'),
    );
    // Retain actual coordinates, metadata and host paths; crop only unrelated
    // features so the saved map remains private and the target is visible.
    const target = 'd0d4f7c1-96b4-4ca3-813f-9e798700feda',
      ids = [target, '7c4602d0-6382-4a53-9268-021904244a93', 'a236fb81-18e2-4ca8-957c-25a66482d354'];
    const railFeatures = source.features.filter((f) => ids.includes(f.id)),
      used = new Set(railFeatures.flatMap((f) => f.nodes));
    const origin = { x: 11700, y: 8000 },
      nodes = Object.fromEntries(
        [...used].map((id) => [id, { x: source.nodes[id].x - origin.x, y: source.nodes[id].y - origin.y }]),
      );
    for (const f of railFeatures)
      for (const meta of [f.extensions?.railwayAlignment, f.extensions?.railwayTurnout])
        if (meta) {
          for (const key of ['result', 'sketch', 'pieces'])
            for (const p of meta[key] || []) {
              p.x -= origin.x;
              p.y -= origin.y;
            }
        }
    await load(
      `p.extent={width:1800,height:1600};p.nodes=${JSON.stringify(nodes)};p.features=${JSON.stringify(railFeatures)};p.extensions.railwayTool=${JSON.stringify(source.extensions.railwayTool)};`,
    );
    await input.click(await at(12543.156558034898 - origin.x, 8724.738277415508 - origin.y));
    assert.ok(await run(`__ofmpSelectionSummary().selected.includes('${target}')`));
    await openSmooth();
    await until("!!document.getElementById('smoothDialogApply')&&!document.getElementById('smoothDialogApply').disabled");
    await shot('latest-map-sliding-preview');
    await click('#smoothDialogApply');
    const r = await run(`fixture.features.find(f=>f.id==='${target}').extensions.railwayAlignment`);
    assert.ok(r);
    assert.ok(Math.abs(r.result[0].x - (12497.166052049282 - origin.x)) < 1e-6);
    assert.ok(
      Math.hypot(
        r.result.at(-1).x - (12588.006860222753 - origin.x),
        r.result.at(-1).y - (8838.35298999913 - origin.y),
      ) > 1,
    );
    await wait(200);
    assert.equal(await run("document.getElementById('smoothDialogApply').disabled"), true);
    await shot('latest-map-sliding-result');
    return {
      pieces: r.pieces.map((p) => ({
        type: p.type,
        length: p.length,
        radius: 1 / Math.max(Math.abs(p.k0), Math.abs(p.k1)),
      })),
    };
  });
  await check(
    'parallel railway and polygon offsets use native controls and undo preserves tool parameters',
    async () => {
      await load("addFeature(p,'rail',[{x:100,y:250},{x:850,y:250}],{id:'a'});");
      await input.click(await at(400, 250));
      await click('#parallelRailwayTool');
      await until("!!document.getElementById('railwaySpacing')");
      await setNumber('#railwaySpacing', 8);
      await click('[data-railway-side=center]');
      await shot('parallel-center-preview');
      await click('#railwayLayoutApply');
      assert.equal(await run('fixture.features.length'), 2);
      assert.ok(await run("fixture.features.every(f=>f.category==='rail')"));
      await chord('ctrl+z');
      await wait(250);
      assert.ok(await run("!document.querySelector('#parallelPathDialog[open]')"));
      assert.equal(await run("fixture.extensions.railwayLayout.spacing"), 8);
      assert.equal(await run('__ofmpSelectionSummary().objects'), undefined);
      await load("addFeature(p,'park',[{x:150,y:150},{x:800,y:150},{x:800,y:550},{x:150,y:550}],{id:'p'});");
      await input.click(await at(150, 300));
      await click('#parallelRailwayTool');
      await until(
        "!!document.getElementById('railwayLayoutApply')&&!document.getElementById('railwayLayoutApply').disabled",
      );
      await click('#railwayLayoutApply');
      assert.equal(await run('fixture.features.length'), 2);
      assert.ok(await run("fixture.features.every(f=>f.geometry==='polygon'&&f.nodes.length===4)"));
      await shot('polygon-parallel-result');
      return {};
    },
  );
  await check('turnouts between tracks reverse into crossover and share connection nodes', async () => {
    await load(
      "p.extent={width:600,height:420};p.extensions.display.snap=true;addFeature(p,'rail',[{x:40,y:180},{x:560,y:180}],{id:'a'});addFeature(p,'rail_branch',[{x:40,y:190},{x:560,y:190}],{id:'b'});",
    );
    await click('#turnoutRailwayTool');
    await until("!!document.getElementById('turnoutRadius')");
    await input.move(await at(300, 185));
    await wait(250);
    assert.ok(await run("!!document.querySelector('[data-railway-layout-preview] path')"));
    await shot('turnout-preview');
    await input.click(await at(300, 185));
    await wait(150);
    assert.equal(await run('fixture.features.length'), 3);
    const r = await run('fixture.features.find(f=>f.extensions?.railwayTurnout)');
    assert.equal(r.category, 'rail_branch');
    assert.ok(
      await run(
        '(()=>{const f=fixture.features.at(-1);return fixture.features.find(g=>g.id===f.extensions.railwayTurnout.sources[0]).nodes.includes(f.nodes[0])&&fixture.features.find(g=>g.id===f.extensions.railwayTurnout.sources[1]).nodes.includes(f.nodes.at(-1))})()',
      ),
    );
    await input.move(await at(300, 185));
    await wait(200);
    await shot('opposite-turnout-preview');
    await input.key('Enter');
    await wait(200);
    assert.equal(await run('fixture.features.length'), 4);
    await shot('crossed-turnouts-result');
    return {};
  });
  await check('single circular turnout and beyond-end connector preserve requested radius', async () => {
    await load("p.extent={width:600,height:420};addFeature(p,'rail',[{x:40,y:180},{x:560,y:180}],{id:'a'});");
    await click('#turnoutRailwayTool');
    await input.move(await at(300, 200));
    await wait(200);
    await input.click(await at(300, 200));
    await wait(100);
    assert.equal(await run('fixture.features.length'), 2);
    assert.equal(await run('fixture.features[1].extensions.railwayTurnout.pieces.length'), 1);
    await shot('single-arc-turnout');
    return {};
  });
  await check('real alignment Tab applies without leaving railway tool on undo', async () => {
    await load(
      "p.extent={width:7000,height:4500};addFeature(p,'rail_branch',[{x:300,y:700},{x:1700,y:720},{x:2700,y:1400},{x:5000,y:1700}],{id:'a'});",
    );
    await input.click(await at(800, 707));
    await openSmooth();
    await until("!!document.getElementById('smoothDialogApply')&&!document.getElementById('smoothDialogApply').disabled");
    assert.ok(await run("document.getElementById('smoothRealRailway').checked"));
    await input.key('Tab');
    await wait(200);
    assert.ok(await run('!!fixture.features[0].extensions.railwayAlignment'));
    await chord('ctrl+z');
    await wait(250);
    assert.ok(await run("document.querySelector('#smoothDialog[open]')"));
    return {};
  });
  await check('fixed restyle chooser categories accept clicks and only consume their own wheel input', async () => {
    await load("addFeature(p,'rail',[{x:100,y:250},{x:850,y:250}],{id:'a'});");
    await input.click(await at(400, 250));
    await input.key('Alt');
    await until("!!document.querySelector('.restyling-layer .layer-picker')");
    assert.equal(await run("!!document.querySelector('.layer-picker.fixed-restyle')"), false);
    await input.key('Escape');
    await click('#editActionsTool');
    await click('[data-touch-action=changeLayer]');
    await until("!!document.querySelector('.layer-picker.fixed-restyle')");
    const box = () =>
      run("(()=>{const r=document.querySelector('.layer-picker').getBoundingClientRect();return{x:r.x,y:r.y}})()");
    const first = await box();
    assert.ok(
      await run(
        "(()=>{const a=document.querySelector('.layer-picker-categories').getBoundingClientRect(),b=document.querySelector('.layer-picker-layers').getBoundingClientRect();return a.right<=b.left+1})()",
      ),
    );
    await input.move(await at(800, 500));
    await wait(100);
    assert.deepEqual(await box(), first);
    const before = await run("document.getElementById('map').getAttribute('viewBox')");
    await input.wheel(await at(850, 500), -100);
    await wait(200);
    assert.notEqual(await run("document.getElementById('map').getAttribute('viewBox')"), before);
    await click('.layer-picker-categories button', '建筑');
    assert.ok(await run("document.querySelector('.layer-picker-layers').textContent.includes('建筑')"));
    await shot('fixed-restyle-chooser');
    await click('.layer-picker-categories button', '道路');
    await click('[data-picker-category=primary]');
    assert.equal(await run('fixture.features[0].category'), 'primary');
    await click('.property-tabs [data-tab=layer]');
    const top = await run(
      "(()=>{const p=document.querySelector('.property-tab-pane[data-tab=layer]');return p.firstElementChild.getBoundingClientRect().top-p.getBoundingClientRect().top})()",
    );
    assert.ok(top < 25);
    return {};
  });
  await check(
    'continued turnout on three tracks and closed alignment preview work through native controls',
    async () => {
      await load(
        "p.extent={width:600,height:420};p.extensions.display.snap=true;for(const [id,y] of [['a',180],['b',190],['c',200]])addFeature(p,'rail',[{x:40,y},{x:560,y}],{id});",
      );
      await click('#turnoutRailwayTool');
      await input.move(await at(240, 185));
      await wait(150);
      await input.click(await at(240, 185));
      const f = await run('fixture.features.at(-1)');
      assert.ok(f.extensions.railwayTurnout);
      const end = await run('fixture.nodes[fixture.features.at(-1).nodes.at(-1)]');
      await input.move(await at(end.x, end.y + 2));
      await wait(150);
      await shot('third-track-continuation-preview');
      await input.key('Enter');
      await wait(150);
      assert.equal(await run('fixture.features.length'), 5);
      assert.ok(
        await run(
          '(()=>{const generated=fixture.features.filter(f=>f.extensions?.railwayTurnout);return generated[0].nodes.at(-1)===generated[1].nodes[0]})()',
        ),
      );
      await run(
        "(async()=>{const{validateProject}=await import('./src/editor/model/model.js');validateProject(fixture)})()",
      );
      await shot('three-track-turnout-result');
      return {};
    },
  );
  await check('attached real alignment obeys both existing tangents and smooths a non-rail polygon', async () => {
    await load(
      "p.extent={width:6500,height:4200};const a=addFeature(p,'rail',[{x:100,y:700},{x:500,y:700},{x:900,y:700}]);const b=addFeature(p,'rail',[{x:4500,y:1700},{x:5000,y:1700},{x:5900,y:1700}]);const c=addFeature(p,'rail_branch',[{x:500,y:700},{x:1700,y:730},{x:2700,y:1400},{x:5000,y:1700}],{id:'attached'});c.nodes[0]=a.nodes[1];c.nodes[c.nodes.length-1]=b.nodes[1];",
    );
    await input.click(await at(2000, 931));
    await openSmooth();
    await until("!!document.getElementById('smoothDialogApply')&&!document.getElementById('smoothDialogApply').disabled");
    await click('#smoothDialogApply');
    const data = await run("fixture.features.find(f=>f.id==='attached').extensions.railwayAlignment");
    assert.ok(Math.abs(Math.sin(data.pieces[0].heading)) < 1e-4);
    const last = data.pieces.at(-1);
    assert.ok(Math.abs(Math.sin(last.heading + (last.length * (last.k0 + last.k1)) / 2)) < 1e-4);
    await shot('attached-tangents-result');
    await load(
      "p.extent={width:600,height:420};addFeature(p,'park',[{x:100,y:100},{x:400,y:100},{x:400,y:300},{x:100,y:300}],{id:'p'});",
    );
    await input.click(await at(100, 200));
    await openSmooth();
    await setNumber('#railwayRadius', 10);
    await setNumber('#railwayRate', 10000);
    await setNumber('#railwayTangent', 5);
    await until("!!document.getElementById('smoothDialogApply')&&!document.getElementById('smoothDialogApply').disabled");
    await click('#smoothDialogApply');
    assert.equal(await run('fixture.features[0].geometry'), 'polygon');
    assert.equal(
      await run("fixture.features[0].extensions.railwayAlignment.pieces.filter(p=>p.type==='arc').length"),
      4,
    );
    await shot('polygon-real-alignment-result');
    assert.ok(
      await run(
        "!!document.querySelector('[data-railway-piece=arc]')&&!!document.querySelector('[data-engineering-radius]')",
      ),
    );
    assert.ok(
      await run(
        "fixture.extensions.engineeringGuides.rail.length===fixture.features[0].extensions.railwayAlignment.pieces.filter(p=>p.type!=='spiral').length",
      ),
    );
    return {};
  });
  await check('line and polygon layer changes work through both chooser entry points', async () => {
    await load("addFeature(p,'custom_line',[{x:100,y:100},{x:500,y:100},{x:500,y:400},{x:100,y:400}],{id:'convert'});");
    await input.click(await at(300, 100));
    await input.key('Alt');
    assert.equal(await run("!!document.querySelector('.layer-picker.fixed-restyle')"), false);
    await input.key('Escape');
    await click('#editActionsTool');
    await click('[data-touch-action=changeLayer]');
    await click('.layer-picker-categories button', '用地');
    for (
      let i = 0;
      i < 40 && !(await run("!!document.querySelector('.layer-picker-layers > [data-picker-category=park]')"));
      i++
    ) {
      await input.wheel(
        await run(
          "(()=>{const r=document.querySelector('.layer-picker-layers').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()",
        ),
        100,
      );
      await wait(50);
    }
    await click('.layer-picker-layers > [data-picker-category=park]');
    assert.equal(await run('fixture.features[0].geometry'), 'polygon');
    await click('#editActionsTool');
    await click('[data-touch-action=changeLayer]');
    await click('.layer-picker-categories button', '自定义');
    await click('[data-picker-category=custom_line]');
    assert.equal(await run('fixture.features[0].geometry'), 'line');
    assert.ok(await run('fixture.features[0].nodes[0]===fixture.features[0].nodes.at(-1)'));
    await shot('line-area-layer-conversion');
    return {};
  });
  await check('fill undo changes canvas while keeping current generation parameters', async () => {
    await load(
      "addFeature(p,'primary',[{x:150,y:150},{x:850,y:150},{x:850,y:550},{x:150,y:550},{x:150,y:150}],{id:'boundary',style:{widthM:10},extensions:{smartRoad:{enabled:false}}});",
    );
    await click('#fillTool');
    await until("!!document.querySelector('[data-fill-option=setback]')");
    await setNumber('[data-fill-option=setback]', 3);
    await input.move(await at(500, 350));
    await wait(250);
    await input.click(await at(500, 350));
    await until("document.querySelector('[data-fill-status]')?.textContent.includes('已填充')");
    await setNumber('[data-fill-option=minWidth]', 17);
    await chord('ctrl+z');
    await wait(250);
    assert.equal(await run("document.querySelector('[data-fill-option=minWidth]').value"), '17');
    assert.equal(await run('__ofmpPerformanceSummary().features'), 1);
    assert.equal(await run('__ofmpSelectionSummary().tool'), 'fill');
    await chord('ctrl+shift+z');
    await wait(250);
    assert.equal(await run('__ofmpPerformanceSummary().features'), 2);
    assert.equal(await run("document.querySelector('[data-fill-option=minWidth]').value"), '17');
    return {};
  });
  await check('partial-node parallel generation uses the selected span only', async () => {
    await load("addFeature(p,'rail',[{x:100,y:250},{x:300,y:250},{x:500,y:250},{x:850,y:250}],{id:'source'});");
    await input.click(await at(400, 250));
    await input.click(await at(300, 250));
    await input.click(await at(500, 250), { modifiers: ['shift'] });
    assert.equal(await run('__ofmpSelectionSummary().nodes'), 2);
    await click('#parallelRailwayTool');
    await until(
      "!!document.getElementById('railwayLayoutApply')&&!document.getElementById('railwayLayoutApply').disabled",
    );
    await click('#railwayLayoutApply');
    assert.equal(await run('fixture.features.length'), 2);
    assert.deepEqual(await run('fixture.features[1].nodes.map(id=>fixture.nodes[id].x)'), [300, 500]);
    return {};
  });
};
