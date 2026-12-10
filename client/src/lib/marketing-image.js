const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 1600;

export async function prepareMarketingReference(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Não foi possível abrir esta imagem. Salve-a como JPEG e envie novamente.');
  }

  try {
    if (!bitmap.width || !bitmap.height) throw new Error('A imagem de referência está vazia ou inválida.');
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Não foi possível preparar a imagem de referência.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    let quality = 0.9;
    let output;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      output = await new Promise((resolve, reject) => {
        canvas.toBlob((blob) => blob
          ? resolve(blob)
          : reject(new Error('Não foi possível converter a imagem de referência para JPEG.')), 'image/jpeg', quality);
      });
      if (output.size <= MAX_IMAGE_BYTES) {
        const name = String(file.name || 'referencia.jpg').replace(/\.[^.]+$/, '') || 'referencia';
        return new File([output], `${name}.jpg`, { type: 'image/jpeg' });
      }
      quality *= 0.78;
    }
    throw new Error('A imagem de referência continua maior que 8 MB após a conversão. Escolha uma imagem menor.');
  } finally {
    bitmap.close?.();
  }
}
