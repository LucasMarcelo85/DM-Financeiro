import test from 'node:test';
import assert from 'node:assert/strict';
import { activeCatalogNotificationRecipients, roundRobinRecipient } from './catalog-notification-routing.js';

test('filters notification recipients by Sao Paulo weekday and preserves list order', () => {
  const recipients = activeCatalogNotificationRecipients({
    recipients: [
      { phone: '85999990001', days: [1, 2, 3, 4, 5] },
      { phone: '85999990002', days: [0, 6] },
      { phone: '85999990003', days: [1] },
    ],
  }, '', new Date('2026-12-01T01:00:00.000Z'));

  assert.deepEqual(recipients.map((recipient) => recipient.phone), ['5585999990001', '5585999990003']);
});

test('uses the legacy store WhatsApp for older notification settings', () => {
  const recipients = activeCatalogNotificationRecipients({ enabled: true }, '85999990001', new Date('2026-11-30T12:00:00.000Z'));
  assert.equal(recipients[0].phone, '5585999990001');
});

test('returns no recipient when none is scheduled for the current weekday', () => {
  const recipients = activeCatalogNotificationRecipients({
    recipients: [{ phone: '85999990001', days: [0] }],
  }, '85999990002', new Date('2026-11-30T12:00:00.000Z'));

  assert.deepEqual(recipients, []);
});

test('rotates through eligible recipients in their configured order', () => {
  const recipients = [{ phone: 'one' }, { phone: 'two' }];
  assert.equal(roundRobinRecipient(recipients, 1), recipients[0]);
  assert.equal(roundRobinRecipient(recipients, 2), recipients[1]);
  assert.equal(roundRobinRecipient(recipients, 3), recipients[0]);
});
