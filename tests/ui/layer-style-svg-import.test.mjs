import test from 'node:test';
import assert from 'node:assert/strict';
import { importSvgText, importTexture } from '../../src/editor/ui/layer-style-editor.js';
import { embeddedSvg } from '../../src/editor/render/svg-embed.js';

test('embedded artwork preserves namespaces from the removed SVG root', () => {
  const art = embeddedSvg('<svg xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"><path inkscape:original-d="M0 0" d="M0 0"/></svg>');
  assert.match(art.body, /<g xmlns:inkscape="http:\/\/www\.inkscape\.org\/namespaces\/inkscape">/);
  assert.match(art.body, /inkscape:original-d="M0 0"/);
});

test('large SVG imports and embedded PNG textures have no application size limit', async () => {
  const raw = '<svg><!--' + 'x'.repeat(600000) + '--><path d="M0 0"/></svg>';
  assert.equal((await importSvgText({ name: 'large.svg' }, raw)).svg, raw);
  const png = 'iVBORw0KGgo' + 'A'.repeat(600000) + '=';
  const art = embeddedSvg(`<svg><image href="data:image/png;base64,${png}"/></svg>`, 'large', { inlinePng: true });
  assert.ok(art.body.includes(png));
});

test('layer style SVG import normalizes an SVG file into the selected control', async () => {
  const result = await importSvgText({ name: 'marker.svg' }, '<svg viewBox="0 0 10 10"><circle r="4"/></svg>');
  assert.deepEqual(result, {
    sourceName: 'marker.svg',
    svg: '<svg viewBox="0 0 10 10"><circle r="4"/></svg>',
  });
});

test('PNG textures use embedded pixels and reject external image references', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/1kAAAAASUVORK5CYII=', 'base64');
  const file = { name: 'tile.png', size: png.byteLength, arrayBuffer: async () => new Uint8Array(png).buffer };
  const texture = await importTexture(file);
  assert.equal(texture.width, 1);
  assert.equal(texture.height, 1);
  assert.match(embeddedSvg(texture.svg, 'tile', { inlinePng: true }).body, /href="data:image\/png;base64,/);
  assert.doesNotMatch(embeddedSvg(texture.svg).body, /href=/);
  const external = '<svg><image href="https://example.org/p.png"/><use href="data:image/png;base64,iVBORw0KGgo="/></svg>';
  assert.doesNotMatch(embeddedSvg(external, 'tile', { inlinePng: true }).body, /href=/);
  await assert.rejects(importTexture({ ...file, arrayBuffer: async () => new ArrayBuffer(10) }), /PNG/);
});

test('layer style SVG import accepts a BOM and XML declaration', async () => {
  const result = await importSvgText({ name: 'marker.svg' }, '\ufeff<?xml version="1.0"?><svg viewBox="0 0 10 10"><circle r="4"/></svg>');
  assert.equal(result.sourceName, 'marker.svg');
  assert.match(result.svg, /^<svg[\s>]/i);
});
