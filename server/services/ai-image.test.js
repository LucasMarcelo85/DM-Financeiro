import assert from 'node:assert/strict';
import test from 'node:test';
import { requestMarketingImage } from './ai-image.js';

const imageResponse = () => new Response(JSON.stringify({
  data: [{ b64_json: Buffer.from('generated-image').toString('base64') }],
  usage: { input_tokens: 10, output_tokens: 20 },
}), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
});

test('sends a JPEG reference to the image edits endpoint', async (t) => {
  const originalFetch = globalThis.fetch;
  let requestUrl;
  let requestBody;
  globalThis.fetch = async (url, options) => {
    requestUrl = String(url);
    requestBody = JSON.parse(options.body);
    return imageResponse();
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const source = Buffer.from('reference-image');
  const result = await requestMarketingImage({
    prompt: 'A clean product edit.',
    source,
    mimeType: 'image/jpeg',
    userId: 7,
    storeId: 12,
  });

  assert.equal(requestUrl, 'https://api.openai.com/v1/images/edits');
  assert.equal(requestBody.images[0].image_url, `data:image/jpeg;base64,${source.toString('base64')}`);
  assert.equal(requestBody.output_format, 'jpeg');
  assert.equal(requestBody.n, 1);
  assert.equal(result.image.toString(), 'generated-image');
});

test('encodes Prisma Uint8Array image bytes as valid base64', async (t) => {
  const originalFetch = globalThis.fetch;
  let requestBody;
  globalThis.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return imageResponse();
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const source = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  await requestMarketingImage({
    prompt: 'A clean product edit.',
    source,
    mimeType: 'image/jpeg',
    userId: 7,
    storeId: 12,
  });

  assert.equal(requestBody.images[0].image_url, 'data:image/jpeg;base64,/9j/2Q==');
});

test('retries once without an optional parameter rejected by the image provider', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const requestBodies = [];
  globalThis.fetch = async (_url, options) => {
    requestBodies.push(JSON.parse(options.body));
    if (requestBodies.length === 1) {
      return new Response(JSON.stringify({
        error: { code: 'invalid_value', param: 'size', message: 'Unsupported size value.' },
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req_test' },
      });
    }
    return imageResponse();
  };
  console.warn = () => {};
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  });

  const result = await requestMarketingImage({
    prompt: 'A square promotional image.',
    userId: 7,
    storeId: null,
  });

  assert.equal(requestBodies.length, 2);
  assert.equal(requestBodies[0].size, '1024x1024');
  assert.equal(Object.hasOwn(requestBodies[1], 'size'), false);
  assert.equal(result.image.toString(), 'generated-image');
});

test('shows the provider field and safe detail when a value cannot be retried', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: { code: 'invalid_value', param: 'model', message: 'Model value is not accepted.' },
  }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  });
  console.warn = () => {};
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  });

  await assert.rejects(requestMarketingImage({
    prompt: 'A square promotional image.',
    userId: 7,
    storeId: null,
  }), (error) => {
    assert.match(error.message, /campo model/i);
    assert.match(error.message, /Model value is not accepted/);
    return true;
  });
});
