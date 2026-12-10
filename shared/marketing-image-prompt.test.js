import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketingImageDirectorPrompt, parseMarketingImagePlan } from './marketing-image-prompt.js';

test('directs the image model to create exactly one requested image', () => {
  const prompt = buildMarketingImageDirectorPrompt(true);
  assert.match(prompt, /uma única imagem final por pedido/i);
  assert.match(prompt, /priorize a primeira opção ou cor/i);
  assert.match(prompt, /preservar identidade/i);
  assert.match(prompt, /enviada diretamente ao modelo visual/i);
});

test('keeps only the first image when the planner returns multiple variants', () => {
  assert.deepEqual(parseMarketingImagePlan('{"variants":[{"label":"Azul","imagePrompt":"Produto azul"},{"label":"Verde","imagePrompt":"Produto verde"}]}'), [
    { label: 'Azul', imagePrompt: 'Produto azul' },
  ]);
  assert.throws(() => parseMarketingImagePlan('{"variants":[]}'), /ao menos uma imagem/);
});
