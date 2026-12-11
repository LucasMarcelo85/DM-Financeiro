import express, { Router } from 'express';
import { prisma } from '../prisma.js';
import { decrypt, safeEqual } from '../utils/secret.js';
import { evolutionTokenFor } from '../utils/webhooks.js';
import * as meta from '../services/meta.js';
import { parseInstagramWebhook } from '../services/instagram.js';
import { fromEvolution, ingestEvolution, ingestMeta } from '../services/audit.js';
import { receiveAiMessage, receiveInstagramMessage, receiveOwnMessage } from './ai.js';
import { config } from '../config.js';

const lastTouch = new Map(); // grava "último evento recebido" no máximo a cada 10 s por conexão

// Recebe as mensagens da Evolution (QR Code) e da Meta (API oficial). Sempre responde 200 depois de validar
// quem chamou, para o servidor de origem não ficar reenviando; erros internos só vão para o log.
const router = Router();

router.post('/evolution/:name', express.json({ limit: '40mb' }), async (req, res) => {
  const { name } = req.params;
  if (!safeEqual(req.query.token, evolutionTokenFor(name))) return res.status(401).json({ error: 'Token inválido.' });
  try {
    const inst = await prisma.instance.findUnique({ where: { name }, include: { user: true } });
    if (inst && inst.purpose === 'auditoria' && inst.provider === 'evolution') {
      if (Date.now() - (lastTouch.get(inst.id) || 0) > 10_000) {
        lastTouch.set(inst.id, Date.now());
        prisma.instance.update({ where: { id: inst.id }, data: { lastEventAt: new Date() } }).catch(() => {});
      }
      await ingestEvolution(inst, req.body?.event, req.body?.data);
    }
    const eventType = String(req.body?.event || '').toLowerCase().replace(/_/g, '.');
    if (inst?.provider === 'evolution' && eventType === 'messages.upsert') {
      const items = Array.isArray(req.body?.data) ? req.body.data : req.body?.data ? [req.body.data] : [];
      for (const item of items) {
        const message = fromEvolution(item);
        if (message && message.fromMe && !message.isGroup) {
          await receiveOwnMessage(inst, { phone: message.phone, text: message.body, externalId: message.externalId, type: message.type });
        }
        if (message && !message.fromMe && !message.isGroup && ['text', 'image', 'audio', 'document'].includes(message.type)) {
          await receiveAiMessage(inst, { phone: message.phone, name: message.chatName, text: message.body, externalId: message.externalId, type: message.type, media: message.media, jid: message.jid });
        }
      }
    }
  } catch (e) {
    console.error(`[webhook] erro ao receber evento de ${name}:`, e);
  }
  return res.json({ ok: true });
});

// A Meta confirma o endereço do webhook com um GET (hub.challenge).
router.get('/meta', async (req, res) => {
  const token = String(req.query['hub.verify_token'] || '');
  if (req.query['hub.mode'] === 'subscribe' && token && (await prisma.instance.findFirst({ where: { provider: 'meta', metaVerifyToken: token }, select: { id: true } }))) {
    return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || ''));
  }
  return res.status(403).send('Forbidden');
});

router.post('/meta', async (req, res) => {
  try {
    const events = meta.parseWebhook(req.body);
    for (const ev of events) {
      const insts = await prisma.instance.findMany({ where: { provider: 'meta', metaPhoneNumberId: ev.phoneNumberId }, include: { user: true } });
      for (const inst of insts) {
        // O App Secret assina cada webhook: sem assinatura válida a mensagem é ignorada.
        if (!meta.verifySignature(req.rawBody, req.get('x-hub-signature-256'), decrypt(inst.metaAppSecret))) continue;
        if (inst.purpose === 'auditoria') await ingestMeta(inst, ev);
        for (const message of ev.messages || []) {
          if (!message.fromMe && ['text', 'image', 'audio', 'document'].includes(message.type)) {
            await receiveAiMessage(inst, { phone: message.jid, name: message.pushName, text: message.body, externalId: message.externalId, type: message.type, media: message.media, jid: message.jid });
          }
        }
      }
    }
  } catch (e) {
    console.error('[webhook] erro ao receber evento da Meta:', e);
  }
  return res.json({ ok: true });
});

router.get('/instagram', (req, res) => {
  const token = String(req.query['hub.verify_token'] || '');
  if (
    req.query['hub.mode'] === 'subscribe'
    && config.instagram.webhookVerifyToken
    && safeEqual(token, config.instagram.webhookVerifyToken)
  ) {
    console.info('[webhook] Instagram callback verificado pela Meta.');
    return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || ''));
  }
  console.warn(`[webhook] verificação do callback Instagram recusada: subscribeMode=${req.query['hub.mode'] === 'subscribe'} verifyTokenConfigured=${Boolean(config.instagram.webhookVerifyToken)}.`);
  return res.status(403).send('Forbidden');
});

router.post('/instagram', async (req, res) => {
  const signature = req.get('x-hub-signature-256');
  if (!meta.verifySignature(req.rawBody, signature, config.instagram.appSecret)) {
    console.warn(`[webhook] evento Instagram recusado: signaturePresent=${Boolean(signature)} rawBodyPresent=${Buffer.isBuffer(req.rawBody)} appSecretConfigured=${Boolean(config.instagram.appSecret)}.`);
    return res.status(401).json({ error: 'Assinatura inválida.' });
  }
  try {
    const events = parseInstagramWebhook(req.body);
    let matchedAccounts = 0;
    let unmatchedAccounts = 0;
    let directMessages = 0;
    let comments = 0;
    for (const event of events) {
      directMessages += event.messages.length;
      comments += event.comments.length;
      const account = await prisma.aiInstagramAccount.findUnique({
        where: { instagramUserId: event.accountId },
      });
      if (!account) {
        unmatchedAccounts += 1;
        console.warn(`[webhook] Instagram sem conta correspondente no banco: entry.id=${event.accountId}`);
        continue;
      }
      matchedAccounts += 1;
      for (const message of event.messages) await receiveInstagramMessage(account, message, 'instagram_direct');
      for (const comment of event.comments) await receiveInstagramMessage(account, comment, 'instagram_comment');
    }
    console.info(`[webhook] Instagram recebido: objectIsInstagram=${req.body?.object === 'instagram'} entries=${Array.isArray(req.body?.entry) ? req.body.entry.length : 0} events=${events.length} matchedAccounts=${matchedAccounts} unmatchedAccounts=${unmatchedAccounts} directMessages=${directMessages} comments=${comments}.`);
    return res.json({ ok: true });
  } catch (error) {
    console.error('[webhook] erro ao receber evento do Instagram:', error);
    return res.status(500).json({ error: 'Falha ao processar o evento do Instagram.' });
  }
});

export default router;
