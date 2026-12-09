import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanShopAppMenuOrder, cleanSystemMenuOrder } from './menu-order.js';

test('accepts distinct supported menu keys for the system and shop app', () => {
  assert.deepEqual(cleanSystemMenuOrder(['/ia', '/clientes', '/']), ['/ia', '/clientes', '/']);
  assert.deepEqual(cleanShopAppMenuOrder(['pedidos', 'produtos', 'pdv']), ['pedidos', 'produtos', 'pdv']);
});

test('rejects invalid and duplicate menu keys', () => {
  assert.throws(() => cleanSystemMenuOrder(['/ia', '/unknown']), /opção inválida/);
  assert.throws(() => cleanShopAppMenuOrder(['produtos', 'produtos']), /repetida/);
  assert.throws(() => cleanSystemMenuOrder('not-an-array'), /ordem do menu/);
});
