import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalogProductUrl, buildPublicCatalogUrl } from './ai-catalog-url.js';

test('builds the catalog URL from the system address and store slug', () => {
  assert.equal(buildPublicCatalogUrl('https://app.example/', 'loja-exemplo'), 'https://app.example/loja-exemplo');
});

test('prefers a verified custom domain for the public catalog', () => {
  assert.equal(buildPublicCatalogUrl('https://app.example', 'loja-exemplo', 'loja.example'), 'https://loja.example/');
});

test('adds a product query parameter to the catalog URL', () => {
  assert.equal(buildCatalogProductUrl('https://app.example/loja-exemplo', 42), 'https://app.example/loja-exemplo?produto=42');
});
