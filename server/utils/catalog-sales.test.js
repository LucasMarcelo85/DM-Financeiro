import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSalesBreakdown } from './catalog-sales.js';

test('breaks down paid sales by configured stock and service recipient', () => {
  const sales = buildSalesBreakdown([
    { source: 'catalog', totalCents: 1200, delivery: { serviceRecipientName: 'Ana' } },
    { source: 'catalog', totalCents: 300, delivery: { serviceRecipientName: 'ana' } },
    { source: 'catalog', totalCents: 500, delivery: { serviceRecipientName: 'Bia' } },
    { source: 'pdv', totalCents: 700, stockFlowId: 1 },
    { source: 'pdv', totalCents: 900, stockFlowId: 2 },
    { source: 'ai', totalCents: 1100 },
    { source: 'ai', totalCents: 0 },
  ], [{ id: 1, name: 'Loja' }, { id: 2, name: 'Depósito' }], 2);

  assert.deepEqual(sales, [
    { key: 'catalog:ana', source: 'catalog', label: 'Catálogo · Ana', amountCents: 1500 },
    { key: 'catalog:bia', source: 'catalog', label: 'Catálogo · Bia', amountCents: 500 },
    { key: 'pdv:2', source: 'pdv', label: 'PDV · Depósito', amountCents: 900 },
    { key: 'pdv:1', source: 'pdv', label: 'PDV · Loja', amountCents: 700 },
    { key: 'ai', source: 'ai', label: 'Atendimento de IA', amountCents: 1100 },
  ]);
});

test('keeps single-stock and single-attendant channels aggregated and omits zero sales', () => {
  const sales = buildSalesBreakdown([
    { source: 'catalog', totalCents: 0, delivery: {} },
    { source: 'catalog', totalCents: 500, delivery: { serviceRecipientName: 'Ana' } },
    { source: 'pdv', totalCents: 800, stockFlowId: 1 },
  ], [{ id: 1, name: 'Loja' }], 1);

  assert.deepEqual(sales, [
    { key: 'catalog', source: 'catalog', label: 'Catálogo online', amountCents: 500 },
    { key: 'pdv', source: 'pdv', label: 'PDV', amountCents: 800 },
  ]);
});

test('keeps PDV operators with the same display name separate by user id', () => {
  const sales = buildSalesBreakdown([
    { source: 'pdv', totalCents: 700, delivery: { pdvUserId: '12', pdvUserName: 'Caixa' } },
    { source: 'pdv', totalCents: 900, delivery: { pdvUserId: '34', pdvUserName: 'Caixa' } },
  ], [], 0);

  assert.deepEqual(sales, [
    { key: 'pdv:user:12', source: 'pdv', label: 'PDV · Caixa', amountCents: 700 },
    { key: 'pdv:user:34', source: 'pdv', label: 'PDV · Caixa', amountCents: 900 },
  ]);
});
