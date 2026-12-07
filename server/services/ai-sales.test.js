import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateCartSubtotalCents, isExplicitOrderConfirmation } from './ai-sales.js';

test('calculateCartSubtotalCents applies quantity tiers using all cart items', () => {
  const products = [
    {
      id: 1,
      priceCents: 1000,
      images: [{ id: 10, isPrimary: true, priceCents: null }],
      priceOptions: [{ scope: 'cart_quantity', minQuantity: 2, priceCents: 800 }],
    },
    {
      id: 2,
      priceCents: 500,
      images: [{ id: 20, isPrimary: true, priceCents: null }],
      priceOptions: [],
    },
  ];
  assert.equal(calculateCartSubtotalCents(products, [
    { productId: 1, imageId: null, qty: 1 },
    { productId: 2, imageId: null, qty: 1 },
  ]), 1300);
});

test('calculateCartSubtotalCents requires a selected product variation', () => {
  const products = [{
    id: 1,
    priceCents: 1000,
    images: [
      { id: 10, isPrimary: true, priceCents: null },
      { id: 11, isPrimary: false, priceCents: 1200 },
    ],
    priceOptions: [],
  }];
  assert.throws(
    () => calculateCartSubtotalCents(products, [{ productId: 1, imageId: null, qty: 1 }]),
    /Escolha uma variação/,
  );
  assert.equal(calculateCartSubtotalCents(products, [{ productId: 1, imageId: 11, qty: 1 }]), 1200);
});

test('isExplicitOrderConfirmation requires a prior total request and a clear positive answer', () => {
  const request = 'O total do pedido ficou em R$ 15,00. Confirma para eu finalizar?';
  assert.equal(isExplicitOrderConfirmation('Sim', request), true);
  assert.equal(isExplicitOrderConfirmation('Sim, pode finalizar', request), true);
  assert.equal(isExplicitOrderConfirmation('Não, cancele', request), false);
  assert.equal(isExplicitOrderConfirmation('Sim', 'Posso ajudar em algo mais?'), false);
  assert.equal(isExplicitOrderConfirmation('Acho que sim', request), false);
});
