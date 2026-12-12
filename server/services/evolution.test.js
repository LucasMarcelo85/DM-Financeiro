import test from 'node:test';
import assert from 'node:assert/strict';

process.env.EVOLUTION_API_URL = 'https://evolution.example';
process.env.EVOLUTION_API_KEY = 'test-api-key';

const { createInstance, setWebhook, WEBHOOK_EVENTS } = await import('./evolution.js');

test('configures Evolution webhooks with the API v2 field names', async (context) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  context.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input, options) => {
    requests.push({ url: new URL(input), options });
    return Response.json({ ok: true });
  };

  await setWebhook('test-instance', 'https://app.example/api/webhooks/evolution/test');
  await createInstance('audit-instance', { webhookUrl: 'https://app.example/api/webhooks/evolution/audit' });

  const configured = JSON.parse(requests[0].options.body).webhook;
  const created = JSON.parse(requests[1].options.body).webhook;
  for (const webhook of [configured, created]) {
    assert.equal(webhook.enabled, true);
    assert.equal(webhook.webhookByEvents, false);
    assert.equal(webhook.webhookBase64, true);
    assert.deepEqual(webhook.events, WEBHOOK_EVENTS);
    assert.equal(Object.hasOwn(webhook, 'byEvents'), false);
    assert.equal(Object.hasOwn(webhook, 'base64'), false);
  }
});
