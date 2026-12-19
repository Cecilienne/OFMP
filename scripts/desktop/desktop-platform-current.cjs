const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { app } = require('electron');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'platform-current');
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc=win.webContents,input=await createNativeInput(wc),run=(code)=>wc.executeJavaScript(code);
  wc.setBackgroundThrottling(false);
  const wait=(ms=120)=>new Promise(resolve=>setTimeout(resolve,ms));
  const control=async(selector)=>input.click(await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`));
  const at=async(x,y)=>run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
  const shot=async(name,rect)=>fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage(rect)).toPNG());
  const setNumber=async(selector,value)=>{
    await run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
    await control(selector);await input.keyDown('Control');await input.key('a');await input.keyUp('Control');
    for(const text of String(value))await input.key(text,{text});await input.key('Tab');
    assert.equal(await run(`Number(document.querySelector(${JSON.stringify(selector)}).value)`),value);
  };
  const handleAt = (selector) => run(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  const stationPoints = () => run(`__ofmpInputDebug().featureNodes.find(f => f.category === 'platform_area').points`);
  const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
  const ctrl = async (key) => { await input.keyDown('Control'); await input.key(key); await input.keyUp('Control'); };
  const errors=[];wc.on('console-message',(_e,level,message)=>{if(level>=2)errors.push(message);});
  try{
    await fs.mkdir(output,{recursive:true});win.setSize(1500,950);win.setIgnoreMouseEvents(true);wc.focus();await wait(600);
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();
      p.extent={width:1000,height:600};p.extensions.display.lodEnabled=false;
      for(const y of[240,245,250,255,260,265])addFeature(p,'rail',[{x:30,y},{x:970,y}]);
      window.__platformFixture=p;await window.__ofmpLoadProjectForTest(p);})()`);
    await wait(400);
    await input.key('-');
    assert.equal(await run(`document.querySelector('#properties [data-tab=railway]').classList.contains('active')`),true);
    assert.equal(await run(`!!document.querySelector('[data-platform-param=length]')`),false);
    assert.equal(await run(`Number(document.querySelector('[data-platform-param=radius]').value)`),600);
    assert.equal(await run(`document.querySelector('#platformAutoLock').checked`),true);
    assert.equal(await run(`document.querySelector('#platformAutoLockRailway').checked`),false);
    assert.equal(await run(`document.querySelector('#platformAutoLock').closest('label').className`),'standard-checkbox-row');
    await control('#platformAutoLockRailway');
    await input.key('Escape');
    await input.key('-');
    assert.equal(await run(`document.querySelector('#platformAutoLockRailway').checked`),true);
    await control('#platformAutoLockRailway');
    await input.click(await at(100,100));
    assert.equal(await run(`document.querySelector('#platformLock svg')===null`),true);
    await input.key('Tab');await input.click(await at(350,252.5));await input.move(await at(500,252.5));await wait();
    assert.equal(await run(`document.activeElement?.id`),'platformLengthPrompt');
    await input.keyDown('Control');await input.key('z');await input.keyUp('Control');await wait();
    assert.equal(await run(`window.__ofmpInputDebug().featureNodes.filter(f=>f.category==='platform_area').length`),0);
    assert.equal(await run(`document.getElementById('platformLengthPrompt').parentElement.hidden`),true);
    assert.ok(await run(`document.querySelector('#platformRailwayTool.active')`));
    await input.click(await at(100,100));await input.key('Tab');await input.click(await at(350,252.5));await input.move(await at(650,252.5));await wait();
    assert.ok(await run(`document.querySelector('[data-platform-preview]')`));
    await shot('initial-preview');
    await control('#platformLengthPrompt');
    await input.key('3',{text:'3'});await input.move(await at(520,255));
    assert.equal(await run(`document.activeElement?.id`),'platformLengthPrompt');
    await input.key('0',{text:'0'});await input.move(await at(530,255));
    await input.key('0',{text:'0'});await input.move(await at(540,255));
    assert.equal(await run(`document.getElementById('platformLengthPrompt').value`),'300');
    assert.equal(await run(`document.getElementById('platformLengthPrompt').parentElement.hidden`),false);
    await shot('length-typed');
    await input.key('Tab');await wait(350);
    assert.equal(await run(`window.__ofmpInputDebug().featureNodes.filter(f=>f.category==='platform_area').length`),1);
    await shot('generated');
    const ends=await run(`Array.from(document.querySelectorAll('[data-platform-end]'),e=>{const p=new DOMPoint(+e.getAttribute('cx'),+e.getAttribute('cy')).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})`);
    await input.drag(ends[0],{x:ends[0].x+45,y:ends[0].y});await wait();
    await shot('endpoint-edited');
    assert.equal(await run(`document.querySelector('[data-platform-end="0"]').getAttribute('fill')`),'#d45757');
    assert.notEqual(await run(`document.querySelector('[data-platform-end="1"]').getAttribute('fill')`),'#d45757');
    const axis=await run(`(()=>{const e=document.querySelector('[data-platform-center]'),p=e.getPointAtLength(e.getTotalLength()/2).matrixTransform(document.getElementById('map').getScreenCTM());return {x:p.x,y:p.y};})()`);
    await input.click(axis);
    assert.ok(await run(`!document.querySelector('#platformUnlock').disabled`),JSON.stringify(await run(`__ofmpInputDebug().selected`)));
    assert.ok(await run(`document.querySelector('[data-platform-center]').getAttribute('stroke')==='#d45757'`));
    await input.key(']');await wait();
    assert.ok(await run(`document.querySelector('[data-platform-center]').getAttribute('stroke')==='#269b70'`),JSON.stringify(await run(`({selected:__ofmpInputDebug().selected,active:document.activeElement.id,stroke:document.querySelector('[data-platform-center]').getAttribute('stroke')})`)));
    await input.keyDown('Control');await input.key('z');await input.keyUp('Control');await wait();
    assert.ok(await run(`document.querySelector('#platformRailwayTool.active')`));
    await control('[data-platform-mode=side]');
    await control('[data-platform-shape=belly]');
    assert.match(await run(`document.querySelector('[data-platform-param=bodyLength]').parentElement.textContent`),/等宽段长度/);
    assert.match(await run(`document.querySelector('[data-platform-param=bodyShift]').parentElement.textContent`),/等宽段偏移/);
    await setNumber('[data-platform-param=bodyLength]',65);await setNumber('[data-platform-param=bodyShift]',20);
    await control('[data-platform-mode=island]');await control('[data-platform-mode=side]');
    assert.equal(await run(`Number(document.querySelector('[data-platform-param=bodyLength]').value)`),65);
    assert.equal(await run(`Number(document.querySelector('[data-platform-param=bodyShift]').value)`),20);
    await control('#platformDraw');
    await input.click(await at(450,220));await input.move(await at(650,220));await wait();await shot('side-belly-preview');
    await input.click(await at(650,220));await wait(300);
    assert.equal(await run(`window.__ofmpInputDebug().featureNodes.filter(f=>f.category==='platform_area').length`),2);
    await shot('two-platforms');
    assert.equal(await run(`document.querySelectorAll('[data-platform-body]').length`),2);
    const body=await run(`(()=>{const e=document.querySelector('[data-platform-body="0"]'),r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    const before=await run(`document.querySelector('[data-platform-body="0"]').getAttribute('x')`);
    await input.drag(body,{x:body.x-22,y:body.y+45});await wait(250);
    assert.notEqual(await run(`document.querySelector('[data-platform-body="0"]').getAttribute('x')`),before);
    assert.notEqual(await run(`Number(document.querySelector('[data-platform-param=bodyLength]').value)`),65);
    await shot('body-square-edited');
    const center=await run(`(()=>{const e=[...document.querySelectorAll('[data-platform-move]')].at(-1),p=e.getPointAtLength(e.getTotalLength()*.62).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
    const originalX=await run(`document.querySelectorAll('[data-platform-end="0"]')[1].getAttribute('cx')`);
    await input.drag(center,{x:center.x+48,y:center.y+65});await wait(250);
    assert.ok(Number(await run(`document.querySelectorAll('[data-platform-end="0"]')[1].getAttribute('cx')`))>Number(originalX)+20);
    await shot('centerline-moved');
    const centers=await run(`Array.from(document.querySelectorAll('[data-platform-center]'),e=>e.getAttribute('d'))`);
    assert.equal(centers.length,2);
    await input.key('Delete');await wait(250);
    assert.equal(await run(`window.__ofmpInputDebug().featureNodes.filter(f=>f.category==='platform_area').length`),1);
    assert.equal(await run(`document.querySelectorAll('[data-platform-center]').length`),1);
    await input.keyDown('Control');await input.key('z');await input.keyUp('Control');await wait(250);
    assert.equal(await run(`window.__ofmpInputDebug().featureNodes.filter(f=>f.category==='platform_area').length`),2);
    assert.ok(await run(`document.querySelector('#platformRailwayTool.active')`));
    await shot('delete-undone');
    await input.keyDown('Control');await input.keyDown('Shift');await input.key('z');await input.keyUp('Shift');await input.keyUp('Control');await wait(200);
    assert.equal(await run(`window.__ofmpInputDebug().featureNodes.filter(f=>f.category==='platform_area').length`),1);
    await input.keyDown('Control');await input.key('z');await input.keyUp('Control');await wait(200);
    assert.equal(await run(`window.__ofmpInputDebug().featureNodes.filter(f=>f.category==='platform_area').length`),2);
    assert.ok(await run(`document.querySelector('#platformRailwayTool.active')`));
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:600};p.extensions.display.lodEnabled=false;
      p.extensions.platformTool={mode:'island',island:{shape:'belly',minWidth:6,maxWidth:12,bodyLength:80}};
      for(const y of[240,245])addFeature(p,'rail',[{x:30,y},{x:970,y}]);await __ofmpLoadProjectForTest(p);})()`);await wait(300);await input.key('-');
    await control('#platformDraw');await input.click(await at(850,242.5));await input.move(await at(970,242.5));await wait();await control('#platformLengthPrompt');
    for(const text of '300')await input.key(text,{text});await input.key('Enter');await wait(250);
    assert.equal(await run(`document.querySelector('[data-platform-end="1"]').tagName`),'rect');
    const terminal=await run(`(()=>{const e=document.querySelector('[data-platform-end="1"]'),r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    const terminalX=await run(`Number(document.querySelector('[data-platform-end="1"]').getAttribute('x'))`);
    await input.drag(terminal,{x:terminal.x-40,y:terminal.y});await wait(250);
    const movedEnd=await run(`(()=>{const e=document.querySelector('[data-platform-end="1"]');return e.tagName==='circle'?+e.getAttribute('cx'):+e.getAttribute('x')+ +e.getAttribute('width')/2})()`);
    assert.ok(movedEnd<terminalX-15,'a terminal handle must remain draggable when it coincides with a body handle');
    await shot('terminal-node-separated');
    await input.key('Escape');
    assert.equal(await run(`!!document.querySelector('[data-platform-center]')`),false);
    await run(`(async()=>{
      const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const {platformRails,previewPlatformPlan,applyPlatformPlan}=await import('./src/editor/model/platforms.js');
      const {platformPick,PLATFORM_DEFAULTS}=await import('./src/editor/geometry/alignment/platform.js');
      const p=createProject();p.extent={width:1000,height:680};p.extensions.display.lodEnabled=false;
      const point=(angle,radius)=>({x:500+Math.sin(angle)*radius,y:620-Math.cos(angle)*radius});
      for(const radius of [415,420])addFeature(p,'rail',Array.from({length:91},(_,i)=>point(-.91+i*.02,radius)));
      const pick=platformPick(platformRails(p),point(.02,417.5));
      applyPlatformPlan(p,previewPlatformPlan(p,pick,{...PLATFORM_DEFAULTS.island,shape:'belly',length:330,bodyLength:97}));
      await __ofmpLoadProjectForTest(p);
    })()`);
    await wait(300);await input.key('-');
    const heldMetrics=[];
    for (const [selector, other, sign] of [
      ['[data-platform-body="0"]','[data-platform-body="1"]',-1],
      ['[data-platform-body="1"]','[data-platform-body="0"]',1],
      ['[data-platform-end="0"]','[data-platform-end="1"]',1],
    ]) {
      const start=await handleAt(selector), fixed=await handleAt(other), before=await stationPoints();
      await input.move(start);await input.down(start);
      const samples=[];
      for(const step of [8,16,24,32]) {
        await input.move({x:start.x+sign*step,y:start.y-12},1);await wait(55);
        samples.push(await handleAt(selector));
      }
      for (let i=1;i<samples.length;i++) assert.ok(sign*(samples[i].x-samples[i-1].x)>2,JSON.stringify({selector,samples}));
      assert.ok(sign*(samples.at(-1).x-start.x)>17,JSON.stringify({selector,start,samples}));
      const otherPosition=await handleAt(other);
      assert.ok(distance(otherPosition,fixed)<2.5,JSON.stringify({selector,otherPosition,fixed}));
      assert.deepEqual(await stationPoints(),before,'held pointer must update the preview only');
      if (sign===-1) await shot('curved-handle-held');
      await input.up({x:start.x+sign*32,y:start.y-12});await wait(160);
      const committed=await handleAt(selector), jump=distance(committed,samples.at(-1));
      assert.ok(jump<2.5,JSON.stringify({selector,jump,committed,preview:samples.at(-1)}));
      assert.notDeepEqual(await stationPoints(),before,'releasing the pointer must commit the edit');
      heldMetrics.push({selector, travel:distance(start,committed), releaseDifference:jump});
    }
    await shot('curved-handles-committed');
    await input.key('Escape');
    await run(`(async()=>{
      const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const {platformRails,previewPlatformPlan,applyPlatformPlan}=await import('./src/editor/model/platforms.js');
      const {platformPick,PLATFORM_DEFAULTS}=await import('./src/editor/geometry/alignment/platform.js');
      const p=createProject();p.extent={width:1000,height:650};p.extensions.display.lodEnabled=false;
      addFeature(p,'rail',[{x:40,y:270},{x:760,y:270}]);addFeature(p,'rail',[{x:40,y:285},{x:960,y:285}]);
      const pick=platformPick(platformRails(p),{x:365,y:277.5});
      applyPlatformPlan(p,previewPlatformPlan(p,pick,{...PLATFORM_DEFAULTS.island,shape:'belly',length:270,bodyLength:94}));
      addFeature(p,'rail',[{x:760,y:270},{x:960,y:270}]);await __ofmpLoadProjectForTest(p);
    })()`);
    await wait(250);
    const beforeJoin=await stationPoints();
    await input.click(await at(860,270));
    await input.keyDown('Shift');await input.click(await at(92,270));await input.keyUp('Shift');
    assert.equal(await run(`__ofmpInputDebug().selected.length`),2);
    await input.key('j');await wait(220);
    assert.equal(await run(`__ofmpInputDebug().featureNodes.filter(f=>f.category==='rail').length`),2);
    assert.deepEqual(await stationPoints(),beforeJoin,'joining from the continuation must not redraw the platform');
    await input.key('-');
    const endpoint=await handleAt('[data-platform-end="0"]');
    await input.drag(endpoint,{x:endpoint.x+27,y:endpoint.y+5});
    assert.notDeepEqual(await stationPoints(),beforeJoin,'a station remains editable after its original track is absorbed');
    await input.key('Escape');
    await run(`(async()=>{
      const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const p=createProject();p.extent={width:1260,height:580};p.extensions.display.lodEnabled=false;
      p.extensions.display.boxFullyInside=true;p.extensions.display.snap=false;
      p.extensions.platformTool={mode:'island',island:{shape:'belly',maxWidth:12,minWidth:6,bodyLength:126}};
      for(let i=0;i<6;i++) {
        const y=210+i*12;
        addFeature(p,'rail',[{x:50,y},{x:140,y},{x:260,y},{x:900,y},{x:1030,y},{x:1160,y},{x:1220,y}],{name:'股道'+i});
      }
      await __ofmpLoadProjectForTest(p);
    })()`);
    await wait(250);await input.key('-');
    const rails = () => run(`__ofmpInputDebug().featureNodes.filter(f=>f.name.startsWith('股道'))`);
    const platforms = () => run(`__ofmpInputDebug().featureNodes.filter(f=>f.category==='platform_area')`);
    const lineAt = (i,x) => run(`(()=>{
      const r=__ofmpInputDebug().featureNodes.find(f=>f.name==='股道${i}'), x=${x};
      for(let j=1;j<r.points.length;j++){const a=r.points[j-1],b=r.points[j];if(a.x<=x&&x<=b.x)return a.y+(b.y-a.y)*(x-a.x)/(b.x-a.x);}
      throw Error('track outside range');
    })()`);
    for(const [i, start, end] of [[0,394,738],[2,432,781],[4,365,701]]) {
      const mid=async(x)=>(await lineAt(i,x)+await lineAt(i+1,x))/2;
      await control('#platformDraw');
      await input.click(await at(start,await mid(start)));
      if(i===0){
        const overRail=await at(530,await lineAt(i,530));
        await input.move(overRail);await wait(140);
        assert.equal(await run(`!!document.querySelector('[data-platform-preview]')`),true);
        assert.equal(await run(`document.activeElement?.id`),'platformLengthPrompt');
      }
      const finish=await at(end,await mid(end));
      await input.move(finish);await wait(180);
      assert.equal(await run(`!!document.querySelector('[data-platform-preview]')`),true);
      await input.click(finish);await wait(130);
      assert.equal((await platforms()).length,i/2+1);
    }
    const axisPoint=(i)=>run(`(()=>{
      const e=document.querySelectorAll('[data-platform-center]')[${i}],p=e.getPointAtLength(e.getTotalLength()*.51).matrixTransform(document.getElementById('map').getScreenCTM());
      return{x:p.x,y:p.y};
    })()`);
    await input.click(await axisPoint(0));
    await input.keyDown('Shift');await input.click(await axisPoint(1));await input.keyUp('Shift');
    assert.deepEqual(new Set(await run(`__ofmpInputDebug().selected`)),new Set((await platforms()).slice(0,2).map(f=>f.id)));
    await input.keyDown('Shift');await input.click(await axisPoint(0));await input.keyUp('Shift');
    assert.deepEqual(await run(`__ofmpInputDebug().selected`),[(await platforms())[1].id]);
    await input.keyDown('Control');await input.key('b');await input.keyUp('Control');
    assert.ok(await run(`document.querySelector('#platformRailwayTool.active')`));
    await input.drag(await at(320,170),await at(820,310));
    assert.deepEqual(new Set(await run(`__ofmpInputDebug().selected`)),new Set((await platforms()).map(f=>f.id)),
      'complete-containment selection must include station axes and exclude rails that extend beyond the box');
    await control('[data-tool="select"]');
    await input.click(await at(140,125));
    const targetRail=(await rails())[2];
    const node=targetRail.points.find(p=>p.x>490&&p.x<518);
    assert.ok(node);
    await input.click(await at(1150,await lineAt(2,1150)));
    await input.click(await at(node.x,node.y));
    assert.equal(await run(`__ofmpInputDebug().nodeCount`),1);
    await input.key('Delete');await wait(150);
    assert.equal((await rails())[2].nodes,targetRail.nodes-1,'a deleted station-influenced sample must stay deleted');
    await input.drag(await at(1040,240),await at(630,240),{button:'middle'});
    for(let i=0;i<5;i++) await input.wheel(await at(1040,240),-100);
    const initialThroatGap=(await lineAt(3,1030))-(await lineAt(2,1030));
    const savedPlatforms=await platforms();
    for(const [i,shift] of [[2,3],[3,-3]]) {
      await input.click(await at(1150,await lineAt(i,1150)));
      const node=(await rails())[i].points.find(p=>Math.abs(p.x-1030)<.1);
      assert.ok(node);
      await input.drag(await at(node.x,node.y),await at(node.x,node.y+shift));
    }
    const tightened=(await lineAt(3,1030))-(await lineAt(2,1030));
    assert.ok(tightened<initialThroatGap-3,JSON.stringify({initialThroatGap,tightened}));
    assert.deepEqual(await platforms(),savedPlatforms,'editing the throat does not shift the station platforms');
    await input.key('\\');
    const onTrack=await at(1030,await lineAt(2,1030));
    await input.move(onTrack);await wait();
    assert.equal(await run(`!!document.querySelector('[data-railway-layout-preview]')`),false);
    await input.click(onTrack);assert.deepEqual(await run(`__ofmpInputDebug().selected`),[(await rails())[2].id]);
    await input.key('[');await input.key(']');
    const countBefore=await run(`__ofmpInputDebug().featureCount`);
    let turnoutPoint;
    for(const x of [1030,1010,1050,990,1070,970,1090]) {
      const y=(await lineAt(2,x)+await lineAt(3,x))/2;
      const point=await at(x,y);
      await input.move(point);await wait(100);
      if(await run(`!!document.querySelector('[data-railway-layout-preview]')`)){turnoutPoint=point;break;}
    }
    assert.ok(turnoutPoint,'tightened station throat must support a turnout between the neighboring rails');
    const junctionTop=await at(880,201), junctionBottom=await at(1190,282);
    await shot('constructed-station-turnout-preview',{x:Math.floor(junctionTop.x),y:Math.floor(junctionTop.y),width:Math.ceil(junctionBottom.x-junctionTop.x),height:Math.ceil(junctionBottom.y-junctionTop.y)});
    await input.click(turnoutPoint);await wait(140);
    assert.equal(await run(`__ofmpInputDebug().featureCount`),countBefore+1);
    assert.equal((await platforms()).length,3);
    const joinedRails=(await rails()).slice(2,4).map((f)=>f.points);
    const turnout=await run(`__ofmpInputDebug().featureNodes.at(-1).points`);
    const near=(p,line)=>Math.min(...line.slice(1).map((b,i)=>{
      const a=line[i],dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));
      return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
    }));
    assert.ok(joinedRails.some((line,i)=>near(turnout[0],line)<1e-6&&near(turnout.at(-1),joinedRails[1-i])<1e-6),
      'the two ends of the turnout must meet the intended neighboring tracks');
    await input.key('Escape');
    await input.click(await at(1040,190));
    await shot('constructed-station-throat',{x:Math.floor(junctionTop.x),y:Math.floor(junctionTop.y),width:Math.ceil(junctionBottom.x-junctionTop.x),height:Math.ceil(junctionBottom.y-junctionTop.y)});
    for(let i=0;i<5;i++) await input.wheel(await at(1040,240),100);
    await input.drag(await at(1040,240),await at(1040,240).then(p=>({x:p.x+240,y:p.y})),{button:'middle'});
    const wholeTop=await at(28,183),wholeBottom=await at(1240,297);
    await shot('constructed-station',{x:Math.floor(wholeTop.x),y:Math.floor(wholeTop.y),width:Math.ceil(wholeBottom.x-wholeTop.x),height:Math.ceil(wholeBottom.y-wholeTop.y)});
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');
      const p=createProject();p.extent={width:1000,height:600};p.extensions.display.lodEnabled=false;p.extensions.display.snap=false;
      for(const [i,y] of [240,245,250].entries())addFeature(p,'rail',[{x:30,y},{x:970,y}],{id:'rail'+i});
      await __ofmpLoadProjectForTest(p);})()`);
    await wait(200);await input.key('\\');
    const middleRail=await at(500,245);
    await input.click(middleRail);await input.key('[');
    await input.move(await at(495,245));await input.move(middleRail);await wait();
    assert.ok(await run(`document.querySelector('[data-railway-layout-preview]')`));
    await input.click(middleRail);await wait();
    const ignoredTest=await run(`__ofmpInputDebug().featureNodes`);
    assert.equal(ignoredTest.length,4);
    assert.equal(ignoredTest.find(f=>f.id==='rail1').nodes,2,'the ignored track must not receive a connection node');
    assert.equal(ignoredTest.find(f=>f.id==='rail0').nodes,3);
    assert.equal(ignoredTest.find(f=>f.id==='rail2').nodes,3);
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify({errors,passed:true,heldMetrics,initialThroatGap,tightened},null,2));
    assert.equal(errors.filter(e=>!e.includes('DevTools')).length,0,errors.join('\n'));
    console.log(output);clearTimeout(timeout);app.exit(0);
  }catch(e){console.error(e,errors);await shot('failure').catch(()=>{});clearTimeout(timeout);app.exit(1);}
}));
if(process.env.OFMP_PLATFORM_PACKAGE_ROOT)require(path.join(process.env.OFMP_PLATFORM_PACKAGE_ROOT,'electron','main.cjs'));
else require('../../electron/main.cjs');
