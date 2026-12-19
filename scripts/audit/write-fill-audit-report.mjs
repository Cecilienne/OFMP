import fs from 'node:fs/promises';
import path from 'node:path';
const directory = path.resolve('.workspace-artifacts/audit-evidence/building-fill-2026-10-28');
await fs.mkdir(directory, { recursive: true });
const labels = {
  japan: '日本住宅',
  europe: '欧洲城市',
  'north-america': '北美住宅',
  china: '中国住宅',
  'global-office': '办公',
  'global-industrial': '工业',
  'global-mixed-residential': '综合住宅',
  'global-commercial': '传统商业',
};
const library = JSON.parse(await fs.readFile('.desktop-test/fill-diversity-audit/library/all-styles.json')),
  summaries = await Promise.all(
    library.map((s) =>
      fs.readFile(`.desktop-test/fill-diversity-audit/distinct-blocks/${s.style}.json`, 'utf8').then(JSON.parse),
    ),
  ),
  testLog = await fs.readFile('.tmp-fill-shape-guard-full-tests.txt', 'utf8'),
  tests = {
    total: Number(testLog.match(/# tests (\d+)/)?.[1]),
    passed: Number(testLog.match(/# pass (\d+)/)?.[1]),
    failed: Number(testLog.match(/# fail (\d+)/)?.[1]),
    skipped: Number(testLog.match(/# skipped (\d+)/)?.[1]),
  };
if (
  !tests.total ||
  tests.failed ||
  library.some((s) => !s.complete || s.identityValidButSearchFailed) ||
  summaries.some((s) => s.batches !== 24 || s.errors || s.repeatedBatches || s.rows.some((r) => r.invalidFootprints))
)
  throw Error('Final acceptance evidence is incomplete or failing');
await fs.writeFile(path.join(directory, 'library-summary.json'), JSON.stringify(library, null, 2));
await fs.writeFile(path.join(directory, 'distinct-blocks.json'), JSON.stringify(summaries, null, 2));
const copies = {
  'source-info.json': '.desktop-test/fill-diversity-audit/source-info.json',
  'tiny-source-proof.json': '.desktop-test/fill-diversity-audit/reported-small-buildings.json',
  'osm-reference-cases.json': '.desktop-test/fill-diversity-audit/osm-reference/reference-cases.json',
  'shortlist-before.txt': '.tmp-fill-diversity-before.txt',
  'real-repetition-before.txt': '.tmp-fill-repeated-real-before.txt',
  'self-fit-before.txt': '.tmp-fill-self-source-before.txt',
  'courtyard-before.txt': '.tmp-fill-courtyard-before.txt',
  'source-shape-before.txt': '.tmp-fill-invalid-source-before.txt',
  'single-fallback-before.txt': '.tmp-fill-fallback-source-before.txt',
  'cancellation-before.txt': '.tmp-fill-cancellation-before.txt',
  'cancellation-final.txt': '.tmp-fill-cancellation-final.txt',
  'all-tests.txt': '.tmp-fill-shape-guard-full-tests.txt',
  'source-tests.txt': '.tmp-fill-final-source-tests.txt',
  'native-topology.txt': '.tmp-fill-topology-native-final.txt',
  'native-land.txt': '.tmp-fill-land-phase2-native.txt',
  'native-variety.txt': '.tmp-fill-variety-native.txt',
  'performance-serial.txt': '.tmp-fill-phase2-paired-performance-serial.txt',
  'packaged.txt': '.tmp-fill-final-packaged-shape.txt',
  'resource-sync.txt': '.tmp-fill-final-resource-shape.txt',
  'visual-provenance.json': '.desktop-test/fill-diversity-audit/visual-provenance.json',
  'courtyard-site.png': '.desktop-test/building-gap-visual-1793156560427/commercial-new-courtyard-land-all-phase2.png',
  'courtyard-legacy.png': '.desktop-test/building-gap-visual-1793156560427/commercial-legacy-dense-land-all-phase2.png',
  'road-boundary.png': '.desktop-test/building-gap-visual-1793156560427/nanfeng-gap-land-major-phase2.png',
};
for (let i = 1; i <= 5; i++)
  copies[`styles-${i}.jpg`] = `.desktop-test/building-gap-visual-1793157517007/contact-${i}.jpg`;
for (const [name, source] of Object.entries(copies)) await fs.copyFile(source, path.join(directory, name));
const reviewed = {
  status: 'complete',
  dataset: 'read-only copy of 玭城.ofmp',
  nativeTopologicalCases: 11,
  nativeLandPreviewAndCommitCases: 4,
  nativeVarietyCases: 20,
  actualScreenshotsViewed: true,
  automaticWarnings: [
    {
      case: 'commercial-new-courtyard-land-all',
      verdict:
        'false positive from morphological-opening difference; actual617m² four-corner courtyard rectangle reviewed, not a projecting arm; raw warning retained',
    },
  ],
  tests,
};
await fs.writeFile(path.join(directory, 'visual-review.json'), JSON.stringify(reviewed, null, 2));
await fs.writeFile(
  '.workspace-artifacts/audit-evidence/building-fill-2026-10-27/visual-review.json',
  JSON.stringify(
    {
      ...reviewed,
      followUp: '../building-fill-2026-10-28/REPORT.md',
      note: 'Superseded by final Oct28 audit; earlier captures identified as blank remain rejected, never counted as accepted visual evidence.',
    },
    null,
    2,
  ),
);
const timings=(await fs.readFile('.tmp-fill-phase2-paired-performance-serial.txt','utf8')).trim().split(/\r?\n/).filter(line=>line.startsWith('{')).map(JSON.parse),
  before=timings.find(r=>r.version==='before'),after=timings.find(r=>r.version==='after'),ms=n=>Math.round(n);
const total = summaries.flatMap((s) => s.rows).reduce((n, r) => n + r.count, 0),
  full = summaries.flatMap((s) => s.rows).filter((r) => r.strategy === 'full-source').length,
  table = library
    .map(
      (s) =>
        `| ${labels[s.style]} | ${s.raw} | ${s.eligible} | ${s.identityValid} | ${s.selfPlaceable} | ${s.uniqueFootprintLayouts} |`,
    )
    .join('\n'),
  variety = summaries
    .map((s) => `| ${labels[s.style]} | 24 | ${s.uniqueSources} | ${s.repeatedBatches} | ${s.errors} |`)
    .join('\n');
const report = `# 智能填充与建筑生成验收记录（2026-10-28）

本次使用《玭城.ofmp》的只读副本，5179个对象、174528个节点。副本的读取时间和SHA256保存在 [source-info.json](source-info.json)。原存档没有被本次测试写入。所有截图均为实际桌面程序的地图局部。

## 修复与失败证据

- 排除已用模板原先发生在256个候选截断之后，缓存也没有区分排除条件。修复后先排除再排名，候选不足时继续检查剩余排名。真实密集街区的重复测试先失败，见 [失败记录](real-repetition-before.txt)。
- 固定的1.025配准放大使33个原本合法的源块连自己的地块都无法使用。只在普通配准无法放置时尝试自然面积配准。8类源库逐项重测后，严格合法源块的此项漏检全部为0，见 [原失败](self-fit-before.txt)。
- 对同一个物理建筑布局建立与平移、旋转、顶点起点及建筑排列顺序无关的身份，避免更换源窗口编号后重复同一布局。项目和风格的使用记录来自当前地图对象，撤销、删除和换项目都以当前状态为准。
- 悬停计算通过真正终止旧Worker中断；点击生成受到保护。鼠标换街区、离开画布、关闭填充三项真实窗口测试先失败后通过，见 [修复前](cancellation-before.txt)、[最终结果](cancellation-final.txt)。旧Worker迟到的错误也不能终止新Worker。
- 院内用地原先容易拟合成缺少场地依据的斜边或三角形。新增场地方向偏好，在完整可用边界内尝试简单轮廓，保留点击位置和至少80%的原拟合面积；真实道路临边和大型凹形区域继续保留。实际院落先测出失败，见 [失败记录](courtyard-before.txt)。四处原地图的预览与点击生成逐点一致。
- 单栋保底在新来源耗尽时曾误报没有空间。已先测出失败再修复，自动单栋分支也执行同一套来源选择并记录复用，见 [失败记录](single-fallback-before.txt)。
- 源库存在坏轮廓；其中综合住宅的53、1330、4426号模板含自相交建筑却曾被完整源匹配接受。已先复现再修复，完整匹配入口跳过含坏建筑轮廓的源块。源文件本身保留，见 [失败记录](source-shape-before.txt)。

## 全部8类源库的有效性

| 风格 | 原始模板数 | 主体候选数 | 候选中严格合法源块 | 原地块实际可放置 | 几何去重后的原始布局数 |
|---|---:|---:|---:|---:|---:|
${table}

“严格合法”要求原建筑都位于原地块内、彼此不重叠且地块和楼面均无自相交。“原地块实际可放置”使用正式匹配器，包括其允许的刚性配准和有限适配，所以可能大于严格合法原几何数。无法放回原地块不等于无法用于任何其他地块；原始模板数量也不等于任意一块空地都能用的候选数量。每个模板的结果由审计脚本保存在工作区的 library 各类JSON中，汇总见 [完整汇总](library-summary.json)。

## 多样性实测

从当前地图城区预先确认200个真实可用街区，按面积选取24个不同街区。每种风格在这24个街区上顺序生成，并携带此前已经使用的来源。合计192批、${total}栋建筑，其中${full}批为完整源街区匹配，其余${192 - full}批为确无完整匹配的单栋布局保底。全部生成几何均检查自相交；重复同时检查源编号及物理布局身份。

| 风格 | 不同街区批数 | 使用的不同源模板数 | 跨批重复 | 错误 |
|---|---:|---:|---:|---:|
${variety}

逐批坐标、来源编号、保底策略、小建筑来源和结果检查保存在 [192批记录](distinct-blocks.json)。另外保留了对四个相同范围反复生成的极端测试；窄小空地能容纳的有限模板可能耗尽，此时明确记录 sourceReuse 并保留合法完整街区，避免为了去重滥用碎片保底。它不构成无限次永不重复的承诺。

## 用地形态参考与局部视觉检查

参考了OSM真实数据中的[剑桥停车场](https://www.openstreetmap.org/way/824942619)、[剑桥院边草地](https://www.openstreetmap.org/way/1052438038)、[维也纳凹形庭院草地](https://www.openstreetmap.org/way/172595551)等7个实例。[停车场说明](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking)将连续停车区域及内部通道作为整体，[草地说明](https://wiki.openstreetmap.org/wiki/Tag:landuse=grass)对应实际草地区域。生成器据此采用场地方向、简单边界、保留道路和实际障碍的偏好；这些是从实例抽象出的生成策略。原始实例索引及归属见 [参考数据](osm-reference-cases.json)，数据来源 © OpenStreetMap contributors，ODbL。

院内空地：

![场地方向的院内用地](${path.join(directory, 'courtyard-site.png').replaceAll('\\', '/')})

旧商业建筑群的空地：

![保留简单轮廓的院内空地](${path.join(directory, 'courtyard-legacy.png').replaceAll('\\', '/')})

和平南路附近用地：

![保留道路边缘约束](${path.join(directory, 'road-boundary.png').replaceAll('\\', '/')})

8类共20张局部生成结果均实际查看，集中图见 styles-1.jpg 至 styles-5.jpg。新增坏源校验后，已逐对象核对这些截图对应的来源编号、楼面和顶点坐标与最终重跑结果完全相同，见 [截图来源复核](visual-provenance.json)。中国住宅示例：

![中国住宅在不同真实地块的生成结果](${path.join(directory, 'styles-1.jpg').replaceAll('\\', '/')})

学林片区和东宁北路另跑了11项真实桌面预览：开启/关闭忽略低等级道路，分别检查建筑及用地。当前版本未重现跨到主路另一侧的大块选区和孤立细线。忽略的小路两侧仍可属于同一逻辑街区，建筑会扣除其物理路面，用地按用户设置允许跨越。自动几何提示中保留了一项院落检查警告；实际查看为617m²四边形，提示来自形态学开运算的边缘差，不是突出细尾。

## 小建筑来源

用户截图中的小方块来自传统商业模板索引1627、建筑索引2，building=kiosk，原面积12.06m²，旧生成结果仍为12.06m²；并非裁剪留下的残片。旧保底曾在同批反复挑中该栋建筑，原图附近还存在来源978的13.86m²建筑。保留真实源建筑及类型；修正反复取小附属建筑填充的问题，不设置一刀切面积删除。证据见 [逐对象来源](tiny-source-proof.json)。

## 其他本轮已完成内容与性能

单栋空隙匹配采用真实模板的形状与约束匹配，在合适候选中随机选择，保留源顶点关系；沿线模式按房屋空隙排列，先解决道路边缘的合法放置再继续沿线选房。北美沿街默认平均占地150m²、间隙6m、退让8m，来自真实北美源街区的对比选择。此前单栋刚性来源证明、沿线长距离及保底未被滥用的回归资料保留在上一日 evidence 目录。

同一商业街区的串行耗时比较见 [原始记录](performance-serial.txt)：预览约${ms(before.previewMs)}→${ms(after.previewMs)}ms，模板准备后的第一轮生成${ms(before.generations[0].ms)}→${ms(after.generations[0].ms)}ms，相同地图快照的后续生成${ms(before.generations[1].ms)}→${ms(after.generations[1].ms)}ms。生成质量修复也改变了输出数量（旧26栋，新11/10栋），因此这些数值表达同一地图场景的实际耗时，不作为逐栋输出相同的算法基准。模板解码和准备不在该生成计时中。

## 最终运行结果

全套 ${tests.total} 项：${tests.passed}通过、${tests.failed}失败、${tests.skipped}项原有跳过项。[完整输出](all-tests.txt)。12项新增来源/取消相关测试先前已通过；最终总数以全套输出为准。

桌面发布资源已同步并核对，实际启动 release/0.5.0/OFMP-win32-x64/OFMP.exe 的独立测试通过；单栋、沿线、街区生成分别产出1、35、93栋。见 [资源核验](resource-sync.txt) 和 [实际EXE测试](packaged.txt)。使用中的旧窗口需要重新打开程序来加载新模块。
`;
await fs.writeFile(path.join(directory, 'REPORT.md'), report);
console.log(JSON.stringify({ directory, tests, batches: 192, buildings: total, fullSource: full }));
