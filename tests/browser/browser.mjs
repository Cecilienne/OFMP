import { parseSVG, svgSize, svgGroups, sanitizeSVG, extractSVG } from "../../src/editor/import/import.js";
import { createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import { exportSVG } from "../../src/editor/render/render.js";
const results = document.getElementById('results');
async function test(name, fn) {
  const li = document.createElement('li');
  try {
    await fn();
    li.textContent = 'PASS · ' + name;
  } catch (e) {
    li.textContent = 'FAIL · ' + name + ' · ' + e.message;
    li.className = 'fail';
  }
  results.append(li);
}
function assert(v, msg) {
  if (!v) throw Error(msg || '断言失败');
}
const sample = await (await fetch('./fixtures/groups.svg')).text();
await test('SVG 尺寸、分组和变换', () => {
  const doc = parseSVG(sample);
  assert(svgSize(doc).width === 200);
  assert(svgGroups(doc).length === 2);
  const extracted = extractSVG(doc, 0);
  assert(extracted.paths.length === 2);
  assert(Math.abs(extracted.paths[0][0].x - 10) < 0.001);
  assert(Math.abs(extracted.paths[0][0].y - 15) < 0.001);
});
await test('SVG viewBox 非零原点归一化', () => {
  const doc = parseSVG(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 200 100 100"><path d="M100 200L200 300"/></svg>',
  );
  const r = extractSVG(doc);
  assert(Math.abs(r.paths[0][0].x) < 0.001);
  assert(Math.abs(r.paths[0][0].y) < 0.001);
});
await test('SVG 不支持的复合路径明确跳过', () => {
  const doc = parseSVG('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L5 5M10 10L15 15"/></svg>');
  const r = extractSVG(doc);
  assert(r.paths.length === 0);
  assert(r.skipped === 1);
});
await test('SVG 清理脚本与外部资源', () => {
  const doc = parseSVG(
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><image href="https://example.com/x"/><path d="M0 0L1 1"/></svg>',
  );
  const clean = sanitizeSVG(doc);
  assert(!clean.includes('script') && !clean.includes('onload') && !clean.includes('example.com'));
});
const p = createProject();
p.extent = { width: 200, height: 100 };
for (const path of extractSVG(parseSVG(sample), 0).paths) addFeature(p, 'metro', path, { name: '测试线路' });
await test('SVG 转地图、项目序列化、SVG 导出', () => {
  validateProject(JSON.parse(JSON.stringify(p)));
  const svg = exportSVG(p, 600);
  assert(svg.includes('测试线路'));
  document.getElementById('preview').innerHTML = svg;
});
await test('SVG 实际栅格化并生成 PNG', async () => {
  const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(exportSVG(p, 600));
  const i = new Image();
  await new Promise((resolve, reject) => {
    i.onload = resolve;
    i.onerror = reject;
    i.src = src;
  });
  const c = document.createElement('canvas');
  c.width = 600;
  c.height = 300;
  const ctx = c.getContext('2d');
  ctx.drawImage(i, 0, 0);
  assert(ctx.getImageData(0, 0, 1, 1).data[3] === 255);
  assert(c.toDataURL('image/png').startsWith('data:image/png;base64,'));
});
document.title = `OFMP 测试完成：${results.querySelectorAll('.fail').length} 失败`;
