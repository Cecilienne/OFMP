import { rememberDrivingSide } from '../model/driving-side.js';
import { changeRoadDrivingSide } from '../../smart-roads/model/driving-side.js';
import { markDetachedPartOverride } from '../../smart-roads/model/detach-part.js';
import { isTextFeature } from '../model/catalog.js';
import { baseMinimumZoom, defaultPriority } from '../state/settings.js';
import { category, projectCategories } from '../model/model.js';
import { objectPropertyAllowed, resolvedTextStyle, objectVisibilityAllowed, objectLabelPriorityAllowed } from '../model/style-resolver.js';
import { featureStyle } from '../render/render.js';
import { applyCategoryStyleEdit, applyLayerStyleEdit, categoryStyleLayers } from '../model/layer-style-edit.js';
import { isRail, isRoad } from '../model/catalog.js';
import { layerStyleDialog } from './editor-ui.js';
import { propertyFields, setProperty, rememberDefaults } from '../model/properties.js';
import { applyRoadProfile, roadProfile } from '../../smart-roads/model/profile.js';
import { isCustomObjectCategory } from '../model/project-catalog.js';
const $ = (id) => document.getElementById(id);
const intelligentRoadTypes = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

export function renderLineStyle(
  f,
  chosen,
  { project, edit, startBridge, connectedNewRoad, removeStructureSpan, clearStructure, select: selectObjects, mobile = false },
) {
  const selected = chosen();
  const common = (read) => {
    const values = selected.map(read);
    return values.length && values.every((value) => value === values[0]) ? values[0] : '';
  };
  if (selected.every((g) => objectVisibilityAllowed(project, g)))
    for (const [key, title, fallback] of [
      ['minZoom', '对象开始显示级别', baseMinimumZoom(category(f.category), project)],
      ['maxZoom', '对象停止显示级别', ''],
    ]) {
      const level = document.createElement('label');
      level.textContent = title;
      const input = document.createElement('input');
      input.id = key === 'minZoom' ? 'featureMinZoom' : 'featureMaxZoom';
      input.type = 'number';
      input.min = '0';
      input.max = '24';
      input.step = 'any';
      input.value = common(
        (g) =>
          g.display?.[key] ??
          (isTextFeature(g)
            ? resolvedTextStyle(project, g)[key]
            : key === 'minZoom'
              ? baseMinimumZoom(category(g.category), project)
              : project.extensions?.display?.maxZoom?.[g.category]) ??
          fallback,
      );
      if (input.value === 'Infinity') input.value = '';
      input.onchange = () => {
        if (
          input.value !== '' &&
          (!Number.isFinite(Number(input.value)) || Number(input.value) < 0 || Number(input.value) > 24)
        )
          return;
        edit(() =>
          chosen().forEach((g) => {
            g.display ??= {};
            if (input.value === '') {
              delete g.display[key];
            } else {
              g.display[key] = +input.value;
            }
            if (g.label) delete g.label[key];
            rememberDefaults(project, g);
          }),
        );
      };
      level.append(input);
      $('properties').append(level);
    }
  if (selected.every((g) => objectLabelPriorityAllowed(project, g))) {
    const row = document.createElement('label');
    row.textContent = '文字避让优先级';
    const input = document.createElement('input');
    input.id = 'featureLabelPriority';
    input.type = 'number';
    input.min = '0';
    input.max = '100';
    input.step = 'any';
    input.value = common((g) => resolvedTextStyle(project, g).priority ?? defaultPriority(g, project));
    input.onchange = () => {
      if (!input.checkValidity()) return;
      edit(() =>
        chosen().forEach((g) => {
          if (input.value !== '') (g.label ??= {}).priority = Number(input.value);
          else if (g.label) delete g.label.priority;
        }),
      );
    };
    row.append(input);
    $('properties').append(row);
  }
  if (f.geometry !== 'line') return;
  const box = document.createElement('details');
  box.className = 'property-section object-line-controls';
  box.open = true;
  box.innerHTML = '<summary>线路样式与区段</summary>';
  const select = (key, label, options) => {
    if (
      ['startCap', 'endCap'].includes(key) &&
      selected.some((g) => g.geometry !== 'line' || (g.nodes.length > 2 && g.nodes[0] === g.nodes.at(-1)))
    )
      return;
    if (!selected.every((g) => objectPropertyAllowed(project, g, key))) return;
    const wrap = document.createElement('label');
    wrap.textContent = label;
    const input = document.createElement('select');
    input.dataset.style = key;
    for (const [value, text] of options) input.add(new Option(text, value));
    const value = common((g) => featureStyle(project, g)[key] || options[0][0]);
    if (value === '' && selected.length > 1) input.add(new Option('', '__mixed__'), 0);
    input.value = value === '' && selected.length > 1 ? '__mixed__' : value;
    input.onchange = () =>
      input.value === '__mixed__'
        ? undefined
        : edit(() =>
            chosen().forEach((g) => {
              g.style = { ...g.style, [key]: input.value };
              if (key === 'pattern') {
                const overrides = new Set(g.extensions?.lineSectionStyle || []);
                overrides.add(key);
                (g.extensions ??= {}).lineSectionStyle = [...overrides];
              }
              rememberDefaults(project, g, key);
            }),
          );
    wrap.append(input);
    box.append(wrap);
  };
  select('startCap', '起点形状', [
    ['round', '圆头'],
    ['butt', '平头'],
    ['square', '方头'],
  ]);
  select('endCap', '终点形状', [
    ['round', '圆头'],
    ['butt', '平头'],
    ['square', '方头'],
  ]);
  if (isRail(f.category))
    select('pattern', '轨道样式', [
      ['solid', '实线'],
      ['dashed', '虚线'],
      ['hollow', '双色线'],
      ['sleepers', '横枕线'],
    ]);
  const structureActions = document.createElement('div');
  structureActions.className = 'button-row structure-actions';
  for (const [kind, label, title] of [
    ['bridge', '桥梁段', '设置桥梁段'],
    ['tunnel', '隧道段', '设置隧道段'],
    ['ground', '地面段', '设置地面段'],
  ]) {
    const button = document.createElement('button');
    button.id = kind === 'bridge' ? 'setBridge' : kind === 'tunnel' ? 'setTunnel' : 'setGround';
    button.textContent = label;
    button.title = title;
    button.setAttribute('aria-label', button.title);
    button.onclick = () => startBridge(kind, selected.map((feature) => feature.id));
    structureActions.append(button);
  }
  if (!mobile) box.append(structureActions);
  const list = document.createElement('div');
  list.className = 'span-list';
  for (const [index, span] of (f.spans || []).entries()) {
    const row = document.createElement('div');
    const label = document.createElement('span');
    label.textContent =
      (span.kind === 'tunnel' ? '隧道' : span.kind === 'ground' ? '地面' : '桥梁') + ' ' + (index + 1);
    const level = document.createElement('input');
    level.type = 'number';
    level.min = '-20';
    level.max = '20';
    level.step = '1';
    level.title = '该区段的高度层级';
    level.setAttribute('aria-label', `${label.textContent}高度层级`);
    level.value = String(span.level ?? (span.kind === 'bridge' ? 1 : span.kind === 'tunnel' ? -1 : 0));
    level.onchange = () => {
      if (!level.checkValidity()) return;
      edit(() => {
        span.level = Number(level.value);
      }, '修改道路区段高度层级');
    };
    const remove = document.createElement('button');
    remove.textContent = '删除区段';
  remove.dataset.mobileHide = '';
    remove.dataset.removeSpan = span.id;
    remove.onclick = () => edit(() => removeStructureSpan(f, span.id));
    row.append(label, level, remove);
    list.append(row);
  }
  box.append(list);
  const clear = document.createElement('button');
  clear.id = 'clearBridges';
  clear.textContent = '清除全部区段';
  clear.dataset.mobileHide = '';
  clear.disabled = !f.spans?.length;
  clear.onclick = () => edit(() => chosen().forEach((g) => clearStructure(g)));
  box.append(clear);
  $('properties').append(box);
}
export function renderDefaults({
  project,
  active,
  edit,
  refresh = () => {},
  invalidateCache = () => {},
  host = $('properties'),
}) {
  // Custom primitives own their remembered appearance. Project layers saved
  // from them remain ordinary layers and retain the layer style editor.
  if (isCustomObjectCategory(active) || ['svg_path', 'svg_text'].includes(active)) return false;
  for (const batch of [false, true]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = batch ? 'category-style-button' : 'layer-style-button';
    button.textContent = batch ? '类别样式' : '图层样式';
    button.onclick = () => {
      const options = batch
        ? { categoryLayers: categoryStyleLayers(projectCategories(project), category(active, project)).map(layer => layer.id) }
        : {};
      layerStyleDialog(project, active, (values) => {
        // Discard cached tiles before the synchronous repaint after a style edit.
        invalidateCache();
        const ok = edit(() => {
          if (batch) applyCategoryStyleEdit(project, values);
          else applyLayerStyleEdit(project, active, values);
        }, batch ? '编辑类别样式' : '编辑图层样式');
        // Refresh after the dialog closes so cached label placement updates too.
        if (ok) refresh();
        return ok;
      }, options);
    };
    host.append(button);
  }
  return true;
}

export function renderAttributes(f, chosen, { project, edit }) {
  const objects = chosen();
  const container = document.createElement('div');
  container.className = 'semantic-properties';
  const heading = document.createElement('div');
  heading.className = 'section-heading';
  heading.textContent = '属性';
  container.append(heading);
  const fields = new Map();
  for (const object of objects)
    for (const field of propertyFields(object.category))
      // Road semantics are edited in the single Road panel. Keep only the
      // generic object identity fields here so two independent controls can
      // never write conflicting direction/width/default state.
      if ((!isRoad(object.category) || ['ref', 'description'].includes(field.key)) && !fields.has(field.key))
        fields.set(field.key, field);
  for (const field of fields.values()) {
    const label = document.createElement('label');
    label.append(document.createTextNode(field.label));
    let input;
    if (field.type === 'select') {
      input = document.createElement('select');
      for (const [value, title] of field.options) {
        const option = new Option(title, value);
        input.add(option);
      }
      if (
        !field.options.some(([value]) => value === String(f.properties[field.key])) &&
        f.properties[field.key] != null
      )
        input.add(new Option('原始值：' + f.properties[field.key], f.properties[field.key]));
    } else {
      input = document.createElement('input');
      input.type = ['number', 'integer'].includes(field.type) ? 'number' : 'text';
      if (input.type === 'number') {
        input.min = '0';
        input.step = 'any';
      }
    }
    input.dataset.property = field.key;
    const applicable = objects.filter((object) =>
      propertyFields(object.category).some((item) => item.key === field.key),
    );
    const values = applicable.map((object) => object.properties?.[field.key] ?? '');
    const shared = values.length && values.every((value) => value === values[0]);
    if (!shared && values.length > 1) {
      if (field.type === 'select') input.add(new Option('', '__mixed__'), 0);
      input.value = field.type === 'select' ? '__mixed__' : '';
    } else input.value = values[0] ?? '';
    input.onchange = () => {
      if (input.value === '__mixed__') return;
      edit(() =>
        chosen()
          .filter((g) => propertyFields(g.category).some((k) => k.key === field.key))
          .forEach((g) => {
            if (field.key === 'driving_side') changeRoadDrivingSide(project, g, input.value);
            else setProperty(g, field.key, input.value, project);
            if (field.key === 'oneway') markDetachedPartOverride(g, 'direction');
            if (field.key === 'oneway' && g.extensions?.smartRoad?.enabled) {
              const profile = roadProfile(g, featureStyle(project, g).widthM);
              if (['yes', '-1'].includes(input.value)) {
                profile.mode = 'oneway';
                profile.onewayDirection = input.value;
              } else if (profile.mode === 'oneway') profile.mode = 'undivided';
              applyRoadProfile(project, g, profile);
            }
            if (field.key === 'driving_side') rememberDrivingSide(project, input.value);
            rememberDefaults(project, g, field.key);
          }),
      );
      if (field.type === 'integer' && input.value !== '') input.value = String(Math.round(Number(input.value)));
    };
    label.append(input);
    container.append(label);
  }
  $('properties').insertBefore(container, $('properties').querySelector('.button-row'));
}
