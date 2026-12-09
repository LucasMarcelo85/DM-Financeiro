import { normalizePhone } from '../utils/helpers.js';

export function isConfiguredOrderNotificationRecipient(phone, catalogConfig) {
  if (!catalogConfig?.orderNotifications?.enabled) return false;
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) return false;
  const configuredPhones = [
    ...(Array.isArray(catalogConfig.orderNotifications.recipients)
      ? catalogConfig.orderNotifications.recipients.map((recipient) => recipient?.phone)
      : []),
    catalogConfig.whatsapp,
  ];
  return configuredPhones.some((configuredPhone) => normalizePhone(configuredPhone) === normalizedPhone);
}
