import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, category } from '../../src/editor/model/model.js';
import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { settings, minimumZoom, ROAD_MIN_ZOOM, TRANSPORT_MIN_ZOOM } from '../../src/editor/state/settings.js';
import { transferObjects, copyObjects, pasteObjects } from '../../src/editor/geometry/object-edit.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { arrowLayout, labelLayout } from '../../src/editor/render/tiles.js';
import { drawing, lineWidth } from '../../src/editor/render/render.js';
import { setStructureSpan } from '../../src/editor/geometry/bridges.js';
globalThis.crypto ??= webcrypto;
const output={};
const pts=(...pairs)=>pairs.map(([x,y])=>({x,y}));
{
  const p=createProject();output.placeStorage=['label_village','label_town'].map(id=>{const f=addFeature(p,id,pts([0,0]));return{id,objectLabel:f.label,at14:resolvedTextStyle(p,f,14),at18:resolvedTextStyle(p,f,18)}});
}
{
  const p=createProject(),f=addFeature(p,'primary',pts([0,0],[100,0]),{style:{widthM:17,color:'#123456'},properties:{oneway:'-1',lanes:3},structure:'bridge',level:4});
  p.styles.secondary={color:'#fedcba'};p.defaults.secondary={style:{widthM:8,color:'#abcdef'}};
  transferObjects(p,[f],'secondary',{preserveAttributes:true});
  output.transfer={style:f.style,renderedColor:resolvedStyle(p,f,18).color,properties:f.properties,level:f.level,structure:f.structure};
  const source=addFeature(p,'primary',pts([0,200],[100,200]),{style:{widthM:19}}),copy=pasteObjects(p,copyObjects(p,[source.id]),{x:0,y:20})[0];
  transferObjects(p,[copy],'secondary',{preserveAttributes:true});output.paste={style:copy.style,renderedColor:resolvedStyle(p,copy,18).color};
}
{
  const p=createProject(),codec=new HistoryCodec();codec.capture(p);const initial=codec.stats();
  const image='data:image/png;base64,'+'A'.repeat(10*1024*1024);p.references.push({data:image});
  let totalBytes=0,first;for(let i=0;i<200;i++){p.name='地图 '+i;const state=codec.capture(p);first??=state;totalBytes+=Buffer.byteLength(state);}
  output.history={initial,after:codec.stats(),totalSnapshotBytes:totalBytes,totalSnapshotMiB:totalBytes/1048576,imageExact:codec.restore(first).references[0].data===image,imageBlobs:[...codec.assets.values()].filter(v=>v===image).length};
}
{
  const p=createProject(),f=addFeature(p,'primary',pts([0,300],[1000,300]),{style:{widthM:30,arrowSpacingPx:100},properties:{oneway:'yes'}});
  output.arrows={defaultStart:settings(p).arrowMinZoom,actualStyleSpacing:resolvedStyle(p,f,Math.log2(156543.033928*2)).arrowSpacingPx,oneWayCount:arrowLayout(p,f,2).length,distances:arrowLayout(p,f,2).slice(0,6).map(m=>m.distance)};
  f.properties.oneway='no';p.extensions.display.arrowSpacingPx=200;output.arrows.twoWayCount=arrowLayout(p,f,2).length;
  const rail=addFeature(p,'rail_highspeed',pts([0,0],[1000,0]),{style:{widthPx:5}});
  output.widths=[.1,1,5].map(scale=>({scale,railPixelWidth:lineWidth(p,rail,scale)*scale,railAuthoredPx:resolvedStyle(p,rail,Math.log2(156543.033928*scale)).widthPx,roadM:lineWidth(p,f,scale)}));
  output.widthPolicy=p.extensions.stylePolicies.rail_highspeed;
  output.thresholds={footbridge:{old:ROAD_MIN_ZOOM.footbridge,current:minimumZoom(category('footbridge'),p)},rail:{old:TRANSPORT_MIN_ZOOM.rail,current:minimumZoom(category('rail'),p)}};
}
{
  const p=createProject();p.extensions.display.lodEnabled=false;p.defaults.primary={smartRoadEnabled:false};
  const road=addFeature(p,'primary',pts([0,0],[1000,0]),{name:'中央大道',style:{widthM:30}}),city=addFeature(p,'label_city',pts([420,0]),{name:'中心城市',properties:{place:'city'},label:{priority:100}});
  output.labels={isolated:labelLayout(p,[road],1).map(m=>({x:m.x,y:m.y,size:m.size,group:m.collisionGroup})),together:labelLayout(p,[road,city],1).map(m=>({category:m.category,x:m.x,y:m.y,box:m.box,group:m.collisionGroup}))};
}
{
  const p=createProject();p.extensions.display.lodEnabled=false;const f=addFeature(p,'rail',pts([0,60],[100,60],[250,60],[400,60]),{style:{widthPx:24}});
  setStructureSpan(p,f,{x:0,y:60},{x:100,y:60},'bridge');setStructureSpan(p,f,{x:250,y:60},{x:400,y:60},'tunnel');
  const markup=drawing(p,{scale:1,labels:false});output.railPaths=[...markup.matchAll(/<path\b[^>]+>/g)].map(x=>x[0]).filter(x=>x.includes('stroke-dasharray')).map(tag=>Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]])));
  output.railPolicy=p.extensions.stylePolicies.rail;
  output.railPhases=output.railPaths.map(a=>{const period=a['stroke-dasharray'].trim().split(/[ ,]+/).reduce((sum,n)=>sum+Number(n),0);const station=Number(a.d.match(/^M([\d.-]+)/)?.[1]);const offset=Number(a['stroke-dashoffset']||0);return{period,station,offset,continuous:Math.abs(((station+offset)%period+period)%period)<1e-8};});
}
output.phaseScenarios=[];
for(const scenario of [{name:'tunnel-ground',xs:[0,100,200],spans:[[0,100]]},{name:'two-tunnels',xs:[0,100,250,400],spans:[[0,100],[250,400]]},{name:'global',xs:[0,100000000,200000000],spans:[[0,100000000]]}]){
  const p=createProject();p.extensions.display.lodEnabled=false;p.extent={width:scenario.xs.at(-1),height:120};
  const f=addFeature(p,'rail',scenario.xs.map(x=>({x,y:60})),{style:{widthPx:32}});
  for(const[a,b]of scenario.spans)setStructureSpan(p,f,{x:a,y:60},{x:b,y:60},'tunnel');
  const markup=drawing(p,{scale:1,labels:false}),phases=[...markup.matchAll(/<path\b[^>]+>/g)].map(x=>x[0]).filter(x=>x.includes('stroke-dasharray')).map(tag=>{
    const attrs=Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]])),period=attrs['stroke-dasharray'].split(/[ ,]+/).reduce((s,n)=>s+Number(n),0),station=Number(attrs.d.match(/^M([\d.-]+)/)?.[1]),offset=Number(attrs['stroke-dashoffset']||0);
    return{period,station,offset,continuous:Math.abs(((station+offset)%period+period)%period)<1e-8};
  });
  output.phaseScenarios.push({name:scenario.name,phases});
}
fs.writeFileSync('.tmp-legacy-failure-evidence.json',JSON.stringify(output,null,2));
console.log(JSON.stringify({history:output.history,widths:output.widths,arrows:output.arrows,thresholds:output.thresholds,railPhases:output.railPhases},null,2));
