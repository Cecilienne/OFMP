import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { parse, parseExpressionAt } from 'acorn';
import { unzipSync } from 'fflate';
import { setLocale, t } from '../../src/editor/ui/i18n.js';
import { translateGeneratorString } from '../../src/name_generator/js/translations.js';

const args = process.argv.slice(2);
const packageRoot = args.find(arg => !arg.startsWith('--')) || process.cwd();
const roots = ['index.html', 'src', 'assets', 'electron', 'android', 'res', 'AndroidManifest.xml'];
const skip = new Set(['node_modules', '.npm-cache', '.idea', '.git', 'vendor', 'data', 'examples']);
const results = [];
const han = /\p{Script=Han}/u;
const markupStrings = />([^<>]+)<|(?:title|aria-label|placeholder|data-tooltip|label|alt)\s*=\s*["']([^"']*)["']/g;
function add(file, line, text, context) {
  if (han.test(text)) results.push({ file, line, text, context });
}
function stringParts(node) {
  if (node.type === 'Literal') return String(node.value);
  if (node.type === 'TemplateLiteral')
    return node.quasis.map(part => part.value.cooked ?? part.value.raw).join('${…}');
  if (node.type === 'BinaryExpression' && node.operator === '+')
    return stringParts(node.left) + stringParts(node.right);
  return '${…}';
}
function walk(node, file, parent) {
  if (!node || typeof node !== 'object') return;
  const isCall = parent?.type === 'CallExpression' || parent?.type === 'NewExpression';
  const context = isCall ? parent.callee.name || parent.callee.property?.name
    : parent?.type === 'Property' ? parent.key.name || parent.key.value
    : parent?.type === 'AssignmentExpression' ? parent.left.property?.name : parent?.type;
  if (node.type === 'Literal' && typeof node.value === 'string') add(file, node.loc.start.line, node.value, context);
  if (node.type === 'TemplateLiteral') {
    add(file, node.loc.start.line, stringParts(node), context);
  }
  if (node.type === 'BinaryExpression' && node.operator === '+' && parent?.type !== 'BinaryExpression')
    add(file, node.loc.start.line, stringParts(node), context);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(child => walk(child, file, node));
    else if (value && typeof value === 'object' && value.type) walk(value, file, node);
  }
}
async function inspect(file) {
  const normalized = path.relative(packageRoot, file).replaceAll('\\', '/');
  // These profiles contain real-world sample names used by scatter analysis.
  if (/^src\/editor\/scatter\/(?:bus|context)-profiles\.json$/.test(normalized)) return;
  if (/^src\/name_generator\/(?:data|corpus|lexicon|names)(?:\/|\.)/i.test(normalized) || /(?:^|\/)[^/]*(?:profiles-data|corpus|lexicon)[^/]*\.(?:js|json)$/i.test(normalized)) return;
  const entries = await readdir(file, { withFileTypes: true }).catch(() => null);
  if (entries) {
    for (const entry of entries) if (!entry.isDirectory() || !skip.has(entry.name)) await inspect(path.join(file, entry.name));
    return;
  }
  const ext = path.extname(file).toLowerCase();
  if (!['.js', '.mjs', '.cjs', '.html', '.java', '.xml', '.svg', '.json', '.style', '.css'].includes(ext)) return;
  const bytes = await readFile(file);
  let source = bytes.toString('utf8');
  if (ext === '.style' && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const archive = unzipSync(bytes, { filter: ({ name }) => name === 'style.json' });
    source = new TextDecoder().decode(archive['style.json']);
  }
  if (['.js', '.mjs', '.cjs'].includes(ext)) {
    try { walk(parse(source, { ecmaVersion: 'latest', sourceType: ext === '.cjs' ? 'script' : 'module', locations: true, allowHashBang: true, allowReturnOutsideFunction: ext === '.cjs' }), normalized); }
    catch (error) { console.error(`${file}: ${error.message}`); process.exitCode = 1; }
  } else if (ext === '.json' || ext === '.style') {
    try { walk(parseExpressionAt(source.trimStart(), 0, { ecmaVersion: 'latest', locations: true }), normalized); }
    catch (error) { console.error(`${file}: ${error.message}`); process.exitCode = 1; }
  } else if (ext === '.html' || ext === '.xml' || ext === '.svg') {
    for (const match of source.matchAll(markupStrings)) add(normalized, source.slice(0, match.index).split('\n').length, (match[1] ?? match[2]).trim(), match[1] ? 'text' : 'attribute');
  } else {
    for (const match of source.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g)) {
      if (match[1]) add(normalized, source.slice(0, match.index).split('\n').length, match[1].slice(1, -1), 'quoted string');
    }
  }
}
for (const root of roots) {
  const file = path.join(packageRoot, root);
  if (await stat(file).catch(() => null)) await inspect(file);
}
if (args.includes('--check-markup')) {
  setLocale('en');
  const missing = [];
  for (const row of results) {
    // Native resources have a separate Android resource table.
    if (!/^(index\.html$|src\/)/.test(row.file) ||
        /(?:\/i18n\.js$|^src\/name_generator\/js\/translations\.js$)/.test(row.file)) {
      if (/^electron\//.test(row.file) && /^(?:Error|RangeError|TypeError)$/.test(row.context) && han.test(t(row.text)))
        missing.push(row);
      continue;
    }
    const labels = row.text.includes('<')
      ? [...row.text.matchAll(markupStrings)].map(match => match[1] ?? match[2])
      : ['text', 'attribute', 'label', 'title', 'placeholder', 'notify', 'setCustomValidity',
        'Error', 'TypeError', 'RangeError'].includes(row.context) ? [row.text] : [];
    for (const label of labels) {
      const source = label.trim();
      const sample = source.replaceAll('${…}', '1');
      const translate = row.file.startsWith('src/name_generator/') ? translateGeneratorString : t;
      if (han.test(sample) && han.test(translate(sample))) missing.push({ ...row, text: source });
    }
  }
  process.stdout.write(JSON.stringify({ scanned: results.length, missing }, null, 2) + '\n');
  if (missing.length) process.exitCode = 1;
} else if (args.includes('--review-unmatched')) {
  setLocale('en');
  const reviewed = results.filter(row => !/\/i18n\.js$|^src\/name_generator\/js\/translations\.js$/.test(row.file));
  const classified = [];
  const unmatched = reviewed.filter(row => {
    if (row.text.includes('<')) return false;
    const sample = row.text.replaceAll('${…}', '1');
    const translate = row.file.startsWith('src/name_generator/') ? translateGeneratorString : t;
    if (!han.test(translate(sample)) || !han.test(translate(sample.trim()))) return false;
    const reason = reviewedStringReason(row);
    if (reason) {
      classified.push({ ...row, reason });
      return false;
    }
    return true;
  });
  process.stdout.write(JSON.stringify({ occurrences: reviewed.length, classified, unmatched }, null, 2) + '\n');
  if (unmatched.length) process.exitCode = 1;
} else {
  process.stdout.write(JSON.stringify({ count: results.length, results }, null, 2) + '\n');
}

function reviewedStringReason({ file, context, text }) {
  if (file.startsWith('assets/style-presets/') && context === 'attribution' &&
      ['参照百度地图普通底图配色手工设计，设施图标沿用项目已有资源。',
        'OpenStreetMap Carto 公开样式近似；图标使用项目已有开源资源，不含专有资源。'].includes(text))
    return 'Preset source metadata';
  if (file === 'src/building/src/ofmp-generator.mjs' &&
      ['生成目标地块', '测试边界道路', '测试内部巷道'].includes(text))
    return 'Building generator fixture names';
  if (file === 'src/editor/ui/place-name-service.js' && context === 'symbol' && ['中', '日'].includes(text))
    return 'Unused country symbols in the embedded generator';
  if (file === 'src/editor/ui/android-chrome.js' &&
      ['街区', '绘面', '绘线', '单体', '日式', '欧式', '北美', '中式', '综合', '商业', '办公', '工业'].includes(text))
    return 'Paired English short labels selected by updateCompactSelect';
  if (file === 'src/editor/import/import-ui.js' && ['第 ', ' 页', ' · 第 '].includes(text))
    return 'Page number fragment translated as a complete page label';
  if (file === 'src/editor/model/administrative-semantics.js' &&
      ['行政${…}级（admin${…}）${…}', ' · 省 / 州', ' · 市 / 县', ' · 地方'].includes(text))
    return 'Administrative level translated after formatting';
  if (file === 'src/editor/ui/advanced-tools.js' && text === ' 个')
    return 'Translated as part of the full simplification summary';
  if (file === 'src/editor/ui/fill-tool.js' && text === '预览 ${…} 个${…} · 点击散布')
    return 'Chinese branch has a separate English preview';
  if (file === 'src/app.js' && context === 'infoDialog' && text.startsWith('点击选择按钮进入选择 · 绘制('))
    return 'Chinese branch has a separate English user guide';
}
