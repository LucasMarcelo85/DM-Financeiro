import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateScheduledMarketingEnd, normalizeMarketingPhone, parseMarketingContactCsv } from './marketing-campaign.js';

test('marketing CSV accepts localized phone headers and reports invalid and repeated numbers', () => {
  const result = parseMarketingContactCsv('Nome;Telefone\nAna;(85) 99999-1234\nBia;85999991234\nCaio;abc');
  assert.deepEqual(result.contacts, [{ phone: '5585999991234', name: 'Bia' }]);
  assert.equal(result.invalid, 1);
  assert.equal(result.duplicates, 1);
  assert.equal(normalizeMarketingPhone('55 (11) 99999-1234'), '5511999991234');
});

test('marketing CSV rejects a list without a phone column', () => {
  assert.throws(() => parseMarketingContactCsv('Nome;Cidade\nAna;Fortaleza'), /coluna de telefone/i);
});

test('marketing finish estimate advances to the next selected sending window', () => {
  const mondayAtEight = new Date('2026-01-05T08:00:00-03:00');
  const estimated = estimateScheduledMarketingEnd(2, 60, 60, [1, 3], '09:00', '17:00', mondayAtEight);
  assert.equal(estimated.toISOString(), '2026-01-05T12:01:00.000Z');
});
