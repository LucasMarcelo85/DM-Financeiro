import { normalizePhone } from '../utils/helpers.js';

const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function activeCatalogNotificationRecipients(notification, legacyPhone, date = new Date()) {
  const recipients = Array.isArray(notification?.recipients)
    ? notification.recipients
    : legacyPhone ? [{ phone: legacyPhone, days: [0, 1, 2, 3, 4, 5, 6] }] : [];
  const weekdayLabel = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }).format(date);
  const weekday = WEEKDAY_INDEX[weekdayLabel];
  return recipients
    .filter((recipient) => Array.isArray(recipient?.days) && recipient.days.includes(weekday))
    .map((recipient) => ({ phone: normalizePhone(recipient.phone), days: recipient.days }))
    .filter((recipient) => recipient.phone);
}

export function roundRobinRecipient(recipients, nextIndex) {
  if (!recipients.length || !Number.isInteger(nextIndex) || nextIndex < 1) {
    throw new RangeError('É necessário informar destinatários e um índice de rodízio positivo.');
  }
  return recipients[(nextIndex - 1) % recipients.length];
}
