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

test('buildDailyReportPdf creates a readable one-page PDF with an empty state', () => {
  const pdf = buildDailyReportPdf({
    companyName: 'Loja São João',
    reportDate: '2026-12-06',
    conversations: [],
    metrics: { conversations: 0, orders: 0, finalizedOrders: 0, paidCents: 0 },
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
    conversations,
    metrics: { conversations: 16, orders: 16, finalizedOrders: 8, paidCents: 12990 },
  });
  const source = assertPdfStructure(pdf);
  assert.ok((source.match(/\/Type \/Page\b/g) || []).length > 1);
  assert.match(source, /\/Count [2-9]/);
});
