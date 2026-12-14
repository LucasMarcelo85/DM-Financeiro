import crypto from 'node:crypto';
import { config } from '../config.js';
import { prisma } from '../prisma.js';
import { AppError } from '../utils/helpers.js';
import { calculateAiCreditMicros, estimateAiAudioSeconds, estimateAiInputTokens } from '../utils/ai-credit-pricing.js';
import * as infinitePay from './infinitepay.js';
import { complete } from './ai.js';

const MICROS_PER_CENT = 10_000n;
const MAX_OUTPUT_TOKENS = 1200;
const MAX_CREDITED_OUTPUT_TOKENS = 12000;
const TOP_UP_USD_CENTS = new Set([500, 1000, 2000, 5000]);
const monthStart = () => {
  const date = new Date();
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
};

function requireAiService() {
  if (!config.ai.apiKey) throw new AppError(503, 'O atendimento Dm Soluções ainda não foi configurado.', 'AI_SERVICE_NOT_CONFIGURED');
  if (!config.ai.usdBrlRate) throw new AppError(503, 'O atendimento Dm Soluções ainda não foi configurado.', 'AI_SERVICE_NOT_CONFIGURED');
}

async function ensureWallet(userId, client = prisma) {
  return client.aiCreditWallet.upsert({
    where: { userId },
    create: { userId },
    update: {},
  });
}

async function isAdminMainStore(userId, storeId) {
  if (storeId !== null) return false;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user) throw new AppError(404, 'Usuário da Dm Soluções não encontrado.');
  return user.role === 'admin';
}

function creditCharge(inputTokens, cachedInputTokens, outputTokens, audioSeconds = 0, imageUsage = {}) {
  return calculateAiCreditMicros({
    inputTokens,
    cachedInputTokens,
    outputTokens,
    audioSeconds,
    usdBrlRate: config.ai.usdBrlRate,
    inputUsdPerMillion: config.ai.inputUsdPerMillion,
    cachedInputUsdPerMillion: config.ai.cachedInputUsdPerMillion,
    outputUsdPerMillion: config.ai.outputUsdPerMillion,
    transcriptionUsdPerMinute: config.ai.transcriptionUsdPerMinute,
    imageInputTokens: imageUsage.imageInputTokens || 0,
    imageCachedInputTokens: imageUsage.imageCachedInputTokens || 0,
    imageOutputTokens: imageUsage.imageOutputTokens || 0,
    imageInputUsdPerMillion: config.ai.imageInputUsdPerMillion,
    imageCachedInputUsdPerMillion: config.ai.imageCachedInputUsdPerMillion,
    imageOutputUsdPerMillion: config.ai.imageOutputUsdPerMillion,
  });
}

async function reserveAiCredits(userId, inputTokens, outputTokens, audioSeconds, imageUsage = {}) {
  await ensureWallet(userId);
  const amountMicros = creditCharge(inputTokens, 0, outputTokens, audioSeconds, imageUsage);
  const reference = `hold:${crypto.randomUUID()}`;
  return prisma.$transaction(async (tx) => {
    const stale = await tx.aiCreditTransaction.findMany({
      where: { userId, type: 'reservation', createdAt: { lt: new Date(Date.now() - 10 * 60 * 1000) } },
      select: { id: true, amountMicros: true },
    });
    for (const hold of stale) {
      const released = await tx.aiCreditTransaction.updateMany({
        where: { id: hold.id, type: 'reservation' },
        data: { type: 'cancelled', amountMicros: 0n },
      });
      if (released.count) {
        const wallet = await tx.aiCreditWallet.update({
          where: { userId },
          data: { balanceMicros: { increment: -hold.amountMicros } },
        });
        await tx.aiCreditTransaction.update({ where: { id: hold.id }, data: { balanceAfterMicros: wallet.balanceMicros } });
      }
    }
    const claimed = await tx.aiCreditWallet.updateMany({
      where: { userId, balanceMicros: { gte: amountMicros } },
      data: { balanceMicros: { decrement: amountMicros } },
    });
    if (!claimed.count) throw new AppError(402, 'Seus créditos da Dm Soluções acabaram. Recarregue para continuar.', 'AI_CREDIT_INSUFFICIENT');
    const wallet = await tx.aiCreditWallet.findUnique({ where: { userId } });
    const transaction = await tx.aiCreditTransaction.create({
      data: {
        userId, reference, type: 'reservation', amountMicros: -amountMicros,
        balanceAfterMicros: wallet.balanceMicros,
      },
    });
    return { transactionId: transaction.id, amountMicros };
  });
}

async function releaseAiCredits(userId, reservation) {
  await prisma.$transaction(async (tx) => {
    const held = await tx.aiCreditTransaction.findFirst({
      where: { id: reservation.transactionId, userId, type: 'reservation' },
    });
    if (!held) return;
    const wallet = await tx.aiCreditWallet.update({
      where: { userId },
      data: { balanceMicros: { increment: reservation.amountMicros } },
    });
    await tx.aiCreditTransaction.update({
      where: { id: held.id },
      data: { type: 'cancelled', amountMicros: 0n, balanceAfterMicros: wallet.balanceMicros },
    });
  });
}

async function settleAiUsage(userId, reservation, usage) {
  const actualMicros = creditCharge(usage.inputTokens, usage.cachedInputTokens, usage.outputTokens, usage.audioSeconds, usage);
  const inputTokens = usage.inputTokens + (usage.imageInputTokens || 0);
  const cachedInputTokens = usage.cachedInputTokens + (usage.imageCachedInputTokens || 0);
  const outputTokens = usage.outputTokens + (usage.imageOutputTokens || 0);
  await prisma.$transaction(async (tx) => {
    const held = await tx.aiCreditTransaction.findFirst({
      where: { id: reservation.transactionId, userId, type: 'reservation' },
    });
    if (!held) throw new AppError(409, 'Não foi possível registrar o consumo da Dm Soluções.', 'AI_CREDIT_SETTLEMENT_FAILED');
    const adjustment = reservation.amountMicros - actualMicros;
    const wallet = await tx.aiCreditWallet.update({
      where: { userId },
      data: { balanceMicros: { increment: adjustment } },
    });
    await tx.aiCreditTransaction.update({
      where: { id: held.id },
      data: {
        type: 'usage', amountMicros: -actualMicros, balanceAfterMicros: wallet.balanceMicros,
        inputTokens, cachedInputTokens,
        outputTokens, audioSeconds: Math.ceil(usage.audioSeconds || 0), note: usage.note || null,
        channel: usage.channel || null, contactName: usage.contactName || null,
      },
    });
  });
  return actualMicros;
}

async function recordUnbilledAiUsage(userId, usage) {
  const actualMicros = creditCharge(usage.inputTokens, usage.cachedInputTokens, usage.outputTokens, usage.audioSeconds, usage);
  const inputTokens = usage.inputTokens + (usage.imageInputTokens || 0);
  const cachedInputTokens = usage.cachedInputTokens + (usage.imageCachedInputTokens || 0);
  const outputTokens = usage.outputTokens + (usage.imageOutputTokens || 0);
  await prisma.$transaction(async (tx) => {
    const wallet = await ensureWallet(userId, tx);
    await tx.aiCreditTransaction.create({
      data: {
        userId, reference: `admin-usage:${crypto.randomUUID()}`, type: 'unbilled_usage',
        amountMicros: -actualMicros, balanceAfterMicros: wallet.balanceMicros,
        inputTokens, cachedInputTokens,
        outputTokens, audioSeconds: Math.ceil(usage.audioSeconds || 0), note: usage.note || null,
        channel: usage.channel || null, contactName: usage.contactName || null,
      },
    });
  });
  return 0n;
}

export async function runCreditedCompletion(userId, request, storeId = null, options = {}) {
  requireAiService();
  const maxTokens = options.maxTokens === undefined ? MAX_OUTPUT_TOKENS : Number(options.maxTokens);
  if (!Number.isInteger(maxTokens) || maxTokens < 256 || maxTokens > MAX_CREDITED_OUTPUT_TOKENS) {
    throw new AppError(400, 'O limite de resposta da IA é inválido.');
  }
  const inputTokens = estimateAiInputTokens(request);
  const audioSeconds = estimateAiAudioSeconds(request.attachments);
  const unbilled = await isAdminMainStore(userId, storeId);
  const reservation = unbilled ? null : await reserveAiCredits(userId, inputTokens, maxTokens, audioSeconds);
  let result;
  try {
    result = await complete({
      ...request,
      provider: 'openai',
      model: config.ai.model,
      apiKey: config.ai.apiKey,
      maxTokens,
    });
  } catch (error) {
    if (reservation) await releaseAiCredits(userId, reservation);
    throw error;
  }
  const usage = { ...result, audioSeconds: result.audioSeconds > 0 ? result.audioSeconds : audioSeconds,
    channel: request.diagnostics?.channel || null, contactName: request.diagnostics?.contactName || null };
  const chargedMicros = reservation
    ? await settleAiUsage(userId, reservation, usage)
    : await recordUnbilledAiUsage(userId, usage);
  return { ...usage, chargedMicros, unbilled };
}

export async function runCreditedImageTask(userId, { inputTokens, imageInputTokens = 0, maxImageOutputTokens }, work, storeId = null) {
  requireAiService();
  if (!Number.isInteger(inputTokens) || inputTokens < 0
    || !Number.isInteger(imageInputTokens) || imageInputTokens < 0
    || !Number.isInteger(maxImageOutputTokens) || maxImageOutputTokens < 1 || maxImageOutputTokens > 20000
    || typeof work !== 'function') {
    throw new AppError(400, 'A solicitação de imagem está inválida.');
  }
  const imageReserve = { imageInputTokens, imageOutputTokens: maxImageOutputTokens };
  const unbilled = await isAdminMainStore(userId, storeId);
  const reservation = unbilled ? null : await reserveAiCredits(userId, inputTokens, 0, 0, imageReserve);
  let result;
  try {
    result = await work();
  } catch (error) {
    if (reservation) await releaseAiCredits(userId, reservation);
    throw error;
  }
  const rawUsage = result?.usage;
  if (!rawUsage || !Number.isFinite(Number(rawUsage.input_tokens)) || !Number.isFinite(Number(rawUsage.output_tokens))) {
    if (reservation) await releaseAiCredits(userId, reservation);
    throw new AppError(502, 'O provedor de imagem não informou o consumo; a imagem não foi salva.', 'AI_IMAGE_USAGE_MISSING');
  }
  const inputDetails = rawUsage.input_tokens_details || {};
  const outputDetails = rawUsage.output_tokens_details || {};
  const usage = {
    inputTokens: Number(inputDetails.text_tokens) || 0,
    cachedInputTokens: 0,
    imageInputTokens: Number(inputDetails.image_tokens) || 0,
    imageCachedInputTokens: 0,
    outputTokens: Number(outputDetails.text_tokens) || 0,
    imageOutputTokens: Number.isFinite(Number(outputDetails.image_tokens))
      ? Number(outputDetails.image_tokens)
      : Number(rawUsage.output_tokens),
    audioSeconds: 0,
    note: 'Geração ou edição de imagem',
  };
  if (usage.imageOutputTokens > maxImageOutputTokens) {
    if (reservation) await releaseAiCredits(userId, reservation);
    throw new AppError(502, 'O consumo de imagem excedeu o limite de créditos reservado.', 'AI_IMAGE_USAGE_EXCEEDED');
  }
  const chargedMicros = reservation
    ? await settleAiUsage(userId, reservation, usage)
    : await recordUnbilledAiUsage(userId, usage);
  return { ...result, usage, chargedMicros, unbilled };
}

export async function aiCreditStatus(userId, storeId = null) {
  const unlimited = await isAdminMainStore(userId, storeId);
  const wallet = await ensureWallet(userId);
  const since = monthStart();
  const [monthly, transactions] = await Promise.all([
    prisma.aiCreditTransaction.aggregate({
      where: { userId, type: { in: ['usage', 'unbilled_usage'] }, createdAt: { gte: since } },
      _sum: { amountMicros: true, inputTokens: true, cachedInputTokens: true, outputTokens: true, audioSeconds: true },
    }),
    prisma.aiCreditTransaction.findMany({
      where: { userId, type: { in: ['usage', 'unbilled_usage', 'topup', 'admin_adjustment'] } },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, type: true, amountMicros: true, inputTokens: true, cachedInputTokens: true, outputTokens: true, audioSeconds: true, adminUserId: true, note: true, channel: true, contactName: true, createdAt: true },
    }),
  ]);
  return {
    balanceMicros: wallet.balanceMicros.toString(),
    monthlySpentMicros: String(-(monthly._sum.amountMicros || 0n)),
    monthlyTokens: {
      input: monthly._sum.inputTokens || 0,
      cachedInput: monthly._sum.cachedInputTokens || 0,
      output: monthly._sum.outputTokens || 0,
      audioSeconds: monthly._sum.audioSeconds || 0,
    },
    transactions: transactions.map((item) => ({
      ...item, amountMicros: item.amountMicros.toString(), createdAt: item.createdAt.getTime(),
    })),
    configured: Boolean(config.ai.apiKey && config.ai.usdBrlRate),
    usdBrlRate: config.ai.usdBrlRate,
    paymentsConfigured: Boolean(config.infinitepay.handle),
    unlimited,
  };
}

export async function createAiCreditCheckout(user, requestedUsdCents, purchaser = user, storeId = null, redirectPath = '/ia') {
  if (user.role === 'admin' && storeId === null) {
    throw new AppError(400, 'A loja principal do administrador não precisa de recarga de créditos.');
  }
  if (!config.infinitepay.handle) throw new AppError(503, 'A recarga de créditos ainda não está configurada.', 'PAYMENTS_NOT_CONFIGURED');
  requireAiService();
  if (!TOP_UP_USD_CENTS.has(requestedUsdCents)) throw new AppError(400, 'Escolha uma recarga de US$ 5, US$ 10, US$ 20 ou US$ 50.');
  const amountCents = Math.round(requestedUsdCents * Number(config.ai.usdBrlRate));
  if (!Number.isSafeInteger(amountCents) || amountCents < 500) throw new AppError(503, 'A cotação USD/BRL não está configurada.', 'AI_SERVICE_NOT_CONFIGURED');
  if (typeof redirectPath !== 'string' || !redirectPath.startsWith('/') || redirectPath.startsWith('//')) {
    throw new AppError(400, 'O destino da recarga é inválido.');
  }
  const orderNsu = `ai-${user.id}-${crypto.randomUUID()}`;
  const topUp = await prisma.aiCreditTopUp.create({ data: { userId: user.id, orderNsu, amountCents, requestedUsdCents } });
  const phone = String(purchaser.phone || '').replace(/\D/g, '');
  let url;
  try {
    url = await infinitePay.createCheckout({
      orderNsu,
      description: 'Créditos Dm Soluções',
      amountCents,
      redirectUrl: `${config.appUrl}${redirectPath}${redirectPath.includes('?') ? '&' : '?'}credit_order_nsu=${encodeURIComponent(orderNsu)}`,
      webhookUrl: config.appUrl.startsWith('https://') ? `${config.appUrl}/api/webhooks/ai-credits` : undefined,
      customer: { name: purchaser.name, email: purchaser.email, ...(phone ? { phone_number: `+${phone}` } : {}) },
    });
  } catch (error) {
    await prisma.aiCreditTopUp.update({ where: { id: topUp.id }, data: { status: 'failed' } });
    throw error;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('URL inválida');
  } catch {
    await prisma.aiCreditTopUp.update({ where: { id: topUp.id }, data: { status: 'failed' } });
    throw new AppError(502, 'A InfinitePay não retornou um link de pagamento seguro.', 'INFINITEPAY_ERROR');
  }
  return { url };
}

export async function settleAiCreditTopUp({ orderNsu, transactionNsu, slug, receiptUrl, userId }) {
  const topUp = await prisma.aiCreditTopUp.findFirst({
    where: { orderNsu, ...(userId ? { userId } : {}) },
  });
  if (!topUp) throw new AppError(404, 'Recarga de créditos não encontrada.');
  if (topUp.status === 'paid') return true;
  if (!slug || !transactionNsu) throw new AppError(400, 'Dados do pagamento incompletos.');
  const result = await infinitePay.checkPayment({ orderNsu, transactionNsu, slug });
  if (!result.paid) throw new AppError(402, 'A InfinitePay ainda não confirmou este pagamento. Aguarde e tente novamente.', 'NOT_PAID');
  if (result.amount !== topUp.amountCents) throw new AppError(400, 'O valor pago não confere com a recarga.');
  await ensureWallet(topUp.userId);
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.aiCreditTopUp.updateMany({
      where: { id: topUp.id, status: 'pending' },
      data: {
        status: 'paid', slug, transactionNsu, receiptUrl: receiptUrl || null, paidAt: new Date(),
      },
    });
    if (!claimed.count) return false;
    const amountMicros = BigInt(topUp.amountCents) * MICROS_PER_CENT;
    const wallet = await tx.aiCreditWallet.update({
      where: { userId: topUp.userId },
      data: { balanceMicros: { increment: amountMicros } },
    });
    await tx.aiCreditTransaction.create({
      data: {
        userId: topUp.userId, reference: `topup:${topUp.id}`, type: 'topup',
        amountMicros, balanceAfterMicros: wallet.balanceMicros,
      },
    });
    return true;
  });
}
