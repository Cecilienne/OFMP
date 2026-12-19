import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { normalizeNames, libraryKey, sampleNames, createNameLibrary } from "../../src/editor/model/name-library.js";
const require = createRequire(import.meta.url);
test('TXT parsing trims BOM, empty lines, CRLF and duplicates without changing names', () => {
  assert.deepEqual(normalizeNames('\uFEFF北京\r\n 上海 \n\n北京\nA & B'), ['北京', '上海', 'A', '&', 'B']);
});
test('TXT and manual entry accept whitespace-separated batches; generated names remain whole',async()=>{
  let saved={};
  const library=createNameLibrary({read:async()=>saved,write:async value=>{saved=structuredClone(value)}});
  await library.importText('CN','admin','\uFEFF甲 乙\t丙\n丁\r\n戊\u3000己\u00a0甲');
  assert.deepEqual(library.list('CN','admin'),['甲','乙','丙','丁','戊','己']);
  await library.addText('CN','admin','庚 辛\t壬\n癸　庚');
  assert.deepEqual(library.list('CN','admin'),['甲','乙','丙','丁','戊','己','庚','辛','壬','癸']);
  await library.add('EN','settlement','New Oak');
  assert.deepEqual(library.list('EN','settlement'),['New Oak']);
});
test('libraries isolate language and type; sampling is unique and never invents names', () => {
  assert.notEqual(libraryKey('CN', 'town'), libraryKey('JP', 'town'));
  assert.notEqual(libraryKey('CN', 'town'), libraryKey('CN', 'admin'));
  assert.deepEqual(sampleNames(['A', 'B', 'A'], 10, () => 0).sort(), ['A', 'B']);
  assert.deepEqual(sampleNames([], 10), []);
});
test('library concurrent mutations and restart persist outside project data', async () => {
  let data = {};
  const library = createNameLibrary({
    read: async () => data,
    write: async (v) => {
      data = structuredClone(v);
    },
  });
  await Promise.all([
    library.add('CN', 'town', '甲'),
    library.add('CN', 'town', '乙'),
    library.add('JP', 'town', '丙'),
  ]);
  assert.deepEqual(library.list('CN', 'town'), ['甲', '乙']);
  await library.importText('CN', 'town', '乙\r\n丁\n');
  assert.equal(library.exportText('CN', 'town'), '甲\n乙\n丁\n');
  await library.remove('CN', 'town', '乙');
  const reopened = createNameLibrary({ read: async () => data, write: async () => {} });
  await reopened.ready;
  assert.deepEqual(reopened.list('CN', 'town'), ['甲', '丁']);
  assert.deepEqual(reopened.list('JP', 'town'), ['丙']);
  assert.deepEqual(reopened.list('CN', 'admin'), []);
});
test('desktop configuration preserves other software settings and uses atomic persistence', async () => {
  const { createAppConfig } = require("../../electron/app-config.cjs");
  const dir = await mkdtemp(path.join(tmpdir(), 'ofmp-config-'));
  try {
    const config = createAppConfig(dir);
    await config.set('theme', 'dark');
    await Promise.all([config.set('nameLibrary', { 'CN:town': ['甲'] }), config.set('other', true)]);
    const reopened = createAppConfig(dir);
    assert.deepEqual(await reopened.get('nameLibrary'), { 'CN:town': ['甲'] });
    assert.equal(await reopened.get('theme'), 'dark');
    assert.equal(await reopened.get('other'), true);
    assert.ok(JSON.parse(await readFile(path.join(dir, 'configuration.json'), 'utf8')).nameLibrary);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
