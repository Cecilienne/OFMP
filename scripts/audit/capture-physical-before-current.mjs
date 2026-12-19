import fs from'node:fs/promises';
import{pathToFileURL}from'node:url';
import path from'node:path';
const source=pathToFileURL(path.resolve('src/editor/fill/physical-rooms.js'));
let text=await fs.readFile(source,'utf8');
text=text.replace(/from '([^']+)'/g,(_,spec)=>`from '${new URL(spec,source).href}'`);
await fs.writeFile('.desktop-test/style-width-workflow-2026-11-02/before/physical-rooms-before.mjs',text);
