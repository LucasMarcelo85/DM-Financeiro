import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_AGENT_PROMPT_MAX_LENGTH, buildAgentPrompt } from './ai-agent-prompt.js';

test('allows longer prompts and avoids default escalation for ordinary questions', () => {
  const prompt = buildAgentPrompt({ name: 'Lia', setup: { companyName: 'Loja Exemplo' } });

  assert.equal(AI_AGENT_PROMPT_MAX_LENGTH, 50000);
  assert.match(prompt, /Não encaminhe uma pergunta comum/);
  assert.match(prompt, /Nunca use o encaminhamento como resposta padrão/);
});

test('includes mixed product-business service details without inventing its address', () => {
  const prompt = buildAgentPrompt({
    name: 'Lia',
    setup: {
      businessType: 'products',
      companyName: 'Loja Exemplo',
      serviceName: 'Instalação',
      serviceDescription: 'Instalação de equipamentos vendidos pela loja.',
      serviceLocation: 'office',
    },
  });

  assert.match(prompt, /Nome: Instalação/);
  assert.match(prompt, /Descrição: Instalação de equipamentos vendidos pela loja\./);
  assert.match(prompt, /endereço ainda não cadastrado; não invente/);
});
