import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createProject, addFeature } from '../../src/editor/model/model.js';
const root=fileURLToPath(new URL('../../',import.meta.url));
const exec=promisify(execFile);
assert.equal(process.platform,'linux');
const executable=path.resolve(process.argv[2]||path.join(root,'release/native/OFMP-linux-x64/OFMP'));
const output=await fs.mkdtemp(path.join(os.tmpdir(),'ofmp-linux-executable-'));
const profile=path.join(output,'profile');
await fs.mkdir(profile,{recursive:true});
const fixture=name=>{const p=createProject();p.name=name;p.extent={width:1000,height:800};addFeature(p,'street',[{x:100,y:350},{x:800,y:350}],{name});return p;};
const first=fixture('Linux 原生程序'),second=fixture('Linux 第二个文件');
const firstFile=path.join(output,'首个 文件.ofmp'),secondFile=path.join(output,'另一个 文件.ofmp');
await fs.writeFile(firstFile,JSON.stringify(first));await fs.writeFile(secondFile,JSON.stringify(second));
const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
const env={...process.env,XDG_CONFIG_HOME:path.join(output,'config'),XDG_CACHE_HOME:path.join(output,'cache')};
delete env.ELECTRON_RUN_AS_NODE;
let log='',ws,sequence=0;const calls=new Map();
const proc=spawn(executable,[`--remote-debugging-port=${port}`,`--user-data-dir=${profile}`,firstFile],{env,stdio:['ignore','pipe','pipe']});
const exit=new Promise((resolve,reject)=>{proc.once('error',reject);proc.once('exit',(code,signal)=>resolve({code,signal}));});
proc.stdout.on('data',d=>{log+=d;});proc.stderr.on('data',d=>{log+=d;});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<400;i++){if(proc.exitCode!==null)throw Error('App exited: '+proc.exitCode+'\n'+log);try{const v=await fn();if(v)return v;}catch(e){if(i===399)throw e;}await wait(50);}throw Error('Timeout: '+label+'\n'+log);}
let success=false;
try{
  const tab=await until(async()=>{const tabs=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();return tabs.find(t=>t.url.endsWith('/index.html'));},'actual executable renderer');
  ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
  ws.addEventListener('message',event=>{const message=JSON.parse(event.data),call=calls.get(message.id);if(call){calls.delete(message.id);if(message.error)call.reject(Error(JSON.stringify(message.error)));else call.resolve(message.result);}});
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;calls.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
  const run=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result?.value;};
  await until(()=>run(`typeof __ofmpInputDebug==='function' && __ofmpInputDebug().featureNodes.some(f=>f.id===${JSON.stringify(first.features[0].id)})`),'CLI initial file');
  await until(()=>run(`desktop.projectPath(${JSON.stringify(first.id)}).then(p=>p===${JSON.stringify(firstFile)})`),'initial file path persisted after asynchronous loading');
  await until(()=>run("!document.body.classList.contains('welcome-open')"),'editor revealed after loading');
  assert.equal(await run('navigator.platform'),'Linux x86_64');
  assert.equal(await run(`desktop.projectPath(${JSON.stringify(first.id)})`),firstFile);
  const before=await cdp('Page.captureScreenshot',{format:'png'});await fs.writeFile(path.join(output,'startup.png'),Buffer.from(before.data,'base64'));
  // A renderer screenshot omits Electron's native caption buttons. Capture
  // the X11 desktop as well so the actual window frame can be reviewed.
  await exec('import',['-window','root',path.join(output,'startup-desktop.png')]);
  const other=spawn(executable,[`--user-data-dir=${profile}`,secondFile],{env,stdio:['ignore','pipe','pipe']});
  const otherExit=new Promise((r,j)=>{other.once('exit',code=>r(code));other.once('error',j);});
  other.stdout.on('data',d=>{log+=d;});other.stderr.on('data',d=>{log+=d;});
  await until(()=>run(`__ofmpInputDebug().featureNodes.some(f=>f.id===${JSON.stringify(second.features[0].id)})`),'packaged second-instance file');
  await until(()=>run(`desktop.projectPath(${JSON.stringify(second.id)}).then(p=>p===${JSON.stringify(secondFile)})`),'second file path persisted');
  assert.equal(await otherExit,0);
  assert.equal(await run(`desktop.projectPath(${JSON.stringify(second.id)})`),secondFile);
  const recents=await run('desktop.recentFiles()');assert.ok(recents.some(r=>r.path===firstFile)&&recents.some(r=>r.path===secondFile));
  // Exercise the window manager's close request rather than calling the
  // application's IPC handler, including its normal save-on-close path.
  const windows=await exec('xdotool',['search','--onlyvisible','--pid',String(proc.pid)]);
  const windowId=windows.stdout.trim().split(/\s+/).at(-1);
  await exec('xdotool',['windowactivate','--sync',windowId]);
  await exec('xdotool',['key','--clearmodifiers','alt+F4']);
  const stopped=await Promise.race([exit,wait(10000).then(()=>null)]);assert.ok(stopped,'native close exited');assert.equal(stopped.code,0);
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify({pass:true,executable,firstFile,secondFile,exit:stopped},null,2));
  console.log('LINUX_EXECUTABLE_PASS',JSON.stringify({executable,output}));success=true;
}finally{
  ws?.close();
  if(proc.exitCode===null)proc.kill('SIGTERM');
  await fs.writeFile(path.join(output,'process.log'),log);
  if(!success)console.error('Executable evidence:',output);
}
