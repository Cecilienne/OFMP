// Scripted OFMP render check.  It launches an isolated Electron instance,
// loads an OFMP file through the same file input used by the application, fits
// the canvas, and captures the actual application render.  The application
// source is not modified and the temporary profile is kept beside the output.
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.resolve(__dirname, '../../../..');
const arg = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const projectPath = path.resolve(arg('project', path.join(root, '../OFMP-archive-2026-11-06/deprecated/tools-building_generater/process/qa/ofmp-regression/rectangle-japan.ofmp')));
const defaultName = path.basename(projectPath, path.extname(projectPath));
const outputDir = path.resolve(arg('output-dir', path.join(root, '../OFMP-archive-2026-11-06/deprecated/tools-building_generater/process/qa/ofmp-regression', `electron-${defaultName}`)));
const profileDir = path.join(outputDir, 'profile');
const fullPath = path.join(outputDir, 'ofmp-full.png');
const mapPath = path.join(outputDir, 'ofmp-map.png');
const statePath = path.join(outputDir, 'ofmp-render-state.json');
const timeout = setTimeout(() => {
  console.error('OFMP scripted render timed out', { projectPath, outputDir });
  app.exit(2);
}, 90_000);

app.setPath('userData', profileDir);
app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await fs.mkdir(outputDir, { recursive: true });
      win.setSize(1500, 950);
      const data = await fs.readFile(projectPath, 'utf8');
      const sourceProject = JSON.parse(data);
      const projectCounts = {
        features: sourceProject.features?.length ?? 0,
        buildings: sourceProject.features?.filter((feature) => feature.category === 'building').length ?? 0,
        roads: sourceProject.features?.filter((feature) => ['street', 'residential', 'tertiary', 'secondary', 'primary', 'trunk', 'tertiary_link', 'secondary_link', 'primary_link', 'trunk_link'].includes(feature.category)).length ?? 0,
      };
      const fileName = path.basename(projectPath);
      const run = (code) => win.webContents.executeJavaScript(code);
      const wait = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));
      const payload = JSON.stringify(data);
      const namePayload = JSON.stringify(fileName);
      // Wait for startup recovery/welcome hydration before opening the QA
      // project. Dispatching a change event at did-finish-load used to race
      // startup and occasionally captured an empty new map as a false pass.
      await wait(1800);
      for (let attempt = 0; attempt < 80; attempt += 1) {
        if (await run(`typeof document.getElementById('fileOpen')?.onchange === 'function'`)) break;
        await wait(100);
      }
      await run(`(async()=>{const data=${payload};const dt=new DataTransfer();dt.items.add(new File([data],${namePayload},{type:'application/json'}));const input=document.getElementById('fileOpen');if(typeof input?.onchange!=='function')throw Error('fileOpen handler not ready');input.files=dt.files;await input.onchange({target:input});return true})()`);
      await wait(600);
      const loadedName = await run(`document.getElementById('projectName')?.value`);
      if (loadedName !== sourceProject.name) throw new Error(`OFMP did not load the requested project: expected ${sourceProject.name}, got ${loadedName}`);
      await run(`(()=>{const fit=document.getElementById('fit');if(fit&&!fit.disabled)fit.click();return true})()`);
      await wait(700);
      // The window is not needed for this check. Keeping it hidden avoids
      // stealing focus from an already open OFMP session.
      win.hide();
      await wait(250);
      if (arg('clean', 'true') === 'true') {
        await run(`(()=>{let map=document.getElementById('map');while(map.parentElement&&map.parentElement!==document.body){for(const child of map.parentElement.children){if(child!==map&&!child.contains(map))child.setAttribute('data-generator-review-hidden','');}map=map.parentElement;}const style=document.createElement('style');style.textContent='[data-generator-review-hidden]{visibility:hidden!important}';document.head.appendChild(style);return true})()`);
        // Wait for the compositor after hiding the UI; capturing immediately
        // could retain stale shortcut overlays in an otherwise clean map.
        await run(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        await wait(150);
      }
      const state = await run(`(()=>{const map=document.getElementById('map');const scene=document.getElementById('scene');const box=map.getBoundingClientRect();return {title:document.title,projectName:document.getElementById('projectName')?.value,featureCountText:document.getElementById('count')?.textContent,caption:document.getElementById('caption')?.textContent||'',map:{x:box.x,y:box.y,width:box.width,height:box.height},innerWidth,innerHeight,sceneElements:scene?.childElementCount||0,svgPaths:document.querySelectorAll('#scene path').length,svgPolygons:document.querySelectorAll('#scene polygon').length,svgLines:document.querySelectorAll('#scene line').length,svgViewBox:map.getAttribute('viewBox')};})()`);
      const image = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      await fs.writeFile(fullPath, image.toPNG());
      const size = image.getSize();
      const factor = size.width / Math.max(1, Number(state.innerWidth));
      const crop = {
        x: Math.max(0, Math.floor(state.map.x * factor)),
        y: Math.max(0, Math.floor(state.map.y * factor)),
        width: Math.min(size.width, Math.ceil(state.map.width * factor)),
        height: Math.min(size.height, Math.ceil(state.map.height * factor)),
      };
      await fs.writeFile(mapPath, image.crop(crop).toPNG());
      const report = { projectPath, outputDir, fullPath, mapPath, projectCounts, state, screenshotSize: size, mapCrop: crop };
      await fs.writeFile(statePath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      console.log('OFMP_SCRIPTED_RENDER_PASS', JSON.stringify(report));
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error('OFMP_SCRIPTED_RENDER_FAIL', error?.stack || error, { projectPath, outputDir });
      clearTimeout(timeout);
      try {
        const image = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
        await fs.mkdir(outputDir, { recursive: true });
        await fs.writeFile(path.join(outputDir, 'failure.png'), image.toPNG());
      } catch {}
      app.exit(1);
    }
  });
});
require(path.join(root, 'electron/main.cjs'));



