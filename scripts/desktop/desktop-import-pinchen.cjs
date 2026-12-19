const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const input = 'C:\\Users\\18169\\Downloads\\pinchen.svg';
const output = path.join(projectRoot, ".desktop-test", 'pinchen-svg-' + Date.now());
app.commandLine.appendSwitch('disable-gpu');
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(1), 60000);
app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await fs.mkdir(output, { recursive: true });
      const raw = await fs.readFile(input, 'utf8');
      const b64 = Buffer.from(raw).toString('base64');
      const js = (code) => win.webContents.executeJavaScript(code);
      await js("document.querySelector('[data-start=\\\"0\\\"]')?.click()");
      await new Promise(r => setTimeout(r, 700));
      await js("document.querySelector('#projectSettings form')?.requestSubmit()");
      await new Promise(r => setTimeout(r, 700));
      const inject = `(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(b64)}),c=>c.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([bytes],'pinchen.svg',{type:'image/svg+xml'}));const input=document.getElementById('fileImport');input.files=dt.files;input.dispatchEvent(new Event('change'));})()`;
      await js(inject);
      for (let i = 0; i < 120 && !(await js("document.getElementById('importDialog').open")); i++) await new Promise(r => setTimeout(r, 200));
      if (!(await js("document.getElementById('importDialog').open"))) throw Error('导入对话框未打开');
      await js("document.getElementById('confirmImport').click()");
      for (let i = 0; i < 180 && (await js("document.getElementById('importDialog').open")); i++) await new Promise(r => setTimeout(r, 200));
      await new Promise(r => setTimeout(r, 1500));
      const result = await js(`(async()=>{
        const refs=[...document.querySelectorAll('#referenceScene image')].map(el=>({href:(el.getAttribute('href')||'').slice(0,40),length:(el.getAttribute('href')||'').length}));
        const layers=[...document.querySelectorAll('[data-reference-layer]')].map(el=>el.getAttribute('data-reference-layer'));
        const svgText=document.querySelector('#scene')?.innerHTML||'';
        const png=refs.find(r=>r.href.startsWith('data:image/png'));
        let pixel=null;
        if(png){const image=[...document.querySelectorAll('#referenceScene image')].find(el=>(el.getAttribute('href')||'').startsWith('data:image/png')); const src=image.getAttribute('href'); const bitmap=await createImageBitmap(await (await fetch(src)).blob()); const c=document.createElement('canvas'); c.width=64;c.height=64;c.getContext('2d').drawImage(bitmap,0,0,64,64); const data=c.getContext('2d').getImageData(0,0,64,64).data; let nonWhite=0; for(let i=0;i<data.length;i+=4) if(data[i]<245||data[i+1]<245||data[i+2]<245) nonWhite++; pixel={center:[...data.slice((32*64+32)*4,(32*64+33)*4)],nonWhite}; bitmap.close();}
        return {refs,layers,hasPng:!!png,pixel,hasVectorPaths:svgText.includes('<path'),scenePaths:document.querySelectorAll('#scene path').length,warning:document.getElementById('toast')?.textContent||''};
      })()`);
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
      await fs.writeFile(path.join(output, 'screenshot.png'), (await win.capturePage()).toPNG());
      console.log('PINCHEN_SVG_RESULT', JSON.stringify(result));
      console.log(output);
      clearTimeout(timer); app.exit(0);
    } catch (error) { console.error(error.stack); clearTimeout(timer); app.exit(1); }
  });
});
require("../../electron/main.cjs");
