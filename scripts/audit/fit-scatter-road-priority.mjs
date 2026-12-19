import fs from 'node:fs/promises';
import {classifyRouteBackbone} from '../../src/editor/scatter/route-backbone.js';
import bus from '../../src/editor/scatter/bus-profiles-data.js';
const records=JSON.parse(await fs.readFile('.desktop-test/scatter-display-roads-2026-11-01/road-exposure-records.json','utf8')),
  exposure={},totals={};
for(const record of records){
  const roles=classifyRouteBackbone(record.roads,record.junctions),byId=new Map(record.roads.map(road=>[road.id,road]));
  for(const road of record.roads){
    const type=road.oneway?'oneway':'bidirectional',role=roles.get(road.id),key=[type,road.category,role].join(':'),
      cell=exposure[key]??={type,category:road.category,role,lengthM:0,roads:0,platforms:0,sites:new Set()};
    cell.lengthM+=road.lengthM;cell.roads++;cell.sites.add(record.site);
    const total=totals[type]??={lengthM:0,roads:0,platforms:0};total.lengthM+=road.lengthM;total.roads++;
  }
  for(const stop of record.stops){
    const road=byId.get(stop.roadId);if(!road)continue;
    const type=road.oneway?'oneway':'bidirectional',key=[type,road.category,roles.get(road.id)].join(':');
    exposure[key].platforms++;totals[type].platforms++;
  }
}
for(const total of Object.values(totals))total.platformsPerM=total.platforms/total.lengthM;
for(const cell of Object.values(exposure)){
  const total=totals[cell.type],priorExposure=total.lengthM/total.roads;
  cell.priorExposureM=priorExposure;
  cell.platformsPerM=(cell.platforms+total.platformsPerM*priorExposure)/(cell.lengthM+priorExposure);
  cell.multiplier=cell.platformsPerM/total.platformsPerM;cell.sites=[...cell.sites].sort();
}
const result={version:2,license:'ODbL-1.0',attribution:'© OpenStreetMap contributors',sources:bus.sources,
  selectionPreference:'within each connected network, reciprocal-square priority for arterial, through and branch roles; a design preference, not a measured frequency',
  classification:'protected arterials and junction-graph leaf pruning',regularization:'one mean observed road-section exposure',totals,cells:exposure};
await fs.writeFile('src/editor/scatter/road-priority.json',JSON.stringify(result,null,2)+'\n');
await fs.writeFile('src/editor/scatter/road-priority-data.js','export default '+JSON.stringify(result)+';\n');
console.log(JSON.stringify(Object.values(exposure).map(({type,category,role,roads,platforms,multiplier})=>({type,category,role,roads,platforms,multiplier}))));
