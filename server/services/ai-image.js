import crypto from 'node:crypto';
import { config } from '../config.js';
import { AppError } from '../utils/helpers.js';
import { runCreditedImageTask } from './ai-credits.js';

const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const imageFailure = (status) => {
  if (status === 401 || status === 403) return new AppError(503, 'A credencial da Dm Soluções não está autorizada a gerar imagens.', 'AI_CREDENTIAL_INVALID');
  if (status === 429) return new AppError(503, 'A geração de imagens atingiu o limite do provedor. Tente novamente mais tarde.', 'AI_PROVIDER_LIMIT');
  console.warn(`[ia-imagem] erro do provedor (HTTP ${status}).`);
  return new AppError(502, 'O provedor de imagem não conseguiu concluir a solicitação.', 'AI_PROVIDER_ERROR');
};

async function requestImage({ prompt, source, mimeType, userId, storeId }) {
  const editing = Boolean(source);
  const dataUrl = editing ? `data:${mimeType};base64,${source.toString('base64')}` : null;
  let response;
  try {
    response = await fetch(`https://api.openai.com/v1/images/${editing ? 'edits' : 'generations'}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.ai.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.ai.imageModel,
        prompt,
        ...(editing ? { images: [{ image_url: dataUrl }] } : {}),
        output_format: 'jpeg',
        quality: 'medium',
        size: '1024x1024',
        n: 1,
        safety_identifier: crypto.createHash('sha256').update(`${userId}:${storeId ?? 'main'}`).digest('hex'),
      }),
      signal: AbortSignal.timeout(180000),
    });
  } catch {
    throw new AppError(502, 'Não foi possível conectar ao gerador de imagens da Dm Soluções.', 'AI_PROVIDER_UNAVAILABLE');
  }
  let data;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) throw imageFailure(response.status);
  const encoded = data?.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new AppError(502, 'O provedor de imagem não retornou um arquivo válido.', 'AI_IMAGE_INVALID');
  }
  const image = Buffer.from(encoded, 'base64');
  if (!image.length || image.length > IMAGE_MAX_BYTES) {
    throw new AppError(502, 'A imagem gerada ultrapassou o limite de armazenamento.', 'AI_IMAGE_TOO_LARGE');
  }
  return { image, usage: data.usage };
}

export async function generateCreditedMarketingImage(userId, storeId, { prompt, source = null, mimeType = null }) {
  const inputTokens = Math.max(1, Math.ceil(prompt.length / 2));
  const imageInputTokens = source ? Math.max(4096, Math.ceil(source.length / 64)) : 0;
  return runCreditedImageTask(userId, {
    inputTokens,
    imageInputTokens,
    maxImageOutputTokens: 8192,
  }, () => requestImage({ prompt, source, mimeType, userId, storeId }), storeId);
}
