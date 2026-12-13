import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_AGENT_PROMPT_MAX_LENGTH, buildAgentPrompt, buildConversionGuidance } from './ai-agent-prompt.js';

test('allows longer prompts and avoids default escalation for ordinary questions', () => {
  const prompt = buildAgentPrompt({ name: 'Lia', setup: { companyName: 'Loja Exemplo' } });

  assert.equal(AI_AGENT_PROMPT_MAX_LENGTH, 50000);
  assert.match(prompt, /Não encaminhe uma pergunta comum/);
  assert.match(prompt, /Nunca use o encaminhamento como resposta padrão/);
});

test('keeps service details out of product-agent instructions', () => {
  const prompt = buildAgentPrompt({
    name: 'Lia',
    setup: {
      businessType: 'products',
      companyName: 'Loja Exemplo',
      serviceName: 'Instalação',
      serviceDescription: 'Instalação de equipamentos vendidos pela loja.',
    },
  });

  assert.doesNotMatch(prompt, /SERVIÇO CADASTRADO/);
  assert.doesNotMatch(prompt, /Instalação de equipamentos/);
});

test('uses the separate service base for service-agent instructions', () => {
  const prompt = buildAgentPrompt({
    name: 'Lia',
    setup: {
      businessType: 'services',
      serviceName: 'Consulta de avaliação',
      serviceDescription: 'Avaliação inicial individual.',
      storeHours: { enabled: true, days: [1, 2, 3], start: '08:00', end: '17:00' },
    },
  });

  assert.match(prompt, /Use a base própria do agente/);
  assert.match(prompt, /Nome: Consulta de avaliação/);
  assert.match(prompt, /Descrição: Avaliação inicial individual\./);
});

test('keeps product sales active through ordinary payment questions', () => {
  const guidance = buildConversionGuidance('products');

  assert.match(guidance, /cartão, Pix ou outra forma de pagamento/);
  assert.match(guidance, /checkout online InfinitePay/);
  assert.match(guidance, /preserve o pedido e a preferência/);
  assert.match(guidance, /Nunca chame atendimento humano.*somente por uma dúvida comum/s);
  assert.match(guidance, /mantenha o atendimento ativo/);
});

test('offers an active catalog early without diverting an existing purchase', () => {
  const productGuidance = buildConversionGuidance('products');
  const serviceGuidance = buildConversionGuidance('services');

  assert.match(productGuidance, /Catálogo público ativo/);
  assert.match(productGuidance, /nas primeiras trocas/);
  assert.match(productGuidance, /Faça isso uma única vez/);
  assert.match(productGuidance, /não desvie para a apresentação geral do catálogo/);
  assert.match(productGuidance, /função de pagamento do pedido existente/);
  assert.doesNotMatch(serviceGuidance, /Catálogo público ativo/);
});
