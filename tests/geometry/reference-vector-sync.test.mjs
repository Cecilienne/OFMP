import test from 'node:test';
import assert from 'node:assert/strict';
import { syncReferenceVectors } from '../../src/editor/import/import-ui.js';
import { updateReferenceImage } from '../../src/editor/render/reference.js';

test('ordinary imported bitmaps avoid scanning the feature collection', () => {
  const project = { get features() { throw Error('unexpected feature scan'); } };
  for (const ref of [{ id: 'a' }, { id: 'b', kind: 'image' }])
    assert.doesNotThrow(() => syncReferenceVectors(project, ref, ref));
});

test('raster drag updates SVG placement without assigning the image source again', () => {
  const attributes = new Map([['href', 'blob:image'], ['x', '4']]);
  const writes = [];
  const image = {
    localName: 'image',
    dataset: { referenceId: 'ref' },
    getAttribute: name => attributes.get(name),
    setAttribute(name, value) {
      writes.push(name);
      attributes.set(name, String(value));
    },
  };
  const reference = { id: 'ref', x: 16, y: 4, width: 100, height: 50, opacity: 1 };
  assert.equal(updateReferenceImage(image, reference, 'blob:image'), true);
  assert.equal(attributes.get('x'), '16');
  assert.ok(!writes.includes('href'));
  assert.equal(updateReferenceImage(image, reference, 'blob:other'), false);
  assert.equal(updateReferenceImage(image, { ...reference, crop: {} }, 'blob:image'), false);
});
