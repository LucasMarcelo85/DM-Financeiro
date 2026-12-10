import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareMarketingReference } from './marketing-image.js';

function installGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

test('normalizes reference image content to a bounded JPEG', async (t) => {
  let closed = false;
  let outputType = '';
  installGlobal(t, 'createImageBitmap', async () => ({
    width: 2400,
    height: 1200,
    close() { closed = true; },
  }));
  installGlobal(t, 'document', {
    createElement() {
      return {
        getContext: () => ({ fillRect() {}, drawImage() {} }),
        toBlob(callback, type) {
          outputType = type;
          callback(new Blob(['jpeg'], { type }));
        },
      };
    },
  });

  const result = await prepareMarketingReference(new File(['original'], 'reference.png', { type: 'image/png' }));

  assert.equal(result.type, 'image/jpeg');
  assert.equal(result.name, 'reference.jpg');
  assert.equal(outputType, 'image/jpeg');
  assert.equal(closed, true);
});

test('reports an unreadable reference image', async (t) => {
  installGlobal(t, 'createImageBitmap', async () => { throw new Error('decode failed'); });

  await assert.rejects(
    prepareMarketingReference(new File(['invalid'], 'reference.jpg', { type: 'image/jpeg' })),
    /Não foi possível abrir esta imagem/,
  );
});
