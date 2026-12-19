module.exports = async ({ load, run, input, at, click, shot, check, wait, setNumber }) => {
  const assert = require('node:assert/strict');
  await check('turnout cancellation respects reassigned Shift and Alt without opening other tools', async () => {
    for (const [binding, key] of [
      ['shift', 'Shift'],
      ['alt', 'Alt'],
    ]) {
      await load(
        `p.extent={width:640,height:420};p.extensions.display.snap=true;p.extensions.display.drawSnapModifier='${binding}';addFeature(p,'rail',[{x:40,y:180},{x:260,y:180}],{id:'short'});addFeature(p,'rail_branch',[{x:40,y:190},{x:600,y:190}],{id:'through'});`,
      );
      await click('#turnoutRailwayTool');
      await setNumber('#turnoutRadius', 350);
      await click('#railwayLayoutStatus');
      await input.move(await at(310, 185));
      await wait(120);
      const snapped = await run("document.querySelector('[data-railway-layout-preview] path')?.getAttribute('d')");
      assert.ok(snapped);
      await input.keyDown(key);
      await wait(100);
      assert.equal(await run("!!document.querySelector('.layer-picker')"), false);
      assert.notEqual(
        await run("document.querySelector('[data-railway-layout-preview] path')?.getAttribute('d')"),
        snapped,
      );
      await input.keyUp(key);
      await wait(100);
      assert.equal(
        await run("document.querySelector('[data-railway-layout-preview] path')?.getAttribute('d')"),
        snapped,
      );
      assert.equal(await run('fixture.features.length'), 2);
      await shot('configured-cancel-snap-' + binding);
    }
    return {};
  });
  await check('latest saved map three track corridor chooses adjacent actual rails', async () => {
    const fs = require('node:fs/promises'),
      path = require('node:path'),
      root = require('../helpers/project-root.cjs');
    const source = JSON.parse(
      await fs.readFile(path.join(root, '.desktop-test/railway-current/user-map-nov4.ofmp'), 'utf8'),
    );
    const ids = [
        'f6910a54-cea0-4122-934c-dc8fb69047df',
        'a236fb81-18e2-4ca8-957c-25a66482d354',
        'b8b06c7a-408f-4b77-b97d-789d47d32b1b',
      ],
      features = source.features.filter((f) => ids.includes(f.id)),
      used = new Set(features.flatMap((f) => f.nodes)),
      origin = { x: 13700, y: 10000 };
    assert.equal(features.length, 3);
    const nodes = Object.fromEntries(
      [...used].map((id) => [id, { x: source.nodes[id].x - origin.x, y: source.nodes[id].y - origin.y }]),
    );
    for (const f of features)
      for (const meta of [f.extensions?.railwayAlignment, f.extensions?.railwayTurnout])
        if (meta) {
          if (meta.center) {
            meta.center.x -= origin.x;
            meta.center.y -= origin.y;
          }
          for (const key of ['sketch', 'result', 'pieces'])
            for (const p of meta[key] || []) {
              p.x -= origin.x;
              p.y -= origin.y;
            }
        }
    await load(
      `p.extent={width:600,height:900};p.extensions.display.snap=true;p.nodes=${JSON.stringify(nodes)};p.features=${JSON.stringify(features)};`,
    );
    await click('#turnoutRailwayTool');
    await setNumber('#turnoutRadius', 350);
    await click('#railwayLayoutStatus');
    await input.move(await at(189.63664256489, 308.09218726066));
    await wait(180);
    await shot('actual-map-adjacent-turnout-preview');
    await input.key('Enter');
    assert.equal(await run('fixture.features.length'), 4);
    assert.deepEqual(
      new Set(await run('fixture.features.at(-1).extensions.railwayTurnout.sources')),
      new Set([ids[0], ids[1]]),
    );
    assert.ok(await run('fixture.features.at(-1).extensions.railwayTurnout.pieces.reduce((n,p)=>n+p.length,0)<150'));
    await shot('actual-map-adjacent-turnout-applied');
    return {};
  });
  await check('complex turnout chooses only the adjacent local pair in a three track yard', async () => {
    for (const y of [185, 195]) {
      await load(
        "p.extent={width:640,height:420};p.extensions.display.snap=true;for(const [id,y]of [['a',180],['b',190],['c',200]])addFeature(p,'rail',[{x:40,y},{x:600,y}],{id});addFeature(p,'rail',[{x:20,y:30},{x:620,y:30},{x:620,y:370},{x:20,y:370}],{id:'remote'});",
      );
      await click('#turnoutRailwayTool');
      await setNumber('#turnoutRadius', 350);
      await click('#railwayLayoutStatus');
      await input.move(await at(300, y));
      await wait(150);
      await shot('three-track-local-' + y);
      await input.key('Enter');
      const f = await run('fixture.features.at(-1)');
      assert.deepEqual(new Set(f.extensions.railwayTurnout.sources), new Set(y === 185 ? ['a', 'b'] : ['b', 'c']));
      const points = await run('fixture.features.at(-1).nodes.map(id=>fixture.nodes[id])');
      assert.ok(points.every((p) => p.x > 220 && p.x < 380 && p.y >= y - 5.01 && p.y <= y + 5.01));
      await input.move(await at(320, 300));
      await wait(100);
      assert.equal(await run("!!document.querySelector('[data-railway-layout-preview] path')"), false);
    }
    return {};
  });
  await check('beyond end turnout snap cancels immediately with the configured modifier', async () => {
    for (const reversed of [false, true]) {
      await load(
        `p.extent={width:640,height:420};p.extensions.display.snap=true;addFeature(p,'rail',${reversed ? '[{x:600,y:180},{x:360,y:180}]' : '[{x:40,y:180},{x:260,y:180}]'},{id:'short'});addFeature(p,'rail_branch',[{x:40,y:190},{x:600,y:190}],{id:'through'});`,
      );
      await click('#turnoutRailwayTool');
      await setNumber('#turnoutRadius', 350);
      await click('#railwayLayoutStatus');
      const x = reversed ? 310 : 310;
      await input.move(await at(x, 185));
      await wait(150);
      const before = await run("document.querySelector('[data-railway-layout-preview] path')?.getAttribute('d')");
      assert.ok(before);
      const count = await run('Object.keys(fixture.nodes).length');
      await input.keyDown('Control');
      await wait(100);
      const cancelled = await run("document.querySelector('[data-railway-layout-preview] path')?.getAttribute('d')");
      assert.notEqual(cancelled, before);
      await shot('endpoint-snap-cancelled-' + reversed);
      await input.keyUp('Control');
      await wait(100);
      assert.equal(await run('Object.keys(fixture.nodes).length'), count, 'cancel snap must not insert a node');
      assert.equal(
        await run("document.querySelector('[data-railway-layout-preview] path')?.getAttribute('d')"),
        before,
      );
      await shot('endpoint-snap-restored-' + reversed);
      await input.key('Enter');
      const f = await run('fixture.features.at(-1)');
      assert.equal(f.extensions.railwayTurnout.sources.length, 2);
      assert.ok(await run("fixture.features.find(f=>f.id==='short').nodes.includes(fixture.features.at(-1).nodes[0])"));
    }
    return {};
  });
  await check('curved three track yard generates adjacent crossovers at multiple positions', async () => {
    for (const angle of [-0.2, 0, 0.2]) {
      await load(
        "p.extent={width:640,height:420};p.extensions.display.snap=true;for(const [id,r]of [['a',600],['b',610],['c',620]])addFeature(p,'rail',Array.from({length:101},(_,i)=>{const a=-.45+i*.9/100;return{x:320+r*Math.sin(a),y:800-r*Math.cos(a)}}),{id});",
      );
      await click('#turnoutRailwayTool');
      await setNumber('#turnoutRadius', 350);
      await click('#railwayLayoutStatus');
      const q = { x: 320 + 605 * Math.sin(angle), y: 800 - 605 * Math.cos(angle) };
      await input.move(await at(q.x, q.y));
      await wait(120);
      await input.key('Tab');
      await shot('curved-adjacent-' + angle);
      await input.key('Enter');
      assert.equal(await run('fixture.features.length'), 4);
      assert.deepEqual(
        new Set(await run('fixture.features.at(-1).extensions.railwayTurnout.sources')),
        new Set(['a', 'b']),
      );
    }
    return {};
  });
  await check('grade separated middle railway never receives a connection node', async () => {
    await load(
      "p.extent={width:640,height:420};p.extensions.display.snap=true;addFeature(p,'rail',[{x:40,y:180},{x:600,y:180}],{id:'a'});addFeature(p,'rail',[{x:40,y:200},{x:600,y:200}],{id:'b'});addFeature(p,'rail',[{x:40,y:190},{x:600,y:190}],{id:'bridge',level:1,structure:'bridge'});",
    );
    await click('#turnoutRailwayTool');
    await setNumber('#turnoutRadius', 350);
    await click('#railwayLayoutStatus');
    await input.move(await at(300, 185));
    await wait(120);
    await input.key('Enter');
    assert.equal(await run('fixture.features.length'), 4);
    assert.equal(await run("fixture.features.find(f=>f.id==='bridge').nodes.length"), 2);
    assert.ok(await run("fixture.features.at(-1).level===0&&fixture.features.at(-1).structure==='ground'"));
    await shot('grade-separated-turnout');
    return {};
  });
};
