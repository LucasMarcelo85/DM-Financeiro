export function aiInstanceStoreScope(req) {
  const raw = req.forcedStore === undefined ? req.query?.store : req.forcedStore;
  const storeId = raw === undefined || raw === '' || raw === '0' || raw === 'main' ? null : Number(raw);
  return storeId === null ? { storeId: null } : { OR: [{ storeId: null }, { storeId }] };
}
