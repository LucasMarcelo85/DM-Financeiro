import { selectDiscountPriceOption } from '../../shared/price-tiers.js';

export function calculateCartSubtotalCents(products, rawItems) {
  if (!Array.isArray(rawItems) || !rawItems.length) throw new Error('Informe ao menos um produto para calcular o pedido.');
  const byId = new Map(products.map((product) => [product.id, product]));
  const quantities = new Map();
  for (const item of rawItems) {
    const productId = Number(item?.productId);
    const qty = Number(item?.qty);
    if (!Number.isSafeInteger(productId) || !Number.isInteger(qty) || qty < 1 || qty > 99) {
      throw new Error('Produto ou quantidade inválida para calcular o pedido.');
    }
    const product = byId.get(productId);
    if (!product) throw new Error('Um produto não está mais disponível.');
    if (item.imageId) {
      const image = product.images.find((row) => row.id === Number(item.imageId));
      if (!image) throw new Error(`A variação escolhida de ${product.name} não está mais disponível.`);
    } else if (product.images.some((image) => !image.isPrimary)) {
      throw new Error(`Escolha uma variação de ${product.name} antes de calcular o pedido.`);
    }
    quantities.set(productId, (quantities.get(productId) || 0) + qty);
  }
  const cartQty = [...quantities.values()].reduce((sum, qty) => sum + qty, 0);
  const cartBaseCents = rawItems.reduce((sum, item) => {
    const product = byId.get(Number(item.productId));
    const image = item.imageId ? product.images.find((row) => row.id === Number(item.imageId)) : null;
    return sum + (image?.priceCents ?? product.priceCents) * Number(item.qty);
  }, 0);
  return rawItems.reduce((sum, item) => {
    const product = byId.get(Number(item.productId));
    const image = item.imageId ? product.images.find((row) => row.id === Number(item.imageId)) : null;
    const basePrice = image?.priceCents ?? product.priceCents;
    const qty = Number(item.qty);
    const option = selectDiscountPriceOption(product.priceOptions, (price) => {
      if (price.scope === 'cart_quantity') return (price.minQuantity || 1) <= cartQty;
      if (price.scope === 'cart_value') return (price.minCartCents || 0) <= cartBaseCents;
      return (price.minQuantity || 1) <= (quantities.get(product.id) || qty);
    }, basePrice);
    return sum + (option?.priceCents ?? basePrice) * qty;
  }, 0);
}

export function isExplicitOrderConfirmation(customerMessage, previousAssistantMessage) {
  const customerText = String(customerMessage || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const assistantText = String(previousAssistantMessage || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!customerText || !/\b(confirm|confirma|confirmar|total|finalizar|fechar pedido)\b/.test(assistantText)) return false;
  if (/\b(nao|ainda nao|mudei de ideia|cancele|cancelar)\b/.test(customerText)) return false;
  return /^(sim|confirmo|confirmado|pode finalizar|pode fechar|pode concluir|pode enviar|pode gerar|finaliza|finalize|fecha|feche|conclui|conclua|ok|pode prosseguir)\b/.test(customerText);
}
