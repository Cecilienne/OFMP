const {app}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const root=require('../helpers/project-root.cjs'),{createNativeInput}=require('../helpers/desktop-native-input.cjs');
const out=path.join(root,'.desktop-test/smart-style-2026-10-28/style-interface-'+Date.now());
app.setPath('userData',path.join(out,'profile'));
const timer=setTimeout(()=>app.exit(2),1200000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 const wc=win.webContents;wc.on('console-message',(_,level,message)=>{if(level>=2)console.error('RENDERER '+message)});const input=await createNativeInput(wc),run=s=>wc.executeJavaScript(s),results=[];
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 let chosenFile=null;
 wc.debugger.on('message',async(_,method,params)=>{if(method==='Page.fileChooserOpened'&&chosenFile){const file=chosenFile;chosenFile=null;await wc.debugger.sendCommand('DOM.setFileInputFiles',{backendNodeId:params.backendNodeId,files:[file]})}});
 const until=async s=>{for(let i=0;i<250;i++){if(await run(s))return;await wait(40)}throw Error('timeout '+s)};
 const where=async selector=>{
  await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'})})()`);
  await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  return run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('Hidden '+${JSON.stringify(selector)});return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
 };
 const click=async selector=>input.click(await where(selector));
 const page=async name=>{await run(`(()=>{const b=[...document.querySelectorAll('#layerStyle .form-tabs button')].find(b=>b.textContent===${JSON.stringify(name)});if(!b)throw Error('tab');b.click()})()`)};
 const open=async()=>{await run(`(()=>{const b=[...document.querySelectorAll('.property-tabs button')].find(b=>b.textContent.trim()==='图层');b?.click()})()`);await click('.layer-style-button');await until('!!document.querySelector("#layerStyle[open]")');await wait(120)};
 const change=async(fields)=>run(`(()=>{for(const [key,value] of Object.entries(${JSON.stringify(fields)})){const e=document.querySelector('#layerStyle [name="'+key+'"]');if(!e)throw Error('Missing field '+key);if(e.type==='checkbox')e.checked=value;else e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));if(e.type!=='checkbox'&&String(e.value)!==String(value))throw Error('Rejected field '+key+' '+e.value)}})()`);
 const apply=async()=>{await click('#layerStyleApply');await wait(80);const error=await run('document.querySelector("#layerStyle[open] .form-error")?.textContent');if(error)throw Error('Form rejected: '+error);await until('!document.querySelector("#layerStyle[open]")');await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')};
 const resolved=async(z=17,structure='ground')=>run(`(async()=>{const{resolvedStyle,resolvedTextStyle}=await import('./src/editor/model/style-resolver.js');const f={...roundProject.features[0],structure:${JSON.stringify(structure)}};return{style:resolvedStyle(roundProject,f,${z}),label:resolvedTextStyle(roundProject,f,${z})}})()`);
 const shot=async name=>{await run('document.fonts.ready');wc.invalidate();await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');await wait(80);const r=await run(`(()=>{const r=document.querySelector('#layerStyle[open]')?.getBoundingClientRect()||document.querySelector('.inspector').getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`);await fs.writeFile(path.join(out,name+'.png'),(await wc.capturePage(r)).toPNG())};
 const check=async(name,fn)=>{try{await fn();results.push({name,pass:true})}catch(e){results.push({name,pass:false,error:e.stack});await shot('failure-'+results.length).catch(()=>{});await run('document.querySelectorAll("dialog[open]").forEach(d=>d.close());true').catch(()=>{})}console.log(JSON.stringify(results.at(-1)));await fs.writeFile(path.join(out,'results.json'),JSON.stringify(results,null,2))};
 try {
  await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'audit-symbol.svg'),'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path id="audit-symbol" d="M1 1H15V15H1Z" fill="currentColor"/></svg>');await wc.debugger.sendCommand('Page.enable');await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog',{enabled:true});win.setSize(1450,1050);wc.setBackgroundThrottling(false);await until('typeof window.__ofmpLoadProjectForTest==="function"');
  for(const preset of ['osm-carto','gray','dark'].filter(p=>!process.env.OFMP_STYLE_AUDIT_PRESET||p===process.env.OFMP_STYLE_AUDIT_PRESET)) {
   const bundle=JSON.parse(await fs.readFile(path.join(root,'assets/style-presets',preset+'.style')));
   for(const id of ['primary','rail','river','boundary_admin7','park','building','rail_station','label_city']) {
    if(process.env.OFMP_STYLE_AUDIT_FILTER&&!id.includes(process.env.OFMP_STYLE_AUDIT_FILTER))continue;
    const prefix=preset+'/'+id;
    await run(`(async()=>{document.querySelectorAll('dialog[open]').forEach(d=>d.close());const{createProject,addFeature,category}=await import('./src/editor/model/model.js');const{applyStyleBundle}=await import('./src/editor/model/style-io.js');const p=createProject();applyStyleBundle(p,${JSON.stringify(bundle)},{replace:true});p.extent={width:600,height:420};p.extensions.display.lodEnabled=false;const c=category(${JSON.stringify(id)});const points=c.geometry==='polygon'?[{x:180,y:100},{x:400,y:100},{x:400,y:300},{x:180,y:300}]:c.geometry==='line'?[{x:80,y:200},{x:500,y:200}]:[{x:300,y:200}];addFeature(p,c.id,points,{id:'audit-object',name:'界面样式验收',style:{widthM:10},extensions:{smartRoad:{enabled:false}}});window.roundProject=p;await window.__ofmpLoadProjectForTest(p);const search=document.getElementById('layerSearch');search.value=c.name;search.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await until('!!document.querySelector("[data-category='+id+'] .layer-name")');await click('[data-category='+id+'] .layer-name');
    const geometry=await run('roundProject.features[0].geometry');
    await check(prefix+' / unchanged dialog preserves rendered zoom styles',async()=>{
     const before=await Promise.all([12,16,20].map(z=>resolved(z)));
     for(const r of before)delete r.style.structureStyles;
     await open();if(id==='primary'){await page('桥梁与隧道');const orphan=await run(`Array.from(document.querySelectorAll('#layerStyle .field-help')).filter(e=>e.getClientRects().length).filter(e=>{let p=e.previousElementSibling;while(p&&p.tagName!=='LABEL'&&p.tagName!=='H3')p=p.previousElementSibling;return p?.hidden}).length`);assert.equal(orphan,0,'hidden fields left visible help text');await shot(preset+'-default-structures');await page('显示级别');await shot(preset+'-default-ranges')}await apply();const after=await Promise.all([12,16,20].map(z=>resolved(z)));
     for(const r of after)delete r.style.structureStyles;
     assert.deepEqual(after,before);
    });
    await check(prefix+' / base color, opacity and ownership controls',async()=>{
     await open();await page('基础');await change({allowColor:false,allowStyle:false,...(geometry==='line'?{allowWidth:false}:{})});await change({color:'#224466',opacity:43,canvasColor:'#17202a'});await apply();
     for(const z of [12,15,18,21]){const r=await resolved(z);assert.equal(r.style.color,'#224466');assert.equal(r.style.opacity,.43)}assert.equal(await run('roundProject.extensions.styleTheme.background'),'#17202a');
     assert.ok(await run('document.getElementById("scene").innerHTML.includes("#224466")'),'color not painted');
     if(id!=='label_city')assert.ok(await run('document.getElementById("scene").innerHTML.includes(\'opacity="0.43"\')'),'opacity not painted');
    });
    await check(prefix+' / font, size, color, halo and text visibility controls',async()=>{
     await open();await page('文字');if(id!=='label_city')await change({allowLabelColor:false});await change({labelSize:16,labelWeight:'600',labelFamily:'Arial, sans-serif',haloColor:'#eeeeee',haloPx:2,labelMinZoom:0,labelMaxZoom:24,labelPriority:123,collisionGroup:'audit-labels',allowOverlap:true,...(id!=='label_city'?{labelColor:'#883322'}:{})});await page('显示级别');await change({minZoom:0,maxZoom:24});await apply();
     for(const z of[12,15,18,21]){const r=await resolved(z);assert.equal(r.label.sizePx,16);assert.equal(Number(r.label.weight),600);assert.equal(r.label.haloColor,'#eeeeee');assert.equal(r.label.haloPx,2);assert.equal(r.label.minZoom,0);assert.equal(r.label.maxZoom,24);assert.equal(r.label.priority,123);if(id!=='label_city')assert.equal(r.label.color,'#883322')}
    });
    if(geometry==='line') {
     await check(prefix+' / fixed width, casing, dash sequence, caps and interpolation',async()=>{
      await open();await page('线条');await change({renderMode:'band',casingPattern:'solid',pattern:'dashed',widthPx:3.25,edgeColor:'#551144',edgeWidthPx:1.2,dashArray:'3 7',dashUnits:'px',dashPhase:2,startCap:'square',endCap:'butt',widthInterpolation:'step'});await apply();
      for(const z of[12,15,18,21]){const s=(await resolved(z)).style;assert.equal(s.widthPx,3.25);assert.equal(s.renderMode,'band');assert.equal(s.pattern,'dashed');assert.deepEqual(s.dashArray,[3,7]);assert.equal(s.edgeColor,'#551144');assert.equal(s.edgeWidthPx,1.2);assert.equal(s.startCap,'square');assert.equal(s.endCap,'butt');assert.equal(s.widthInterpolation,'step')}
      assert.ok(await run('document.querySelectorAll("#scene [data-id=audit-object] [stroke-dasharray]").length>0'));
     });
     await check(prefix+' / all five line types produce their selected paint',async()=>{
      const paints=[];
      for(const pattern of['solid','dashed','dotted','hollow','sleepers']){await open();await page('线条');await change({pattern});await apply();const s=(await resolved()).style;assert.equal(s.pattern,pattern);paints.push(await run('Array.from(document.querySelectorAll("#scene [data-id=audit-object]")).map(e=>e.innerHTML).join("")'))}
      assert.equal(new Set(paints).size,5,'line types have identical paint');
     });
     await check(prefix+' / ground, bridge and tunnel controls override zoom paint',async()=>{
      await open();await page('桥梁与隧道');await change({groundEnabled:true,bridgeEnabled:true,tunnelEnabled:true});for(const kind of['ground','bridge','tunnel'])await click('[data-structure-more='+kind+']');
      for(const kind of['ground','bridge','tunnel'])await change({[kind+'Pattern']:'solid',[kind+'Color']:'#336633',[kind+'EdgeColor']:'#111111',[kind+'CasingPattern']:'solid',[kind+'CasingWidth']:7,[kind+'Occlusion']:'bridge'});
      await apply();for(const structure of['ground','bridge','tunnel'])for(const z of[12,17,21]){const s=(await resolved(z,structure)).style;assert.equal(s.pattern,'solid');assert.equal(s.secondaryPattern,'none');assert.equal(s.color,'#336633');assert.equal(s.edgeColor,'#111111');assert.equal(s.casingPattern,'solid');assert.equal(s.casingWidthPx,7);assert.equal(s.occlusionStructure||structure,'bridge')}
      assert.equal(await run('document.querySelectorAll("#scene [data-id=audit-object] [stroke-dasharray]").length'),0);
     });
     await check(prefix+' / road reference frame and typography controls',async()=>{
      await open();await page('编号');await change({refEnabled:true,refPlacement:'shield',refFill:'#ddeeff',refStroke:'#112244',refStrokeWidth:2,refColor:'#223344',refSize:13,refRadius:4,refPaddingX:5,refPaddingY:3,refMinZoom:0,refMaxZoom:24,refSpacing:400,refRepeat:100,refMargin:2,refMaxChars:5,refMaxRows:2});await apply();for(const z of[12,18]){const r=(await resolved(z)).style.roadRef;assert.equal(r.enabled,true);assert.equal(r.fillColor,'#ddeeff');assert.equal(r.strokeWidthPx,2);assert.equal(r.sizePx,13);assert.equal(r.radiusPx,4);assert.equal(r.maxChars,5)}
     });
    } else if(geometry==='polygon') {
     await check(prefix+' / area pattern, spacing and outline controls',async()=>{
      await open();await page('填充');await change({texture:'crosshatch',textureColor:'#337755',textureSize:9,areaEdgeColor:'#554433',areaStrokeWidthPx:2});await apply();for(const z of[12,18]){const s=(await resolved(z)).style;assert.equal(s.fillPattern.type,'crosshatch');assert.equal(s.fillPattern.size,9);assert.equal(s.fillPattern.color,'#337755');assert.equal(s.areaStrokeWidthPx,2);assert.equal(s.edgeColor,'#554433')}
      assert.ok(await run('document.getElementById("scene").innerHTML.includes("url(#")'));
      await open();await page('填充');chosenFile=path.join(out,'audit-symbol.svg');await click('#textureImport');await until('document.querySelector("#layerStyle [name=textureSvg]").value.includes("audit-symbol")');await apply();assert.equal((await resolved()).style.fillPattern.type,'svg');assert.ok(await run('document.getElementById("scene").innerHTML.includes("audit-symbol")'));
      await open();await page('填充');await change({texture:'solid'});await apply();for(const z of[12,18])assert.equal((await resolved(z)).style.fillPattern,undefined);
     });
    } else if(id!=='label_city') {
     await check(prefix+' / icon size, outline, simplify shape and visibility controls',async()=>{
      await open();await page('图标');await change({iconVisible:true,iconSizePx:19,iconStrokeWidthPx:1.5,iconStrokeColor:'#ffffff',iconSimplifyZoom:24,iconSimplifyShape:'triangle'});await apply();for(const z of[12,18]){const s=(await resolved(z)).style;assert.equal(s.iconSizePx,19);assert.equal(s.iconStrokeWidthPx,1.5);assert.equal(s.iconSimplifyShape,'triangle')}
      assert.ok(await run('!!document.querySelector("#scene [data-icon-simplified=triangle]")'));
      await open();await page('图标');chosenFile=path.join(out,'audit-symbol.svg');await click('#iconImport');await until('document.querySelector("#layerStyle [name=iconSvg]").value.includes("audit-symbol")');await change({iconSimplifyZoom:0});await apply();assert.ok(await run('document.getElementById("scene").innerHTML.includes("audit-symbol")'));
      await open();await page('图标');await change({iconVisible:false});await apply();assert.equal(await run('document.querySelectorAll("#scene [data-map-symbol]").length'),0);
     });
    }
    await check(prefix+' / range layout stays within its controls',async()=>{
     await open();await page('显示级别');const count=await run('document.querySelectorAll(".style-range-toggle").length');if(count)await click('.style-range-toggle');
     const overflow=await run(`Array.from(document.querySelectorAll('#layerStyle .style-range-row input,#layerStyle .style-range-row select,#layerStyle .style-range-row button')).filter(e=>e.getClientRects().length).filter(e=>{const a=e.getBoundingClientRect(),b=e.closest('.style-range-row').getBoundingClientRect();return a.left<b.left-1||a.right>b.right+1}).map(e=>e.name||e.dataset.rangeField||e.className)`);assert.deepEqual(overflow,[]);await shot(preset+'-'+id+'-ranges');await click('#layerStyle .dialog-close');
    });
   }
  }
  await check('narrow display range controls remain inside the dialog',async()=>{await open();await page('显示级别');win.setMinimumSize(480,480);win.setSize(650,850);await wait(200);if(await run('document.querySelectorAll(".style-range-toggle").length'))await click('.style-range-toggle');assert.ok(await run('document.querySelector("#layerStyle .form-scroll").scrollWidth<=document.querySelector("#layerStyle .form-scroll").clientWidth+1'));await shot('narrow-ranges');await click('#layerStyle .dialog-close')});
 }catch(e){results.push({name:'harness',pass:false,error:e.stack});console.error(e.stack)}
 await fs.writeFile(path.join(out,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({out,pass:results.filter(r=>r.pass).length,fail:results.filter(r=>!r.pass).length}));clearTimeout(timer);app.exit(results.every(r=>r.pass)?0:1);
}));require('../../electron/main.cjs');
