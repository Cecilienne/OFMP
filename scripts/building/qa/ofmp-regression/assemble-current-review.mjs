import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const base=path.join(root,"../OFMP-archive-2026-11-06/deprecated/experiments/building_generater-workbench/realness-20261025");
const read=async stage=>JSON.parse(await fs.readFile(path.join(base,stage,"review.json"),"utf8"));
const normal=await read("quality-final"),commercial=await read("commercial-purity-final"),edge=await read("edge-validated");
const cases=[...normal.cases.filter(c=>!c.edge&&c.style!=="global-commercial"),...commercial.cases,...edge.cases];
const summary={...normal.summary,...commercial.summary};
const output=path.join(base,"current");
await fs.mkdir(output,{recursive:true});
for(const row of cases){
  const stage=row.edge?"edge-validated":row.style==="global-commercial"?"commercial-purity-final":"quality-final";
  await fs.copyFile(path.join(base,stage,`${row.id}.ofmp`),path.join(output,`${row.id}.ofmp`));
}
const manifest=JSON.parse(await fs.readFile(path.join(root,"../OFMP-archive-2026-11-06/deprecated/tools-building_generater/manifest.json"),"utf8"));
const assessment=JSON.parse(await fs.readFile(path.join(base,"cohort-assessment.json"),"utf8"));
const report={stage:"current",generatedAt:new Date().toISOString(),cases,summary,sourceStages:{normal:"quality-final",commercial:"commercial-purity-final",edge:"edge-validated"},libraryCounts:Object.fromEntries(Object.entries(manifest.styles).map(([s,p])=>[s,p.templateCount])),blindAssessment:{all:assessment.all,eligible:assessment.eligible,byStyle:assessment.byStyle},limitations:["Four actual OFMP target shapes per style, not a global representative sample","Visual control layouts withheld including rigid near duplicates; not a geographic holdout","Three familiar pairs excluded before answers were opened; 32 pairs retained in full audit","A low-confidence self blind review cannot certify every style or arbitrary geometry","Complex-target generation remains slower than the requested performance goal"]};
await fs.writeFile(path.join(output,"review.json"),JSON.stringify(report));
console.log(JSON.stringify({output,cases:cases.length,summary,blind:report.blindAssessment}));
