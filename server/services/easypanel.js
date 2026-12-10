import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { isValidDomain, normalizeDomain } from '../utils/domain.js';

const API_PATH = '/api/trpc';

function panelApiUrl(procedure) {
  const missing = [
    ['EASYPANEL_API_URL', config.easypanel.url],
    ['EASYPANEL_API_KEY', config.easypanel.apiKey],
    ['EASYPANEL_PROJECT_NAME', config.easypanel.projectName],
    ['EASYPANEL_SERVICE_NAME', config.easypanel.serviceName],
  ].filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) throw new Error(`Configure as variáveis ${missing.join(', ')} com os dados reais do EasyPanel.`);
  const panelUrl = config.easypanel.url.replace(/\/api$/i, '');
  return `${panelUrl}${API_PATH}/${procedure}`;
}

function responseError(payload) {
  const candidates = [
    payload?.error?.json?.message,
    payload?.error?.json?.errorMessage,
    payload?.error?.message,
    payload?.error?.data?.message,
    payload?.errorMessage,
    payload?.message,
    typeof payload?.error === 'string' ? payload.error : null,
  ];
  return candidates.find((message) => typeof message === 'string' && message.trim())?.trim();
}

function responseData(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return payload;
  if (payload.result?.data && Object.hasOwn(payload.result.data, 'json')) return payload.result.data.json;
  if (payload.result?.data) return payload.result.data;
  if (payload.result) return payload.result;
  if (payload.data && Object.hasOwn(payload.data, 'json')) return payload.data.json;
  if (payload.data) return payload.data;
  if (Object.hasOwn(payload, 'json')) return payload.json;
  return payload;
}

async function callApi(procedure, input, method = 'POST') {
  const url = new URL(panelApiUrl(procedure));
  const options = {
    method,
    headers: { Authorization: config.easypanel.apiKey },
    signal: AbortSignal.timeout(15_000),
  };

  if (method === 'GET') {
    url.searchParams.set('input', JSON.stringify({ json: input }));
  } else {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify({ json: input });
  }

  const response = await fetch(url, options);
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`A API do EasyPanel retornou uma resposta inválida (HTTP ${response.status}).`);
  }

  if (!response.ok || payload?.error) {
    const message = responseError(payload);
    throw new Error(`EasyPanel ${procedure} (HTTP ${response.status})${message ? `: ${message}` : '.'}`);
  }

  return responseData(payload);
}

async function listServiceDomains() {
  const result = await callApi('domains.listDomains', {
    projectName: config.easypanel.projectName,
    serviceName: config.easypanel.serviceName,
  }, 'GET');
  const domains = Array.isArray(result) ? result
    : Array.isArray(result?.domains) ? result.domains
      : Array.isArray(result?.items) ? result.items
        : Array.isArray(result?.data) ? result.data
          : null;
  if (!Array.isArray(domains)) throw new Error('A API do EasyPanel retornou uma lista de domínios inválida.');
  return domains;
}

function domainHosts(domain) {
  const root = normalizeDomain(domain);
  if (!isValidDomain(root)) throw new Error('O domínio informado é inválido.');
  return [root, `www.${root}`];
}

function normalizedHost(host) {
  return String(host || '').trim().toLowerCase().replace(/\.$/, '');
}

async function createServiceDomain(host) {
  const id = randomUUID();
  await callApi('domains.createDomain', {
    projectName: config.easypanel.projectName,
    serviceName: config.easypanel.serviceName,
    id,
    https: true,
    host,
    path: '/',
    middlewares: [],
    certificateResolver: 'letsencrypt',
    wildcard: false,
    destinationType: 'service',
    serviceDestination: {
      protocol: 'http',
      port: 3001,
      projectName: config.easypanel.projectName,
      serviceName: config.easypanel.serviceName,
    },
  });
  return { id, host };
}

async function deleteServiceDomain(id) {
  await callApi('domains.deleteDomain', {
    projectName: config.easypanel.projectName,
    serviceName: config.easypanel.serviceName,
    id,
  });
}

export async function addDomainToEasypanel(domain) {
  const hosts = domainHosts(domain);
  const domains = await listServiceDomains();
  const existingHosts = new Set(domains.map((item) => normalizedHost(item.host)));
  const missing = hosts.filter((host) => !existingHosts.has(host));
  const created = [];
  try {
    for (const host of missing) created.push(await createServiceDomain(host));
  } catch (error) {
    const cleanupErrors = [];
    for (const item of created.reverse()) {
      try { await deleteServiceDomain(item.id); } catch (cleanupError) { cleanupErrors.push(cleanupError.message); }
    }
    if (cleanupErrors.length) {
      throw new Error(`Não foi possível cadastrar todos os domínios no EasyPanel: ${error.message}. A limpeza parcial também falhou: ${cleanupErrors.join('; ')}`);
    }
    throw error;
  }
}

export async function removeDomainFromEasypanel(domain) {
  const hosts = new Set(domainHosts(domain));
  const domains = await listServiceDomains();
  const existing = domains.filter((item) => hosts.has(normalizedHost(item.host)));
  const removed = [];
  try {
    for (const item of existing) {
      await deleteServiceDomain(item.id);
      removed.push(item);
    }
  } catch (error) {
    const recoveryErrors = [];
    for (const item of removed.reverse()) {
      try { await createServiceDomain(normalizedHost(item.host)); } catch (recoveryError) { recoveryErrors.push(recoveryError.message); }
    }
    if (recoveryErrors.length) {
      throw new Error(`Não foi possível remover todos os domínios do EasyPanel: ${error.message}. A restauração parcial também falhou: ${recoveryErrors.join('; ')}`);
    }
    throw error;
  }
}
