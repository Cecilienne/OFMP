import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../../', import.meta.url));
const emsdk = process.env.EMSDK || path.join(root, '.tools/emsdk');
const compiler = path.join(emsdk, 'upstream/emscripten/em++.py');
await fs.access(compiler);
const output = path.join(root, 'src/geometry-native/wasm');
await fs.mkdir(output, { recursive:true });
const sources = [
  'geometry.cpp', 'spatial.cpp', 'simplify.cpp', 'railway.cpp', 'station.cpp', 'placement.cpp',
  'editor.cpp', 'vendor/clipper/clipper.cpp',
];
const exports = [
  '_clip_paths', '_offset_paths', '_result_data', '_result_size', '_release_result',
  '_bvh_create', '_bvh_free', '_bvh_query', '_bvh_hits', '_bvh_nearest', '_bvh_transverse', '_bvh_contains', '_bvh_crosses_roads',
  '_simplify_chain', '_railway_optimize', '_railway_result_data', '_railway_result_size',
  '_railway_release_result', '_station_optimize', '_station_narrowing', '_template_boundary_score', '_facility_ray_depth',
  '_transform_points', '_path_window_create', '_path_window_free',
  '_path_window_nearest', '_malloc', '_free',
];
const args = [
  ...sources.map((source) => 'native/' + source), '-O3', '-std=c++17',
  '-sMODULARIZE=1', '-sEXPORT_ES6=1', '-sENVIRONMENT=web,worker,node',
  '-sALLOW_MEMORY_GROWTH=1', '-sINITIAL_MEMORY=16777216', '-sMAXIMUM_MEMORY=1073741824',
  '-sFILESYSTEM=0', '-sDISABLE_EXCEPTION_CATCHING=0',
  '-sEXPORTED_FUNCTIONS=' + JSON.stringify(exports), '-o', path.join(output, 'geometry.mjs'),
];
const run = spawnSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),[compiler,...args],{
  cwd:root,stdio:'inherit',env:{...process.env,EM_CONFIG:path.join(emsdk,'.emscripten')}
});
if (run.error) throw run.error;
if (run.status) process.exit(run.status);
console.log('Compiled C++ geometry:',output);
