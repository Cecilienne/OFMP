module.exports = async ({ load, run, input, at, click, shot, check, wait, setNumber, fs, path, until, chord }) => {
  const assert = require('node:assert/strict'),
    root = require('../helpers/project-root.cjs');
  const mapPath = process.env.OFMP_RAILWAY_MAP
    ? path.resolve(process.env.OFMP_RAILWAY_MAP)
    : path.join(root, '.desktop-test/metro-fit-2026-11-04/user-map.ofmp');
  const source = JSON.parse(await fs.readFile(mapPath, 'utf8'));
  const fullMap = process.env.OFMP_RAILWAY_FULL_MAP === '1';
  const features = source.features.filter((f) => ['metro', 'metro_station'].includes(f.category)),
    ids = new Set(features.flatMap((f) => f.nodes)),
    nodes = Object.fromEntries([...ids].map((id) => [id, source.nodes[id]]));
  const lines = features.filter((f) => f.category === 'metro' && f.geometry === 'line');
  for (const [i, f] of lines.entries())
    await check(
      `saved metro ${i} previews applies preserves shared stations and undoes through native input`,
      async () => {
        await load(
          fullMap
            ? `Object.assign(p,JSON.parse((await desktop.openProject(${JSON.stringify(mapPath)})).data));`
            : `p.extent=${JSON.stringify(source.extent)};p.nodes=${JSON.stringify(nodes)};p.features=${JSON.stringify(features)};p.extensions.railwayTool=${JSON.stringify(source.extensions.railwayTool)};`,
        );
        if (fullMap) assert.equal(await run('fixture.features.length'), source.features.length);
        const sampleIndices = [
          3,
          Math.floor(f.nodes.length * 0.25),
          Math.floor(f.nodes.length * 0.5),
          Math.floor(f.nodes.length * 0.75),
        ];
        const pickRoute = async (indices) => {
          for (const index of indices) {
            const a = source.nodes[f.nodes[index]],
              b = source.nodes[f.nodes[index + 1]],
              p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            await input.click(await at(p.x, p.y));
            if (await run(`__ofmpSelectionSummary().selected.includes('${f.id}')`)) return p;
          }
          return null;
        };
        let selectedAt = await pickRoute(sampleIndices);
        if (!selectedAt && fullMap) {
          const anchor = source.nodes[f.nodes[3]];
          await input.wheel(await at(anchor.x, anchor.y), -800);
          await wait(300);
          selectedAt = await pickRoute([3, 7, 12, 18, 24, ...sampleIndices.slice(1)]);
        }
        assert.ok(selectedAt, 'actual map stroke must be selectable');
        const t = performance.now();
        await input.key('h');
        if (!await run("document.getElementById('smoothRealRailway').checked")) await click('#smoothRealRailway');
        await until("!!document.getElementById('smoothDialogApply')&&!document.getElementById('smoothDialogApply').disabled");
        const defaultPreviewMs = performance.now() - t;
        await setNumber('#railwayRadius', 100);
        const adjusted = performance.now();
        await until("!!document.getElementById('smoothDialogApply')&&!document.getElementById('smoothDialogApply').disabled");
        const adjustedPreviewMs = performance.now() - adjusted;
        let overview;
        if (process.env.OFMP_RAILWAY_OVERVIEW_TEST === '1') {
          const status = 'document.getElementById("railwayStatus").textContent';
          const modelCount = async () => (await run(status)).split(' · ').slice(0, 2).reduce((sum, item) => sum + parseInt(item, 10), 0);
          await click('#railwayOverview');
          const detailStarted = performance.now();
          await input.key('Home');
          await until("document.getElementById('railwayOverview').value==='0'&&!document.getElementById('smoothDialogApply').disabled");
          const detail = await modelCount(), detailMs = performance.now() - detailStarted;
          await shot(`metro-${i}-r100-overview-detail`);
          const generalizedStarted = performance.now();
          await input.key('End');
          await until("document.getElementById('railwayOverview').value==='100'&&!document.getElementById('smoothDialogApply').disabled");
          const generalized = await modelCount();
          assert.ok(detail > generalized, `${detail} should have more line and arc pieces than ${generalized}`);
          overview = { detail, generalized, detailMs, generalizedMs: performance.now() - generalizedStarted };
        }
        await shot(`metro-${i}-r100-preview`);
        await input.wheel(await at(selectedAt.x, selectedAt.y), -800);
        await wait(300);
        await shot(`metro-${i}-r100-detail`);
        const applied = performance.now();
        await click('#smoothDialogApply');
        await until(`!!fixture.features.find(f=>f.id==='${f.id}').extensions?.railwayAlignment`);
        const applicationMs = performance.now() - applied;
        const result = await run(`fixture.features.find(f=>f.id==='${f.id}').extensions.railwayAlignment`);
        assert.equal(result.options.minimumRadius, 100);
        assert.ok(result.pieces.filter((p) => p.type === 'arc').length >= (i === 1 ? 2 : 6));
        await run(
          "(async()=>{const{validateProject}=await import('./src/editor/model/model.js');validateProject(fixture)})()",
        );
        const sharedStationNodes = features
          .filter((g) => g.category === 'metro_station')
          .flatMap((g) => g.nodes)
          .filter((id) => f.nodes.slice(1, -1).includes(id));
        assert.ok(
          await run(
            `${JSON.stringify(sharedStationNodes)}.every(id=>fixture.features.find(f=>f.id==='${f.id}').nodes.includes(id))`,
          ),
        );
        await shot(`metro-${i}-r100-applied`);
        const selectedNodes = `__ofmpSelectionSummary().selectedFeatures.find(f=>f.id==='${f.id}')?.nodes`;
        const appliedNodes = await run(selectedNodes);
        await chord('ctrl+z');
        await until(`${selectedNodes}===${f.nodes.length}`);
        assert.ok(await run("!!document.querySelector('#smoothDialog[open] #railwayRadius')"));
        assert.equal(await run('Number(document.getElementById("railwayRadius").value)'), 100);
        await chord('ctrl+shift+z');
        await until(`${selectedNodes}===${appliedNodes}`);
        return {
          defaultPreviewMs,
          adjustedPreviewMs,
          applicationMs,
          sourceNodes: f.nodes.length,
          resultPieces: result.pieces.length,
          overview,
        };
      },
    );
};
