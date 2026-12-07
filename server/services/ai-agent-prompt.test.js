import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAgentPrompt } from '../../shared/ai-agent-prompt.js';

test('buildAgentPrompt applies the selected business type, data access, hours and human support', () => {
  const prompt = buildAgentPrompt({
    name: 'Lia',
    setup: { companyName: 'Loja Exemplo', businessType: 'products', humanPhone: '5585999999999' },
    dataAccess: { orders: true, products: true, billing: false },
    schedule: { enabled: true, days: [1, 3], start: '08:00', end: '17:00' },
    channels: ['WhatsApp'],
  });
  assert.match(prompt, /Lia/);
  assert.match(prompt, /Loja Exemplo/);
  assert.match(prompt, /pedidos, itens e status de pagamento/);
  assert.match(prompt, /segunda-feira, quarta-feira das 08:00 às 17:00/);
  assert.match(prompt, /5585999999999/);
  assert.match(prompt, /A chave Pix cadastrada acima é um dado de pagamento autorizado/);
  assert.match(prompt, /total registrado, sem criar uma cobrança separada/);
  assert.doesNotMatch(prompt, /cobranças e pagamentos confirmados/);
});

test('buildAgentPrompt gives service agents the saved calendar link without product permissions', () => {
  const prompt = buildAgentPrompt({
    name: 'Nina',
    setup: { companyName: 'Clínica Exemplo', businessType: 'services', calendarUrl: 'https://example.test/agenda' },
    dataAccess: { orders: true, products: true, billing: true },
  });
  assert.match(prompt, /https:\/\/example\.test\/agenda/);
  assert.match(prompt, /Não confirme uma reserva/);
  assert.doesNotMatch(prompt, /produtos ativos, preços e estoque/);
});

test('buildAgentPrompt limits product data and uses one Pix key even with legacy setup fields', () => {
  const prompt = buildAgentPrompt({
    name: 'Lia',
    setup: {
      companyName: 'Loja Exemplo',
      businessType: 'products',
      pixForwardKey: 'pix-atual',
      registeredPixKey: 'pix-antiga',
    },
    dataAccess: { orders: true, products: true, billing: true },
  });
  assert.match(prompt, /pix-atual/);
  assert.doesNotMatch(prompt, /pix-antiga/);
  assert.doesNotMatch(prompt, /cobranças e pagamentos confirmados/);
});
