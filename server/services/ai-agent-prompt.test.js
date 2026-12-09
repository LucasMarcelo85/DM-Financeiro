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
  assert.match(prompt, /Nunca revele dados internos da conta ou informações de pagamento que não estejam autorizadas/);
  assert.match(prompt, /total registrado, sem criar uma cobrança separada/);
  assert.match(prompt, /concluir a compra/);
  assert.match(prompt, /nunca afirme ser uma pessoa/i);
  assert.match(prompt, /Responda uma vez ao conjunto de mensagens enviadas em sequência/);
  assert.doesNotMatch(prompt, /cobranças e pagamentos confirmados/);
});

test('buildAgentPrompt gives service agents internal calendar instructions and the office address', () => {
  const prompt = buildAgentPrompt({
    name: 'Nina',
    setup: {
      companyName: 'Clínica Exemplo', businessType: 'services', serviceLocation: 'office',
      storeAddress: 'Rua Exemplo, 123', storeHours: { enabled: true, days: [1, 2], start: '08:00', end: '17:00' },
      paymentRequired: false,
    },
    dataAccess: { orders: true, products: true, billing: true },
  });
  assert.match(prompt, /calendário interno/);
  assert.match(prompt, /Rua Exemplo, 123/);
  assert.match(prompt, /segunda-feira, terça-feira das 08:00 às 17:00/);
  assert.match(prompt, /Este serviço não solicita pagamento/);
  assert.match(prompt, /escolher um horário disponível/);
  assert.doesNotMatch(prompt, /https:\/\/example\.test\/agenda/);
  assert.doesNotMatch(prompt, /Pedidos desta pessoa/);
  assert.doesNotMatch(prompt, /InfiniteTag/);
});

test('buildAgentPrompt requires and records the customer address for on-site services', () => {
  const prompt = buildAgentPrompt({
    name: 'Nina',
    setup: { companyName: 'Clínica Exemplo', businessType: 'services', serviceLocation: 'client', paymentRequired: true },
    dataAccess: { products: true },
  });
  assert.match(prompt, /endereço completo/);
  assert.match(prompt, /Inclua o endereço confirmado no agendamento/);
  assert.match(prompt, /Use a base própria do agente/);
  assert.match(prompt, /Não consulte nem trate produtos do catálogo/);
  const restrictedPrompt = buildAgentPrompt({
    name: 'Nina',
    setup: { companyName: 'Clínica Exemplo', businessType: 'services' },
    dataAccess: { products: false },
  });
  assert.match(restrictedPrompt, /Use a base própria do agente/);
  assert.match(restrictedPrompt, /Não consulte nem trate produtos do catálogo/);
  assert.doesNotMatch(restrictedPrompt, /SERVIÇO CADASTRADO\nNome:/);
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
