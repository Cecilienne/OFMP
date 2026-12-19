import fs from'node:fs/promises';import path from'node:path';import{fileURLToPath}from'node:url';import{spawnSync}from'node:child_process';import packager from'@electron/packager';
const root=path.resolve(fileURLToPath(new URL('../../',import.meta.url)));process.chdir(root);
const run=(command,args,env={})=>{const r=spawnSync(command,args,{cwd:root,stdio:'inherit',env:{...process.env,...env}});if(r.error)throw r.error;if(r.status)process.exit(r.status);};
try{await fs.access(path.join(process.env.EMSDK||'.tools/emsdk','upstream/emscripten/em++.py'));}catch{run(process.env.PYTHON||(process.platform==='win32'?'python':'python3'),['scripts/build/setup-emsdk.py']);}
run(process.execPath,['scripts/build/compile-geometry.mjs']);
const platform = process.argv[2] || process.platform;
if (!['win32', 'linux'].includes(platform)) throw Error('Expected target platform win32 or linux');
const stagingName = process.argv[3] || 'native';
if (!/^[a-z0-9-]+$/.test(stagingName)) throw Error('Expected a staging directory name inside release/');
const { directories, files } = JSON.parse(await fs.readFile('scripts/build/runtime-exclusions.json', 'utf8'));
const excluded = new Set(files);
// The renderer uses vendored copies. Only the main-process GeoTIFF decoder resolves npm modules.
const runtimeModules = new Set(['geotiff', '@petamoriken', 'lerc', 'pako',
  'parse-headers', 'quick-lru', 'web-worker', 'xml-utils', 'zstddec']);

const electronVersion=JSON.parse(await fs.readFile('node_modules/electron/package.json','utf8')).version;
let electronZipDir=process.env.ELECTRON_ZIP_DIR;
if(!electronZipDir&&process.platform==='win32'&&process.env.LOCALAPPDATA){
  const cache=path.join(process.env.LOCALAPPDATA,'electron/Cache');
  for(const entry of await fs.readdir(cache).catch(()=>[])){
    const candidate=path.join(cache,entry);try{await fs.access(path.join(candidate,`electron-v${electronVersion}-${platform}-${process.arch}.zip`));electronZipDir=candidate;break;}catch{}
  }
}
const allowed=new Set(['src','electron','assets','node_modules','index.html','package.json','LICENSE']);
// Packager replaces its prior output recursively. Resolve and check the exact
// destination before enabling overwrite, including any existing junction.
const outputRoot = path.resolve(root, 'release', stagingName);
if (platform === 'win32' && process.platform === 'win32') {
  const target=path.join(outputRoot,`OFMP-${platform}-${process.arch}`,'OFMP.exe');
  const query=spawnSync('powershell.exe',['-NoProfile','-Command',"@(Get-CimInstance Win32_Process -Filter \"Name='OFMP.exe'\" | Where-Object { $_.ExecutablePath -eq $env:OFMP_BUILD_TARGET }).Count"],{encoding:'utf8',windowsHide:true,env:{...process.env,OFMP_BUILD_TARGET:target}});
  if(query.error||query.status!==0)throw Error('Cannot verify whether the build destination is running; no files were replaced');
  if(Number(query.stdout.trim())>0)throw Error('请先保存并退出 release/native 中的 OFMP，再重新打包。打包始终复用此目录，不再创建新的版本文件夹。');
}
const appOutput=path.join(outputRoot,`OFMP-${platform}-${process.arch}`);
if(!outputRoot.startsWith(root+path.sep))throw Error('Build output must remain inside this project');
for(const target of [path.join(root, 'release'),outputRoot,appOutput]){const real=await fs.realpath(target).catch(error=>{if(error.code==='ENOENT')return target;throw error;});if(path.resolve(real)!==target)throw Error('Build output cannot be a directory link: '+target);}
const outputs=await packager({dir:root,name:'OFMP',platform,arch:process.arch,electronVersion,...(electronZipDir?{electronZipDir}:{}),out:outputRoot,overwrite:true,asar:false,prune:false,...(platform==='win32'?{icon:path.join(root,'assets/ofmp.ico')}:{ }),ignore: file => {
  const normalized = file.replaceAll('\\', '/').replace(/^\/+/, '');
  const [top, module] = normalized.split('/');
  return normalized && (!allowed.has(top) || excluded.has(normalized) ||
    (top === 'node_modules' && module && !runtimeModules.has(module)) ||
    directories.some(directory => normalized === directory || normalized.startsWith(directory + '/')));
}});

console.log('Build completed:',outputs.join('\n'));
