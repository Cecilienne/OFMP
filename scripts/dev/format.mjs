import fs from 'node:fs/promises';
import path from 'node:path';
import prettier from 'prettier';

const root = process.cwd();
const roots = ['src', 'electron', 'scripts', 'tests'];
const extensions = new Set(['.js', '.mjs', '.cjs', '.css', '.html']);
const ignored = new Set(['vendor', 'node_modules']);

async function files(dir) {
  const out = [];
  for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && !ignored.has(entry.name)) out.push(...(await files(relative)));
    } else if (extensions.has(path.extname(entry.name).toLowerCase())) out.push(relative);
  }
  return out;
}

const targets = [...(await Promise.all(roots.map(files))).flat(), 'index.html'];
for (const file of targets) {
  const filename = path.join(root, file);
  const source = await fs.readFile(filename, 'utf8');
  const formatted = await prettier.format(source, {
    filepath: filename,
    endOfLine: 'lf',
    singleQuote: true,
    printWidth: 120,
  });
  if (formatted !== source) await fs.writeFile(filename, formatted);
}
