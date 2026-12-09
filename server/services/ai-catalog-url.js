export function buildPublicCatalogUrl(appUrl, slug, verifiedCustomDomain = '') {
  const cleanSlug = String(slug || '').trim();
  if (!cleanSlug) return '';
  const domain = String(verifiedCustomDomain || '').trim();
  if (domain) return new URL('/', `https://${domain}`).toString();
  const baseUrl = String(appUrl || '').replace(/\/+$/, '');
  if (!baseUrl) return '';
  return new URL(encodeURIComponent(cleanSlug), `${baseUrl}/`).toString();
}

export function buildCatalogProductUrl(catalogUrl, productId) {
  if (!catalogUrl) return '';
  const url = new URL(catalogUrl);
  url.searchParams.set('produto', String(productId));
  return url.toString();
}
