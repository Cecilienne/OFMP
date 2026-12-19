// Exercise an in-memory copy of a saved Android map; the source record is never written.
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const { mkdirSync, writeFileSync, readFileSync } = require('node:fs');
const adb=path.join(process.env.LOCALAPPDATA,'Android/Sdk/platform-tools/adb.exe');
const serial=process.env.OFMP_ANDROID_SERIAL||'emulator-5554';
const id=process.env.OFMP_PROJECT_ID||'75b6b5f3-0826-409f-a5cb-58eb417318b6';
const command=(...args)=>execFileSync(adb,['-s',serial,...args],{encoding:'utf8'}).trim();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{const pid=command('shell','pidof','org.ofmp.editor');const port=command('forward','tcp:0','localabstract:webview_devtools_remote_'+pid);let socket;
try {const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();const page=pages.find(p=>new URL(p.url).pathname === '/index.html'&&JSON.parse(p.description||'{}').visible);if(!page)throw Error('No editor page');socket=new WebSocket(page.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject});let next=0;const pending=new Map();
const captureDir = process.env.OFMP_CAPTURE_DIR;
let captured = 0;
if (captureDir) mkdirSync(captureDir, { recursive: true });
socket.onmessage=e=>{const v=JSON.parse(e.data);
if (v.method === 'Page.screencastFrame' && captureDir) {
  const { sessionId, data } = v.params;
  socket.send(JSON.stringify({ id: ++next, method: 'Page.screencastFrameAck', params: { sessionId } }));
  writeFileSync(path.join(captureDir, String(captured++).padStart(4, '0') + '.jpg'), Buffer.from(data, 'base64'));
  return;
}
const p=pending.get(v.id);if(p){pending.delete(v.id);v.error?p.reject(Error(v.error.message)):p.resolve(v.result)}};const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))});const evaluate=async expression=>{const v=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(v.exceptionDetails)throw Error(v.exceptionDetails.exception?.description||v.exceptionDetails.text);return v.result.value};
await evaluate(`new Promise((resolve,reject)=>{const deadline=Date.now()+45000;const ready=()=>{if(typeof window.__ofmpLoadProjectForTest==='function')resolve();else if(Date.now()>deadline)reject(Error('Editor did not start'));else setTimeout(ready,100)};ready()})`);
const source = process.env.OFMP_PROJECT_FILE;
if (source) {
  const data = readFileSync(source, 'utf8');
  await evaluate('window.__ofmpAuditSave = []; true');
  for (let start = 0; start < data.length; start += 512 * 1024) {
    await evaluate(`window.__ofmpAuditSave.push(${JSON.stringify(data.slice(start, start + 512 * 1024))})`);
  }
}
const info = await evaluate(`(async () => {
  let p;
  if (${Boolean(source)}) {
    p = JSON.parse(window.__ofmpAuditSave.join(''));
    delete window.__ofmpAuditSave;
  } else {
    p = await new Promise((resolve,reject) => {
      const req = indexedDB.open('ofmp-project-library');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const get = req.result.transaction('documents', 'readonly').objectStore('documents').get(${JSON.stringify(id)});
        get.onerror = () => reject(get.error);
        get.onsuccess = () => { try { resolve(JSON.parse(get.result)); } catch (error) { reject(error); } };
      };
    });
  }
  const ref = p.references?.find(r => !r.svgMarkup && r.kind !== 'vector');
  if (!ref) throw Error('No raster image');
  p.id = 'audit-' + crypto.randomUUID();
  ref.locked = false;
  if (${process.env.OFMP_DRAG_CLEAR_AREA === '1'}) {
    const { width, height } = p.extent;
    p.features = []; p.nodes = {};
    Object.assign(ref, { x: width * .25, y: height * .25, width: width * .5, height: height * .5,
      rotation: 0, shearX: 0, shearY: 0, flipX: false, flipY: false });
  }
  p.extensions.layers ||= {};
  for (const state of ['locked', 'hidden']) {
    p.extensions.layers[state] = (p.extensions.layers[state] || []).filter(
      k => k !== 'group:图片' && k !== 'reference:' + ref.id,
    );
  }
  ref.visible = true;
  await __ofmpLoadProjectForTest(p);
  window.__dragAuditReference = ref.id;
  return { id: ref.id, name: ref.name, features: p.features.length };
})()`);
console.log('Loaded copy',JSON.stringify(info));if(process.env.OFMP_LOAD_ONLY==='1')return;
await evaluate(`document.querySelector('[data-reference-layer="'+CSS.escape(window.__dragAuditReference)+'"]')?.click()`);const selected=await evaluate('__ofmpSelectionSummary()');if(selected.referenceSelection!==info.id)throw Error('Image was not selected');
const positions=await evaluate(`(()=>{const box=document.querySelector('[data-reference-selection] [data-reference-outline]')?.getBoundingClientRect();const map=document.querySelector('#map').getBoundingClientRect();if(!box)throw Error('No image selection frame');const result=[];for(const fy of [.6,.7,.5,.8,.4,.25,.3,.2])for(const fx of [.5,.6,.4,.7,.3,.8,.2,.9]){const x=Math.round(box.left+box.width*fx),y=Math.round(box.top+box.height*fy);if(x>map.left+12&&x<map.right-20&&y>map.top+90&&y<map.bottom-65&&document.elementFromPoint(x,y)?.closest('#map'))result.push({x,y})}return result})()`);
let pos;
for (const candidate of positions) {
  await evaluate(`document.querySelector('[data-reference-layer="'+CSS.escape(window.__dragAuditReference)+'"]')?.click()`);
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...candidate,id:1}]});
  await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:candidate.x+20,y:candidate.y,id:1}]});
  if (await evaluate('__ofmpInputDebug().drag') === 'reference') { pos=candidate; break; }
  await send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
}
if(!pos)console.error("Candidate touches",positions,await evaluate("JSON.stringify({...__ofmpInputDebug(),featureNodes:[],faces:[]})"));if(!pos)throw Error('Touch did not initiate reference drag');
console.log('Reference touch',JSON.stringify(pos));
if (captureDir) await send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 540, maxHeight: 1200, everyNthFrame: 1 });
await delay(80);const imagePosition=()=>evaluate(`document.querySelector('[data-reference-id='+CSS.escape(window.__dragAuditReference)+']')?.getAttribute('x')`);const before=await imagePosition();await evaluate(`window.__initialDragImage = document.querySelector('[data-reference-id='+CSS.escape(window.__dragAuditReference)+']')`);const start=Date.now();for(let n=1;n<=30;n++){await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:pos.x+20+n*2,y:pos.y+n,id:1}]});await delay(16)}await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});console.log('Drag duration ms',Date.now()-start);const after=await imagePosition();console.log('Reference x',before,after);console.log('Image node retained',await evaluate(`window.__initialDragImage?.isConnected`));if (captureDir) {
  await delay(250);
  await send('Page.stopScreencast');
  console.log('Recorded drag frames', captured);
}
if(before==null||after==null||before===after)throw Error('Reference did not move');socket.close();
}finally{socket?.close();command('forward','--remove','tcp:'+port)}})().catch(e=>{console.error(e);process.exitCode=1});



