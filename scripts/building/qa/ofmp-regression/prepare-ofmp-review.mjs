import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const arg=(name,fallback)=>process.argv.find(v=>v.startsWith(`--${name}=`))?.slice(name.length+3)??fallback;
const input=path.resolve(arg("input",""));
const output=path.resolve(arg("output",path.join(input,"ofmp")));
const preset=JSON.parse(await fs.readFile(path.join(root,"assets/style-presets/osm-carto.style"),"utf8"));
const files=(await fs.stat(input)).isDirectory()?(await fs.readdir(input)).filter(f=>f.endsWith(".ofmp")).map(f=>path.join(input,f)):[input];
await fs.mkdir(output,{recursive:true});
for(const file of files){
  const p=JSON.parse(await fs.readFile(file,"utf8"));
  const styles=structuredClone(preset.styles);
  for(const [id,style] of Object.entries(p.styles??{}))styles[id]={...(styles[id]??{}),...style};
  p.styles=styles;
  // These local QA crops contain ordinary clipped road segments. Full-save
  // road-network extensions refer to nodes outside the crop and are omitted.
  p.extensions={smartRoadModel:3,display:{...structuredClone(preset.display),...(p.extensions?.display??{}),autosaveEnabled:false},
    styleTheme:structuredClone(preset.theme),stylePolicies:structuredClone(preset.policies),buildingGenerator:p.extensions?.buildingGenerator};
  await fs.writeFile(path.join(output,path.basename(file)),JSON.stringify(p));
}
console.log(JSON.stringify({files:files.length,output}));
