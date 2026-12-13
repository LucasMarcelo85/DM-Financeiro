import test from 'node:test';
import assert from 'node:assert/strict';
import { aiInstanceStoreScope } from './ai-store-scope.js';

test('limits AI WhatsApp connections to the selected store', () => {
  assert.deepEqual(aiInstanceStoreScope({ query: { store: '42' } }), { storeId: 42 });
  assert.deepEqual(aiInstanceStoreScope({ forcedStore: 42, query: { store: '7' } }), { storeId: 42 });
  assert.deepEqual(aiInstanceStoreScope({ query: { store: 'main' } }), { storeId: null });
  assert.deepEqual(aiInstanceStoreScope({ query: {} }), { storeId: null });
});
