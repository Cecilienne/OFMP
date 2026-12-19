import fs from 'node:fs/promises';
const template=await fs.readFile('scripts/desktop/desktop-editor-performance-style-current.cjs','utf8');
let prefix=template.slice(0,template.indexOf("      await check('toolbar order"));
prefix=prefix.replace(".desktop-test/editor-performance-style-2026-11-01/native-",".desktop-test/style-width-workflow-2026-11-02/native-");
const body=String.raw`
      await check('continue tool uses the original endpoint continuation on either end',async()=>{
        const evidence=[];
        for(const first of [true,false])for(const method of ['mouse','tab']){
          await load("addFeature(p,'street',[{x:200,y:250},{x:700,y:250}],{id:'road',extensions:{smartRoad:{enabled:false}}});");
          await input.click(await at(450,250));
          if(method==='mouse'){
            await click('#continueDrawingTool');
            assert.equal(await run('__ofmpSelectionSummary().tool'),'continue-pick');
            assert.equal(await run('fixture.features[0].nodes.length'),2);
            await input.click(await at(first?200:700,250));
          }else{await input.move(await at(first?200:700,250));await wait(100);await input.key('Tab');}
          await input.click(await at(first?100:800,350));await input.key('Enter');await wait(250);
          const coords=await run('fixture.features[0].nodes.map(id=>fixture.nodes[id]).map(n=>[Math.round(n.x),Math.round(n.y)])');
          assert.equal(coords.length,3);assert.deepEqual(coords[first?0:2],[first?100:800,350]);
          evidence.push({first,method,coords});
        }
        await shot('continue-endpoint');return{evidence};
      });
      await check('primary and residential appearances exchange through UI in all three themes',async()=>{
        const evidence=[];
        for(const theme of ['1','2','3'])for(const [target,source]of [['primary','street'],['street','primary']]){
          await load("for(const [category,y]of [['primary',220],['street',480]])addFeature(p,category,[{x:100,y},{x:900,y}],{id:category,style:{widthM:18},extensions:{smartRoad:{enabled:false}}});");
          await chord('ctrl+alt+'+theme);await input.click(await at(400,target==='primary'?220:480));await openStyle();
          await choose('#appearanceCategory',source);await click('#copyLayerAppearance');await until('!!document.querySelector("#layerStyle[open]")');
          await click('#layerStyle .form-tabs button','线条');
          assert.equal(await run('document.querySelector("#widthUnits").value'),'m');
          assert.equal(await run('document.querySelector("#roadWidthPreset").value'),source==='street'?'residential':'primary');
          assert.equal(await run('!!document.querySelector("#renderMode")'),false);
          await shot('copy-'+theme+'-'+source+'-to-'+target+'-settings');await click('#layerStyle button','应用');await wait(200);
          const checks=await run('(async()=>{const{resolvedStyle}=await import("./src/editor/model/style-resolver.js"),{lineWidth,drawing}=await import("./src/editor/render/render.js");const [a,b]=["'+target+'","'+source+'"].map(id=>fixture.features.find(f=>f.id===id));const out=[];for(const z of [8,9,10,12,13,15,18,20])for(const structure of ["ground","bridge","tunnel"]){const scale=2**z/156543.033928,af={...a,structure},bf={...b,structure},sa=resolvedStyle(fixture,af,z),sb=resolvedStyle(fixture,bf,z);out.push({z,structure,widthA:lineWidth(fixture,af,scale)*scale,widthB:lineWidth(fixture,bf,scale)*scale,pa:JSON.stringify([sa.color,sa.pattern,sa.casingPattern,sa.edgeColor,sa.edgeWidthPx,sa.casingWidthPx,sa.dashArray,sa.casingDashArray,sa.roadWidthPreset]),pb:JSON.stringify([sb.color,sb.pattern,sb.casingPattern,sb.edgeColor,sb.edgeWidthPx,sb.casingWidthPx,sb.dashArray,sb.casingDashArray,sb.roadWidthPreset])});}return out})()');
          for(const item of checks){assert.ok(Math.abs(item.widthA-item.widthB)<1e-8,JSON.stringify(item));assert.equal(item.pa,item.pb,JSON.stringify(item));}
          await shot('copy-'+theme+'-'+source+'-to-'+target+'-map');evidence.push({theme,target,source,checks});
        }return{evidence};
      });
      await check('three pixel sleeper line can be drawn through custom object style',async()=>{
        await load("addFeature(p,'custom_line',[{x:100,y:350},{x:900,y:350}],{id:'custom'});");
        await input.click(await at(400,350));await click('.property-tabs button','对象');
        await click('#resetStyle');await until('!!document.querySelector("#objectStyle[open]")');
        await click('#objectStyle .form-tabs button','线条');await choose('#widthUnits','px');await setNumber('#widthPx',3);
        await choose('#pattern','sleepers');await setNumber('#dashArray','4 2');await setNumber('#color','#666666');
        await shot('custom-sleepers-settings');await click('#objectStyle button','应用');await wait(200);
        const state=await run('(async()=>{const{lineWidth}=await import("./src/editor/render/render.js");const f=fixture.features[0],scale=document.getElementById("map").getScreenCTM().a;return{style:f.style,width:lineWidth(fixture,f,scale)*scale,strokes:[...document.querySelectorAll("#map [data-id=custom] path")].map(p=>({width:Number(p.getAttribute("stroke-width"))*scale,dash:p.getAttribute("stroke-dasharray")}))}})()');
        assert.equal(state.style.widthUnits,'px');assert.equal(state.width,3);assert.equal(state.style.pattern,'sleepers');assert.deepEqual(state.style.dashArray,[4,2]);assert.ok(state.strokes.some(s=>s.dash));
        await shot('custom-sleepers-map');return{state};
      });
      await check('all category width mechanisms and px units are selectable through UI',async()=>{
        await load("addFeature(p,'custom_line',[{x:100,y:350},{x:900,y:350}],{id:'custom'});");await input.click(await at(400,350));await click('.property-tabs button','对象');
        const options=await run('(async()=>{const{ROAD_WIDTH_PRESETS}=await import("./src/editor/render/road-width-presets.js");return ROAD_WIDTH_PRESETS})()'),evidence=[];
        for(const [preset]of options){
          await click('#resetStyle');await until('!!document.querySelector("#objectStyle[open]")');await click('#objectStyle .form-tabs button','线条');
          await choose('#widthUnits','m');await choose('#roadWidthPreset',preset);await setNumber('#widthM',10);
          assert.equal(await run('document.querySelector("#widthPx").closest("label").hidden'),true);
          await click('#objectStyle button','应用');await wait(100);
          const values=await run('(async()=>{const{lineWidth}=await import("./src/editor/render/render.js"),{displayedRoadPixels,widthRuleFloor}=await import("./src/editor/render/road-width-presets.js");const f=fixture.features[0],result=[];for(const z of [6,10,14,14.5,15,19]){const scale=2**z/156543.033928;result.push({z,actual:lineWidth(fixture,f,scale)*scale,expected:displayedRoadPixels(10,scale,widthRuleFloor("'+preset+'",z),"'+preset+'")})}return result})()');
          for(const v of values)assert.ok(Math.abs(v.actual-v.expected)<1e-8,JSON.stringify({preset,...v}));evidence.push({preset,values});
        }await shot('width-profiles-map');return{evidence};
      });
`;
const suffix=template.slice(template.indexOf('      console.log(JSON.stringify({ output, results, errors }));'));
await fs.writeFile('scripts/desktop/desktop-style-width-workflow-current.cjs',prefix+body+suffix);
