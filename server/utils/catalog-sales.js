const sourceOrder = { catalog: 0, pdv: 1, ai: 2 };

export function buildSalesBreakdown(orders, stockFlows, serviceRecipientCount) {
  const flowsById = new Map(stockFlows.map((flow) => [flow.id, flow]));
  const totals = new Map();
  const add = (key, source, label, amountCents) => {
    const current = totals.get(key);
    if (current) current.amountCents += amountCents;
    else totals.set(key, { key, source, label, amountCents });
  };

  for (const order of orders) {
    const amountCents = Number(order.totalCents);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) continue;

    if (order.source === 'pdv') {
      const delivery = order.delivery && typeof order.delivery === 'object' && !Array.isArray(order.delivery) ? order.delivery : {};
      const seller = String(delivery.pdvUserName || '').trim();
      if (seller) {
        const sellerId = String(delivery.pdvUserId || '').trim();
        add(`pdv:user:${sellerId || seller.toLocaleLowerCase('pt-BR')}`, 'pdv', `PDV · ${seller}`, amountCents);
        continue;
      }
      if (stockFlows.length > 1) {
        const flow = flowsById.get(order.stockFlowId);
        const key = `pdv:${flow?.id ?? 'unknown'}`;
        add(key, 'pdv', `PDV · ${flow?.name || 'Estoque não identificado'}`, amountCents);
      } else {
        add('pdv', 'pdv', 'PDV', amountCents);
      }
    } else if (order.source === 'ai') {
      add('ai', 'ai', 'Atendimento de IA', amountCents);
    } else if (!order.source || order.source === 'catalog') {
      if (serviceRecipientCount > 1) {
        const delivery = order.delivery && typeof order.delivery === 'object' && !Array.isArray(order.delivery) ? order.delivery : {};
        const recipient = String(delivery.serviceRecipientName || '').trim();
        const key = `catalog:${recipient.toLocaleLowerCase('pt-BR') || 'unknown'}`;
        add(key, 'catalog', `Catálogo · ${recipient || 'Atendimento não identificado'}`, amountCents);
      } else {
        add('catalog', 'catalog', 'Catálogo online', amountCents);
      }
    }
  }

  return [...totals.values()].sort((a, b) => sourceOrder[a.source] - sourceOrder[b.source] || a.label.localeCompare(b.label, 'pt-BR'));
}
