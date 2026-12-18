import { Router } from 'express';
import crypto from 'node:crypto';
import { prisma } from '../prisma.js';
import { AppError, normalizePhone } from '../utils/helpers.js';
import { cleanCatalogConfig, defaultCatalogConfig, publicProduct } from '../utils/catalog.js';
import { cleanPortfolioDoc } from '../utils/portfolio.js';
import { config } from '../config.js';
import { decrypt } from '../utils/secret.js';
import { orderDTO, quoteShipping } from '../services/orders.js';
import { changeOrderStock, hasDeductedOrderStock } from '../services/order-stock.js';
import { storeScope } from '../utils/store.js';
import { emitApiWebhook } from '../services/api-webhooks.js';
import * as whatsapp from '../services/whatsapp.js';
import { dateRange, importedDate } from '../utils/date-range.js';
import { assertPin } from '../utils/pin.js';
import { ensureDefaultStockFlow, resolveStockFlow, shouldUseDefaultPosStockFlow } from '../services/inventory.js';
import { workspaceEmailFor } from '../services/workspace.js';
import { notifyAiPaymentConfirmed } from '../services/catalog-payments.js';
import { notifyPortfolioNotice } from '../services/portfolio-push.js';
import { buildSalesBreakdown } from '../utils/catalog-sales.js';
import { selectDiscountPriceOption } from '../../shared/price-tiers.js';

// Catálogo digital do usuário: configuração de entregas/frete e a lista de pedidos.
const router = Router();
const customerScopeKey = (storeId) => storeId === null ? 'main' : `store:${storeId}`;
const PAID_ORDER_VISIBLE_DAYS = 30;

function orderWhere(userId, filters = {}, { archived = false, paid = false, onlyNew = false, reserved = false, includeStatus = true, includeText = true, storeId = null, matchingLabelPhones = [] } = {}) {
  const where = { userId, storeId, deletedAt: archived ? { not: null } : null };
  if (paid) where.paymentStatus = 'paid';
  else if (reserved) {
    where.source = 'pdv';
    where.paymentStatus = { not: 'paid' };
  } else if (onlyNew) {
    where.status = 'novo';
    where.paymentStatus = { not: 'paid' };
  } else if (includeStatus && (filters.status === 'novo' || filters.status === 'atendido')) where.status = filters.status;
  if (filters.deliveryType === 'retirada' || filters.deliveryType === 'excursao' || filters.deliveryType === 'motoboy' || filters.deliveryType === 'correios') where.deliveryType = filters.deliveryType;
  if (filters.source === 'pdv' || filters.source === 'catalog' || filters.source === 'ai') where.source = filters.source;
  const requestedDays = filters.days === undefined ? config.orderRetentionDays : reportDays(filters.days);
  const dateField = paid ? 'paidAt' : 'createdAt';
  const range = dateRange(filters, dateField);
  if (range[dateField]) where[dateField] = range[dateField];
  else if (requestedDays) where[dateField] = { gte: new Date(Date.now() - requestedDays * 86400000) };
  if (paid) {
    const cutoff = new Date(Date.now() - PAID_ORDER_VISIBLE_DAYS * 86400000);
    const dateFilter = where.paidAt || {};
    where.paidAt = { ...dateFilter, gte: dateFilter.gte && dateFilter.gte > cutoff ? dateFilter.gte : cutoff };
  }
  const q = includeText ? String(filters.q || '').trim() : '';
  if (q) where.OR = [
    { customerName: { contains: q, mode: 'insensitive' } },
    { customerPhone: { contains: q.replace(/\D/g, '') || '§' } },
    { code: { contains: q.toUpperCase() } },
    ...(matchingLabelPhones.length ? [{ customerPhone: { in: matchingLabelPhones } }] : []),
  ];
  return where;
}

function reportDays(value) {
  const days = Number(value);
  return Number.isSafeInteger(days) && days >= 0 && days <= 3650 ? days : 30;
}

async function customerReport(userId, storeId, scopeKey, days, filters = {}) {
  const range = dateRange(filters, 'createdAt').createdAt;
  const createdAt = range || (days ? { gte: new Date(Date.now() - days * 86400000) } : undefined);
  const periodWhere = createdAt ? { createdAt } : {};
  const [profiles, profileCount, purchases, paidSales, overallSales] = await Promise.all([
    prisma.orderCustomerProfile.findMany({ where: { userId, scopeKey }, orderBy: { updatedAt: 'desc' } }),
    prisma.orderCustomerProfile.count({ where: { userId, scopeKey } }),
    prisma.orderStrategyRecord.groupBy({
      by: ['customerPhone'],
      where: { userId, storeId, ...periodWhere },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
    prisma.orderStrategyRecord.groupBy({
      by: ['customerPhone'],
      where: { userId, storeId, paid: true, ...periodWhere },
      _sum: { totalCents: true },
      _avg: { totalCents: true },
      _count: { _all: true },
    }),
    prisma.orderStrategyRecord.aggregate({
      where: { userId, storeId, paid: true, ...periodWhere },
      _sum: { totalCents: true },
    }),
  ]);
  const purchaseByPhone = new Map(purchases.map((row) => [row.customerPhone, row]));
  const salesByPhone = new Map(paidSales.map((row) => [row.customerPhone, row]));
  const customers = profiles.map((profile) => {
    const purchase = purchaseByPhone.get(profile.customerPhone);
    const sales = salesByPhone.get(profile.customerPhone);
    return {
      phone: profile.customerPhone,
      name: profile.customerName,
      labels: profile.labels,
      notes: profile.notes,
      orders: purchase?._count._all || 0,
      totalCents: sales?._sum.totalCents || 0,
      averageCents: Math.round(sales?._avg.totalCents || 0),
      lastOrderAt: purchase?._max.createdAt?.getTime() || null,
    };
  });
  const buyingCustomers = customers.filter((customer) => customer.orders > 0).length;
  const recurringCustomers = customers.filter((customer) => customer.orders > 1).length;
  const oneTimeCustomers = customers.filter((customer) => customer.orders === 1).length;
  return {
    customers,
    totalCustomers: profileCount,
    buyingCustomers,
    recurringCustomers,
    oneTimeCustomers,
    nonBuyingCustomers: Math.max(0, profileCount - buyingCustomers),
    salesCents: overallSales._sum.totalCents || 0,
    days,
  };
}

async function orderDtosWithImages(rows, userId, storeId, includeProductMetadata = false) {
  const productIds = [...new Set(rows.flatMap((order) => (order.items || [])
    .filter((item) => includeProductMetadata || !Object.prototype.hasOwnProperty.call(item, 'photoUrl'))
    .map((item) => Number(item.productId))
    .filter((id) => Number.isSafeInteger(id) && id > 0)))];
  if (!productIds.length) return rows.map(orderDTO);

  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, userId, storeId },
    select: {
      id: true,
      category: true,
      barcode: true,
      images: {
        select: { id: true, position: true, isPrimary: true, label: true, size: true, color: true, colorHex: true, barcode: true, priceCents: true, stockQuantity: true, mime: true, externalUrl: true },
        orderBy: { position: 'asc' },
      },
    },
  });
  const productsById = new Map(products.map((product) => [String(product.id), publicProduct(product)]));
  return rows.map((row) => {
    const order = orderDTO(row);
    return {
      ...order,
      items: (order.items || []).map((item) => {
        const product = productsById.get(String(item.productId));
        if (!product) return item;
        const imageId = Number(item.imageId);
        const image = product.images.find((candidate) => Number(candidate.id) === imageId)
          || (Number(product.mainImage?.id) === imageId ? product.mainImage : null);
        const photoUrl = item.photoUrl || image?.url || product.mainImage?.url || product.images.find((candidate) => candidate.url)?.url || '';
        return {
          ...item,
          photoUrl,
          ...(includeProductMetadata ? {
            barcode: image?.barcode || product.barcode || '',
            category: product.category || '',
          } : {}),
        };
      }),
    };
  });
}

async function loadSettings(userId, storeId = null) {
  if (storeId) {
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { config: true } });
    const row = await prisma.catalogSettings.findUnique({ where: { userId } });
    return { cfg: { ...defaultCatalogConfig(), ...(store?.config || {}) }, token: config.geo.superfreteToken || decrypt(row?.superfrete) };
  }
  const row = await prisma.catalogSettings.findUnique({ where: { userId } });
  return { cfg: { ...defaultCatalogConfig(), ...(row?.config || {}) }, token: config.geo.superfreteToken || decrypt(row?.superfrete) };
}

const tokenInfo = (token) => ({ hasSuperfreteToken: Boolean(config.geo.superfreteToken || token) });

async function mainPortfolioForSettings(req) {
  const storeId = await storeScope(req);
  const portfolio = await prisma.portfolio.findFirst({
    where: { userId: req.user.id, storeId, isMain: true },
  });
  if (!portfolio) throw new AppError(404, 'A página principal do site ainda não foi criada.');
  return { portfolio, storeId };
}

router.get('/settings/branding', async (req, res) => {
  const { portfolio } = await mainPortfolioForSettings(req);
  res.json({ portfolio: { id: portfolio.id, data: portfolio.data } });
});

router.put('/settings/branding', async (req, res) => {
  const { portfolio, storeId } = await mainPortfolioForSettings(req);
  const rawBranding = req.body?.branding;
  if (!rawBranding || typeof rawBranding !== 'object' || Array.isArray(rawBranding)) {
    throw new AppError(400, 'Configurações de identidade visual inválidas.');
  }
  const cleanBranding = cleanPortfolioDoc({ v: 2, elements: [], branding: rawBranding }, 'site').branding;
  const cleanedPage = cleanPortfolioDoc(portfolio.data, portfolio.kind);
  const data = { ...cleanedPage, branding: cleanBranding };
  const previousNotices = new Map((Array.isArray(portfolio.data?.branding?.notices) ? portfolio.data.branding.notices : [])
    .map((notice) => [notice.id, `${notice.title}\n${notice.message}`]));
  const noticesToSend = cleanBranding.notices.filter((notice) =>
    previousNotices.get(notice.id) !== `${notice.title}\n${notice.message}`);
  const saved = await prisma.portfolio.update({
    where: { id: portfolio.id },
    data: { data },
    select: { id: true, data: true, published: true },
  });

  let pushNotifications;
  if (saved.published && noticesToSend.length) {
    const store = storeId ? await prisma.store.findUnique({ where: { id: storeId }, select: { slug: true } }) : null;
    const userSlug = store?.slug || req.user.portfolioSlug;
    const pageQuery = `u=${encodeURIComponent(userSlug)}`;
    pushNotifications = { configured: true, subscribers: 0, sent: 0, failed: 0 };
    for (const notice of noticesToSend) {
      try {
        const result = await notifyPortfolioNotice({
          portfolioId: saved.id,
          notice,
          siteName: cleanBranding.siteName || portfolio.data?.branding?.siteName || req.user.name || portfolio.name,
          iconUrl: `/api/public/portfolio/icon?${pageQuery}`,
        });
        pushNotifications.configured = pushNotifications.configured && result.configured;
        pushNotifications.subscribers += result.subscribers;
        pushNotifications.sent += result.sent;
        pushNotifications.failed += result.failed;
      } catch (error) {
        pushNotifications.failed += 1;
        console.error('[catalog] página salva, mas falhou ao enviar aviso push:', error.message);
      }
    }
  }
  res.json({
    portfolio: { id: saved.id, data: saved.data },
    ...(pushNotifications ? { pushNotifications } : {}),
  });
});

router.get('/settings', async (req, res) => {
  const storeId = await storeScope(req);
  const { cfg, token } = await loadSettings(req.user.id, storeId);
  res.json({ config: cfg, ...tokenInfo(token) });
});

router.put('/settings', async (req, res) => {
  const b = req.body || {};
  const storeId = await storeScope(req);
  const current = await loadSettings(req.user.id, storeId);
  const token = current.token;
  const cfg = cleanCatalogConfig(b.config, { hasToken: Boolean(config.geo.superfreteToken || token) });
  if (cfg.orderNotifications.enabled) {
    const workspace = req.shopUser && storeId !== null
      ? await prisma.user.findUnique({ where: { email: workspaceEmailFor(storeId) }, select: { id: true } })
      : null;
    const primaryInstanceId = cfg.orderNotifications.instanceId;
    let instance = null;
    if (primaryInstanceId && req.shopUser && storeId !== null) {
      if (workspace) {
        instance = await prisma.instance.findFirst({
          where: { id: primaryInstanceId, userId: workspace.id, purpose: 'envio', storeId },
        });
      }
    } else if (primaryInstanceId) {
      instance = await prisma.instance.findFirst({
        where: {
          id: primaryInstanceId, userId: req.user.id, purpose: 'envio',
          storeId: null,
        },
      });
    }
    const previousInstanceId = current.cfg.orderNotifications?.instanceId;
    if (!instance && primaryInstanceId && storeId !== null && primaryInstanceId === previousInstanceId) {
      instance = await prisma.instance.findFirst({
        where: { id: primaryInstanceId, userId: req.user.id, purpose: 'envio', storeId: null },
      });
    }
    if (primaryInstanceId && !instance) {
      throw new AppError(400, storeId === null
        ? 'Selecione uma instância de WhatsApp da conta.'
        : 'Selecione uma instância de WhatsApp da conta do administrador.');
    }
    if ((!instance || await whatsapp.getState(instance) !== 'open') && !cfg.orderNotifications.fallbackEnabled) {
      throw new AppError(400, storeId === null
        ? 'Selecione uma instância de WhatsApp conectada da conta.'
        : 'Selecione uma instância de WhatsApp conectada da conta do administrador.');
    }
    if (cfg.orderNotifications.fallbackEnabled) {
      if (storeId === null) throw new AppError(400, 'A instância reserva só pode ser configurada para uma loja.');
      const fallback = await prisma.instance.findFirst({
        where: { id: cfg.orderNotifications.fallbackInstanceId, userId: req.user.id, purpose: 'envio', storeId: null },
      });
      if (cfg.orderNotifications.fallbackInstanceId === cfg.orderNotifications.instanceId
        || !fallback || await whatsapp.getState(fallback) !== 'open') {
        throw new AppError(400, 'Selecione uma instância conectada da conta do administrador como reserva.');
      }
    }
  }
  if (storeId) await prisma.store.update({
    where: { id: storeId },
    data: { config: { ...cfg, catalogEnabled: current.cfg.catalogEnabled !== false } },
  });
  else await prisma.catalogSettings.upsert({ where: { userId: req.user.id }, create: { userId: req.user.id, config: cfg }, update: { config: cfg } });
  res.json({ config: cfg, ...tokenInfo(token) });
});

// "Testar frete": simula com a configuração salva para um CEP de exemplo.
router.post('/settings/test-shipping', async (req, res) => {
  const { cfg, token } = await loadSettings(req.user.id, await storeScope(req));
  if (!cfg.correios.enabled) throw new AppError(400, 'Ative e salve as configurações dos Correios antes de testar.');
  const q = await quoteShipping({ cfg, token }, 'correios', { zip: req.body?.zip }, 0);
  res.json({ options: q.options, provider: 'SuperFrete' });
});

const defaultReceipt = { enabled: false, storeName: '', document: '', address: '', phone: '', footer: '' };
const posReceipt = (value) => {
  const body = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  if (typeof body.enabled !== 'boolean') throw new AppError(400, 'Informe se a impressão do comprovante está habilitada.');
  const fields = { storeName: 120, document: 40, address: 240, phone: 30, footer: 300 };
  const receipt = { enabled: body.enabled };
  for (const [field, max] of Object.entries(fields)) {
    if (body[field] !== undefined && typeof body[field] !== 'string') throw new AppError(400, 'Dados do comprovante inválidos.');
    receipt[field] = String(body[field] || '').trim().slice(0, max);
  }
  return receipt;
};
const posCents = (value, label, { allowZero = false } = {}) => {
  const cents = Number(value);
  if (!Number.isSafeInteger(cents) || cents < (allowZero ? 0 : 1) || cents > 1_000_000_000) throw new AppError(400, `${label} inválido.`);
  return cents;
};
const POS_LAYOUT_FIELDS = [
  'customerName', 'customerPhone', 'notes', 'discount', 'surcharge', 'paymentMethod',
  'cashReceived', 'mixedFirst', 'mixedAmount', 'mixedSecond',
];
const DEFAULT_POS_LAYOUT = Object.fromEntries(POS_LAYOUT_FIELDS.map((field) => [
  field,
  { width: ['customerName', 'customerPhone'].includes(field) ? 'half' : 'full', size: 'normal' },
]));
function cleanPosLayout(value = {}) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return Object.fromEntries(POS_LAYOUT_FIELDS.map((field) => {
    const item = source[field] && typeof source[field] === 'object' ? source[field] : {};
    return [field, {
      width: item.width === undefined || item.width === null
        ? DEFAULT_POS_LAYOUT[field].width
        : item.width === 'half' || (Number.isInteger(item.width) && item.width <= 6) ? 'half' : 'full',
      size: ['compact', 'normal', 'large'].includes(item.size) ? item.size : 'normal',
    }];
  }));
}

function cleanRomaneioSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError(400, 'A configuração do romaneio é inválida.');
  return value;
}

router.get('/pos/settings', async (req, res) => {
  const storeId = await storeScope(req);
  const scopeKey = customerScopeKey(storeId);
  const settings = await prisma.posSettings.findUnique({ where: { userId_scopeKey: { userId: req.user.id, scopeKey } } });
  const store = storeId ? await prisma.store.findUnique({ where: { id: storeId }, select: { name: true } }) : null;
  const receipt = { ...defaultReceipt, ...(settings?.receipt || {}) };
  if (!receipt.storeName) receipt.storeName = store?.name || req.user.name;
  res.json({ receipt, layout: cleanPosLayout(settings?.layout), romaneio: settings?.romaneio || {} });
});

router.put('/pos/settings', async (req, res) => {
  const storeId = await storeScope(req);
  const scopeKey = customerScopeKey(storeId);
  const current = await prisma.posSettings.findUnique({ where: { userId_scopeKey: { userId: req.user.id, scopeKey } } });
  const receipt = req.body?.receipt === undefined ? current?.receipt || defaultReceipt : posReceipt(req.body.receipt);
  const layout = req.body?.layout === undefined ? cleanPosLayout(current?.layout) : cleanPosLayout(req.body.layout);
  const romaneio = req.body?.romaneio === undefined ? current?.romaneio || {} : cleanRomaneioSettings(req.body.romaneio);
  await prisma.posSettings.upsert({
    where: { userId_scopeKey: { userId: req.user.id, scopeKey } },
    create: { userId: req.user.id, storeId, scopeKey, receipt, layout, romaneio },
    update: { receipt, layout, romaneio },
  });
  res.json({ receipt, layout, romaneio });
});

router.post('/pos/checkout', async (req, res) => {
  const storeId = await storeScope(req);
  const body = req.body || {};
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 60) throw new AppError(400, 'Adicione de 1 a 60 itens ao carrinho.');
  const lines = body.items.map((line) => {
    const productId = Number(line?.productId);
    const qty = Number(line?.qty);
    const imageId = line?.imageId === null || line?.imageId === undefined ? null : Number(line.imageId);
    const priceOptionId = line?.priceOptionId === null || line?.priceOptionId === undefined ? null : Number(line.priceOptionId);
    if (!Number.isSafeInteger(productId) || productId < 1 || !Number.isSafeInteger(qty) || qty < 1 || qty > 1000
      || (imageId !== null && (!Number.isSafeInteger(imageId) || imageId < 1))
      || (priceOptionId !== null && (!Number.isSafeInteger(priceOptionId) || priceOptionId < 1))) throw new AppError(400, 'Um dos itens do carrinho é inválido.');
    return { productId, qty, imageId, priceOptionId };
  });
  const productIds = [...new Set(lines.map((line) => line.productId))];
  const paymentTypes = new Set(['dinheiro', 'cartao', 'pix']);
  const reserved = body.reserved === true;
  const rawPayments = Array.isArray(body.payments) ? body.payments : [];
  if (!reserved && (rawPayments.length < 1 || rawPayments.length > 3)) throw new AppError(400, 'Informe a forma de pagamento.');
  const payments = rawPayments.map((payment) => {
    if (!paymentTypes.has(payment?.method)) throw new AppError(400, 'Forma de pagamento inválida.');
    const amountCents = posCents(payment.amountCents, 'Valor do pagamento');
    const receivedCents = payment.method === 'dinheiro' ? posCents(payment.receivedCents ?? amountCents, 'Valor recebido') : amountCents;
    if (receivedCents < amountCents) throw new AppError(400, 'O valor recebido em dinheiro não cobre o pagamento.');
    return { method: payment.method, amountCents, receivedCents };
  });
  if (!reserved && new Set(payments.map((payment) => payment.method)).size !== payments.length) throw new AppError(400, 'Não repita a mesma forma de pagamento; consolide o valor.');
  const customerName = String(body.customerName || '').trim().slice(0, 120);
  const customerPhone = body.customerPhone ? normalizePhone(body.customerPhone) : '';
  if (body.customerPhone && !customerPhone) throw new AppError(400, 'Telefone do cliente inválido.');
  if (customerPhone && customerName.length < 2) throw new AppError(400, 'Informe o nome do cliente.');
  if (customerName && customerName.length < 2) throw new AppError(400, 'O nome do cliente deve ter ao menos 2 caracteres.');
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  if (notes.length > 2000) throw new AppError(400, 'As observações podem ter até 2.000 caracteres.');

  const order = await prisma.$transaction(async (tx) => {
    const defaultFlow = shouldUseDefaultPosStockFlow(req.shopUser, req.shopPerms?.includes('estoque'))
      ? await ensureDefaultStockFlow(tx, req.user.id, storeId)
      : null;
    if (defaultFlow && body.stockFlowId != null) throw new AppError(403, 'Seu acesso só permite usar o fluxo padrão de estoque.', 'FORBIDDEN');
    const allowedFlowIds = req.shopUser
      ? defaultFlow ? [defaultFlow.id] : req.shopUser.stockFlowIds
      : null;
    const stockFlow = await resolveStockFlow(tx, req.user.id, storeId, body.stockFlowId, allowedFlowIds);
    const products = await tx.product.findMany({
      where: {
        id: { in: productIds },
        userId: req.user.id,
        storeId,
        kind: 'produto',
        active: true,
        deletedAt: null,
        stockLevels: { some: { flowId: stockFlow.id, variantKey: 'product', isActive: true } },
      },
      include: {
        images: { select: { id: true, isPrimary: true, label: true, size: true, color: true, priceCents: true, stockQuantity: true } },
        priceOptions: { select: { id: true, label: true, priceCents: true, minQuantity: true, scope: true, minCartCents: true }, orderBy: { position: 'asc' } },
      },
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    if (products.length !== productIds.length) throw new AppError(409, 'Um produto não está mais disponível nesta loja.');
    const baseLines = lines.map((line) => {
      const product = byId.get(line.productId);
      const variations = product.images.filter((image) => !image.isPrimary);
      const image = line.imageId ? variations.find((row) => row.id === line.imageId) : null;
      if (line.imageId && !image) throw new AppError(409, `A variação escolhida de ${product.name} não está mais disponível.`);
      if (variations.length && !image) throw new AppError(400, `Escolha uma variação para ${product.name}.`);
      const baseCents = image?.priceCents ?? product.priceCents;
      if (!Number.isSafeInteger(baseCents) || baseCents < 1) throw new AppError(400, `${product.name} não possui preço para venda.`);
      return { ...line, product, image, baseCents };
    });
    const cartQty = baseLines.reduce((sum, line) => sum + line.qty, 0);
    const cartCents = baseLines.reduce((sum, line) => sum + line.baseCents * line.qty, 0);
    if (!Number.isSafeInteger(cartCents) || cartCents > 1_000_000_000) throw new AppError(400, 'O total do carrinho excede o limite permitido.');
    const productQty = new Map();
    for (const line of baseLines) productQty.set(line.productId, (productQty.get(line.productId) || 0) + line.qty);
    const items = baseLines.map((line) => {
      let unitCents = line.baseCents;
      const option = line.priceOptionId ? line.product.priceOptions.find((row) => row.id === line.priceOptionId) : null;
      if (line.priceOptionId && (!option || option.priceCents === null)) throw new AppError(400, `A forma de preço de ${line.product.name} não está disponível.`);
      if (option) {
        const eligible = option.scope === 'cart_quantity'
          ? cartQty >= option.minQuantity
          : option.scope === 'cart_value'
            ? cartCents >= option.minCartCents
            : (productQty.get(line.productId) || 0) >= option.minQuantity;
        if (!eligible) throw new AppError(400, `A condição para ${option.label} ainda não foi atingida.`);
        unitCents = option.priceCents;
      }
      const variation = line.image ? [line.image.label, line.image.size, line.image.color].filter(Boolean).join(' · ') : '';
      return {
        productId: line.product.id,
        ...(line.image ? { imageId: line.image.id } : {}),
        name: line.product.name,
        variation,
        qty: line.qty,
        unitCents,
        totalCents: unitCents * line.qty,
        stockTracked: Boolean(line.product.stockEnabled),
      };
    });
    const subtotalCents = items.reduce((sum, item) => sum + item.totalCents, 0);
    const discountCents = posCents(body.discountCents ?? 0, 'Desconto', { allowZero: true });
    const surchargeCents = posCents(body.surchargeCents ?? 0, 'Acréscimo', { allowZero: true });
    if (discountCents > subtotalCents) throw new AppError(400, 'O desconto não pode superar o subtotal.');
    const totalCents = subtotalCents - discountCents + surchargeCents;
    if (!Number.isSafeInteger(totalCents) || totalCents < 1 || totalCents > 1_000_000_000) throw new AppError(400, 'O total do pedido é inválido.');
    if (!reserved && payments.reduce((sum, payment) => sum + payment.amountCents, 0) !== totalCents) throw new AppError(400, 'A soma das formas de pagamento deve ser igual ao total do pedido.');
    const paymentMethod = reserved ? null : payments.length > 1 ? 'misto' : payments[0].method;
    const code = `PDV-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const displayName = customerName || 'Consumidor final';
    const stockOrder = { userId: req.user.id, storeId, stockFlowId: stockFlow.id, items };
    await changeOrderStock(tx, stockOrder, 'reserve');
    if (customerPhone) {
      const scopeKey = customerScopeKey(storeId);
      await tx.orderCustomerProfile.upsert({
        where: { userId_scopeKey_customerPhone: { userId: req.user.id, scopeKey, customerPhone } },
        create: { userId: req.user.id, scopeKey, customerPhone, customerName: displayName },
        update: { customerName: displayName },
      });
    }
    const created = await tx.order.create({
      data: {
        userId: req.user.id,
        storeId,
        stockFlowId: stockFlow.id,
        code,
        customerName: displayName,
        customerPhone,
        deliveryType: 'retirada',
        delivery: {
          name: 'Venda no caixa',
          address: 'PDV',
          pdvUserId: req.shopUser ? `store-user:${req.shopUser.id}` : `account-user:${req.user.id}`,
          pdvUserName: req.shopUser?.name || req.user.name || 'Administrador',
        },
        items,
        subtotalCents,
        shippingCents: 0,
        totalCents,
        discountCents,
        surchargeCents,
        notes,
        status: reserved ? 'novo' : 'atendido',
        stockReserved: items.some((item) => item.stockTracked),
        paymentStatus: reserved ? 'pending' : 'paid',
        paymentProvider: reserved ? null : 'manual',
        paymentMethod,
        paymentBreakdown: reserved ? null : payments,
        paidAt: reserved ? null : new Date(),
        source: 'pdv',
      },
    });
    await tx.orderStrategyRecord.create({
      data: { orderId: created.id, userId: req.user.id, storeId, customerPhone, totalCents, paid: !reserved, createdAt: created.createdAt },
    });
    return created;
  });
  emitApiWebhook({ userId: req.user.id, storeId, event: 'order.created', data: { order: orderDTO(order), source: 'pdv' } })
    .catch((error) => console.error(`[api-webhook] pedido PDV ${order.id}: ${error.message}`));
  res.status(201).json({ order: orderDTO(order) });
});

// ---------- Pedidos ----------
router.get('/orders', async (req, res) => {
  const view = String(req.query.view || '');
  const archived = view === 'log';
  const paid = view === 'paid';
  const onlyNew = view === 'new';
  const reserved = view === 'reserved';
  const storeId = await storeScope(req);
  const searchTerm = String(req.query.q || '').trim();
  const canSearchCustomerLabels = !req.shopUser || req.shopPerms.includes('clientes');
  const matchingLabelProfiles = searchTerm && canSearchCustomerLabels ? await prisma.$queryRaw`
    SELECT customer_phone AS "customerPhone"
    FROM order_customer_profiles
    WHERE user_id = ${req.user.id}
      AND scope_key = ${customerScopeKey(storeId)}
      AND EXISTS (
        SELECT 1 FROM unnest(labels) AS label(value)
        WHERE strpos(lower(value), lower(${searchTerm})) > 0
      )
  ` : [];
  const matchingLabelPhones = matchingLabelProfiles.map((profile) => profile.customerPhone);
  const where = orderWhere(req.user.id, req.query, { archived, paid, onlyNew, reserved, storeId, matchingLabelPhones });
  const statsWhere = orderWhere(req.user.id, req.query, { includeStatus: false, includeText: false, storeId });
  const freshWhere = orderWhere(req.user.id, req.query, { onlyNew: true, includeStatus: false, includeText: false, storeId });
  const paidWhere = orderWhere(req.user.id, req.query, { paid: true, includeStatus: false, includeText: false, storeId });
  const reservedWhere = orderWhere(req.user.id, req.query, { reserved: true, includeStatus: false, includeText: false, storeId });
  const sortDirection = req.query.sort === 'oldest' ? 'asc' : 'desc';
  const [rows, total, fresh, paidCount, reservedCount, archivedCount, stats, customerCount] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: paid
        ? [{ sent: 'asc' }, { paidAt: sortDirection }, { id: sortDirection }]
        : [{ createdAt: sortDirection }, { id: sortDirection }],
      take: 300,
    }),
    prisma.order.count({ where }),
    prisma.order.count({ where: freshWhere }),
    prisma.order.count({ where: paidWhere }),
    prisma.order.count({ where: reservedWhere }),
    prisma.order.count({ where: { userId: req.user.id, storeId, deletedAt: { not: null } } }),
    prisma.order.aggregate({ where: { ...statsWhere, paymentStatus: 'paid' }, _sum: { totalCents: true }, _avg: { totalCents: true }, _count: { _all: true } }),
    prisma.orderCustomerProfile.count({ where: { userId: req.user.id, scopeKey: customerScopeKey(storeId) } }),
  ]);
  const customerPhones = [...new Set(rows.map((order) => order.customerPhone).filter(Boolean))];
  const customerProfiles = customerPhones.length && canSearchCustomerLabels ? await prisma.orderCustomerProfile.findMany({
    where: { userId: req.user.id, scopeKey: customerScopeKey(storeId), customerPhone: { in: customerPhones } },
    select: { customerPhone: true, labels: true, notes: true },
  }) : [];
  const profileByPhone = new Map(customerProfiles.map((profile) => [profile.customerPhone, profile]));
  const orders = (await orderDtosWithImages(rows, req.user.id, storeId, req.query.includeProductImages === 'true')).map((order) => {
    const profile = profileByPhone.get(order.customerPhone);
    return { ...order, customerLabels: profile?.labels || [], customerNotes: profile?.notes || '' };
  });
  res.json({ orders, total, fresh, paidCount, reservedCount, archived: archivedCount, customerCount, stats: { totalCents: stats._sum.totalCents || 0, averageCents: Math.round(stats._avg.totalCents || 0), count: stats._count._all }, retentionDays: config.orderRetentionDays, archivedRetentionDays: config.archivedOrderRetentionDays, paidVisibleDays: PAID_ORDER_VISIBLE_DAYS });
});

router.get('/orders/export', async (req, res) => {
  const where = { userId: req.user.id, storeId: await storeScope(req), ...dateRange(req.query) };
  const rows = await prisma.order.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  res.json({ rows: rows.map(orderDTO) });
});

router.post('/orders/import', async (req, res) => {
  const rows = req.body?.orders;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) throw new AppError(400, 'Envie de 1 a 500 pedidos por importação.');
  const storeId = await storeScope(req);
  const scopeKey = customerScopeKey(storeId);
  const prepared = [];
  const errors = [];
  const paymentStatuses = new Set(['unpaid', 'pending', 'paid', 'failed']);
  const paymentMethods = new Set(['dinheiro', 'cartao', 'pix', 'misto']);
  const deliveryTypes = new Set(['retirada', 'excursao', 'motoboy', 'correios']);
  const cents = (value, label) => {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0 || number > 1_000_000_000) throw new AppError(400, `${label} inválido.`);
    return number;
  };
  for (const [index, row] of rows.entries()) {
    try {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new AppError(400, 'Registro de pedido inválido.');
      const code = String(row.code || '').trim();
      const customerName = String(row.customerName || '').trim();
      const source = ['pdv', 'ai'].includes(row.source) ? row.source : 'catalog';
      const customerPhone = source === 'pdv' && !row.customerPhone ? '' : normalizePhone(row.customerPhone);
      if (!code || code.length > 32) throw new AppError(400, 'Código do pedido inválido.');
      if (customerName.length < 2 || customerName.length > 120 || (!customerPhone && source !== 'pdv')) throw new AppError(400, 'Nome ou telefone do cliente inválido.');
      if (!deliveryTypes.has(row.deliveryType) || !row.delivery || typeof row.delivery !== 'object' || Array.isArray(row.delivery)) throw new AppError(400, 'Dados de entrega inválidos.');
      if (!Array.isArray(row.items) || row.items.length < 1 || row.items.length > 60) throw new AppError(400, 'O pedido deve conter de 1 a 60 itens.');
      const items = row.items.map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new AppError(400, 'Um item do pedido é inválido.');
        const qty = Number(item?.qty);
        const name = String(item?.name || '').trim();
        if (!Number.isInteger(qty) || qty < 1 || qty > 999 || !name || name.length > 120) throw new AppError(400, 'Um item do pedido é inválido.');
        const candidatePhoto = String(item.photoUrl || '').trim();
        const photoUrl = /^\/api\/public\/(?:product-image\/\d+|order-image\/[a-f0-9-]{36})$/i.test(candidatePhoto)
          ? candidatePhoto
          : (() => {
            try {
              const url = new URL(candidatePhoto);
              return url.protocol === 'https:' && !url.username && !url.password && candidatePhoto.length <= 2048 ? url.href : null;
            } catch {
              return null;
            }
          })();
        return {
          productId: Number.isInteger(Number(item.productId)) && Number(item.productId) > 0 ? Number(item.productId) : null,
          imageId: Number.isInteger(Number(item.imageId)) && Number(item.imageId) > 0 ? Number(item.imageId) : null,
          ...(photoUrl ? { photoUrl } : {}),
          stockTracked: Boolean(item.stockTracked), name, variation: String(item.variation || '').slice(0, 200),
          qty, unitCents: cents(item.unitCents, 'Preço do item'), totalCents: cents(item.totalCents, 'Total do item'),
        };
      });
      const status = row.status === 'atendido' ? 'atendido' : row.status === 'novo' ? 'novo' : null;
      const paymentStatus = paymentStatuses.has(row.paymentStatus) ? row.paymentStatus : null;
      if (!status || !paymentStatus) throw new AppError(400, 'Situação do pedido ou do pagamento inválida.');
      const labels = row.labels === undefined ? [] : row.labels;
      if (!Array.isArray(labels) || labels.length > 40 || labels.some((label) => typeof label !== 'string' || label.trim().length > 30)) {
        throw new AppError(400, 'Etiquetas do pedido inválidas.');
      }
      const internalNote = String(row.internalNote || '');
      if (internalNote.length > 5000) throw new AppError(400, 'A anotação interna do pedido pode ter até 5.000 caracteres.');
      const paymentBreakdown = row.paymentBreakdown === undefined || row.paymentBreakdown === null
        ? null
        : Array.isArray(row.paymentBreakdown) && row.paymentBreakdown.length <= 3
          ? row.paymentBreakdown.map((payment) => {
            if (!payment || !['dinheiro', 'cartao', 'pix'].includes(payment.method)) throw new AppError(400, 'Formas de pagamento inválidas.');
            return {
              method: payment.method,
              amountCents: cents(payment.amountCents, 'Valor do pagamento'),
              receivedCents: cents(payment.receivedCents ?? payment.amountCents, 'Valor recebido'),
            };
          })
          : (() => { throw new AppError(400, 'Detalhes de pagamento inválidos.'); })();
      const paymentMethod = row.paymentMethod === undefined || row.paymentMethod === null || row.paymentMethod === ''
        ? null
        : paymentMethods.has(row.paymentMethod) ? row.paymentMethod : (() => { throw new AppError(400, 'Forma de pagamento inválida.'); })();
      const createdAt = importedDate(row.createdAt, 'pedido') || new Date();
      const deletedAt = importedDate(row.deletedAt, 'arquivamento');
      const paidAt = importedDate(row.paidAt, 'pagamento');
      prepared.push({
        sourceRow: index + 2,
        data: {
          code, customerName, customerPhone, deliveryType: row.deliveryType, delivery: row.delivery, items, source, paymentMethod, paymentBreakdown,
          subtotalCents: cents(row.subtotalCents, 'Subtotal'),
          shippingCents: cents(row.shippingCents, 'Frete'),
          totalCents: cents(row.totalCents, 'Total'),
          discountCents: cents(row.discountCents ?? 0, 'Desconto'),
          surchargeCents: cents(row.surchargeCents ?? 0, 'Acréscimo'),
          notes: String(row.notes || '').slice(0, 500), labels: [...new Set(labels.map((label) => label.trim()).filter(Boolean))],
          internalNote: internalNote.trim(), status, paymentStatus,
          paymentProvider: row.paymentProvider ? String(row.paymentProvider).slice(0, 40) : null,
          paymentId: row.paymentId ? String(row.paymentId).slice(0, 200) : null,
          paymentProofUrl: row.paymentProofUrl ? String(row.paymentProofUrl).slice(0, 2000) : null,
          sent: row.sent === true, paidAt, createdAt, deletedAt, stockReserved: false,
        },
      });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      errors.push({ row: index + 2, message: error.message });
    }
  }
  let created = 0;
  let updated = 0;
  let skipped = 0;
  await prisma.$transaction(async (tx) => {
    for (const { data } of prepared) {
      const current = await tx.order.findFirst({ where: { userId: req.user.id, storeId, code: data.code } });
      if (current) {
        skipped += 1;
      } else {
        const order = await tx.order.create({ data: { ...data, userId: req.user.id, storeId, historyImported: true } });
        if (order.customerPhone || order.source === 'pdv') {
          await tx.orderStrategyRecord.create({
            data: { orderId: order.id, userId: req.user.id, storeId, customerPhone: order.customerPhone, totalCents: order.totalCents, paid: order.paymentStatus === 'paid', createdAt: order.createdAt },
          });
        }
        created += 1;
      }
      if (data.customerPhone) {
        await tx.orderCustomerProfile.upsert({
          where: { userId_scopeKey_customerPhone: { userId: req.user.id, scopeKey, customerPhone: data.customerPhone } },
          create: { userId: req.user.id, scopeKey, customerPhone: data.customerPhone, customerName: data.customerName },
          update: { customerName: data.customerName },
        });
      }
    }
  });
  res.json({ created, updated, skipped: skipped + errors.length, errors });
});

router.get('/customers', async (req, res) => {
  const storeId = await storeScope(req);
  const result = await customerReport(req.user.id, storeId, customerScopeKey(storeId), reportDays(req.query.days), req.query);
  res.json({ ...result, retentionDays: config.orderRetentionDays, pinRequired: Boolean(req.user.pinHash) });
});

router.post('/customers', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const phone = normalizePhone(req.body?.phone);
  if (name.length < 2 || name.length > 120 || !phone) throw new AppError(400, 'Informe um nome e telefone válidos para o cliente.');
  const storeId = await storeScope(req);
  const scopeKey = customerScopeKey(storeId);
  const existing = await prisma.orderCustomerProfile.findUnique({
    where: { userId_scopeKey_customerPhone: { userId: req.user.id, scopeKey, customerPhone: phone } },
  });
  if (existing) throw new AppError(409, 'Já existe um cliente com este telefone.');
  const customer = await prisma.orderCustomerProfile.create({
    data: { userId: req.user.id, scopeKey, customerPhone: phone, customerName: name },
  });
  res.status(201).json({ customer: { phone: customer.customerPhone, name: customer.customerName, labels: customer.labels, notes: customer.notes } });
});

router.get('/strategy', async (req, res) => {
  const storeId = await storeScope(req);
  const days = reportDays(req.query.days);
  const result = await customerReport(req.user.id, storeId, customerScopeKey(storeId), days, req.query);
  const { customers, ...summary } = result;
  const phones = customers.map((customer) => customer.phone);
  const dateFilter = dateRange(req.query, 'createdAt').createdAt || (days ? { gte: new Date(Date.now() - days * 86400000) } : undefined);
  const [recentOrders, salesOrders, stockFlows, catalogConfiguration] = await Promise.all([
    phones.length ? prisma.order.findMany({
      where: { userId: req.user.id, storeId, deletedAt: null, ...(dateFilter ? { createdAt: dateFilter } : {}), customerPhone: { in: phones } },
      select: { customerPhone: true, delivery: true },
      orderBy: { createdAt: 'desc' },
    }) : [],
    prisma.order.findMany({
      where: { userId: req.user.id, storeId, paymentStatus: 'paid', ...(dateFilter ? { createdAt: dateFilter } : {}) },
      select: { source: true, totalCents: true, stockFlowId: true, delivery: true, createdAt: true },
    }),
    prisma.stockFlow.findMany({ where: { userId: req.user.id, storeId }, select: { id: true, name: true } }),
    storeId !== null
      ? prisma.store.findFirst({ where: { id: storeId, userId: req.user.id }, select: { config: true } })
      : prisma.catalogSettings.findUnique({ where: { userId: req.user.id }, select: { config: true } }),
  ]);
  const serviceRecipients = catalogConfiguration?.config?.orderNotifications?.recipients;
  const serviceRecipientCount = Array.isArray(serviceRecipients) ? serviceRecipients.filter((recipient) => recipient?.phone).length : 0;
  const cityByPhone = new Map();
  for (const order of recentOrders) {
    if (cityByPhone.has(order.customerPhone)) continue;
    const delivery = order.delivery && typeof order.delivery === 'object' && !Array.isArray(order.delivery) ? order.delivery : {};
    const city = String(delivery.city || '').trim();
    if (city) cityByPhone.set(order.customerPhone, String(delivery.state || '').trim() ? `${city}/${String(delivery.state).trim()}` : city);
  }
  res.json({
    ...summary,
    customers: customers.map((customer) => ({
      phone: customer.phone,
      name: customer.name,
      labels: customer.labels,
      orders: customer.orders,
      totalCents: customer.totalCents,
      averageCents: customer.averageCents,
      lastOrderAt: customer.lastOrderAt,
      city: cityByPhone.get(customer.phone) || '',
    })),
    salesCents: result.salesCents,
    salesBreakdown: buildSalesBreakdown(salesOrders, stockFlows, serviceRecipientCount),
    salesByDay: [...salesOrders.reduce((daysByDate, order) => {
      const date = new Date(order.createdAt).toISOString().slice(0, 10);
      const current = daysByDate.get(date) || { date, catalog: 0, pdv: 0, ai: 0 };
      const source = order.source === 'ai' ? 'ai' : order.source === 'pdv' ? 'pdv' : 'catalog';
      current[source] += Number(order.totalCents) || 0;
      daysByDate.set(date, current);
      return daysByDate;
    }, new Map()).values()].sort((a, b) => a.date.localeCompare(b.date)),
  });
});

router.get('/customers/export', async (req, res) => {
  const storeId = await storeScope(req);
  const profiles = await prisma.orderCustomerProfile.findMany({
    where: { userId: req.user.id, scopeKey: customerScopeKey(storeId), ...dateRange(req.query, 'updatedAt') },
    orderBy: { updatedAt: 'asc' },
  });
  res.json({ rows: profiles.map((profile) => ({
    name: profile.customerName, phone: profile.customerPhone, labels: profile.labels,
    notes: profile.notes, updatedAt: profile.updatedAt.getTime(),
  })) });
});

router.post('/customers/import', async (req, res) => {
  const rows = req.body?.customers;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) throw new AppError(400, 'Envie de 1 a 500 clientes por importação.');
  const scopeKey = customerScopeKey(await storeScope(req));
  let created = 0;
  let updated = 0;
  const errors = [];
  for (const [index, row] of rows.entries()) {
    try {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new AppError(400, 'Registro de cliente inválido.');
      const name = String(row.name || '').trim();
      const phone = normalizePhone(row.phone);
      const labels = row.labels;
      const notes = String(row.notes || '').slice(0, 500);
      if (name.length < 2 || name.length > 120 || !phone) throw new AppError(400, 'Nome ou telefone do cliente inválido.');
      if (!Array.isArray(labels) || labels.length > 30 || labels.some((label) => typeof label !== 'string' || label.length > 40)) throw new AppError(400, 'Etiquetas inválidas.');
      const existing = await prisma.orderCustomerProfile.findUnique({ where: { userId_scopeKey_customerPhone: { userId: req.user.id, scopeKey, customerPhone: phone } } });
      if (existing && req.user.pinHash) assertPin(req.user, req.body?.pin);
      await prisma.orderCustomerProfile.upsert({
        where: { userId_scopeKey_customerPhone: { userId: req.user.id, scopeKey, customerPhone: phone } },
        create: { userId: req.user.id, scopeKey, customerPhone: phone, customerName: name, labels, notes },
        update: { customerName: name, labels, notes },
      });
      if (existing) updated += 1;
      else created += 1;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      errors.push({ row: index + 2, message: error.message });
    }
  }
  res.json({ created, updated, skipped: 0, errors });
});

router.get('/customers/:phone', async (req, res) => {
  const phone = normalizePhone(req.params.phone);
  if (!phone) throw new AppError(400, 'Telefone inválido.');
  const days = reportDays(req.query.days);
  const dateFilter = dateRange(req.query, 'createdAt').createdAt || (days ? { gte: new Date(Date.now() - days * 86400000) } : undefined);
  const storeId = await storeScope(req);
  const scopeKey = customerScopeKey(storeId);
  const [profile, orders] = await Promise.all([
    prisma.orderCustomerProfile.findUnique({ where: { userId_scopeKey_customerPhone: { userId: req.user.id, scopeKey, customerPhone: phone } } }),
    prisma.order.findMany({
      where: { userId: req.user.id, storeId, customerPhone: phone, deletedAt: null, ...(dateFilter ? { createdAt: dateFilter } : {}) },
      orderBy: { createdAt: 'desc' }, take: 50,
    }),
  ]);
  if (!profile) throw new AppError(404, 'Cliente não encontrado.');
  res.json({ customer: { phone: profile.customerPhone, name: profile.customerName, labels: profile.labels, notes: profile.notes }, orders: await orderDtosWithImages(orders, req.user.id, storeId), retentionDays: config.orderRetentionDays, days, pinRequired: Boolean(req.user.pinHash) });
});

router.patch('/customers/:phone', async (req, res) => {
  if (req.user.pinHash) assertPin(req.user, req.body?.pin);
  const phone = normalizePhone(req.params.phone);
  if (!phone) throw new AppError(400, 'Telefone inválido.');
  const storeId = await storeScope(req);
  const scopeKey = customerScopeKey(storeId);
  const profile = await prisma.orderCustomerProfile.findUnique({ where: { userId_scopeKey_customerPhone: { userId: req.user.id, scopeKey, customerPhone: phone } } });
  if (!profile) throw new AppError(404, 'Cliente não encontrado.');
  const labels = req.body?.labels;
  const notes = req.body?.notes;
  const data = {};
  const name = req.body?.name;
  const nextPhone = req.body?.phone === undefined ? phone : normalizePhone(req.body.phone);
  if (name !== undefined) {
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 120) throw new AppError(400, 'O nome deve ter de 2 a 120 caracteres.');
    data.customerName = name.trim();
  }
  if (!nextPhone) throw new AppError(400, 'Telefone inválido.');
  if (nextPhone !== phone) {
    const duplicate = await prisma.orderCustomerProfile.findUnique({
      where: { userId_scopeKey_customerPhone: { userId: req.user.id, scopeKey, customerPhone: nextPhone } },
    });
    if (duplicate) throw new AppError(409, 'Já existe um cliente com este telefone.');
    data.customerPhone = nextPhone;
  }
  if (labels !== undefined) {
    if (!Array.isArray(labels) || labels.length > 20 || labels.some((label) => typeof label !== 'string' || label.trim().length > 30)) throw new AppError(400, 'Use até 20 etiquetas, com no máximo 30 caracteres cada.');
    data.labels = [...new Set(labels.map((label) => label.trim()).filter(Boolean))];
  }
  if (notes !== undefined) {
    if (typeof notes !== 'string' || notes.length > 2000) throw new AppError(400, 'A anotação pode ter até 2.000 caracteres.');
    data.notes = notes.trim();
  }
  const customer = await prisma.$transaction(async (tx) => {
    const updated = await tx.orderCustomerProfile.update({ where: { id: profile.id }, data });
    const orderData = {
      ...(nextPhone !== phone ? { customerPhone: nextPhone } : {}),
      ...(name !== undefined ? { customerName: data.customerName } : {}),
    };
    if (Object.keys(orderData).length) {
      await tx.order.updateMany({ where: { userId: req.user.id, storeId, customerPhone: phone }, data: orderData });
    }
    if (nextPhone !== phone) {
      await tx.orderStrategyRecord.updateMany({ where: { userId: req.user.id, storeId, customerPhone: phone }, data: { customerPhone: nextPhone } });
    }
    return updated;
  });
  res.json({ customer: { phone: customer.customerPhone, name: customer.customerName, labels: customer.labels, notes: customer.notes } });
});

router.delete('/customers/:phone', async (req, res) => {
  if (req.user.pinHash) assertPin(req.user, req.body?.pin);
  const phone = normalizePhone(req.params.phone);
  if (!phone) throw new AppError(400, 'Telefone inválido.');
  const scopeKey = customerScopeKey(await storeScope(req));
  const result = await prisma.orderCustomerProfile.deleteMany({
    where: { userId: req.user.id, scopeKey, customerPhone: phone },
  });
  if (!result.count) throw new AppError(404, 'Cliente não encontrado.');
  res.json({ deleted: true });
});

async function ownedOrder(req) {
  const id = Number(req.params.id);
  const o = Number.isInteger(id) ? await prisma.order.findFirst({ where: { id, userId: req.user.id, storeId: await storeScope(req) } }) : null;
  if (!o) throw new AppError(404, 'Pedido não encontrado.');
  return o;
}

function assertOrderCanBeEdited(order) {
  if (order.deletedAt) throw new AppError(409, 'Pedidos arquivados não podem ser alterados.');
  if (order.paymentStatus === 'paid' && order.source !== 'pdv') {
    throw new AppError(409, 'Pedidos pagos fora do PDV não podem ser editados.');
  }
}

router.get('/orders/:id/edit-options', async (req, res) => {
  const order = await ownedOrder(req);
  assertOrderCanBeEdited(order);
  const existingProductIds = [...new Set((Array.isArray(order.items) ? order.items : [])
    .map((item) => Number(item.productId))
    .filter((id) => Number.isSafeInteger(id) && id > 0))];
  const products = await prisma.product.findMany({
    where: {
      userId: req.user.id,
      storeId: order.storeId,
      kind: 'produto',
      deletedAt: null,
      OR: [
        { active: true },
        ...(existingProductIds.length ? [{ id: { in: existingProductIds } }] : []),
      ],
    },
    include: {
      images: { orderBy: { position: 'asc' } },
      priceOptions: { orderBy: { position: 'asc' } },
    },
    orderBy: [{ category: 'asc' }, { name: 'asc' }],
  });
  res.json({ products: products.map(publicProduct) });
});

router.patch('/orders/:id/items', async (req, res) => {
  const order = await ownedOrder(req);
  assertOrderCanBeEdited(order);
  const paidPosOrder = order.source === 'pdv' && order.paymentStatus === 'paid';
  const rawItems = req.body?.items;
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 60) {
    throw new AppError(400, 'O pedido precisa ter de 1 a 60 itens.');
  }
  const combined = new Map();
  for (const raw of rawItems) {
    const productId = Number(raw?.productId);
    const imageId = raw?.imageId === null || raw?.imageId === undefined ? null : Number(raw.imageId);
    const qty = Number(raw?.qty);
    if (!Number.isSafeInteger(productId) || productId < 1
      || (imageId !== null && (!Number.isSafeInteger(imageId) || imageId < 1))
      || !Number.isSafeInteger(qty) || qty < 1 || qty > 99) {
      throw new AppError(400, 'Um dos itens do pedido é inválido.');
    }
    const key = `${productId}:${imageId || ''}`;
    const current = combined.get(key);
    const nextQty = qty + (current?.qty || 0);
    if (nextQty > 99) throw new AppError(400, 'A quantidade de um produto não pode passar de 99 unidades.');
    combined.set(key, { productId, imageId, qty: nextQty });
  }
  const requested = [...combined.values()];
  const shippingCents = req.body?.shippingCents === undefined ? order.shippingCents : Number(req.body.shippingCents);
  if (!Number.isSafeInteger(shippingCents) || shippingCents < 0 || shippingCents > 1_000_000_000) {
    throw new AppError(400, 'Informe um valor de frete válido.');
  }
  const discountCents = req.body?.discountCents === undefined ? order.discountCents : Number(req.body.discountCents);
  const surchargeCents = req.body?.surchargeCents === undefined ? order.surchargeCents : Number(req.body.surchargeCents);
  if (!Number.isSafeInteger(discountCents) || discountCents < 0 || discountCents > 1_000_000_000) {
    throw new AppError(400, 'Informe um valor de desconto válido.');
  }
  if (!Number.isSafeInteger(surchargeCents) || surchargeCents < 0 || surchargeCents > 1_000_000_000) {
    throw new AppError(400, 'Informe um valor de acréscimo válido.');
  }
  const observation = typeof req.body?.notes === 'string' ? req.body.notes.replace(/\r/g, '').trim() : '';
  const notes = [order.notes.trim(), observation || 'Pedido alterado.'].filter(Boolean).join('\n\n');
  if (notes.length > 2000) throw new AppError(400, 'O histórico de observações deste pedido excedeu o limite permitido.');
  const editorName = String(req.shopUser?.name ?? req.user.name ?? 'Usuário').trim() || 'Usuário';
  const editedAt = new Date();
  const productIds = [...new Set(requested.map((item) => item.productId))];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, userId: req.user.id, storeId: order.storeId, deletedAt: null },
    include: {
      images: { orderBy: { position: 'asc' } },
      priceOptions: { orderBy: { position: 'asc' } },
    },
  });
  const productsById = new Map(products.map((product) => [product.id, product]));
  const previousItems = Array.isArray(order.items) ? order.items : [];
  const oldItemFor = (line) => previousItems.find((item) =>
    Number(item.productId) === line.productId && (Number(item.imageId) || null) === line.imageId);
  const productQuantities = new Map();
  for (const item of requested) productQuantities.set(item.productId, (productQuantities.get(item.productId) || 0) + item.qty);
  const cartQuantity = requested.reduce((sum, item) => sum + item.qty, 0);

  const resolved = requested.map((line) => {
    const product = productsById.get(line.productId);
    const previous = oldItemFor(line);
    if (!product) {
      if (previous && previous.qty === line.qty) return { snapshot: previous, previous: true };
      throw new AppError(409, 'Um produto do pedido não está mais disponível. Remova-o ou mantenha a quantidade atual.');
    }
    if (!product.active && !previous) throw new AppError(409, `${product.name} não está ativo no catálogo.`);
    const variations = product.images.filter((image) => !image.isPrimary);
    const previousVariation = previous?.variation
      ? [...variations].filter((row) => previous.variation === row.label || previous.variation.startsWith(`${row.label} · `))
        .sort((a, b) => b.label.length - a.label.length)[0]
      : null;
    const image = line.imageId ? variations.find((row) => row.id === line.imageId) : previousVariation;
    if (line.imageId && !image) {
      if (previous && previous.qty === line.qty) return { snapshot: previous, previous: true };
      throw new AppError(409, `A variação escolhida de ${product.name} não está mais disponível.`);
    }
    if (variations.length && !image) {
      if (previous && previous.qty === line.qty) return { snapshot: previous, previous: true };
      throw new AppError(400, `Escolha uma variação de ${product.name}.`);
    }
    const baseCents = image?.priceCents ?? product.priceCents;
    if (!Number.isSafeInteger(baseCents) || baseCents < 1) throw new AppError(400, `${product.name} não possui preço para venda.`);
    return { line, product, image, baseCents };
  });
  const baseSubtotal = resolved.reduce((sum, row) => sum + (row.previous ? 0 : row.baseCents * row.line.qty), 0);
  const previousSubtotal = resolved.reduce((sum, row) => sum + (row.previous ? row.snapshot.totalCents : 0), 0);
  const cartBaseCents = baseSubtotal + previousSubtotal;
  const newItems = resolved.map((row) => {
    if (row.previous) return row.snapshot;
    const selectedOption = selectDiscountPriceOption(row.product.priceOptions, (option) => {
      if (option.scope === 'cart_quantity') return (option.minQuantity || 1) <= cartQuantity;
      if (option.scope === 'cart_value') return (option.minCartCents || 0) <= cartBaseCents;
      return (option.minQuantity || 1) <= (productQuantities.get(row.product.id) || row.line.qty);
    }, row.baseCents);
    const unitCents = selectedOption?.priceCents ?? row.baseCents;
    const productView = publicProduct(row.product);
    const imageView = row.image ? productView.images.find((image) => image.id === row.image.id) : null;
    const variation = [row.image?.label, selectedOption?.label].filter(Boolean).join(' · ');
    return {
      productId: row.product.id,
      ...(row.image ? { imageId: row.image.id } : {}),
      photoUrl: imageView?.url || productView.mainImage?.url || productView.images.find((image) => image.url)?.url || null,
      name: row.product.name,
      variation,
      qty: row.line.qty,
      unitCents,
      totalCents: unitCents * row.line.qty,
      stockTracked: Boolean(row.product.stockEnabled),
    };
  });
  const subtotalCents = newItems.reduce((sum, item) => sum + item.totalCents, 0);
  if (!Number.isSafeInteger(subtotalCents) || subtotalCents > 1_000_000_000) throw new AppError(400, 'O subtotal do pedido excede o limite permitido.');
  if (discountCents > subtotalCents) throw new AppError(400, 'O desconto não pode superar o subtotal.');
  const totalCents = subtotalCents + shippingCents - discountCents + surchargeCents;
  if (!Number.isSafeInteger(totalCents) || totalCents < 1 || totalCents > 1_000_000_000) {
    throw new AppError(400, 'O total do pedido precisa ser maior que zero e menor que o limite permitido.');
  }
  const reservationItems = newItems.map((item, index) => {
    const row = resolved[index];
    if (!row.previous) return item;
    const product = productsById.get(Number(item.productId));
    const productVariations = product?.images.filter((image) => !image.isPrimary) || [];
    const imageExists = product && (item.imageId
      ? productVariations.some((image) => image.id === Number(item.imageId))
      : productVariations.length === 0);
    return imageExists ? item : { ...item, stockTracked: false };
  });

  const saved = await prisma.$transaction(async (tx) => {
    if (order.stockReserved || paidPosOrder) {
      await changeOrderStock(tx, order, 'restore');
      await changeOrderStock(tx, { ...order, items: reservationItems }, 'reserve');
    }
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        userId: req.user.id,
        storeId: order.storeId,
        deletedAt: null,
        paymentStatus: paidPosOrder ? 'paid' : { not: 'paid' },
        status: order.status,
        totalCents: order.totalCents,
        shippingCents: order.shippingCents,
        discountCents: order.discountCents,
        surchargeCents: order.surchargeCents,
        notes: order.notes,
        items: { equals: order.items },
      },
      data: {
        items: newItems,
        subtotalCents,
        shippingCents,
        totalCents,
        discountCents,
        surchargeCents,
        notes,
        lastEditedByName: editorName,
        lastEditedAt: editedAt,
        ...(paidPosOrder ? {} : {
          paymentStatus: 'unpaid',
          paymentProvider: null,
          paymentId: null,
          paymentProofUrl: null,
          paidAt: null,
          paymentMethod: null,
          paymentBreakdown: null,
        }),
      },
    });
    if (updated.count !== 1) throw new AppError(409, 'O pedido foi alterado em outra tela. Atualize e tente novamente.');
    await tx.orderStrategyRecord.updateMany({ where: { orderId: order.id }, data: { totalCents, paid: paidPosOrder } });
    return tx.order.findUnique({ where: { id: order.id } });
  });
  emitApiWebhook({ userId: req.user.id, storeId: saved.storeId, event: 'order.updated', data: orderDTO(saved) })
    .catch((error) => console.error(`[api-webhook] edição do pedido ${saved.id}: ${error.message}`));
  res.json({ order: orderDTO(saved) });
});

router.patch('/orders/:id/sent', async (req, res) => {
  const o = await ownedOrder(req);
  if (o.deletedAt) throw new AppError(409, 'Pedidos arquivados não podem ser alterados.');
  if (o.paymentStatus !== 'paid') throw new AppError(409, 'Só é possível marcar pedidos pagos como enviados.');
  if (typeof req.body?.sent !== 'boolean') throw new AppError(400, 'Informe se o pedido foi enviado.');
  const updated = await prisma.order.updateMany({
    where: { id: o.id, userId: req.user.id, storeId: o.storeId, deletedAt: null, paymentStatus: 'paid', sent: o.sent },
    data: { sent: req.body.sent },
  });
  if (updated.count !== 1) throw new AppError(409, 'O pedido foi alterado em outra tela. Atualize e tente novamente.');
  const saved = await prisma.order.findUnique({ where: { id: o.id } });
  emitApiWebhook({ userId: req.user.id, storeId: saved.storeId, event: 'order.updated', data: orderDTO(saved) })
    .catch((error) => console.error(`[api-webhook] pedido ${saved.id}: ${error.message}`));
  res.json({ order: orderDTO(saved) });
});

router.patch('/orders/:id', async (req, res) => {
  const o = await ownedOrder(req);
  if (o.deletedAt) throw new AppError(409, 'Pedidos arquivados não podem ser alterados.');
  if (o.source === 'pdv' && !o.historyImported && o.paymentStatus === 'paid') throw new AppError(409, 'Vendas finalizadas no PDV não podem ter o pagamento alterado.');
  const status = req.body?.status;
  if (status !== 'novo' && status !== 'atendido') throw new AppError(400, 'Situação inválida.');
  const data = { status };
  if (status === 'atendido' && o.paymentStatus !== 'paid') {
    Object.assign(data, { paymentStatus: 'paid', paymentProvider: 'manual', paymentId: null, paymentProofUrl: null, paidAt: new Date() });
  } else if (status === 'novo' && o.paymentProvider === 'manual') {
    Object.assign(data, { paymentStatus: 'unpaid', paymentProvider: null, paymentId: null, paymentProofUrl: null, paidAt: null });
  }
  const updated = await prisma.order.updateMany({
    where: { id: o.id, userId: req.user.id, deletedAt: null, status: o.status },
    data,
  });
  if (updated.count !== 1) throw new AppError(409, 'O pedido foi alterado em outra tela. Atualize e tente novamente.');
  const saved = await prisma.order.findUnique({ where: { id: o.id } });
  if (saved.paymentStatus === 'paid' && o.paymentStatus !== 'paid') await notifyAiPaymentConfirmed(saved);
  await prisma.orderStrategyRecord.updateMany({
    where: { orderId: saved.id },
    data: { paid: saved.paymentStatus === 'paid', totalCents: saved.totalCents },
  });
  emitApiWebhook({ userId: req.user.id, storeId: saved.storeId, event: 'order.updated', data: orderDTO(saved) })
    .catch((error) => console.error(`[api-webhook] pedido ${saved.id}: ${error.message}`));
  if (saved.paymentStatus === 'paid' && o.paymentStatus !== 'paid') {
    emitApiWebhook({ userId: req.user.id, storeId: saved.storeId, event: 'order.paid', data: orderDTO(saved) })
      .catch((error) => console.error(`[api-webhook] pagamento do pedido ${saved.id}: ${error.message}`));
  }
  res.json({ order: orderDTO(saved) });
});

async function archiveOrders(where) {
  return prisma.$transaction(async (tx) => {
    const orders = await tx.order.findMany({ where, select: { id: true, userId: true, storeId: true, items: true, stockReserved: true, stockFlowId: true, historyImported: true } });
    if (!orders.length) return 0;
    for (const order of orders) {
      if (hasDeductedOrderStock(order)) await changeOrderStock(tx, order, 'restore');
    }
    const archived = await tx.order.updateMany({ where, data: { deletedAt: new Date(), stockReserved: false } });
    if (archived.count !== orders.length) throw new AppError(409, 'Alguns pedidos foram alterados em outra tela. Atualize e tente novamente.');
    return archived.count;
  });
}

router.delete('/orders/:id', async (req, res) => {
  const o = await ownedOrder(req);
  if (o.deletedAt) return res.json({ ok: true, removed: 0 });
  const removed = await archiveOrders({ id: o.id, userId: req.user.id, deletedAt: null });
  const saved = await prisma.order.findUnique({ where: { id: o.id } });
  emitApiWebhook({ userId: req.user.id, storeId: saved.storeId, event: 'order.updated', data: orderDTO(saved) })
    .catch((error) => console.error(`[api-webhook] pedido ${saved.id}: ${error.message}`));
  res.json({ ok: true, removed });
});

// Arquiva vários pedidos de uma vez (`ids`) ou todos os que correspondem aos filtros (`all: true`).
router.post('/orders/bulk-delete', async (req, res) => {
  const b = req.body || {};
  let where;
  if (b.all === true) where = orderWhere(req.user.id, b, { onlyNew: b.view === 'new', storeId: await storeScope(req) });
  else {
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Number.isInteger).slice(0, 500);
    if (!ids.length) throw new AppError(400, 'Escolha os pedidos para excluir.');
    where = { userId: req.user.id, storeId: await storeScope(req), id: { in: ids }, deletedAt: null };
  }
  const removed = await archiveOrders(where);
  res.json({ ok: true, removed });
});

router.post('/orders/:id/restore', async (req, res) => {
  const id = Number(req.params.id);
  const storeId = await storeScope(req);
  if (!Number.isInteger(id)) throw new AppError(404, 'Pedido não encontrado.');
  const restored = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({ where: { id, userId: req.user.id, storeId, deletedAt: { not: null } } });
    if (!order) throw new AppError(404, 'Pedido arquivado não encontrado.');
    if (!order.stockReserved) await changeOrderStock(tx, order, 'reserve');
    const result = await tx.order.updateMany({
      where: { id, userId: req.user.id, storeId, deletedAt: { not: null } },
      data: { deletedAt: null, stockReserved: true },
    });
    if (result.count !== 1) throw new AppError(409, 'O pedido foi alterado em outra tela. Atualize e tente novamente.');
    return tx.order.findUnique({ where: { id } });
  });
  emitApiWebhook({ userId: req.user.id, storeId: restored.storeId, event: 'order.updated', data: orderDTO(restored) })
    .catch((error) => console.error(`[api-webhook] pedido ${restored.id}: ${error.message}`));
  res.json({ ok: true, order: orderDTO(restored) });
});

export default router;
