import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'acorn';

// Check the static module graph that must load before the editor reports
// startup progress. Source-only tests cannot detect an omitted packaged file.
export async function verifyEditorImports(root, { files = [], directories = [] } = {}) {
  const visited = new Set();
  const excluded = new Set(files);
  async function visit(file, parent) {
    if (visited.has(file)) return;
    if (excluded.has(file) || directories.some(dir => file.startsWith(dir + '/')))
      throw Error(`Editor startup requires ${file} (imported from ${parent}), but it is excluded from packaging`);
    visited.add(file);
    const source = await readFile(path.join(root, file), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      throw Error(`Editor startup is missing ${file} (imported from ${parent})`, { cause: error });
    });
    const { body } = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    for (const statement of body) {
      const dependency = statement.source?.value;
      if (typeof dependency !== 'string' || !dependency.startsWith('.')) continue;
      await visit(path.posix.normalize(path.posix.join(path.posix.dirname(file), dependency)), file);
    }
  }
  await visit('src/app.js', 'index.html');
  console.log(`Verified ${visited.size} editor startup modules`);
}
