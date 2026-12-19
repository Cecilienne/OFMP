// Record rapid touch pinches on the save currently open in Android.
// Set OFMP_CAPTURE_DIR to a fresh directory for the captured WebView frames.
// Run with Node 22+ or Electron's Node runtime against the debug APK.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { writeFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const sdk = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME ||
  path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
const adb = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const adbTarget = process.env.OFMP_ANDROID_SERIAL ? ['-s', process.env.OFMP_ANDROID_SERIAL] : [];
const command = (...args) => execFileSync(adb, [...adbTarget, ...args], { encoding: 'utf8' }).trim();
async function main() {
  let pid;
  for (let attempt = 0; attempt < 24 && !pid; attempt++) {
    try { pid = command('shell', 'pidof', 'org.ofmp.editor'); }
    catch { await wait(250); }
  }
  assert.ok(pid, 'Android editor process started');
  const port = command('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid);
  let socket;
  try {
    let editorPage;
    for (let attempt = 0; attempt < 20 && !editorPage; attempt++) {
      try {
        const response = await fetch('http://127.0.0.1:' + port + '/json/list');
        editorPage = (await response.json()).find(page => new URL(page.url).pathname === '/index.html'&&JSON.parse(page.description||'{}').visible);
      } catch { /* WebView advertises its debug socket as it finishes starting. */ }
      if (!editorPage) await wait(250);
    }
    assert.ok(editorPage, 'Android editor WebView started');
    socket = new WebSocket(editorPage.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let id = 0;
    const pending = new Map();
    const framesDir = process.env.OFMP_CAPTURE_DIR;
    assert.ok(framesDir, 'Set OFMP_CAPTURE_DIR to a fresh directory');
    mkdirSync(framesDir, { recursive: true });
    let captureIndex = 0;
    socket.addEventListener('close', () => {
      for (const request of pending.values()) request.reject(Error('Android WebView disconnected'));
      pending.clear();
    });
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data), request = pending.get(message.id);
      if(message.method==='Page.screencastFrame') {
        const {sessionId,data,metadata}=message.params;
        socket.send(JSON.stringify({id:++id,method:'Page.screencastFrameAck',params:{sessionId}}));
        writeFileSync(path.join(framesDir,String(captureIndex++).padStart(4,'0')+'.jpg'),Buffer.from(data,'base64'));
        return;
      }
      if (!request) return;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
      return reply.result.value;
    };
    const bounds=await evaluate("document.querySelector('#map').getBoundingClientRect().toJSON()");
    const x=bounds.left+bounds.width/2,y=bounds.top+bounds.height/2;
    const scale=()=>evaluate("document.querySelector('#map').getScreenCTM().a");
    const initial=await scale();
    await evaluate(`(() => {
      const scene=document.querySelector('#scene');
      window.zoomProbe={frames:0,empty:0,playing:true};
      function sample(){if(!zoomProbe.playing)return; zoomProbe.frames++;
        if(!scene.querySelector('[data-scene-geometry] path'))zoomProbe.empty++;
        requestAnimationFrame(sample);}
      requestAnimationFrame(sample);
    })()`);
    const pinch=async (a,b)=>{
      const points=d=>[{x:x-d,y,id:1},{x:x+d,y,id:2}];
      await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(a)});
      for(let i=1;i<=14;i++){
        await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(a+(b-a)*i/14)});
        await wait(14);
      }
      await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    };
    await send('Page.startScreencast',{format:'jpeg',quality:92,maxWidth:540,maxHeight:1200,everyNthFrame:1});
    const spread=Math.min(100,bounds.width/3);
    await pinch(34,spread);
    const magnified=await scale();
    assert.ok(magnified > initial * 1.2, `Expected pinch to magnify: ${initial} → ${magnified}`);
    for(let i=0;i<4;i++) { await pinch(spread,34); await pinch(34,spread); }
    await pinch(spread,34);
    await wait(500);
    const ending=await scale();
    await send('Page.stopScreencast');
    console.log('Recorded WebView frames',captureIndex);
    const frames=await evaluate("zoomProbe.playing=false;zoomProbe");
    console.log({initial,magnified,ending,...frames,devicePixelRatio:await evaluate('devicePixelRatio')});
    assert.ok(ending<magnified/1.2);
    assert.ok(frames.frames>10);
    assert.ok(captureIndex >= 2, 'WebView delivered rendered frames');
    // DOM diagnostics do not attest that the compositor presented the objects.
    // Use the captured screenshots for visual dropout detection.
  } finally {
    socket?.close();
    command('forward','--remove','tcp:'+port);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

