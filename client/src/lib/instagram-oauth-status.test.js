import assert from 'node:assert/strict';
import test from 'node:test';
import { instagramOAuthNotice } from './instagram-oauth-status.js';

test('describes a rejected Instagram token exchange without hiding the failure stage', () => {
  assert.deepEqual(instagramOAuthNotice('failed', 'INSTAGRAM_LONG_TOKEN_EXCHANGE_FAILED'), {
    message: 'A autorização foi recebida, mas a Meta não gerou o token de longa duração. Consulte os logs do servidor e tente novamente.',
    type: 'error',
  });
});
