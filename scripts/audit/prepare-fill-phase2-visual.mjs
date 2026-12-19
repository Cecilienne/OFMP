import fs from 'node:fs/promises';
import path from 'node:path';
const rows = JSON.parse(await fs.readFile('.desktop-test/complex-fill-regions/cases.json'));
const chosen = rows.filter((r) =>
  [
    'commercial-new-courtyard-land-all',
    'nanfeng-gap-land-major',
    'commercial-legacy-dense-land-all',
    'haiching-L-land-major',
  ].includes(r.name),
);
for (const row of chosen) {
  row.name += '-phase2';
  row.commit = true;
}
const directory = '.desktop-test/fill-diversity-audit/land-visual';
await fs.mkdir(directory, { recursive: true });
await fs.writeFile(path.join(directory, 'cases.json'), JSON.stringify(chosen, null, 2));
