import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compactRangeAppearance, normalizeStyleZoomRanges } from '../src/editor/model/style-range-authoring.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const presetFiles = ['osm-carto.style', 'gray.style', 'dark.style'];

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isRecord = (value) => value && typeof value === 'object' && !Array.isArray(value);

function commonTree(a, b) {
  const common = {};
  for (const [key, left] of Object.entries(a || {})) {
    if (!Object.hasOwn(b || {}, key)) continue;
    const right = b[key];
    if (isRecord(left) && isRecord(right)) {
      const nested = commonTree(left, right);
      if (Object.keys(nested).length) common[key] = nested;
    } else if (equal(left, right)) common[key] = left;
  }
  return common;
}

function removeTree(target, removal) {
  for (const [key, value] of Object.entries(removal)) {
    if (isRecord(value) && isRecord(target[key])) {
      removeTree(target[key], value);
      if (!Object.keys(target[key]).length) delete target[key];
    } else delete target[key];
  }
}

function leafCount(value) {
  if (!isRecord(value)) return 1;
  return Object.values(value).reduce((sum, child) => sum + leafCount(child), 0);
}

// Factor properties shared by consecutive single-zoom rules into one wider
// rule, leaving zoom-specific properties on their original zoom. Rules must
// be adjacent declarations so this cannot reorder an overlapping override.
function factorAdjacentRules(ranges) {
  for (let index = 0; index < ranges.length - 1;) {
    const first = ranges[index], second = ranges[index + 1];
    if (
      first.minZoom !== first.maxZoom ||
      second.minZoom !== second.maxZoom ||
      first.maxZoom + 1 !== second.minZoom
    ) {
      index++;
      continue;
    }
    const common = commonTree(first.style, second.style);
    if (!Object.keys(common).length) {
      index++;
      continue;
    }
    removeTree(first.style, common);
    removeTree(second.style, common);
    const shared = { minZoom: first.minZoom, maxZoom: second.maxZoom, style: common };
    if (!Object.keys(first.style).length) ranges.splice(index, 1);
    else index++;
    ranges.splice(index, 0, shared);
    index++;
    if (!Object.keys(second.style).length) ranges.splice(index, 1);
    // Recheck the new shared interval against the following interval only
    // when it remains a one-zoom range (normally the loop moves forward).
  }
  normalizeStyleZoomRanges(ranges);
  return ranges;
}

export function compactStylePreset(preset) {
  const output = structuredClone(preset);
  const styles = output.styles || {};
  for (const [id, ranges] of Object.entries(output.display?.styleRanges || {})) {
    if (!Array.isArray(ranges)) continue;
    compactRangeAppearance(styles[id] || {}, ranges);
    normalizeStyleZoomRanges(ranges);
    factorAdjacentRules(ranges);
  }
  return output;
}

export function readPreset(file) {
  return JSON.parse(fs.readFileSync(path.join(root, 'assets/style-presets', file), 'utf8'));
}

export function writePreset(file, preset) {
  fs.writeFileSync(path.join(root, 'assets/style-presets', file), `${JSON.stringify(preset, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const write = process.argv.includes('--write');
  for (const file of presetFiles) {
    const before = readPreset(file), after = compactStylePreset(before);
    const beforeLeaves = Object.values(before.display?.styleRanges || {}).flat().reduce((sum, range) => sum + leafCount(range.style || {}), 0);
    const afterLeaves = Object.values(after.display?.styleRanges || {}).flat().reduce((sum, range) => sum + leafCount(range.style || {}), 0);
    if (write) writePreset(file, after);
    console.log(`${file}: ${beforeLeaves} -> ${afterLeaves} range properties; ${write ? 'written' : 'preview only'}`);
  }
}
