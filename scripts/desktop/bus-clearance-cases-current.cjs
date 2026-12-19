module.exports = async ({
  load,
  run,
  input,
  at,
  click,
  shot,
  check,
  win,
  wc,
  wait,
  setNumber,
  fs,
  path,
  output,
}) => {
  const source = JSON.parse(
    await fs.readFile(
      path.join(
        __dirname,
        "../../.desktop-test/bus-clearance-2026-11-02/source.ofmp",
      ),
      "utf8",
    ),
  );
  await run(`window.auditSource=${JSON.stringify(source)}`);
  const crop = async (
    x,
    y,
    w,
    h,
    { fixed = false, remove = false, stops = false } = {},
  ) => {
    await load(`const{fillSnapshot}=await import('./src/editor/fill/snapshot.js');const{validateProject}=await import('./src/editor/model/model.js');const s=fillSnapshot(validateProject(structuredClone(auditSource)),1,1);p.extent={width:${w},height:${h}};window.auditCrop={x:${x},y:${y}};window.auditSnapshot=s;
      for(const f of s.features){if(!f.rings?.[0]?.length||!['road','building','land','water','path'].includes(f.role))continue;const qs=f.rings.flat(),xs=qs.map(q=>q.x),ys=qs.map(q=>q.y);if(Math.max(...xs)<${x}||Math.min(...xs)>${x + w}||Math.max(...ys)<${y}||Math.min(...ys)>${y + h})continue;if(${remove}&&f.id==='5fdc70a7-e24e-437f-bc2d-9bc10c7fe449')continue;
      addFeature(p,f.category,f.rings[0].map(q=>({x:q.x-${x},y:q.y-${y}})),{id:f.id,name:f.name||'',style:f.role==='road'?{widthM:f.widthM}:{},properties:f.oneway?{oneway:f.oneway}:{},extensions:{smartRoad:{enabled:false}}});}
      ${fixed ? `const{postMatchBuildings}=await import('./src/editor/fill/post-match.js');const{polygon}=await import('./src/editor/fill/geometry.js');const f=p.features.find(f=>f.id==='5fdc70a7-e24e-437f-bc2d-9bc10c7fe449'),r=f.nodes.map(id=>p.nodes[id]),roads=s.features.filter(f=>f.role==='road').map(f=>({points:f.rings[0].map(q=>({x:q.x-${x},y:q.y-${y}})),widthM:f.widthM})),obstacles=p.features.filter(q=>q.geometry==='polygon'&&q.id!==f.id).map(q=>polygon([q.nodes.map(id=>p.nodes[id])]));const result=postMatchBuildings([r],[polygon([[{x:0,y:0},{x:${w},y:0},{x:${w},y:${h}},{x:0,y:${h}}]])],roads,obstacles,{roadClearance:2.5});if(!result.buildings[0])throw Error('correction lost building');f.nodes.forEach((id,i)=>Object.assign(p.nodes[id],result.buildings[0][i]));window.auditCorrection=result.adjustments;` : ""}
      ${stops ? `const result=await fetch(${JSON.stringify("file:///" + path.join(__dirname, "../../.desktop-test/bus-clearance-2026-11-02/bus-performance.json").replaceAll("\\", "/"))}).then(r=>r.json());for(const row of result.results)for(const q of row.points){if(q.x<${x}||q.x>${x + w}||q.y<${y}||q.y>${y + h})continue;addFeature(p,row.category,[{x:q.x-${x},y:q.y-${y}}]);}` : ""};validateProject(p);`);
  };
  await check(
    "side range buttons occupy one row at different inspector widths",
    async () => {
      await load(
        "addFeature(p,'primary',[{x:100,y:350},{x:900,y:350}],{id:'smart',extensions:{smartRoad:{enabled:true}},style:{widthM:10}})",
      );
      await input.click(await at(400, 350));
      await click(".property-tabs button", "道路");
      const measurements=[];
      for(const width of [240,300,400]){
        const handle=await run(`(()=>{const r=document.querySelector('.sidebar-resizer.right').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,width:document.querySelector('.inspector').getBoundingClientRect().width}})()`);
        await input.drag(handle,{x:handle.x+handle.width-width,y:handle.y},{steps:6});
        await run(`document.querySelector('[data-side-range=true]').scrollIntoView({block:'center'})`);await wait(150);
        const state = await run(`(()=>{const a=document.querySelector('[data-side-range=true]'),b=document.querySelector('[data-side-range=false]');const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return{y:x.y,otherY:y.y,width:x.width,otherWidth:y.width}})()`);
        require('node:assert/strict').equal(state.y,state.otherY);await shot('side-range-row-'+width,'.inspector');measurements.push({inspectorWidth:width,...state});
      }return{measurements};
    },
  );
  await check(
    "engineering curvature rate edits persist independently through native inputs",
    async () => {
      await load();
      await click("[data-category=primary] .layer-name");
      await click("#engineeringTool");
      const select = await run(
        `(()=>{const e=[...document.querySelectorAll('label')].find(e=>e.textContent.includes('最大曲率变化率')),i=e.querySelector('input');i.id='auditCurvatureRate';return true})()`,
      );
      await setNumber("#auditCurvatureRate", 250);
      await shot("engineering-rate", ".inspector");
      await click("#engineeringTool");
      await click("#engineeringTool");
      const rate = await run(
        `Number([...document.querySelectorAll('label')].find(e=>e.textContent.includes('最大曲率变化率')).querySelector('input').value)`,
      );
      require("node:assert/strict").equal(rate, 250);
      await click('#engineeringTool');await click('#layerSearch');await wc.debugger.sendCommand('Input.insertText',{text:'干线铁路'});await click('[data-category=rail] .layer-name');await click('#engineeringTool');
      const field=`[...document.querySelectorAll('label')].find(e=>e.textContent.includes('最大曲率变化率')).querySelector('input')`;
      require('node:assert/strict').notEqual(await run(`Number(${field}.value)`),250);await run(`${field}.id='auditCurvatureRate'`);await setNumber('#auditCurvatureRate',50);
      await click('#engineeringTool');await click('#engineeringTool');require('node:assert/strict').equal(await run(`Number(${field}.value)`),50);
      return { roadRate:rate/1e6,railRate:50/1e6 };
    },
  );
  await check(
    "real building road clearance before and after inward translation",
    async () => {
      await crop(15850, 7950, 450, 340);
      await shot("actual-clearance-before");
      await crop(15850, 7950, 450, 340, { fixed: true });
      await shot("actual-clearance-after");
      return { adjustments: await run("auditCorrection") };
    },
  );
  await check(
    "actual native single building generation respects requested clearance",
    async () => {
      await crop(15850, 7950, 450, 340, { remove: true });
      await click("#fillTool");
      await click("[data-fill-type=building]");
      await click("[data-fill-mode]");
      await input.key("End");
      await input.key("Enter");
      await setNumber("[data-fill-option=roadClearance]", 2.5);
      const before = await run("fixture.features.length");
      await input.click(await at(238.69, 168.64));
      for (let i = 0; i < 140; i++) {
        if (await run(`fixture.features.length>${before}`)) break;
        await wait(100);
      }
      require("node:assert/strict").ok(
        await run(`fixture.features.length>${before}`),
        "generation did not create building",
      );
      const clear = await run(
        `(async()=>{const{ringCrossesRoad}=await import('./src/building/src/ofmp-generator.mjs');const roads=auditSnapshot.features.filter(f=>f.role==='road').map(f=>({points:f.rings[0].map(q=>({x:q.x-auditCrop.x,y:q.y-auditCrop.y})),widthM:f.widthM}));return fixture.features.slice(${before}).every(f=>!ringCrossesRoad([f.nodes.map(id=>fixture.nodes[id])],roads,2.5))})()`,
      );
      require("node:assert/strict").equal(
        clear,
        true,
        "generated building fails requested 2.5m setback",
      );
      await shot("actual-generated-single");
      return {
        clear,
        created: await run(
          `fixture.features.slice(${before}).map(f=>({category:f.category,metadata:f.extensions.buildingGenerator}))`,
        ),
      };
    },
  );
  await check(
    "bus stop scatter inspected across actual completed neighbourhoods",
    async () => {
      const points = JSON.parse(
        await fs.readFile(
          path.join(
            __dirname,
            "../../.desktop-test/bus-clearance-2026-11-02/bus-performance.json",
          ),
          "utf8",
        ),
      ).results.find((r) => r.category === "bus_stop").points;
      const seeds = [points[0]];
      while (seeds.length < 4) {
        const q = points
          .slice()
          .sort(
            (a, b) =>
              Math.min(
                ...seeds.map((s) => (b.x - s.x) ** 2 + (b.y - s.y) ** 2),
              ) -
              Math.min(
                ...seeds.map((s) => (a.x - s.x) ** 2 + (a.y - s.y) ** 2),
              ),
          )[0];
        seeds.push(q);
      }
      for (let i = 0; i < seeds.length; i++) {
        const q = seeds[i];
        await crop(q.x - 700, q.y - 500, 1400, 1000, { stops: true });
        await shot("actual-bus-neighbourhood-" + i);
      }
      return { totalBusStops: points.length, neighbourhoods: seeds };
    },
  );
  await check('native built-up bus scatter uses the actual complete saved city',async()=>{
    await load('Object.assign(p,structuredClone(auditSource));');
    await click('#fillTool');await click('[data-fill-type=scatter]');
    const index=await run(`[...document.querySelector('[data-scatter-category]').options].findIndex(o=>o.value==='bus_stop')`);
    require('node:assert/strict').ok(index>=0);await click('[data-scatter-category]');await input.key('Home');for(let i=0;i<index;i++)await input.key('ArrowDown');await input.key('Enter');await wait(250);
    require('node:assert/strict').equal(await run(`document.querySelector('[data-scatter-category]').value`),'bus_stop');
    await setNumber('[data-scatter-density]',1);
    const initial=await run(`fixture.features.filter(f=>f.category==='bus_stop').length`),point=await at(16088.69,8118.64);await input.move(point);
    for(let i=0;i<200;i++){if(await run(`document.querySelectorAll('[data-scatter-preview]').length>0`))break;await wait(100);}
    const preview=await run(`document.querySelectorAll('[data-scatter-preview]').length`);require('node:assert/strict').ok(preview>0,'no bus preview');await shot('actual-full-city-bus-preview');
    await input.click(point);for(let i=0;i<200;i++){if(await run(`fixture.features.filter(f=>f.category==='bus_stop').length>${initial}`))break;await wait(100);}
    const generated=await run(`fixture.features.filter(f=>f.category==='bus_stop').length-${initial}`);require('node:assert/strict').ok(generated>0);await shot('actual-full-city-bus-generated');return{initial,preview,generated};
  });
  await check(
    "same direction shared endpoint has no visible seam in all three styles",
    async () => {
      for (const theme of ["osm", "gray", "dark"]) {
        await load(
          `const{applyStyleBundle}=await import('./src/editor/model/style-io.js');const{stylePreset}=await import('./src/editor/model/style-resource.js');applyStyleBundle(p,stylePreset('${theme}'),{replace:true});addFeature(p,'primary',[{x:100,y:190},{x:500.33,y:350.77}],{id:'left',style:{widthM:20},extensions:{smartRoad:{enabled:false}}});addFeature(p,'primary',[{x:500.33,y:350.77},{x:900.66,y:511.54}],{id:'right',style:{widthM:20},extensions:{smartRoad:{enabled:false}}});`,
        );
        await shot("shared-endpoint-" + theme);
        await input.wheel(await at(500.33, 350.77), -450);
        await wait(300);
        await shot("shared-endpoint-" + theme + "-zoom");
      }
      return {};
    },
  );
};
