const APP_TABS = new Set(['ia', 'marketing']);

export function instagramAppReturnPath({ slug, tab, customDomain }) {
  const path = customDomain ? '/app' : `/app/${encodeURIComponent(slug)}`;
  const origin = customDomain ? `https://${customDomain}` : '';
  return `${origin}${path}?tab=${encodeURIComponent(tab)}`;
}

export function safeInstagramReturnUrl(returnPath, appUrl, store) {
  const base = new URL(appUrl);
  let target;
  try {
    target = new URL(returnPath, base);
  } catch {
    return new URL('/ia', base);
  }

  if (target.origin === base.origin) return target;

  const isVerifiedStoreDomain = store?.customDomainVerifiedAt
    && target.protocol === 'https:'
    && !target.port
    && !target.username
    && !target.password
    && target.hostname === String(store.customDomain || '').toLowerCase()
    && target.pathname === '/app';
  if (isVerifiedStoreDomain) return target;

  const fallback = new URL(store?.slug ? `/app/${encodeURIComponent(store.slug)}` : '/ia', base);
  const tab = target.searchParams.get('tab');
  if (store?.slug && APP_TABS.has(tab)) fallback.searchParams.set('tab', tab);
  return fallback;
}
