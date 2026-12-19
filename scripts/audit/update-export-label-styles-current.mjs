import fs from 'node:fs';
for(const name of ['osm-carto','gray','dark']){
 const file=`assets/style-presets/${name}.style`;
 if(!fs.existsSync(file))continue;
 const bundle=JSON.parse(fs.readFileSync(file,'utf8')), ferry=bundle.styles.ferry,
   label={minZoom:13,sizePx:10,weight:400,fontStyle:'normal',position:'line',spacingPx:1000,offsetPx:-8,
     color:name==='osm-carto'?'#6666ff':name==='dark'?'#c4d3e3':'#4b5662',
     haloPx:name==='osm-carto'?0:1,haloColor:name==='dark'?'#202429':'#ffffff'};
 ferry.label={...ferry.label,...label};
 for(const range of bundle.display.styleRanges.ferry||[])range.style.label={...range.style.label,...label};
 for(const range of bundle.display.styleRanges.plaza||[]){
   const road=(bundle.display.styleRanges.pedestrian||[]).find(r=>range.minZoom>=r.minZoom&&range.minZoom<=(r.maxZoom??24));
   if((road?.style?.casingPattern??bundle.styles.pedestrian.casingPattern)==='none')range.style.areaStrokeWidthPx=0;
 }
 const station=bundle.styles.aerialway_station_point;
 if(station){
   station.label={...station.label,minZoom:14};
   for(const r of bundle.display.styleRanges.aerialway_station_point||[])if(r.minZoom<=14&&r.maxZoom>=14){
     r.style.label={...station.label,...r.style.label,minZoom:14,sizePx:10,weight:400,position:'below',dy:10,offsetPx:0,haloPx:1.5};
   }
 }
 fs.writeFileSync(file,JSON.stringify(bundle,null,2)+'\n');
}
