export function instanceStoreFilter(storeId, includeOwner = false) {
  if (includeOwner && storeId !== null) return { OR: [{ storeId: null }, { storeId }] };
  return { storeId };
}
