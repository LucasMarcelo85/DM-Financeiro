import test from 'node:test';
import assert from 'node:assert/strict';
import { buildActionsPrompt, buildAppointmentNotification, extractActionCalls, renderActionMessage } from './ai-actions.js';

test('describes confirmed payment item names and available appointment slots', () => {
  const prompt = buildActionsPrompt([
    { id: 1, name: 'Cobrar', kind: 'payment_link', trigger: 'quando confirmar o pedido' },
    {
      id: 2, name: 'Agendar', kind: 'appointment', trigger: 'quando confirmar',
      serviceLocation: 'client',
      availableSlots: [{ label: '30/11/2026, 09:00', startAt: '2026-11-30T12:00:00.000Z' }],
      bookedAppointments: [{ label: '29/11/2026, 14:00', startAt: '2026-11-29T17:00:00.000Z' }],
    },
    { id: 3, name: 'Relatório de inatividade', kind: 'abandoned_sale', trigger: 'após inatividade' },
  ]);

  assert.match(prompt, /nome_item/);
  assert.match(prompt, /InfiniteTag já conectada/);
  assert.match(prompt, /30\/11\/2026, 09:00/);
  assert.match(prompt, /29\/11\/2026, 14:00/);
  assert.match(prompt, /inclua-o no campo endereco/);
  assert.match(prompt, /operacao="remarcar"/);
  assert.match(prompt, /operacao="cancelar"/);
  assert.match(prompt, /mantendo a antiga se o novo horário não puder ser reservado/);
  assert.match(prompt, /use quando o cliente pedir para marcar, remarcar, reagendar ou cancelar um horário/);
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

test('does not escalate or pause catalog sales for ordinary card and Pix questions', () => {
  const prompt = buildActionsPrompt([
    {
      id: 'builtin_order_checkout', name: 'Finalizar pedido', kind: 'order_checkout',
      trigger: 'quando confirmar o resumo do pedido',
    },
    { id: 1, name: 'Avisar atendente', kind: 'notify', trigger: 'quando precisar de ajuda humana', pauseAfter: true },
  ]);

  assert.match(prompt, /Dúvidas sobre cartão\/Pix.*não são, por si só, motivo para chamar a equipe nem interromper o agente/);
  assert.match(prompt, /página de pagamento apresentará os meios aceitos e continue o pedido/);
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

test('builds a human notification with appointment details and a safe single-line address', () => {
  const message = buildAppointmentNotification({
    agentName: 'Nina',
    customerName: 'Ana',
    customerPhone: '5585999999999',
    appointmentTime: '07/12/2026, 09:00',
    location: 'Rua Exemplo\n123',
  });

  assert.match(message, /Novo agendamento confirmado/);
  assert.match(message, /Agente: Nina/);
  assert.match(message, /Cliente: Ana/);
  assert.match(message, /Telefone: 5585999999999/);
  assert.match(message, /Data e horário: 07\/12\/2026, 09:00 \(Brasília\)/);
  assert.match(message, /Local: Rua Exemplo 123/);
  assert.doesNotMatch(message, /Rua Exemplo\n123/);
});

test('includes the registered service and customer request in appointment notifications', () => {
  const message = buildAppointmentNotification({
    agentName: 'Nina',
    customerName: 'Ana',
    customerPhone: '5585999999999',
    appointmentTime: '07/12/2026, 09:00',
    serviceName: 'Consulta de avaliação',
    summary: 'Cliente quer avaliar uma irritação na pele.',
  });

  assert.match(message, /Serviço: Consulta de avaliação/);
  assert.match(message, /Resumo do pedido: Cliente quer avaliar uma irritação na pele\./);
});

test('labels appointment cancellation and rescheduling in the human notification', () => {
  const canceled = buildAppointmentNotification({
    agentName: 'Nina', customerName: 'Ana', customerPhone: '5585999999999',
    appointmentTime: '07/12/2026, 09:00', operation: 'cancelled',
  });
  const rescheduled = buildAppointmentNotification({
    agentName: 'Nina', customerName: 'Ana', customerPhone: '5585999999999',
    appointmentTime: '08/12/2026, 10:00', previousAppointmentTime: '07/12/2026, 09:00', operation: 'rescheduled',
  });

  assert.match(canceled, /Agendamento cancelado/);
  assert.match(rescheduled, /Agendamento remarcado/);
  assert.match(rescheduled, /Horário anterior: 07\/12\/2026, 09:00/);
  assert.match(rescheduled, /Data e horário: 08\/12\/2026, 10:00/);
});
