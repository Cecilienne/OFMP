const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const appRoot = process.env.OFMP_TEST_APP_ROOT || root;
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'smart-attached-continuation-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 120000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  if (!wc.getURL().endsWith('/index.html')) return;
  const run = code => wc.executeJavaScript(code), input = await createNativeInput(wc);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async code => { for (let i=0;i<300;i++) { if (await run(code)) return; await wait(30); } throw Error('Timeout: ' + code); };
  const at = (x,y) => run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`);
  const shot = async name => { await wait(250); await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage()).toPNG()); };
  try {
    await fs.mkdir(output,{recursive:true});win.setSize(1520,950);wc.setBackgroundThrottling(false);
    await until("typeof __ofmpLoadProjectForTest==='function'");
    const results=[];
    for(const atStart of [false,true]) {
      await run(`(async()=>{
        const {createProject,addFeature}=await import('./src/editor/model/model.js');
        const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');
        const p=createProject();p.name='Attached endpoint continuation';p.extent={width:1000,height:800};p.extensions.display.snap=false;
        const x=${atStart?500:500},target=addFeature(p,'street',[{x:50,y:300},{x:950,y:400}],{extensions:{smartRoad:{enabled:false}}});
        const attached={x,y:350,targetPath:target.nodes.map(id=>p.nodes[id]),targetId:target.id};
        const source=addFeature(p,'primary',${atStart?'[attached,{x:850,y:350}]':'[{x:100,y:350},attached]'},
          {extensions:{smartRoad:{enabled:true,mode:'divided',forwardWidth:20,backwardWidth:20,medianWidth:6}}});
        connectSmartRoadCrossings(p,source);
        window.attachedFixture=p;window.attachedSource=source.id;window.attachedTarget=target.id;
        window.attachedOriginal=Object.fromEntries(target.nodes.map(id=>[id,{...p.nodes[id]}]));
        await __ofmpLoadProjectForTest(p);
      })()`);
      const endX=atStart?320:680;
      await input.click(await at(atStart?750:200,350));
      assert.deepEqual(await run('__ofmpSelectionSummary().selected'),[await run('attachedSource')]);
      await input.move(await at(500,350));
      await until("!!document.querySelector('[data-hover-endpoint]')");
      await shot(atStart?'start-before':'end-before');
      await input.key('Tab');
      assert.equal(await run('__ofmpInputDebug().continuing.atStart'),atStart);
      await input.move(await at(endX,450));await wait(250);
      await shot(atStart?'start-preview':'end-preview');
      await input.click(await at(endX,450));await input.key('Enter');
      await until("__ofmpInputDebug().tool==='select'");
      const result=await run(`(async()=>{
        const {expectedMemberPath}=await import('./src/smart-roads/model/member-reflow.js');
        const {nearestOnPoints,measure}=await import('./src/editor/geometry/line-math.js');
        const p=attachedFixture,source=p.features.find(f=>f.id===attachedSource),target=p.features.find(f=>f.id===attachedTarget);
        return {source:source.nodes.map(id=>p.nodes[id]),targetUnchanged:Object.entries(attachedOriginal).every(([id,q])=>JSON.stringify(p.nodes[id])===JSON.stringify(q)),
          members:p.features.filter(f=>f.extensions?.smartPart?.parent===source.id).map(f=>{
            const expected=expectedMemberPath(p,source,f.extensions.smartPart),actual=f.nodes.map(id=>p.nodes[id]);
            return{id:f.id,points:actual,maxDeviation:Math.max(...actual.map(q=>nearestOnPoints(expected,q).d)),lengthError:Math.abs(measure(actual).length-measure(expected).length)};
          })};
      })()`);
      assert.equal(result.targetUnchanged,true);assert.equal(result.source.length,3);
      assert.ok(result.members.length>=2);
      for(const member of result.members){assert.ok(member.maxDeviation<1e-5,JSON.stringify(member));assert.ok(member.lengthError<1e-5);}
      await shot(atStart?'start-committed':'end-committed');
      results.push({atStart,...result});
      await input.keyDown('Control');await input.key('z');await input.keyUp('Control');
      await until("__ofmpInputDebug().featureNodes.find(f=>f.id===attachedSource).nodes===2");
      await input.keyDown('Control');await input.keyDown('Shift');await input.key('z');await input.keyUp('Shift');await input.keyUp('Control');
      await until("__ofmpInputDebug().featureNodes.find(f=>f.id===attachedSource).nodes===3");
      // Undo/redo may replace the project object, so read the editor's real
      // feature paths rather than the pre-undo fixture reference.
      assert.deepEqual(await run('__ofmpInputDebug().featureNodes.find(f=>f.id===attachedSource).points'),result.source);
    }
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify({pass:true,results},null,2));
    console.log('SMART_ATTACHED_CONTINUATION_PASS',output);clearTimeout(timer);app.exit(0);
  } catch(error) {console.error(error);await shot('failure').catch(()=>{});clearTimeout(timer);app.exit(1);}
}));
require(path.join(appRoot,'electron/main.cjs'));
