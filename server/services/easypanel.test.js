import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../config.js';
import { addDomainToEasypanel, removeDomainFromEasypanel } from './easypanel.js';

test('adds and removes both the root domain and its www alias', async () => {
  const originalFetch = globalThis.fetch;
  const originalConfig = { ...config.easypanel };
  const domains = [{ id: 'root-domain', host: 'shop.example' }];
  const created = [];
  const deleted = [];

  config.easypanel.url = 'https://panel.example';
  config.easypanel.apiKey = 'test-key';
  config.easypanel.projectName = 'test-project';
  config.easypanel.serviceName = 'test-service';

  globalThis.fetch = async (input, options) => {
    const procedure = new URL(input).pathname.split('/').pop();
    if (procedure === 'domains.listDomains') {
      return new Response(JSON.stringify({ result: { data: { json: domains } } }), { status: 200 });
    }

    const body = JSON.parse(options.body).json;
    if (procedure === 'domains.createDomain') {
      domains.push({ id: body.id, host: body.host });
      created.push(body.id);
    } else if (procedure === 'domains.deleteDomain') {
      deleted.push(body.id);
      const index = domains.findIndex((domain) => domain.id === body.id);
      if (index >= 0) domains.splice(index, 1);
    } else {
      throw new Error(`Unexpected EasyPanel procedure: ${procedure}`);
    }
    return new Response(JSON.stringify({ result: { data: { json: null } } }), { status: 200 });
  };

  try {
    await addDomainToEasypanel('shop.example');
    await addDomainToEasypanel('www.shop.example');
    assert.deepEqual(domains.map((domain) => domain.host).sort(), ['shop.example', 'www.shop.example']);

    await removeDomainFromEasypanel('shop.example');
    assert.equal(domains.length, 0);
    assert.deepEqual(deleted.sort(), ['root-domain', ...created].sort());
  } finally {
    globalThis.fetch = originalFetch;
    Object.assign(config.easypanel, originalConfig);
  }
});
