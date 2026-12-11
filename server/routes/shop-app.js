import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { prisma } from '../prisma.js';
import { config } from '../config.js';
import { AppError } from '../utils/helpers.js';
import { limitsFor } from '../plans.js';
import { computeAccess } from '../services/access.js';
import { ACTION_BY_METHOD, hasAction, cleanActions, readLimits } from '../services/app-access.js';
import { cleanShopAppMenuOrder } from '../services/menu-order.js';
import { instanceRouter } from './instances.js';
import { tokenRoutes } from './api-tokens.js';
import { catalogPaymentsRouter } from './catalog-payments.js';
import productRoutes from './products.js';
import catalogRoutes from './catalog.js';
import auditRoutes from './audit.js';
import inventoryRoutes from './inventory.js';
import contactRoutes from './contacts.js';
import scheduleRoutes from './schedules.js';
import receiptRoutes from './receipts.js';
import messageRoutes from './messages.js';
import mediaRoutes from './media.js';
import contractRoutes from './contracts.js';
import portfolioRoutes from './portfolios.js';
import storeRoutes from './stores.js';
import aiRoutes from './ai.js';
import marketingRoutes from './marketing.js';
import { publicUser } from '../services/access.js';
import { workspaceFor, workspaceUser } from '../services/workspace.js';
import { decodeImage } from '../utils/portfolio.js';

// Aplicativo do lojista: permissões e dados ficam restritos à loja/site associado ao acesso.
const router = Router();
const TOKEN_DAYS = 30;
const DUMMY_HASH = bcrypt.hashSync('dm-shop-app', 10);

const appName = (store) => store.appName || store.name;
const appColor = (store) => store.appColor || '#F2A33A';
async function appBranding(store) {
  const page = await prisma.portfolio.findFirst({
    where: { userId: store.userId, storeId: store.id, isMain: true },
    select: { data: true },
  });
  return page?.data?.branding || {};
}
const appForeground = (store) => {
  const hex = /^#([0-9a-f]{6})$/i.exec(appColor(store))?.[1] || 'F2A33A';
  const channel = (offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = channel(0) * 0.2126 + channel(2) * 0.7152 + channel(4) * 0.0722;
  const darkContrast = (luminance + 0.05) / 0.017;
  const lightContrast = 1.05 / (luminance + 0.05);
  return darkContrast >= lightContrast ? '#14202E' : '#FFFFFF';
};
const allowedPerms = (user, permissions, store) => {
  const limits = limitsFor(user);
  const tabs = limits.tabs;
  return permissions.filter((perm) => {
    if (perm === 'ia') return tabs.includes('ia');
    if (perm === 'marketing') return tabs.includes('marketing');
    if (perm === 'whatsapp') return tabs.includes('whatsapp') && limits.instances > 0 && (readLimits(store).wsInstances || 0) > 0;
    if (perm === 'contatos') return tabs.includes('clientes');
    if (perm === 'cobrancas') return tabs.includes('cobrancas');
    if (perm === 'contratos') return tabs.includes('contratos') && limits.contracts > 0;
    if (perm === 'portfolio') return tabs.includes('portfolio');
    if (perm === 'produtos') return tabs.includes('produtos') && limits.catalogProducts > 0;
    if (perm === 'pdv') return tabs.includes('pedidos') && limits.catalogProducts > 0;
    if (perm === 'pedidos' || perm === 'clientes' || perm === 'arquivados' || perm === 'estrategia') return tabs.includes('pedidos');
    if (perm === 'api') return tabs.includes('api');
    if (perm === 'entregas') return tabs.includes('pedidos') && limits.catalogProducts > 0;
    if (perm === 'estoque') return tabs.includes('produtos') && limits.catalogProducts > 0;
    if (perm === 'auditoria') return Boolean(store?.appAuditEnabled && store.appAuditInstanceLimit > 0) && tabs.includes('auditoria') && limits.auditInstances > 0;
    return false;
  });
};

async function storeFor(req) {
  const slug = String(req.query.u || req.body?.u || req.customDomain?.slug || '').toLowerCase();
  const store = slug ? await prisma.store.findUnique({ where: { slug }, include: { user: true } }) : null;
  if (!store || !store.appEnabled || limitsFor(store.user).stores < 1 || !computeAccess(store.user).hasAccess) throw new AppError(404, 'Aplicativo não encontrado.');
  return store;
}

router.get('/info', async (req, res) => {
  const store = await storeFor(req);
  const branding = await appBranding(store);
  const whatsapp = store.config?.orderNotifications?.recipients?.[0]?.phone || store.config?.whatsapp || '';
  res.json({
    name: store.appName || branding.siteName || store.config?.storeName || store.name,
    color: appColor(store),
    slug: store.slug,
    catalogUrl: store.customDomain && store.customDomainVerifiedAt ? `https://${store.customDomain}` : null,
    catalogEnabled: store.config?.catalogEnabled !== false,
    whatsapp: String(whatsapp).replace(/\D/g, ''),
  });
});

router.get('/manifest', async (req, res) => {
  const store = await storeFor(req);
  const branding = await appBranding(store);
  const name = store.appName || branding.siteName || store.config?.storeName || store.name;
  const start = req.customDomain ? '/app' : `/app/${store.slug}`;
  const icon = `/api/shop-app/icon?u=${encodeURIComponent(store.slug)}`;
  const mime = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(branding.logo || '')?.[1] || 'image/svg+xml';
  res.type('application/manifest+json').json({
    name, short_name: name.slice(0, 12), start_url: start, scope: start,
    display: 'standalone', background_color: '#ffffff', theme_color: appColor(store),
    icons: [{ src: icon, sizes: 'any', type: mime, purpose: 'any' }],
  });
});

router.get('/icon', async (req, res) => {
  const store = await storeFor(req);
  const branding = await appBranding(store);
  const logo = decodeImage(branding.logo || '');
  if (logo) {
    return res.set({
      'Content-Type': logo.mime,
      'Cache-Control': 'no-cache',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
    }).send(logo.buffer);
  }
  const name = store.appName || branding.siteName || store.config?.storeName || store.name;
  const letter = name.trim().charAt(0).toUpperCase().replace(/[<>&"']/g, '') || 'L';
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${appColor(store)}"/><text x="256" y="350" font-size="280" font-weight="700" text-anchor="middle" fill="${appForeground(store)}" font-family="sans-serif">${letter}</text></svg>`,
  );
});

router.post('/login', async (req, res) => {
  const store = await storeFor(req);
  const login = String(req.body?.login ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  const su = login ? await prisma.storeUser.findUnique({ where: { storeId_login: { storeId: store.id, login } } }) : null;
  const ok = await bcrypt.compare(password, su?.passwordHash || DUMMY_HASH);
  if (!su || !ok || !su.active) {
    const reason = !su ? 'acesso_inexistente' : !su.active ? 'acesso_desativado' : 'senha_incorreta';
    // Diagnóstico: registra qual usuário/loja/aparelho tentou entrar (nunca a senha).
    console.warn('[shop-app] login recusado', {
      storeId: store.id, slug: store.slug, reason, login: login.slice(0, 40),
      host: req.get('host'), agent: String(req.get('user-agent') || '').slice(0, 80),
    });
    throw new AppError(401, 'Usuário ou senha incorretos.', 'UNAUTHENTICATED');
  }
  const token = jwt.sign({ su: su.id, k: 'shop' }, config.jwtSecret, { expiresIn: `${TOKEN_DAYS}d` });
  res.json({ token, ...meDTO(su, store) });
});

async function shopAuth(req, _res, next) {
  const m = /^Bearer\s+(.+)$/.exec(req.get('authorization') || '');
  let id;
  try {
    const payload = jwt.verify(m?.[1] || '', config.jwtSecret);
    if (payload.k !== 'shop') throw new Error('tipo');
    id = payload.su;
  } catch {
    throw new AppError(401, 'Entre novamente no aplicativo.', 'UNAUTHENTICATED');
  }
  const su = await prisma.storeUser.findUnique({ where: { id }, include: { store: { include: { user: true } } } });
  if (!su || !su.active || !su.store.appEnabled || limitsFor(su.store.user).stores < 1) throw new AppError(401, 'Acesso desativado. Fale com a loja.', 'UNAUTHENTICATED');
  // O token só vale no app da loja que o emitiu (endereço /app/:slug ou domínio próprio).
  const askedSlug = String(req.get('x-shop-slug') || req.customDomain?.slug || '').toLowerCase();
  if (askedSlug && askedSlug !== su.store.slug) throw new AppError(401, 'Entre novamente no aplicativo.', 'UNAUTHENTICATED');
  if (!computeAccess(su.store.user).hasAccess) throw new AppError(402, 'A licença desta loja expirou.', 'PAYMENT_REQUIRED');
  if (su.mustChangePassword
    && !((req.method === 'GET' && req.path === '/me') || (req.method === 'POST' && req.path === '/password'))) {
    throw new AppError(403, 'Cadastre uma nova senha para continuar.', 'PASSWORD_CHANGE_REQUIRED');
  }
  req.user = su.store.user;
  req.forcedStore = su.store.id;
  req.forcedAuditScope = `store:${su.store.id}`;
  req.shopUser = su;
  req.shopPerms = allowedPerms(su.store.user, su.perms.split(',').filter(Boolean), su.store);
  req.shopActions = null; // o app libera menus inteiros; ver/criar/editar/excluir não é mais configurável
  next();
}

const ACTION_LABEL = { ver: 'visualizar', criar: 'criar', editar: 'editar', excluir: 'excluir' };
const needPerm = (...any) => (req, _res, next) => {
  const areas = any.filter((p) => req.shopPerms.includes(p));
  if (!areas.length) throw new AppError(403, 'Seu acesso não libera esta área.', 'FORBIDDEN');
  const action = req.shopActionOverride || ACTION_BY_METHOD[req.method] || 'editar';
  if (!areas.some((area) => hasAction(req.shopActions, area, action))) {
    throw new AppError(403, `Seu acesso não permite ${ACTION_LABEL[action]} nesta área.`, 'FORBIDDEN');
  }
  next();
};

const needTab = (tab) => (req, _res, next) => {
  if (!limitsFor(req.user).tabs.includes(tab)) throw new AppError(403, 'Esta área não está disponível no plano da loja.', 'TAB_NOT_IN_PLAN');
  next();
};

const meDTO = (su, store) => {
  const perms = allowedPerms(store.user, su.perms.split(',').filter(Boolean), store);
  return {
    user: {
      id: su.id, menuOrder: Array.isArray(su.menuOrder) ? su.menuOrder : [],
      name: su.name, login: su.login, perms, actions: cleanActions(su.permActions, perms),
      isPrimary: su.isPrimary, mustChangePassword: su.mustChangePassword,
    },
    app: {
      id: store.id, name: appName(store), color: appColor(store),
      whatsapp: String(store.config?.whatsapp || '').replace(/\D/g, ''),
      auditSend: Boolean(store.appAuditEnabled && store.appAuditInstanceLimit > 0 && limitsFor(store.user).auditSend),
    },
  };
};

router.get('/me', shopAuth, (req, res) => {
  res.json(meDTO(req.shopUser, req.shopUser.store));
});

router.put('/menu-order', shopAuth, async (req, res) => {
  const menuOrder = cleanShopAppMenuOrder(req.body?.order);
  const updated = await prisma.storeUser.update({ where: { id: req.shopUser.id }, data: { menuOrder } });
  res.json(meDTO(updated, req.shopUser.store));
});

router.post('/password', shopAuth, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const password = String(req.body?.newPassword ?? '');
  if (password.length < 6 || password.length > 72) {
    throw new AppError(400, 'A nova senha precisa ter de 6 a 72 caracteres.');
  }
  if (!req.shopUser.mustChangePassword
    && !await bcrypt.compare(currentPassword, req.shopUser.passwordHash)) {
    throw new AppError(400, 'A senha atual está incorreta.');
  }
  const updated = await prisma.storeUser.update({
    where: { id: req.shopUser.id },
    data: { passwordHash: await bcrypt.hash(password, 10), mustChangePassword: false },
  });
  res.json({ ...meDTO(updated, req.shopUser.store) });
});

const needPrimary = (req, _res, next) => {
  if (!req.shopUser.isPrimary) throw new AppError(403, 'Somente o usuário principal pode administrar os acessos do aplicativo.', 'FORBIDDEN');
  next();
};

router.get('/team', shopAuth, needPrimary, async (req, res) => {
  const [users, flows, accessCount] = await Promise.all([
    prisma.storeUser.findMany({ where: { storeId: req.forcedStore, isPrimary: false }, orderBy: { createdAt: 'asc' } }),
    prisma.stockFlow.findMany({ where: { userId: req.user.id, storeId: req.forcedStore }, select: { id: true, name: true, isDefault: true } }),
    prisma.storeUser.count({ where: { storeId: req.forcedStore } }),
  ]);
  const permittedFlows = req.shopUser.stockFlowIds;
  const visibleFlows = flows.filter((flow) => permittedFlows.includes(flow.id));
  res.json({
    users: users.map((user) => {
      const perms = allowedPerms(req.user, user.perms.split(',').filter(Boolean), req.shopUser.store);
      return {
        id: user.id, name: user.name, login: user.login, active: user.active,
        perms, actions: cleanActions(user.permActions, perms), stockFlowIds: user.stockFlowIds,
      };
    }),
    availablePerms: req.shopPerms,
    availableActions: cleanActions(req.shopActions, req.shopPerms),
    flows: visibleFlows,
    permittedFlowIds: permittedFlows,
    accessCount,
    accessLimit: Math.min(req.shopUser.store.appUserLimit, limitsFor(req.user).appUsers),
  });
});

router.post('/team/users', shopAuth, needPrimary, async (req, res) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 80);
  const login = String(req.body?.login ?? '').trim().toLowerCase().slice(0, 80);
  if (!name || !login) throw new AppError(400, 'Informe o nome e o usuário de acesso.');
  if (!Array.isArray(req.body?.perms) || !req.body.perms.length) {
    throw new AppError(400, 'Escolha pelo menos uma área para este acesso.');
  }
  if (req.body.perms.some((perm) => !req.shopPerms.includes(perm))) {
    throw new AppError(403, 'Você só pode liberar áreas que também estão disponíveis no seu acesso.', 'FORBIDDEN');
  }
  const perms = [...new Set(req.body.perms)];
  const permittedFlowIds = req.shopUser.stockFlowIds || [];
  const requestedFlowIds = req.body?.stockFlowIds === undefined ? permittedFlowIds : req.body.stockFlowIds;
  if (!Array.isArray(requestedFlowIds) || requestedFlowIds.some((flowId) =>
    !Number.isSafeInteger(Number(flowId)) || !permittedFlowIds.includes(Number(flowId)))) {
    throw new AppError(403, 'Você só pode liberar fluxos de estoque que estão no seu próprio acesso.', 'FORBIDDEN');
  }
  const maxUsers = Math.min(req.shopUser.store.appUserLimit, limitsFor(req.user).appUsers);
  if (maxUsers < 1) throw new AppError(403, 'O plano atual não inclui acessos ao aplicativo da loja.', 'LIMIT_REACHED');
  const password = crypto.randomBytes(9).toString('base64url');
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    const user = await prisma.$transaction(async (tx) => {
      const accessCount = await tx.storeUser.count({ where: { storeId: req.forcedStore } });
      if (accessCount >= maxUsers) throw new AppError(403, `Esta loja atingiu o limite de ${maxUsers} acessos.`, 'LIMIT_REACHED');
      return tx.storeUser.create({
        data: {
          storeId: req.forcedStore,
          name,
          login,
          passwordHash,
          perms: perms.join(','),
          permActions: cleanActions(req.shopActions, perms),
          stockFlowIds: [...new Set(requestedFlowIds.map(Number))],
          isPrimary: false,
          mustChangePassword: true,
        },
      });
    }, { isolationLevel: 'Serializable' });
    res.status(201).json({ user: { id: user.id, name: user.name, login: user.login }, temporaryPassword: password });
  } catch (error) {
    if (error?.code === 'P2002') throw new AppError(409, 'Já existe um acesso com esse usuário nesta loja.');
    if (error?.code === 'P2034') throw new AppError(409, 'Os acessos da loja foram alterados ao mesmo tempo. Atualize a tela e tente novamente.', 'CONCURRENT_UPDATE');
    throw error;
  }
});

router.patch('/team/users/:uid', shopAuth, needPrimary, async (req, res) => {
  const id = Number(req.params.uid);
  const user = Number.isSafeInteger(id)
    ? await prisma.storeUser.findFirst({ where: { id, storeId: req.forcedStore, isPrimary: false } })
    : null;
  if (!user) throw new AppError(404, 'Acesso não encontrado.');

  const data = {};
  if (req.body?.perms !== undefined) {
    if (!Array.isArray(req.body.perms) || !req.body.perms.length
      || req.body.perms.some((perm) => !req.shopPerms.includes(perm))) {
      throw new AppError(403, 'Você só pode liberar áreas que também estão disponíveis no seu acesso.', 'FORBIDDEN');
    }
    data.perms = [...new Set(req.body.perms)].join(',');
  }
  if (req.body?.perms !== undefined || req.body?.actions !== undefined) {
    const areas = (data.perms ?? user.perms).split(',').filter(Boolean);
    const next = cleanActions(req.body.actions ?? user.permActions, areas);
    const mine = cleanActions(req.shopActions, req.shopPerms);
    if (areas.some((area) => next[area].some((a) => !(mine[area] || []).includes(a)))) {
      throw new AppError(403, 'Você só pode liberar ações que também estão disponíveis no seu acesso.', 'FORBIDDEN');
    }
    data.permActions = next;
  }
  if (req.body?.stockFlowIds !== undefined) {
    const allowedFlowIds = req.shopUser.stockFlowIds;
    if (!Array.isArray(req.body.stockFlowIds) || req.body.stockFlowIds.some((flowId) =>
      !Number.isSafeInteger(Number(flowId)) || !allowedFlowIds.includes(Number(flowId)))) {
      throw new AppError(403, 'Você só pode liberar fluxos de estoque que estão no seu próprio acesso.', 'FORBIDDEN');
    }
    data.stockFlowIds = [...new Set(req.body.stockFlowIds.map(Number))];
  }
  if (typeof req.body?.active === 'boolean') data.active = req.body.active;
  if (!Object.keys(data).length) throw new AppError(400, 'Nada para atualizar.');
  await prisma.storeUser.update({ where: { id }, data });
  res.json({ ok: true });
});

router.patch('/catalog/availability', shopAuth, needPrimary, async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') throw new AppError(400, 'Informe se o catálogo deve ficar ativo.');
  const store = await prisma.store.findUnique({
    where: { id: req.forcedStore },
    select: { config: true },
  });
  if (!store) throw new AppError(404, 'Loja não encontrada.');
  const config = { ...(store.config || {}), catalogEnabled: req.body.enabled };
  await prisma.store.update({ where: { id: req.forcedStore }, data: { config } });
  res.json({ catalogEnabled: config.catalogEnabled });
});

router.use('/inventory', shopAuth, needPerm('estoque'), inventoryRoutes);

// Lojista administra os produtos da loja, sem alterar preferências globais da conta.
router.use('/products', shopAuth, needPerm('produtos', 'pdv', 'estoque'), (req, _res, next) => {
  if (!req.shopPerms.includes('produtos')) {
    if (req.method !== 'GET' || req.path !== '/') throw new AppError(403, 'Seu acesso só libera a consulta de produtos para o PDV.', 'FORBIDDEN');
    return needTab(req.shopPerms.includes('estoque') ? 'produtos' : 'pedidos')(req, _res, next);
  }
  return needTab('produtos')(req, _res, next);
}, (req, _res, next) => {
  if (req.path.startsWith('/preferences') && req.method !== 'GET' && !req.shopUser.isPrimary) {
    throw new AppError(403, 'Somente o usuário principal pode configurar as faixas de preço.', 'FORBIDDEN');
  }
  next();
}, productRoutes);

// Pedidos, clientes e configurações do catálogo usam sempre o escopo forçado da loja.
router.use('/catalog', shopAuth, needTab('pedidos'), (req, _res, next) => {
  if (req.path.startsWith('/payments')) return next();
  if (/^\/settings(?:\/branding|\/test-shipping)?$/.test(req.path)) {
    const allowed = req.method === 'GET' || req.method === 'PUT' || (req.method === 'POST' && req.path.endsWith('/test-shipping'));
    if (!allowed) throw new AppError(403, 'A ação não está liberada para o aplicativo.', 'FORBIDDEN');
    return needPerm('entregas')(req, _res, next);
  }
  const isCustomers = /^\/customers(?:\/|$)/.test(req.path);
  const isOrders = /^\/orders(?:\/|$)/.test(req.path);
  const isPOS = /^\/pos(?:\/|$)/.test(req.path);
  const isStrategy = req.path === '/strategy';
  const isCustomerTransfer = /^\/customers\/(?:export|import)$/.test(req.path);
  const isOrderTransfer = /^\/orders\/(?:export|import)$/.test(req.path);
  const isOrderSent = req.method === 'PATCH' && /^\/orders\/\d+\/sent$/.test(req.path);
  const isOrderItemsEdit = req.method === 'PATCH' && /^\/orders\/\d+\/items$/.test(req.path);
  const isRestore = req.method === 'POST' && /^\/orders\/\d+\/restore$/.test(req.path);
  const isArchive = req.method === 'POST' && req.path === '/orders/bulk-delete';
  const allowed = (isPOS && (req.method === 'GET' || req.method === 'POST' || req.method === 'PUT'))
    || (isCustomers && (req.method === 'GET' || req.method === 'POST' || req.method === 'PATCH' || req.method === 'DELETE' || isCustomerTransfer && (req.method === 'GET' || req.method === 'POST')))
    || (isOrders && (req.method === 'GET' || (req.method === 'PATCH' && /^\/orders\/\d+$/.test(req.path)) || isOrderItemsEdit || isOrderSent || isOrderTransfer && (req.method === 'GET' || req.method === 'POST')))
    || (isStrategy && req.method === 'GET')
    || isRestore || isArchive;
  if (!allowed) throw new AppError(403, 'A ação não está liberada para o aplicativo.', 'FORBIDDEN');
  const archivedArea = isRestore || (req.path === '/orders' && req.query.view === 'log');
  const area = isPOS ? 'pdv' : isStrategy ? 'estrategia' : isCustomers ? 'clientes' : archivedArea ? 'arquivados' : 'pedidos';
  if (isArchive) req.shopActionOverride = 'excluir';
  else if (isRestore) req.shopActionOverride = 'editar';
  needPerm(area)(req, _res, next);
}, catalogRoutes);

router.use('/catalog/payments', shopAuth, needPerm('entregas'), needTab('pedidos'), catalogPaymentsRouter);
router.use('/tokens', shopAuth, needPerm('api'), needTab('api'), tokenRoutes);
router.use('/audit/instances', shopAuth, needPerm('auditoria'), needTab('auditoria'), instanceRouter('auditoria'));
router.use('/audit', shopAuth, needPerm('auditoria'), needTab('auditoria'), auditRoutes);

// Área de trabalho do app: WhatsApp, clientes, lembretes, contratos, portfólio e IA ficam separados do dono.
// As rotas existentes são reaproveitadas, mas rodam como o usuário interno do app (veja services/workspace.js).
const needAnyPerm = (...areas) => (req, _res, next) => {
  if (!areas.some((area) => req.shopPerms.includes(area))) throw new AppError(403, 'Seu acesso não libera esta área.', 'FORBIDDEN');
  next();
};
async function useWorkspace(req, _res, next) {
  const store = req.shopUser.store;
  const ws = await workspaceFor(store, req.user);
  req.owner = req.user;
  req.user = workspaceUser(ws, store, req.owner);
  next();
}
const workspaceArea = (path, areas, handler) => router.use(`/ws/${path}`, shopAuth, needAnyPerm(...areas), useWorkspace, handler);
const SCHEDULING = ['cobrancas'];
const appInstanceAreas = ['whatsapp', 'entregas', ...SCHEDULING, 'ia'];
const appInstanceRoutes = instanceRouter('envio');
router.use('/instances', shopAuth, needAnyPerm(...appInstanceAreas), useWorkspace, appInstanceRoutes);
workspaceArea('instances', appInstanceAreas, appInstanceRoutes);
workspaceArea('contacts', ['contatos', ...SCHEDULING], contactRoutes);
workspaceArea('schedules', SCHEDULING, scheduleRoutes);
workspaceArea('receipts', SCHEDULING, receiptRoutes);
workspaceArea('messages', ['whatsapp', ...SCHEDULING], messageRoutes);
workspaceArea('media', SCHEDULING, mediaRoutes);
workspaceArea('contracts', ['contratos'], contractRoutes);
// Domínio: o app usa o mesmo domínio da loja (o dono vê e gerencia o mesmo em Lojas). Reaproveita as rotas de /stores/:id/domain.
router.use('/portfolios/domain', shopAuth, needAnyPerm('portfolio'), (req, res, next) => {
  req.url = `/${req.forcedStore}/domain${req.url === '/' ? '' : req.url}`;
  storeRoutes(req, res, next);
});
// Portfólio: o app edita a página principal da própria loja (regras em routes/portfolios.js).
router.use('/portfolios', shopAuth, needAnyPerm('portfolio'), portfolioRoutes);
workspaceArea('ai', ['ia'], aiRoutes);
workspaceArea('marketing', ['marketing'], marketingRoutes);

router.get('/ws/me', shopAuth, useWorkspace, (req, res) => res.json({ user: publicUser(req.user) }));
router.get('/ws/stores', shopAuth, (_req, res) => res.json({ stores: [], limit: 0 }));

export default router;