import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api.js';
import Icon from '../Icon.jsx';
import Modal from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import { formatStoredPhone } from '../../lib/format.js';

const MAX_CONTACTS = 3000;
const MAX_VARIANTS = 10;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/3gpp']);
const OPEN = ['running', 'paused'];
const CAMPAIGN_STATUS = { running: 'Em andamento', paused: 'Pausada', completed: 'Concluída', cancelled: 'Cancelada' };
const ITEM_STATUS = { pending: 'Aguardando', sending: 'Enviando', sent: 'Enviada', failed: 'Falhou', skipped: 'Ignorada', removed: 'Removido desta campanha' };

function formatTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function phoneKey(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  return digits.length >= 12 && digits.length <= 15 ? digits : '';
}

function formatDuration(seconds) {
  const mins = Math.ceil(seconds / 60);
  if (mins < 1) return 'menos de 1 min';
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  return `${hours}h${rest ? ` ${rest}min` : ''}`;
}

function estimateDuration(count, minSeconds, maxSeconds) {
  return formatDuration(Math.max(0, count - 1) * ((minSeconds + maxSeconds) / 2));
}

function encodeFile(file) {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
  });
}

export default function NoAiMarketingModal({ data, onClose }) {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState(null);
  const [suppressions, setSuppressions] = useState([]);
  const [selectedSuppressionPhones, setSelectedSuppressionPhones] = useState([]);
  const [selectedBlockPhones, setSelectedBlockPhones] = useState([]);
  const [instanceId, setInstanceId] = useState(String(data.instances[0]?.id || ''));
  const [selectedPhones, setSelectedPhones] = useState([]);
  const [sourceCampaignId, setSourceCampaignId] = useState('');
  const [query, setQuery] = useState('');
  const [minDelaySeconds, setMinDelaySeconds] = useState('30');
  const [maxDelaySeconds, setMaxDelaySeconds] = useState('30');
  const [messageVariants, setMessageVariants] = useState(['']);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [autoSuppressFailures, setAutoSuppressFailures] = useState(false);
  const [media, setMedia] = useState(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api.get('/ai/marketing-campaigns');
      setCampaigns(result.campaigns);
      setSuppressions(result.suppressions || []);
      const blockedPhones = new Set((result.suppressions || []).map((item) => phoneKey(item.phone)));
      setSelectedSuppressionPhones((old) => old.filter((phone) => blockedPhones.has(phoneKey(phone))));
      setSelectedBlockPhones((old) => old.filter((phone) => !blockedPhones.has(phoneKey(phone))));
      setSelectedPhones((old) => old.some((phone) => blockedPhones.has(phoneKey(phone)))
        ? old.filter((phone) => !blockedPhones.has(phoneKey(phone)))
        : old);
      setLoadError('');
    } catch (err) { setLoadError(err.message); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const poll = setInterval(load, 3000);
    return () => clearInterval(poll);
  }, [load]);
  useEffect(() => () => {
    if (media?.previewUrl) URL.revokeObjectURL(media.previewUrl);
  }, [media?.previewUrl]);

  const suppressed = useMemo(() => new Set(suppressions.map((item) => phoneKey(item.phone))), [suppressions]);
  const selectedSuppressionSet = useMemo(() => new Set(selectedSuppressionPhones), [selectedSuppressionPhones]);
  const selectedBlockSet = useMemo(() => new Set(selectedBlockPhones), [selectedBlockPhones]);
  const filteredFolders = useMemo(() => data.folders.map((folder) => ({
    ...folder,
    filteredContacts: folder.contacts.filter((contact) => `${contact.name || ''} ${contact.phone} ${(contact.labels || []).join(' ')}`.toLowerCase().includes(query.toLowerCase())),
  })).filter((folder) => folder.filteredContacts.length), [data.folders, query]);
  const selected = useMemo(() => new Set(selectedPhones), [selectedPhones]);
  const current = campaigns?.find((campaign) => OPEN.includes(campaign.status));
  const history = campaigns?.filter((campaign) => !OPEN.includes(campaign.status)) || [];
  const instance = data.instances.find((item) => String(item.id) === instanceId);
  const messagesReady = messageVariants.length > 0 && messageVariants.every((text) => media || text.trim());
  const minDelay = Number(minDelaySeconds);
  const maxDelay = Number(maxDelaySeconds);
  const delayReady = Number.isInteger(minDelay) && Number.isInteger(maxDelay) && minDelay >= 20 && maxDelay <= 120 && minDelay <= maxDelay;
  const ready = Boolean(instance && selectedPhones.length && consentConfirmed && (messagesReady || media) && delayReady && !busy);
  const allFilteredPhones = [...new Set(filteredFolders.flatMap((folder) => folder.filteredContacts.map((contact) => phoneKey(contact.phone)).filter(Boolean)))];
  const allAvailableFiltered = allFilteredPhones.filter((phone) => !suppressed.has(phoneKey(phone)));
  const allFilteredSelected = allAvailableFiltered.length > 0 && allAvailableFiltered.every((phone) => selected.has(phone));
  const allSuppressionsSelected = suppressions.length > 0 && suppressions.every((item) => selectedSuppressionSet.has(phoneKey(item.phone)));

  function toggleContacts(phones) {
    setError('');
    const unique = [...new Set(phones.map(phoneKey).filter((phone) => phone && !suppressed.has(phone)))];
    const allSelected = unique.length > 0 && unique.every((phone) => selected.has(phone));
    if (allSelected) {
      const remove = new Set(unique);
      setSelectedPhones((old) => old.filter((phone) => !remove.has(phone)));
      return;
    }
    const fresh = unique.filter((phone) => !selected.has(phone));
    if (selected.size + fresh.length > MAX_CONTACTS) {
      setError(`Cada campanha pode ter até ${MAX_CONTACTS.toLocaleString('pt-BR')} contatos. Remova alguns para selecionar mais.`);
      return;
    }
    setSelectedPhones((old) => [...old, ...fresh]);
  }

  function toggleSuppressionSelection(phones) {
    setError('');
    const unique = [...new Set(phones.map(phoneKey).filter(Boolean))];
    const allSelected = unique.length > 0 && unique.every((phone) => selectedSuppressionSet.has(phone));
    if (allSelected) {
      const remove = new Set(unique);
      setSelectedSuppressionPhones((old) => old.filter((phone) => !remove.has(phoneKey(phone))));
      return;
    }
    const fresh = unique.filter((phone) => !selectedSuppressionSet.has(phone));
    if (selectedSuppressionSet.size + fresh.length > MAX_CONTACTS) {
      setError(`Selecione até ${MAX_CONTACTS.toLocaleString('pt-BR')} contatos por vez para alterar bloqueios.`);
      return;
    }
    setSelectedSuppressionPhones((old) => [...old, ...fresh]);
  }

  function toggleBlockSelection(phones) {
    setError('');
    const unique = [...new Set(phones.map(phoneKey).filter((phone) => phone && !suppressed.has(phone)))];
    const allSelected = unique.length > 0 && unique.every((phone) => selectedBlockSet.has(phone));
    if (allSelected) {
      const remove = new Set(unique);
      setSelectedBlockPhones((old) => old.filter((phone) => !remove.has(phoneKey(phone))));
      return;
    }
    const fresh = unique.filter((phone) => !selectedBlockSet.has(phone));
    if (selectedBlockSet.size + fresh.length > MAX_CONTACTS) {
      setError(`Selecione até ${MAX_CONTACTS.toLocaleString('pt-BR')} contatos por vez para alterar bloqueios.`);
      return;
    }
    setSelectedBlockPhones((old) => [...old, ...fresh]);
  }

  function useEarlierList(id) {
    setSourceCampaignId(id);
    if (!id) {
      setSelectedPhones([]);
      setError('');
      return;
    }
    const source = campaigns?.find((campaign) => String(campaign.id) === id);
    if (!source) return;
    const contacts = [...new Set(source.items.filter((item) => item.status !== 'removed').map((item) => item.phone))];
    const available = contacts.filter((phone) => !suppressed.has(phoneKey(phone)));
    setSelectedPhones(available.slice(0, MAX_CONTACTS));
    setError(contacts.length > available.length
      ? `${contacts.length - available.length} contato(s) bloqueados foram excluídos da lista reutilizada.`
      : '');
  }

  async function chooseMedia(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!ALLOWED_TYPES.has(file.type)) {
      setError('Use uma imagem JPEG, PNG ou WebP, ou um vídeo MP4 ou 3GPP.');
      return;
    }
    if (file.size < 1 || file.size > MAX_FILE_BYTES) {
      setError('O arquivo deve ter até 100 MB.');
      return;
    }
    try {
      const base64 = await encodeFile(file);
      setMedia({ name: file.name, mimeType: file.type, base64, previewUrl: URL.createObjectURL(file) });
      setError('');
    } catch (err) {
      setError(`Não foi possível ler o arquivo: ${err.message}`);
    }
  }

  function removeMedia() {
    if (media?.previewUrl) URL.revokeObjectURL(media.previewUrl);
    setMedia(null);
  }

  function updateVariant(index, text) {
    setMessageVariants((old) => old.map((variant, itemIndex) => itemIndex === index ? text : variant));
  }

  async function startCampaign(event) {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      await api.post('/ai/marketing-campaigns', {
        instanceId: Number(instanceId),
        contactPhones: selectedPhones,
        sourceCampaignId: sourceCampaignId ? Number(sourceCampaignId) : null,
        messageVariants: messageVariants.map((text) => text.trim()),
        minDelaySeconds: Number(minDelaySeconds),
        maxDelaySeconds: Number(maxDelaySeconds),
        autoSuppressFailures,
        consentConfirmed,
        media: media ? { name: media.name, mimeType: media.mimeType, base64: media.base64 } : null,
      });
      toast('Campanha iniciada. Você pode acompanhar e editar os destinatários aqui.');
      setSelectedPhones([]);
      setSourceCampaignId('');
      setMessageVariants(['']);
      setAutoSuppressFailures(false);
      setConsentConfirmed(false);
      removeMedia();
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function controlCampaign(action) {
    if (!current) return;
    setActionBusy(true);
    setError('');
    try {
      await api.post(`/ai/marketing-campaigns/${current.id}/${action}`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setActionBusy(false);
    }
  }

  async function editRecipient(campaignId, item, action) {
    setActionBusy(true);
    setError('');
    try {
      await api.post(`/ai/marketing-campaigns/${campaignId}/items/${item.id}/${action}`);
      await load();
      if (action === 'suppress') toast(`${formatStoredPhone(item.phone)} ficará fora das próximas campanhas.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setActionBusy(false);
    }
  }

  async function removeSuppression(phone) {
    setActionBusy(true);
    try {
      await api.del(`/ai/marketing-suppressions/${encodeURIComponent(phone)}`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setActionBusy(false);
    }
  }

  async function changeSuppressions(action, phones) {
    const unique = [...new Set(phones.map(phoneKey).filter(Boolean))];
    if (!unique.length || unique.length > MAX_CONTACTS) {
      setError(`Selecione de 1 a ${MAX_CONTACTS.toLocaleString('pt-BR')} contatos para alterar bloqueios.`);
      return;
    }
    setActionBusy(true);
    setError('');
    try {
      const result = await api.post('/ai/marketing-suppressions/bulk', { action, phones: unique });
      if (action === 'block') {
        setSelectedPhones((old) => old.filter((phone) => !unique.includes(phoneKey(phone))));
        setSelectedBlockPhones((old) => old.filter((phone) => !unique.includes(phoneKey(phone))));
        toast(`${result.count} ${result.count === 1 ? 'contato foi bloqueado' : 'contatos foram bloqueados'} para campanhas futuras.`);
      } else {
        setSelectedSuppressionPhones((old) => old.filter((phone) => !unique.includes(phoneKey(phone))));
        toast(`${result.count} ${result.count === 1 ? 'contato foi liberado' : 'contatos foram liberados'} para campanhas futuras.`);
      }
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setActionBusy(false);
    }
  }

  function cancelCampaign() {
    if (window.confirm('Cancelar esta campanha? As mensagens ainda não enviadas serão descartadas.')) controlCampaign('cancel');
  }

  function renderRecipient(item, campaign, canEdit) {
    const phone = phoneKey(item.phone);
    const isSuppressed = suppressed.has(phone);
    return (
      <li key={item.id} className={`is-${item.status}`}>
        <label className="cmp-recipient-select">
          <input type="checkbox" checked={selectedBlockSet.has(phone)} onChange={() => toggleBlockSelection([phone])} disabled={actionBusy || isSuppressed || !phone} aria-label={`Selecionar ${formatStoredPhone(item.phone)} para bloquear`} />
          <span className={`cmp-dot is-${item.status}`} />
          <span className="cmp-recipient-info">
            <strong>{item.name || formatStoredPhone(item.phone)}</strong>
            <small>{formatStoredPhone(item.phone)} · {ITEM_STATUS[item.status] || item.status}</small>
            {item.error && <small>{item.error}</small>}
          </span>
        </label>
        <span className="cmp-recipient-actions">
          {canEdit && item.status === 'pending' && <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => editRecipient(campaign.id, item, 'skip')} disabled={actionBusy} title="Não enviar este contato nesta campanha">Ignorar</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => editRecipient(campaign.id, item, 'remove')} disabled={actionBusy} title="Retirar apenas desta campanha">Remover</button>
          </>}
          {!isSuppressed && <button type="button" className="btn btn-ghost btn-sm" onClick={() => editRecipient(campaign.id, item, 'suppress')} disabled={actionBusy} title="Bloquear somente para campanhas futuras">Bloquear futuras</button>}
          {isSuppressed && <span className="cmp-suppressed-label">Bloqueado</span>}
        </span>
      </li>
    );
  }

  return (
    <Modal wide title="Marketing sem IA" onClose={onClose} footer={<button type="button" className="btn btn-ghost" onClick={onClose}>Fechar</button>}>
      <div className="noai-marketing">
        <p className="muted small">Envie mensagens escritas por você, sem agente ou provedor de IA. Use somente contatos que autorizaram receber suas comunicações.</p>
        {loadError && <p className="form-error" role="alert">{loadError} <button type="button" className="link-btn" onClick={load}>Tentar novamente</button></p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {!campaigns && !loadError && <p className="muted">Carregando campanhas...</p>}

        {campaigns && current && (
          <section className="noai-campaign-monitor" aria-label="Andamento da campanha">
            <div className="cmp-head">
              <span className={`cmp-status is-${current.status}`}>{CAMPAIGN_STATUS[current.status]}</span>
              <strong>{current.sent + current.failed + current.skipped + current.removed} de {current.total} processados</strong>
            </div>
            <p className="muted small">Instância: {current.instanceName} · A cada contato: {current.minDelaySeconds}–{current.maxDelaySeconds}s aleatórios</p>
            {current.autoSuppressFailures && <p className="muted small">Bloqueio automático ativo: qualquer envio com falha impede novas campanhas para esse número. Você pode permitir novamente na lista de bloqueios.</p>}
            <progress className="cmp-progress" max={current.total} value={current.sent + current.failed + current.skipped + current.removed} />
            <div className="cmp-counts">
              <span>Enviadas: <strong>{current.sent}</strong></span>
              <span>Aguardando: <strong>{current.pending}</strong></span>
              <span>Falhas: <strong>{current.failed}</strong></span>
              <span>Ignoradas/removidas: <strong>{current.skipped + current.removed}</strong></span>
            </div>
            {current.status === 'running' && <p className="small">Próximo envio previsto: <strong>{formatTime(current.nextRunAt)}</strong> · Término estimado: <strong>{formatTime(current.estimatedEndAt)}</strong></p>}
            {current.status === 'paused' && <p className="small">Previsão ao retomar: <strong>{formatTime(current.estimatedEndAt)}</strong></p>}
            {current.lastError && <p className="form-error" role="alert">{current.lastError}</p>}
            <div className="cmp-controls">
              {current.status === 'paused'
                ? <button type="button" className="btn btn-primary btn-sm" onClick={() => controlCampaign('resume')} disabled={actionBusy}>Retomar envios pendentes</button>
                : <button type="button" className="btn btn-ghost btn-sm" onClick={() => controlCampaign('pause')} disabled={actionBusy}>Pausar campanha</button>}
              <button type="button" className="btn btn-ghost btn-sm icon-btn-danger" onClick={cancelCampaign} disabled={actionBusy}>Cancelar campanha</button>
            </div>
            <details className="noai-recipients" open>
              <summary>Destinatários desta campanha ({current.items.length})</summary>
              <p className="muted small">Ignorar ou remover afeta apenas contatos aguardando. “Bloquear futuras” impede novas campanhas sem apagar o cadastro original.</p>
              <div className="noai-suppression-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleBlockSelection(current.items.filter((item) => !suppressed.has(phoneKey(item.phone))).map((item) => item.phone))} disabled={actionBusy}>
                  {current.items.some((item) => !suppressed.has(phoneKey(item.phone)) && !selectedBlockSet.has(phoneKey(item.phone))) ? 'Selecionar desbloqueados' : 'Desmarcar selecionados'}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => changeSuppressions('block', current.items.map((item) => phoneKey(item.phone)).filter((phone) => selectedBlockSet.has(phone)))} disabled={!current.items.some((item) => selectedBlockSet.has(phoneKey(item.phone))) || actionBusy}>
                  Bloquear selecionados ({current.items.filter((item) => selectedBlockSet.has(phoneKey(item.phone))).length})
                </button>
              </div>
              <ul className="cmp-items">{current.items.map((item) => renderRecipient(item, current, true))}</ul>
            </details>
          </section>
        )}

        {campaigns && !current && (
          <form className="noai-marketing-form" onSubmit={startCampaign}>
            <label className="field"><span>Número do WhatsApp de envio</span>
              <select className="input" required value={instanceId} onChange={(event) => setInstanceId(event.target.value)}>
                <option value="">Selecione uma instância</option>
                {data.instances.map((item) => <option key={item.id} value={item.id}>{item.displayName} · {item.provider === 'meta' ? 'API Meta' : 'QR Code'}</option>)}
              </select>
              {instance?.provider === 'meta' && <small className="muted">Na API oficial, mensagens fora da janela de atendimento de 24 horas podem exigir um modelo aprovado pela Meta.</small>}
              {!data.instances.length && <small className="form-error">Conecte um WhatsApp antes de criar a campanha.</small>}
            </label>

            <section className="noai-contact-picker">
              <div className="noai-section-head">
                <div><strong>Destinatários</strong><small className="muted">Selecione de 1 a {MAX_CONTACTS.toLocaleString('pt-BR')} contatos cadastrados ou reutilize uma lista anterior.</small></div>
                <strong>{selectedPhones.length}/{MAX_CONTACTS.toLocaleString('pt-BR')}</strong>
              </div>
              <label className="field noai-reuse-field"><span>Reutilizar lista de uma campanha anterior (opcional)</span>
                <select className="input" value={sourceCampaignId} onChange={(event) => useEarlierList(event.target.value)}>
                  <option value="">Escolher contatos das pastas</option>
                  {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>#{campaign.id} · {formatTime(campaign.createdAt)} · {campaign.total} contatos · {CAMPAIGN_STATUS[campaign.status]}</option>)}
                </select>
                <small className="muted">Contatos bloqueados são excluídos. Contatos removidos da campanha de origem não entram na lista reutilizada.</small>
              </label>
              {sourceCampaignId && <div className="noai-selected-list">
                <strong>Lista selecionada ({selectedPhones.length})</strong>
                <div>{selectedPhones.slice(0, 30).map((phone) => {
                  const name = campaigns.find((campaign) => String(campaign.id) === sourceCampaignId)?.items.find((item) => item.phone === phone)?.name;
                  return <button type="button" className="noai-selected-chip" key={phone} onClick={() => setSelectedPhones((old) => old.filter((selectedPhone) => selectedPhone !== phone))} title="Retirar este contato da seleção">{name || formatStoredPhone(phone)} ×</button>;
                })}{selectedPhones.length > 30 && <small className="muted">e mais {selectedPhones.length - 30} contatos selecionados</small>}</div>
              </div>}
              <input className="input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar contatos..." aria-label="Buscar contatos" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleContacts(allAvailableFiltered)} disabled={!allAvailableFiltered.length}>
                {allFilteredSelected ? 'Desmarcar todos os disponíveis' : 'Selecionar todos os disponíveis'}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => changeSuppressions('block', selectedPhones)} disabled={!selectedPhones.length || actionBusy}>
                Bloquear selecionados para futuras campanhas ({selectedPhones.length})
              </button>
              <div className="noai-contact-groups">
                {filteredFolders.map((folder) => {
                  const phones = folder.filteredContacts.map((contact) => phoneKey(contact.phone)).filter((phone) => phone && !suppressed.has(phone));
                  const allSelected = phones.length > 0 && phones.every((phone) => selected.has(phone));
                  return (
                    <fieldset className="noai-contact-group" key={folder.id}>
                      <legend>{folder.name} <small>({folder.filteredContacts.length})</small></legend>
                      <button type="button" className="link-btn" onClick={() => toggleContacts(phones)} disabled={!phones.length}>{allSelected ? 'Desmarcar disponíveis' : 'Selecionar disponíveis'}</button>
                      {folder.filteredContacts.slice(0, 100).map((contact) => {
                        const canonicalPhone = phoneKey(contact.phone);
                        const blocked = canonicalPhone && suppressed.has(canonicalPhone);
                        return <label className={`noai-contact${blocked ? ' is-suppressed' : ''}`} key={`${folder.id}-${contact.phone}`}>
                          <input type="checkbox" checked={selected.has(canonicalPhone)} disabled={blocked || !canonicalPhone} onChange={() => toggleContacts([contact.phone])} />
                          <span><strong>{contact.name || 'Sem nome'}</strong><small>{formatStoredPhone(contact.phone)}{blocked ? ' · bloqueado para futuras campanhas' : !canonicalPhone ? ' · número inválido para envio' : ''}</small>{contact.labels?.length > 0 && <span className="ai-contact-labels">{contact.labels.map((label) => <small key={label}>{label}</small>)}</span>}</span>
                        </label>;
                      })}
                      {folder.filteredContacts.length > 100 && <small className="muted">Exibindo 100. Use a busca para localizar outros contatos; “Selecionar disponíveis” inclui todos.</small>}
                    </fieldset>
                  );
                })}
                {!filteredFolders.length && <p className="muted small">Nenhum contato encontrado. Cadastre contatos ou ajuste a busca.</p>}
              </div>
            </section>

            <section className="noai-variants">
              <div className="noai-section-head"><div><strong>Mensagens</strong><small className="muted">Uma variação será escolhida aleatoriamente para cada contato.</small></div><strong>{messageVariants.length}/{MAX_VARIANTS}</strong></div>
              {messageVariants.map((text, index) => (
                <label className="field noai-variant" key={index}><span>Variação {index + 1}{messageVariants.length > 1 ? ` · ${media ? 'legenda' : 'mensagem'}` : ''}</span>
                  <textarea className="input" rows="3" maxLength={media ? 1024 : 4096} value={text} onChange={(event) => updateVariant(index, event.target.value)} placeholder={media ? 'Legenda opcional para a foto ou vídeo...' : 'Escreva uma mensagem que poderá ser enviada...'} />
                  <div className="noai-variant-foot"><small className="muted">{text.length}/{media ? 1024 : 4096} caracteres</small>{messageVariants.length > 1 && <button type="button" className="link-btn" onClick={() => setMessageVariants((old) => old.filter((_, variantIndex) => variantIndex !== index))}>Remover variação</button>}</div>
                </label>
              ))}
              {messageVariants.length < MAX_VARIANTS && <button type="button" className="btn btn-ghost btn-sm noai-add-variant" onClick={() => setMessageVariants((old) => [...old, ''])}>Adicionar variação de mensagem</button>}
            </section>

            <div className="noai-media-upload">
              <label className="btn btn-ghost btn-sm">
                <Icon name="camera" size={16} /> {media ? 'Trocar foto ou vídeo' : 'Adicionar foto ou vídeo'}
                <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/3gpp" hidden onChange={chooseMedia} />
              </label>
              <small className="muted">JPEG, PNG, WebP, MP4 ou 3GPP · até 100 MB</small>
              {media && (
                <div className="noai-media-preview">
                  {media.mimeType.startsWith('video/')
                    ? <video src={media.previewUrl} controls preload="metadata" />
                    : <img src={media.previewUrl} alt="Prévia da imagem" />}
                  <span>{media.name}</span>
                  <button type="button" className="link-btn" onClick={removeMedia}>Remover mídia</button>
                </div>
              )}
            </div>

            <fieldset className="noai-delay-range">
              <legend>Intervalo aleatório entre envios</legend>
              <div className="noai-delay-inputs">
                <label className="field"><span>Mínimo</span><div className="noai-number-unit"><input className="input" type="number" min="20" max="120" step="1" value={minDelaySeconds} onChange={(event) => setMinDelaySeconds(event.target.value)} /><span>segundos</span></div></label>
                <label className="field"><span>Máximo</span><div className="noai-number-unit"><input className="input" type="number" min="20" max="120" step="1" value={maxDelaySeconds} onChange={(event) => setMaxDelaySeconds(event.target.value)} /><span>segundos</span></div></label>
              </div>
              <small className="muted">A cada destinatário o sistema sorteia um intervalo entre 20 e 120 segundos; mínimo não pode superar o máximo.</small>
              <small className="noai-estimate">Previsão aproximada: <strong>{selectedPhones.length ? estimateDuration(selectedPhones.length, Number(minDelaySeconds) || 20, Number(maxDelaySeconds) || 20) : 'selecione contatos'}</strong> para {selectedPhones.length} contato(s). Primeiro envio começa logo após iniciar.</small>
              {!delayReady && <small className="form-error">Informe números inteiros de 20 a 120 segundos, com o mínimo menor ou igual ao máximo.</small>}
            </fieldset>

            <label className="noai-consent noai-auto-suppress">
              <input type="checkbox" checked={autoSuppressFailures} onChange={(event) => setAutoSuppressFailures(event.target.checked)} />
              <span><strong>Bloquear automaticamente contatos com falha para campanhas futuras</strong><small>Qualquer falha de envio bloqueia o número sem apagar o cadastro original. É possível permitir novamente na lista de bloqueios.</small></span>
            </label>

            <label className="noai-consent">
              <input type="checkbox" checked={consentConfirmed} onChange={(event) => setConsentConfirmed(event.target.checked)} />
              <span>Confirmo que todos os contatos selecionados autorizaram receber mensagens de marketing e que vou respeitar pedidos para não receber novas mensagens.</span>
            </label>

            <button type="submit" className="btn btn-primary" disabled={!ready}>
              <Icon name="send" size={16} /> {busy ? 'Iniciando...' : `Iniciar campanha${selectedPhones.length ? ` (${selectedPhones.length})` : ''}`}
            </button>
          </form>
        )}

        {suppressions.length > 0 && <details className="noai-suppression-list">
          <summary>Contatos bloqueados para campanhas futuras ({suppressions.length})</summary>
          <p className="muted small">O bloqueio afeta apenas campanhas futuras. O cadastro original de cliente, pedido ou contato permanece intacto.</p>
          <div className="noai-suppression-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleSuppressionSelection(suppressions.map((item) => item.phone))} disabled={actionBusy}>
              {allSuppressionsSelected ? 'Desmarcar todos' : 'Selecionar todos'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => changeSuppressions('allow', selectedSuppressionPhones)} disabled={!selectedSuppressionPhones.length || actionBusy}>
              Permitir selecionados ({selectedSuppressionPhones.length})
            </button>
          </div>
          <ul>{suppressions.map((item) => <li key={item.phone}>
            <label className="noai-suppression-contact"><input type="checkbox" checked={selectedSuppressionSet.has(phoneKey(item.phone))} onChange={() => toggleSuppressionSelection([item.phone])} disabled={actionBusy} /><span>{formatStoredPhone(item.phone)}</span></label>
            <button type="button" className="link-btn" onClick={() => removeSuppression(item.phone)} disabled={actionBusy}>Permitir novamente</button>
          </li>)}</ul>
        </details>}

        {campaigns && history.length > 0 && (
          <details className="noai-history">
            <summary>Campanhas recentes</summary>
            {history.map((campaign) => (
              <details className="noai-history-entry" key={campaign.id}>
                <summary className="noai-history-item">
                  <span className={`cmp-status is-${campaign.status}`}>{CAMPAIGN_STATUS[campaign.status]}</span>
                  <span>{campaign.sent} enviadas · {campaign.failed} falhas · {campaign.total} contatos</span>
                  <time>{formatTime(campaign.finishedAt || campaign.createdAt)}</time>
                </summary>
                <details className="noai-recipients">
                  <summary>Editar destinatários desta campanha ({campaign.items.length})</summary>
                  <p className="muted small">Você pode bloquear qualquer número para campanhas futuras. Enviadas e demais registros desta campanha não são alterados.</p>
                  <div className="noai-suppression-actions">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleBlockSelection(campaign.items.filter((item) => !suppressed.has(phoneKey(item.phone))).map((item) => item.phone))} disabled={actionBusy}>
                      {campaign.items.some((item) => !suppressed.has(phoneKey(item.phone)) && !selectedBlockSet.has(phoneKey(item.phone))) ? 'Selecionar desbloqueados' : 'Desmarcar selecionados'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => changeSuppressions('block', campaign.items.map((item) => phoneKey(item.phone)).filter((phone) => selectedBlockSet.has(phone)))} disabled={!campaign.items.some((item) => selectedBlockSet.has(phoneKey(item.phone))) || actionBusy}>
                      Bloquear selecionados ({campaign.items.filter((item) => selectedBlockSet.has(phoneKey(item.phone))).length})
                    </button>
                  </div>
                  <ul className="cmp-items">{campaign.items.map((item) => renderRecipient(item, campaign, false))}</ul>
                </details>
              </details>
            ))}
          </details>
        )}
      </div>
    </Modal>
  );
}
