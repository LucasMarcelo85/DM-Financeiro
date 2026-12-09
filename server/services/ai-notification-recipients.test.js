import test from 'node:test';
import assert from 'node:assert/strict';
import { isConfiguredOrderNotificationRecipient } from './ai-notification-recipients.js';

test('identifies active order notification recipients in the configured list', () => {
  const config = {
    orderNotifications: {
      enabled: true,
      recipients: [{ phone: '85987654321' }, { phone: '85987654322' }],
    },
  };
  assert.equal(isConfiguredOrderNotificationRecipient('5585987654321', config), true);
  assert.equal(isConfiguredOrderNotificationRecipient('5585987654323', config), false);
});

test('does not suppress messages when order notifications are disabled', () => {
  const config = {
    whatsapp: '5585987654321',
    orderNotifications: { enabled: false, recipients: [{ phone: '5585987654321' }] },
  };
  assert.equal(isConfiguredOrderNotificationRecipient('5585987654321', config), false);
});

test('supports the legacy notification number when notifications are enabled', () => {
  const config = {
    whatsapp: '5585987654321',
    orderNotifications: { enabled: true, recipients: [] },
  };
  assert.equal(isConfiguredOrderNotificationRecipient('5585987654321', config), true);
});
