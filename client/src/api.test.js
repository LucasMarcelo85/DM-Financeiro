import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const originalWindow = globalThis.window;
const originalCustomEvent = globalThis.CustomEvent;
const networkEvents = [];
globalThis.window = { dispatchEvent: (event) => networkEvents.push(event) };
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) {
    this.type = type;
    this.detail = init.detail;
  }
};

const { getNetworkActivityCount, withNetworkActivity } = await import('./api.js');

after(() => {
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
  if (originalCustomEvent === undefined) delete globalThis.CustomEvent;
  else globalThis.CustomEvent = originalCustomEvent;
});

test('network activity tracks concurrent work until the final request completes', async () => {
  let finishFirst;
  const first = withNetworkActivity(() => new Promise((resolve) => { finishFirst = resolve; }));
  assert.equal(getNetworkActivityCount(), 1);

  await withNetworkActivity(async () => {});
  assert.equal(getNetworkActivityCount(), 1);

  finishFirst();
  await first;
  assert.equal(getNetworkActivityCount(), 0);
  assert.deepEqual(networkEvents.map(({ detail }) => detail.count), [1, 2, 1, 0]);
});

test('network activity is cleared when an operation fails', async () => {
  await assert.rejects(withNetworkActivity(async () => { throw new Error('request failed'); }), /request failed/);
  assert.equal(getNetworkActivityCount(), 0);
});
