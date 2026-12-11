import assert from 'node:assert/strict';
import test from 'node:test';
import { instagramAppReturnPath, safeInstagramReturnUrl } from './instagram-oauth.js';

test('builds a return path that keeps app users on their custom domain', () => {
  assert.equal(
    instagramAppReturnPath({ slug: 'minha-loja', tab: 'ia', customDomain: 'loja.example.com' }),
    'https://loja.example.com/app?tab=ia',
  );
  assert.equal(
    instagramAppReturnPath({ slug: 'minha-loja', tab: 'ia', customDomain: null }),
    '/app/minha-loja?tab=ia',
  );
});

test('allows only the verified store domain as an external OAuth return target', () => {
  const store = {
    slug: 'minha-loja',
    customDomain: 'loja.example.com',
    customDomainVerifiedAt: new Date(),
  };
  assert.equal(
    safeInstagramReturnUrl('https://loja.example.com/app?tab=ia', 'https://dm.example.com', store).href,
    'https://loja.example.com/app?tab=ia',
  );
  assert.equal(
    safeInstagramReturnUrl('https://attacker.example/app?tab=ia', 'https://dm.example.com', store).href,
    'https://dm.example.com/app/minha-loja?tab=ia',
  );
});
