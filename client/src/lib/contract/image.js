// Reduz imagens para embuti-las nos documentos sem ultrapassar o limite aceito pelo servidor.

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp', 'image/heic', 'image/heif']);
const MAX_FILE = 200 * 1024 * 1024;
const TARGET_CHARS = 1_200_000; // ~900 KB de imagem
const MAX_GIF_CHARS = 2_400_000;
const MAX_GIF_BYTES = 1_800_000;
const IMAGE_EXTENSIONS = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif', '.bmp': 'image/bmp', '.heic': 'image/heic', '.heif': 'image/heif',
};
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov']);
const VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/heic,image/heif,.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp,.heic,.heif';
export const PORTFOLIO_MEDIA_ACCEPT = `${IMAGE_ACCEPT},video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov`;

function extensionOf(file) {
  return /\.[^.]+$/.exec(file.name || '')?.[0]?.toLowerCase() || '';
}

function imageTypeOf(file) {
  const type = String(file.type || '').toLowerCase();
  if (type === 'image/jpg') return 'image/jpeg';
  if (IMAGE_TYPES.has(type)) return type;
  return IMAGE_EXTENSIONS[extensionOf(file)] || '';
}

export function isVideoFile(file) {
  return VIDEO_TYPES.has(String(file.type || '').toLowerCase()) || VIDEO_EXTENSIONS.has(extensionOf(file));
}

function readAsDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    r.readAsDataURL(blob);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Não foi possível abrir esta imagem. Tente outro arquivo.'));
    img.src = src;
  });
}

// Devolve { src, w, h } (w/h = tamanho natural já reduzido).
export async function fitImage(blob, maxDim = 1600) {
  if (!imageTypeOf(blob)) throw new Error('Use PNG, JPG, WebP, GIF, AVIF, BMP ou HEIC/HEIF.');
  if (blob.size > MAX_FILE) throw new Error('O arquivo é muito grande (máximo de 200 MB).');

  let source = blob;
  let sourceType = imageTypeOf(blob);
  if (sourceType === 'image/heic' || sourceType === 'image/heif') {
    try {
      const { default: heic2any } = await import('heic2any');
      const converted = await heic2any({ blob, toType: 'image/png' });
      source = Array.isArray(converted) ? converted[0] : converted;
      sourceType = 'image/png';
    } catch {
      throw new Error('Não foi possível converter esta imagem HEIC/HEIF. Salve-a como JPG ou PNG e tente novamente.');
    }
  }
  if (source.size > MAX_FILE) throw new Error('A imagem convertida é muito grande (máximo de 200 MB).');

  const objectUrl = URL.createObjectURL(source);
  try {
    const img = await loadImage(objectUrl);
    const nw = img.naturalWidth || 1;
    const nh = img.naturalHeight || 1;
    if (nw * nh > 100_000_000) throw new Error('A resolução desta imagem é muito alta. Redimensione-a e tente novamente.');

    if (sourceType === 'image/gif') {
      if (source.size > MAX_GIF_BYTES) throw new Error('GIFs animados precisam ter até 1,8 MB para preservar a animação.');
      const original = await readAsDataURL(source);
      if (original.length > MAX_GIF_CHARS) throw new Error('Este GIF é muito grande. Use um arquivo com até 1,8 MB para preservar a animação.');
      return { src: original, w: nw, h: nh };
    }

    if (['image/png', 'image/jpeg', 'image/webp'].includes(sourceType) && Math.max(nw, nh) <= maxDim && source.size <= TARGET_CHARS) {
      return { src: await readAsDataURL(source), w: nw, h: nh };
    }

    const keepAlpha = sourceType !== 'image/jpeg';
    let dim = maxDim;
    for (let attempt = 0; attempt < 6; attempt++) {
      const scale = Math.min(1, dim / Math.max(nw, nh));
      const w = Math.max(1, Math.round(nw * scale));
      const h = Math.max(1, Math.round(nh * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Não foi possível preparar esta imagem.');
      if (!keepAlpha) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); }
      ctx.drawImage(img, 0, 0, w, h);
      let out = keepAlpha ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.86);
      if (out.length > TARGET_CHARS && keepAlpha && attempt >= 1) {
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        out = canvas.toDataURL('image/jpeg', 0.86);
      }
      if (out.length <= TARGET_CHARS) return { src: out, w, h };
      dim = Math.round(dim * 0.7);
    }
    throw new Error('Não foi possível reduzir esta imagem o bastante. Use uma imagem menor.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function waitForVideoEvent(video, eventName) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener(eventName, done);
      video.removeEventListener('error', failed);
    };
    const done = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error('Não foi possível ler este vídeo.')); };
    video.addEventListener(eventName, done, { once: true });
    video.addEventListener('error', failed, { once: true });
  });
}

export async function videoToGif(file) {
  if (!isVideoFile(file)) throw new Error('Use um vídeo MP4, WebM ou MOV.');
  if (file.size > MAX_FILE) throw new Error('O vídeo é muito grande (máximo de 200 MB).');

  const { default: gifenc } = await import('gifenc');
  const { GIFEncoder, quantize, applyPalette } = gifenc;
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  const metadata = waitForVideoEvent(video, 'loadedmetadata');
  video.src = objectUrl;
  try {
    await metadata;
    if (!Number.isFinite(video.duration) || video.duration <= 0 || video.duration > 10) {
      throw new Error('O vídeo deve ter no máximo 10 segundos.');
    }

    const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Não foi possível preparar a conversão do vídeo.');
    await waitForVideoEvent(video, 'loadeddata');

    const frameCount = Math.min(40, Math.max(2, Math.ceil(video.duration * 4)));
    const frames = [];
    for (let i = 0; i < frameCount; i++) {
      if (i > 0) {
        const seeked = waitForVideoEvent(video, 'seeked');
        video.currentTime = Math.min(video.duration - 0.01, (i * video.duration) / frameCount);
        await seeked;
      }
      context.drawImage(video, 0, 0, width, height);
      frames.push(new Uint8Array(context.getImageData(0, 0, width, height).data));
    }

    const palette = quantize(frames[0], 128, { format: 'rgb444' });
    const encoder = GIFEncoder();
    frames.forEach((frame, i) => encoder.writeFrame(applyPalette(frame, palette, 'rgb444'), width, height, {
      palette: i === 0 ? palette : undefined,
      delay: Math.round((video.duration * 1000) / frameCount),
      repeat: 0,
    }));
    encoder.finish();
    const bytes = encoder.bytes();
    if (bytes.length > 1_800_000) throw new Error('O GIF convertido ficou muito grande. Use um vídeo mais curto ou com menor resolução.');
    const src = await readAsDataURL(new Blob([bytes], { type: 'image/gif' }));
    return { src, w: width, h: height };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}
