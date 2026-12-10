import dotenv from 'dotenv';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');
dotenv.config({ path: path.join(ROOT, '.env') });

const env = process.env;
// Algumas plataformas entregam o valor com aspas literais; remove-as.
const stripQuotes = (s) => String(s || '').trim().replace(/^(['"])(.*)\1$/, '$2');
const trimSlash = (s) => String(s || '').trim().replace(/\/+$/, '');
const positive = (v, fallback) => {
  const n = Number(String(v ?? '').trim().replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const configuredJwtSecret = (env.JWT_SECRET || '').trim();
const missingJwtSecret = !configuredJwtSecret || configuredJwtSecret === 'troque-por-uma-frase-longa-e-aleatoria';
if (missingJwtSecret && env.NODE_ENV === 'production') {
  throw new Error('[config] JWT_SECRET é obrigatório em produção e precisa ser igual em todas as instâncias do servidor.');
}
let jwtSecret = configuredJwtSecret;
if (missingJwtSecret) {
  jwtSecret = crypto.randomBytes(48).toString('hex');
  console.warn('[config] JWT_SECRET não definido: usando uma chave temporária apenas para desenvolvimento local.');
}

// Chave que protege (criptografa) os tokens da API oficial da Meta guardados no banco.
// Use ENCRYPTION_KEY fixa em produção; sem ela usa o JWT_SECRET.
const encryptionSeed = (env.ENCRYPTION_KEY || '').trim() || jwtSecret;
const appUrl = trimSlash(env.APP_URL) || 'http://localhost:5173';

export const config = {
  port: positive(env.PORT, 3001),
  appUrl,
  serverIp: (env.SERVER_IP || '').trim(),
  trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true' ? 1 : 0,
  jwtSecret,
  secretKey: crypto.createHash('sha256').update(`dm-financeiro:${encryptionSeed}`).digest(),
  databaseUrl: stripQuotes(env.DATABASE_URL),
  timezone: (env.APP_TIMEZONE || 'America/Sao_Paulo').trim(),
  scheduler: {
    enabled: env.SCHEDULER_ENABLED !== 'false',
    intervalMs: Math.max(1, positive(env.SCHEDULER_INTERVAL_SECONDS, 30)) * 1000,
  },
  trialDays: positive(env.TRIAL_DAYS, 7),
  accessDays: positive(env.ACCESS_DAYS, 30),
  // Dias após a licença vencer para a conta ser apagada de vez. 0 = nunca apaga (padrão, por segurança).
  expiredAccountDays: Math.max(0, Math.floor(Number(env.EXPIRED_ACCOUNT_DAYS) || 0)),
  admin: {
    name: (env.ADMIN_NAME || 'Administrador').trim(),
    email: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
    password: env.ADMIN_PASSWORD || '',
    document: (env.ADMIN_DOCUMENT || '').replace(/\D/g, ''),
  },
  evolution: {
    url: trimSlash(env.EVOLUTION_API_URL),
    apiKey: (env.EVOLUTION_API_KEY || '').trim(),
    integration: (env.EVOLUTION_INTEGRATION || 'WHATSAPP-BAILEYS').trim(),
    messageDelayMs: Math.min(positive(env.EVOLUTION_MESSAGE_DELAY_MS, 1200), 10000),
  },
  infinitepay: {
    handle: (env.INFINITEPAY_HANDLE || '').trim().replace(/^\$/, ''),
    apiUrl: trimSlash(env.INFINITEPAY_API_URL) || 'https://api.checkout.infinitepay.io',
  },
  ai: {
    apiKey: stripQuotes(env.OPENAI_API_KEY),
    model: 'gpt-6.1-terra',
    usdBrlRate: positive(env.AI_USD_BRL_RATE, 0),
    inputUsdPerMillion: 1,
    cachedInputUsdPerMillion: 0.05,
    outputUsdPerMillion: 5,
    imageModel: (env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6-sunburst').trim(),
    imageInputUsdPerMillion: positive(env.AI_IMAGE_INPUT_USD_PER_MILLION, 8),
    imageCachedInputUsdPerMillion: positive(env.AI_IMAGE_CACHED_INPUT_USD_PER_MILLION, 2),
    imageOutputUsdPerMillion: positive(env.AI_IMAGE_OUTPUT_USD_PER_MILLION, 30),
    transcriptionModel: 'gpt-transcribe',
    transcriptionUsdPerMinute: 0.0045,
  },
  instagram: {
    appId: stripQuotes(env.INSTAGRAM_APP_ID),
    appSecret: stripQuotes(env.INSTAGRAM_APP_SECRET),
    apiVersion: (env.INSTAGRAM_API_VERSION || 'v27.0').trim(),
    webhookUrl: trimSlash(env.INSTAGRAM_WEBHOOK_URL) || `${appUrl}/api/webhooks/instagram`,
    webhookVerifyToken: stripQuotes(env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN),
  },
  webPush: {
    publicKey: stripQuotes(env.VAPID_PUBLIC_KEY),
    privateKey: stripQuotes(env.VAPID_PRIVATE_KEY),
    subject: stripQuotes(env.VAPID_SUBJECT),
  },
  easypanel: {
    url: trimSlash(env.EASYPANEL_API_URL),
    apiKey: (env.EASYPANEL_API_KEY || '').trim(),
    projectName: (env.EASYPANEL_PROJECT_NAME || '').trim(),
    serviceName: (env.EASYPANEL_SERVICE_NAME || '').trim(),
  },
  // Auditoria: o servidor também busca as mensagens sozinho (além do webhook), para a tela nunca depender só dele.
  // AUDIT_SYNC_SECONDS=0 desliga. Com alguém olhando a tela a busca é a cada AUDIT_SYNC_SECONDS; sem ninguém, a cada AUDIT_SYNC_IDLE_SECONDS.
  auditSync: {
    intervalMs: Math.max(0, Number(env.AUDIT_SYNC_SECONDS ?? 15)) * 1000,
    idleMs: Math.max(1, Number(env.AUDIT_SYNC_IDLE_SECONDS ?? 300)) * 1000,
    mediaMaxBytes: Math.max(1, Number(env.AUDIT_MEDIA_MAX_MB ?? 20)) * 1024 * 1024,
  },
  // Serviços externos do catálogo (CEP, mapa, rota e frete). Não precisam de chave no .env: o token do SuperFrete é
  // cadastrado por cada usuário na própria tela. Os endereços abaixo só existem para testes ou para trocar de provedor.
  geo: {
    viacep: (env.VIACEP_URL || 'https://viacep.com.br').replace(/\/$/, ''),
    nominatim: (env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org').replace(/\/$/, ''),
    osrm: (env.OSRM_URL || 'https://router.project-osrm.org').replace(/\/$/, ''),
    superfrete: (env.SUPERFRETE_URL || 'https://api.superfrete.com').replace(/\/$/, ''),
    superfreteSandbox: (env.SUPERFRETE_SANDBOX_URL || 'https://sandbox.superfrete.com').replace(/\/$/, ''),
    superfreteToken: (env.SUPERFRETE_TOKEN || '').trim(),
    superfreteUserAgent: (env.SUPERFRETE_USER_AGENT || 'DM-Financeiro/1.0 (catalogo digital)').trim(),
  },
  // Limite geral de requisições por IP por minuto (a API inteira). Só mude se precisar.
  rateLimitPerMinute: Math.max(60, Number(env.RATE_LIMIT_PER_MINUTE ?? 600)),
  // Pedidos ativos são arquivados aos 90 dias; os arquivados são removidos após 20 dias.
  orderRetentionDays: 90,
  archivedOrderRetentionDays: 20,
  // Mensagens da auditoria com mais de 60 dias são apagadas sozinhas (para não encher o banco).
  // A tela oferece os filtros de 7, 30 e 60 dias.
  auditRetentionDays: 60,
  // Por quanto tempo o código PIN fica "destravado" depois de digitado.
  pinUnlockMinutes: 5,
  // API oficial do WhatsApp (Meta Cloud API).
  meta: {
    graphUrl: trimSlash(env.META_GRAPH_URL) || 'https://graph.facebook.com',
    apiVersion: (env.META_API_VERSION || 'v21.0').trim(),
  },
  // Preço MENSAL INICIAL de cada plano, em reais: só é usado na primeira execução, para criar os planos no banco.
  // Depois disso o administrador altera valores e limites na tela "Planos" do painel.
  // Semestral (paga 5 de 6 meses) e anual (paga 9 de 12) saem do preço mensal.
  prices: {
    bronze: positive(env.PLAN_BRONZE_PRICE, 34.9),
    prata: positive(env.PLAN_PRATA_PRICE, 54.9),
    ouro: positive(env.PLAN_OURO_PRICE, 64.9),
  },
};

export const evolutionConfigured = () => Boolean(config.evolution.url && config.evolution.apiKey);
export const infinitepayConfigured = () => Boolean(config.infinitepay.handle);
