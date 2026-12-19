const root = require('../helpers/project-root.cjs');
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(root, '.desktop-test', 'backlog-ui-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 120000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  wc.debugger.attach('1.3');
  const run = async expression => {
    const result = await wc.debugger.sendCommand('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const results = [];
  try {
    await fs.mkdir(output, { recursive: true });
    await wait(500);
    for (const width of [1400, 900, 640]) {
      win.setSize(width, 900);
      await wait(150);
      for (const id of ['primary', 'metro_station', 'label_city', 'forest']) {
        await run(`(async()=>{
          document.querySelectorAll('dialog[open]').forEach(d=>d.close());
          document.querySelectorAll('dialog#layerStyle').forEach(d=>d.remove());
          const {createProject}=await import('./src/editor/model/model.js');
          const {category}=await import('./src/editor/model/model.js');
          const {layerStyleDialog}=await import('./src/editor/ui/layer-style-editor.js');
          const p=createProject(); window.__styleAuditProject=p;
          layerStyleDialog(p,${JSON.stringify(id)},v=>{window.__styleAuditResult=v});
          const iconTab=[...document.querySelectorAll('#layerStyle .form-tabs button')].find(b=>b.textContent==='图标');
          const simplifyInIconTab=category(${JSON.stringify(id)}).geometry!=='point'||!!iconTab&&(()=>{iconTab.click();return ['iconSimplifyZoom','iconSimplifyShape'].every(n=>document.querySelector('#layerStyle [name="'+n+'"]')?.closest('.form-tab-panel')===document.querySelector('#layerStyle .form-tab-panel:not([hidden])'))})();
          [...document.querySelectorAll('#layerStyle .form-tabs button')].find(b=>b.textContent==='显示级别').click();
          window.__simplifyInIconTab=simplifyInIconTab;
        })()`);
        await wait(100);
        // Adding a row must get the same colour controls as rows loaded from a file.
        await run(`document.querySelector('.style-range-editor > button').click()`);
        await wait(120);
        const data = await run(`(()=>{
          const dialog=document.querySelector('#layerStyle'), rows=[...dialog.querySelectorAll('.style-range-row')];
          const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}};
          return {dialog:rect(dialog),viewportWidth:innerWidth,overflow:dialog.scrollWidth>dialog.clientWidth+1||dialog.getBoundingClientRect().right>innerWidth+1,simplifyInIconTab:window.__simplifyInIconTab,
            rows:rows.map(row=>({rect:rect(row),overflow:row.scrollWidth>row.clientWidth+1,
              header:rect(row.querySelector('.style-range-header')),
              detailsHidden:row.querySelector('.style-range-dimensions')?.hidden,
              details:rect(row.querySelector('.style-range-dimensions')),
              toggle:rect(row.querySelector('.style-range-toggle')),
              colorNested:!!row.querySelector('.style-color-input .style-color-input'),
              colorControl:rect(row.querySelector('input[type="color"]')),
              hexControl:rect(row.querySelector('.style-color-hex')),
              numberControl:rect(row.querySelector('.style-range-header input[type="number"]')),
              fields:[...row.querySelector('.style-range-header').querySelectorAll('label')].map(e=>({caption:e.firstChild.textContent,rect:rect(e)})),
              color:rect(row.querySelector('.style-color-input')),remove:rect(row.querySelector('button[aria-label="删除区间"]')),
              hex:!!row.querySelector('.style-color-hex')}))};
        })()`);
        const d = data.dialog;
        await fs.writeFile(path.join(output, `${width}-${id}.png`), (await wc.capturePage({x:Math.max(0,Math.floor(d.x)),y:Math.max(0,Math.floor(d.y)),width:Math.ceil(d.width),height:Math.ceil(d.height)})).toPNG());
        const failures=[];
        if(data.overflow) failures.push('dialog overflow');
        if(!data.simplifyInIconTab) failures.push('icon simplification controls missing from icon tab');
        for(const [i,row] of data.rows.entries()) {
          if(row.overflow) failures.push(`row ${i} overflow`);
          if(!row.hex) failures.push(`row ${i} missing hex control after add`);
          if(row.colorNested) failures.push(`row ${i} colour component wrapped twice`);
          if(Math.abs(row.colorControl.y-row.numberControl.y)>1||Math.abs(row.colorControl.height-row.numberControl.height)>1) failures.push(`row ${i} colour/number not horizontally aligned`);
          if(Math.abs(row.hexControl.y-row.numberControl.y)>1||Math.abs(row.hexControl.height-row.numberControl.height)>1) failures.push(`row ${i} hex/number not horizontally aligned`);
          if(Math.abs(row.remove.y-row.numberControl.y)>1||Math.abs(row.toggle.y-row.numberControl.y)>1) failures.push(`row ${i} actions/number not horizontally aligned`);
          if(row.header.height>52) failures.push(`row ${i} default header is not compact`);
          if(!row.detailsHidden) failures.push(`row ${i} style details should start collapsed`);
          if(!row.toggle || row.toggle.right>row.rect.right+1) failures.push(`row ${i} style toggle missing or clipped`);
          if(row.fields.some(f=>['低于 z 时简化图标','简化图标形状'].includes(f.caption))) failures.push(`row ${i} contains icon tab controls`);
          for(const f of row.fields) if(f.rect.right>row.rect.right+1||f.rect.width<48) failures.push(`row ${i} ${f.caption} clipped`);
        }
        const expanded=await run(`(async()=>{
          const row=document.querySelector('.style-range-row'),button=row.querySelector('.style-range-toggle');button.click();
          row.scrollIntoView({block:'start'});
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const details=row.querySelector('.style-range-dimensions');
          const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,width:r.width,height:r.height}};
          return {hidden:details.hidden,expanded:button.getAttribute('aria-expanded'),overflow:details.scrollWidth>details.clientWidth+1,
            controls:[...details.querySelectorAll('label')].map(label=>({...rect(label),caption:label.firstChild.textContent,
              fields:[...label.querySelectorAll('input,select')].map(rect)})),rowRight:row.getBoundingClientRect().right};
        })()`);
        await wait(150);
        await fs.writeFile(path.join(output, `${width}-${id}-expanded.png`), (await wc.capturePage({x:Math.max(0,Math.floor(d.x)),y:Math.max(0,Math.floor(d.y)),width:Math.ceil(d.width),height:Math.ceil(d.height)})).toPNG());
        if(expanded.hidden||expanded.expanded!=='true') failures.push('style details did not expand');
        if(expanded.overflow) failures.push('expanded style details overflow');
        for(const control of expanded.controls) if(control.right>expanded.rowRight+1||control.width<48) failures.push(`expanded ${control.caption} clipped`);
        for(const control of expanded.controls) {
          for(const field of control.fields) {
            if(field.right>control.right+1) failures.push(`expanded ${control.caption} input overflow`);
            if(Math.abs(field.y-control.fields[0].y)>1||Math.abs(field.height-28)>1) failures.push(`expanded ${control.caption} input misaligned`);
          }
          for(const peer of expanded.controls.filter(peer=>Math.abs(peer.y-control.y)<1)) {
            if(Math.abs(peer.fields[0].y-control.fields[0].y)>1) failures.push(`expanded ${control.caption}/${peer.caption} misaligned`);
          }
        }
        // A hex edit must update the stored range; rerendering must not duplicate its wrapper.
        const editing=await run(`(()=>{
          const row=document.querySelector('.style-range-row'),hex=row.querySelector('.style-color-hex');
          hex.value='#12ab34';hex.dispatchEvent(new Event('input',{bubbles:true}));
          const stored=JSON.parse(document.querySelector('[name="rangesJSON"]').value)[0].style.color;
          document.querySelector('.style-range-editor > button').click();
          return {stored,hex:document.querySelector('.style-range-row .style-color-hex').value,nested:!!document.querySelector('.style-color-input .style-color-input')};
        })()`);
        if(editing.stored!=='#12ab34'||editing.hex!=='#12ab34'||editing.nested) failures.push('colour editing/rerender regression');
        results.push({width,id,failures,data,expanded,editing});
      }
    }
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
    console.log(JSON.stringify({output,results:results.map(({width,id,failures})=>({width,id,failures}))},null,2));
    assert.ok(results.every(r=>!r.failures.length),'range editor layout regression');
    clearTimeout(timer);app.exit(0);
  } catch(error) { console.error(error.stack,output);clearTimeout(timer);app.exit(1); }
}));
require('../../electron/main.cjs');
