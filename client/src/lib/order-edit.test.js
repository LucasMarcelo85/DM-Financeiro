import test from 'node:test';
import assert from 'node:assert/strict';
import { matchOrderVariation, orderVariationLabel } from './order-edit.js';

test('matches GG variation without confusing it with G', () => {
  const variations = [
    { id: 1, label: 'Tamanho: G', size: 'G' },
    { id: 2, label: 'Tamanho: GG', size: 'GG' },
  ];

  assert.equal(matchOrderVariation(variations, { variation: 'Tamanho: GG' }).id, 2);
  assert.equal(matchOrderVariation(variations, { variation: 'Tamanho: GG · Oferta' }).id, 2);
  assert.equal(orderVariationLabel(variations[1]), 'Tamanho: GG');
});

test('prefers the stored variation id when labels overlap', () => {
  const variations = [
    { id: 1, label: 'Tamanho: G' },
    { id: 2, label: 'Tamanho: GG' },
  ];

  assert.equal(matchOrderVariation(variations, { imageId: 2, variation: 'Tamanho: G' }).id, 2);
});
