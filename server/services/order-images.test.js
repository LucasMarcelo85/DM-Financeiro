import assert from 'node:assert/strict';
import test from 'node:test';
import { preserveOrderImagesForProduct } from './order-images.js';

test('preserves order photos in an independent snapshot before product deletion', async () => {
  const imageData = Buffer.from('image-bytes');
  const product = {
    id: 4,
    userId: 2,
    storeId: null,
    images: [{ id: 10, isPrimary: true, mime: 'image/png', data: imageData, externalUrl: null }],
  };
  const orders = [{
    id: 8,
    items: [
      { productId: 4, imageId: null, photoUrl: '/api/public/product-image/10', name: 'Main image' },
      { productId: 4, imageId: null, photoUrl: '/api/public/product-image/10', name: 'Repeated image' },
      { productId: 4, imageId: null, name: 'Imported without a photo URL' },
      { productId: 9, imageId: null, photoUrl: '/api/public/product-image/99', name: 'Other product' },
    ],
  }];
  const snapshots = [];
  const updates = [];
  const tx = {
    order: {
      findMany: async () => orders,
      update: async ({ where, data }) => updates.push({ id: where.id, items: data.items }),
    },
    orderImageSnapshot: {
      create: async ({ data }) => snapshots.push(data),
    },
  };

  assert.equal(await preserveOrderImagesForProduct(tx, product), 1);
  assert.equal(snapshots.length, 1);
  assert.deepEqual(snapshots[0].data, imageData);
  assert.equal(snapshots[0].mime, 'image/png');
  assert.equal(updates.length, 1);
  const [first, repeated, missing, other] = updates[0].items;
  assert.equal(first.photoUrl, repeated.photoUrl);
  assert.match(first.photoUrl, /^\/api\/public\/order-image\/[a-f0-9-]{36}$/i);
  assert.equal(missing.photoUrl, first.photoUrl);
  assert.equal(other.photoUrl, '/api/public/product-image/99');
});
