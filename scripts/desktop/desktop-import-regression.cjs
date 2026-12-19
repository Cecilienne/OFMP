const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const path = require('node:path');
app.setPath('userData', path.join(projectRoot, ".desktop-test", 'import-regression-' + Date.now()));
const timer = setTimeout(() => { console.error('Import regression timed out'); app.exit(1); }, 30000);
app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const result = await win.webContents.executeJavaScript(`(async () => {
        const assert = (value, message) => { if (!value) throw Error(message); };
        // Deliberately reopen immediately, without waiting for queued close.
        const confirmImport = () => document.getElementById('confirmImport').onclick();
        const { createProject, removeFeature } = await import(new URL('src/editor/model/model.js', location.href));
        const { installImport, refreshSVGReferences, referenceControls, dragReference, referenceTransform,
          syncReferenceVectors } = await import(new URL('src/editor/import/import-ui.js', location.href));
        const { transferObjects, copyObjects, pasteObjects } = await import(new URL('src/editor/geometry/object-edit.js', location.href));
        const { referenceVisible, referenceLocked, referenceOpacity } = await import('./src/editor/model/reference-layer.js');
        const { layerMarkup } = await import('./src/editor/ui/editor-ui.js');
        const { validateProject } = await import('./src/editor/model/model.js');
        const project = createProject(), messages = [];
        const importer = installImport({ getProject: () => project,
          getView: () => ({ x: 1000, y: 2000, w: 400, h: 300 }),
          edit: (fn) => { fn(); return true; }, onDone: () => {}, notify: (message) => messages.push(message),
          importProject: () => {} });
        const source = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><path d="M10 10 L90 10" stroke="black" fill="none"/></svg>';
        await importer.open(new File([source], 'path.svg', { type: 'image/svg+xml' }));
        document.getElementById('importPlacement').value = 'view';
        await confirmImport();
        assert(!messages.length, 'SVG import failed: ' + messages.join('; '));
        const vector = project.references.find((ref) => ref.kind === 'vector');
        assert(vector && Math.abs(vector.x - 1150) < 1e-6 && Math.abs(vector.y - 2100) < 1e-6,
          'SVG was not placed at the visible view center');
        const first = project.features.find((feature) => feature.extensions?.svgSource);
        assert(first && Math.abs(project.nodes[first.nodes[0]].x - 1160) < 1e-6,
          'SVG selectable geometry was left at the origin');
        const copied = pasteObjects(project, copyObjects(project, [first.id]), { x: 0, y: 30 });
        assert(copied.length === 1, 'SVG path could not be copied');
        transferObjects(project, copied, 'street', { preserveAttributes: true });
        assert(copied[0].category === 'street' && !copied[0].extensions?.svgSource,
          'Copied SVG path did not become an ordinary editable path');
        transferObjects(project, [first], 'street', { preserveAttributes: true });
        refreshSVGReferences(project);
        assert(!atob(vector.data.split(',')[1]).includes('data-ofmp-source'),
          'Moving an SVG path to another layer left the original visible');
        removeFeature(project, first.id);
        assert(project.features.some((feature) => feature.id === copied[0].id),
          'Deleting one transferred SVG path removed its independent copy');
        await importer.open(new File([source], 'delete.svg', { type: 'image/svg+xml' }));
        await confirmImport();
        const fresh = project.features.find((feature) =>
          feature.extensions?.svgSource && project.references.some((ref) =>
            ref.name === 'delete.svg' && ref.id === feature.extensions.svgSource.refId));
        assert(fresh, 'Fresh SVG selectable path missing: ' + JSON.stringify({messages,refs:project.references.map(r=>({id:r.id,name:r.name})),features:project.features.map(f=>({category:f.category,source:f.extensions?.svgSource}))}));
        const freshRef = project.references.find((ref) => ref.id === fresh.extensions.svgSource.refId);
        removeFeature(project, fresh.id);
        refreshSVGReferences(project);
        assert(!atob(freshRef.data.split(',')[1]).includes('<path'),
          'Deleting an imported SVG source path left its reference visible');
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 2;
        canvas.getContext('2d').fillStyle='#ff0000';canvas.getContext('2d').fillRect(0, 0, 2, 2);
        const png = canvas.toDataURL('image/png');
        const jpg = canvas.toDataURL('image/jpeg').replace('image/jpeg;base64', 'image/jpg;charset=utf-8;base64');
        for (const [name, bitmap] of [
          ['inline', '<image href="'+png+'" x="20" y="20" width="20" height="20"/>'],
          ['xlink', '<image xlink:href="'+png+'" x="20" y="20" width="20" height="20"/>'],
          ['defined', '<defs><image id="photo" href="'+png+'" width="20" height="20"/></defs><g transform="translate(20 20)"><use href="#photo"/></g>'],
          ['mixed-defined', '<defs><g id="photo"><image href="'+png+'" width="20" height="20"/><path d="M40 0H60V20H40Z" fill="blue"/></g></defs><use href="#photo" transform="translate(20 20)"/>'],
          ['jpeg', '<image href="'+jpg+'" x="20" y="20" width="20" height="20"/>'],
        ]) {
          const mixed = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">'+bitmap+'<path d="M5 70L90 70" fill="none" stroke="black"/><path d="M50 10L90 10L90 50Z" fill="blue"/></svg>';
          await importer.open(new File([mixed],name+'.svg',{type:'image/svg+xml'}));await confirmImport();
          const vector = project.references.find(r=>r.name===name+'.svg');
          const raster = project.references.find(r=>r.name===name+'.svg · 图片');
          assert(vector?.kind==='vector' && raster?.kind==='image','Mixed SVG must keep vector and raster layers: '+name);
          const paths = project.features.filter(f=>f.extensions?.svgSource?.refId===vector.id);
          assert(paths.length===2&&paths.every(f=>f.category==='svg_path'),'SVG lines and areas use one SVG path layer');
          assert(paths.some(f=>f.geometry==='line')&&paths.some(f=>f.geometry==='polygon'),'Path geometry remains open or closed');
          const closedCopy=pasteObjects(project,copyObjects(project,[paths.find(f=>f.geometry==='polygon').id]),{x:0,y:10});
          transferObjects(project,closedCopy,'svg_path',{preserveAttributes:true});
          assert(closedCopy[0].geometry==='polygon','Moving a closed path into the unified SVG layer preserves closure');
          const image = new Image();image.src=raster.data;await image.decode();
          const rendered=document.createElement('canvas');rendered.width=rendered.height=100;
          rendered.getContext('2d').drawImage(image,0,0,100,100);
          const pixel=rendered.getContext('2d').getImageData(30,30,1,1).data;
          assert(pixel[0]>230&&pixel[1]<25&&pixel[3]>240,'Imported bitmap is visible at its original transformed position: '+name);
          if(name==='mixed-defined') {
            assert(rendered.getContext('2d').getImageData(65,25,1,1).data[3]===0,'Vector decoration must not enter the separated picture');
            assert(atob(vector.data.split(',')[1]).includes('M40 0H60'),'Mixed vector definition remains in SVG');
          }
          const host=document.createElement('div');host.innerHTML=layerMarkup(project,{hidden:new Set(),locked:new Set(),expanded:new Set(),viewOnly:null});
          assert(host.querySelector('[data-reference-layer="'+vector.id+'"]').closest('section').querySelector('.layer-group').textContent.includes('SVG'),'Vector belongs to SVG group');
          assert(host.querySelector('[data-reference-layer="'+raster.id+'"]').closest('section').querySelector('.layer-group').textContent.includes('图片'),'Embedded bitmap belongs to picture group');
          project.extensions.layers.hidden=['group:图片'];assert(referenceVisible(project,vector)&&!referenceVisible(project,raster),'Picture hiding must not hide SVG');
          project.extensions.layers.hidden=['group:矢量对象'];assert(!referenceVisible(project,vector)&&referenceVisible(project,raster),'SVG hiding must not hide its separated picture');
          project.extensions.layers.hidden=[];
          project.extensions.layers.opacity['group:矢量对象']=.5;project.extensions.layers.opacity.svg_path=.6;
          refreshSVGReferences(project);assert(referenceOpacity(project,vector)===.5,'SVG group opacity applies once');
          const parsed=new DOMParser().parseFromString(atob(vector.data.split(',')[1]),'image/svg+xml');
          assert(Number(parsed.querySelector('[data-ofmp-source]').style.opacity)===.6,'Path opacity does not apply SVG group twice');
          delete project.extensions.layers.opacity['group:矢量对象'];delete project.extensions.layers.opacity.svg_path;
          validateProject(JSON.parse(JSON.stringify(project)));
        }
        assert(messages.every(message=>message==='素材已导入，复杂矢量装饰保留在底图中'),
          'Mixed SVG imports failed: '+messages.join('; '));
        const numbering=getComputedStyle(document.querySelector('.layer-index'));
        assert(numbering.backgroundColor==='rgba(0, 0, 0, 0)'&&numbering.borderTopWidth==='0px'&&parseFloat(numbering.fontSize)===11,
          'Layer numbering retains its compact borderless style');
        await importer.openData(canvas.toDataURL('image/png'), 'pixel.png');
        document.getElementById('importPlacement').value = 'origin';
        await confirmImport();
        const image = project.references.find((ref) => ref.name === 'pixel.png');
        assert(image && image.x === 0 && image.y === 0, 'Image top-left import failed');
        image.opacity = .35;
        assert(image.opacity === .35, 'Image opacity edit failed');
        image.locked = false;
        project.extensions.layers.locked = project.extensions.layers.locked.filter((key) =>
          key !== 'reference:' + image.id);
        const host = document.createElement('div'); document.body.append(host);
        const panel = referenceControls(project, image.id, (fn) => { fn(); return true; },
          () => {}, () => {}, host);
        assert(panel && panel.closest('body') && panel.classList.contains('reference-transform-panel'),
          'Precise image editor did not render');
        const numberFields = panel.querySelectorAll('input[type=number]');
        numberFields[0].value = '12'; numberFields[1].value = '18';
        panel.querySelector('form').requestSubmit();
        project.extensions.layers.opacity['reference:' + image.id] = .4;
        assert(image.x === 12 && image.y === 18 &&
          project.extensions.layers.opacity['reference:' + image.id] === .4,
          'Precise image position or opacity edit failed');
        const before = referenceTransform(image);
        dragReference(image, before, 'move', { x: 0, y: 0 }, { x: 20, y: 30 });
        syncReferenceVectors(project, before, image);
        assert(image.x === 32 && image.y === 48, 'Image move failed');
        project.references = project.references.filter((ref) => ref.id !== image.id);
        assert(!project.references.some((ref) => ref.id === image.id), 'Image deletion failed');
        return { svgTransfer: true, svgCopy: true, svgDelete: true,
          imagePlacement: true, imageOpacity: true, imageMove: true, imageDelete: true,
          embeddedImages: true, definedImages: true, jpegAlias: true, svgLayer: true, unifiedPaths: true };
      })()`);
      console.log('DESKTOP_IMPORT_PASS', JSON.stringify(result));
      clearTimeout(timer); app.exit(0);
    } catch (error) { console.error(error); clearTimeout(timer); app.exit(1); }
  });
});
require(process.env.OFMP_TEST_APP ? path.join(process.env.OFMP_TEST_APP,'electron/main.cjs') : '../electron/main.cjs');
