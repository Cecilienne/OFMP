const { app } = require('electron');

app.whenReady().then(async () => {
  const { webcrypto } = require('node:crypto');
  globalThis.crypto ??= webcrypto;
  const { createProject, addFeature } = await import("../../src/editor/model/model.js");
  const { setWholeStructure } = await import("../../src/editor/geometry/structures.js");
  const { drawing } = await import("../../src/editor/render/render.js");
  const { VectorTileCache } = await import("../../src/editor/render/tiles.js");

  const project = createProject();
  project.extent = { width: 620, height: 620 };
  project.extensions.display = { ...project.extensions.display, lodEnabled: false, bridgeMinZoom: 0 };
  for (let index = 0; index < 60; index++) {
    const horizontal = addFeature(project, 'street', [
        { x: 0, y: 10 + index * 10 },
        { x: 610, y: 10 + index * 10 },
      ]),
      vertical = addFeature(project, 'service', [
        { x: 10 + index * 10, y: 0 },
        { x: 10 + index * 10, y: 610 },
      ]);
    horizontal.properties.oneway = '';
    vertical.properties.oneway = '';
    setWholeStructure(horizontal, 'bridge');
    setWholeStructure(vertical, 'bridge');
  }

  const cache = new VectorTileCache();
  const viewport = { x: 0, y: 0, w: 620, h: 620 };
  const measure = (revision, renderCache = cache) => {
    const heap = process.memoryUsage().heapUsed;
    const started = performance.now();
    const svg = drawing(project, {
      scale: 1,
      layoutScale: 1,
      labels: false,
      viewport,
      cache: renderCache,
      revision,
    });
    return {
      elapsedMs: +(performance.now() - started).toFixed(2),
      heapMB: +((process.memoryUsage().heapUsed - heap) / 1024 / 1024).toFixed(2),
      svgKB: +(Buffer.byteLength(svg) / 1024).toFixed(2),
      masks: (svg.match(/<mask|<clipPath|structured-edge-|data-structure-overlays=/g) || []).length,
    };
  };
  const result = {
    roads: 120,
    geometricCrossings: 3600,
    cold: measure(1),
    cached: measure(1),
    afterEdit: measure(2),
  };
  for (const feature of project.features) feature.properties.oneway = 'no';
  const arrowCache = new VectorTileCache();
  result.withArrows = measure(3, arrowCache);
  console.log('HEIGHT_LAYER_DESKTOP_PERF ' + JSON.stringify(result));
  if (result.cold.masks || result.cached.masks || result.afterEdit.masks || result.withArrows.masks)
    process.exitCode = 1;
  await app.quit();
});
