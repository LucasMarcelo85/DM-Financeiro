import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeStockQuantityInput } from './format.js';

test('removes leading zeros from stock quantities as they are entered', () => {
  assert.equal(normalizeStockQuantityInput('05'), '5');
  assert.equal(normalizeStockQuantityInput('0005'), '5');
});

test('preserves zero and empty input, and leaves invalid quantities for validation', () => {
  assert.equal(normalizeStockQuantityInput('0'), '0');
  assert.equal(normalizeStockQuantityInput('000'), '0');
  assert.equal(normalizeStockQuantityInput(''), '');
  assert.equal(normalizeStockQuantityInput('-5'), '-5');
  assert.equal(normalizeStockQuantityInput('1.5'), '1.5');
  assert.equal(normalizeStockQuantityInput('10000000'), '10000000');
});
