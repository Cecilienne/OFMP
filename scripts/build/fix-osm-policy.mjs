import fs from 'node:fs/promises';

const file = new URL('../../assets/style-presets/osm-carto.style', import.meta.url);
const bundle = JSON.parse(await fs.readFile(file, 'utf8'));

// OSM Carto classes are controlled by the preset.  Only the explicitly
// custom categories may opt into per-object paint editing.  The previous
// preset accidentally exposed park, rail_branch, river, water, building and
// plaza, which made the inspector override the Carto paint and masked the
// branch-rail range colours.
const locked = ['park', 'rail_branch', 'river', 'water', 'building', 'plaza'];
for (const id of locked) {
  if (!bundle.policies?.[id]) continue;
  bundle.policies[id].allowColor = false;
  bundle.policies[id].allowStyle = false;
  if (id !== 'river') bundle.policies[id].allowWidth = false;
}

// Branch rail is intentionally lighter than the main rail in every zoom
// band.  The old range table overwrote its lighter base colour with the main
// rail #787878, so changing the base style had no visible effect.
for (const range of bundle.display?.styleRanges?.rail_branch || []) {
  range.style ||= {};
  range.style.color = '#9a9a96';
  for (const [kind, part] of Object.entries(range.style.structureStyles || {})) {
    part.color = kind === 'tunnel' ? '#a5a5a0' : '#9a9a96';
  }
}
await fs.writeFile(file, JSON.stringify(bundle, null, 2) + '\n');
console.log('OSM_STYLE_POLICY_FIXED', locked.join(','));
