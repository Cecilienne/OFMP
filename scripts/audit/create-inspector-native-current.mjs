import fs from'node:fs/promises';
const src=await fs.readFile('scripts/desktop/desktop-editor-performance-style-current.cjs','utf8');let prefix=src.slice(0,src.indexOf("      await check('toolbar order"));prefix=prefix.replace('.desktop-test/editor-performance-style-2026-11-01/native-','.desktop-test/inspector-search-2026-11-02/native-');
const body=String.raw`
      await check('object search selects and highlights real objects',async()=>{
        await load("for(const [id,name,y]of [['a','测试大道',150],['b','测试支路',350]])addFeature(p,id==='a'?'primary':'street',[{x:100,y},{x:900,y}],{id,name,extensions:{smartRoad:{enabled:false}}});");
        await input.keyDown('Alt');await input.key('Space');await input.keyUp('Alt');await until('!document.querySelector(".object-search-overlay").hidden');
        await wc.debugger.sendCommand('Input.insertText',{text:'测试'});await wait(250);
        assert.equal(await run('document.querySelectorAll(".object-search-result").length'),2);assert.equal(await run('document.querySelector(".object-search-result strong").textContent'),'测试大道');assert.equal(await run('document.querySelector("[data-object-search]").getAttribute("data-object-search")'),'a');
        await shot('object-search');await input.key('ArrowDown');await input.key('Enter');assert.deepEqual(await run('__ofmpSelectionSummary().selected'),['b']);assert.equal(await run('document.querySelector(".object-search-overlay").hidden'),true);
        await shot('object-selected');return{};
      });
      await check('flat fill controls and ordered inspector cards',async()=>{
        await load("addFeature(p,'primary',[{x:100,y:350},{x:900,y:350}],{id:'road',extensions:{smartRoad:{enabled:false}}});");await input.click(await at(400,350));await click('.property-tabs button','道路');
        await shot('road-cards');assert.ok(await run('[...document.querySelectorAll(".property-tab-pane:not([hidden]) summary")].some(e=>e.textContent==="属性")'));
        await click('.property-tabs button','对象');assert.deepEqual(await run('[...document.querySelectorAll(".property-tab-pane:not([hidden]) > details > summary")].map(e=>e.textContent)'),['对象']);assert.equal(await run('document.querySelector("#resetStyle").hidden'),true);
        await click('#fillTool');for(const mode of ['land','building','scatter']){await click('[data-fill-type="'+mode+'"]');assert.equal(await run('document.querySelectorAll(".fill-tool details").length'),0);await shot('fill-'+mode);}
        return{};
      });
      await check('measurement supports separate completed lines',async()=>{
        await load();await click('#measureTool');await input.click(await at(100,200));await input.click(await at(400,200));await input.key('Enter');await input.click(await at(100,400));await input.click(await at(400,400));await input.key('Enter');
        assert.equal(await run('document.querySelectorAll("[data-measurement]").length'),2);await shot('measure-lines');return{};
      });
`;
const suffix=src.slice(src.indexOf('      console.log(JSON.stringify({ output, results, errors }));'));await fs.writeFile('scripts/desktop/desktop-inspector-search-current.cjs',prefix+body+suffix);
