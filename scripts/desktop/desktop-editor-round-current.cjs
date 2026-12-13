const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { app } = require('electron');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(require('../helpers/project-root.cjs'), '.desktop-test', 'editor-round-current');
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 90000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, input = await createNativeInput(wc);
  wc.setBackgroundThrottling(false);
  const run = (code) => wc.executeJavaScript(code);
  const wait = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
  const point = (selector) => run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const click = async (selector) => input.click(await point(selector));
  const changeNumber = async (selector, value) => {
    await click(selector);
    await chord(['Control'],'a');
    for (const key of String(value)) await input.key(key, { text: key });
    await input.key('Tab');
  };
  const at = (x,y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(map.getScreenCTM());return{x:p.x,y:p.y}})()`);
  const chord = async (modifiers, key) => {
    for (const mod of modifiers) await input.keyDown(mod);
    await input.key(key);
    for (const mod of modifiers.slice().reverse()) await input.keyUp(mod);
  };
  const shot = async (name) => fs.writeFile(path.join(output, name+'.png'), (await wc.capturePage()).toPNG());
  const panelShot = async (name) => {
    const rect = await run(`(()=>{const r=document.querySelector('.inspector').getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.floor(r.width),height:Math.min(530,Math.floor(r.height))}})()`);
    await fs.writeFile(path.join(output, name+'.png'), (await wc.capturePage(rect)).toPNG());
  };
  const panelLayout = async (id) => {
    const layout = await run(`(()=>{const panel=document.getElementById(${JSON.stringify(id)}),actions=panel.querySelector('.button-row'),buttons=[...actions.children],bounds=actions.getBoundingClientRect();return{
      outline:getComputedStyle(panel).outlineStyle,description:!!panel.querySelector(':scope > p,.field-help,.dialog-actions'),
      labels:buttons.map(b=>b.textContent),widths:buttons.map(b=>b.getBoundingClientRect().width),
      full:Math.abs(buttons[0].getBoundingClientRect().left-bounds.left)<=1&&Math.abs(buttons.at(-1).getBoundingClientRect().right-bounds.right)<=1,
      offsets:[...panel.querySelectorAll('label:has(input[type=checkbox])')].map(label=>{const [caption,input]=label.children;return [input.getBoundingClientRect().right-bounds.right,caption.getBoundingClientRect().left-bounds.left]})}})()`);
    assert.deepEqual(layout.labels,['取消','应用']);
    assert.equal(layout.outline,'none');
    assert.equal(layout.description,false);
    assert.ok(layout.offsets.flat().every(offset=>Math.abs(offset)<=1),JSON.stringify(layout));
    assert.equal(layout.full,true,JSON.stringify(layout));
    assert.ok(Math.abs(layout.widths[0]-layout.widths[1])<1);
  };
  const resizePanel = async (width, side = 'right') => {
    const pane = side === 'right' ? '.inspector' : '.layers';
    const handle = await run(`(()=>{const r=document.querySelector('.sidebar-resizer.${side}').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,width:document.querySelector('${pane}').getBoundingClientRect().width}})()`);
    await input.drag(handle,{x:handle.x+(width-handle.width)*(side==='left'?1:-1),y:handle.y},{steps:6});
    assert.ok(Math.abs((await run(`document.querySelector('${pane}').getBoundingClientRect().width`))-width)<=1);
  };
  const errors = [];
  wc.on('console-message', (_, level, message) => { if (level === 3) errors.push(message); });
  try {
    win.setSize(1500,950); win.setIgnoreMouseEvents(true); wc.focus(); await wait(550);
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();
      p.extent={width:1000,height:620};p.extensions.display.lodEnabled=false;
      addFeature(p,'custom_line',[{x:90,y:180},{x:180,y:180},{x:260,y:180},{x:360,y:260},{x:500,y:260}],{name:'line'});
      for(const [x,y] of [[580,210],[695,270]])addFeature(p,'park',[{x,y},{x:x+220,y},{x:x+220,y:y+165},{x,y:y+165}]);
      for(let i=0;i<42;i++)addFeature(p,'bench',[{x:560,y:560}]);
      for(const y of [360,374])addFeature(p,'rail',[{x:90,y},{x:500,y}]);
      await __ofmpLoadProjectForTest(p);})()`);
    await wait(350);
    await chord(['Control','Alt'],'k');
    assert.deepEqual(await run(`['railwayDouble','railwayTurnout','railwayPlatform','railwayLock','railwayUnlock'].map(k=>document.querySelector('#key_'+k).value)`),['=','\\','-','[',']']);
    await click('#key_engineeringSpiral');await input.key('F8');
    await click('#key_draw');await input.key('F6');
    await click('#key_finish');await input.key('F7');
    await click('#shortcutSettings .dialog-close');
    assert.equal(await run(`!!document.querySelector('#key_turnoutReverse')`),false);
    await click('#parallelRailwayTool');
    assert.equal(await run(`document.querySelector('[data-railway-side=right]').getAttribute('aria-pressed')`),'true');
    for (const side of ['left','center','right','left']) {
      await input.key('=');
      assert.equal(await run(`document.querySelector('[data-railway-side=${side}]').getAttribute('aria-pressed')`),'true');
    }
    await click('#parallelRailwayTool');
    await input.key('e');await input.key('F8');
    assert.equal(await run(`document.querySelector('[data-engineering-guide=spiral]').classList.contains('active')`),true);
    assert.equal(await run(`document.querySelector('#engineeringAutoSimplifyTolerance').value`),'0.2');
    await changeNumber('#engineeringAutoSimplifyTolerance',0.35);
    await input.key('Escape');await input.key('Escape');
    await click('#turnoutRailwayTool');
    await input.move(await at(300,367));await wait(180);
    const turnoutBefore=await run(`document.querySelector('[data-railway-layout-preview]')?.innerHTML`);
    assert.ok(turnoutBefore,'turnout preview should be available for direction-key testing');
    await wc.executeJavaScript(`map.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true}))`);await wait(80);
    assert.equal(await run(`document.querySelector('[data-railway-layout-preview]')?.innerHTML`),turnoutBefore);
    await input.key('\\');await wait(100);
    assert.notEqual(await run(`document.querySelector('[data-railway-layout-preview]')?.innerHTML`),turnoutBefore);
    assert.equal(await run(`document.querySelector('#turnoutAutoSimplifyTolerance').value`),'0.35');
    await click('#turnoutAutoSimplify');
    assert.equal(await run(`document.querySelector('#turnoutAutoSimplifyTolerance').disabled`),true);
    await click('#turnoutAutoSimplify');
    await changeNumber('#turnoutAutoSimplifyTolerance',0.4);
    await click('#turnoutRailwayTool');
    await input.key('-');assert.equal(await run(`document.querySelector('#platformDraw').getAttribute('aria-pressed')`),'false');
    await input.key('-');assert.equal(await run(`document.querySelector('#platformDraw').getAttribute('aria-pressed')`),'true');
    await input.key('Tab');assert.equal(await run(`document.querySelector('#platformDraw').getAttribute('aria-pressed')`),'true');
    await input.click(await at(200,367));
    await input.move(await at(380,360));await wait();
    assert.equal(await run(`document.activeElement.id`),'platformLengthPrompt');
    assert.equal(await run(`document.querySelector('#platformAutoSimplifyTolerance').value`),'0.4');
    await input.key('F7');await wait(250);
    assert.ok(await run(`__ofmpInputDebug().featureNodes.some(f=>f.category==='platform_area')`));
    await click('#platformRailwayTool');
    await input.click(await at(300,212));
    await input.key('g');
    assert.equal(await run(`document.querySelector('#simplifyTolerance').value`),'0.2');
    await changeNumber('#simplifyTolerance',0.6);
    await click('#simplifyDialog .button-row button:first-child');
    await input.key('g');
    assert.equal(await run(`document.querySelector('#simplifyTolerance').value`),'0.6');
    await click('#simplifyDialog .button-row button:first-child');
    await input.key('h');
    assert.ok(await run(`document.querySelector('#properties [role=tab][data-tab=tools].active')`));
    assert.equal(await run(`document.querySelector('#smoothAutoSimplify').checked`),true);
    assert.equal(await run(`document.querySelector('#smoothAutoSimplifyTolerance').value`),'0.4');
    assert.equal(await run(`document.activeElement.id`),'smoothDialog');
    await panelLayout('smoothDialog');
    await shot('tools-inspector');
    await resizePanel(240);await panelLayout('smoothDialog');await panelShot('smooth-narrow');
    await click('#smoothRealRailway');await wait(350);
    assert.ok(await run(`document.querySelector('#railwayOverview')?.getBoundingClientRect().width>0&&document.querySelector('#smoothTolerance').closest('label').hidden`));
    await panelLayout('smoothDialog');await panelShot('railway-smooth-narrow');
    await click('#smoothRealRailway');
    await resizePanel(125,'left');
    await resizePanel(400);await panelLayout('smoothDialog');await panelShot('smooth-wide');
    await resizePanel(300);await resizePanel(260,'left');
    await input.key('F7');await wait(130);
    assert.equal(await run(`!!document.querySelector('#smoothDialog')`),false);
    await input.key('g');assert.ok(await run(`document.querySelector('#properties #simplifyDialog')`));
    assert.equal(await run(`document.querySelector('#simplifyTolerance').value`),'0.6');
    await panelLayout('simplifyDialog');await panelShot('simplify');
    await click('#simplifyDialog .button-row button:first-child');
    await chord(['Control'],'b');
    await input.drag(await at(565,194),await at(935,455));
    assert.equal(await run(`__ofmpInputDebug().selected.length`),2);
    await chord(['Control','Shift'],'b');
    assert.ok(await run(`document.querySelector('#properties #areaDialog')`));
    await panelLayout('areaDialog');await panelShot('area');
    await input.key('Escape');
    const snap = await run(`document.querySelector('#snap').checked`);
    await click('#snapToolbar');assert.equal(await run(`document.querySelector('#snap').checked`),!snap);
    await click('[aria-label="吸附设置"]');
    assert.equal(await run(`document.querySelector('.popup-menu').textContent.includes('启用吸附')`),false);
    assert.equal(await run(`document.querySelector('#snap').checked`),!snap);
    await input.key('Escape');
    const tool = await run(`document.querySelector('#map').dataset.tool`);
    await click('#boxToolbar');
    assert.equal(await run(`document.querySelector('.popup-menu').textContent.includes('启用框选')`),false);
    assert.equal(await run(`document.querySelector('#map').dataset.tool`),tool);
    assert.equal(await run(`document.querySelectorAll('.canvas-bar .tool-menu-arrow').length`),1);
    await input.key('Escape');
    await chord(['Control','Shift'],'m');
    for(let i=0;i<50 && !(await run(`document.querySelector('[data-check-fix]')!==null`));i++) await wait();
    const content = await point('#advancedContent');
    await input.wheel(content,620);await wait();
    const before = await run(`document.querySelector('#advancedContent').scrollTop`);
    assert.ok(before>100);
    const fix = await run(`(()=>{const content=document.querySelector('#advancedContent'),top=content.getBoundingClientRect().top;const e=[...content.querySelectorAll('[data-check-fix]')].find(b=>b.getBoundingClientRect().top>top+30);const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await input.click(fix);await wait();
    assert.ok(Math.abs((await run(`document.querySelector('#advancedContent').scrollTop`))-before)<30);
    assert.deepEqual(errors,[]);
    clearTimeout(timeout);console.log(output);app.exit(0);
  } catch (error) {
    console.error(error,errors);await shot('failure').catch(()=>{});clearTimeout(timeout);app.exit(1);
  }
}));
require(process.env.OFMP_EDITOR_PACKAGE_ROOT
  ? path.join(process.env.OFMP_EDITOR_PACKAGE_ROOT, 'electron', 'main.cjs')
  : '../../electron/main.cjs');
