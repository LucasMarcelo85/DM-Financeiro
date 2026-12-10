import assert from 'node:assert/strict';
import test from 'node:test';

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/test';
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = 'store-deletion-test-secret';

const { deleteStoreRecords } = await import('./store-deletion.js');

test('store deletion removes publication media and store-scoped data before deleting the store', async () => {
  const calls = [];
  const tx = new Proxy({}, {
    get(_target, model) {
      return new Proxy({}, {
        get(_delegate, method) {
          return async (args) => {
            calls.push({ model, method, args });
            if (model === 'marketingPublication' && method === 'findMany') return [{ id: 21 }, { id: 22 }];
            return {};
          };
        },
      });
    },
  });
  const store = { id: 7, userId: 3 };

  await deleteStoreRecords(tx, store);

  const mediaDeletion = calls.findIndex(({ model, method }) => model === 'marketingPublicationMedia' && method === 'deleteMany');
  const storeDeletion = calls.findIndex(({ model, method }) => model === 'store' && method === 'delete');
  assert.ok(mediaDeletion >= 0 && mediaDeletion < storeDeletion);
  assert.deepEqual(calls[mediaDeletion].args.where, { publicationId: { in: [21, 22] } });

  for (const model of ['orderCustomerProfile', 'catalogNotificationCursor', 'noAiMarketingSuppression']) {
    const cleanup = calls.find(({ model: calledModel, method }) => calledModel === model && method === 'deleteMany');
    assert.deepEqual(cleanup.args.where, { userId: store.userId, scopeKey: `store:${store.id}` });
  }
});
