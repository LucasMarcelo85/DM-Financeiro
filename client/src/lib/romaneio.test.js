import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRomaneioShareText, defaultRomaneio, normalizeRomaneio, rowsFromOrder } from './romaneio.js';

test('finds the order product and variation photo when IDs are serialized as strings', () => {
  const productMap = new Map([['5', {
    id: 5,
    images: [{ id: 7, url: '/variation.jpg' }],
  }]]);
  const [row] = rowsFromOrder({ items: [{ productId: '5', imageId: '7' }] }, productMap);

  assert.equal(row.photo, '/variation.jpg');
});

test('builds the public image URL when an order has an image ID but no matching product', () => {
  const [row] = rowsFromOrder({ items: [{ productId: '5', imageId: '7' }] }, new Map());

  assert.equal(row.photo, '/api/public/product-image/7');
});

test('uses the resolved order image when the product list is unavailable', () => {
  const [row] = rowsFromOrder({ items: [{ productId: '5', imageId: '7', photoUrl: 'https://cdn.example.com/variation.jpg' }] }, new Map());

  assert.equal(row.photo, 'https://cdn.example.com/variation.jpg');
});

test('uses resolved barcode and category when printing an order without the product list', () => {
  const [row] = rowsFromOrder({
    items: [{ productId: '5', name: 'Camiseta', barcode: '789123', category: 'Roupas', photoUrl: '/photo.jpg' }],
  }, new Map());

  assert.equal(row.code, '789123');
  assert.equal(row.category, 'Roupas');
});

test('merges saved romaneio settings with newly introduced default columns and fields', () => {
  const config = normalizeRomaneio({ title: 'Separação', columns: [{ key: 'name', visible: true, label: 'Item' }] });
  const defaults = defaultRomaneio();

  assert.equal(config.title, 'Separação');
  assert.equal(config.columns.find((column) => column.key === 'name').label, 'Item');
  assert.equal(config.columns.length, defaults.columns.length);
  assert.equal(config.fields.length, defaults.fields.length);
});

test('shares the configured romaneio fields and item details as readable text', () => {
  const config = defaultRomaneio();
  config.title = 'Separação';
  config.fields = config.fields.map((field) => ({ ...field, visible: ['order', 'customer'].includes(field.key) }));
  config.columns = config.columns.map((column) => ({ ...column, visible: ['name', 'qty', 'total', 'check'].includes(column.key) }));
  const text = buildRomaneioShareText(config, [
    { name: 'Camiseta', qty: 2, totalCents: 5000, unitCents: 2500 },
  ], { order: 'ABC123', customer: 'Ana', notes: 'frágil' }, '');

  assert.match(text, /Separação/);
  assert.match(text, /Pedido: ABC123/);
  assert.match(text, /Cliente: Ana/);
  assert.match(text, /Produto: Camiseta/);
  assert.match(text, /Qtd: 2/);
  assert.match(text, /Total: R\$\s*50,00/);
  assert.doesNotMatch(text, /frágil/);
});
