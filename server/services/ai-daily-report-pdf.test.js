import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDailyReportPdf } from './ai-daily-report-pdf.js';

function assertPdfStructure(pdf) {
  const source = pdf.toString('latin1');
  assert.ok(source.startsWith('%PDF-1.4'));
  const match = source.match(/startxref\n(\d+)\n%%EOF$/);
  assert.ok(match);
  const xrefOffset = Number(match[1]);
  assert.ok(source.slice(xrefOffset).startsWith('xref\n'));
  const xrefLines = source.slice(xrefOffset).split('\n');
  const objectCount = Number(xrefLines[1].split(' ')[1]);
  for (let id = 1; id < objectCount; id += 1) {
    const objectOffset = Number(xrefLines[id + 2].slice(0, 10));
    assert.ok(source.slice(objectOffset).startsWith(`${id} 0 obj\n`));
  }
  return source;
}

function pdfText(source) {
  return [...source.matchAll(/<([0-9A-F]+)> Tj/g)]
    .map(([, hex]) => Buffer.from(hex, 'hex').toString('latin1'))
    .join('\n');
}

test('buildDailyReportPdf creates a readable one-page PDF with an empty state', () => {
  const pdf = buildDailyReportPdf({
    companyName: 'Loja São João',
    reportDate: '2026-12-06',
    businessType: 'products',
    conversations: [],
    metrics: { conversations: 0, orders: 0, finalizedOrders: 0 },
  });
  const source = assertPdfStructure(pdf);
  assert.match(source, /\/Type \/Page\b/);
  assert.match(source, /\/Count 1/);
  assert.match(source, /\/Kids \[5 0 R\]/);
  assert.match(source, /startxref/);
});

test('buildDailyReportPdf paginates conversation summaries', () => {
  const conversations = Array.from({ length: 16 }, (_, index) => ({
    name: `Cliente ${index + 1}`,
    phone: `55859999999${String(index).padStart(2, '0')}`,
    channel: 'WhatsApp',
    lastAttendedAt: new Date('2026-12-06T15:00:00Z'),
    summary: 'Cliente perguntou sobre um produto e recebeu informações confirmadas pela equipe.',
    orders: [{ code: `PED-${index + 1}`, finalized: index % 2 === 0 }],
  }));
  const pdf = buildDailyReportPdf({
    companyName: 'Loja',
    reportDate: '2026-12-06',
    businessType: 'products',
    conversations,
    metrics: { conversations: 16, orders: 16, finalizedOrders: 8 },
  });
  const source = assertPdfStructure(pdf);
  assert.ok((source.match(/\/Type \/Page\b/g) || []).length > 1);
  assert.match(source, /\/Count [2-9]/);
});

test('buildDailyReportPdf distinguishes service metrics and service observations', () => {
  const pdf = buildDailyReportPdf({
    companyName: 'Clínica',
    reportDate: '09/12/2026',
    businessType: 'services',
    conversations: [{
      name: 'Ana',
      phone: '5585999999999',
      channel: 'WhatsApp',
      lastAttendedAt: new Date('2026-12-09T15:00:00Z'),
      summary: 'A cliente pediu uma avaliação e recebeu opções de horário.',
      observation: 'Agendamentos: 10/12/2026, 09:00 (confirmado).',
    }],
    metrics: { conversations: 1, appointments: 1 },
  });
  const source = assertPdfStructure(pdf);
  const text = pdfText(source);

  assert.match(text, /RELATÓRIO DIÁRIO DE SERVIÇOS/);
  assert.match(text, /Agendamentos/);
  assert.match(text, /Observação de serviço/);
  assert.match(text, /A cliente pediu uma avaliação/);
  assert.doesNotMatch(text, /Pedidos finalizados/);
});

test('buildDailyReportPdf shows sales results separately from conversation summaries', () => {
  const pdf = buildDailyReportPdf({
    companyName: 'Loja',
    reportDate: '09/12/2026',
    businessType: 'products',
    conversations: [{
      name: 'João',
      phone: '5585999999999',
      channel: 'WhatsApp',
      lastAttendedAt: new Date('2026-12-09T15:00:00Z'),
      summary: 'O cliente perguntou sobre um produto e recebeu detalhes.',
      observation: 'Pedidos: PED-10 (finalizado).',
    }],
    metrics: { conversations: 1, orders: 1, finalizedOrders: 1 },
  });
  const text = pdfText(assertPdfStructure(pdf));

  assert.match(text, /RELATÓRIO DIÁRIO DE VENDAS/);
  assert.match(text, /Pedidos finalizados/);
  assert.match(text, /Observação de venda/);
  assert.match(text, /PED-10 \(finalizado\)/);
});
