import test from 'node:test';
import assert from 'node:assert/strict';
import { createRasterPDF, createTIFF, exportDimensions, exportFileBase } from "../../src/editor/render/map-export.js";
import { mercatorExportRegion } from '../../src/planet/edit-window.js';
import { geographicCoordinate, planetExtent } from '../../src/planet/coordinates.js';
import { rasterProjection } from '../../src/planet/geotiff.js';

test('exports use the current project filename even when the internal name is still New map', () => {
  assert.equal(exportFileBase({ name: '新地图' }, 'C:\\Maps\\玭城.ofmp'), '玭城');
  assert.equal(exportFileBase({ name: 'New map' }, '/home/maps/City.json'), 'City');
  assert.equal(exportFileBase({ name: 'My city' }), 'My city');
  assert.equal(exportFileBase({ name: 'A:B/C?' }), 'A_B_C_');
  assert.equal(exportFileBase({ name: '' }), 'OFMP');
});
test('exports reject invalid dimensions but oversized valid dimensions only produce a warning', () => {
  assert.deepEqual(exportDimensions(2400, { width: 600, height: 450 }), { width: 2400, height: 1800 });
  for (const n of [0, NaN, -1, Infinity]) assert.throws(() => exportDimensions(n, { width: 600, height: 450 }));
  assert.deepEqual(exportDimensions(100000, { width: 600, height: 450 }), { width: 100000, height: 75000 });
});
test('PDF embeds exact JPEG bytes with correct byte offsets and page aspect', () => {
  const jpeg = Uint8Array.from([255, 216, 0, 128, 255, 217]);
  const bytes = createRasterPDF(jpeg, 1200, 800),
    text = new TextDecoder('latin1').decode(bytes);
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.match(text, /\/Width 1200 \/Height 800/);
  const box = text.match(/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
  assert.ok(Math.abs(Number(box[1]) / Number(box[2]) - 1.5) < 1e-5);
  const xref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.equal(new TextDecoder().decode(bytes.slice(xref, xref + 4)), 'xref');
  const offsets = text
    .slice(xref)
    .split('\n')
    .slice(3, 8)
    .map((line) => Number(line.slice(0, 10)));
  offsets.forEach((offset, i) =>
    assert.equal(new TextDecoder().decode(bytes.slice(offset, offset + 7)), `${i + 1} 0 obj`),
  );
  assert.ok(bytes.some((_, i) => jpeg.every((n, j) => bytes[i + j] === n)));
});
test('TIFF preserves RGB pixels and local canvas dimensions for reimport', async () => {
  const { fromArrayBuffer } = await import('geotiff');
  const bytes = createTIFF(Uint8ClampedArray.from([255, 0, 0, 255, 0, 128, 255, 255]), 2, 1, { width: 20, height: 5 });
  const doc = await fromArrayBuffer(bytes.buffer),
    image = await doc.getImage();
  assert.equal(image.getWidth(), 2);
  assert.equal(image.getHeight(), 1);
  assert.deepEqual([...(await image.readRGB({ interleave: true }))], [255, 0, 0, 0, 128, 255]);
  assert.deepEqual(image.getResolution().slice(0, 2), [10, -5]);
  assert.deepEqual(image.getOrigin(), [0, 5, 0]);
  assert.equal(image.getGeoKeys().GTModelTypeGeoKey, 32767, 'local canvas must not be mislabeled WGS84');
});

test('planet export writes geographic bounds, including a date-line crossing', async () => {
  const { fromArrayBuffer } = await import('geotiff');
  const { projection, box } = mercatorExportRegion({ editorProjection: 'south' }, {
    west: 175, east: -172, south: -25, north: -20,
  });
  const extent = planetExtent(projection);
  assert.ok(Math.abs(geographicCoordinate({ x: box.x + box.w, y: box.y + box.h }, projection).longitude - 188) < 1e-8);
  const bytes = createTIFF(new Uint8Array(24), 3, 2, { width: box.w, height: box.h }, {
    epsg: 3857, west: box.x - extent.width / 2, north: extent.height / 2 - box.y,
  });
  const image = await (await fromArrayBuffer(bytes.buffer)).getImage();
  assert.equal(image.getGeoKeys().ProjectedCSTypeGeoKey, 3857);
  assert.deepEqual(image.getResolution().slice(0, 2), [box.w / 3, -box.h / 2]);
  const corner = rasterProjection({keys: image.getGeoKeys()}).forward(image.getOrigin().slice(0, 2));
  assert.ok(Math.hypot(corner[0] - 175, corner[1] + 20) < 1e-9);
  assert.throws(() => mercatorExportRegion({}, { west: 180, east: -180, south: -5, north: 5 }));
});

test('GeoTIFF stores the custom planet projection rather than claiming an Earth EPSG code', async () => {
  const { fromArrayBuffer } = await import('geotiff');
  const body = { radius: 3400000, flattening: .01, crs: 'EPSG:3395' };
  const { projection, box } = mercatorExportRegion(body, { west: -10, east: 10, south: 25, north: 40 });
  const extent = planetExtent(projection);
  const bytes = createTIFF(new Uint8Array(16), 2, 2, { width: box.w, height: box.h }, {
    ...body, west: box.x - extent.width / 2, north: extent.height / 2 - box.y,
  });
  const image = await (await fromArrayBuffer(bytes.buffer)).getImage(), keys = image.getGeoKeys();
  assert.equal(keys.ProjectedCSTypeGeoKey, 32767);
  assert.equal(keys.GeogSemiMajorAxisGeoKey, body.radius);
  const corner = rasterProjection({ keys }).forward(image.getOrigin().slice(0, 2));
  assert.ok(Math.hypot(corner[0] + 10, corner[1] - 40) < 1e-9);
});
