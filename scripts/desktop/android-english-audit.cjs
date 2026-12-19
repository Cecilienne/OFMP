const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const out=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ofmp-english-review-'));
app.setPath('userData',path.join(out,'profile'));
app.on('window-all-closed',()=>{});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 console.log(out); const findings=[];
 for(const [width,height] of [[350,700],[740,390]]){
  const w=new BrowserWindow({width,height,show:false,useContentSize:true,webPreferences:{offscreen:true,webSecurity:false,backgroundThrottling:false}});
  await w.loadFile(path.join(process.cwd(),'index.html'),{query:{'android-preview':'1'}});
  const js=s=>w.webContents.executeJavaScript(s);
  const click=s=>js('document.querySelector('+JSON.stringify(s)+').click()');
  const audit=async (name,selector,shot=true)=>{
   await delay(130);
   const info=await js(`(() => {
     const root=document.querySelector(${JSON.stringify(selector)}),show=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&!e.closest('[hidden]');
     if(!root)throw Error(${JSON.stringify(selector)});
     const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
     const cn=new Set(), cropped=new Set();
     for(let t=walker.nextNode();t;t=walker.nextNode()){
       const p=t.parentElement;if(p.closest('style,script,svg,[data-no-translate],select')||!show(p))continue;
       if(/\\p{Script=Han}/u.test(t.textContent))cn.add(t.textContent.trim());
     }
     for(const e of root.querySelectorAll('button,select,input,output,[aria-label],[title],[placeholder]')){
       if(!show(e)||e.closest('svg'))continue;
       for(const key of ['title','aria-label','placeholder'])if(/\\p{Script=Han}/u.test(e.getAttribute(key)||''))cn.add(key+'='+e.getAttribute(key));
       if(e.tagName==='SELECT') for(const opt of e.options)if(/\\p{Script=Han}/u.test(opt.textContent))cn.add(opt.textContent.trim());
       if(e.matches('button,output')&&e.textContent.trim()&&e.clientWidth&&e.scrollWidth>e.clientWidth+2)cropped.add(e.textContent.trim()+' '+e.clientWidth+'/'+e.scrollWidth);
     }
     return {cn:[...cn],cropped:[...cropped]};
   })()`);
   if(info.cn.length||info.cropped.length) console.log(width,name,JSON.stringify(info)); findings.push(...info.cn.map(text=>width+' '+name+' '+text));
   if(shot){w.webContents.invalidate();await delay(100);fs.writeFileSync(path.join(out,width+'-'+name+'.png'),(await w.capturePage()).toPNG());}
  };
  await delay(450);
  await js("(async()=>{const {setLocale}=await import('./src/editor/ui/i18n.js');setLocale('en');})()");
  await audit('home','.android-home');
  await js("(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:320,height:200};addFeature(p,'primary',[{x:55,y:63},{x:250,y:63}],{name:'Example'});await __ofmpLoadProjectForTest(p);})()");
  await delay(260);
  const at=await js("(()=>{const p=new DOMPoint(130,63).matrixTransform(document.querySelector('#map').getScreenCTM());return {x:Math.round(p.x),y:Math.round(p.y)};})()");
  w.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...at});
  w.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...at});
  await delay(170);
  await audit('selection','.android-selection-bar');
  const rename=await js("[...document.querySelectorAll('.android-selection-bar button')].find(b=>b.getAttribute('aria-label')==='Set name' && b.getClientRects().length)?.id");
  if(rename) {
    await click('#'+rename);
        await audit('rename','#androidRename');
    await js("document.querySelector('#androidRename').close()");
  }
  await click('#androidSelectionMore');
  await audit('more','.popup-menu',false);
  assert.ok(await js("!document.querySelector('.popup-menu').textContent.includes('Road width settings')"));
  assert.ok(await js(`(() => {
    const rows = [...document.querySelectorAll('.popup-menu button')];
    const icons = rows.filter(row => /^(Set|Clear) frontage section/.test(row.textContent.trim()))
      .map(row => row.querySelector('svg path')?.getAttribute('d'));
    return icons.length === 2 && icons.every(Boolean) && new Set(icons).size === 2;
  })()`));
  await js("document.querySelector('.popup-menu').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await click('#androidObjectSettings');
  await audit('object','#androidProperties');
  await js("(()=>{const el=document.querySelector('#androidProperties [data-smart-road-enabled]');el.checked=false;el.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await delay(250);
  assert.equal(await js("document.querySelector('#androidProperties [data-smart-road-enabled]')?.checked"),false);
  await audit('object-off','#androidProperties');
  assert.ok(await js(`(()=>{const input=document.querySelector('#androidProperties [data-smart-road-enabled]');const row=input.closest('label'), section=row.parentElement;return Math.abs(row.getBoundingClientRect().width-section.clientWidth)<2;})()`));;
  await js("document.querySelector('#androidProperties').close()");
  await delay(130);
  await click('#androidLayers');
  assert.ok(await js(`(()=>{const section=document.querySelector('#layerList .layer-section:not([hidden])');const a=[...section.querySelectorAll('.android-layer-header-actions button')],b=[...section.querySelector('.layer[data-category]').querySelectorAll(':scope > button')];const center=e=>{const r=e.getBoundingClientRect();return r.left+r.width/2;};return a.length===5 && a.every((e,i)=> Math.abs(center(e)-center(b[i]))<0.6);})()`));
  await delay(480); await audit('layers','.layers');
  for (const category of ['primary', 'park', 'bus_stop', 'label_city']) {
   await js(`(() => {
     const gear = document.querySelector('[data-layer-style="${category}"]');
     if (!gear) throw Error('Missing layer: ${category}');
     const section = gear.closest('.layer-section');
     const sections = [...section.parentElement.children];
     document.querySelector('[data-layer-column="' + sections.indexOf(section) + '"]').click();
     gear.click();
   })()`);
   const tabs=await js("document.querySelectorAll('#layerStyle nav button').length");
   for (let i = 0; i < tabs; i++) {
    await js("document.querySelectorAll('#layerStyle nav button')["+i+"].click()");
    await audit(category+'-style-'+i,'#layerStyle',category==='primary'&&(i===0||i===2));
    if (await js("!!document.querySelector('#layerStyle .form-tab-panel:not([hidden]) .style-range-toggle')")) {
      await js("document.querySelector('#layerStyle .form-tab-panel:not([hidden]) .style-range-toggle').click()");
      await audit('appearance-fields','#layerStyle');
      for (const scope of ['default','bridge','tunnel']) {
        const select='#layerStyle .style-range-dimensions:not([hidden]) [data-range-scope='+scope+'] select.style-range-add-property';
        if(!await js('!!document.querySelector('+JSON.stringify(select)+')'))continue;
        await click(select);
        await audit(category+'-appearance-menu-'+scope,'#androidOptionPicker');
        await click('#androidOptionCancel');
        await delay(40);
      }
    }
   }
   await click('#layerStyle .dialog-close');
  }
  await click('#androidLayers');
  await click('#androidProjectSettings');
  const settingsTabs=await js("[...document.querySelectorAll('#projectSettings nav button')].map(e=>e.textContent.trim())");
  for(const [i,name] of settingsTabs.entries()){
    await js("document.querySelectorAll('#projectSettings nav button')["+i+"].click()");
    await audit('settings-'+i+'-'+name.replace(/[^\w]/g,'_'),'#projectSettings',true);
  }
  await click('#projectSettings .dialog-close');
  await click('#androidExportImage');
  await audit('export','#exportDialog');
  await click('[data-close=exportDialog]');
  for(const [tool,root] of [['engineeringTool','#engineeringOptions'],['turnoutRailwayTool','.android-tool-options'],['platformRailwayTool','.android-tool-options'],['fillTool','.android-tool-options']]){
    await click('#'+tool);
    await audit(tool,root);
    await click('#androidToolSettings');
    await audit(tool+'-advanced','.android-tool-settings[open]',false);
    await js("document.querySelector('.android-tool-settings[open]').close()");
    await delay(130);
    await click(tool==='engineeringTool'?'#engineeringCancel':'#androidToolCollapse');
  }
  w.destroy();
 }
 assert.deepEqual(findings,[]); app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
