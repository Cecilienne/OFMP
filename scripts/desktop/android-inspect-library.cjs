const { execFileSync } = require('node:child_process');
const path = require('node:path');
const adb = path.join(process.env.LOCALAPPDATA, 'Android/Sdk/platform-tools/adb.exe');
const serial = process.env.OFMP_ANDROID_SERIAL || 'emulator-5554';
const adbCall = (...args) => execFileSync(adb, ['-s', serial, ...args], { encoding: 'utf8' }).trim();
(async () => {
  const pid = adbCall('shell', 'pidof', 'org.ofmp.editor');
  const port = adbCall('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid);
  try {
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const page = pages.find(item => new URL(item.url).pathname === '/index.html');
    if (!page) throw Error('Editor page unavailable');
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const response = new Promise(resolve => { socket.onmessage = event => resolve(JSON.parse(event.data)); });
    const expression = process.env.OFMP_PROJECT_ID
      ? `new Promise((resolve,reject)=>{const request=indexedDB.open('ofmp-project-library');request.onerror=()=>reject(request.error);request.onsuccess=()=>{const get=request.result.transaction('documents','readonly').objectStore('documents').get(${JSON.stringify(process.env.OFMP_PROJECT_ID)});get.onerror=()=>reject(get.error);get.onsuccess=()=>{try{const p=JSON.parse(get.result);resolve({id:p.id,name:p.name,features:p.features?.length,references:p.references?.map(({id,kind,name,width,height})=>({id,kind,name,width,height}))})}catch(e){reject(e)}}}})`
      : `new Promise((resolve,reject)=>{const request=indexedDB.open('ofmp-project-library');request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result;const list=db.transaction('catalog','readonly').objectStore('catalog').getAll();list.onsuccess=()=>resolve(list.result.map(({id,name,modified,planet})=>({id,name,modified,planet})));list.onerror=()=>reject(list.error)}})`;
    socket.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{awaitPromise:true,returnByValue:true,expression}}));
    const result = await response;
    if (result.result?.exceptionDetails) throw Error(result.result.exceptionDetails.text);
    console.log(JSON.stringify(result.result.result.value, null, 2));
    socket.close();
  } finally { adbCall('forward', '--remove', 'tcp:' + port); }
})().catch(error => { console.error(error); process.exitCode = 1; });
