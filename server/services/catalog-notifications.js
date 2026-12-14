import { prisma } from '../prisma.js';
import { defaultCatalogConfig } from '../utils/catalog.js';
import { normalizePhone } from '../utils/helpers.js';
import * as whatsapp from './whatsapp.js';
import { workspaceEmailFor } from './workspace.js';
import { formatCatalogOrderNotification } from './catalog-order-messages.js';
import { activeCatalogNotificationRecipients } from './catalog-notification-routing.js';

async function catalogConfig(userId, storeId) {
  if (storeId) {
    const store = await prisma.store.findFirst({ where: { id: storeId, userId }, select: { config: true } });
    return { ...defaultCatalogConfig(), ...(store?.config || {}) };
  }
  const row = await prisma.catalogSettings.findUnique({ where: { userId }, select: { config: true } });
  return { ...defaultCatalogConfig(), ...(row?.config || {}) };
}

export async function notifyCatalogOrder(order, event, configSnapshot = null) {
  if (!['catalog', 'ai'].includes(order.source)) return false;
  const cfg = configSnapshot || await catalogConfig(order.userId, order.storeId);
  const notification = cfg.orderNotifications;
  if (event === 'new' && !notification?.enabled) return false;
  if (event === 'paid' && !notification?.enabled && !order.notificationTargetCaptured) return false;
  const recipients = notification?.enabled
    ? activeCatalogNotificationRecipients(notification, cfg.whatsapp)
    : [];
  const numbers = [...new Set([
    ...recipients.map((recipient) => normalizePhone(recipient.phone)).filter(Boolean),
    ...(notification?.enabled ? (notification.additionalRecipients || []).map(normalizePhone).filter(Boolean) : []),
    ...(order.notificationTargetCaptured ? [normalizePhone(order.notificationPhone)].filter(Boolean) : []),
  ])];
  if (!numbers.length) return false;

  const workspace = order.storeId === null ? null : await prisma.user.findUnique({
    where: { email: workspaceEmailFor(order.storeId) },
    select: { id: true },
  });
  const instance = Number.isInteger(notification.instanceId) ? await prisma.instance.findFirst({
    where: {
      id: notification.instanceId, purpose: 'envio',
      ...(order.storeId === null
        ? { userId: order.userId, storeId: null }
        : { OR: [
          { userId: order.userId, storeId: order.storeId },
          ...(workspace ? [{ userId: workspace.id, storeId: order.storeId }] : []),
          { userId: order.userId, storeId: null },
        ] }),
    },
  }) : null;

  const text = formatCatalogOrderNotification(order, event);

  let primaryError;
  try {
    if (!Number.isInteger(notification.instanceId)) throw new Error('Nenhuma instância principal de notificação foi configurada.');
    if (!instance) throw new Error('A instância principal de notificação não pertence mais à conta ou a esta loja.');
    if (await whatsapp.getState(instance) !== 'open') throw new Error('A instância principal de notificação está desconectada.');
    let sent = 0;
    for (const number of numbers) {
      await whatsapp.sendText(instance, number, text);
      sent += 1;
    }
    return sent > 0;
  } catch (error) {
    primaryError = error;
  }

  if (!notification.fallbackEnabled || !notification.fallbackInstanceId) throw primaryError;
  const fallback = await prisma.instance.findFirst({
    where: {
      id: notification.fallbackInstanceId, userId: order.userId, purpose: 'envio', storeId: null,
    },
  });
  if (!fallback) throw new Error(`Falha na instância da loja (${primaryError.message}) e a instância reserva não pertence mais à conta do administrador.`);
  try {
    if (await whatsapp.getState(fallback) !== 'open') throw new Error('A instância reserva do administrador está desconectada.');
    let sent = 0;
    for (const number of numbers) {
      await whatsapp.sendText(fallback, number, text);
      sent += 1;
    }
    return sent > 0;
  } catch (fallbackError) {
    throw new Error(`Falha no envio pela instância da loja (${primaryError.message}) e pela instância reserva (${fallbackError.message}).`);
  }
}
