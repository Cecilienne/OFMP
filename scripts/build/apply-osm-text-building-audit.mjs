import fs from 'node:fs';

// Values copied from the current OSM Carto sources (placenames.mss,
// stations.mss and addressing.mss). This script contains no editor guesses.
const path = 'assets/style-presets/osm-carto.style';
const bundle = JSON.parse(fs.readFileSync(path, 'utf8'));
const ranges = bundle.display.styleRanges ||= {};
const OSM_HALO = 'rgba(255,255,255,0.6)';
const WHITE_HALO = '#ffffff';

const placeRules = {
  label_country: { minZoom: 3, color: '#653e64', weight: 400, fontStyle: 'normal', values: [
    [3, 10, 35, -1.5], [4, 11, 40, -1.4], [5, 12, 45, -1.2], [7, 13, 50, -1],
    [9, 14, 55, -0.7], [10, 15, 60, -0.4],
  ] },
  label_state: { minZoom: 5, color: '#7f577e', weight: 400, fontStyle: 'italic', values: [
    [5, 10, 35, -1.5], [7, 11, 40, -1.4], [9, 12, 45, -1.2], [10, 13, 50, -1], [12, 15, 50, -1],
  ] },
  label_city: { minZoom: 8, color: '#222222', weight: 400, fontStyle: 'normal', values: [
    [8, 10, 40, -1], [9, 12, 60, -0.6], [10, 13, 65, -0.65], [11, 14, 70, -0.7], [14, 15, 75, -0.7],
  ] },
  label_town: { minZoom: 9, color: '#222222', weight: 400, fontStyle: 'normal', values: [
    [9, 10, 45, -0.8], [11, 11, 55, -0.55], [12, 13, 65, -0.65], [14, 15, 75, -0.75],
  ] },
  label_village: { minZoom: 12, color: '#222222', weight: 400, fontStyle: 'normal', values: [
    [12, 10, 50, -0.5], [13, 11, 55, -0.55], [14, 13, 65, -0.65, '#777777', WHITE_HALO],
    [15, 14, 70, -0.7, '#777777', WHITE_HALO], [16, 15, 75, -0.75, '#777777', WHITE_HALO],
  ] },
  label_hamlet: { minZoom: 14, color: '#222222', weight: 400, fontStyle: 'normal', values: [
    [14, 10, 55, -0.55, '#222222', WHITE_HALO], [15, 11, 45, -0.8, '#777777', OSM_HALO],
    [16, 12, 60, -0.6, '#777777', WHITE_HALO],
  ] },
  label_suburb: { minZoom: 12, color: '#222222', weight: 400, fontStyle: 'normal', values: [
    [12, 11, 55, -0.55], [13, 12, 60, -0.6], [14, 14, 70, -0.7, '#777777', WHITE_HALO],
    [16, 15, 75, -0.75, '#777777', WHITE_HALO],
  ] },
  label_neighbourhood: { minZoom: 15, color: '#222222', weight: 400, fontStyle: 'normal', values: [
    [15, 10, 45, -0.8], [16, 12, 60, -0.6, '#777777', WHITE_HALO],
  ] },
};

function labelStyle(rule, [minZoom, sizePx, wrapWidthPx, lineSpacing, color = rule.color, haloColor = OSM_HALO]) {
  return { sizePx, color, weight: rule.weight, fontStyle: rule.fontStyle, haloColor, haloPx: 1.5,
    minZoom, wrapWidthPx, lineSpacing };
}
function placeRanges(rule) {
  return rule.values.map((value, index) => ({
    minZoom: value[0],
    maxZoom: index + 1 < rule.values.length ? rule.values[index + 1][0] - 0.000001 : 24,
    style: { label: labelStyle(rule, value) },
  }));
}
for (const [id, rule] of Object.entries(placeRules)) {
  const style = bundle.styles[id] ||= {};
  style.label = { ...(style.label || {}), ...labelStyle(rule, rule.values[0]), minZoom: rule.minZoom,
    fontFamily: 'Noto Sans, Noto Sans CJK SC, Segoe UI, sans-serif' };
  bundle.display.minZoom[id] = rule.minZoom;
  ranges[id] = placeRanges(rule);
}

const stationText = (minZoom, sizePx, dy, wrapWidthPx, lineSpacing, weight = 400, color = '#4958ad') => ({
  sizePx, color, weight, haloColor: OSM_HALO, haloPx: 1.5, position: 'below', minZoom, dy, wrapWidthPx, lineSpacing,
});
function updateStationRanges(id, labelMinZoom) {
  for (const item of ranges[id] || []) {
    const z = Number(item.minZoom);
    item.style ||= {};
    if (z >= labelMinZoom) {
      const high = id === 'rail_station' ? z >= 15 : z >= labelMinZoom + 1;
      item.style.label = stationText(high ? labelMinZoom + 1 : labelMinZoom,
        high ? 11 : 10, high ? 10 : 9, high ? 33 : 30, high ? -1.65 : -1.5, 700);
    } else item.style.label = { position: 'auto', minZoom: 24, wrapWidthPx: 0 };
  }
}
for (const [id, minZoom] of [['rail_station', 14], ['metro_station', 15]]) {
  const style = bundle.styles[id] ||= {};
  style.label = { ...(style.label || {}), ...stationText(minZoom, 10, 9, 30, -1.5, 700) };
  // Upstream Carto uses square.svg and station-color for both railway and
  // subway stations. They remain separate categories with different source
  // thresholds instead of sharing a railway style by accident.
  style.iconSvg = '<svg fill="#7981b0" xmlns="http://www.w3.org/2000/svg" width="1" height="1" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';
  style.color = '#7981b0';
  style.iconVisible = true;
  updateStationRanges(id, minZoom);
  if (id === 'metro_station') {
    // stations.mss opens the station layer at z12. For station=subway it
    // leaves the marker at its intrinsic tiny size until z14, then uses 6px
    // at z14–15 and 9px from z16. The label starts at z15.
    for (const item of ranges[id] || []) {
      const z = Number(item.minZoom);
      // The Carto source leaves subway marker-width unset at z12–13.  An
      // invented 1px marker is still visible and makes subway stations look
      // identical to rail stations at the levels where they should be absent.
      item.style.iconVisible = z >= 14;
      item.style.iconSizePx = z < 14 ? 0 : z < 16 ? 6 : 9;
    }
  }
}

const pointStations = { rail_halt: [15, 700], tram_stop: [16, 400], aerialway_station: [14, 400], subway_entrance: [19, 400] };
for (const [id, [minZoom, weight]] of Object.entries(pointStations)) {
  const style = bundle.styles[id] ||= {};
  const color = id === 'subway_entrance' ? '#0066ff' : '#4958ad';
  style.label = { ...(style.label || {}), ...stationText(minZoom, 10, 10, id === 'subway_entrance' ? 0 : 30, -1.5, weight, color) };
  for (const item of ranges[id] || []) {
    item.style ||= {};
    item.style.label = Number(item.minZoom) >= minZoom
      ? stationText(minZoom, 10, 10, id === 'subway_entrance' ? 0 : 30, -1.5, weight, color)
      : { position: 'auto', minZoom: 24 };
  }
}

// addressing.mss #building-text is shared by every named building. The fill
// and casing rule is shared as well, so all building categories use z14/z15.
const buildingIds = [
  'building', 'house', 'apartments', 'building_commercial', 'building_office', 'building_retail',
  'building_supermarket', 'building_hotel', 'warehouse', 'building_industrial', 'building_government',
  'building_school', 'building_university', 'building_hospital', 'building_religious', 'building_civic',
  'building_museum', 'building_transportation', 'building_fire_station', 'building_sports_hall',
  'building_parking', 'building_service', 'building_guardhouse', 'building_roof', 'building_garage',
  'building_construction', 'building_train_station', 'airport_terminal',
];
const ordinaryBuildingRanges = [
  { minZoom: 14, maxZoom: 14.999999, style: { color: '#d1c6bd', widthM: 0, areaStrokeWidthPx: 0 } },
  { minZoom: 15, maxZoom: 24, style: { color: '#d9d0c9', edgeColor: '#b9a99c', widthM: 0, areaStrokeWidthPx: 0.75 } },
];
const buildingLabel = { sizePx: 11, weight: 400, color: '#444444', haloColor: OSM_HALO, haloPx: 1,
  minZoom: 14, wrapWidthPx: 22, lineSpacing: -1.65,
  fontFamily: 'Noto Sans, Noto Sans CJK SC, Segoe UI, sans-serif' };
for (const id of buildingIds) {
  const style = bundle.styles[id] ||= {};
  style.label = { ...(style.label || {}), ...buildingLabel };
  bundle.display.minZoom[id] = 14;
  if (!ranges[id] || !ranges[id].length) ranges[id] = structuredClone(ordinaryBuildingRanges);
  if (!['building_train_station', 'airport_terminal'].includes(id)) ranges[id] = structuredClone(ordinaryBuildingRanges);
  for (const item of ranges[id]) item.style = { ...item.style, label: structuredClone(buildingLabel) };
}

fs.writeFileSync(path, JSON.stringify(bundle, null, 2) + '\n');
