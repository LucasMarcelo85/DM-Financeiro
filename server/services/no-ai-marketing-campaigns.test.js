import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNoAiMarketingBatches, isMissingWhatsAppRecipientError } from './no-ai-marketing-campaigns.js';

test('keeps a campaign within the recipient limit when it fits', () => {
  assert.deepEqual(buildNoAiMarketingBatches(['1', '2'], 'Novidades', 3), [
    { name: 'Novidades', phones: ['1', '2'] },
  ]);
});

test('splits larger recipient lists into sequentially named campaigns', () => {
  assert.deepEqual(buildNoAiMarketingBatches(['1', '2', '3', '4', '5'], 'Novidades', 2), [
    { name: 'Novidades (1)', phones: ['1', '2'] },
    { name: 'Novidades (2)', phones: ['3', '4'] },
    { name: 'Novidades (3)', phones: ['5'] },
  ]);
});

test('only classifies explicit missing-recipient send errors as invalid numbers', () => {
  assert.equal(isMissingWhatsAppRecipientError(new Error('Phone number is not registered')), true);
  assert.equal(isMissingWhatsAppRecipientError(new Error('The number does not exist on WhatsApp')), true);
  assert.equal(isMissingWhatsAppRecipientError(new Error('Phone number is invalid')), false);
  assert.equal(isMissingWhatsAppRecipientError(new Error('A instância WhatsApp está desconectada')), false);
  assert.equal(isMissingWhatsAppRecipientError(new Error('Request timed out')), false);
});
