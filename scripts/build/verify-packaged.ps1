param([string]$ExecutablePath = '', [string]$InitialProjectPath = '', [string]$SecondProjectPath = '')
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$taskOutput = Join-Path $taskRoot ('.desktop-test\packaged-' + [DateTimeOffset]::Now.ToUnixTimeMilliseconds())
New-Item -ItemType Directory -Path $taskOutput | Out-Null
$taskListener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
$taskListener.Start()
$taskPort = $taskListener.LocalEndpoint.Port
$taskListener.Stop()
$taskExe = if ($ExecutablePath) { [IO.Path]::GetFullPath($ExecutablePath) } else { Join-Path $taskRoot 'release\OFMP_Revision_1.0.1\OFMP.exe' }
$taskProfile = Join-Path $taskOutput 'profile'
$env:ELECTRON_RUN_AS_NODE = $null
$taskArguments = @("--remote-debugging-port=$taskPort", "--user-data-dir=`"$taskProfile`"")
if ($InitialProjectPath) { $taskArguments += "`"$([IO.Path]::GetFullPath($InitialProjectPath))`"" }
$taskProcess = Start-Process -FilePath $taskExe -ArgumentList $taskArguments -WindowStyle Hidden -PassThru
$taskSocket = [System.Net.WebSockets.ClientWebSocket]::new()
try {
    $taskTabs = $null
    for ($taskAttempt = 0; $taskAttempt -lt 60; $taskAttempt++) {
        try { $taskTabs = Invoke-RestMethod "http://127.0.0.1:$taskPort/json/list"; if ($taskTabs.Count) { break } } catch {}
        Start-Sleep -Milliseconds 200
    }
    $taskTab = $taskTabs | Where-Object { $_.type -eq 'page' } | Select-Object -First 1
    if (!$taskTab) { throw 'Packaged executable did not expose its page' }
    $taskSocket.ConnectAsync([Uri]$taskTab.webSocketDebuggerUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
    function Invoke-TaskCdp($taskMethod, $taskParams, $taskCommandId) {
        $taskBytes = [Text.Encoding]::UTF8.GetBytes((@{id=$taskCommandId;method=$taskMethod;params=$taskParams} | ConvertTo-Json -Depth 20 -Compress))
        $taskSocket.SendAsync([ArraySegment[byte]]::new($taskBytes), [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
        do {
            $taskStream = [IO.MemoryStream]::new()
            do {
                $taskBuffer = [byte[]]::new(65536)
                $taskRead = $taskSocket.ReceiveAsync([ArraySegment[byte]]::new($taskBuffer), [Threading.CancellationToken]::None).GetAwaiter().GetResult()
                if ($taskRead.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) { throw 'Desktop closed unexpectedly' }
                $taskStream.Write($taskBuffer, 0, $taskRead.Count)
            } while (!$taskRead.EndOfMessage)
            $taskResponse = [Text.Encoding]::UTF8.GetString($taskStream.ToArray()) | ConvertFrom-Json
            $taskStream.Dispose()
        } while ($taskResponse.id -ne $taskCommandId)
        if ($taskResponse.error) { throw ($taskResponse.error | ConvertTo-Json) }
        return $taskResponse.result
    }
    function Assert-TaskOpenedFile($taskFile) {
        $taskExpectedName = (Get-Content -LiteralPath $taskFile -Raw -Encoding UTF8 | ConvertFrom-Json -ErrorAction Stop).name | ConvertTo-Json -Compress
        for ($taskOpenAttempt = 0; $taskOpenAttempt -lt 120; $taskOpenAttempt++) {
            $taskOpened = Invoke-TaskCdp 'Runtime.evaluate' @{expression="document.getElementById('projectName')?.value===$taskExpectedName";returnByValue=$true} 810
            if ($taskOpened.result.value) { return }
            Start-Sleep -Milliseconds 100
        }
        throw "Packaged EXE did not open the file: $taskFile"
    }
    if ($InitialProjectPath) { Assert-TaskOpenedFile $InitialProjectPath; Write-Output 'PACKAGED_INITIAL_FILE_PASS' }
    if ($SecondProjectPath) {
        $taskSecondProcess = Start-Process -FilePath $taskExe -ArgumentList @("--user-data-dir=`"$taskProfile`"", "`"$([IO.Path]::GetFullPath($SecondProjectPath))`"") -WindowStyle Hidden -PassThru
        try { Assert-TaskOpenedFile $SecondProjectPath; Write-Output 'PACKAGED_SECOND_FILE_PASS' }
        finally { if (!$taskSecondProcess.HasExited -and !$taskSecondProcess.WaitForExit(5000)) { $taskSecondProcess.Kill() }; $taskSecondProcess.Dispose() }
    }
    $taskExpression = @'
(async()=>{
 await new Promise(r=>setTimeout(r,800));
 const model=await import('./src/editor/model/model.js');
 const manifest=await (await fetch('./package.json')).json();
 for(let n=0;n<50&&typeof window.__ofmpLoadProjectForTest!=='function';n++)await new Promise(r=>setTimeout(r,100));
 await window.__ofmpLoadProjectForTest(model.createProject());
 if(manifest.version!=='1.0.1'||!document.title.endsWith('OFMP 1.0.1')||document.getElementById('editJunctions')||document.getElementById('editRamps'))throw Error('Packaged smart-road build is outdated');
 const {deriveSmartProject}=await import('./src/smart-roads/model/derived-project.js');
 const p=model.createProject();model.addFeature(p,'primary',[{x:0,y:0},{x:100,y:0}],{extensions:{smartRoad:{enabled:true,mode:'divided'}}});
 if(deriveSmartProject(p).features.length<2)throw Error('Packaged smart-road generator failed');
 const gray=await (await fetch('./assets/style-presets/gray.style')).json(),dark=await (await fetch('./assets/style-presets/dark.style')).json();
 const bright=await(await fetch('./assets/style-presets/bright.style')).json();
 if(gray.name!=='灰色样式'||bright.name!=='明亮样式'||bright.display.minZoom.building!==17||dark.name!=='暗黑样式'||dark.theme.background!=='#171a1f')throw Error('Packaged preset resources are outdated: '+JSON.stringify({gray:gray.name,bright:bright.name,dark:dark.name,background:dark.theme.background,location:location.href}));
 if(gray.styles.primary.arrowColor!=='#46525e'||dark.styles.primary.arrowColor!=='#394754')throw Error('Packaged arrow palettes are outdated');
 const osm=await(await fetch('./assets/style-presets/osm-carto.style')).json();
 if(!document.getElementById('deleteNodeTool')||!document.getElementById('editActionsTool')||!document.getElementById('panTool'))throw Error('Packaged touch toolbar is missing');
 const {BUS_SCATTER_DATA}=await import('./src/editor/scatter/bus.js');
 if(BUS_SCATTER_DATA.version!==2||!BUS_SCATTER_DATA.spatialStatistics)throw Error('Packaged bus statistics are outdated');
 for(const preset of [gray,dark])for(const id of ['metro','rail','rail_highspeed','light_rail','tram','funicular']){const style=preset.styles[id];if(style.paintClass!=='below-icons'||style.widthPx!==1.5||style.edgeWidthPx!==0.5||style.edgeColor!=='#ffffff')throw Error('Packaged transit styles are outdated: '+id);}
 const {editableStyleRanges}=await import('./src/editor/model/style-range-authoring.js');
 const sparse={color:'#ffffff',structureStyles:{bridge:{color:'#111111'}}},stops=[];editableStyleRanges(sparse,stops);
 if(sparse.structureStyles||stops[0]?.style?.structureStyles?.bridge?.color!=='#111111')throw Error('Packaged zoom style authoring failed');

 if(!osm.styles.primary.roadRef.enabled||osm.styles.primary.roadRef.fillColor!=='#f6e4cf')throw Error('Packaged road reference styles are missing');
 const {labelLayout}=await import('./src/editor/render/tiles.js');
 const numbered=model.addFeature(p,'primary',[{x:0,y:300},{x:10000,y:300}],{properties:{ref:'G123'}});
 if(!labelLayout(p,[numbered],2**16/156543.033928).some(m=>m.kind==='shield'))throw Error('Packaged shield renderer failed');
 const {connectSmartRoadCrossings,mergeSmartRoadsAtNodes}=await import('./src/smart-roads/model/smart-topology.js'),{splitLineAt}=await import('./src/editor/geometry/geometry.js');
 const family=model.createProject(),source=model.addFeature(family,'primary',[{x:0,y:0},{x:300,y:0},{x:600,y:0}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:10,backwardWidth:10,medianWidth:4}}});
 connectSmartRoadCrossings(family,source);const member=family.features.find(f=>f.extensions?.smartPart?.parent===source.id),cut=member.nodes[1],tail=splitLineAt(family,member,cut);
 mergeSmartRoadsAtNodes(family,member,tail,cut,cut);
 if(member.extensions.smartPart.sourceFrom!==0||member.extensions.smartPart.sourceTo!==1)throw Error('Packaged smart member merger failed');
 const second=model.addFeature(family,'primary',[{x:600,y:0},{x:900,y:0},{x:1200,y:0}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:10,backwardWidth:10,medianWidth:4}}});
 connectSmartRoadCrossings(family,second);
 const inside=family.features.filter(f=>f.extensions?.smartPart?.role==='main').flatMap(f=>f.nodes.slice(1,-1));
 mergeSmartRoadsAtNodes(family,source,second,source.nodes.at(-1),second.nodes[0]);
 const surviving=new Set(family.features.filter(f=>f.extensions?.smartPart?.parent===source.id).flatMap(f=>f.nodes));
 if(inside.some(id=>!surviving.has(id)))throw Error('Packaged source merge lost unchanged node identities');
 const {copyObjects,pasteObjects}=await import('./src/editor/geometry/object-edit.js'),{manualIntervals}=await import('./src/smart-roads/model/manual-sections.js');
 const copied=pasteObjects(family,copyObjects(family,[source.id]),{x:20,y:800}),newSource=copied.find(f=>f.extensions?.smartRoad?.enabled),newMembers=copied.filter(f=>f.extensions?.smartPart?.parent===newSource.id);
 if(newMembers.length!==2||newMembers.some(f=>manualIntervals(family,f).length))throw Error('Packaged source copy lost live member baselines');
 const {saveObjectAsLayer}=await import('./src/editor/model/project-layers.js'),{styleBundle}=await import('./src/editor/model/style-io.js');
 const marker=model.addFeature(p,'custom_point',[{x:50,y:50}],{style:{color:'#227799'}}),custom=saveObjectAsLayer(p,marker,{group:'设施',name:'发布核对'}).layer;
 if(!model.projectCategories(p).some(c=>c.id===custom.id)||styleBundle(p).styles[custom.id])throw Error('Packaged project layer isolation failed');
 const {projectedGridPlan}=await import('./src/planet/grid-plan.js'),{planetParameters,projectCoordinate}=await import('./src/planet/coordinates.js');
 const projection=planetParameters({editorProjection:'north'}),center=projectCoordinate(30,70,projection),grid=projectedGridPlan(projection,{x:center.x-5000,y:center.y-3000,w:10000,h:6000});
 if(grid.lines.length<4||grid.lines.length>40)throw Error('Packaged adaptive graticule failed');
 const geo=await window.desktop.decodeGeoTIFF('__TIFF_FIXTURE__');
 if(geo.widthM!==20||geo.heightM!==20||!geo.data.startsWith('data:image/png;'))throw Error('Packaged GeoTIFF decoder failed');
 const administrative=await import('./src/editor/model/administrative-boundaries.js');
 const regions=model.createProject(),left=model.addFeature(regions,'custom_text',[{x:25,y:50}],{name:'西区',properties:{admin_level:'8'}}),right=model.addFeature(regions,'custom_text',[{x:75,y:50}],{name:'东区',properties:{admin_level:'8'}});
 const boundary=points=>model.addFeature(regions,'boundary_local',points.map(([x,y])=>({x,y})));
 const borders=[boundary([[0,0],[100,0]]),boundary([[100,0],[100,100]]),boundary([[100,100],[0,100]]),boundary([[0,100],[0,0]])];
 administrative.setAdminRelation(regions,left,borders[3]);administrative.setAdminRelation(regions,right,borders[1]);
 const middle=boundary([[50,0],[50,100]]);administrative.setAdminRelation(regions,left,middle);
 administrative.maintainAdministrativeBoundaries(regions,{complete:true});
 if([left,right].some(f=>!administrative.adminBoundaries(regions,f).length||administrative.administrativeProblems(regions,f).length))throw Error('Packaged administrative topology failed');
 if(administrative.boundaryLabelGroups(regions,middle).length!==2||!dark.styles.boundary_local.label.boundaryNames)throw Error('Packaged administrative labels failed');
 if(model.categories.some(c=>['boundary','label_poi'].includes(c.id)))throw Error('Packaged retired layer catalog is outdated');
 const {toggleSmartRoad}=await import('./src/smart-roads/model/profile.js');regions.defaults.primary={smartRoadEnabled:false,style:{widthM:11}};
 const ordinary=model.addFeature(regions,'primary',[{x:0,y:300},{x:100,y:300}]);toggleSmartRoad(regions,ordinary,true);
 if(ordinary.extensions.smartRoad.forwardWidth!==11)throw Error('Packaged smart width enable failed');toggleSmartRoad(regions,ordinary,false);
 if(ordinary.style.widthM!==11)throw Error('Packaged smart width disable failed');
 const gapProject=model.createProject();gapProject.extent={width:1400,height:900};
 const makeGapRoad=points=>{const f=model.addFeature(gapProject,'primary',points.map(([x,y])=>({x,y})),{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:10,backwardWidth:10,medianWidth:4}}});connectSmartRoadCrossings(gapProject,f);return f};
 const gapA=makeGapRoad([[100,400],[250,400],[400,400]]),gapB=makeGapRoad([[700,500],[850,500],[1100,500]]);
 const {applyRoadProfile:adoptGapProfile}=await import('./src/smart-roads/model/profile.js');adoptGapProfile(gapProject,gapA,{...gapA.extensions.smartRoad,forwardWidth:15,backwardWidth:15,medianWidth:8});
 mergeSmartRoadsAtNodes(gapProject,gapA,gapB,gapA.nodes.at(-1),gapB.nodes[0]);
 const gapMains=deriveSmartProject(gapProject).features.filter(f=>f.extensions?.smartPart?.role==='main');
 if(gapMains.length!==2||gapMains.some(f=>!gapProject.features.some(g=>g.id===f.id)))throw Error('Packaged separated smart-road merge generated duplicate connectors');
 const {createPlanet}=await import('./src/planet/project.js'),{applyStyleBundle}=await import('./src/editor/model/style-io.js'),{resolvedStyle}=await import('./src/editor/model/style-resolver.js'),{HistoryCodec}=await import('./src/editor/state/history-codec.js');
 const planet=createPlanet();if(!planet.extensions.display.styleRanges?.metro_station)throw Error('Packaged planet dropped preset zoom rules');
 applyStyleBundle(planet,gray,{replace:true});const station={category:'metro_station',geometry:'point',style:{}};
 const restoredPlanet=model.validateProject(structuredClone(planet));
 if(resolvedStyle(restoredPlanet,station,14).iconSizePx!==resolvedStyle(planet,station,14).iconSizePx)throw Error('Packaged planet style changes on reload');
 planet.styles.metro_station.iconSizePx=27;const historyCodec=new HistoryCodec();
 if(resolvedStyle(historyCodec.restore(historyCodec.capture(planet)),station,14).iconSizePx!==27)throw Error('Packaged planet style context lost in history');
 const imageMap=model.createProject();imageMap.references=[{id:'alpha',kind:'image',data:geo.data,x:0,y:0,width:20,height:20,opacity:1}];imageMap.extensions.layers={opacity:{'reference:alpha':.5}};
 const {importMap}=await import('./src/planet/transfer.js'),imported=importMap(planet,imageMap,{x:1000,y:1000,w:20,h:20,scale:1},false),imageId=imported.refIds.get('alpha');
 if(planet.references[0].data!==geo.data||planet.extensions.layers.opacity['reference:'+imageId]!==.5)throw Error('Packaged import lost source pixels or opacity');
 const {mercatorSelection}=await import('./src/planet/edit-window.js');
 for(const polar of ['north','south']){const lat=polar==='north'?30:-30,selection=mercatorSelection({...planet.extensions.planet,editorProjection:polar},{selectionCorners:[{longitude:120,latitude:lat+.1},{longitude:120.1,latitude:lat-.1}]});if(selection.projection.editorProjection!=='mercator'||selection.box.polarPolygon||selection.box.w<=0||selection.box.h<=0)throw Error('Packaged polar crop is not a Mercator workspace')}
 const {GlobeView}=await import('./src/planet/globe.js'),renderGlobe=GlobeView.prototype.render;GlobeView.prototype.render=function(...args){window.packagedGlobe=this;return renderGlobe.apply(this,args)};
 applyStyleBundle(planet,dark,{replace:true});planet.extensions.planet.zoom=8;await window.__ofmpLoadProjectForTest(planet);await new Promise(r=>setTimeout(r,250));
 if(window.packagedGlobe?.mesh.material.color.getHexString()!=='171a1f')throw Error('Packaged globe background ignores style');
 const {FillClient}=await import('./src/editor/fill/client.js'),fillClient=new FillClient(),fillMap=model.createProject();
 fillMap.extent={width:600,height:450};fillMap.extensions.display.lodEnabled=false;
 const generated=await fillClient.request(fillMap,1,{mode:'building',options:{style:'japan',buildingMode:'draw'},rings:[[{x:100,y:100},{x:350,y:100},{x:350,y:300},{x:100,y:300}]],point:{x:200,y:200},seed:'packaged-fill'},1);
 if(!generated?.buildings?.length)throw Error('Packaged building worker or compressed packs failed');
 const singleGenerated=await fillClient.request(fillMap,1,{mode:'building',options:{style:'japan',buildingMode:'single'},point:{x:420,y:180},seed:'packaged-single'},1);
 if(singleGenerated?.buildings?.length!==1)throw Error('Packaged single building generation failed');
 const lineGenerated=await fillClient.request(fillMap,1,{mode:'building',options:{style:'japan',buildingMode:'line'},point:{x:100,y:380},line:[{x:100,y:380},{x:500,y:380}],seed:'packaged-line'},1);
 if(lineGenerated?.buildings?.length<5)throw Error('Packaged along-line generation failed');fillClient.close();
 const {splitTargetRingIntoParts,createSeededRandom}=await import('./src/building/src/ofmp-generator.mjs'),{gunzipSync}=await import('./assets/vendor/fflate/fflate.js');
 const readPack=async style=>JSON.parse(new TextDecoder().decode(gunzipSync(new Uint8Array(await(await fetch('./src/building/runtime-data/'+style+'/templates-v1.json.gz')).arrayBuffer()))));
 const splitFixture=__SUBDIVISION_FIXTURE__,chinaPack=await readPack('china'),splitMenus=new Set();
 for(let i=0;i<5;i++)splitMenus.add(JSON.stringify(splitTargetRingIntoParts(splitFixture.rings[0],chinaPack,[],{random:createSeededRandom('subdivision-'+i)}).map(p=>p.rings)));
 if(splitMenus.size<4)throw Error('Packaged subdivision search still repeats the central plan');
 const {generateSingleBuilding}=await import('./src/building/src/individual-buildings.mjs'),{polygonArea}=await import('./src/building/src/geometry.mjs'),openFixture=__OPEN_GAP_FIXTURE__;
 const openBuilding=generateSingleBuilding(await readPack('japan'),{...openFixture,random:createSeededRandom('open-gap-0')});
 if(!openBuilding?.matchedToGap||polygonArea(openBuilding.ring)<180)throw Error('Packaged open gap still falls back to a tiny diagonal house');
 for(const ring of generated.buildings)model.addFeature(fillMap,'building',ring.slice(0,-1));await window.__ofmpLoadProjectForTest(fillMap);
 document.querySelector('[data-category="building"] .layer-name')?.click();document.getElementById('fillTool').click();
 if(!document.querySelector('[data-fill-style]'))throw Error('Packaged fill inspector failed');
 return {title:document.title,version:manifest.version,smartRoads:true,smartMergeCoverage:true,ready:!!document.getElementById('layerSearch'),desktop:typeof window.desktop.autosave==='function',scale:document.querySelector('.scale').textContent,categories:model.categories.length,schema:model.VERSION,geotiff:true,newPresets:true,projectLayers:true,administrative:true,adaptiveGridLines:grid.lines.length,planetStyleContext:true,planetImportAlpha:true,globeBackground:true,polarMercatorWorkspace:true,smartFill:true,buildingWorker:true,singleBuilding:singleGenerated.buildings.length,alongLineBuildings:lineGenerated.buildings.length,generatedBuildings:generated.buildings.length,subdivisionMenus:splitMenus.size,openInfillArea:polygonArea(openBuilding.ring)};
})()
'@
    $taskExpression=$taskExpression.Replace('__TIFF_FIXTURE__',(Get-Content -LiteralPath (Join-Path $taskRoot '.desktop-test\geotiff-fixture.b64') -Raw).Trim())
    $taskExpression=$taskExpression.Replace('__SUBDIVISION_FIXTURE__',(Get-Content -LiteralPath (Join-Path $taskRoot 'tests\fixtures\building\diverse-large-block.json') -Raw).Trim())
    $taskExpression=$taskExpression.Replace('__OPEN_GAP_FIXTURE__',(Get-Content -LiteralPath (Join-Path $taskRoot 'tests\fixtures\building\open-building-gap.json') -Raw).Trim())
    $taskResult = Invoke-TaskCdp 'Runtime.evaluate' @{expression=$taskExpression;awaitPromise=$true;returnByValue=$true} 1
    if ($taskResult.exceptionDetails) { throw ($taskResult.exceptionDetails | ConvertTo-Json -Depth 10) }
    $taskHealth = $taskResult.result.value
    if (!$taskHealth.ready -or !$taskHealth.desktop -or $taskHealth.schema -ne 5) { throw 'Packaged desktop initialization failed' }
    $taskCapture = Invoke-TaskCdp 'Page.captureScreenshot' @{format='png'} 2
    [IO.File]::WriteAllBytes((Join-Path $taskOutput 'packaged.png'), [Convert]::FromBase64String($taskCapture.data))
    $taskHealth | ConvertTo-Json | Set-Content (Join-Path $taskOutput 'result.json')
    Write-Output ('PACKAGED_EXE_PASS ' + ($taskHealth | ConvertTo-Json -Compress))
} finally {
    $taskSocket.Dispose()
    if (!$taskProcess.HasExited) { $taskProcess.CloseMainWindow() | Out-Null; if (!$taskProcess.WaitForExit(5000)) { $taskProcess.Kill() } }
    $taskProcess.Dispose()
}
