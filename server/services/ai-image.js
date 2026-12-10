import crypto from 'node:crypto';
import { config } from '../config.js';
import { AppError } from '../utils/helpers.js';
import { runCreditedImageTask } from './ai-credits.js';

const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const RETRYABLE_IMAGE_PARAMS = new Set(['quality', 'size', 'n', 'safety_identifier']);

function providerText(value, maxLength = 400) {
  return String(value || '')
    .replace(/data:[^\s,]+;base64,[A-Za-z0-9+/=]+/gi, '[dados da imagem omitidos]')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

const imageFailure = (response, data) => {
  const details = data?.error || {};
  const providerCode = /^[a-zA-Z0-9._-]{1,80}$/.test(String(details.code || '')) ? String(details.code) : '';
  const providerType = /^[a-zA-Z0-9._-]{1,80}$/.test(String(details.type || '')) ? String(details.type) : '';
  const providerParam = /^[a-zA-Z0-9_.[\]-]{1,120}$/.test(String(details.param || '')) ? String(details.param) : '';
  const providerMessage = providerText(details.message);
  const requestId = String(response.headers.get('x-request-id') || '').slice(0, 100);
  console.warn('[ia-imagem] resposta de erro do provedor.', JSON.stringify({
    status: response.status,
    code: providerCode || undefined,
    type: providerType || undefined,
    param: providerParam || undefined,
    message: providerMessage || undefined,
    requestId: requestId || undefined,
  }));
  if (providerCode === 'organization_verification_required') {
    return new AppError(503, 'A conta da OpenAI precisa concluir a verificação da organização para usar geração de imagens.', 'AI_ORGANIZATION_VERIFICATION_REQUIRED');
  }
  if (providerCode === 'model_not_found') {
    return new AppError(503, 'O modelo de imagem configurado não está disponível para esta conta. Confira OPENAI_IMAGE_MODEL.', 'AI_IMAGE_MODEL_NOT_AVAILABLE');
  }
  if (response.status === 401 || response.status === 403) {
    return new AppError(503, 'A credencial da Dm Soluções não está autorizada a gerar imagens.', 'AI_CREDENTIAL_INVALID');
  }
  if (response.status === 429 || providerCode === 'insufficient_quota') {
    return new AppError(503, 'A geração de imagens atingiu o limite do provedor. Verifique a conta e os créditos disponíveis.', 'AI_PROVIDER_LIMIT');
  }
  const diagnostic = `HTTP ${response.status}${providerCode ? `, código ${providerCode}` : ''}`;
  if (providerCode === 'invalid_value') {
    const detail = [providerParam && `campo ${providerParam}`, providerMessage].filter(Boolean).join(': ');
    return new AppError(
      502,
      `O provedor recusou um valor da solicitação de imagem${detail ? ` (${detail})` : ''}. Verifique a configuração do modelo e tente novamente.`,
      'AI_PROVIDER_ERROR',
    );
  }
  return new AppError(502, `O provedor de imagem recusou a solicitação (${diagnostic}). Consulte os logs do servidor e verifique modelo, permissões e créditos.`, 'AI_PROVIDER_ERROR');
};

async function postImageRequest(body, editing) {
  const response = await fetch(`https://api.openai.com/v1/images/${editing ? 'edits' : 'generations'}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.ai.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000),
  });
  let data;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { response, data };
}

export async function requestMarketingImage({ prompt, source, mimeType, userId, storeId }) {
  const editing = Boolean(source);
  let dataUrl = null;
  if (editing) {
    if (mimeType !== 'image/jpeg' || !(Buffer.isBuffer(source) || source instanceof Uint8Array)) {
      throw new AppError(400, 'A imagem de referência precisa ser um arquivo JPEG válido.', 'AI_REFERENCE_IMAGE_FORMAT');
    }
    dataUrl = `data:image/jpeg;base64,${Buffer.from(source).toString('base64')}`;
  }
  const body = {
    model: config.ai.imageModel,
    prompt,
    ...(editing ? { images: [{ image_url: dataUrl }] } : {}),
    output_format: 'jpeg',
    quality: 'medium',
    size: '1024x1024',
    n: 1,
    safety_identifier: crypto.createHash('sha256').update(`${userId}:${storeId ?? 'main'}`).digest('hex'),
  };
  let result;
  try {
    result = await postImageRequest(body, editing);
  } catch (error) {
    console.warn('[ia-imagem] falha de conexão com o provedor.', JSON.stringify({
      name: String(error?.name || 'Error').slice(0, 40),
      code: /^[A-Za-z0-9_-]{1,40}$/.test(String(error?.code || '')) ? error.code : undefined,
    }));
    throw new AppError(502, 'Não foi possível conectar ao gerador de imagens da Dm Soluções.', 'AI_PROVIDER_UNAVAILABLE');
  }
  const invalidParam = result.data?.error?.param;
  if (result.response.status === 400
    && result.data?.error?.code === 'invalid_value'
    && RETRYABLE_IMAGE_PARAMS.has(invalidParam)) {
    console.warn('[ia-imagem] repetindo solicitação sem opção opcional recusada pelo provedor.', JSON.stringify({
      param: invalidParam,
      requestId: String(result.response.headers.get('x-request-id') || '').slice(0, 100) || undefined,
    }));
    const retryBody = { ...body };
    delete retryBody[invalidParam];
    try {
      result = await postImageRequest(retryBody, editing);
    } catch (error) {
      console.warn('[ia-imagem] falha de conexão na tentativa compatível.', JSON.stringify({
        name: String(error?.name || 'Error').slice(0, 40),
        code: /^[A-Za-z0-9_-]{1,40}$/.test(String(error?.code || '')) ? error.code : undefined,
      }));
      throw new AppError(502, 'Não foi possível conectar ao gerador de imagens da Dm Soluções.', 'AI_PROVIDER_UNAVAILABLE');
    }
  }
  if (!result.response.ok) throw imageFailure(result.response, result.data);
  const encoded = result.data?.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new AppError(502, 'O provedor de imagem não retornou um arquivo válido.', 'AI_IMAGE_INVALID');
  }
  const image = Buffer.from(encoded, 'base64');
  if (!image.length || image.length > IMAGE_MAX_BYTES) {
    throw new AppError(502, 'A imagem gerada ultrapassou o limite de armazenamento.', 'AI_IMAGE_TOO_LARGE');
  }
  return { image, usage: result.data.usage };
}

export async function generateCreditedMarketingImage(userId, storeId, { prompt, source = null, mimeType = null }) {
  const inputTokens = Math.max(1, Math.ceil(prompt.length / 2));
  const imageInputTokens = source ? Math.max(4096, Math.ceil(source.length / 64)) : 0;
  return runCreditedImageTask(userId, {
    inputTokens,
    imageInputTokens,
    maxImageOutputTokens: 8192,
  }, () => requestMarketingImage({ prompt, source, mimeType, userId, storeId }), storeId);
}
