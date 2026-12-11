import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateProductStockValueCents } from './product-stock-value.js';

test('values all variation stock using the lowest registered base price', () => {
  const product = {
    stockEnabled: true,
    priceCents: 9000,
    stockQuantity: 7,
    images: [
      { id: 1, priceCents: 5000, stockQuantity: 3 },
      { id: 2, priceCents: 3000, stockQuantity: 2 },
      { id: 3, priceCents: null, stockQuantity: 1 },
    ],
    stockLevels: [],
  };

  assert.equal(calculateProductStockValueCents(product), 18000);
});

test('uses active flow stock quantities and the base price when no variations exist', () => {
  const product = {
    stockEnabled: true,
    priceCents: 2500,
    stockQuantity: 99,
    images: [],
    stockLevels: [
      { variantKey: 'product', quantity: 2, isActive: true },
      { variantKey: 'product', quantity: 5, isActive: false },
    ],
  };

  assert.equal(calculateProductStockValueCents(product), 5000);
  assert.equal(calculateProductStockValueCents({ ...product, stockEnabled: false }), 0);
});
