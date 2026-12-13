export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Token de desbloqueio do PIN: fica só na memória desta tela (nunca em cookie nem localStorage), então atualizar a página ou abrir em outro aparelho pede o PIN de novo.
let pinToken = null;
export const setPinToken = (t) => { pinToken = t || null; };

let activeNetworkRequests = 0;
const notifyNetworkActivity = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('dm:network-activity', { detail: { count: activeNetworkRequests } }));
  }
};

export const getNetworkActivityCount = () => activeNetworkRequests;

export async function withNetworkActivity(operation) {
  activeNetworkRequests += 1;
  notifyNetworkActivity();
  try {
    return await operation();
  } finally {
    activeNetworkRequests = Math.max(0, activeNetworkRequests - 1);
    notifyNetworkActivity();
  }
}

// Loja ativa do painel (null = loja principal). Os recursos com dados por loja recebem `?store=`.
const STORE_KEY = 'dm:store';
export const getActiveStore = () => (/^\/app(\/|$)/.test(window.location.pathname) ? null : localStorage.getItem(STORE_KEY) || null);
export const setActiveStore = (id) => { if (id) localStorage.setItem(STORE_KEY, String(id)); else localStorage.removeItem(STORE_KEY); };
const SCOPED = /^\/(products|catalog|inventory|portfolios|instances|ai|marketing)(\/|\?|$)/;
const AUDIT_SCOPE_KEY = 'dm:audit-scope';
export const getActiveAuditScope = () => {
  const scope = sessionStorage.getItem(AUDIT_SCOPE_KEY) || 'main';
  return scope === 'app' || !/^(main|store:\d+)$/.test(scope) ? 'main' : scope;
};
export const setActiveAuditScope = (scope) => { if (scope && scope !== 'main') sessionStorage.setItem(AUDIT_SCOPE_KEY, scope); else sessionStorage.removeItem(AUDIT_SCOPE_KEY); };
const scoped = (url) => {
  const store = getActiveStore();
  if (store && SCOPED.test(url) && !/^\/portfolios\/domain/.test(url) && !/[?&]store=/.test(url)) {
    url = `${url}${url.includes('?') ? '&' : '?'}store=${store}`;
  }
  const scope = getActiveAuditScope();
  if (scope !== 'main' && /^\/audit\//.test(url) && !/[?&]scope=/.test(url)) {
    url = `${url}${url.includes('?') ? '&' : '?'}scope=${encodeURIComponent(scope)}`;
  }
  return url;
};

// Aplicativo do lojista (/app): o login é outro e as telas de Produtos e Pedidos reaproveitam as mesmas chamadas, redirecionadas para /shop-app.
const SHOP_KEY = 'dm:shop-token';
const memoryShopTokens = new Map();
export const isShopMode = () => /^\/app(\/|$)/.test(window.location.pathname);
// Cada loja tem sua própria sessão: o token fica guardado por endereço do app, para não misturar lojas no mesmo navegador.
export const shopSlug = () => decodeURIComponent(/^\/app\/([^/?#]+)/.exec(window.location.pathname)?.[1] || '').toLowerCase();
const shopKey = () => `${SHOP_KEY}:${shopSlug() || 'domain'}`;
export const getShopToken = () => {
  const key = shopKey();
  try {
    const token = localStorage.getItem(key);
    if (token) return token;
  } catch { /* Alguns navegadores bloqueiam o armazenamento persistente. */ }
  try {
    const token = sessionStorage.getItem(key);
    if (token) return token;
  } catch { /* A sessão em memória ainda permite usar o app até fechar a página. */ }
  return memoryShopTokens.get(key) || null;
};
export const setShopToken = (token) => {
  const key = shopKey();
  if (!token) {
    memoryShopTokens.delete(key);
    try { localStorage.removeItem(key); } catch { /* O armazenamento pode estar indisponível neste navegador. */ }
    try { sessionStorage.removeItem(key); } catch { /* A sessão em memória também foi removida. */ }
    return;
  }
  memoryShopTokens.set(key, token);
  try {
    localStorage.setItem(key, token);
    return;
  } catch { /* Tenta manter a sessão até o fechamento da aba. */ }
  try {
    sessionStorage.setItem(key, token);
  } catch { /* Mantém a sessão em memória se o navegador bloquear ambos os armazenamentos. */ }
};
const SHOP_ROUTES = /^\/(products|catalog|inventory|portfolios|instances|tokens|audit|team)(\/|\?|$)/;
// Menus com dados próprios do app (WhatsApp, clientes, lembretes, contratos, portfólio e IA) usam /shop-app/ws.
const WORKSPACE_ROUTES = /^\/(instances|contacts|schedules|receipts|messages|media|contracts|ai|marketing|stores)(\/|\?|$)/;
let workspaceMode = false;
export const setWorkspaceMode = (on) => { workspaceMode = Boolean(on); };

async function request(method, url, body, contentType = null, responseType = 'json') {
  return withNetworkActivity(() => performRequest(method, url, body, contentType, responseType));
}

async function performRequest(method, url, body, contentType = null, responseType = 'json') {
  let res;
  const shop = isShopMode();
  // No app da loja, rotas de dados do espaço de trabalho (clientes, cobranças, contratos...) SEMPRE vão para /shop-app/ws,
  // mesmo que a tela ainda não tenha chamado setWorkspaceMode (corrida de carregamento). Antes, nesse caso a chamada ia para
  // a rota do painel do dono (login por cookie) e, em aparelhos sem cookie válido, devolvia "Sua sessão expirou".
  const target = shop
    ? (WORKSPACE_ROUTES.test(url) && (workspaceMode || !SHOP_ROUTES.test(url)) ? `/shop-app/ws${url}` : SHOP_ROUTES.test(url) ? `/shop-app${url}` : url)
    : scoped(url);
  const shopTarget = shop && target.startsWith('/shop-app');
  const auth = shop && getShopToken() ? { Authorization: `Bearer ${getShopToken()}`, 'X-Shop-Slug': shopSlug() } : {};
  try {
    res = await fetch(`/api${target}`, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': contentType || 'application/json' } : {}), ...(pinToken ? { 'X-Pin-Token': pinToken } : {}), ...auth },
      body: body !== undefined ? (contentType ? body : JSON.stringify(body)) : undefined,
      // No app da loja o login é pelo token (Bearer): nunca envia o cookie do painel do dono, que pode estar velho/inválido neste aparelho.
      credentials: shop ? 'omit' : 'same-origin',
    });
  } catch {
    throw new ApiError('Sem conexão com o servidor. Verifique sua internet e tente de novo.', 0);
  }
  let data = null;
  if (res.ok && responseType === 'blob') {
    data = await res.blob();
  } else {
    try {
      data = await res.json();
    } catch {
      /* resposta sem corpo */
    }
  }
  if (!res.ok) {
    // Só derruba a sessão do app quando o 401 veio de uma rota do próprio app (/shop-app). Um 401 de outra rota não invalida o token.
    if (shopTarget && res.status === 401 && getShopToken()) {
      setShopToken(null);
      window.dispatchEvent(new CustomEvent('dm:shop-logout', {
        detail: { message: data?.error || 'Sua sessão expirou. Entre novamente no aplicativo.' },
      }));
    }
    if (shop && res.status === 403 && data?.code === 'PASSWORD_CHANGE_REQUIRED') window.dispatchEvent(new Event('dm:shop-password-required'));
    if (res.status === 402 && data?.code === 'PAYMENT_REQUIRED') window.dispatchEvent(new Event('dm:payment-required'));
    if (res.status === 423 && data?.code === 'PIN_REQUIRED') window.dispatchEvent(new Event('dm:pin-required')); // a aba foi travada de novo: a tela pede o PIN
    throw new ApiError(data?.error || 'Algo deu errado. Tente novamente.', res.status, data?.code);
  }
  return data;
}

export const api = {
  get: (u) => request('GET', u),
  getFile: (u) => request('GET', u, undefined, null, 'blob'),
  post: (u, b = {}) => request('POST', u, b),
  postFile: (u, file, mimeType = file.type || 'application/octet-stream') => request('POST', u, file, mimeType),
  put: (u, b = {}) => request('PUT', u, b),
  patch: (u, b = {}) => request('PATCH', u, b),
  del: (u, b) => request('DELETE', u, b),
};