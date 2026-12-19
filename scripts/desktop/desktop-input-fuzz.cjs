const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");

const root = path.join(projectRoot);
const output = path.join(root, '.desktop-test', 'input-fuzz-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 120000);
const seedStart = Number(process.env.OFMP_FUZZ_SEED || 0x51a7);
const rounds = Math.max(1, Number(process.env.OFMP_FUZZ_ROUNDS || 12));
let seed = seedStart >>> 0;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
const pick = (a, b) => a + (b - a) * rand();

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const input = await createNativeInput(wc, { wait: (ms = 16) => new Promise((resolve) => setTimeout(resolve, ms)) });
  const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(code).catch((error) => {
    console.error('RUN_FAILED', code.slice(0, 500));
    throw error;
  });
  const failures = [];
  const rendererErrors = [];
  wc.on('console-message', (_, level, message) => {
    if (/Cannot read properties|TypeError|ReferenceError|Unhandled/i.test(message)) rendererErrors.push(message);
  });
  await fs.mkdir(output, { recursive: true });
  const installErrorProbe = () => run(`(()=>{if(window.__inputFuzzProbe)return;window.__inputFuzzProbe=[];window.__inputFuzzEvents=[];addEventListener('error',e=>window.__inputFuzzProbe.push(String(e.error?.stack||e.message)));addEventListener('unhandledrejection',e=>window.__inputFuzzProbe.push(String(e.reason?.stack||e.reason)));for(const t of ['pointerdown','pointermove','pointerup','pointercancel'])document.getElementById('map').addEventListener(t,e=>window.__inputFuzzEvents.push({t,x:e.clientX,y:e.clientY,buttons:e.buttons,button:e.button,target:e.target?.tagName,id:e.target?.id,smart:e.target?.closest?.('[data-smart-child]')?.dataset.smartChild,tool:document.getElementById('map').dataset.tool}),true);})()`);
  const at = (x, y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
  const setSelect = () => run(`document.querySelector('[data-tool="select"]')?.click();document.activeElement?.blur()`);
  const fixture = async (smart = false, name = '', lineMode = 'insert') => {
    const source = `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.name=${JSON.stringify(name)};p.extent={width:600,height:300};p.extensions.display={lodEnabled:false,lineDragAction:${JSON.stringify(lineMode)}};${smart ? "addFeature(p,'primary',[{x:70,y:150},{x:300,y:150},{x:530,y:150}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:12,backwardWidth:12,medianWidth:0,sideRight:true,sideWidth:8,sideGap:4}}});" : "addFeature(p,'primary',[{x:70,y:120},{x:300,y:150},{x:530,y:120}]);"}const d=new DataTransfer();d.items.add(new File([JSON.stringify(p)],'fuzz.ofmp'));const i=document.getElementById('fileOpen');i.files=d.files;i.dispatchEvent(new Event('change'))})()`;
    await run(source);
    for(let i=0;i<60;i++){ if((await run(`window.__ofmpMemoryDebug().projectName===${JSON.stringify(name)} && document.getElementById('map').dataset.tool==='select'`))) break; await wait(80); }
    // Do not start a trial while the old scene is still being replaced. The
    // stability check is intentionally independent from projectName: stale
    // SVG hit targets were another reason the old tests passed by accident.
    let previous = -1, stable = 0;
    for (let i=0;i<30 && stable<3;i++) {
      const count = await run("document.querySelectorAll('#scene path').length");
      stable = count === previous ? stable + 1 : 0; previous = count; await wait(70);
    }
    await wait(120); await setSelect(); await wait(120); await installErrorProbe();
    await run('window.__inputFuzzProbe=[];window.__inputFuzzEvents=[]');
  };
  const debug = () => run('window.__ofmpInputDebug()');
  const record = async (label, before, expected) => {
    const after = await debug();
    const probe = await run('window.__inputFuzzProbe||[]');
    if (probe.length || rendererErrors.length) failures.push({label, kind:'renderer-error', probe, rendererErrors:[...rendererErrors]});
    if (expected && !expected(after, before)) failures.push({label, kind:'state', before, after});
    return after;
  };
  const wiggleClick = async (p, dx, dy, moves = 3) => {
    await input.move(p); await wait(45); await input.down(p); await wait(22);
    for (let i=1;i<=moves;i++) { const q={x:p.x+dx*i/moves,y:p.y+dy*i/moves}; await input.move(q,1); await wait(18); }
    await input.up({x:p.x+dx,y:p.y+dy}); await wait(110);
  };
  const visibleNode = async (world, selected = false) => {
    const p = await at(world.x, world.y);
    const circle = await run(`(()=>{const es=[...document.querySelectorAll('#overlay circle[data-node]')];return es.map(e=>{const r=e.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2,fill:e.getAttribute('fill'),id:e.dataset.node}})})()`);
    return { p, circle: circle.sort((a,b)=>Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y))[0] };
  };
  try {
    // Ordinary selected-node fuzz: the offset is deliberately inside and just
    // outside the visible node marker, with a small real pointer wiggle.
    for (let i=0;i<rounds;i++) {
      const name='ordinary-'+i+'-'+seed; await fixture(false,name);
      // Select the ordinary path first: node handles are exposed for the
      // selected object, just as in an actual editing session.
      await input.click(await at(200, 137)); await wait(120);
      const before=await debug();
      const n=await visibleNode({x:300,y:150});
      const radius=pick(1.5,10.5), angle=pick(0,Math.PI*2);
      const dx=pick(-5,5), dy=pick(-5,5);
      await wiggleClick({x:n.p.x+Math.cos(angle)*radius,y:n.p.y+Math.sin(angle)*radius}, dx, dy, 2+Math.floor(rand()*4));
      await record('ordinary-node-'+i,before,(after)=>after.nodeCount>0 || after.selected.length>0);
      const finalState = await debug();
      if (finalState.featureNodes.some(f=>f.nodes!==3)) failures.push({label:'ordinary-node-'+i,kind:'unexpected-node-insert',radius,angle,wiggle:{dx,dy},state:finalState,events:await run('window.__inputFuzzEvents.slice(-20)')});
    }
    // Smart member fuzz: hit the actual painted child, then vary distance and
    // direction. This intentionally probes centreline/member overlap rather
    // than using a fixed world coordinate.
    for (let i=0;i<rounds;i++) {
      const name='smart-'+i+'-'+seed; await fixture(true,name);
      const member=await run(`(()=>{const rows=[...document.querySelectorAll('#scene [data-smart-child]')].flatMap(g=>[...g.querySelectorAll('path')].map(p=>{if(!p.getTotalLength||p.getTotalLength()<1)return null;const len=p.getTotalLength(),q=p.getPointAtLength(len/2),a=p.getPointAtLength(0),b=p.getPointAtLength(len),s=new DOMPoint(q.x,q.y).matrixTransform(p.getScreenCTM());return{id:g.dataset.smartChild,x:s.x,y:s.y,first:{x:a.x,y:a.y},last:{x:b.x,y:b.y}}}).filter(Boolean));return rows.sort((a,b)=>Math.abs(b.y-(document.getElementById('map').getBoundingClientRect().top+document.getElementById('map').getBoundingClientRect().height/2))-Math.abs(a.y-(document.getElementById('map').getBoundingClientRect().top+document.getElementById('map').getBoundingClientRect().height/2)))[0]||null})()`);
      if(!member){ failures.push({label:'smart-member-'+i,kind:'no-painted-member'}); continue; }
      const before=await debug();
      const offset=pick(-13,13), dy=pick(-7,7);
      await wiggleClick({x:member.x+offset,y:member.y+dy},pick(-5,5),pick(-5,5),2+Math.floor(rand()*4));
      const after=await record('smart-member-'+i,before,(s)=>s.selected.length>0 || s.nodeCount>0);
      if(after.featureNodes.filter(f=>f.smart).length<1) failures.push({label:'smart-member-'+i,kind:'smart-source-disappeared',state:after});
    }
    // Move-line mode is a separate real-user route. A generated carriageway
    // must first become an editable member and then move; a click-only
    // selection or a parent-centreline move is a failure.
    for (let i=0;i<rounds;i++) {
      const name='smart-move-'+i+'-'+seed; await fixture(true,name,'move');
      const member=await run(`(()=>{const map=document.getElementById('map'),inv=map.getScreenCTM().inverse();const rows=[...document.querySelectorAll('#scene [data-smart-child]')].flatMap(g=>[...g.querySelectorAll('path')].map(p=>{if(!p.getTotalLength||p.getTotalLength()<1)return null;const len=p.getTotalLength(),q=p.getPointAtLength(len/2),a=p.getPointAtLength(0),b=p.getPointAtLength(len),ctm=p.getScreenCTM(),s=new DOMPoint(q.x,q.y).matrixTransform(ctm),aw=new DOMPoint(a.x,a.y).matrixTransform(ctm).matrixTransform(inv),bw=new DOMPoint(b.x,b.y).matrixTransform(ctm).matrixTransform(inv);return{id:g.dataset.smartChild,x:s.x,y:s.y,first:{x:aw.x,y:aw.y},last:{x:bw.x,y:bw.y}}}).filter(Boolean));return rows.sort((a,b)=>Math.abs(b.y-(document.getElementById('map').getBoundingClientRect().top+document.getElementById('map').getBoundingClientRect().height/2))-Math.abs(a.y-(document.getElementById('map').getBoundingClientRect().top+document.getElementById('map').getBoundingClientRect().height/2)))[0]||null})()`);
      if(!member){ failures.push({label:'smart-move-'+i,kind:'no-painted-member'}); continue; }
      const before=await debug();
      const start={x:member.x+pick(-8,8),y:member.y+pick(-5,5)}, end={x:member.x+pick(24,44),y:member.y+pick(-10,10)};
      const delta=await run(`(()=>{const m=document.getElementById('map').getScreenCTM().inverse();const a=new DOMPoint(${start.x},${start.y}).matrixTransform(m),b=new DOMPoint(${end.x},${end.y}).matrixTransform(m);return{x:b.x-a.x,y:b.y-a.y}})()`);
      await input.drag(start,end,{steps:18});
      const after=await record('smart-move-'+i,before,(s)=>s.featureNodes.some(f=>f.part));
      const beforeSource = before.featureNodes.find(f=>f.smart), afterPart = after.featureNodes.find(f=>f.part);
      const moved = !!afterPart && [afterPart.points?.[0], afterPart.points?.at(-1)].some((q,index)=>{const base=index ? member.last : member.first;return q && base && Math.hypot(q.x-(base.x+delta.x),q.y-(base.y+delta.y))<12;});
      if(!afterPart || !moved) failures.push({label:'smart-move-'+i,kind:afterPart?'derived-path-not-moved':'derived-path-did-not-become-editable',state:after,events:await run('window.__inputFuzzEvents.slice(-30)')});
    }
    await fs.writeFile(path.join(output,'failures.json'),JSON.stringify({seed:seedStart,failures,rendererErrors,probe:await run('window.__inputFuzzProbe||[]')},null,2));
    await fs.writeFile(path.join(output,'failure.png'),(await wc.capturePage()).toPNG());
    console.log('INPUT_FUZZ_SEED',seedStart);
    console.log('INPUT_FUZZ_FAILURES',failures.length);
    for(const f of failures.slice(0,30)) console.log('INPUT_FUZZ_FAIL',JSON.stringify(f));
    console.log('INPUT_FUZZ_OUTPUT',output);
    clearTimeout(timer); app.exit(failures.length?1:0);
  } catch (error) {
    console.error('INPUT_FUZZ_FATAL',error);
    await fs.writeFile(path.join(output,'fatal.png'),(await wc.capturePage()).toPNG()).catch(()=>{});
    clearTimeout(timer); app.exit(2);
  }
}));
require("../../electron/main.cjs");
