import test from 'node:test';
import assert from 'node:assert/strict';
import { complete } from './ai.js';

const jsonResponse = (value) => new Response(JSON.stringify(value), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
});

test('sends image input through the current Dm Soluções chat model', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (_url, options) => {
    request = JSON.parse(options.body);
    return jsonResponse({
      choices: [{ message: { content: 'Imagem recebida.' } }],
      usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 0 } },
    });
  };
  try {
    const result = await complete({
      provider: 'openai',
      model: 'gpt-6.1-terra',
      apiKey: 'test-key',
      prompt: 'Atenda o cliente.',
      input: 'O que aparece na imagem?',
      attachments: [{ kind: 'image', mime: 'image/jpeg', base64: Buffer.from('image').toString('base64') }],
    });
    assert.equal(request.model, 'gpt-6.1-terra');
    assert.equal(request.max_completion_tokens, 1200);
    assert.equal(request.messages[0].role, 'developer');
    assert.equal(request.messages[1].content[1].type, 'image_url');
    assert.equal(result.text, 'Imagem recebida.');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('transcribes OGG audio with GPT-Transcribe before creating the reply', async () => {
  const originalFetch = globalThis.fetch;
  let transcriptionModel;
  let transcriptionFile;
  let transcriptionFormat;
  let completion;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/audio/transcriptions')) {
      transcriptionModel = options.body.get('model');
      transcriptionFile = options.body.get('file');
      transcriptionFormat = options.body.get('response_format');
      return jsonResponse({ text: 'Preciso de ajuda.', duration: 12 });
    }
    completion = JSON.parse(options.body);
    return jsonResponse({
      choices: [{ message: { content: 'Claro, posso ajudar.' } }],
      usage: { prompt_tokens: 120, completion_tokens: 8, prompt_tokens_details: { cached_tokens: 0 } },
    });
  };
  try {
    const result = await complete({
      provider: 'openai',
      model: 'gpt-6.1-terra',
      apiKey: 'test-key',
      prompt: 'Atenda o cliente.',
      input: '',
      attachments: [{
        kind: 'audio', mime: 'audio/ogg', name: 'voice.ogg',
        base64: Buffer.from('audio').toString('base64'),
      }],
    });
    assert.equal(transcriptionModel, 'gpt-transcribe');
    assert.equal(transcriptionFile.type, 'audio/ogg');
    assert.equal(transcriptionFile.name, 'voice.ogg');
    assert.equal(transcriptionFormat, null);
    assert.match(completion.messages[1].content, /Preciso de ajuda/);
    assert.equal(result.audioSeconds, 12);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('keeps the text reply when audio transcription fails in the same message batch', async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  let completion;
  const warnings = [];
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/audio/transcriptions')) {
      return Response.json({
        error: { code: 'invalid_value', type: 'invalid_request_error', param: 'file' },
      }, { status: 400, headers: { 'x-request-id': 'req_transcription_test' } });
    }
    completion = JSON.parse(options.body);
    return jsonResponse({
      choices: [{ message: { content: 'O atendimento funciona em horário comercial.' } }],
      usage: { prompt_tokens: 120, completion_tokens: 8, prompt_tokens_details: { cached_tokens: 0 } },
    });
  };
  console.warn = (...args) => warnings.push(args);
  try {
    const result = await complete({
      provider: 'openai',
      model: 'gpt-6.1-terra',
      apiKey: 'test-key',
      prompt: 'Atenda o cliente.',
      input: 'Qual o horário de atendimento?',
      attachments: [{
        kind: 'audio', mime: 'audio/ogg', name: 'voice.ogg',
        base64: Buffer.from('audio').toString('base64'), size: 5,
      }],
      diagnostics: {
        agentId: 9, storeId: 42, conversationId: 1219, channel: 'whatsapp', instanceId: 3,
      },
    });

    assert.match(result.text, /horário comercial/);
    assert.match(completion.messages[1].content, /Qual o horário de atendimento/);
    assert.match(completion.messages[1].content, /áudio que não pôde ser transcrito/);
    const transcriptionWarning = warnings.find(([message]) => String(message).includes('transcrição indisponível'));
    assert.ok(transcriptionWarning);
    assert.equal(JSON.parse(transcriptionWarning[1]).storeId, 42);
    assert.equal(JSON.parse(transcriptionWarning[1]).channel, 'whatsapp');
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});

test('reports a safe diagnosis when the configured provider model is unavailable', async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: { code: 'model_not_found', type: 'invalid_request_error' },
  }), {
    status: 404,
    headers: { 'Content-Type': 'application/json', 'x-request-id': 'req_test' },
  });
  console.warn = () => {};
  try {
    await assert.rejects(complete({
      provider: 'openai',
      model: 'missing-model',
      apiKey: 'test-key',
      prompt: 'Planeje uma imagem.',
      input: 'Uma imagem de teste.',
    }), (error) => {
      assert.equal(error.code, 'AI_MODEL_NOT_AVAILABLE');
      assert.match(error.message, /modelo de IA configurado não está disponível/i);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});

test('reports when an image reference is rejected as an unsupported image format', async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: { code: 'invalid_image_format', type: 'invalid_request_error' },
  }), {
    status: 400,
    headers: { 'Content-Type': 'application/json', 'x-request-id': 'req_image_format' },
  });
  console.warn = () => {};
  try {
    await assert.rejects(complete({
      provider: 'openai',
      model: 'gpt-6.1-terra',
      apiKey: 'test-key',
      prompt: 'Planeje uma imagem.',
      input: 'Edite esta imagem.',
      attachments: [{
        kind: 'image', mime: 'image/jpeg', base64: Buffer.from('not-a-real-jpeg').toString('base64'),
      }],
    }), (error) => {
      assert.equal(error.code, 'AI_REFERENCE_IMAGE_FORMAT');
      assert.match(error.message, /JPEG válido/);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});
