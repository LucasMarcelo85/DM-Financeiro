export function orderVariationLabel(image) {
  return image?.label || [image?.size, image?.color].filter(Boolean).join(' · ');
}

export function matchOrderVariation(images, item) {
  const byId = images.find((image) => Number(image.id) === Number(item.imageId));
  if (byId) return byId;

  const variation = String(item.variation || '');
  return images.find((image) => {
    const label = orderVariationLabel(image);
    return label && (variation === label || variation.startsWith(`${label} · `));
  });
}
