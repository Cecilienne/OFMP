import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  { createVersions } = require('../../electron/versions.cjs');
const { auditHistorySpace } = require('../../scripts/audit/audit-history-space-current.cjs');
const base = path.resolve('.desktop-test/export-labels-2026-10-29/gc-tests');
await fs.mkdir(base, { recursive: true });
test('read-only audit identifies obsolete states/assets without deleting live history, snapshots or any file', async () => {
  const dir = await fs.mkdtemp(path.join(base, 'run-')),
    id = 'bounded-history',
    v = createVersions(dir);
  const data = (i) =>
    JSON.stringify({
      format: 'ofmp',
      id,
      nodes: {},
      features: [],
      name: 'map' + i,
      extensions: { asset: { __ofmp_asset: 'asset-' + i } },
    });
  for (let i = 0; i < 5; i++) {
    await v.saveHistory({
      id,
      current: data(i),
      past: i ? [data(i - 1)] : [],
      future: [],
      assets: { ['asset-' + i]: 'material-' + i + 'x'.repeat(5000) },
    });
    if (i === 0) await v.createSnapshot(id, 'preserved', data(0));
  }
  await v.flush();
  const states = await fs.readdir(path.join(dir, id, 'states'));
  const audit = await auditHistorySpace(dir, id);
  assert.equal(audit.live.states, 3);
  assert.equal(audit.live.assets, 3);
  assert.equal(audit.unreferencedFiles, 4);
  assert.equal(
    (await fs.readdir(path.join(dir, id, 'states'))).length,
    states.length,
    'read-only audit changed history files',
  );
  const loaded = await v.loadHistory(id);
  assert.equal(loaded.current, data(4));
  assert.deepEqual(loaded.past, [data(3)]);
  const snap = (await v.listSnapshots(id))[0];
  assert.equal((await v.readSnapshot(id, snap.id)).data, data(0));
  for (const index of [0, 3, 4]) assert.ok(loaded.assets['asset-' + index]);
  assert.equal(Object.keys(loaded.assets).length, 5, 'read-only audit rewrote the asset index');
});
