import assert from 'node:assert/strict';
import test from 'node:test';
import { blankDoc, normalizeDoc, patchRegionBackgrounds } from './doc.js';

test('normalizes and patches independent page region backgrounds', () => {
  const doc = normalizeDoc({
    ...blankDoc(),
    regionBackgrounds: { header: '#ABCDEF', body: 'invalid', footer: '#123' },
  });

  assert.deepEqual(doc.regionBackgrounds, { header: '#abcdef', body: '', footer: '#112233' });
  assert.deepEqual(patchRegionBackgrounds(doc, { body: '#456789' }).regionBackgrounds, {
    header: '#abcdef', body: '#456789', footer: '#112233',
  });
});
