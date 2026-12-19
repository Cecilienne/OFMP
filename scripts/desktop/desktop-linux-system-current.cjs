// Run under a real Linux X11 session (or Xvfb + a window manager).
// Native GTK dialogs are operated through xdotool; renderer input uses CDP.
const {app,dialog,clipboard,nativeImage}=require('electron');
const fs=require('node:fs/promises'),sync=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict'),{execFile,spawn}=require('node:child_process');
const {promisify}=require('node:util'),exec=promisify(execFile);
const root=require('../helpers/project-root.cjs');
const appRoot=process.env.OFMP_LINUX_APP_ROOT||root;
const output=process.env.OFMP_LINUX_TEST_OUTPUT||path.join(root,'.desktop-test/linux-system');
const restore=process.argv.includes('--restore'),child=process.argv.includes('--second-instance');
app.setPath('userData',path.join(output,'profile'));
if(child){require(path.join(appRoot,'electron/main.cjs'));return;}
assert.equal(process.platform,'linux');
const rows=[],events=[],errors=[];
const report=()=>sync.writeFileSync(path.join(output,restore?'restore-results.json':'results.json'),JSON.stringify({rows,events,errors,platform:process.platform,versions:process.versions,appRoot},null,2));
const timer=setTimeout(()=>{console.error('LINUX_SYSTEM_TIMEOUT');app.exit(2);},240000);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(fn,description)=>{for(let i=0;i<400;i++){if(await fn())return;await wait(50);}throw Error('Timeout: '+description);};
let nativeDialog=null,plan=null;
for(const method of ['showSaveDialog','showOpenDialog']){
  const original=dialog[method].bind(dialog);
  dialog[method]=async(...args)=>{
    if(plan){const next=plan;plan=null;return next;}
    const options=args.at(-1)||{};
    const title=method==='showSaveDialog'?'OFMP Linux Save Test':'OFMP Linux Open Test';
    const pending=original(...args.slice(0,-1),{...options,title});
    nativeDialog={title,method};
    try{return await pending;}finally{nativeDialog=null;}
  };
}
const nativeChoose=async(file)=>{
  await until(()=>!!nativeDialog,'native dialog request');
  const title=nativeDialog.title;
  await until(async()=>{try{const r=await exec('xdotool',['getactivewindow','getwindowname']);return r.stdout.includes(title);}catch{return false;}},title);
  events.push({nativeDialog:title,path:file??'cancel'});
  if(file==null){await exec('xdotool',['key','--clearmodifiers','Escape']);return;}
  clipboard.writeText(file);
  await exec('xdotool',['key','--clearmodifiers','ctrl+l']);await wait(100);
  await exec('xdotool',['key','--clearmodifiers','ctrl+a']);
  await exec('xdotool',['key','--clearmodifiers','ctrl+v']);await wait(100);
  await exec('xdotool',['key','--clearmodifiers','Return']);
  // GTK Open may first resolve the location entry and select the matching
  // file; a second activation accepts that file rather than the location.
  await wait(600);
  if(nativeDialog){
    const active=await exec('xdotool',['getactivewindow','getwindowname']);
    if(active.stdout.includes(title))await exec('xdotool',['key','--clearmodifiers','Return']);
  }
};
app.on('browser-window-created',(_,win)=>{
  const wc=win.webContents;
  for(const name of ['minimize','restore','maximize','unmaximize','enter-full-screen','leave-full-screen','focus','blur','close','closed'])win.on(name,()=>events.push(name));
  wc.on('render-process-gone',(_,detail)=>errors.push(detail));
  wc.once('did-finish-load',async()=>{
    if(!wc.getURL().endsWith('/index.html'))return;
    const run=code=>wc.executeJavaScript(code).catch(error=>{console.error('Renderer expression:',code.slice(0,300));throw error;});
    const {createNativeInput}=require('../helpers/desktop-native-input.cjs');
    const input=await createNativeInput(wc);
    const click=async selector=>{
      const point=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await input.click(point);
    };
    const chord=async(key,shift=false)=>{await input.keyDown('Control');if(shift)await input.keyDown('Shift');await input.key(key);if(shift)await input.keyUp('Shift');await input.keyUp('Control');};
    const debug=()=>run('__ofmpInputDebug()');
    const state=()=>run('JSON.stringify(__ofmpInputDebug().featureNodes)');
    const check=async(name,fn)=>{console.log('START',name);await fn();rows.push({name,pass:true});report();console.log('PASS',name);};
    const shot=async name=>{await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');await wait(100);await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage()).toPNG());};
    try{
      await fs.mkdir(output,{recursive:true});await until(()=>run("typeof __ofmpLoadProjectForTest==='function'"),'editor API');
      win.setSize(1400,950);wc.setBackgroundThrottling(false);
      if(restore){
        const expected=JSON.parse(await fs.readFile(path.join(output,'expected.json'),'utf8'));
        await check('normal window close persists edits, history and settings across restart',async()=>{
          await until(async()=>{const s=await debug();return s.featureCount===expected.count;},'startup recovery');
          assert.equal(await state(),expected.state);
          assert.deepEqual(await run('desktop.readNameLibrary()'),expected.names);
          const recovered=await run('desktop.recover()');
          assert.equal(JSON.parse(recovered.data).features.length,expected.count);
          const history=await run(`desktop.loadHistory(${JSON.stringify(expected.id)},true)`);
          assert.ok(history,'history is readable after restart');
          const before=(await debug()).featureCount;
          await chord('z');await until(async()=> (await debug()).featureCount<before,'undo recovered edit');
          await chord('z',true);await until(async()=> (await debug()).featureCount===before,'redo recovered edit');
          await shot('restored');
        });
        clearTimeout(timer);report();win.close();return;
      }
      const data=await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.name='Linux 中文项目';p.extent={width:1000,height:800};p.extensions.display.snap=false;p.defaults.street={smartRoadEnabled:false};addFeature(p,'street',[{x:150,y:350},{x:850,y:350}],{name:'保存与打开'});window.linuxFixture=p;await __ofmpLoadProjectForTest(p);return JSON.stringify(p);})()`);
      const project=JSON.parse(data),first=path.join(output,"地图 α with spaces ' #.ofmp"),second=path.join(output,'另存为 Map.ofmp');
      const initial=await state();
      await check('native save dialog and Ctrl+S write a Unicode filename',async()=>{
        await chord('s');await nativeChoose(first);
        await until(async()=>{try{return JSON.parse(await fs.readFile(first,'utf8')).id===project.id;}catch{return false;}},'saved file');
        assert.equal(await run(`desktop.projectPath(${JSON.stringify(project.id)})`),first);
      });
      await check('native Save As changes the target and preserves the original',async()=>{
        await chord('s',true);await nativeChoose(second);
        await until(async()=>await run(`desktop.projectPath(${JSON.stringify(project.id)})`)===second,'Save As target');
        assert.equal(JSON.parse(await fs.readFile(first,'utf8')).features.length,1);
      });
      await check('native open cancellation preserves the current document',async()=>{
        await chord('o');await nativeChoose(null);await until(()=>!nativeDialog,'dialog canceled');
        assert.equal(await state(),initial);
      });
      await check('native open reads the file and binds subsequent saves',async()=>{
        await chord('o');await nativeChoose(first);
        await until(async()=>await run(`desktop.projectPath(${JSON.stringify(project.id)})`)===first,'opened path');
        assert.equal(await state(),initial);
      });
      await check('real clipboard text and image round trips retain Unicode and pixels',async()=>{
        const text='中文 α emoji 🗺️\nLinux clipboard';await run(`desktop.writeClipboard(${JSON.stringify(text)})`);
        assert.equal(clipboard.readText(),text);assert.equal(await run('desktop.readClipboard()'),text);
        const bitmap=Buffer.alloc(16*16*4,0x88);for(let i=3;i<bitmap.length;i+=4)bitmap[i]=255;
        const image=nativeImage.createFromBitmap(bitmap,{width:16,height:16});clipboard.writeImage(image);
        const uri=await run('desktop.readClipboardImage()');assert.ok(uri.startsWith('data:image/png;base64,'));
        assert.deepEqual(nativeImage.createFromDataURL(uri).getSize(),{width:16,height:16});
        await fs.writeFile(path.join(output,'导入 图片.png'),image.toPNG());
      });
      await check('export writes UTF-8 SVG and binary PNG through real file dialogs',async()=>{
        const svg=await run("import('./src/editor/render/render.js').then(m=>m.exportSVG(linuxFixture,1000))");
        const dest=path.join(output,'导出 地图.svg'),pending=run(`desktop.save('map.svg',${JSON.stringify(svg)})`);
        await nativeChoose(dest);assert.equal(await pending,true);assert.equal(await fs.readFile(dest,'utf8'),svg);
        const image=await wc.capturePage(),png=image.toDataURL(),file=path.join(output,'导出 地图.png');
        const binary=run(`desktop.save('map.png',${JSON.stringify(png)})`);await nativeChoose(file);assert.equal(await binary,true);
        assert.deepEqual(await fs.readFile(file),image.toPNG());
      });
      await check('Chromium file input reads a real Linux PNG and imports it',async()=>{
        await run("document.getElementById('fileImport').addEventListener('change',e=>{window.linuxImportedPath=desktop.filePath(e.target.files[0]);},{capture:true,once:true});null");
        const doc=await wc.debugger.sendCommand('DOM.getDocument');
        const {nodeId}=await wc.debugger.sendCommand('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#fileImport'});
        const file=path.join(output,'导入 图片.png');
        await wc.debugger.sendCommand('DOM.setFileInputFiles',{nodeId,files:[file]});
        await until(()=>run("document.getElementById('importDialog').open"),'image import dialog');
        assert.equal(await run('linuxImportedPath'),file);
        await click('#confirmImport');
        await until(()=>run("!document.getElementById('importDialog').open"),'imported image');
        await chord('s');
        await until(async()=>JSON.parse(await fs.readFile(first,'utf8')).references.length===1,'saved imported image');
      });
      await check('SVG relative image lookup uses POSIX paths and encoded spaces',async()=>{
        const png=await fs.readFile(path.join(output,'导入 图片.png'));
        const svgFile=path.join(output,'导入.svg');await fs.writeFile(svgFile,'<svg xmlns="http://www.w3.org/2000/svg"/>');
        const uri=await run(`desktop.svgImage(${JSON.stringify(svgFile)},${JSON.stringify(encodeURIComponent('导入 图片.png'))})`);
        assert.deepEqual(Buffer.from(uri.split(',')[1],'base64'),png);
      });
      await check('GeoTIFF decoding crosses Electron IPC without losing coordinates or elevations',async()=>{
        const {writeArrayBuffer}=await import('geotiff');
        const values=Array.from({length:16},(_,i)=>i*10);
        // geotiff's writer emits these array values as 8-bit samples; the
        // declared sample width must match the generated raster bytes.
        const bytes=writeArrayBuffer(values,{width:4,height:4,BitsPerSample:[8],SampleFormat:[1],SamplesPerPixel:1,PhotometricInterpretation:1,
          ModelPixelScale:[0.01,0.01,0],ModelTiepoint:[0,0,0,120,31,0],GTModelTypeGeoKey:2,GeographicTypeGeoKey:4326});
        const file=path.join(output,'高程 测试.tif');await fs.writeFile(file,Buffer.from(bytes));
        const result=await run(`desktop.decodeGeoTIFF(${JSON.stringify(Buffer.from(bytes).toString('base64'))},'terrain')`);
        assert.deepEqual(result.geo.size,[4,4]);assert.deepEqual(Array.from(result.values),values);
        assert.equal(result.geo.origin[0],120);assert.equal(result.geo.origin[1],31);
      });
      await check('failed save and corrupt import preserve the last valid file and binding',async()=>{
        const before=await fs.readFile(first,'utf8'),locked=path.join(output,'not-writable');await fs.mkdir(locked,{recursive:true});await fs.chmod(locked,0o500);
        try{
          plan={canceled:false,filePath:path.join(locked,'rejected.ofmp')};
          const error=await run(`desktop.saveProject('rejected.ofmp',${JSON.stringify(data)},true).then(()=>null,e=>e.message)`);
          assert.match(error,/EACCES/);
        }finally{await fs.chmod(locked,0o700);}
        const corrupt=path.join(output,'坏文件.ofmp');await fs.writeFile(corrupt,'{"format":"ofmp",');
        assert.ok(await run(`desktop.openProject(${JSON.stringify(corrupt)}).then(()=>null,e=>e.message)`));
        assert.equal(await fs.readFile(first,'utf8'),before);
        assert.equal(await run(`desktop.projectPath(${JSON.stringify(project.id)})`),first);
        assert.equal(await run(`desktop.recentFiles().then(a=>a.some(r=>r.path===${JSON.stringify(corrupt)}))`),false);
      });
      await check('Linux filenames remain case sensitive',async()=>{
        const lower=path.join(output,'case.ofmp'),upper=path.join(output,'CASE.ofmp');
        await fs.writeFile(lower,data);await fs.writeFile(upper,JSON.stringify({...project,id:'linux-case-distinct',name:'Different file'}));
        const a=await run(`desktop.openProject(${JSON.stringify(lower)})`),b=await run(`desktop.openProject(${JSON.stringify(upper)})`);
        assert.notEqual(JSON.parse(a.data).id,JSON.parse(b.data).id);
      });
      await check('minimize, restore, maximize and fullscreen retain document and repaint',async()=>{
        const before=await state();win.minimize();await until(()=>win.isMinimized(),'minimized');win.restore();await until(()=>!win.isMinimized(),'restored');
        win.maximize();await until(()=>win.isMaximized(),'maximized');await until(()=>run("document.body.dataset.maximized==='true'"),'maximize state');
        win.unmaximize();await until(()=>!win.isMaximized(),'unmaximized');
        win.setFullScreen(true);await until(()=>win.isFullScreen(),'fullscreen');await until(()=>run("document.body.dataset.fullscreen==='true'"),'fullscreen state');
        win.setFullScreen(false);await until(()=>!win.isFullScreen(),'leave fullscreen');win.focus();
        assert.equal(await state(),before);await shot('system-restored');
        assert.equal(await run("getComputedStyle(document.documentElement).getPropertyValue('--window-radius').trim()"),'9px');
      });
      await check('a second Linux process forwards a Unicode project to the existing window',async()=>{
        const next={...project,id:'linux-external-project',name:'Linux 第二进程'};
        const file=path.join(output,'第二进程 输入.ofmp');await fs.writeFile(file,JSON.stringify(next));
        // Accept the document replacement prompt; file dispatch itself uses a
        // real second Electron process and the application's single-instance IPC.
        await run('window.confirm=()=>true;null');
        const proc=spawn(process.execPath,[__filename,'--second-instance',file],{env:process.env,stdio:['ignore','pipe','pipe']});
        proc.stdout.on('data',d=>process.stdout.write(d));proc.stderr.on('data',d=>process.stderr.write(d));
        await until(()=>run("document.title.includes('Linux 第二进程')"),'second-instance project');
        await until(()=>proc.exitCode!==null,'second process exit');assert.equal(proc.exitCode,0);
        assert.equal(await run("desktop.projectPath('linux-external-project')"),file);
      });
      await check('an unsaved drawing produces persistent undo history before normal close',async()=>{
        // A fresh document avoids conflating the imported image with drawing
        // history. The edit itself must come from real canvas input.
        await run(`(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();p.id='linux-close-recovery';p.name='Linux 关闭恢复';p.extent={width:1000,height:800};window.linuxFixture=p;await __ofmpLoadProjectForTest(p);})()`);
        const id='linux-close-recovery';
        plan={canceled:false,filePath:path.join(output,'关闭恢复.ofmp')};
        await run("desktop.saveProject('close.ofmp',JSON.stringify(linuxFixture),true)");
        const names={'自建词库':['北京','London']};await run(`desktop.writeNameLibrary(${JSON.stringify(names)})`);
        await click('.layer[data-category="street"] .layer-name');await input.key('Tab');
        const at=(x,y)=>run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
        await input.click(await at(200,300));await input.click(await at(700,300));await input.key('Enter');
        await until(async()=> (await debug()).featureCount>0,'drawn path');
        const expected={id,count:(await debug()).featureCount,state:await state(),names};
        await fs.writeFile(path.join(output,'expected.json'),JSON.stringify(expected));await shot('before-close');
      });
      assert.deepEqual(errors,[]);clearTimeout(timer);report();win.close();
    }catch(error){
      console.error(error);rows.push({name:'failure',pass:false,error:error.stack});report();await shot('failure').catch(()=>{});clearTimeout(timer);app.exit(1);
    }
  });
});
app.on('will-quit',()=>{events.push('will-quit');report();});
require(path.join(appRoot,'electron/main.cjs'));
