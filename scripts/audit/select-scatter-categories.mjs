import fs from 'node:fs/promises';
import {BASE_CATEGORIES} from '../../src/editor/model/catalog.js';
const counts=JSON.parse(await fs.readFile('.desktop-test/scatter-display-roads-2026-11-01/facility-osm-counts.json','utf8')),
  measured=new Map(counts.map(row=>[row.id,row])),old=new Set('restaurant cafe fast_food bar pub ice_cream food_court atm bank pharmacy supermarket convenience bakery clothes hairdresser bicycle books hardware mall department_store'.split(' ')),
  indoorAmenities=new Set(['clinic','dentist','doctors','post_office','cinema','internet_cafe','driving_school','social_facility','community_centre','library','arts_centre','theatre','hotel','museum','police']),
  outdoor=new Set(['toilets','drinking_water','post_box','bicycle_parking','bicycle_rental','vending_machine','recycling','telephone','picnic_table','tree','waste_disposal','fountain']),
  outdoorOnly=new Set(['tree','waste_disposal','fountain']),
  types=[];
for(const c of BASE_CATEGORIES){
  if(c.group!=='设施'||c.geometry!=='point'||!c.osm)continue;
  const observations=measured.get(c.id),supported=observations?.total>=5&&observations.sites>=2,
    eligible=old.has(c.id)||supported&&(c.osm.shop||indoorAmenities.has(c.id)||outdoor.has(c.id));
  if(!eligible)continue;
  types.push({id:c.id,name:c.name,osm:c.osm,hosted:!outdoorOnly.has(c.id),outdoor:outdoor.has(c.id),observations:observations?.total||0,sites:observations?.sites||0});
}
await fs.writeFile('src/editor/scatter/scatter-kinds.json',JSON.stringify({version:1,types},null,2)+'\n');
console.log(JSON.stringify(types.map(({id,name,observations,sites,outdoor})=>({id,name,observations,sites,outdoor}))));
