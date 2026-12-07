import assert from 'node:assert/strict';
import test from 'node:test';
import { lockBodyScroll } from './bodyScrollLock.js';

test('keeps the body locked until all overlapping locks are released', () => {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const body = { style: { overflow: 'auto' } };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { body } });

  try {
    const releaseFirst = lockBodyScroll();
    const releaseSecond = lockBodyScroll();
    assert.equal(body.style.overflow, 'hidden');

    releaseFirst();
    assert.equal(body.style.overflow, 'hidden');

    releaseSecond();
    assert.equal(body.style.overflow, 'auto');
    releaseSecond();
    assert.equal(body.style.overflow, 'auto');
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  }
});
