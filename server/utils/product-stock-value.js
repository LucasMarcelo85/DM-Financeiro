export function calculateProductStockValueCents(product) {
  if (!product.stockEnabled) return 0;

  const quantityFor = (variantKey, fallback) => {
    const levels = product.stockLevels.filter((level) => level.variantKey === variantKey);
    return levels.length
      ? levels.reduce((sum, level) => sum + (level.isActive ? level.quantity : 0), 0)
      : fallback;
  };
  const variants = product.images.length
    ? product.images.map((image) => ({
      variantKey: `image:${image.id}`,
      quantity: image.stockQuantity,
      priceCents: image.priceCents ?? product.priceCents,
    }))
    : [{
      variantKey: 'product',
      quantity: product.stockQuantity,
      priceCents: product.priceCents,
    }];
  const lowestPriceCents = Math.min(...variants.map((variant) => variant.priceCents));
  const totalQuantity = variants.reduce(
    (sum, variant) => sum + quantityFor(variant.variantKey, variant.quantity),
    0,
  );

  return lowestPriceCents * totalQuantity;
}
