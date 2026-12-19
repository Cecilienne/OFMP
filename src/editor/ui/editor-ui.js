import { androidIcon } from './android-chrome.js';
import { roadProfile } from '../../smart-roads/model/profile.js';
import { layerOpacity, opacityIcon } from '../model/layer-opacity.js';
import { orderedGroups, groupName } from './layer-groups.js';
import { drivingSide } from '../model/driving-side.js';
import { lockIcon,eyeIcon } from './icons.js';
import { orderedLayers, layerIcon } from './layer-picker.js';
import { matchesLayerSearch, matchesSearchText } from './layer-search.js';
import { niceFloor } from '../render/scale.js';
import { projectCategories, category } from '../model/model.js';
import { isRoad } from '../model/catalog.js';
import { COMMON_TYPES } from '../model/catalog.js';
import { isCustomObjectCategory } from '../model/project-catalog.js';
import { settings } from '../state/settings.js';
import { esc } from '../render/render.js';
import { REFERENCE_GROUP, referenceLayerKey, referenceLocked, referenceGroupKey } from '../model/reference-layer.js';

export { showForm } from './form.js';
import { showForm } from './form.js';
export function layerMarkup(p, { active, hidden, locked, viewOnly, expanded, query = '', mobile = false }) {
  const categories=projectCategories(p);
  const config = settings(p);
  const defaultFavorites = new Set([...COMMON_TYPES]);
  defaultFavorites.add('label_suburb');
  defaultFavorites.add('label_neighbourhood');
  const favorites = new Set(config.favorites || defaultFavorites),
    groups = orderedGroups(categories),
    term = query.trim().toLowerCase();
  const referenceRows = (references) => references.map((reference) => {
    const key = referenceLayerKey(reference.id), group = referenceGroupKey(reference);
    const isHidden = hidden.has(key) || hidden.has(group);
    const isLocked = locked.has(key) || referenceLocked(p, reference);
    const noun = reference.kind === 'vector' ? 'SVG 素材' : '图片';
    return `<div class="layer ${isHidden ? 'off' : ''}" data-reference-layer="${esc(reference.id)}"><span class="swatch polygon" style="--swatch:#8c9fb2"></span><span class="layer-name" title="${esc(reference.name)}">${esc(reference.name)}</span><button data-action="edit" title="调整${noun}">✎</button><button data-action="remove" title="删除${noun}">×</button><button data-action="visible" title="显示或隐藏">${eyeIcon(!isHidden)}</button><button data-action="lock" title="锁定或解锁">${lockIcon(isLocked)}</button><button data-action="view" class="${viewOnly === key ? 'on' : ''}" title="仅查看此${noun}">${viewOnly === key ? '◉' : '◎'}</button><button data-action="opacity" title="不透明度">${opacityIcon(layerOpacity(p, key))}</button></div>`;
  }).join('');
  const vectors = p.references.filter(reference => reference.kind === 'vector' &&
    matchesSearchText([reference.name, 'SVG'], term, config));
  const ordinary = groups
    .map((group) => {
      const list = orderedLayers(p, group),
        matches = list.filter(
          (c) => matchesLayerSearch(c, term, config),
        ),
        display = matches.filter(
          (c) => mobile || term || expanded.has(group) || favorites.has(c.id) || c.id === active ||
            group === '矢量对象',
        ),
        remaining = matches.length - display.length;
      if (!matches.length && !(group === '矢量对象' && vectors.length)) return '';
      const groupKey = 'group:' + group,
        groupHidden = hidden.has(groupKey),
        groupLocked = locked.has(groupKey),
        groupView = viewOnly === groupKey;
      const canStyle = ({ id }) => !isCustomObjectCategory(id) && !['svg_path', 'svg_text'].includes(id);
      const categoryStyleLayers = mobile ? list.filter(canStyle) : [];
      // Vector references are assets, not a second controllable layer.  Their
      // extracted SVG paths/text already appear as the ordinary SVG 路径 / SVG
      // 文字 categories above, while the original asset is shown with images.
      const categoryStyle = categoryStyleLayers[0];
      const categoryActions = `<div class="android-category-settings-row"><span class="android-category-heading">${esc(groupName(group))} <em>${list.length}</em></span><span class="android-layer-header-actions"><button type="button" data-group="${esc(group)}" data-action="visible" aria-label="显示或隐藏此类别" title="显示或隐藏此类别">${eyeIcon(!groupHidden)}</button><button type="button" data-group="${esc(group)}" data-action="lock" aria-label="锁定或解锁此类别" title="锁定或解锁此类别">${lockIcon(groupLocked)}</button><button type="button" data-group="${esc(group)}" data-action="view" class="${groupView ? 'on' : ''}" aria-label="仅查看此类别" title="仅查看此类别">${groupView ? '◉' : '◎'}</button><button type="button" data-group="${esc(group)}" data-action="opacity" aria-label="不透明度" title="不透明度">${opacityIcon(layerOpacity(p, groupKey))}</button>${categoryStyle ? `<button type="button" data-category-style="${esc(categoryStyle.id)}" aria-label="类别样式：${esc(groupName(group))}" title="类别样式：${esc(groupName(group))}">${androidIcon('settings')}</button>` : ''}</span></div>`;
      const sectionHeading = mobile ? `<div class="layer-group"><span>${esc(groupName(group))} <em>${list.length}</em></span><span class="layer-group-actions"><button data-group="${esc(group)}" data-action="visible" title="显示或隐藏此类别">${eyeIcon(!groupHidden)}</button><button data-group="${esc(group)}" data-action="lock" title="锁定或解锁此类别">${lockIcon(groupLocked)}</button><button data-group="${esc(group)}" data-action="view" class="${groupView ? 'on' : ''}" title="仅查看此类别">${groupView ? '◉' : '◎'}</button><button data-group="${esc(group)}" data-action="opacity" title="不透明度">${opacityIcon(layerOpacity(p, groupKey))}</button></span></div>` : `<div class="layer-group"><span>${esc(groupName(group))} <em>${list.length}</em></span><span class="layer-group-actions"><button data-group="${esc(group)}" data-action="visible" title="显示或隐藏此类别">${eyeIcon(!groupHidden)}</button><button data-group="${esc(group)}" data-action="lock" title="锁定或解锁此类别">${lockIcon(groupLocked)}</button><button data-group="${esc(group)}" data-action="view" class="${groupView ? 'on' : ''}" title="仅查看此类别">${groupView ? '◉' : '◎'}</button><button data-group="${esc(group)}" data-action="opacity" title="不透明度">${opacityIcon(layerOpacity(p, groupKey))}</button></span></div>`;
      return `<section class="layer-section" data-layer-group="${esc(group)}">${mobile ? categoryActions : sectionHeading}${display.map((c) => `<div draggable="true" class="layer ${active === c.id ? 'current' : ''} ${hidden.has(c.id) || groupHidden ? 'off' : ''}" data-category="${c.id}"><span class="swatch ${c.type || c.geometry}" style="--swatch:${esc(p.styles[c.id]?.color || '#000000')}">${c.type === 'text' ? 'T' : ''}</span><span class="layer-name" title="${esc(c.name)}">${esc(c.name)}</span><input class="layer-index" aria-label="图层编号" type="text" inputmode="numeric" value="${list.indexOf(c) + 1}">${mobile ? '' : `<button data-action="favorite" title="设为常用" aria-label="常用${esc(c.name)}">${favorites.has(c.id) ? '★' : '☆'}</button>`}<button data-action="visible" title="显示或隐藏">${eyeIcon(!(hidden.has(c.id)||groupHidden))}</button><button data-action="lock" title="锁定或解锁此图层">${lockIcon(locked.has(c.id) || groupLocked)}</button><button data-action="view" class="${viewOnly === c.id ? 'on' : ''}" title="仅查看此图层">${viewOnly === c.id ? '◉' : '◎'}</button><button data-action="opacity" title="不透明度">${opacityIcon(layerOpacity(p, c.id))}</button>${mobile && canStyle(c) ? `<button data-layer-style="${esc(c.id)}" aria-label="图层样式">${androidIcon('settings')}</button>` : ''}</div>`).join('')}${!mobile && !term ? `<button class="expand-types" data-expand="${esc(group)}">${expanded.has(group) ? '收起更多图层' : remaining ? '展开 ' + remaining + ' 个图层' : '管理常用图层'} <span>${expanded.has(group) ? '−' : '+'}</span></button>` : ''}</section>`;
    })
    .join('');
  const references = p.references.filter((reference) => reference.kind !== 'vector' &&
    matchesSearchText([reference.name, '图片'], term, config));
  if (!references.length && !mobile) return ordinary;
  const groupHidden = hidden.has(REFERENCE_GROUP);
  const groupLocked = locked.has(REFERENCE_GROUP);
  const groupView = viewOnly === REFERENCE_GROUP;
  const pictureRows = references.length ? referenceRows(references) : '<p class="android-layer-empty">暂无图片</p>';
  return ordinary + `<section class="layer-section" data-layer-group="图片"><div class="${mobile ? 'android-category-settings-row' : 'layer-group'}"><span class="${mobile ? 'android-category-heading' : ''}">图片 <em>${mobile ? `(${references.length})` : references.length}</em></span><span class="${mobile ? 'android-layer-header-actions' : 'layer-group-actions'}"><button data-group="图片" data-action="visible" title="显示或隐藏图片">${eyeIcon(!groupHidden)}</button><button data-group="图片" data-action="lock" title="锁定或解锁图片">${lockIcon(groupLocked)}</button><button data-group="图片" data-action="view" class="${groupView ? 'on' : ''}" title="仅查看图片">${groupView ? '◉' : '◎'}</button><button data-group="图片" data-action="opacity" title="图片不透明度">${opacityIcon(layerOpacity(p, REFERENCE_GROUP))}</button></span></div>${pictureRows}</section>`;
}
export function sideRoadDialog(p, f, apply) {
  return showForm({
    id: 'sideRoadDialog',
    title: '生成辅路',
    description: '左右侧以主路的绘制方向为准。负间距表示重叠。',
    submit: '生成辅路',
    fields: [
      { id: 'sideWidth', label: '辅路宽度 / m', type: 'number', value: 7, min: 1, max: 1000, step: 'any', required: true },
      { id: 'sideLevel', label: '高度层级', type: 'number', value: 0, min: -20, max: 20, step: 1, required: true },
      {
        id: 'sideType',
        label: '道路图层',
        value: roadProfile(f).sideType,
        options: projectCategories(p).filter((c) => isRoad(c.id)).map((c) => [c.id, c.name]),
      },
      {
        id: 'sideGap',
        label: '与主路边缘的间距 / m',
        type: 'number',
        value: 0,
        min: -1000,
        max: 10000,
        step: 0.1,
        required: true,
      },
      {
        id: 'sideSide',
        label: '生成位置',
        value: 'both',
        options: [
          ['both', '双侧'],
          ['left', '左侧'],
          ['right', '右侧'],
        ],
      },
      {
        id: 'sideDriving',
        label: '通行制度',
        value: drivingSide(p, f),
        options: [
          ['right', '靠右通行'],
          ['left', '靠左通行'],
        ],
      },
    ],
    apply: (v) =>
      apply({
        width: v.sideWidth,
        level: v.sideLevel,
        type: v.sideType,
        gap: v.sideGap,
        side: v.sideSide,
        drivingSide: v.sideDriving,
      }),
  });
}
export function scaleMarkup(scale) {
  const nice = niceFloor;
  const metric = 180 / scale >= 1000 ? [1000, 'km'] : [1, 'm'],
    imperial = 180 / scale >= 1609.344 ? [1609.344, 'mi'] : [0.3048, 'ft'];
  const distance = nice(180 / scale / metric[0]) * metric[0],
    width = distance * scale;
  let d = `M0 24H${width}`,
    labels = '';
  for (const [unit, name, side] of [
    [...metric, -1],
    [...imperial, 1],
  ]) {
    const amount = nice(distance / unit),
      end = amount * unit * scale,
      y = side < 0 ? 10 : 48;
    for (const fraction of [0, 0.25, 0.5, 0.75, 1])
      d += `M${end * fraction} 24v${side * ([0, 0.5, 1].includes(fraction) ? 8 : 4)}`;
    for (const fraction of [0, 0.5, 1])
      labels += `<text x="${end * fraction}" y="${y}" text-anchor="middle">${Number((amount * fraction).toPrecision(5))}${fraction === 1 ? ' ' + name : ''}</text>`;
  }
  return `<svg aria-label="公制与英制共用比例尺" width="202" height="56" viewBox="-5 -3 202 56"><path d="${d}" stroke="#fff" stroke-width="5" fill="none"/><path d="${d}" stroke="#121820" stroke-width="2" fill="none"/><g fill="#121820" stroke="#fff" stroke-width="3" paint-order="stroke" font-family="Segoe UI,sans-serif" font-size="10" font-weight="600">${labels}</g></svg>`;
}
export { layerStyleDialog } from './layer-style-editor.js';
