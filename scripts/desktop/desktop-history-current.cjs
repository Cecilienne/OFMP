const {app}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const root=require('../helpers/project-root.cjs'),{createNativeInput}=require('../helpers/desktop-native-input.cjs'),label=process.env.OFMP_HISTORY_LABEL||'before',output=path.join(root,'.desktop-test/refinements-2026-10-28/history-desktop-'+label);
app.setPath('userData',path.join(output,'profile'));const timer=setTimeout(()=>app.exit(2),300000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  const wc=win.webContents,input=await createNativeInput(wc),run=s=>wc.executeJavaScript(s),wait=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async s=>{for(let i=0;i<1500;i++){if(await run(s))return;await wait(20)}throw Error('Timeout '+s)};
  const click=async selector=>{const p=await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(p,{settle:0})};
  try{
    await fs.mkdir(output,{recursive:true});win.setSize(1600,1050);wc.setBackgroundThrottling(false);await until('typeof window.__ofmpLoadProjectForTest==="function"');
    const project=JSON.parse(await fs.readFile(path.join(root,'.desktop-test/refinements-2026-10-28/source.ofmp'))),original=project.name;
    await run('window.__ofmpLoadProjectForTest('+JSON.stringify(project)+')');await wait(800);
    for(let i=0;i<6;i++){await click('#projectName');await input.keyDown('Control');await input.key('a');await input.keyUp('Control');await wc.debugger.sendCommand('Input.insertText',{text:'撤销性能-'+i});await input.key('Tab');await until('document.title.includes('+JSON.stringify('撤销性能-'+i)+')')}
    await run(`(async()=>{const{HistoryCodec}=await import('./src/editor/state/history-codec.js');const capture=HistoryCodec.prototype.capture;window.auditHistoryCaptures=0;HistoryCodec.prototype.capture=function(...args){window.auditHistoryCaptures++;return capture.apply(this,args)}})()`);await wc.debugger.sendCommand('Profiler.enable');await wc.debugger.sendCommand('Profiler.start');
    const times=[];
    let undoNoops=0,redoNoops=0;
    for(let i=5;i>=0;i--){const target=i?'撤销性能-'+(i-1):original,start=performance.now();for(let tries=0;;tries++){await run('document.getElementById("undo").onclick()');const name=await run('document.getElementById("projectName").value');console.log('UNDO',i,name);if(name===target)break;if(tries>=10)throw Error('undo cannot reach '+target);undoNoops++}times.push(performance.now()-start)}
    const redo=[];
    for(let i=0;i<6;i++){const start=performance.now();for(let tries=0;;tries++){await run('document.getElementById("redo").onclick()');const name=await run('document.getElementById("projectName").value');if(name==='撤销性能-'+i)break;if(tries>=10)throw Error('redo cannot reach '+i);redoNoops++}redo.push(performance.now()-start)}
    const {profile}=await wc.debugger.sendCommand('Profiler.stop');await fs.writeFile(path.join(output,'history.cpuprofile'),JSON.stringify(profile));
    const median=a=>{const v=[...a].sort((a,b)=>a-b),i=v.length/2;return(v[Math.floor(i)]+v[Math.ceil(i)-1])/2},result={pass:true,features:project.features.length,nodes:Object.keys(project.nodes).length,undoNoops,redoNoops,captures:await run('window.auditHistoryCaptures'),undoMs:times,redoMs:redo,undoMedian:median(times),redoMedian:median(redo)};
    await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(process.env.OFMP_HISTORY_REQUIRE_CACHED==='1')assert.ok(result.captures<=1,'unchanged restored history was re-encoded '+result.captures+' times');clearTimeout(timer);app.exit(0);
  }catch(error){console.error(error.stack);clearTimeout(timer);app.exit(1)}
}));require('../../electron/main.cjs');
