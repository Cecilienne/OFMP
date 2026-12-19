import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, category } from '../../src/editor/model/model.js';
import { labelLayout } from '../../src/editor/render/tiles.js';
import { builtInStylePreset, applyStyleBundle } from '../../src/editor/model/style-io.js';
import { resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
const input = JSON.parse(fs.readFileSync('.desktop-test/export-labels-2026-10-29/missing-label-audit.json')),
  rows = [];
for (const preset of ['osm', 'gray', 'dark'])
  for (const record of input.checked) {
    const p = createProject();
    applyStyleBundle(p, builtInStylePreset(p, preset));
    const c = category(record.id),
      // Alternate palettes intentionally start every building at z16.
      z = preset !== 'osm' && c.group === '建筑' ? Math.max(16, record.start) : record.start,
      scale = 2 ** z / 156543.033928,
      coords =
        c.geometry === 'point'
          ? [{ x: 500 / scale, y: 400 / scale }]
          : c.geometry === 'line'
            ? [
                { x: 10 / scale, y: 400 / scale },
                { x: 1200 / scale, y: 400 / scale },
              ]
            : [
                { x: 10 / scale, y: 10 / scale },
                { x: 1100 / scale, y: 10 / scale },
                { x: 1100 / scale, y: 800 / scale },
                { x: 10 / scale, y: 800 / scale },
              ];
    p.extent = { width: 1300 / scale, height: 900 / scale };
    const f = addFeature(p, c.id, coords, {
        name: '名称测试',
        extensions: { smartRoad: { enabled: false } },
      }),
      style = resolvedTextStyle(p, f, z),
      marks = labelLayout(p, [f], scale);
    rows.push({
      ...record,
      testedZoom:z,
      preset,
      visible: marks.some((m) => m.id === f.id),
      actual: style,
      marks: marks.length,
    });
  }
const failures = rows.filter((r) => !r.visible);
fs.writeFileSync(
  '.desktop-test/export-labels-2026-10-29/label-pipeline-audit.json',
  JSON.stringify({ tested: rows.length, failures, rows }, null, 2),
);
console.log(
  JSON.stringify({
    tested: rows.length,
    failures: failures.map((r) => ({ id: r.id, preset: r.preset, z: r.start, actual: r.actual })),
  }),
);
