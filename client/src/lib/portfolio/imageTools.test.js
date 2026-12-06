import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareProductImage } from './imageTools.js';

function installGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

function canvasDocument() {
  return {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext: () => ({
          fillRect() {},
          drawImage() {},
          getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }),
        }),
        toDataURL: (type) => `data:${type};base64,abc`,
      };
    },
  };
}

function namedBlob(bytes, name, type) {
  const blob = new Blob([Uint8Array.from(bytes)], { type });
  Object.defineProperty(blob, 'name', { value: name });
  return blob;
}

test('downscales high-resolution JPEGs during decoding before drawing to canvas', async (t) => {
  const jpeg = namedBlob([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0b, 0xb8, 0x0f, 0xa0,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00, 0xff, 0xd9,
  ], 'produto.jpg', 'image/jpeg');
  let resizeOptions;
  let closed = false;
  installGlobal(t, 'document', canvasDocument());
  installGlobal(t, 'createImageBitmap', async (_source, options) => {
    resizeOptions = options;
    return { width: 900, height: 675, close: () => { closed = true; } };
  });

  const result = await prepareProductImage(jpeg);

  assert.deepEqual(resizeOptions, { resizeWidth: 900, resizeQuality: 'high' });
  assert.deepEqual({ width: result.w, height: result.h }, { width: 900, height: 675 });
  assert.equal(closed, true);
});

test('preserves portrait proportions when downscaling high-resolution JPEGs', async (t) => {
  const jpeg = namedBlob([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0f, 0xa0, 0x0b, 0xb8,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00, 0xff, 0xd9,
  ], 'produto-retrato.jpg', 'image/jpeg');
  let resizeOptions;
  installGlobal(t, 'document', canvasDocument());
  installGlobal(t, 'createImageBitmap', async (_source, options) => {
    resizeOptions = options;
    return { width: 675, height: 900, close() {} };
  });

  const result = await prepareProductImage(jpeg);

  assert.deepEqual(resizeOptions, { resizeHeight: 900, resizeQuality: 'high' });
  assert.deepEqual({ width: result.w, height: result.h }, { width: 675, height: 900 });
});

test('keeps the existing image-loading path for small images', async (t) => {
  const png = new Uint8Array(24);
  png.set([0x89, 0x50, 0x4e, 0x47], 0);
  new DataView(png.buffer).setUint32(16, 200);
  new DataView(png.buffer).setUint32(20, 100);
  const file = namedBlob(png, 'produto.png', 'image/png');
  let bitmapCalled = false;
  installGlobal(t, 'document', canvasDocument());
  installGlobal(t, 'createImageBitmap', async () => { bitmapCalled = true; throw new Error('unexpected decode path'); });
  installGlobal(t, 'Image', class {
    naturalWidth = 200;
    naturalHeight = 100;
    set src(_value) { queueMicrotask(() => this.onload()); }
  });

  const result = await prepareProductImage(file);

  assert.equal(bitmapCalled, false);
  assert.deepEqual({ width: result.w, height: result.h }, { width: 200, height: 100 });
});
