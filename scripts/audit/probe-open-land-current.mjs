import fs from 'node:fs';
import { openLandSite } from '../../src/editor/fill/open-land-site.js';
import { frontageRoom } from '../../src/editor/fill/frontage-room.js';
import { points, contains } from '../../src/editor/fill/geometry.js';
const base = '.desktop-test/fill-robustness-2026-10-30';
const d = JSON.parse(fs.readFileSync(`${base}/${process.argv[2] || 'jinque-all-before'}.json`));
const stages = [];
const start = performance.now();
const hook = (stage, detail) => {
  stages.push({ stage, ...detail });
  console.log(stage, JSON.stringify(detail));
};
const options = {
  ...d.context,
  coverage: d.coverage,
  extent: d.extent,
  onStage: hook,
};
const after = process.argv.includes('--frontage')
  ? frontageRoom(
      points(d.free).find((r) => contains(r, d.point)),
      d.point,
      options,
    )
  : openLandSite(d.free, d.point, options);
fs.writeFileSync(`${base}/jinque-open-probe.json`, JSON.stringify({ ...d, after, stages }));
console.log({
  ms: performance.now() - start,
  nodes: after?.map((r) => r.length),
});
