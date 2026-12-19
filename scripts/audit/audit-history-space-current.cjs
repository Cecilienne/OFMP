// Read-only reachability audit. This script never removes files, updates an
// index, or invokes storage maintenance against the user's history directory.
const fs = require('node:fs/promises'),
  path = require('node:path'),
  { gunzip } = require('node:zlib'),
  { promisify } = require('node:util');
const unpack = promisify(gunzip),
  HASH = /^[a-f0-9]{64}$/;
const refs = (text) =>
  [...String(text).matchAll(/"__ofmp_(?:asset|svg|config)"\s*:\s*"([\w-]{1,100})"/g)].map((m) => m[1]);
async function auditHistorySpace(directory, id) {
  if (!/^[-\w]{1,100}$/.test(id)) throw Error('项目标识无效');
  const folder = path.join(directory, id),
    load = async (name) => JSON.parse(await fs.readFile(path.join(folder, name), 'utf8')),
    history = await load('history.json');
  let snapshots = [],
    index = {};
  try {
    snapshots = await load('snapshots.json');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  try {
    index = await load('assets.json');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const states = new Set([
      history.current,
      ...history.past,
      ...history.future,
      ...snapshots.map((s) => s.hash),
    ]),
    blobs = new Set(),
    assets = new Set();
  for (const digest of states) {
    if (!HASH.test(digest)) throw Error('历史索引引用无效');
    const packed = JSON.parse(
      (await unpack(await fs.readFile(path.join(folder, 'states', digest + '.gz')))).toString(),
    );
    refs(JSON.stringify(packed.document)).forEach((a) => assets.add(a));
    for (const blob of packed.blobs) {
      if (!HASH.test(blob.hash)) throw Error('历史素材引用无效');
      blobs.add(blob.hash);
      refs(
        (await unpack(await fs.readFile(path.join(folder, 'blobs', blob.hash + '.gz')))).toString(),
      ).forEach((a) => assets.add(a));
    }
  }
  const queue = [...assets],
    seen = new Set();
  for (let i = 0; i < queue.length; i++) {
    const digest = index[queue[i]];
    if (!digest || seen.has(digest)) continue;
    if (!HASH.test(digest)) throw Error('历史素材索引无效');
    seen.add(digest);
    blobs.add(digest);
    const text = (await unpack(await fs.readFile(path.join(folder, 'blobs', digest + '.gz')))).toString();
    for (const a of refs(text))
      if (!assets.has(a)) {
        assets.add(a);
        queue.push(a);
      }
  }
  const counts = { states: states.size, blobs: blobs.size, assets: assets.size, snapshots: snapshots.length },
    unreferenced = [];
  for (const [kind, live] of [
    ['states', states],
    ['blobs', blobs],
  ]) {
    const names = (await fs.readdir(path.join(folder, kind))).filter(
      (n) => /^[a-f0-9]{64}\.gz$/.test(n) && !live.has(n.slice(0, -3)),
    );
    for (let i = 0; i < names.length; i += 16)
      unreferenced.push(
        ...(await Promise.all(
          names.slice(i, i + 16).map(async (name) => {
            const file = path.join(folder, kind, name),
              stat = await fs.stat(file);
            return { file, kind, bytes: stat.size, modified: stat.mtime.toISOString() };
          }),
        )),
      );
  }
  return {
    directory: folder,
    readOnly: true,
    live: counts,
    unreferencedFiles: unreferenced.length,
    unreferencedBytes: unreferenced.reduce((s, f) => s + f.bytes, 0),
    unreferenced,
  };
}
module.exports = { auditHistorySpace };
if (require.main === module) {
  const dir = process.argv[2],
    id = process.argv[3],
    output = path.resolve('.desktop-test/export-labels-2026-10-29/history-space-audit.json');
  auditHistorySpace(dir, id)
    .then(async (result) => {
      await fs.writeFile(output, JSON.stringify(result, null, 2));
      const { unreferenced, ...summary } = result;
      console.log(JSON.stringify({ ...summary, report: output }));
    })
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    });
}
