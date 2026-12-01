import test from 'node:test';
import assert from 'node:assert/strict';
import { changeOrderStock } from './order-stock.js';

test('cancellation restores what remains and ignores removed products or variations', async () => {
  let stockUpdates = 0;
  const tx = {
    product: {
      findMany: async () => [{ id: 2, name: 'Camiseta', stockEnabled: true, images: [] }],
    },
    stockFlow: {
      findFirst: async () => ({ id: 9 }),
    },
    stockLevel: {
      updateMany: async () => { stockUpdates += 1; return { count: 1 }; },
      findUnique: async () => ({ quantity: 1 }),
    },
  };

  await changeOrderStock(tx, {
    userId: 1,
    storeId: null,
    stockFlowId: 9,
    items: [
      { productId: 1, imageId: null, qty: 1, stockTracked: true },
      { productId: 2, imageId: 20, variation: 'Azul', qty: 1, stockTracked: true },
    ],
  }, 'restore');

  assert.equal(stockUpdates, 0);
});
