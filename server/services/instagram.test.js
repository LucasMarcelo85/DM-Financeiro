import test from 'node:test';
import assert from 'node:assert/strict';
import { encrypt } from '../utils/secret.js';
import { exchangeLongLivedToken, parseInstagramWebhook, publishInstagramContent } from './instagram.js';

test('exchanges short-lived Instagram tokens through the documented unversioned endpoint', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl;
  let requestMethod;
  globalThis.fetch = async (url, options) => {
    requestUrl = new URL(url);
    requestMethod = options.method;
    return Response.json({ access_token: 'long-lived-token', expires_in: 3600 });
  };
  try {
    const result = await exchangeLongLivedToken('short-lived-token');
    assert.equal(requestUrl.pathname, '/access_token');
    assert.equal(requestMethod, 'GET');
    assert.equal(requestUrl.searchParams.get('grant_type'), 'ig_exchange_token');
    assert.equal(requestUrl.searchParams.get('access_token'), 'short-lived-token');
    assert.equal(result.access_token, 'long-lived-token');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('logs only safe request metadata when long-lived token exchange is rejected', async () => {
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  let log = '';
  globalThis.fetch = async () => Response.json({
    error: {
      type: 'IGApiException',
      code: 100,
      message: 'Unsupported request - method type: get',
    },
  }, { status: 400 });
  console.error = (message) => { log = message; };
  try {
    await assert.rejects(
      exchangeLongLivedToken('short-lived-token-secret'),
      { code: 'INSTAGRAM_LONG_TOKEN_EXCHANGE_FAILED' },
    );
    const details = JSON.parse(log.slice(log.indexOf('{')));
    assert.equal(details.request.method, 'GET');
    assert.equal(details.request.endpoint, 'https://graph.instagram.com/access_token');
    assert.deepEqual(details.request.queryParameters, ['grant_type', 'client_secret', 'access_token']);
    assert.equal(details.request.accessTokenPresent, true);
    assert.deepEqual(details.responseMissingFields, ['access_token']);
    assert.equal(log.includes('short-lived-token-secret'), false);
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});

test('parses Instagram Direct messages with image attachments and public comments', () => {
  const events = parseInstagramWebhook({
    object: 'instagram',
    entry: [{
      id: 'ig-business-1',
      messaging: [{
        sender: { id: 'customer-1', username: 'cliente' },
        recipient: { id: 'ig-business-1' },
        message: {
          mid: 'message-1',
          text: 'Oi, veja esta foto',
          attachments: [{ type: 'image', payload: { url: 'https://cdninstagram.com/photo.jpg', mime_type: 'image/jpeg' } }],
        },
      }],
      changes: [{
        field: 'comments',
        value: { id: 'comment-1', from: { id: 'customer-2', username: 'outra' }, text: 'Quanto custa?', media: { id: 'post-1' } },
      }],
    }],
  });

  assert.equal(events.length, 1);
  assert.equal(events[0].messages[0].userId, 'customer-1');
  assert.equal(events[0].messages[0].username, 'cliente');
  assert.deepEqual(events[0].messages[0].attachments.map(({ kind, mime }) => ({ kind, mime })), [{ kind: 'image', mime: 'image/jpeg' }]);
  assert.deepEqual(events[0].comments[0], {
    id: 'comment-1', userId: 'customer-2', username: 'outra', text: 'Quanto custa?', mediaId: 'post-1',
  });
});

test('ignores non-Instagram webhook payloads', () => {
  assert.deepEqual(parseInstagramWebhook({ object: 'whatsapp_business_account', entry: [] }), []);
});

test('creates and publishes an Instagram image post with its metadata', async (context) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  context.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input);
    requests.push({ url, options });
    if (url.pathname.endsWith('/media') && options.method === 'POST') {
      return Response.json({ id: 'container-1' });
    }
    if (url.pathname.endsWith('/container-1')) return Response.json({ status_code: 'FINISHED' });
    if (url.pathname.endsWith('/media_publish')) return Response.json({ id: 'media-1' });
    if (url.pathname.endsWith('/media-1')) return Response.json({ permalink: 'https://www.instagram.com/p/example/' });
    throw new Error(`Unexpected Instagram request: ${options.method} ${url.pathname}`);
  };

  const result = await publishInstagramContent({
    instagramUserId: 'business-1',
    accessToken: encrypt('test-access-token'),
    permissions: ['instagram_business_content_publish'],
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  }, {
    type: 'image',
    caption: 'Lançamento @dm',
    locationId: '12345',
    altText: 'Produto azul',
    userTags: [{ username: 'dm', x: 0.5, y: 0.5 }],
    isAiGenerated: true,
    media: [{ url: 'https://example.com/image.jpg', mimeType: 'image/jpeg' }],
  });

  assert.deepEqual(result, { id: 'media-1', permalink: 'https://www.instagram.com/p/example/' });
  assert.equal(requests[0].url.pathname.endsWith('/business-1/media'), true);
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    image_url: 'https://example.com/image.jpg',
    caption: 'Lançamento @dm',
    alt_text: 'Produto azul',
    location_id: '12345',
    user_tags: [{ username: 'dm', x: 0.5, y: 0.5 }],
    is_ai_generated: true,
  });
  assert.equal(requests[2].url.pathname.endsWith('/business-1/media_publish'), true);
  assert.deepEqual(JSON.parse(requests[2].options.body), { creation_id: 'container-1' });
});
