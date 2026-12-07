import test from 'node:test';
import assert from 'node:assert/strict';
import { buildActionsPrompt, extractActionCalls, renderActionMessage } from './ai-actions.js';

test('describes confirmed payment item names and available appointment slots', () => {
  const prompt = buildActionsPrompt([
    { id: 1, name: 'Cobrar', kind: 'payment_link', trigger: 'quando confirmar o pedido' },
    {
      id: 2, name: 'Agendar', kind: 'appointment', trigger: 'quando confirmar',
      serviceLocation: 'client',
      availableSlots: [{ label: '30/11/2026, 09:00', startAt: '2026-11-30T12:00:00.000Z' }],
    },
    { id: 3, name: 'Relatório de inatividade', kind: 'abandoned_sale', trigger: 'após inatividade' },
  ]);

  assert.match(prompt, /nome_item/);
  assert.match(prompt, /InfiniteTag já conectada/);
  assert.match(prompt, /30\/11\/2026, 09:00/);
  assert.match(prompt, /inclua-o no campo endereco/);
  assert.doesNotMatch(prompt, /Relatório de inatividade/);
});

test('describes payments tied to the exact existing catalog order', () => {
  const prompt = buildActionsPrompt([
    {
      id: 'builtin_order_payment', name: 'Pagamento do pedido', kind: 'order_payment',
      trigger: 'quando o cliente pedir o pagamento', paymentMethods: ['infinitepay', 'pix'],
    },
    { id: 1, name: 'Cobrar', kind: 'payment_link', trigger: 'quando solicitar pagamento' },
  ]);
  assert.match(prompt, /codigo_pedido/);
  assert.match(prompt, /infinitepay ou pix/);
  assert.match(prompt, /nunca crie uma cobrança separada/);
  assert.match(prompt, /use o valor confirmado desse pedido/);
});

test('extracts item and appointment details from action markers', () => {
  const result = extractActionCalls('Link preparado. [[ACAO:7|{"nome_item":"Consulta","valor_centavos":2500}]]');

  assert.equal(result.text, 'Link preparado.');
  assert.deepEqual(result.calls[0].data, { nome_item: 'Consulta', valor_centavos: 2500 });
});

test('renders appointment and item placeholders in custom messages', () => {
  assert.equal(
    renderActionMessage('Pagamento de {{item}}: {{valor}}. Agendado para {{horario}}.', { item: 'Consulta', valor: 'R$ 25,00', horario: '30/11/2026, 09:00' }),
    'Pagamento de Consulta: R$ 25,00. Agendado para 30/11/2026, 09:00.',
  );
});
