const projectRoot = require('../helpers/project-root.cjs');
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const output = path.join(projectRoot, '.desktop-test', 'style-range-editor-audit');
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 60000);

app.on('browser-window-created', (_, win) => {
  win.setSize(1600, 1200);
  win.webContents.once('did-finish-load', async () => {
    try {
      await fs.mkdir(output, { recursive: true });
      await win.webContents.executeJavaScript(`(async()=>{
        const [{createProject},{builtInStylePreset,applyStyleBundle},{layerStyleDialog}] = await Promise.all([
          import('./src/editor/model/model.js'),import('./src/editor/model/style-io.js'),import('./src/editor/ui/layer-style-editor.js')
        ]);
        const p=createProject();
        applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
        window.__styleAuditProject=p;
        await layerStyleDialog(p,'street',()=>{});
        document.querySelector('#layerStyle .form-tabs button[data-tab="visibility"]')?.click();
        const tab=[...document.querySelectorAll('#layerStyle .form-tabs button')].find(b=>b.textContent.includes('显示级别'));
        tab?.click();
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 600));
      const info = await win.webContents.executeJavaScript(`(()=>{
        const rows=[...document.querySelectorAll('.style-range-row')];
        const target=rows.find(row=>{const values=[...row.querySelectorAll('input[type=number]')].slice(0,2).map(x=>x.value);return values[0]==='13'&&values[1]==='14'});
        if(target){target.scrollIntoView({block:'center'});target.querySelector('.style-range-toggle')?.click();}
        const jsonTab=[...document.querySelectorAll('#layerStyle .form-tabs button')].find(b=>b.textContent==='JSON');
        jsonTab?.click();
        const styleValue=JSON.parse(document.querySelector('#layerStyle [name="styleJSON"]').value);
        const rangeValue=JSON.parse(document.querySelector('#layerStyle [name="rangesJSON"]').value);
        const containsRoadRef=value=>value&&typeof value==='object'&&(Object.hasOwn(value,'roadRef')||Object.values(value).some(containsRoadRef));
        const projectStyle=window.__styleAuditProject.styles.street;
        if(!styleValue.roadRef||!Array.isArray(rangeValue)||containsRoadRef(rangeValue))throw Error('JSON tab is incomplete or contains zoom-specific road numbering');
        const jsonAudit={globalRoadRef:styleValue.roadRef,globalMatchesLayerStyle:JSON.stringify(styleValue)===JSON.stringify(projectStyle),rangeCount:rangeValue.length,rangeRoadRef:containsRoadRef(rangeValue)};
        [...document.querySelectorAll('#layerStyle .form-tabs button')].find(b=>b.textContent.includes('显示级别'))?.click();
        return {title:document.querySelector('#layerStyle h2')?.textContent||document.querySelector('#layerStyle .form-title')?.textContent,jsonAudit,
          rows:rows.map(row=>({zoom:[...row.querySelectorAll('input[type=number]')].slice(0,2).map(x=>x.value),
            authored:[...row.querySelectorAll('.style-range-scope')].map(scope=>({name:scope.querySelector('h4')?.textContent,fields:[...scope.querySelectorAll('[data-range-field]')].map(x=>({path:x.dataset.rangeField,value:x.value}))}))}))};
      })()`);
      const allLayers = await win.webContents.executeJavaScript(`(async()=>{
        const {projectCategories}=await import('./src/editor/model/model.js');
        const {builtInStylePreset,applyStyleBundle}=await import('./src/editor/model/style-io.js');
        const {layerStyleDialog}=await import('./src/editor/ui/layer-style-editor.js');
        const p=window.__styleAuditProject, result=[];
        const leaves=(object,prefix='')=>Object.entries(object||{}).flatMap(([key,value])=>{
          const path=prefix+key;
          return value&&typeof value==='object'&&!Array.isArray(value)?leaves(value,path+'.'):[path];
        });
        let checked=0;
        for(const presetId of ['osm','gray','dark']){
          applyStyleBundle(p,builtInStylePreset(p,presetId),{replace:true});
          for(const c of projectCategories(p)){
            document.querySelectorAll('dialog').forEach(d=>d.remove());
            try{const dialog=await layerStyleDialog(p,c.id,()=>{});document.querySelector('#layerStyle .form-tabs button[data-tab="visibility"]')?.click();
              const rows=[...document.querySelectorAll('.style-range-row')];
              const empty=rows.filter(row=>![...row.querySelectorAll('.style-range-scope')].some(scope=>scope.querySelector('[data-range-field]')));
              if(empty.length)result.push({presetId,id:c.id,rows:empty.map(row=>[...row.querySelectorAll('input[type=number]')].slice(0,2).map(x=>x.value))});
              const fields=new Set([...dialog.querySelectorAll('[data-style-path]')].map(input=>input.dataset.stylePath));
              const declared=leaves(p.styles[c.id]);
              const missing=declared.filter(key=>!fields.has(key));
              const authored=[...dialog.querySelectorAll('.style-range-scope [data-range-field]')].map(input=>input.dataset.rangeField);
              const missingGlobal=[...new Set(authored.filter(key=>!fields.has(key)))];
              if(missing.length||missingGlobal.length)result.push({presetId,id:c.id,missing,missingGlobal});
              checked++;
            }catch(error){result.push({presetId,id:c.id,error:String(error)});}
            if(checked%40===0)await new Promise(resolve=>setTimeout(resolve,0));
          }
        }
        return {checked,issues:result};
      })()`);
      info.layers = allLayers;
      await fs.writeFile(path.join(output, 'audit.json'), JSON.stringify(info, null, 2));
      console.log('STYLE_RANGE_EDITOR_AUDIT', output, JSON.stringify(info));
      clearTimeout(timeout);
      app.exit(allLayers.issues.length ? 1 : 0);
    } catch (error) {
      console.error(error.stack || error);
      clearTimeout(timeout);
      app.exit(1);
    }
  });
});
require('../../electron/main.cjs');
