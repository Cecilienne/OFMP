import { isRoad, isRail, osmHighway } from './catalog.js';
import { LABEL_DEFAULT_PLACE, LABEL_TYPES, BASE_CATEGORIES } from './catalog.js';
import { syncSmartRoadProperty } from '../../smart-roads/model/member-properties.js';
import { adminLevel, isAdministrativePlace } from './administrative-semantics.js';
// Semantic data is separate from paint styles. Unknown keys survive category changes.
const field = (key, label, type = 'text', options = null, defaultValue = '') => ({
  key,
  label,
  type,
  options,
  defaultValue,
});
const common = [field('ref', '编号'), field('description', '备注')];
const direction = field(
  'oneway',
  '通行方向',
  'select',
  [
    ['', '不显示'],
    ['no', '双向'],
    ['yes', '单向 · 沿绘制方向'],
    ['-1', '单向 · 逆绘制方向'],
  ],
  'no',
);
const trafficSide = field(
  'driving_side',
  '行驶侧',
  'select',
  [
    ['', '遵循全局'],
    ['right', '靠右行驶'],
    ['left', '靠左行驶'],
  ],
  '',
);
const access = field(
  'access',
  '通行权限',
  'select',
  [
    ['yes', '开放'],
    ['destination', '仅目的地通行'],
    ['private', '私人'],
    ['no', '禁止'],
  ],
  'yes',
);
const roads = new Set(['motorway', 'primary', 'secondary', 'street', 'path']);
const transit = new Set(['metro', 'ferry']);
function allPropertyFields(id) {
  if (isRoad(id)) {
    const pedestrian = ['pedestrian', 'footway', 'path', 'steps', 'bridleway'].includes(id);
    return [
      ...common,
      field('highway', 'OSM 道路类型', 'text', null, osmHighway(id)),
      // Direction belongs to every road path.  A footway normally keeps the
      // neutral default, but it is still a real path and may be made one-way
      // by the mapper just like a service road or carriageway.
      { ...direction, defaultValue: pedestrian ? '' : id.endsWith('_link') ? 'yes' : 'no' },
      ...(!pedestrian
        ? [
            trafficSide,
            field('lanes', '总车道数', 'integer', null, id === 'motorway' ? 4 : 2),
            field('maxspeed', '限速 / km/h', 'number', null, null),
          ]
        : []),
      field(
        'surface',
        '路面',
        'select',
        [
          ['asphalt', '沥青'],
          ['concrete', '混凝土'],
          ['paving_stones', '铺砖'],
          ['gravel', '碎石'],
          ['unpaved', '未铺装'],
        ],
        id === 'path' ? 'paving_stones' : 'asphalt',
      ),
      access,
      field(
        'lit',
        '照明',
        'select',
        [
          ['yes', '有'],
          ['no', '无'],
          ['unknown', '未指定'],
        ],
        'unknown',
      ),
    ];
  }
  if (isRail(id) && id !== 'metro')
    return [
      ...common,
      field(
        'highspeed',
        '高速铁路',
        'select',
        [
          ['yes', '是'],
          ['no', '否'],
        ],
        id === 'rail_highspeed' ? 'yes' : 'no',
      ),
      field('gauge', '轨距 / mm', 'number', null, id === 'narrow_gauge' ? 1000 : 1435),
      field(
        'electrified',
        '电气化',
        'select',
        [
          ['contact_line', '接触网'],
          ['rail', '第三轨'],
          ['no', '无'],
          ['unknown', '未指定'],
        ],
        'unknown',
      ),
      field(
        'usage',
        '用途',
        'select',
        [
          ['main', '干线'],
          ['branch', '支线'],
          ['industrial', '工业线'],
        ],
        id === 'rail_branch' ? 'branch' : id === 'rail_industrial' ? 'industrial' : 'main',
      ),
      field('operator', '运营者'),
      field('maxspeed', '限速 / km/h', 'number', null, null),
    ];
  if (transit.has(id))
    return [
      ...common,
      ...(id === 'ferry' ? [direction, trafficSide] : []),
      field('operator', '运营者'),
      field('from', '起点'),
      field('to', '终点'),
      field(
        'service',
        '运营状态',
        'select',
        [
          ['active', '运营'],
          ['construction', '建设中'],
          ['proposed', '规划中'],
          ['disused', '停运'],
        ],
        'active',
      ),
      field('interval', '班次间隔 / 分钟', 'number', null, null),
    ];
  if (id === 'metro_station' || id === 'rail_station')
    return [
      ...common,
      field('operator', '运营者'),
      field('network', '所属路网'),
      field('lines', '经过线路，逗号分隔'),
      field(
        'station',
        '车站类型',
        'select',
        [
          ...(id === 'metro_station' ? [['subway', '地铁站']] : []),
          ['station', '普通站'],
          ['interchange', '换乘站'],
          ['halt', '乘降所'],
        ],
        id === 'metro_station' ? 'subway' : 'station',
      ),
      field(
        'wheelchair',
        '无障碍设施',
        'select',
        [
          ['yes', '有'],
          ['no', '无'],
          ['unknown', '未指定'],
        ],
        'unknown',
      ),
    ];
  if (['building', 'house', 'apartments', 'warehouse'].includes(id) || id.startsWith('building_'))
    return [
      ...common,
      field('building:levels', '楼层', 'integer', null, 2),
      field('height', '高度 / m', 'number', null, null),
      access,
    ];
  if (id === 'tree')
    return [
      ...common,
      field(
        'leaf_type',
        '树叶类型',
        'select',
        [
          ['broadleaved', '阔叶'],
          ['needleleaved', '针叶'],
          ['mixed', '混合'],
        ],
        'broadleaved',
      ),
      field('height', '高度 / m', 'number', null, null),
      field('species', '树种'),
    ];
  if (id === 'parking')
    return [
      ...common,
      access,
      field(
        'parking',
        '停车场类型',
        'select',
        [
          ['surface', '地面停车场'],
          ['underground', '地下停车场'],
          ['multi-storey', '立体停车场'],
          ['street_side', '路边停车位'],
          ['lane', '车道停车位'],
        ],
        'surface',
      ),
    ];
  if (id === 'education')
    return [
      ...common,
      field(
        'education',
        '教育类型',
        'select',
        [
          ['school', '中小学'],
          ['university', '大学'],
          ['college', '学院'],
          ['kindergarten', '幼儿园'],
        ],
        'school',
      ),
      field('operator', '管理者'),
    ];
  if (['river', 'stream', 'canal', 'drain', 'ditch', 'water', 'sea', 'reservoir'].includes(id))
    return [
      ...common,
      field(
        'intermittent',
        '季节性水体',
        'select',
        [
          ['no', '常年'],
          ['yes', '季节性'],
        ],
        'no',
      ),
      ...(['river', 'stream', 'canal', 'drain', 'ditch'].includes(id)
        ? [
            field(
              'flow',
              '水流方向',
              'select',
              [
                ['forward', '沿绘制方向'],
                ['backward', '逆绘制方向'],
                ['unknown', '未指定'],
              ],
              'forward',
            ),
          ]
        : [
            field(
              'water',
              '水体类型',
              'select',
              [
                ['lake', '湖泊'],
                ['reservoir', '水库'],
                ['pond', '池塘'],
                ['sea', '海洋'],
              ],
              id === 'sea' ? 'sea' : id === 'reservoir' ? 'reservoir' : 'lake',
            ),
          ]),
    ];
  if (id === 'boundary' || id?.startsWith('boundary_'))
    return [
      ...common,
      field(
        'disputed',
        '是否争议边界',
        'select',
        [
          ['no', '否'],
          ['yes', '是'],
        ],
        'no',
      ),
    ];
  if (LABEL_TYPES.some((item) => `label_${item.id}` === id))
    return [...common, field('population', '人口', 'integer', null, null)];
  return [...common, access, field('operator', '管理者')];
}
const builtInSemantics = new Map(BASE_CATEGORIES.map((layer) => [layer.id, layer.osm]));
export function categorySemantics(id) {
  const fixed = { ...builtInSemantics.get(id) };
  // Generic buildings intentionally retain unmapped source building types.
  if (id === 'building') delete fixed.building;
  if (isRail(id)) fixed.highspeed = id === 'rail_highspeed' ? 'yes' : 'no';
  if (id === 'education') fixed.education = 'school';
  return fixed;
}
export function propertyFields(id) {
  const fixed = categorySemantics(id);
  return allPropertyFields(id).filter((field) => !(field.key in fixed));
}
const propertyDefaults = new Map();
const labelTemplates = new Map(LABEL_TYPES.map((item) => [`label_${item.id}`, item]));
const defaultLabelTemplate = LABEL_TYPES.find((item) => item.id === LABEL_DEFAULT_PLACE);
export function ensureProperties(f) {
  f.properties ??= {};
  // Each railway path represents one alignment. Legacy road controls and
  // aggregate track counts must not survive as hidden railway properties.
  if (isRail(f.category))
    for (const key of ['oneway', 'driving_side', 'tracks']) delete f.properties[key];
  if (f.geometry === 'polygon' && (f.category === 'building' || f.category?.startsWith('building_') || ['house', 'apartments', 'warehouse'].includes(f.category)))
    delete f.properties.building;
  let defaults = propertyDefaults.get(f.category);
  if (!defaults) {
    const fixed = categorySemantics(f.category);
    defaults = {
      fixed: Object.entries(fixed),
      fields: allPropertyFields(f.category).filter((field) => !(field.key in fixed)),
    };
    if (builtInSemantics.has(f.category)) propertyDefaults.set(f.category, defaults);
  }
  for (const [key, value] of defaults.fixed) {
    if (!(key === 'building' && f.geometry === 'polygon' && (f.category === 'building' || f.category?.startsWith('building_') || ['house', 'apartments', 'warehouse'].includes(f.category))))
      f.properties[key] = value;
    if (f.tags && key in f.tags) f.tags[key] = value;
  }
  // Building type is represented by the selected OSM layer. Keep it in tags
  // for import/export, never as an editable property field.
  if (f.geometry === 'polygon' && (f.category === 'building' || f.category?.startsWith('building_') || ['house', 'apartments', 'warehouse'].includes(f.category)))
    delete f.properties.building;
  if (isAdministrativePlace(f) && f.properties.admin_level === undefined)
    f.properties.admin_level = String(adminLevel(f));
  for (const field of defaults.fields)
    if (f.properties[field.key] === undefined) f.properties[field.key] = f.tags?.[field.key] ?? field.defaultValue;
  if (f.category.startsWith('label_')) {
    const template = labelTemplates.get(f.category) || defaultLabelTemplate;
    f.properties.place = template.place || template.id;
    if (!f.label) {
      f.label = { template: template.id };
    }
  }
  return f;
}
export function setProperty(f, key, value, project = null) {
  const field = propertyFields(f.category).find((field) => field.key === key);
  if (!field) throw Error('未知属性');
  if (field.type === 'select' && !field.options.some(([v]) => v === value)) throw Error('属性选项无效');
  if (['number', 'integer'].includes(field.type)) {
    value = value === '' ? null : Number(value);
    if (value !== null && (!Number.isFinite(value) || value < 0)) throw Error('请输入非负有效数值');
    if (value !== null && field.type === 'integer') value = Math.round(value);
  }
  f.properties = { ...f.properties, [key]: value };
  if (project) syncSmartRoadProperty(project, f, key);
}
export function reverseDirection(f) {
  if (f.extensions?.administrativeManualEnds) {
    const { start, end } = f.extensions.administrativeManualEnds;
    f.extensions.administrativeManualEnds = { ...(end ? { start: true } : {}), ...(start ? { end: true } : {}) };
  }
  f.nodes.reverse();
  if (f.style && ('startCap' in f.style || 'endCap' in f.style)) {
    const { startCap = 'round', endCap = 'round' } = f.style;
    f.style.startCap = endCap;
    f.style.endCap = startCap;
  }
  ensureProperties(f);
}

export function rememberCustomAppearance(p, f) {
  if (!['custom_point', 'custom_line', 'custom_polygon', 'custom_text'].includes(f?.category)) return;
  p.defaults ??= {};
  const appearance = { style: f.style || {} };
  for (const key of ['styleRanges', 'display', 'label']) if (f[key] !== undefined) appearance[key] = f[key];
  const prior = p.defaults[f.category] || {};
  if (JSON.stringify(prior.appearance) === JSON.stringify(appearance)) return;
  p.defaults[f.category] = { ...prior, appearance: structuredClone(appearance), style: structuredClone(f.style || {}) };
  return true;
}

export function rememberDefaults(p, f, changedProperty = null) {
  p.defaults ??= {};
  const properties = {};
  for (const field of propertyFields(f.category))
    if (!['ref', 'description'].includes(field.key)) {
      properties[field.key] =
        field.key === 'oneway' && changedProperty !== 'oneway'
          ? (p.defaults[f.category]?.properties?.oneway ?? field.defaultValue)
          : f.properties[field.key];
    }
  p.defaults[f.category] = {
    ...p.defaults[f.category],
    properties,
    style: structuredClone(f.style || {}),
    level: f.level,
    structure: f.structure,
    appearance: Object.fromEntries(
      ['styleRanges', 'display', 'label']
        .filter((key) => f[key] !== undefined)
        .map((key) => [key, structuredClone(f[key])]),
    ),
    ...(changedProperty === 'oneway' ? { explicitDirection: true } : {}),
    ...(changedProperty === 'startCap' ||
    changedProperty === 'endCap' ||
    changedProperty === 'caps' ||
    (f.geometry === 'line' &&
      ((f.style?.startCap && f.style.startCap !== 'round') || (f.style?.endCap && f.style.endCap !== 'round')))
      ? { explicitCaps: true }
      : {}),
  };
  rememberCustomAppearance(p, f);
}
