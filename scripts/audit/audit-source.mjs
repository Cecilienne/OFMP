import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';

const root = fileURLToPath(new URL('../../', import.meta.url));
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.name.startsWith('.') ? [] : entry.isDirectory()
    ? files(path.join(dir, entry.name)) : /\.(?:js|mjs|cjs)$/.test(entry.name) ? [path.join(dir, entry.name)] : []);
const failures = [], candidates = [];
let count = 0;
function walk(node, visit) {
  if (!node || typeof node !== 'object' || !node.type) return;
  visit(node);
  for (const value of Object.values(node))
    if (Array.isArray(value)) value.forEach(child => walk(child, visit));
    else if (value && typeof value === 'object') walk(value, visit);
}
for (const file of ['src', 'electron', 'scripts', 'tests'].flatMap(dir => files(path.join(root, dir)))) {
  const relative = path.relative(root, file).replaceAll('\\', '/');
  if (relative.startsWith('src/name_generator/') || relative.startsWith('src/vendor/')) continue;
  let ast;
  try { ast = parse(fs.readFileSync(file, 'utf8'), { ecmaVersion: 'latest', sourceType: file.endsWith('.cjs') ? 'script' : 'module', allowHashBang: true }); }
  catch (error) { failures.push(`${relative}: ${error.message}`); continue; }
  count++;
  const names = new Map(), exported = new Set();
  walk(ast, node => {
    if (node.type === 'Identifier') names.set(node.name, (names.get(node.name) || 0) + 1);
    if (node.type.startsWith('Export')) {
      if (node.declaration?.id) exported.add(node.declaration.id.name);
      node.specifiers?.forEach(specifier => exported.add(specifier.local?.name));
    }
    let source;
    if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type)) source = node.source;
    if (node.type === 'CallExpression' && node.callee.name === 'require') source = node.arguments[0];
    if (node.type === 'NewExpression' && node.callee.name === 'URL' && node.arguments[1]?.object?.type === 'MetaProperty') source = node.arguments[0];
    if (source?.type !== 'Literal' || typeof source.value !== 'string' || !source.value.startsWith('.')) return;
    const target = path.resolve(path.dirname(file), source.value.split(/[?#]/)[0]);
    if (!fs.existsSync(target)) failures.push(`${relative}: missing ${source.value}`);
  });
  for (const node of ast.body)
    if (node.type === 'FunctionDeclaration' && names.get(node.id.name) === 1 && !exported.has(node.id.name))
      candidates.push(`${relative}: ${node.id.name}`);
}
console.log(JSON.stringify({ parsedFiles: count, failures, unreferencedPrivateFunctions: candidates }, null, 2));
if (failures.length) process.exitCode = 1;
