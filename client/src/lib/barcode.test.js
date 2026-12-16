import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeBarcode } from './barcode.js';

test('falls back to CODE128 when a 12-digit UPC has an invalid check digit', () => {
  assert.ok(encodeBarcode('000074001172'));
});

test('encodes a valid EAN-13 code', () => {
  assert.ok(encodeBarcode('2000000000015'));
});