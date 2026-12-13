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

const { api, getNetworkActivityCount, withNetworkActivity } = await import('./api.js');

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

test('adds the selected store to WhatsApp connection requests', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalSessionStorage = globalThis.sessionStorage;
  let requestUrl;
  globalThis.window = { ...originalWindow, location: { pathname: '/ia' } };
  globalThis.localStorage = { getItem: () => '42' };
  globalThis.sessionStorage = { getItem: () => null };
  globalThis.fetch = async (url) => {
    requestUrl = url;
    return { ok: true, json: async () => ({}) };
  };
  try {
    await api.get('/instances');
    assert.equal(requestUrl, '/api/instances?store=42');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (originalLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalLocalStorage;
    if (originalSessionStorage === undefined) delete globalThis.sessionStorage;
    else globalThis.sessionStorage = originalSessionStorage;
  }
});
