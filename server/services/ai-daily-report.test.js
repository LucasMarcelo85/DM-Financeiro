import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyReportMetrics,
  buildDailyReportObservation,
  parseDailyReportSummaryBatch,
  prepareDailyReportSummaryBatch,
  summarizeConversationFallback,
} from './ai-daily-report.js';

test('prepares chronological dialogue and creates a concise fallback summary', () => {
  const conversation = {
    id: 12,
    messages: [
      { role: 'assistant', content: 'Temos avaliação na terça às 9h.', createdAt: new Date('2026-12-09T12:02:00Z') },
      { role: 'user', content: 'Quero marcar uma avaliação.', createdAt: new Date('2026-12-09T12:01:00Z') },
      { role: 'user', content: 'Olá', createdAt: new Date('2026-12-09T12:00:00Z') },
    ],
  };
  const batch = prepareDailyReportSummaryBatch([conversation]);

  assert.deepEqual(batch[0].messages.map((message) => message.speaker), ['Cliente', 'Cliente', 'Agente']);
  assert.equal(
    summarizeConversationFallback(conversation),
    'Cliente solicitou: Quero marcar uma avaliação. Atendimento respondeu: Temos avaliação na terça às 9h.',
  );
});

test('accepts only requested IDs and non-empty summaries from the model response', () => {
  const summaries = parseDailyReportSummaryBatch('```json\n[{"id":12,"summary":"Cliente quer agendar uma avaliação."},{"id":99,"summary":"fora do relatório"},{"id":13,"summary":""}]\n```', [12, 13]);

  assert.deepEqual([...summaries], [[12, 'Cliente quer agendar uma avaliação.']]);
  assert.equal(parseDailyReportSummaryBatch('not json', [12]).size, 0);
});

test('uses separate service and sales report observations and metrics', () => {
  const appointments = [
    { status: 'booked', label: '10/12/2026, 09:00' },
    { status: 'cancelled', label: '10/12/2026, 10:00' },
  ];
  const orders = [
    { code: 'PED-1', status: 'atendido', paymentStatus: 'unpaid' },
    { code: 'PED-2', status: 'novo', paymentStatus: 'paid' },
  ];

  assert.deepEqual(buildDailyReportMetrics({
    businessType: 'services', conversations: [{ id: 1 }], appointments, orders,
  }), { conversations: 1, appointments: 1 });
  assert.equal(
    buildDailyReportObservation('services', { appointments }),
    'Agendamentos: 10/12/2026, 09:00 (confirmado); 10/12/2026, 10:00 (cancelado).',
  );
  assert.deepEqual(buildDailyReportMetrics({
    businessType: 'products', conversations: [{ id: 1 }], orders, appointments,
  }), { conversations: 1, orders: 2, finalizedOrders: 2 });
  assert.equal(
    buildDailyReportObservation('products', { orders: [{ code: 'PED-1', finalized: true }] }),
    'Pedidos: PED-1 (finalizado).',
  );
});
