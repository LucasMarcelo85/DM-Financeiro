import test from 'node:test';
import assert from 'node:assert/strict';
import { instanceStoreFilter } from './instance-store-scope.js';

test('filters WhatsApp instances to the selected store, including the main store', () => {
  assert.deepEqual(instanceStoreFilter(null), { storeId: null });
  assert.deepEqual(instanceStoreFilter(42), { storeId: 42 });
});

test('includes the main-store connection only when explicitly requested for a store', () => {
  assert.deepEqual(instanceStoreFilter(42, true), { OR: [{ storeId: null }, { storeId: 42 }] });
  assert.deepEqual(instanceStoreFilter(null, true), { storeId: null });
});
