import crypto from 'node:crypto';
import { config } from '../config.js';
import { prisma } from '../prisma.js';
import { AppError } from '../utils/helpers.js';
import { appUrlIsPublic } from '../utils/webhooks.js';
import { publishInstagramContent } from './instagram.js';

let timer = null;
let startupTimer = null;
let running = false;
const LEASE_MS = 10 * 60 * 1000;

export function assertMarketingMediaHost() {
  let url;
  try {
    url = new URL(config.appUrl);
  } catch {
    throw new AppError(503, 'Configure um endereço público HTTPS em APP_URL para publicar no Instagram.', 'MARKETING_PUBLIC_URL_REQUIRED');
  }
  if (url.protocol !== 'https:' || !appUrlIsPublic()) {
    throw new AppError(503, 'Configure um endereço público HTTPS em APP_URL para publicar no Instagram.', 'MARKETING_PUBLIC_URL_REQUIRED');
  }
}

export function marketingMediaSignature(assetId, expiresAt) {
  return crypto.createHmac('sha256', config.secretKey).update(`marketing-media:${assetId}:${expiresAt}`).digest('hex');
}

export function marketingMediaUrl(assetId, expiresAt) {
  return `${config.appUrl}/api/public/marketing/media/${assetId}/${expiresAt}/${marketingMediaSignature(assetId, expiresAt)}`;
}

export async function publishMarketingPublication(publicationId, userId, storeId) {
  const now = new Date();
  const claimed = await prisma.marketingPublication.updateMany({
    where: {
      id: publicationId,
      userId,
      storeId,
      status: { in: ['scheduled', 'publishing'] },
      scheduledAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
    },
    data: { status: 'publishing', leaseUntil: new Date(now.getTime() + LEASE_MS), lastError: '' },
  });
  if (!claimed.count) return null;

  const publication = await prisma.marketingPublication.findFirst({
    where: { id: publicationId, userId, storeId, status: 'publishing' },
    include: {
      instagramAccount: true,
      coverAsset: true,
      media: { orderBy: { position: 'asc' }, include: { asset: true } },
    },
  });
  if (!publication?.instagramAccount) {
    await prisma.marketingPublication.update({
      where: { id: publicationId },
      data: { status: 'failed', leaseUntil: null, lastError: 'Conecte uma conta profissional do Instagram com permissão de publicação.' },
    });
    return null;
  }

  try {
    assertMarketingMediaHost();
    const expiresAt = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
    const result = await publishInstagramContent(publication.instagramAccount, {
      type: publication.type,
      caption: publication.caption,
      locationId: publication.locationId,
      altText: publication.altText,
      userTags: publication.userTags,
      isAiGenerated: publication.isAiGenerated,
      coverUrl: publication.coverAsset
        ? marketingMediaUrl(publication.coverAsset.id, expiresAt)
        : null,
      media: publication.media.map(({ asset }) => ({
        url: marketingMediaUrl(asset.id, expiresAt),
        mimeType: asset.mimeType,
      })),
    });
    return await prisma.marketingPublication.update({
      where: { id: publication.id },
      data: {
        status: 'published',
        instagramMediaId: result.id,
        permalink: result.permalink,
        publishedAt: new Date(),
        leaseUntil: null,
        lastError: '',
      },
    });
  } catch (error) {
    await prisma.marketingPublication.update({
      where: { id: publication.id },
      data: { status: 'failed', leaseUntil: null, lastError: String(error.message || 'Falha ao publicar no Instagram.').slice(0, 1000) },
    });
    throw error;
  }
}

export async function publishDueMarketingPublications() {
  const now = new Date();
  const due = await prisma.marketingPublication.findMany({
    where: {
      status: { in: ['scheduled', 'publishing'] },
      scheduledAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
    },
    orderBy: { scheduledAt: 'asc' },
    take: 5,
    select: { id: true, userId: true, storeId: true },
  });
  for (const publication of due) {
    try {
      await publishMarketingPublication(publication.id, publication.userId, publication.storeId);
    } catch (error) {
      console.error(`[marketing] publicação ${publication.id} falhou: ${error.message}`);
    }
  }
}

export function startMarketingPublishingWorker() {
  if (timer) return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await publishDueMarketingPublications();
    } catch (error) {
      console.error(`[marketing] falha ao consultar publicações agendadas: ${error.message}`);
    } finally {
      running = false;
    }
  };
  timer = setInterval(tick, 10000);
  startupTimer = setTimeout(tick, 2000);
}

export function stopMarketingPublishingWorker() {
  if (timer) clearInterval(timer);
  if (startupTimer) clearTimeout(startupTimer);
  timer = null;
  startupTimer = null;
}

export function verifyMarketingMediaSignature(assetId, expiresAt, signature) {
  if (!/^\d+$/.test(String(assetId)) || !/^\d+$/.test(String(expiresAt))) return false;
  const expiry = Number(expiresAt);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expiry) || expiry < now || expiry > now + 7 * 24 * 60 * 60) return false;
  const expected = Buffer.from(marketingMediaSignature(assetId, expiresAt), 'hex');
  const provided = Buffer.from(String(signature || ''), 'hex');
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}
