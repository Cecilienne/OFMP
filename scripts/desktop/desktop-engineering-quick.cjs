const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { app } = require('electron');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'engineering-quick-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 90000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, input = await createNativeInput(wc);
  const run = (code) => wc.executeJavaScript(code);
  const wait = (ms = 140) => new Promise((resolve) => setTimeout(resolve, ms));
  const at = (x, y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(
    document.getElementById('map').getScreenCTM());return {x:p.x,y:p.y}})()`);
  const control = async (selector) => input.click(await run(`(()=>{const r=document.querySelector(
    ${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`));
  const preview = () => run(`Array.from(document.querySelectorAll('[data-engineering-quick-preview] path'), p => p.getAttribute('d'))`);
  const shot = async (name) => {
    const rect = await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();
      return {x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width)-1,height:Math.floor(r.height)-1}})()`);
    const image = await wc.capturePage(rect);
    await fs.writeFile(path.join(output, name + '.png'), image.resize({ width: 680 }).toPNG());
  };
  const load = async (reference, referenceCount = 0, direct = false) => {
    if (await run(`!document.getElementById('engineeringOptions').hidden`))
      await control('#engineeringCancel');
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;
      window.engineeringFixture=p;
      p.defaults.street={smartRoadEnabled:false};
      const lines=[[{x:70,y:400},{x:870,y:400}],[{x:400,y:100},{x:400,y:740}]];
      if(${reference}) p.extensions.engineeringGuides={road:lines.map(([a,b],i)=>({id:'base'+i,type:'line',a,b})),rail:[]};
      else lines.forEach(points=>addFeature(p,'street',points));
      if (${referenceCount}) {
        const guides=(p.extensions.engineeringGuides??={road:[],rail:[]}).road;
        for (let i=0;i<${referenceCount};i++) {
          const x=50+i%80*10,y=80+Math.floor(i/80)*5;
          guides.push({id:'many'+i,type:'line',a:{x,y},b:{x:x+8,y}});
        }
        for (let i=0;i<40;i++)
          guides.push({id:'circle'+i,type:'circle',center:{x:100+i%10*76,y:135+Math.floor(i/10)*65},radius:14});
      }
      await window.__ofmpLoadProjectForTest(p);})()`);
    if (!direct) await input.key('e');
    await input.key('q');
    assert.equal(await run(`document.querySelector('[data-engineering-guide="quick"]').classList.contains('active')`), true);
    assert.match(await run(`document.getElementById('engineeringQuickBranch').parentElement.textContent`),
      /^切换圆弧方向/);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1500, 1000);
    // Keep physical desktop input out of this fixture. DevTools still sends
    // browser-level mouse and keyboard events through the renderer.
    win.setIgnoreMouseEvents(true);
    wc.focus(); await wait(600);
    if (process.argv.includes('--reverse-radius')) {
      await load(false, 0, true);
      await input.keyDown('Control'); await input.key(','); await input.keyUp('Control'); await wait();
      const tab = await run(`(() => {
        const button=[...document.querySelectorAll('#projectSettings .form-tabs button')].find(b=>b.textContent==='道路与工程');
        const r=button.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};
      })()`);
      await input.click(tab);
      await control('#engineeringReverseRadiusInput');
      await control('#projectSettings button[type=submit]');
      assert.equal(await run('window.engineeringFixture.extensions.display.engineeringReverseRadiusInput'), true);
      await input.move(await at(150,580)); await input.click(await at(150,580));
      await input.move(await at(235,580)); await wait();
      const field = () => run(`(() => {
        const el=document.querySelector('.engineering-radius-prompt input');
        return [el.value,el.selectionStart,el.selectionEnd,document.activeElement===el];
      })()`);
      for (const [i, key] of [...'005'].entries()) {
        await input.key(key, {text:key});
        await input.move(await at(235+i,580)); await wait(55);
      }
      assert.deepEqual(await field(),['500',0,0,true]);
      await input.key('Backspace');
      assert.deepEqual(await field(),['00',0,0,true]);
      await input.key('6',{text:'6'});
      assert.deepEqual(await field(),['600',0,0,true]);
      await shot('reverse-radius');
      console.log(JSON.stringify({ output, field:await field() }));
      clearTimeout(timeout);app.exit(0);return;
    }
    if (process.argv.includes('--radius-queue') || process.argv.includes('--preview-options')) {
      const disableAutomatic = process.argv.includes('--preview-options');
      await load(false, 0, true);
      if (disableAutomatic) {
        await input.keyDown('Control'); await input.key(','); await input.keyUp('Control'); await wait();
        await control('#projectSettings .form-tabs button:nth-child(2)');
        const switches = await run(`(() => {
          const keys=['quickPreviewContinuations','quickPreviewArcToLine','quickPreviewSameArc','quickPreviewReverseArc','quickPreviewLineToArc'];
          const tabs=[...document.querySelectorAll('#projectSettings .form-tabs button')].map(b=>b.textContent);
          window.quickPreviewSwitches=keys.map(id=>document.getElementById(id));
          return {tabs,checked:quickPreviewSwitches.map(input=>input.checked)};
        })()`);
        assert.ok(switches.tabs.includes('道路与工程'));
        assert.ok(!switches.tabs.includes('道路') && !switches.tabs.includes('工程'));
        assert.deepEqual(switches.checked,[true,true,false,true,true]);
        await control('#quickPreviewContinuations');
        assert.equal(await run(`quickPreviewSwitches.slice(1).every(input=>!input.closest('label').getClientRects().length)`),true);
        await control('#projectSettings button[type=submit]');
        assert.equal(await run('engineeringFixture.extensions.display.quickPreviewContinuations'),false);
      }
      await input.click(await at(150, 580));
      await input.move(await at(235, 580));
      await wait();
      const field = () => run(`(() => {
        const input=document.querySelector('.engineering-radius-prompt input');
        return {value:input.value,focused:document.activeElement===input,
          selection:[input.selectionStart,input.selectionEnd],
          hidden:input.parentElement.hidden};
      })()`);
      const arcs = () => run(`[...document.querySelectorAll('[data-engineering-quick-arc] path[d*="A"]')]
        .map(p=>Math.round(+p.getAttribute('d').match(/A([0-9.]+)/)[1]))`);
      const type = async (keys, x, y) => {
        for (const [i, key] of [...keys].entries()) {
          await input.key(key, key === ' ' ? { code:'Space',text:' ' } : { text:key });
          await input.move(await at(x+i*2,y+i));
          await wait(55);
        }
      };
      assert.deepEqual(await arcs(), disableAutomatic ? [] : [90,90]);
      await type(' 500', 231, 574);
      assert.deepEqual(await arcs(), [500,500]);
      assert.equal((await field()).value, ' 500');
      await shot('straight-next-radius');
      await input.click(await at(235,580));
      assert.deepEqual(await field(), {value:'500',focused:true,selection:[3,3],hidden:false});
      await type(' 600', 340, 620);
      assert.deepEqual(await arcs(), [600,600]);
      assert.equal((await field()).value, '500 600');
      assert.equal(await run(`(() => {
        const ray=document.querySelector('[data-engineering-quick-ray]');
        return Boolean(ray && !ray.hasAttribute('stroke-dasharray'));
      })()`), !disableAutomatic);
      await shot('arc-next-radius');
      await input.click(await at(355,624));
      assert.deepEqual(await field(), {value:'600',focused:true,selection:[3,3],hidden:false});
      await input.move(await at(540,670)); await wait();
      assert.ok((await preview()).some(path=>/A\s*600[, ]/.test(path)), JSON.stringify(await preview()));
      await input.key('Enter');
      const radii = await run(`window.engineeringFixture.extensions.engineeringGuides.road
        .filter(g=>g.type==='arc').map(g=>g.radius)`);
      assert.equal(radii.length,1);
      assert.ok(Math.abs(radii[0]-500) < 1e-6);
      console.log(JSON.stringify({ output, savedRadius:radii[0], carriedRadius:600 }));
      clearTimeout(timeout); app.exit(0); return;
    }
    if (process.argv.includes('--linked-guides')) {
      await load(false);
      await input.click(await at(150, 400));
      await input.move(await at(300, 470));
      await wait(240);
      const visibleExit = await run(`(() => {
        const exit=document.querySelector('[data-engineering-quick-exit]');
        const ray=exit?.querySelector('[data-engineering-quick-ray]');
        const end=ray?.getPointAtLength(ray.getTotalLength());
        const rect=map.getBoundingClientRect();
        const b=end?.matrixTransform(map.getScreenCTM());
        return {transition:exit?.querySelectorAll('path').length>=2,
          reachesOutside:!!b&&(b.x<rect.left||b.x>rect.right||b.y<rect.top||b.y>rect.bottom)};
      })()`);
      assert.deepEqual(visibleExit, {transition:true,reachesOutside:true});
      await shot('exit-preview');
      await load(false);
      await input.click(await at(150, 400));
      await input.move(await at(400, 650)); await wait(240);
      await input.click(await at(400, 650), { count:2 });
      await wait(270);
      const saved = async () => run("window.engineeringFixture.extensions.engineeringGuides.road");
      let guides = await saved();
      const supports = guides.filter(g => g.sourcePath);
      const spirals = guides.filter(g => g.type === 'spiral');
      assert.equal(supports.length, 2);
      assert.equal(spirals.length, 2);
      assert.ok(spirals.every(g => guides.some(a=>a.id===g.from)&&guides.some(b=>b.id===g.to)));
      const arc = guides.find(g=>g.type==='arc');
      const center = await at(arc.center.x, arc.center.y);
      await input.drag(center, await at(arc.center.x+3, arc.center.y+3), { steps: 8 });
      guides = await saved();
      assert.ok(guides.filter(g=>g.type==='spiral').every(g=>!g.invalid),
        JSON.stringify(guides.filter(g=>g.type==='spiral').map(g=>[g.id,g.invalid])));
      assert.ok(guides.filter(g=>g.type==='spiral').some(g=>JSON.stringify(g.points)!==
        JSON.stringify(spirals.find(before=>before.id===g.id).points)));
      await shot('edited-linked-guides');
      await input.key('Enter');
      const state = await run('window.__ofmpInputDebug()');
      assert.equal(state.featureCount, 3);
      const built = state.featureNodes.at(-1);
      assert.ok(built.points.length > 10);
      const endpoints = [built.points[0], built.points.at(-1)];
      assert.ok(Math.abs(built.points[0].y - 400) <= .001, JSON.stringify({endpoints,
        contacts:guides.filter(g=>g.contacts).map(g=>g.contacts)}));
      assert.ok(Math.abs(built.points.at(-1).x - 400) <= .001, JSON.stringify(endpoints));
      assert.ok(Math.abs(built.points[0].x-150) < 50 && Math.abs(built.points.at(-1).y-650)<50);
      const horizontal = supports.find(({a,b}) => a.y === b.y);
      const fromHorizontal = guides.find(g => g.type === 'spiral' && g.from === horizontal.id);
      await input.drag(await at(98, 400), await at(98, 396), { steps: 8 });
      const afterLineDrag = (await saved()).find(g => g.id === fromHorizontal.id);
      assert.equal(afterLineDrag.from, horizontal.id);
      assert.ok(!afterLineDrag.invalid && Math.abs(afterLineDrag.points[0].y - 396) < 0.5,
        'the spiral must follow the dragged reference line');
      await load(false, 1600);
      await input.click(await at(150, 400));
      const before = await run(`(() => {
        const paint=document.querySelector('[data-engineering-references]');
        window.retainedReferences=[...paint.children];
        window.retainedRadii=[...document.querySelectorAll('[data-engineering-radius]')];
        window.engineeringScene=document.querySelector('#scene').firstElementChild;
        return paint.children.length;
      })()`);
      assert.ok(before >= 1500);
      for (let i=0;i<20;i++) await input.move(await at(300+i*4,470+i));
      await wait(200);
      const retained = await run(`(() => {
        const paint=document.querySelector('[data-engineering-references]');
        const labels=[...document.querySelectorAll('[data-engineering-radius]')];
        return window.retainedReferences.every((item,i)=>item===paint.children[i]) &&
          labels.length>0 && window.retainedRadii.every((item,i)=>item===labels[i]) &&
          window.engineeringScene===document.querySelector('#scene').firstElementChild;
      })()`);
      assert.ok(retained, 'moving the preview must retain the existing reference and map SVG nodes');
      console.log(JSON.stringify({ output, supports: supports.length, spirals: spirals.length,
        nodes: built.points.length, retainedReferenceNodes: before }));
      clearTimeout(timeout); app.exit(0);
      return;
    }
    for (const outer of [false, true]) {
      await load(outer);
      if (outer) {
        await control('#engineeringQuickBranch');
        await input.key('End');
        if (await run("document.activeElement?.id === 'engineeringQuickBranch'")) await input.key('Enter');
        assert.equal(await run("document.getElementById('engineeringQuickBranch').value"), 'large');
      }
      const a = outer ? [400, 350] : [150, 400], b = outer ? [485, 400] : [400, 650];
      await input.click(await at(...a));
      await control('#properties [data-tab=style]');
      assert.equal(await run("document.getElementById('engineeringOptions').hidden"), false);
      await control('#properties [data-tab=engineering]');
      await input.move(await at(...b));
      await wait();
      const arc = (await preview()).find((d) => d.includes('A'));
      assert.ok(arc, JSON.stringify(await preview()));
      assert.match(arc, outer ? /A[\d.]+,[\d.]+ 0 1 / : /A[\d.]+,[\d.]+ 0 0 /);
      await shot(outer ? 'outer-preview' : 'short-preview');
      await input.click(await at(...b), { count: outer ? 1 : 2 });
      if (outer) await input.key('Tab');
      await wait();
      assert.equal(await run(`document.querySelector('[data-engineering-guide="quick"]').classList.contains('active')`), false);
      assert.ok(await run(`document.querySelectorAll('[data-engineering-handle]').length`) >= 3,
        JSON.stringify(await run(`[window.__ofmpInputDebug().tool, document.getElementById('engineeringPhase').textContent,
          document.querySelector('[data-engineering-overlay]')?.innerHTML.slice(0,500)]`)));
      await input.key('Enter'); await wait();
      const state = await run('window.__ofmpInputDebug()');
      const drawn = state.featureNodes.find((feature) => state.selected.includes(feature.id));
      assert.ok(drawn?.points.length > 12, JSON.stringify(state.selected));
      const close = (p, q) => Math.hypot(p.x - q[0], p.y - q[1]) < 1.5;
      if (outer) {
        assert.ok(Math.abs(drawn.points[0].x - a[0]) < 1e-4);
        assert.ok(drawn.points[0].y < a[1] - 5, 'hide the tangent already on the vertical support');
      } else {
        assert.ok(Math.abs(drawn.points[0].y - a[1]) < 1e-4);
        assert.ok(Math.abs(drawn.points[0].x - a[0]) < 45, JSON.stringify(drawn.points[0]));
      }
      if (outer) assert.ok(close(drawn.points.at(-1), b), JSON.stringify(drawn.points.at(-1)));
      else {
        assert.ok(Math.abs(drawn.points.at(-1).x - b[0]) < 1e-4);
        assert.ok(Math.abs(drawn.points.at(-1).y - b[1]) < 45);
      }
    }
    await load(true);
    await input.click(await at(150, 400));
    await input.move(await at(390, 650));
    await wait();
    const end = () => run(`+document.querySelector('[data-engineering-quick-preview] circle:last-child').getAttribute('cx')`);
    assert.ok(Math.abs(await end() - 400) < 1e-5);
    await input.keyDown('Control');
    await input.move(await at(390, 650));
    assert.ok(Math.abs(await end() - 390) < 1.5);
    await input.keyUp('Control');
    assert.ok(Math.abs(await end() - 400) < 1e-5);
    await input.click(await at(390, 650));
    await input.key('Escape');
    assert.equal(await run(`document.querySelector('[data-engineering-guide="quick"]').classList.contains('active')`), false);
    assert.ok(await run(`document.querySelectorAll('[data-engineering-handle]').length`) > 0);
    await load(false);
    await input.click(await at(150, 200));
    await input.click(await at(300, 200));
    await input.move(await at(450, 295));
    await wait();
    assert.ok(await run(`(() => {const field=document.querySelector('.engineering-radius-prompt input');
      return document.activeElement===field && field.selectionStart===0 && field.selectionEnd===field.value.length;
    })()`));
    for (const [digit, expected, target] of [
      ['5', '5', [435, 195]], ['0', '50', [450, 215]], ['0', '500', [460, 242]],
    ]) {
      await input.key(digit, { text: digit });
      await input.move(await at(...target));
      await wait();
      assert.deepEqual(await run(`(() => {const root=document.querySelector('.engineering-radius-prompt'), field=root.querySelector('input');
        return [root.hidden,document.activeElement===field,field.value];
      })()`), [false, true, expected]);
    }
    await input.move(await at(475, 280));
    await wait();
    assert.ok((await preview()).some((d) => Math.abs(+/A([\d.]+),/.exec(d)?.[1] - 500) < 1e-6),
      JSON.stringify(await preview()));
    await shot('locked-radius');
    await input.click(await at(475, 280));
    await input.key('Enter');
    assert.ok(await run(`[...document.querySelectorAll('[data-engineering-overlay] path[stroke="#1378a1"]')]
      .some(path=>Math.abs(+/A([\\d.]+),/.exec(path.getAttribute('d'))?.[1]-500)<1e-6)`));
    await load(false);
    for (const q of [[120, 180], [240, 180]]) await input.click(await at(...q));
    await input.move(await at(320, 248));
    await wait();
    assert.ok(await run(`[...document.querySelectorAll('[data-engineering-overlay] text[fill="#c78a16"]')]
      .some(node=>node.textContent==='!')`), 'tight preview displays a yellow warning');
    await input.click(await at(320, 248));
    await input.key('Enter');
    assert.ok(await run(`[...document.querySelectorAll('[data-engineering-warning]')]
      .some(node=>node.dataset.engineeringWarning.includes('小于最小半径 90.0 m'))`));
    await input.key('Enter');
    assert.ok(await run('window.__ofmpInputDebug().featureCount===3'));
    await load(true);
    await input.click(await at(165, 230));
    await input.move(await at(370, 400));
    await wait();
    assert.match((await preview()).join(' '), /^M[^A]+L[^A]+$/);
    assert.equal((await preview()).length, 1);
    await input.click(await at(370, 400));
    await input.move(await at(355, 381));
    await wait();
    assert.ok((await preview()).length >= 2, 'a backward click still previews a continuation');
    assert.ok(!(await run("document.getElementById('engineeringStatus').textContent")).includes('没有'));
    await input.click(await at(355, 381));
    await input.key('Enter');
    await input.key('Enter');
    assert.ok(await run('window.__ofmpInputDebug().featureCount===1'));
    await load(true);
    await input.click(await at(65, 170));
    await input.click(await at(200, 170));
    const edge = await run(`(async()=>{
      const line=document.querySelector('[data-engineering-quick-preview] path[opacity="1"]');
      const a=line.getPointAtLength(line.getTotalLength()), rate=1/3600, k=Math.sqrt(Math.PI*rate);
      const {eulerEnd}=await import('./src/editor/geometry/engineering-connector.js');
      const spiral=eulerEnd({x:a.x,y:a.y,angle:0},k/rate,0,k);
      return eulerEnd(spiral,.45/k,k,k);
    })()`);
    let first, prior, changedRate = false;
    for (const offset of [-3, -2, -1, 0, 1, 2, 3, 4]) {
      await input.move(await at(edge.x - offset * Math.sin(edge.angle), edge.y + offset * Math.cos(edge.angle)));
      await wait(80);
      const shape = await run(`(() => {
        const paths=[...document.querySelectorAll('[data-engineering-quick-preview] path[opacity="0.7"]')];
        if(!paths.length) return null;
        const last=paths.at(-1), end=last.getPointAtLength(last.getTotalLength());
        return {x:end.x,y:end.y,length:paths.reduce((sum,p)=>sum+p.getTotalLength(),0),
          status:document.getElementById('engineeringStatus').textContent};
      })()`);
      assert.ok(shape, `missing preview at ${offset} m`);
      first ??= shape;
      changedRate ||= shape.status.includes('曲率变化率');
      if (prior) {
        assert.ok(Math.hypot(shape.x-prior.x, shape.y-prior.y) < 4.5, JSON.stringify({ prior, shape }));
        assert.ok(Math.abs(shape.length-prior.length) < 8, JSON.stringify({ prior, shape }));
      }
      prior = shape;
    }
    assert.ok(changedRate, 'the sweep entered a fallback with an adjusted rate');
    assert.ok(Math.hypot(prior.x-first.x, prior.y-first.y) > 3, 'preview continues to follow the pointer');
    await input.key('Escape');
    await load(false);
    for (const q of [[100, 130], [250, 130], [450, 198]]) await input.click(await at(...q));
    const fixed = () => run(`Array.from(document.querySelectorAll(
      '[data-engineering-quick-preview] path[opacity="1"]'), p => p.getAttribute('d'))`);
    const before = await fixed();
    assert.equal(before.length, 3);
    const oldRadius = +/A([\d.]+),/.exec(before.at(-1))[1];
    for (const [key, value] of [['radius', '140'], ['rate', '800'], ['tangent', '70']]) {
      const selector = '#engineeringQuick-' + key;
      await control(selector);
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text: value });
      await input.key('Tab');
      assert.equal(await run(`document.querySelector('${selector}').value`), value);
    }
    await input.move(await at(730, 105));
    await wait();
    assert.deepEqual(await fixed(), before, 'parameter changes preserve committed pieces');
    const next = await run(`Array.from(document.querySelectorAll('[data-engineering-quick-preview] path[opacity="0.7"]'),
      p => ({ d:p.getAttribute('d'), length:p.getTotalLength() }))`);
    assert.equal(next.length, 4, JSON.stringify(next));
    assert.ok(Math.abs(next[0].length - 1 / oldRadius / 0.0008) < 0.03, JSON.stringify(next));
    assert.ok(Math.abs(next[1].length - 70) < 0.01, JSON.stringify(next));
    assert.ok(Math.abs(next[2].length - 1 / 140 / 0.0008) < 0.03, JSON.stringify(next));
    assert.ok(Math.abs(+/A([\d.]+),/.exec(next[3].d)?.[1] - 140) < 1e-6, next[3].d);
    await shot('settings-changed-mid-drawing');
    await input.click(await at(730, 105));
    await input.key('Escape');
    assert.ok(await run(`document.querySelectorAll('[data-engineering-handle]').length`) >= 7);
    for (const circularStart of ['circle', 'arc']) {
      await control('#engineeringCancel');
      const fixture = await run(`(async()=>{
        const {createProject}=await import('./src/editor/model/model.js');
        const {eulerEnd}=await import('./src/editor/geometry/engineering-connector.js');
        const {quickGuide}=await import('./src/editor/geometry/engineering-quick.js');
        const p=createProject();p.extent={width:1000,height:800};
        const a={x:220,y:250,angle:.2,curvature:.0025},k=.006,endK=.0032,q=1/3600;
        const first=eulerEnd(a,(k-a.curvature)/q,a.curvature,k);
        const arc=eulerEnd(first,150,k,k);
        const b={...eulerEnd(arc,(k-endK)/q,k,endK),curvature:endK};
        const terminal={...eulerEnd(b,30,endK,endK+q*30),curvature:endK+q*30};
        const radial=a.angle-Math.PI/2;
        const guide={id:'c',type:${JSON.stringify(circularStart)},radius:400,
          center:{x:a.x-400*Math.cos(radial),y:a.y-400*Math.sin(radial)},
          clockwise:true,startAngle:radial-.22,endAngle:radial+.08};
        p.extensions.engineeringGuides={road:[guide,
          {id:'s',...quickGuide({start:b,end:terminal,length:30},1)}],rail:[]};
        await window.__ofmpLoadProjectForTest(p);return {a,b};
      })()`);
      await input.key('e'); await input.key('q');
      await input.click(await at(fixture.a.x, fixture.a.y));
      await input.move(await at(fixture.b.x, fixture.b.y)); await wait();
      const paths = await preview();
      assert.ok(paths.length >= 3 && paths.some((d) => d.includes('A')), JSON.stringify(paths));
      await shot(circularStart + '-to-spiral');
      await input.click(await at(fixture.b.x, fixture.b.y));
      await input.key('Enter'); await input.key('Enter');
      const state = await run('window.__ofmpInputDebug()');
      const drawn = state.featureNodes.find((feature) => state.selected.includes(feature.id));
      assert.ok(drawn?.points.length > 10, JSON.stringify(state));
    }
    for (const [side, oneway, forward] of [
      ['right', 'no', true], ['left', 'no', false], ['right', '-1', false],
    ]) {
      await control('#engineeringCancel');
      await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');
        const p=createProject();p.extent={width:1000,height:800};
        p.extensions.display={...p.extensions.display,lodEnabled:false,drivingSide:${JSON.stringify(side)}};
        p.defaults.street={smartRoadEnabled:false};
        addFeature(p,'street',[{x:70,y:400},{x:870,y:400}],{properties:{oneway:${JSON.stringify(oneway)}}});
        p.extensions.engineeringGuides={road:[
          {id:'leg',type:'line',a:{x:150,y:400},b:{x:210,y:400}},
          {id:'turn',type:'arc',center:{x:210,y:500},radius:100,startAngle:-Math.PI/2,endAngle:0,clockwise:true}
        ],rail:[]};
        await window.__ofmpLoadProjectForTest(p);})()`);
      await input.key('e');
      await input.key('F5');
      await input.drag(await at(130, 380), await at(325, 520));
      await control('[data-engineering-guide="path"]');
      const state = await run('window.__ofmpInputDebug()');
      const drawn = state.featureNodes.find((feature) => state.selected.includes(feature.id));
      assert.ok(drawn?.points.length > 6, JSON.stringify(state));
      assert.equal(drawn.points[0].x < drawn.points.at(-1).x, forward, `${side}/${oneway}`);
    }
    const rate = await run(`(() => {
      const row = [...document.querySelectorAll('.engineering-editor label')]
        .find((label) => label.textContent.includes('最大曲率变化率'));
      return { label: row.textContent, value: row.querySelector('input').valueAsNumber };
    })()`);
    assert.match(rate.label, /10⁻⁶ m⁻²/);
    assert.ok(rate.value > 1 && rate.value < 1000, JSON.stringify(rate));
    await load(false);
    await control('#engineeringQuickAutoPath');
    for (const q of [[140, 170], [270, 170]]) await input.click(await at(...q));
    await input.key('Enter');
    assert.equal((await run('window.__ofmpInputDebug()')).featureCount, 3);
    await control('#engineeringCancel');
    await input.click(await at(190, 400));
    await input.move(await at(64, 393)); await wait();
    await input.key('Control');
    const inserted = await run('window.__ofmpInputDebug()');
    assert.ok(inserted.featureNodes[0].points.some((p) => Math.hypot(p.x-64,p.y-393)<2),
      JSON.stringify(inserted.featureNodes[0].points));
    assert.ok(inserted.featureNodes[0].points.some((p) => p.x === 70 && p.y === 400),
      'Ctrl adds a new node even when its projection hits the original endpoint');
    await input.move(await at(110, 360));
    await input.key('Shift');
    const moved = await run('window.__ofmpInputDebug()');
    assert.ok(moved.featureNodes[0].points.some((p) => Math.hypot(p.x-110,p.y-360)<2),
      'a Shift tap moves the nearest node a visible distance to the cursor');
    await input.keyDown('Control'); await input.key('f'); await input.keyUp('Control');
    assert.ok(await run("document.getElementById('freeTransformTool').classList.contains('active')"),
      JSON.stringify(await run('window.__ofmpInputDebug()')));
    assert.ok(await run("document.querySelector('#properties [data-tab=transform]')"));
    await input.key('Escape');
    assert.ok(!(await run("!!document.querySelector('#properties [data-tab=transform]')")));
    await control('#simplifyTool');
    assert.ok(await run("!!document.querySelector('body > #simplifyDialog.floating-dialog[open]')"));
    assert.equal(await run("getComputedStyle(document.querySelector('#simplifyDialog input[type=range]')).appearance"), 'none');
    assert.equal(await run("document.querySelectorAll('.tool-subbar').length"), 0);
    await fs.writeFile(path.join(output, 'restored-dialog.png'), (await wc.capturePage()).toPNG());
    await input.key('Escape');
    assert.ok(!(await run("!!document.querySelector('#simplifyDialog[open]')")));
    const toolbarSize = await run("(() => {const r=document.getElementById('simplifyTool').getBoundingClientRect();return [r.width,r.height]})()");
    assert.ok(toolbarSize[0] === 26 || toolbarSize[0] === 20);
    assert.ok(await run("!!document.querySelector('#tools #editActionsTool')"));
    await control('#editActionsTool');
    const actions = await run("[...document.querySelectorAll('#toolbarEditActions button')].map(b=>b.dataset.touchAction)");
    assert.equal(actions.length, 9);
    assert.ok(!actions.some(a=>['touchMoveObjects','selectAll','clearSelection','duplicate'].includes(a)));
    assert.equal(await run("document.querySelector('#toolbarEditActions').textContent.trim()"), '');
    await fs.writeFile(path.join(output, 'edit-grid.png'), (await wc.capturePage()).toPNG());
    await input.key('Escape');
    await control('#parallelRailwayTool');
    assert.ok(await run("!!document.querySelector('body > #parallelPathDialog.floating-dialog[open] #railwaySpacing')"));
    await input.key('Escape');
    await control('#turnoutRailwayTool');
    assert.ok(await run("!!document.querySelector('#properties #turnoutRadius')"));
    await input.key('Escape');
    await input.click(await at(210, 620));
    await input.key('e');
    assert.ok(await run("!!document.getElementById('engineeringOutputLock')"));
    const engineeringWidth = await run("document.querySelector('.engineering-editor input[type=number]').getBoundingClientRect().width");
    await control('#properties [data-tab=style]');
    assert.ok(await run("!document.getElementById('engineeringOptions').hidden"));
    await control('#properties [data-tab=engineering]');
    assert.equal(await run("document.querySelector('.engineering-editor input[type=number]').getBoundingClientRect().width"), engineeringWidth);
    await input.key('Alt');
    assert.ok(await run("!!document.querySelector('.layer-picker.restyling, body.restyling-layer .layer-picker')"));
    await input.key('ArrowUp');
    const nextLayer = await run(`document.querySelector('[data-picker-category].current')?.dataset.pickerCategory`);
    assert.ok(nextLayer);
    await input.key('Enter');
    const title = await run(`import('./src/editor/model/model.js').then(({category})=>category(${JSON.stringify(nextLayer)}).name)`);
    const outputLayer = await run("document.querySelector('.engineering-output-layer').textContent");
    assert.ok(outputLayer.includes(title), JSON.stringify({ nextLayer, title, outputLayer }));
    await control('#engineeringCancel');
    await control('#fillTool');
    assert.ok(await run("!!document.querySelector('#properties [data-fill-type=land]')"));
    await control('#properties [data-fill-type=scatter]');
    assert.ok(await run("!!document.querySelector('#properties [data-scatter-category]')"));
    assert.ok(await run("!!document.querySelector('#properties [data-tab=fill]')"));
    await control('#properties [data-fill-type=land]');
    assert.ok(await run("!!document.querySelector('#properties [data-fill-layer]')"));
    assert.ok(await run("!!document.querySelector('#properties [data-tab=fill]')"));
    await fs.writeFile(path.join(output, 'restored-controls.png'), (await wc.capturePage()).toPNG());
    win.setSize(1100, 900);
    await wait(300);
    assert.ok(await run("document.querySelector('.canvas-bar').classList.contains('compact-icons')"));
    assert.ok(await run("(() => {const a=document.querySelector('#tools').getBoundingClientRect(),b=document.querySelector('.canvas-bar > div:last-child').getBoundingClientRect();return a.right<=b.left+1})()"));
    assert.equal(win.getMinimumSize()[0], 0);
    await fs.writeFile(path.join(output, 'compact-toolbar.png'), (await wc.capturePage()).toPNG());
    win.setSize(1500, 1000);
    await wait(200);
    const toolsMenu = await run("(() => {const r=[...document.querySelectorAll('.menu-bar > button')].find(b=>b.textContent==='工具').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");
    await input.click(toolsMenu);
    const commands = await run("[...document.querySelectorAll('.popup-menu button')].map(b=>b.textContent)");
    const positions = ['测量','简化节点','平滑线形','面布尔运算','生成接入道','生成渠化道','生成环岛','生成复线','生成道岔','工程绘制','智能填充'].map(name=>commands.findIndex(text=>text.includes(name)));
    assert.ok(positions.every((position,index)=>position>=0 && (!index || position>positions[index-1])));
    const roundabout = await run("(() => {const r=[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('生成环岛')).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");
    await input.click(roundabout);
    await wait(150);
    assert.ok(await run("!!document.querySelector('#properties [data-panel=junction] input')"));
    await input.key('Escape');
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};addFeature(p,'primary',[{x:100,y:400},{x:850,y:400}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',sideLeft:true,sideRight:true}}});await __ofmpLoadProjectForTest(p)})()`);
    await input.click(await at(200,400));
    await wait(150);
    const pairs = await run("[...document.querySelectorAll('#properties .smart-toggle-pair')].map(e=>[...e.children].map(l=>{const r=l.getBoundingClientRect();return{x:r.x,y:r.y,h:r.height}}))");
    assert.equal(pairs.length, 3);
    assert.ok(pairs.every(([a,b])=>Math.abs(a.y-b.y)<1 && Math.abs(a.h-b.h)<1));
    const fieldHeight = await run("document.querySelector('#properties [data-smart-road=mainWidth]').getBoundingClientRect().height");
    assert.ok(pairs.every(([a])=>Math.abs(a.h-fieldHeight)<1), JSON.stringify({pairs,fieldHeight}));
    await fs.writeFile(path.join(output, 'paired-road-options.png'), (await wc.capturePage()).toPNG());
    console.log(output);
    clearTimeout(timeout);
    app.exit(0);
  } catch (error) {
    console.error(error);
    await shot('failure').catch(() => {});
    clearTimeout(timeout);
    app.exit(1);
  }
}));
if (process.env.OFMP_QUICK_PACKAGE_ROOT) require(path.join(process.env.OFMP_QUICK_PACKAGE_ROOT, 'electron', 'main.cjs'));
else require('../../electron/main.cjs');
