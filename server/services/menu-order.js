import { AppError } from '../utils/helpers.js';

const SYSTEM_MENU_PATHS = new Set([
  '/', '/clientes', '/cobrancas', '/contratos', '/auditoria', '/portfolio',
  '/produtos', '/pedidos', '/api', '/ia', '/marketing', '/plano', '/perfil', '/admin', '/admin/planos',
]);
const SHOP_APP_MENU_KEYS = new Set([
  'produtos', 'equipe', 'pedidos', 'pdv', 'api', 'auditoria', 'whatsapp',
  'contatos', 'cobrancas', 'contratos', 'portfolio', 'ia', 'marketing',
]);

export function cleanSystemMenuOrder(value) {
  return cleanMenuOrder(value, SYSTEM_MENU_PATHS);
}

export function cleanShopAppMenuOrder(value) {
  return cleanMenuOrder(value, SHOP_APP_MENU_KEYS);
}

function cleanMenuOrder(value, allowedItems) {
  if (!Array.isArray(value) || value.length > allowedItems.size) {
    throw new AppError(400, 'A ordem do menu enviada é inválida.');
  }
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string' || !allowedItems.has(item) || seen.has(item)) {
      throw new AppError(400, 'A ordem do menu contém uma opção inválida ou repetida.');
    }
    seen.add(item);
  }
  return value;
}
