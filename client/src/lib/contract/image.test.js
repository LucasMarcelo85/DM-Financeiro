import assert from 'node:assert/strict';
import test from 'node:test';
import { isVideoFile } from './image.js';

test('recognizes MOV files even when the browser omits their MIME type', () => {
  assert.equal(isVideoFile({ type: '', name: 'clip.MOV' }), true);
  assert.equal(isVideoFile({ type: 'video/quicktime', name: 'clip' }), true);
  assert.equal(isVideoFile({ type: 'image/png', name: 'image.png' }), false);
});
