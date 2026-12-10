import { prisma } from '../prisma.js';
import { AppError } from '../utils/helpers.js';
import { addDomainToEasypanel, removeDomainFromEasypanel } from './easypanel.js';
import { forgetDomain } from './domains.js';
import * as evo from './evolution.js';
import { WORKSPACE_EMAIL_SUFFIX } from './workspace.js';

export async function deleteStoreRecords(tx, store) {
  const publications = await tx.marketingPublication.findMany({
    where: { storeId: store.id },
    select: { id: true },
  });
  if (publications.length) {
    await tx.marketingPublicationMedia.deleteMany({
      where: { publicationId: { in: publications.map(({ id }) => id) } },
    });
  }
  await tx.aiConversation.deleteMany({ where: { storeId: store.id } });
  await tx.aiAgent.deleteMany({ where: { storeId: store.id } });
  await tx.catalogPaymentConnection.deleteMany({ where: { storeId: store.id } });
  await tx.apiWebhookEndpoint.deleteMany({ where: { storeId: store.id } });
  await tx.apiToken.deleteMany({ where: { storeId: store.id } });
  await tx.orderCustomerProfile.deleteMany({ where: { userId: store.userId, scopeKey: `store:${store.id}` } });
  await tx.catalogNotificationCursor.deleteMany({ where: { userId: store.userId, scopeKey: `store:${store.id}` } });
  await tx.noAiMarketingSuppression.deleteMany({ where: { userId: store.userId, scopeKey: `store:${store.id}` } });
  await tx.order.deleteMany({ where: { storeId: store.id } });
  await tx.product.deleteMany({ where: { storeId: store.id } });
  await tx.portfolio.deleteMany({ where: { storeId: store.id } });
  await tx.store.delete({ where: { id: store.id } });
  await tx.user.deleteMany({ where: { email: `ws-${store.id}${WORKSPACE_EMAIL_SUFFIX}` } });
}

export async function deleteStore(store) {
  const instances = await prisma.instance.findMany({
    where: { storeId: store.id, provider: 'evolution' },
    select: { name: true },
  });

  if (store.customDomain) {
    try {
      await removeDomainFromEasypanel(store.customDomain);
    } catch (e) {
      try {
        await addDomainToEasypanel(store.customDomain);
      } catch (restoreError) {
        console.error(`[store] não restaurou ${store.customDomain} após falha na remoção:`, restoreError.message);
      }
      throw new AppError(502, `Não foi possível remover o domínio do EasyPanel; a loja não foi excluída: ${e.message}`, 'EASYPANEL_ERROR');
    }
  }

  try {
    await prisma.$transaction((tx) => deleteStoreRecords(tx, store), { maxWait: 10_000, timeout: 60_000 });
  } catch (error) {
    if (store.customDomain) {
      try {
        await addDomainToEasypanel(store.customDomain);
      } catch (restoreError) {
        console.error(`[store] não restaurou ${store.customDomain} após falha ao excluir a loja:`, restoreError.message);
      }
    }
    throw error;
  }

  if (store.customDomain) forgetDomain(store.customDomain);
  await Promise.all(instances.map((instance) => evo.deleteInstance(instance.name)
    .catch((e) => console.warn(`[store] não removeu a instância ${instance.name} da Evolution:`, e.message))));
}
