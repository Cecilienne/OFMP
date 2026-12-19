const projectRoot = require("../helpers/project-root.cjs");
// Human-input regression for the smart-road/member-path contract.  It draws
// roads with Chromium pointer events, edits one real carriageway, moves the
// whole smart road, changes the junction, and captures every visual stage.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");

const output = path.join(projectRoot, ".desktop-test", 'member-reflow-' + Date.now());
let savePath;
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timeout = setTimeout(() => app.exit(1), 90000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const input = await createNativeInput(wc);
    wc.setBackgroundThrottling(false);
    const wait = (milliseconds = 180) => new Promise((resolve) => setTimeout(resolve, milliseconds));
    const run = (source) => wc.executeJavaScript(source);
    const screen = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`,
      );
    const mouse = async (point, count = 1) => {
      await input.click(point, { count });
    };
    const click = async (x, y, count = 1) => mouse(await screen(x, y), count);
    const doubleClick = async (x, y) => {
      await click(x, y);
      await click(x, y, 2);
    };
    const press = async (key) => {
      await input.key(key, { keyCode: key === 'Enter' ? 13 : key === 'Escape' ? 27 : 0 });
    };
    const centre = (selector) =>
      run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`,
      );
    const choose = async (category) => {
      const selector = `#layerList [data-category="${category}"] .layer-name`;
      await run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
      await mouse(await centre(selector));
    };
    const draw = async (points) => {
      await press('Tab');
      for (const point of points.slice(0, -1)) await click(...point);
      await doubleClick(...points.at(-1));
    };
    const shot = async (name) => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    const save = async (name) => {
      savePath = path.join(output, name + '.ofmp');
      await run("document.getElementById('save').click()");
      for (let index = 0; index < 40; index++) {
        try {
          return JSON.parse(await fs.readFile(savePath, 'utf8'));
        } catch {
          await wait(50);
        }
      }
      throw Error('save timed out');
    };
    const pathPoint = (band, fraction) =>
      run(`(()=>{
        const path=[...document.querySelectorAll('[data-smart-child]')].find((e)=>e.dataset.smartChild.toLowerCase().includes(':${band}:'.toLowerCase()))?.querySelector('path');
        if(!path)throw Error('Missing visible '+${JSON.stringify(band)}+' carriageway');
        const p=path.getPointAtLength(path.getTotalLength()*${fraction});
        const q=new DOMPoint(p.x,p.y).matrixTransform(path.getScreenCTM());
        return{x:Math.round(q.x),y:Math.round(q.y)};
      })()`);
    const drag = async (from, to) => {
      await input.drag(from, to, { steps: 30, settle: 280 });
    };
    let stage = 'startup';
    try {
      stage = 'setup';
      await fs.mkdir(output, { recursive: true });
      await run(`(async()=>{
        const {createProject}=await import('./src/editor/model/model.js');
        const p=createProject();p.extent={width:1000,height:700};p.extensions.display={lodEnabled:false};
        const transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(p)],'member-reflow.ofmp'));
        const input=document.getElementById('fileOpen');input.files=transfer.files;input.dispatchEvent(new Event('change'));
      })()`);
      await wait(500);

      await choose('trunk');
      stage = 'draw-trunk';
      await draw([
        [80, 350],
        [280, 350],
        [520, 350],
        [900, 350],
      ]);
      await choose('motorway');
      stage = 'draw-motorway';
      await draw([
        [520, 80],
        [520, 620],
      ]);
      await shot('01-drawn-crossing');

      // Directly select a rendered physical lane, then drag one of its normal
      // node handles. No model object is created by this script.
      stage = 'select-physical';
      await mouse(await pathPoint('forward', 0.23));
      await shot('02a-physical-selected');
      await fs.writeFile(
        path.join(output, 'physical-selection.json'),
        JSON.stringify(
          await run(
            "({nodes:document.querySelectorAll('circle[data-node]').length,road:!!document.querySelector('[data-smart-road=mode]'),selected:document.getElementById('selectionBadge')?.textContent})",
          ),
          null,
          2,
        ),
      );
      stage = 'drag-physical-node';
      const node = await run(
        `(()=>{const e=[...document.querySelectorAll('circle[data-node]')].find((n)=>+n.getAttribute('cx')<300);if(!e)throw Error('No member node handles');const q=new DOMPoint(+e.getAttribute('cx'),+e.getAttribute('cy')).matrixTransform(e.getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`,
      );
      await drag(node, { x: node.x, y: node.y - 52 });
      assert.ok(
        await run("!!document.querySelector('circle[data-node]')"),
        'direct carriageway edit remains an ordinary path edit',
      );
      assert.equal(
        await run("!!document.querySelector('[data-smart-road=mode]')"),
        false,
        'a direct member path has no whole-road panel',
      );
      await shot('02-member-local-edit');
      const beforeMove = await save('before-whole-road-move');

      // Click the design centreline, which is closer to the whole road than
      // to either painted carriageway, then move the whole road as one object.
      stage = 'select-whole';
      await click(190, 350);
      assert.ok(
        await run("!!document.querySelector('[data-smart-road=mode]')"),
        'centreline selects the whole intelligent road',
      );
      stage = 'move-whole';
      await drag(await screen(190, 350), await screen(225, 315));
      await shot('03-whole-road-move');
      const afterMove = await save('after-whole-road-move');
      const beforeSource = beforeMove.features.find((feature) => feature.extensions?.smartRoad?.enabled);
      const afterSource = afterMove.features.find((feature) => feature.id === beforeSource?.id);
      const beforeMember = beforeMove.features.find(
        (feature) =>
          feature.extensions?.smartPart?.materialized && feature.extensions.smartPart.parent === beforeSource?.id,
      );
      const afterMember = afterMove.features.find((feature) => feature.id === beforeMember?.id);
      assert.ok(
        beforeSource && afterSource && beforeMember && afterMember,
        'both source and selected physical member are saved',
      );
      const sourceDelta = {
        x: afterMove.nodes[afterSource.nodes[0]].x - beforeMove.nodes[beforeSource.nodes[0]].x,
        y: afterMove.nodes[afterSource.nodes[0]].y - beforeMove.nodes[beforeSource.nodes[0]].y,
      };
      assert.ok(Math.hypot(sourceDelta.x, sourceDelta.y) > 5, 'the whole smart road actually moved');
      for (let index = 0; index < beforeMember.nodes.length; index++) {
        const beforePoint = beforeMove.nodes[beforeMember.nodes[index]];
        const afterPoint = afterMove.nodes[afterMember.nodes[index]];
        assert.ok(Math.abs(afterPoint.x - beforePoint.x - sourceDelta.x) < 1e-5);
        assert.ok(Math.abs(afterPoint.y - beforePoint.y - sourceDelta.y) < 1e-5);
      }

      // Insert and remove a source node on an untouched tail segment through
      // the public I/Delete shortcuts. The real carriageway keeps the same
      // membership and receives/removes its matching ordinary node.
      stage = 'insert-source-node';
      const tailA = afterMove.nodes[afterSource.nodes.at(-2)];
      const tailB = afterMove.nodes[afterSource.nodes.at(-1)];
      const tail = { x: (tailA.x + tailB.x) / 2, y: (tailA.y + tailB.y) / 2 };
      await click(tail.x, tail.y);
      await input.move(await screen(tail.x, tail.y));
      await press('I');
      const afterInsert = await save('after-source-insert');
      const insertedSource = afterInsert.features.find((feature) => feature.id === afterSource.id);
      const insertedMember = afterInsert.features.find((feature) => feature.id === beforeMember.id);
      assert.equal(insertedSource.nodes.length, afterSource.nodes.length + 1, 'I inserts a source skeleton node');
      assert.equal(
        insertedMember.nodes.length,
        afterMember.nodes.length + 1,
        'I inserts one matching untouched member node',
      );
      stage = 'delete-source-node';
      await press('Delete');
      const afterDelete = await save('after-source-delete');
      const deletedSource = afterDelete.features.find((feature) => feature.id === afterSource.id);
      const deletedMember = afterDelete.features.find((feature) => feature.id === beforeMember.id);
      assert.equal(deletedSource.nodes.length, afterSource.nodes.length, 'Delete restores the source topology');
      assert.equal(
        deletedMember.nodes.length,
        afterMember.nodes.length,
        'Delete removes only the inherited member node',
      );

      // Continue drawing through two new points. The first is a real bend,
      // so both it and the new endpoint must remain on the same physical
      // member path instead of being collapsed into a straight chord.
      stage = 'continue-source';
      const end = afterDelete.nodes[deletedSource.nodes.at(-1)];
      await input.move(await screen(end.x, end.y));
      await wait();
      await press('Tab');
      await click(end.x + 45, end.y - 35);
      await doubleClick(end.x + 95, end.y - 75);
      const afterContinue = await save('after-source-continuation');
      const continuedSource = afterContinue.features.find((feature) => feature.id === afterSource.id);
      const continuedMember = afterContinue.features.find((feature) => feature.id === beforeMember.id);
      assert.equal(
        continuedSource.nodes.length,
        deletedSource.nodes.length + 2,
        'continuation keeps both user-drawn source points',
      );
      assert.equal(
        continuedMember.nodes.length,
        deletedMember.nodes.length + 2,
        'the member receives the bend and the endpoint',
      );

      // Change the actual crossing through its standard road-panel template
      // button. The locally edited physical path must remain visible.
      stage = 'change-junction';
      const vertical = afterContinue.features.find(
        (feature) => feature.id !== afterSource.id && feature.extensions?.smartRoad?.enabled,
      );
      const junctionPoint = {
        x: afterContinue.nodes[vertical.nodes[0]].x,
        y: afterContinue.nodes[continuedSource.nodes[0]].y,
      };
      await click(junctionPoint.x, junctionPoint.y);
      const roundabout = await run(
        "document.querySelector('[data-smart-template=roundabout]')?.getBoundingClientRect().toJSON() || null",
      );
      assert.ok(roundabout, 'clicking the eligible crossing opens its junction templates');
      await mouse({
        x: Math.round(roundabout.left + roundabout.width / 2),
        y: Math.round(roundabout.top + roundabout.height / 2),
      });
      await shot('04-junction-change');
      const afterJunction = await save('after-junction-change');
      assert.ok(
        Object.values(afterJunction.extensions.smartJunctions || {}).some((entry) => entry.template === 'roundabout'),
        'the junction template change is persisted through the ordinary crossing interaction',
      );
      const retained = afterJunction.features.find((feature) => feature.id === beforeMember.id);
      assert.ok(retained?.extensions?.smartPart?.materialized, 'the edited member survives a junction change');
      assert.deepEqual(
        retained.nodes.map((id) => afterJunction.nodes[id]),
        continuedMember.nodes.map((id) => afterContinue.nodes[id]),
        'changing a junction does not regenerate or replace the direct member path',
      );

      await fs.writeFile(
        path.join(output, 'evidence.json'),
        JSON.stringify(
          { smartChildren: await run("document.querySelectorAll('[data-smart-child]').length"), errors: [] },
          null,
          2,
        ),
      );
      console.log(output);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      try {
        await shot('failure');
      } catch {}
      try {
        await fs.writeFile(path.join(output, 'error.txt'), String(stage + '\n' + (error.stack || error)));
      } catch {}
      console.error(error.stack, output);
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);

require("../../electron/main.cjs");
