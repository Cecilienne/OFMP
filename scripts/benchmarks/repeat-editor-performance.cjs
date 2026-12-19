const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),assert=require('node:assert/strict');
const root=require('../helpers/project-root.cjs'),output=path.join(root,'.desktop-test','editor-performance-repeat-'+Date.now());
fs.mkdirSync(output,{recursive:true});
const runs=[];
for(let i=0;i<3;i++) {
  const run=spawnSync(process.execPath,[path.join(root,'node_modules/electron/cli.js'),path.join(root,'scripts/benchmarks/desktop-editor-performance.cjs')],{cwd:root,env:{...process.env,OFMP_PERF_REPORT_ONLY:'1'},encoding:'utf8',maxBuffer:8*1024*1024});
  fs.writeFileSync(path.join(output,'run-'+i+'.log'),run.stdout+'\n'+run.stderr);
  assert.equal(run.status,0,'interaction or rendering failed: '+run.stdout+'\n'+run.stderr);
  const directory=/PERFORMANCE_RESULT (.+)/.exec(run.stdout)?.[1].trim();assert.ok(directory);
  runs.push({directory,results:JSON.parse(fs.readFileSync(path.join(directory,'results.json'),'utf8'))});
}
const limits={load:1500,'point-0':600,'point-1':600,'point-2':600,'text-create':900,'text-commit':600},summary=[];
for(const [name,limit] of Object.entries(limits)) {
  const values=runs.map(run=>run.results[name].milliseconds).sort((a,b)=>a-b),median=values[1];
  summary.push({name,values,median,limit,pass:median<=limit});
}
fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({runs:runs.map(run=>run.directory),summary},null,2));
console.log(JSON.stringify({output,summary},null,2));assert.ok(summary.every(row=>row.pass),'fixed three-run median exceeds the performance budget');
