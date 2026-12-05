import assert from 'node:assert/strict';
import test from 'node:test';
import { assertPortfolioScriptsUnchanged, cleanPortfolioDoc, publicPortfolioData } from './portfolio.js';

test('preserves catalog card color-swatch and price-option settings when saving the page', () => {
  const doc = cleanPortfolioDoc({
    v: 2,
    kind: 'catalog',
    catalog: { card: { showColorSwatches: true, showTiers: true } },
    elements: [],
  }, 'catalog');

  assert.equal(doc.catalog.card.showColorSwatches, true);
  assert.equal(doc.catalog.card.showTiers, true);
});

test('sanitizes independent region backgrounds when saving a page', () => {
  const doc = cleanPortfolioDoc({
    v: 2,
    regionBackgrounds: { header: '#ABCDEF', body: 'invalid', footer: '#123' },
    elements: [],
  }, 'site');

  assert.deepEqual(doc.regionBackgrounds, { header: '#abcdef', body: '', footer: '#112233' });
});

test('rejects non-admin changes to custom JavaScript but permits unchanged scripts', () => {
  const previous = { elements: [{ id: 'code1', t: 'custom', code: { script: 'window.old = true;' } }] };
  const unchanged = { elements: [{ id: 'code1', t: 'custom', code: { script: 'window.old = true;' } }] };
  const changed = { elements: [{ id: 'code1', t: 'custom', code: { script: 'window.new = true;' } }] };

  assert.doesNotThrow(() => assertPortfolioScriptsUnchanged({ role: 'user' }, previous, unchanged));
  assert.throws(() => assertPortfolioScriptsUnchanged({ role: 'user' }, previous, changed), { status: 403 });
  assert.throws(() => assertPortfolioScriptsUnchanged({ role: 'user' }, null, changed), { status: 403 });
  assert.doesNotThrow(() => assertPortfolioScriptsUnchanged({ role: 'user' }, previous, { elements: [] }));
  assert.doesNotThrow(() => assertPortfolioScriptsUnchanged({ role: 'admin' }, previous, changed));
});

test('only exposes custom JavaScript publicly for admin-owned pages', () => {
  const doc = { v: 2, elements: [{ id: 'code1', t: 'custom', code: { html: '<p>Oi</p>', script: 'window.ready = true;' } }] };

  assert.equal(publicPortfolioData(doc, true).elements[0].code.script, 'window.ready = true;');
  assert.equal(publicPortfolioData(doc, false).elements[0].code.script, '');
  assert.equal(doc.elements[0].code.script, 'window.ready = true;');
});
