import test from 'node:test';
import assert from 'node:assert/strict';
import { changeOrderStock, hasDeductedOrderStock } from './order-stock.js';

test('recognizes stock deductions in current and legacy orders but not imported history', () => {
  assert.equal(hasDeductedOrderStock({ stockReserved: true }), true);
  assert.equal(hasDeductedOrderStock({ items: [{ productId: 1, stockTracked: true }] }), true);
  assert.equal(hasDeductedOrderStock({ historyImported: true, items: [{ productId: 1, stockTracked: true }] }), false);
  assert.equal(hasDeductedOrderStock({ items: [{ productId: 1, stockTracked: false }] }), false);
});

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

test('cancellation restores available stock and skips missing stock levels', async () => {
  const restoredProducts = [];
  const tx = {
    product: {
      findMany: async () => [
        { id: 1, name: 'Produto removido do fluxo', stockEnabled: true, images: [] },
        { id: 2, name: 'Produto disponível', stockEnabled: true, images: [] },
      ],
    },
    stockFlow: { findFirst: async () => ({ id: 9, isDefault: false }) },
    stockLevel: {
      updateMany: async ({ where }) => {
        if (where.productId === 1) return { count: 0 };
        restoredProducts.push(where.productId);
        return { count: 1 };
      },
      findUnique: async () => ({ quantity: 5 }),
    },
  };

  await changeOrderStock(tx, {
    userId: 1,
    storeId: null,
    stockFlowId: 9,
    items: [
      { productId: 1, qty: 1, stockTracked: true },
      { productId: 2, qty: 2, stockTracked: true },
    ],
  }, 'restore');

  assert.deepEqual(restoredProducts, [2]);
});

test('missing stock still rejects a new reservation', async () => {
  const tx = {
    product: { findMany: async () => [{ id: 1, name: 'Produto', stockEnabled: true, images: [] }] },
    stockFlow: { findFirst: async () => ({ id: 9, isDefault: false }) },
    stockLevel: { updateMany: async () => ({ count: 0 }) },
  };

  await assert.rejects(() => changeOrderStock(tx, {
    userId: 1,
    storeId: null,
    stockFlowId: 9,
    items: [{ productId: 1, qty: 1, stockTracked: true }],
  }, 'reserve'), /Estoque insuficiente/);
});
