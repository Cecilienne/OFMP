import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { savedFixture, explicitPick, trackPoints, surfaceMetrics } from '../../tests/helpers/platform-complex.mjs';
import { platformRails, previewPlatformPlan, applyPlatformPlan } from '../../src/editor/model/platforms.js';
import { removeFeature } from '../../src/editor/model/model.js';
const output = new URL('../../.desktop-test/platform-simplify-commit/', import.meta.url);
fs.mkdirSync(output,{recursive:true});
const tag=process.argv[2]||'after', rows=[], scenes=[];
for (const scenario of ['terminal','whole-bank']) {
  for(let repeat=0;repeat<6;repeat++) {
    const project=savedFixture(scenario==='terminal'?'platform-terminal-before-create':'platform-current-whole-bank');
    let data;
    if(scenario==='terminal')data=project.extensions.stationReexecution.platform;
    else {
      const id='a95408a8-0edd-406f-a48e-c6dd40a39c0c';
      data=structuredClone(project.features.find(f=>f.id===id).extensions.railwayPlatform);
      removeFeature(project,id);
    }
    const rails=platformRails(project),first=rails.find(r=>r.id===data.tracks[0]);
    const interval=scenario==='terminal'?{start:data.constraint.start*first.path.length,end:data.constraint.end*first.path.length}:null;
    const position=interval?(interval.start+interval.end)/2:data.center[Math.floor(data.center.length/2)];
    const pick=explicitPick(rails,data.tracks,position),start=performance.now();
    const plan=previewPlatformPlan(project,pick,{...data.options,simplifyTolerance:.2},interval,rails),previewMs=performance.now()-start;
    const commitStart=performance.now(),feature=applyPlatformPlan(project,plan),commitMs=performance.now()-commitStart;
    rows.push({scenario,repeat,previewMs,commitMs,platformNodes:feature.nodes.length,
      railNodes:plan.changes.map(change=>({id:change.id,nodes:project.features.find(f=>f.id===change.id).nodes.length})),
      surface:surfaceMetrics(project,feature)});
    if(repeat===5)scenes.push({name:`${tag}-${scenario}`,project,focus:trackPoints(project,feature.id)});
  }
}
fs.writeFileSync(new URL(`${tag}-metrics.json`,output),JSON.stringify(rows,null,2));
fs.writeFileSync(new URL(`${tag}-scenes.json`,output),JSON.stringify(scenes));
const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
console.log(JSON.stringify(['terminal','whole-bank'].map(scenario=>{
  const cases=rows.filter(r=>r.scenario===scenario&&r.repeat>0);
  return{scenario,previewMedianMs:median(cases.map(r=>r.previewMs)),commitMedianMs:median(cases.map(r=>r.commitMs)),last:cases.at(-1)};
}),null,2));
