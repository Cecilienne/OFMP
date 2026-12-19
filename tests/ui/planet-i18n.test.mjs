import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocale, t } from '../../src/editor/ui/i18n.js';

test('administrative undo and image transform notes have English labels', () => {
  setLocale('en');
  assert.equal(t('撤回'), 'Undo');
  assert.equal(t('以图片中心缩放。'), 'Scale around the image centre.');
  assert.equal(t('以图片中心旋转。'), 'Rotate around the image centre.');
  setLocale('zh-CN');
});

test('terrain import method and project-change error are translated', () => {
  setLocale('en');
  assert.equal(t('导入方式'), 'Import method');
  assert.equal(t('项目已切换'), 'The active project has changed.');
  setLocale('zh-CN');
});

test('desktop IPC error details are translated when attached to a localized notice', () => {
  setLocale('en');
  assert.equal(
    t("打开失败：Error invoking remote method 'open-project': Error: 读取期间项目文件已更改"),
    'Open failed: The project file changed while it was being read',
  );
  setLocale('zh-CN');
});

test('node simplification reports all three counts in English', () => {
  setLocale('en');
  assert.equal(t('17 → 10 个节点，减少 7 个'), '17 → 10 nodes, removed 7');
  setLocale('zh-CN');
});

test('style validation errors preserve the layer identifier in English', () => {
  setLocale('en');
  assert.equal(t('虚线偏移无效：primary'), 'Invalid dash offset: primary');
  assert.equal(t('描边不透明度无效：primary'), 'Invalid casing opacity: primary');
  setLocale('zh-CN');
});

test('building generation errors have English translations', () => {
  setLocale('en');
  assert.equal(t('生成建筑需要有效的位置'), 'A valid location is required to generate a building.');
  assert.equal(t('无法读取建筑风格模板'), 'Could not read the building style templates.');
  setLocale('zh-CN');
});

test('planet projection names fit their concise English labels', () => {
  setLocale('en');
  assert.equal(t('墨卡托投影'), 'Mercator');
  assert.equal(t('北极投影'), 'North polar');
  assert.equal(t('南极投影'), 'South polar');
  setLocale('zh-CN');
});

test('standalone confirmation prompts have English translations', () => {
  setLocale('en');
  const prompts = [
    t('打开其他项目？当前更改将保留在自动恢复文件中，请先保存需要保留的内容。'),
    t('取消编辑将丢失当前区域的修改，确定取消吗？'),
    `${t('删除快照“')}Snapshot”?`,
  ];
  assert.deepEqual(prompts, [
    'Open another project? Current changes will remain in the recovery file. Save anything you need to keep first.',
    'Cancel editing and lose changes to this area?',
    'Delete snapshot “Snapshot”?',
  ]);
  assert.ok(prompts.every((value) => !/[\u3400-\u9fff]/u.test(value)));
  setLocale('zh-CN');
});

test('mobile export labels and category style controls use readable English', () => {
  setLocale('en');
  assert.deepEqual(
    ['普通地图', '导出图层', 'SVG 矢量图', '类别样式：道路', '更多'].map(t),
    ['Normal map', 'Export layers', 'SVG vector', 'Category style: Roads', 'More'],
  );
  setLocale('zh-CN');
});
