import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { withMainRoadWidth } from '../../src/smart-roads/model/profile.js';

const source = fs.readFileSync(new URL('../../src/smart-roads/ui/road-controls.js', import.meta.url), 'utf8');

test('smart-road inspector exposes one width for each individual main path', () => {
  assert.match(source, /\['mainWidth',\s*'主路宽度 \/ m'/);
  assert.doesNotMatch(source, /顺向主路宽度|逆向主路宽度/);
  const next = withMainRoadWidth({ forwardWidth: 5, backwardWidth: 7, medianWidth: 6 }, 12);
  assert.equal(next.forwardWidth, 12);
  assert.equal(next.backwardWidth, 12);
  assert.equal(next.medianWidth, 6);
});

test('smart-road inspector does not offer道路形式 for an already selected smart road', () => {
  assert.doesNotMatch(source, /'道路形式'/);
});

test('smart-road inspector has one explicit range deletion action', () => {
  assert.equal((source.match(/清除辅路区段/g) || []).length, 1);
  assert.doesNotMatch(source, /删除全部辅路区段/);
});

test('selected smart-road inspectors do not create a road-form control', () => {
  assert.doesNotMatch(source, /changeRoadMode|data-smart-road="mode"/);
});

test('changing the drawing form remembers the resulting profile, not the stale initial snapshot', () => {
  assert.doesNotMatch(
    source,
    /rememberProfile\(project, \{ category: id, extensions: \{ smartRoad: initialProfile \} \}\)/,
  );
});

test('editing drawing profile fields does not overwrite the selected traffic form', () => {
  assert.doesNotMatch(
    source,
    /if \(!feature\)\s*\{\s*profile\.version\s*=\s*2;\s*profile\.mode\s*=\s*'undivided';\s*\}/,
  );
});
