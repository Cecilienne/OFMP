import fs from 'node:fs/promises';
import {fillSnapshot} from '../../src/editor/fill/snapshot.js';
import {fillOptions} from '../../src/editor/fill/options.js';
import {regionalIndex} from '../../src/editor/fill/regional-index.js';
import {parcelAt} from '../../src/editor/fill/parcels.js';
const project=JSON.parse(await fs.readFile('.desktop-test/commercial-fill-audit/commercial-0.ofmp')),
 snapshot=fillSnapshot(project),point={x:14243.168871607719,y:10452.926946015688},options=fillOptions({ignoreLowRoads:false,excludeLand:false,randomness:0}),
 index=regionalIndex(snapshot,options,'land',point),target=parcelAt(index,point);
await fs.writeFile('tests/fixtures/fill/courtyard-land-outline.json',JSON.stringify({rings:target.rings,available:target.geometry,context:{buildings:index.groups,roads:index.roads,minWidth:options.minWidth,setback:options.setback,point}},null,2));
