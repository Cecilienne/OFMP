import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const base = path.resolve('.desktop-test/export-labels-2026-10-29/storage-tests');
await fs.mkdir(base, { recursive: true });
const root = await fs.mkdtemp(path.join(base, 'run-'));
const { createVersions } = require('../../electron/versions.cjs');
test('failed Windows replacement preserves the previous valid save even when disk becomes full', async () => {
  const file = path.join(root, 'previous.ofmp');
  await fs.writeFile(file, 'previous valid project');
  const fake = {
    ...fs,
    rename: async () => {
      throw Object.assign(Error('locked'), { code: 'EPERM' });
    },
    copyFile: async (_source, dest) => {
      await fs.writeFile(dest, 'truncated');
      throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
    },
  };
  const source = await fs.readFile(new URL('../../electron/storage.cjs', import.meta.url), 'utf8'),
    module = { exports: {} };
  new Function('require', 'module', 'exports', source)(
    (id) => (id === 'node:fs/promises' ? fake : require(id)),
    module,
    module.exports,
  );
  await assert.rejects(module.exports.atomicWrite(file, 'new project'));
  assert.equal(await fs.readFile(file, 'utf8'), 'previous valid project');
});
test('a truncated history state is repaired from current in-memory data before publishing history', async () => {
  const id = 'space-recovery',
    data = JSON.stringify({ format: 'ofmp', id, nodes: {}, features: [], name: 'saved map' }),
    digest = createHash('sha256').update(data).digest('hex'),
    dir = path.join(root, 'history', id, 'states');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, digest + '.gz'), Buffer.from([31, 139, 8]));
  const versions = createVersions(path.join(root, 'history'));
  await versions.saveHistory({ id, current: data, past: [], future: [] });
  assert.equal((await versions.loadHistory(id)).current, data);
});
test('after ENOSPC the history queue retries successfully without losing the prior manifest', async () => {
  const id = 'retry',
    dir = path.join(root, 'retry-history'),
    v = createVersions(dir),
    data = (n) => JSON.stringify({ format: 'ofmp', id, nodes: {}, features: [], name: 'map-' + n });
  await v.saveHistory({ id, current: data(1), past: [], future: [] });
  const stateDir = path.join(dir, id, 'states'),
    original = fs.writeFile;
  // Inject a write failure only for this test's temporary gzip files.
  fs.writeFile = async (file, ...args) => {
    if (String(file).startsWith(stateDir) && String(file).endsWith('.tmp'))
      throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
    return original(file, ...args);
  };
  try {
    await assert.rejects(v.saveHistory({ id, current: data(2), past: [data(1)], future: [] }));
  } finally {
    fs.writeFile = original;
  }
  assert.equal((await v.loadHistory(id)).current, data(1));
  await v.saveHistory({ id, current: data(2), past: [data(1)], future: [] });
  const loaded = await v.loadHistory(id);
  assert.equal(loaded.current, data(2));
  assert.deepEqual(loaded.past, [data(1)]);
});
