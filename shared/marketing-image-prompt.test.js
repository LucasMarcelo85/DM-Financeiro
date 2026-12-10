import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketingImageDirectorPrompt, parseMarketingImagePlan } from './marketing-image-prompt.js';

test('directs the image model to keep multiple color versions consistent', () => {
  const prompt = buildMarketingImageDirectorPrompt(true);
  assert.match(prompt, /uma imagem independente por cor/i);
  assert.match(prompt, /preservar identidade/i);
  assert.match(prompt, /enviada diretamente ao modelo visual/i);
});

test('parses distinct requested image variants and rejects empty plans', () => {
  assert.deepEqual(parseMarketingImagePlan('{"variants":[{"label":"Azul","imagePrompt":"Produto azul"},{"label":"Verde","imagePrompt":"Produto verde"}]}'), [
    { label: 'Azul', imagePrompt: 'Produto azul' },
    { label: 'Verde', imagePrompt: 'Produto verde' },
  ]);
  assert.throws(() => parseMarketingImagePlan('{"variants":[]}'), /de 1 a 5/);
});
