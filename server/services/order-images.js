import { randomUUID } from 'node:crypto';

export async function preserveOrderImagesForProduct(tx, product) {
  const images = product.images || await tx.productImage.findMany({
    where: { productId: product.id },
    select: { id: true, isPrimary: true, mime: true, data: true, externalUrl: true },
  });
  if (!images.length) return 0;

  const orders = await tx.order.findMany({
    where: { userId: product.userId, storeId: product.storeId },
    select: { id: true, items: true },
  });
  const imagesById = new Map(images.map((image) => [image.id, image]));
  let preserved = 0;

  for (const order of orders) {
    if (!Array.isArray(order.items)) continue;
    let changed = false;
    const snapshotByImageId = new Map();
    const items = [];
    for (const item of order.items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        items.push(item);
        continue;
      }

      const urlId = Number(/\/api\/public\/product-image\/(\d+)(?:$|[?#])/.exec(String(item.photoUrl || ''))?.[1]);
      const referencedImage = imagesById.get(urlId) || imagesById.get(Number(item.imageId));
      if (Number(item.productId) !== product.id && !referencedImage) {
        items.push(item);
        continue;
      }
      const image = referencedImage
        || imagesById.get(Number(item.imageId))
        || images.find((candidate) => candidate.isPrimary)
        || images.find((candidate) => candidate.mime && candidate.data)
        || images[0];
      if (!image) {
        items.push(item);
        continue;
      }

      let photoUrl = image.externalUrl || item.photoUrl;
      if (image.mime && image.data) {
        let snapshotId = snapshotByImageId.get(image.id);
        if (!snapshotId) {
          snapshotId = randomUUID();
          await tx.orderImageSnapshot.create({
            data: { id: snapshotId, orderId: order.id, mime: image.mime, data: image.data },
          });
          snapshotByImageId.set(image.id, snapshotId);
        }
        photoUrl = `/api/public/order-image/${snapshotId}`;
      }
      if (photoUrl && photoUrl !== item.photoUrl) {
        items.push({ ...item, photoUrl });
        changed = true;
      } else {
        items.push(item);
      }
    }

    if (changed) {
      await tx.order.update({ where: { id: order.id }, data: { items } });
      preserved += 1;
    }
  }
  return preserved;
}

export async function permanentlyDeleteProduct(tx, product) {
  await preserveOrderImagesForProduct(tx, product);
  await tx.product.delete({ where: { id: product.id } });
}
