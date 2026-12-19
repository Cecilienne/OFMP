import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(),
  target = path.resolve(process.argv[2] || ''),
  sync = process.argv.includes('--sync');
if (!target.startsWith(root + path.sep) || !target.endsWith(path.join('resources', 'app')))
  throw Error('请选择项目目录内的桌面资源目录');
const backupArg = process.argv.find((s) => s.startsWith('--backup=')),
  backup = backupArg ? path.resolve(backupArg.slice(9)) : null;
if (backup && !backup.startsWith(path.join(root, '.desktop-test') + path.sep))
  throw Error('备份目录应位于项目测试目录中');
const manifest = JSON.parse(await fs.readFile('package.json', 'utf8'));
const ignored = manifest.scripts['package:win']
  .split(/\s+/)
  .filter((s) => s.startsWith('--ignore='))
  .map((s) => new RegExp(s.slice(9)));
const files = [];
async function visit(relative) {
  if (ignored.some((rule) => rule.test('/' + relative.replaceAll(path.sep, '/')))) return;
  const info = await fs.stat(path.join(root, relative));
  if (info.isDirectory())
    for (const entry of await fs.readdir(path.join(root, relative))) await visit(path.join(relative, entry));
  else files.push(relative);
}
for (const name of ['src', 'electron', 'assets', 'index.html', 'package.json']) await visit(name);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const changed = [],
  mismatch = [];
for (const relative of files) {
  const source = await fs.readFile(path.join(root, relative)),
    file = path.join(target, relative);
  const saved = await fs.readFile(file).catch((e) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  if (saved && hash(source) === hash(saved)) continue;
  if (sync) {
    if (saved && backup) {
      const previous = path.join(backup, relative);
      await fs.mkdir(path.dirname(previous), { recursive: true });
      await fs.writeFile(previous, saved, { flag: 'wx' }).catch((e) => {
        if (e.code !== 'EEXIST') throw e;
      });
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, source);
    changed.push(relative);
  } else mismatch.push(relative);
}
console.log(JSON.stringify({ target, backup, files: files.length, changed, mismatch }));
if (mismatch.length) process.exitCode = 1;
