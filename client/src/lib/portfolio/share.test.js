import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogProductUrl } from './share.js';

test('creates a product link that preserves the page and removes cart parameters', () => {
  const url = catalogProductUrl('https://loja.example/catalogo?u=loja&p=principal&carrinho=1', 42);
  const parsed = new URL(url);

  assert.equal(parsed.pathname, '/catalogo');
  assert.equal(parsed.searchParams.get('u'), 'loja');
  assert.equal(parsed.searchParams.get('p'), 'principal');
  assert.equal(parsed.searchParams.get('produto'), '42');
  assert.equal(parsed.searchParams.has('carrinho'), false);
});
