import { formatDoc } from './format.js';

const KEY = 'dm:romaneio:config';
export const COLUMN_DEFS = {
  photo: 'Foto', barcode: 'Código de barras', name: 'Produto', variation: 'Variação', category: 'Categoria',
  qty: 'Qtd', unit: 'Unitário', total: 'Total', check: 'Conferido',
};
export const FIELD_DEFS = {
  store: 'Loja', order: 'Pedido', date: 'Data', customer: 'Cliente', phone: 'Telefone',
  delivery: 'Entrega', payment: 'Pagamento', notes: 'Observações',
};

export function defaultRomaneio() {
  return {
    title: 'Romaneio', paper: 'a4', fontSize: 10, imageSize: 12, barcodeMode: 'both',
    columns: Object.keys(COLUMN_DEFS).map((key) => ({ key, label: COLUMN_DEFS[key], visible: ['photo', 'name', 'variation', 'qty', 'check'].includes(key) })),
    fields: Object.keys(FIELD_DEFS).map((key) => ({ key, label: FIELD_DEFS[key], visible: true })),
    showTotals: true, signatures: true, footer: '',
  };
}

export function normalizeRomaneio(saved) {
  const base = defaultRomaneio();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return base;
  const merge = (defaults, list) => {
    const known = new Map((Array.isArray(list) ? list : [])
      .filter((item) => item && typeof item === 'object' && typeof item.key === 'string')
      .map((item) => [item.key, item]));
    const ordered = [...known.keys()].filter((key) => defaults.some((item) => item.key === key));
    const rest = defaults.filter((item) => !known.has(item.key)).map((item) => item.key);
    return [...ordered, ...rest].map((key) => ({ ...defaults.find((item) => item.key === key), ...(known.get(key) || {}) }));
  };
  return { ...base, ...saved, columns: merge(base.columns, saved.columns), fields: merge(base.fields, saved.fields) };
}

export function loadRomaneio() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    return normalizeRomaneio(saved);
  } catch { return defaultRomaneio(); }
}

export const saveRomaneio = (config) => { try { localStorage.setItem(KEY, JSON.stringify(config)); } catch { /* ignora */ } };

export function deliveryText(o) {
  const d = o.delivery || {};
  if (o.deliveryType === 'retirada') return `${d.name || 'Retirada na loja'}${d.address ? ` · ${d.address}` : ''}`;
  if (o.deliveryType === 'excursao') return `Galpão ${d.warehouse || ''} · ${[d.address, d.city].filter(Boolean).join(', ')}`;
  const addr = [d.street, d.number, d.district, d.city && `${d.city}${d.state ? `/${d.state}` : ''}`].filter(Boolean).join(', ');
  const label = o.deliveryType === 'motoboy' ? 'Motoboy' : (d.service || 'Correios');
  return `${label}${addr ? ` · ${addr}` : ''}${d.zip ? ` · CEP ${d.zip}` : ''}${d.cpf ? ` · CPF ${formatDoc(d.cpf)}` : ''}`;
}

// Monta as linhas do documento a partir dos itens do pedido e do cadastro de produtos.
export function rowsFromOrder(order, productMap) {
  return (order.items || []).map((item) => {
    const product = productMap.get(String(item.productId));
    const imageId = Number(item.imageId);
    const image = product?.images?.find((i) => Number(i.id) === imageId)
      || (Number(product?.mainImage?.id) === imageId ? product.mainImage : null);
    const main = product?.mainImage || product?.images?.find((image) => image.url);
    return {
      photo: item.photoUrl || image?.url || main?.url || (Number.isSafeInteger(imageId) && imageId > 0 ? `/api/public/product-image/${imageId}` : ''),
      code: item.barcode || image?.barcode || product?.barcode || '',
      name: item.name || product?.name || '',
      variation: item.variation || '',
      category: item.category || product?.category || '',
      qty: item.qty || 0,
      unitCents: item.unitCents || 0,
      totalCents: item.totalCents ?? (item.unitCents || 0) * (item.qty || 0),
    };
  });
}

export function rowsFromProducts(products) {
  return products.map((product) => {
    const stock = product.images?.length ? product.images.reduce((sum, i) => sum + (i.stockQuantity || 0), 0) : product.stockQuantity || 0;
    const main = product.mainImage || product.images?.find((image) => image.url);
    return {
      photo: main?.url || '', code: product.barcode || '', name: product.name, variation: '', category: product.category || '',
      qty: product.stockEnabled ? stock : 1, unitCents: product.priceCents || 0, totalCents: (product.priceCents || 0) * (product.stockEnabled ? stock : 1),
    };
  });
}

export function buildRomaneioShareText(config, rows, header, store) {
  const currency = (cents) => (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const lines = [config.title || 'Romaneio'];
  const fields = config.fields.filter((field) => field.visible);
  for (const field of fields) {
    const value = field.key === 'store' ? store : header[field.key];
    if (value) lines.push(`${field.label}: ${value}`);
  }
  lines.push('');
  rows.forEach((row, index) => {
    const values = config.columns.filter((column) => column.visible).map((column) => {
      const value = column.key === 'barcode' ? row.code
        : column.key === 'unit' ? currency(row.unitCents)
          : column.key === 'total' ? currency(row.totalCents)
            : column.key === 'check' ? '[ ]'
              : column.key === 'photo' ? ''
                : row[column.key];
      return value === null || value === undefined || value === '' ? '' : `${column.label}: ${value}`;
    }).filter(Boolean);
    if (values.length) lines.push(`${index + 1}. ${values.join(' · ')}`);
  });
  if (!rows.length) lines.push('Nenhum item.');
  if (config.showTotals) {
    const qty = rows.reduce((sum, row) => sum + Number(row.qty || 0), 0);
    const total = rows.reduce((sum, row) => sum + Number(row.totalCents || 0), 0);
    lines.push('', `Itens: ${qty}${total > 0 ? ` · Total: ${currency(total)}` : ''}`);
  }
  if (config.footer) lines.push('', config.footer);
  if (config.signatures) lines.push('', 'Separado por: ____________________', 'Conferido por: ____________________');
  return lines.join('\n').trim();
}
