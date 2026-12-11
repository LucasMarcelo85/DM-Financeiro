import { Router } from 'express';
import { prisma } from '../prisma.js';
import { config } from '../config.js';
import { limitsFor } from '../plans.js';
import { AppError } from '../utils/helpers.js';
import {
  marketingMediaUrl, publishMarketingPublication, verifyMarketingMediaSignature,
} from '../services/marketing-publishing.js';
import {
  beginInstagramOAuth, disconnectInstagramAccount, safeInstagramAccount,
} from '../services/instagram.js';
import { storeScope } from '../utils/store.js';
import { instagramAppReturnPath } from '../utils/instagram-oauth.js';

const router = Router();
export const publicMarketingRouter = Router();
const IMAGE_LIMIT = 200 * 1024 * 1024;
const VIDEO_LIMIT = 200 * 1024 * 1024;
const UPLOAD_IMAGE_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
  'image/bmp', 'image/tiff', 'image/heic', 'image/heif',
]);
const UPLOAD_VIDEO_TYPES = new Set([
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-msvideo',
  'video/x-matroska', 'video/mpeg', 'video/3gpp', 'video/3gpp2',
  'video/ogg', 'video/x-ms-wmv',
]);
const INSTAGRAM_IMAGE_TYPES = new Set(['image/jpeg']);
const INSTAGRAM_VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime']);
const ASSET_PAGE_SIZE = 24;
const ACTIVE_PUBLICATION_STATUSES = new Set(['draft', 'scheduled', 'publishing', 'failed']);
const PUBLIC_ASSET_TTL = 24 * 60 * 60;
const TYPES = new Set(['image', 'carousel', 'reel', 'story']);
const ASSET_SELECT = {
  id: true,
  name: true,
  mimeType: true,
  size: true,
  folderName: true,
  createdAt: true,
};

const asObject = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const scopeFor = (req) => storeScope(req);

function mediaUrl(assetId, ttl = PUBLIC_ASSET_TTL) {
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  return marketingMediaUrl(assetId, expiresAt);
}

function assetDto(asset) {
  return {
    id: asset.id,
    name: asset.name,
    mimeType: asset.mimeType,
    size: asset.size,
    folderName: asset.folderName,
    createdAt: asset.createdAt.getTime(),
    url: mediaUrl(asset.id),
  };
}

function publicationDto(publication) {
  return {
    id: publication.id,
    type: publication.type,
    caption: publication.caption,
    locationId: publication.locationId || '',
    altText: publication.altText || '',
    userTags: Array.isArray(publication.userTags) ? publication.userTags : [],
    isAiGenerated: publication.isAiGenerated,
    status: publication.status,
    scheduledAt: publication.scheduledAt?.getTime() || null,
    publishedAt: publication.publishedAt?.getTime() || null,
    permalink: publication.permalink,
    lastError: publication.lastError,
    instagramAccountId: publication.instagramAccountId,
    cover: publication.coverAsset ? assetDto(publication.coverAsset) : null,
    media: publication.media.map(({ asset }) => assetDto(asset)),
  };
}

function decodeUpload(body, contentType) {
  const isBinary = Buffer.isBuffer(body);
  const rawMimeType = String(isBinary ? contentType : body?.mimeType || '').toLowerCase().split(';')[0].trim();
  const mimeType = rawMimeType === 'image/jpg' ? 'image/jpeg'
    : rawMimeType === 'video/avi' ? 'video/x-msvideo'
      : rawMimeType;
  const isImage = UPLOAD_IMAGE_TYPES.has(mimeType);
  const isVideo = UPLOAD_VIDEO_TYPES.has(mimeType);
  if (!isImage && !isVideo) {
    throw new AppError(400, 'Formato não aceito. Envie uma imagem ou vídeo em um formato compatível.');
  }
  const limit = isVideo ? VIDEO_LIMIT : IMAGE_LIMIT;
  let data;
  if (isBinary) {
    data = body;
  } else {
    const raw = String(body?.data || '');
    const match = /^data:(image\/jpeg|video\/mp4);base64,([A-Za-z0-9+/]+={0,2})$/.exec(raw);
    const encoded = match ? match[2] : raw;
    if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new AppError(400, 'O arquivo enviado está inválido.');
    data = Buffer.from(encoded, 'base64');
    if (data.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) {
      throw new AppError(400, 'O arquivo enviado está inválido.');
    }
  }
  if (!data.length || data.length > limit) {
    throw new AppError(400, `O arquivo deve ter no máximo ${limit / (1024 * 1024)} MB e estar em um formato válido.`);
  }
  return { mimeType, data };
}

async function ownedAsset(userId, storeId, id) {
  const assetId = Number(id);
  const asset = Number.isSafeInteger(assetId) && assetId > 0
    ? await prisma.marketingAsset.findFirst({ where: { id: assetId, userId, storeId } })
    : null;
  if (!asset) throw new AppError(404, 'Mídia não encontrada.');
  return asset;
}

async function ownedAccount(userId, storeId, id) {
  const accountId = Number(id);
  const account = Number.isSafeInteger(accountId) && accountId > 0
    ? await prisma.aiInstagramAccount.findFirst({ where: { id: accountId, userId, storeId } })
    : null;
  if (!account) throw new AppError(404, 'Conta do Instagram não encontrada.');
  return account;
}

function cleanTags(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) throw new AppError(400, 'As marcações devem ser uma lista com até 20 perfis.');
  return value.map((tag) => {
    const item = asObject(tag);
    const username = String(item.username || '').trim().replace(/^@/, '');
    const x = Number(item.x);
    const y = Number(item.y);
    if (!/^[A-Za-z0-9._]{1,30}$/.test(username) || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
      throw new AppError(400, 'Confira o nome e a posição de cada marcação.');
    }
    return { username, x, y };
  });
}

function cleanScheduledAt(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.getTime() < Date.now() + 10000
    || date.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) {
    throw new AppError(400, 'Escolha uma data futura, dentro dos próximos 12 meses.');
  }
  return date;
}

async function validatePublicationMedia(media, type, scheduled) {
  if (!Array.isArray(media) || media.length > 20) throw new AppError(400, 'A lista de mídias está inválida.');
  if (!media.length) {
    if (scheduled) throw new AppError(400, 'Adicione uma mídia antes de agendar a publicação.');
    return;
  }
  if (type !== 'carousel' && media.length !== 1) throw new AppError(400, 'Este formato aceita apenas uma mídia.');
  if (type === 'carousel' && (media.length < 2 || media.length > 20)) {
    throw new AppError(400, 'O carrossel precisa ter de 2 a 20 mídias.');
  }
  const types = media.map((asset) => asset.mimeType);
  if (type === 'image' && !INSTAGRAM_IMAGE_TYPES.has(types[0])) throw new AppError(400, 'Publicações de imagem precisam estar em JPEG.');
  if (type === 'reel' && !INSTAGRAM_VIDEO_TYPES.has(types[0])) throw new AppError(400, 'Reels precisam estar em vídeo MP4 ou MOV.');
  if (type === 'story' && !INSTAGRAM_IMAGE_TYPES.has(types[0]) && !INSTAGRAM_VIDEO_TYPES.has(types[0])) {
    throw new AppError(400, 'Stories aceitam imagem JPEG ou vídeo MP4/MOV.');
  }
  if (type === 'carousel' && types.some((mime) => !INSTAGRAM_IMAGE_TYPES.has(mime) && !INSTAGRAM_VIDEO_TYPES.has(mime))) {
    throw new AppError(400, 'Carrosséis aceitam somente imagens JPEG e vídeos MP4/MOV.');
  }
}

async function loadPublicationMedia(userId, storeId, ids, type, scheduled) {
  if (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(Number(id)) || Number(id) < 1)) {
    throw new AppError(400, 'Selecione arquivos válidos da sua biblioteca.');
  }
  const uniqueIds = [...new Set(ids.map(Number))];
  if (uniqueIds.length !== ids.length) throw new AppError(400, 'Uma mídia não pode aparecer duas vezes na publicação.');
  const assets = uniqueIds.length ? await prisma.marketingAsset.findMany({
    where: { id: { in: uniqueIds }, userId, storeId },
    select: ASSET_SELECT,
  }) : [];
  if (assets.length !== uniqueIds.length) throw new AppError(400, 'Uma das mídias selecionadas não está disponível nesta loja.');
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  const orderedAssets = uniqueIds.map((id) => assetById.get(id));
  await validatePublicationMedia(orderedAssets, type, scheduled);
  return orderedAssets;
}

async function loadPublicationCover(userId, storeId, id, type) {
  if (id === null || id === undefined || id === '') return null;
  if (type !== 'reel') throw new AppError(400, 'A capa personalizada está disponível apenas para Reels.');
  const assetId = Number(id);
  const asset = Number.isSafeInteger(assetId) && assetId > 0
    ? await prisma.marketingAsset.findFirst({
      where: { id: assetId, userId, storeId },
      select: ASSET_SELECT,
    })
    : null;
  if (!asset || asset.mimeType !== 'image/jpeg') {
    throw new AppError(400, 'A capa do Reel precisa ser uma imagem JPEG da biblioteca desta loja.');
  }
  return asset;
}

function cleanPublicationFields(body, current = null) {
  const type = String(body.type ?? current?.type ?? 'image');
  if (!TYPES.has(type)) throw new AppError(400, 'Escolha imagem, carrossel, Reel ou Story.');
  const caption = String(body.caption ?? current?.caption ?? '').trim();
  const locationId = String(body.locationId ?? current?.locationId ?? '').trim();
  const altText = String(body.altText ?? current?.altText ?? '').trim();
  const userTags = cleanTags(body.userTags ?? current?.userTags ?? []);
  if (caption.length > 2200 || altText.length > 1000 || locationId.length > 100 || locationId && !/^\d+$/.test(locationId)) {
    throw new AppError(400, 'Confira a legenda, descrição alternativa e ID numérico da localização.');
  }
  if (type === 'story' && (caption || locationId || altText)) {
    throw new AppError(400, 'Stories não aceitam legenda, localização ou descrição alternativa pela API do Instagram.');
  }
  if (type === 'carousel' && userTags.length) throw new AppError(400, 'O Instagram não oferece marcações de perfis em carrosséis pela API.');
  if (type === 'reel' && altText) throw new AppError(400, 'A descrição alternativa está disponível apenas para posts de imagem.');
  return { type, caption, locationId: locationId || null, altText: altText || null, userTags };
}

async function persistPublicationMedia(tx, publicationId, assets) {
  await tx.marketingPublicationMedia.deleteMany({ where: { publicationId } });
  if (assets.length) {
    await tx.marketingPublicationMedia.createMany({
      data: assets.map((asset, position) => ({ publicationId, assetId: asset.id, position })),
    });
  }
}

async function fullPublication(userId, storeId, publicationId) {
  if (!Number.isSafeInteger(publicationId) || publicationId < 1) throw new AppError(404, 'Publicação não encontrada.');
  const publication = await prisma.marketingPublication.findFirst({
    where: { id: publicationId, userId, storeId },
    include: {
      coverAsset: { select: ASSET_SELECT },
      media: { orderBy: { position: 'asc' }, include: { asset: { select: ASSET_SELECT } } },
    },
  });
  if (!publication) throw new AppError(404, 'Publicação não encontrada.');
  return publication;
}

router.use((req, _res, next) => {
  if (!limitsFor(req.user).tabs.includes('marketing')) {
    throw new AppError(403, 'O menu Marketing não está disponível no seu plano.', 'TAB_NOT_IN_PLAN');
  }
  next();
});

router.get('/', async (req, res) => {
  const storeId = await scopeFor(req);
  const userId = req.user.id;
  const [accounts, posts] = await Promise.all([
    prisma.aiInstagramAccount.findMany({ where: { userId, storeId }, orderBy: { username: 'asc' } }),
    prisma.marketingPublication.findMany({
      where: { userId, storeId },
      orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'desc' }],
      take: 200,
      include: {
        coverAsset: { select: ASSET_SELECT },
        media: { orderBy: { position: 'asc' }, include: { asset: { select: ASSET_SELECT } } },
      },
    }),
  ]);
  res.json({
    accounts: accounts.map((account) => safeInstagramAccount(account)),
    publications: posts.map(publicationDto),
    instagramConfigured: Boolean(config.instagram.appId && config.instagram.appSecret),
  });
});

router.get('/assets', async (req, res) => {
  const storeId = await scopeFor(req);
  const userId = req.user.id;
  const requestedPage = Number(req.query.page || 1);
  if (!Number.isSafeInteger(requestedPage) || requestedPage < 1) {
    throw new AppError(400, 'A página da biblioteca é inválida.');
  }
  const folder = String(req.query.folder || 'all');
  if (folder !== 'all' && folder !== '__unfiled' && folder.length > 80) {
    throw new AppError(400, 'O nome da pasta é inválido.');
  }
  const where = {
    userId,
    storeId,
    ...(folder === '__unfiled' ? { folderName: '' } : folder !== 'all' ? { folderName: folder } : {}),
  };
  const total = await prisma.marketingAsset.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / ASSET_PAGE_SIZE));
  const page = Math.min(requestedPage, pageCount);
  const [assets, folders] = await Promise.all([
    prisma.marketingAsset.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * ASSET_PAGE_SIZE,
      take: ASSET_PAGE_SIZE,
      select: ASSET_SELECT,
    }),
    prisma.marketingAsset.findMany({
      where: { userId, storeId, folderName: { not: '' } },
      select: { folderName: true },
      distinct: ['folderName'],
      orderBy: { folderName: 'asc' },
    }),
  ]);
  res.json({
    assets: assets.map(assetDto),
    folders: folders.map(({ folderName }) => folderName),
    pagination: { page, pageCount, pageSize: ASSET_PAGE_SIZE, total },
  });
});

router.post('/instagram/connect', async (req, res) => {
  const storeId = await scopeFor(req);
  const store = req.shopUser?.store || (storeId
    ? await prisma.store.findFirst({ where: { id: storeId, userId: req.owner?.id || req.user.id }, select: { slug: true } })
    : null);
  const returnPath = req.shopUser
    ? instagramAppReturnPath({ slug: store?.slug || '', tab: 'marketing', customDomain: req.customDomain?.host })
    : store
      ? `/marketing?store=${encodeURIComponent(String(storeId))}`
      : '/marketing';
  const url = await beginInstagramOAuth({ userId: req.user.id, storeId, returnPath, requirePublishing: true });
  res.json({ url });
});

router.delete('/instagram/:id', async (req, res) => {
  await disconnectInstagramAccount(req.user.id, await scopeFor(req), Number(req.params.id));
  res.json({ ok: true });
});

router.post('/assets', async (req, res) => {
  const { mimeType, data } = decodeUpload(req.body, req.get('content-type'));
  const asset = await prisma.marketingAsset.create({
    data: {
      userId: req.user.id,
      storeId: await scopeFor(req),
      name: String((Buffer.isBuffer(req.body) ? req.query?.name : req.body?.name) || 'Mídia').trim().slice(0, 120) || 'Mídia',
      mimeType,
      size: data.length,
      data,
    },
    select: ASSET_SELECT,
  });
  res.status(201).json({ asset: assetDto(asset) });
});

router.patch('/assets/:id', async (req, res) => {
  const asset = await ownedAsset(req.user.id, await scopeFor(req), req.params.id);
  const folderName = String(req.body?.folderName ?? '').trim();
  if (folderName.length > 80 || /[\u0000-\u001f\u007f]/.test(folderName)) {
    throw new AppError(400, 'O nome da pasta deve ter até 80 caracteres.');
  }
  const updated = await prisma.marketingAsset.update({
    where: { id: asset.id },
    data: { folderName },
    select: ASSET_SELECT,
  });
  res.json({ asset: assetDto(updated) });
});

router.get('/assets/:id/download', async (req, res) => {
  const asset = await ownedAsset(req.user.id, await scopeFor(req), req.params.id);
  const filename = String(asset.name || 'midia').replace(/[\r\n"\\/]/g, '_').slice(0, 180) || 'midia';
  const encodedFilename = encodeURIComponent(filename).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  res.set({
    'Content-Type': asset.mimeType,
    'Content-Length': String(asset.data.length),
    'Content-Disposition': `attachment; filename*=UTF-8''${encodedFilename}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(asset.data);
});

router.delete('/assets/:id', async (req, res) => {
  const asset = await ownedAsset(req.user.id, await scopeFor(req), req.params.id);
  await prisma.$transaction(async (tx) => {
    const references = await tx.marketingPublicationMedia.findMany({
      where: { assetId: asset.id },
      select: { publication: { select: { status: true } } },
    });
    const coverReferences = await tx.marketingPublication.findMany({
      where: { coverAssetId: asset.id },
      select: { status: true },
    });
    if (references.some(({ publication }) => ACTIVE_PUBLICATION_STATUSES.has(publication.status))
      || coverReferences.some(({ status }) => ACTIVE_PUBLICATION_STATUSES.has(status))) {
      throw new AppError(409, 'Esta mídia está em um rascunho ou agendamento ativo. Remova-a da publicação antes de apagar o arquivo.');
    }
    await tx.marketingPublicationMedia.deleteMany({ where: { assetId: asset.id } });
    await tx.marketingAsset.delete({ where: { id: asset.id } });
  });
  res.json({ ok: true });
});

router.post('/publications', async (req, res) => {
  const storeId = await scopeFor(req);
  const userId = req.user.id;
  const fields = cleanPublicationFields(req.body);
  const scheduledAt = cleanScheduledAt(req.body?.scheduledAt);
  const assets = await loadPublicationMedia(userId, storeId, req.body?.assetIds || [], fields.type, scheduledAt);
  const coverAsset = await loadPublicationCover(userId, storeId, req.body?.coverAssetId, fields.type);
  const instagramAccountId = req.body?.instagramAccountId ? Number(req.body.instagramAccountId) : null;
  if (instagramAccountId !== null && (!Number.isSafeInteger(instagramAccountId) || instagramAccountId < 1)) {
    throw new AppError(400, 'Conta do Instagram inválida.');
  }
  if (scheduledAt && !instagramAccountId) throw new AppError(400, 'Selecione uma conta do Instagram antes de agendar.');
  if (scheduledAt) {
    const account = await ownedAccount(userId, storeId, instagramAccountId);
    if (!account.permissions.includes('instagram_business_content_publish')) {
      throw new AppError(403, 'Reconecte o Instagram para autorizar a permissão de publicação.', 'INSTAGRAM_PUBLISH_PERMISSION');
    }
  }
  const publication = await prisma.$transaction(async (tx) => {
    const created = await tx.marketingPublication.create({
      data: {
        userId,
        storeId,
        instagramAccountId,
        coverAssetId: coverAsset?.id ?? null,
        ...fields,
        isAiGenerated: false,
        status: scheduledAt ? 'scheduled' : 'draft',
        scheduledAt,
      },
    });
    await persistPublicationMedia(tx, created.id, assets);
    return created;
  });
  res.status(201).json({ publication: await fullPublication(userId, storeId, publication.id).then(publicationDto) });
});

router.patch('/publications/:id', async (req, res) => {
  const storeId = await scopeFor(req);
  const current = await fullPublication(req.user.id, storeId, Number(req.params.id));
  if (['publishing', 'published', 'cancelled'].includes(current.status)) {
    throw new AppError(409, 'Esta publicação não pode mais ser editada.');
  }
  const body = asObject(req.body);
  const fields = cleanPublicationFields(body, current);
  const scheduledAt = body.scheduledAt === undefined ? current.scheduledAt : cleanScheduledAt(body.scheduledAt);
  const accountId = body.instagramAccountId === undefined
    ? current.instagramAccountId
    : body.instagramAccountId ? Number(body.instagramAccountId) : null;
  if (accountId !== null && (!Number.isSafeInteger(accountId) || accountId < 1)) throw new AppError(400, 'Conta do Instagram inválida.');
  if (scheduledAt && !accountId) throw new AppError(400, 'Selecione uma conta do Instagram antes de agendar.');
  if (scheduledAt) {
    const account = await ownedAccount(req.user.id, storeId, accountId);
    if (!account.permissions.includes('instagram_business_content_publish')) {
      throw new AppError(403, 'Reconecte o Instagram para autorizar a permissão de publicação.', 'INSTAGRAM_PUBLISH_PERMISSION');
    }
  }
  const assets = body.assetIds === undefined
    ? current.media.map(({ asset }) => asset)
    : await loadPublicationMedia(req.user.id, storeId, body.assetIds, fields.type, scheduledAt);
  const requestedCoverAssetId = body.coverAssetId === undefined
    ? fields.type === 'reel' ? current.coverAssetId : null
    : body.coverAssetId;
  const coverAsset = await loadPublicationCover(req.user.id, storeId, requestedCoverAssetId, fields.type);
  await validatePublicationMedia(assets, fields.type, scheduledAt);
  await prisma.$transaction(async (tx) => {
    await tx.marketingPublication.update({
      where: { id: current.id },
      data: {
        ...fields,
        instagramAccountId: accountId,
        coverAssetId: coverAsset?.id ?? null,
        isAiGenerated: current.isAiGenerated,
        scheduledAt,
        status: scheduledAt ? 'scheduled' : 'draft',
        leaseUntil: null,
        lastError: '',
      },
    });
    if (body.assetIds !== undefined) await persistPublicationMedia(tx, current.id, assets);
  });
  res.json({ publication: await fullPublication(req.user.id, storeId, current.id).then(publicationDto) });
});

router.delete('/publications/:id', async (req, res) => {
  const storeId = await scopeFor(req);
  const publication = await fullPublication(req.user.id, storeId, Number(req.params.id));
  if (!['draft', 'scheduled', 'failed'].includes(publication.status)) throw new AppError(409, 'Esta publicação não pode ser cancelada.');
  await prisma.marketingPublication.update({
    where: { id: publication.id },
    data: { status: 'cancelled', scheduledAt: null, leaseUntil: null },
  });
  res.json({ ok: true });
});

router.post('/publications/:id/publish', async (req, res) => {
  const storeId = await scopeFor(req);
  const publication = await fullPublication(req.user.id, storeId, Number(req.params.id));
  if (!['draft', 'failed'].includes(publication.status)) throw new AppError(409, 'Esta publicação já está na fila ou foi concluída.');
  if (!publication.instagramAccountId) throw new AppError(400, 'Selecione uma conta profissional do Instagram.');
  await validatePublicationMedia(publication.media.map(({ asset }) => asset), publication.type, true);
  const account = await ownedAccount(req.user.id, storeId, publication.instagramAccountId);
  if (!account.permissions.includes('instagram_business_content_publish')) {
    throw new AppError(403, 'Reconecte o Instagram para autorizar a permissão de publicação.', 'INSTAGRAM_PUBLISH_PERMISSION');
  }
  await prisma.marketingPublication.update({
    where: { id: publication.id },
    data: { status: 'scheduled', scheduledAt: new Date(), lastError: '' },
  });
  try {
    await publishMarketingPublication(publication.id, req.user.id, storeId);
  } catch (error) {
    res.status(502).json({ error: error.message || 'Não foi possível publicar no Instagram.' });
    return;
  }
  res.json({ publication: await fullPublication(req.user.id, storeId, publication.id).then(publicationDto) });
});

publicMarketingRouter.get('/media/:id/:expiresAt/:signature', async (req, res) => {
  const { id, expiresAt, signature } = req.params;
  if (!verifyMarketingMediaSignature(id, expiresAt, signature)) throw new AppError(404, 'Mídia não encontrada.');
  const asset = await prisma.marketingAsset.findUnique({
    where: { id: Number(id) },
    select: { data: true, mimeType: true, size: true },
  });
  if (!asset) throw new AppError(404, 'Mídia não encontrada.');
  res.set({
    'Content-Type': asset.mimeType,
    'Content-Length': String(asset.size),
    'Content-Disposition': 'inline',
    'Cache-Control': 'private, max-age=3600',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
  }).send(asset.data);
});

export default router;
