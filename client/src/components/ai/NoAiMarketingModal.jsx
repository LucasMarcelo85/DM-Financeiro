import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api.js';
import Icon from '../Icon.jsx';
import Modal from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import { formatStoredPhone } from '../../lib/format.js';
import { stringifyCsv } from '../../lib/csv.js';
import { estimateScheduledMarketingEnd, normalizeMarketingPhone } from '../../lib/marketing-campaign.js';

const MAX_CONTACTS = 3000;
const MAX_GROUP_CONTACTS = 5000;
const MAX_VARIANTS = 10;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/3gpp']);
const OPEN = ['queued', 'scheduled', 'running', 'paused'];
const CAMPAIGN_STATUS = { queued: 'Na fila', scheduled: 'Agendada', running: 'Em andamento', paused: 'Pausada', completed: 'Concluída', cancelled: 'Cancelada' };
const ITEM_STATUS = { pending: 'Aguardando', sending: 'Enviando', sent: 'Enviada', failed: 'Falhou', skipped: 'Ignorada', removed: 'Removido desta campanha' };
const WEEKDAYS = [{ value: 1, label: 'Seg' }, { value: 2, label: 'Ter' }, { value: 3, label: 'Qua' }, { value: 4, label: 'Qui' }, { value: 5, label: 'Sex' }, { value: 6, label: 'Sáb' }, { value: 0, label: 'Dom' }];
const phoneKey = normalizeMarketingPhone;

function formatTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function formatDelay(seconds) {
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60} min`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)} min ${seconds % 60}s`;
  return `${seconds}s`;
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

export default function NoAiMarketingModal({ data, onClose, onChanged, initialCampaignId = null, initialEdit = false, initialCreate = false }) {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState(null);
  const [flow, setFlow] = useState('campaign');
  const [step, setStep] = useState(0);
  const [campaignName, setCampaignName] = useState('');
  const [instanceId, setInstanceId] = useState(String(data.instances[0]?.id || ''));
  const [sourceFolderId, setSourceFolderId] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState(initialCampaignId ? Number(initialCampaignId) : null);
  const [creatingCampaign, setCreatingCampaign] = useState(initialCreate);
  const [campaignDetail, setCampaignDetail] = useState(null);
  const [editingCampaign, setEditingCampaign] = useState(false);
  const [editMessage, setEditMessage] = useState('');
  const [editScheduleDays, setEditScheduleDays] = useState([]);
  const [editScheduleStart, setEditScheduleStart] = useState('');
  const [editScheduleEnd, setEditScheduleEnd] = useState('');
  const initialEditHandled = useRef(false);
  const [minDelayMinutes, setMinDelayMinutes] = useState('1');
  const [maxDelayMinutes, setMaxDelayMinutes] = useState('2');
  const [messageVariants, setMessageVariants] = useState(['']);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [failureAction, setFailureAction] = useState('none');
  const [scheduleDays, setScheduleDays] = useState([1, 2, 3, 4, 5]);
  const [scheduleStart, setScheduleStart] = useState('09:00');
  const [scheduleEnd, setScheduleEnd] = useState('18:00');
  const [media, setMedia] = useState(null);
  const [groupInstanceId, setGroupInstanceId] = useState(String(data.instances.find((item) => item.provider !== 'meta')?.id || ''));
  const [groupStep, setGroupStep] = useState(0);
  const [groups, setGroups] = useState([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [groupMembers, setGroupMembers] = useState([]);
  const [selectedGroupPhones, setSelectedGroupPhones] = useState([]);
  const [groupRoleFilter, setGroupRoleFilter] = useState('all');
  const [groupQuery, setGroupQuery] = useState('');
  const [groupConsent, setGroupConsent] = useState(false);
  const [groupFolderId, setGroupFolderId] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [groupsBusy, setGroupsBusy] = useState(false);
  const [membersBusy, setMembersBusy] = useState(false);
  const [groupImportBusy, setGroupImportBusy] = useState(false);

  const load = useCallback(async (requestedCampaignId = selectedCampaignId) => {
    try {
      const result = await api.get('/ai/marketing-campaigns?active=1');
      setCampaigns(result.campaigns);
      const preferredCampaign = requestedCampaignId
        || (!creatingCampaign
          ? result.campaigns.find((campaign) => ['running', 'scheduled', 'paused'].includes(campaign.status))?.id
            || result.campaigns[0]?.id
            || null
          : null);
      setSelectedCampaignId(preferredCampaign);
      if (preferredCampaign) {
        const detail = await api.get(`/ai/marketing-campaigns/${preferredCampaign}`);
        setCampaignDetail(detail.campaign);
        if (initialEdit && !initialEditHandled.current) {
          setEditMessage(detail.campaign.messageVariants?.[0] || detail.campaign.message || '');
          setEditScheduleDays(detail.campaign.scheduleDays || []);
          setEditScheduleStart(detail.campaign.scheduleStart || '09:00');
          setEditScheduleEnd(detail.campaign.scheduleEnd || '18:00');
          setEditingCampaign(true);
          initialEditHandled.current = true;
        }
      } else {
        setCampaignDetail(null);
      }
      setLoadError('');
    } catch (err) { setLoadError(err.message); }
  }, [creatingCampaign, initialEdit, selectedCampaignId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const poll = setInterval(load, 3000);
    return () => clearInterval(poll);
  }, [load]);
  useEffect(() => {
    const poll = setInterval(() => { onChanged?.(); }, 15000);
    return () => clearInterval(poll);
  }, [onChanged]);
  useEffect(() => () => {
    if (media?.previewUrl) URL.revokeObjectURL(media.previewUrl);
  }, [media?.previewUrl]);

  const current = campaignDetail;
  const instance = data.instances.find((item) => String(item.id) === instanceId);
  const groupInstance = data.instances.find((item) => String(item.id) === groupInstanceId);
  const campaignFolders = data.folders.filter((folder) => !folder.system && folder.folderId);
  const selectedFolder = campaignFolders.find((folder) => String(folder.folderId) === sourceFolderId);
  const selectedPhones = [...new Set((selectedFolder?.contacts || []).map((contact) => phoneKey(contact.phone)).filter(Boolean))];
  const groupFolders = data.folders.filter((folder) => !folder.system && folder.folderId);
  const normalizedGroupMembers = useMemo(() => {
    const queryText = groupQuery.trim().toLowerCase();
    return groupMembers.filter((member) => (
      (groupRoleFilter === 'all' || (groupRoleFilter === 'admin' ? member.isAdmin : !member.isAdmin))
      && (!queryText || `${member.name} ${member.phone}`.toLowerCase().includes(queryText))
    ));
  }, [groupMembers, groupQuery, groupRoleFilter]);
  const displayedGroupMembers = normalizedGroupMembers.slice(0, 150);
  const allFilteredGroupSelected = normalizedGroupMembers.length > 0 && normalizedGroupMembers.every((member) => selectedGroupPhones.includes(member.phone));
  const messagesReady = messageVariants.length > 0 && messageVariants.every((text) => media || text.trim());
  const minDelay = Number(minDelayMinutes);
  const maxDelay = Number(maxDelayMinutes);
  const delayReady = Number.isInteger(minDelay) && Number.isInteger(maxDelay) && minDelay >= 1 && maxDelay <= 120 && minDelay <= maxDelay;
  const scheduleReady = scheduleDays.length > 0 && /^\d{2}:\d{2}$/.test(scheduleStart) && /^\d{2}:\d{2}$/.test(scheduleEnd) && scheduleStart !== scheduleEnd;
  const ready = Boolean(instance && instance.connectionState === 'open' && campaignName.trim().length >= 2 && selectedPhones.length && consentConfirmed && (messagesReady || media) && delayReady && scheduleReady && !busy);
  const estimateEndAt = useMemo(() => estimateScheduledMarketingEnd(
    selectedPhones.length,
    (Number(minDelayMinutes) || 1) * 60,
    (Number(maxDelayMinutes) || 1) * 60,
    scheduleDays,
    scheduleStart,
    scheduleEnd,
  ), [selectedPhones.length, minDelayMinutes, maxDelayMinutes, scheduleDays, scheduleStart, scheduleEnd]);

  function toggleScheduleDay(day) {
    setScheduleDays((old) => old.includes(day) ? old.filter((value) => value !== day) : [...old, day].sort());
  }

  function toggleEditScheduleDay(day) {
    setEditScheduleDays((old) => old.includes(day) ? old.filter((value) => value !== day) : [...old, day].sort());
  }

  async function loadGroups() {
    if (!groupInstanceId) {
      setError('Selecione uma instância WhatsApp para buscar grupos.');
      return;
    }
    setGroupsBusy(true);
    setError('');
    try {
      const result = await api.get(`/ai/marketing-groups/groups?instanceId=${encodeURIComponent(groupInstanceId)}`);
      setGroups(result.groups || []);
      setSelectedGroupId('');
      setGroupMembers([]);
      setSelectedGroupPhones([]);
    } catch (err) {
      setError(err.message);
    } finally {
      setGroupsBusy(false);
    }
  }

  async function loadWhatsAppContacts() {
    if (!groupInstanceId) {
      setError('Selecione uma instância WhatsApp para buscar contatos.');
      return;
    }
    setGroupsBusy(true);
    setError('');
    try {
      const result = await api.get(`/ai/marketing-whatsapp/contacts?instanceId=${encodeURIComponent(groupInstanceId)}`);
      setGroupMembers(result.contacts || []);
      setSelectedGroupId('whatsapp-contacts');
      setSelectedGroupPhones([]);
      setGroupConsent(false);
      setGroupStep(1);
      const notices = [];
      if (result.invalidCount) notices.push(`${result.invalidCount} contato(s) sem número WhatsApp disponível não poderão ser importados.`);
      if (result.truncated) notices.push('A lista foi limitada aos primeiros 10.000 contatos disponíveis.');
      if (notices.length) setError(notices.join(' '));
    } catch (err) {
      setError(err.message);
    } finally {
      setGroupsBusy(false);
    }
  }

  async function loadGroupMembers(groupId) {
    setSelectedGroupId(groupId);
    setGroupMembers([]);
    setSelectedGroupPhones([]);
    setGroupConsent(false);
    if (!groupId) return;
    setMembersBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ instanceId: groupInstanceId, groupId });
      const result = await api.get(`/ai/marketing-groups/participants?${params}`);
      setGroupMembers(result.members || []);
      if (result.invalidCount) setError(`${result.invalidCount} participante(s) sem número WhatsApp disponível não poderão ser importados.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setMembersBusy(false);
    }
  }

  function toggleGroupSelection(phones) {
    const unique = [...new Set(phones.filter(Boolean))];
    const selectedGroupSet = new Set(selectedGroupPhones);
    const remove = unique.length > 0 && unique.every((phone) => selectedGroupSet.has(phone));
    if (remove) {
      setSelectedGroupPhones((old) => old.filter((phone) => !unique.includes(phone)));
      return;
    }
    const fresh = unique.filter((phone) => !selectedGroupSet.has(phone));
    if (selectedGroupSet.size + fresh.length > MAX_GROUP_CONTACTS) {
      setError(`Selecione até ${MAX_GROUP_CONTACTS.toLocaleString('pt-BR')} participantes por importação.`);
      return;
    }
    setError('');
    setSelectedGroupPhones((old) => [...old, ...fresh]);
  }

  function downloadGroupCsv() {
    const contacts = groupMembers.filter((member) => selectedGroupPhones.includes(member.phone));
    if (!contacts.length) {
      setError('Selecione ao menos um participante para exportar.');
      return;
    }
    const csv = stringifyCsv([{ key: 'name', type: 'string' }, { key: 'phone', type: 'string' }], contacts, 'whatsapp-group-contacts-v1');
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'contatos-do-grupo.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function importGroupMembers() {
    if (!groupConsent) {
      setError('Confirme que os participantes autorizaram a inclusão na lista de contatos.');
      return;
    }
    const contacts = groupMembers.filter((member) => selectedGroupPhones.includes(member.phone));
    if (!contacts.length) {
      setError('Selecione ao menos um participante para importar.');
      return;
    }
    const existingFolder = groupFolders.find((folder) => String(folder.folderId) === groupFolderId);
    if (existingFolder) {
      const currentPhones = new Set(existingFolder.contacts.map((contact) => phoneKey(contact.phone)).filter(Boolean));
      const newCount = contacts.filter((contact) => !currentPhones.has(contact.phone)).length;
      if (existingFolder.contacts.length + newCount > 5000) {
        setError('A lista selecionada atingiria o limite de 5.000 contatos. Escolha outra lista ou crie uma nova.');
        return;
      }
    }
    setGroupImportBusy(true);
    setError('');
    let imported = 0;
    try {
      let folderId = groupFolderId;
      if (!folderId) {
        const result = await api.post('/ai/folders', { name: newFolderName });
        folderId = String(result.folder.id);
        setGroupFolderId(folderId);
        setNewFolderName('');
      }
      for (let offset = 0; offset < contacts.length; offset += 500) {
        const result = await api.post(`/ai/folders/${encodeURIComponent(folderId)}/contacts`, { contacts: contacts.slice(offset, offset + 500) });
        imported += result.added || 0;
      }
      await onChanged?.();
      toast(`${imported} contato(s) foram adicionados à lista.`);
      setGroupConsent(false);
    } catch (err) {
      setError(imported ? `${err.message} A importação foi interrompida após salvar ${imported} contato(s).` : err.message);
    } finally {
      setGroupImportBusy(false);
    }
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

  function submitCampaign(event) {
    event.preventDefault();
    if (step === 0 && (!campaignName.trim() || !instance || instance.connectionState !== 'open')) {
      setError(!campaignName.trim() ? 'Informe o nome da campanha.' : 'Conecte a instância selecionada antes de continuar.');
      return;
    }
    if (step === 1 && !selectedPhones.length) {
      setError('Selecione ou importe ao menos um contato.');
      return;
    }
    if (step === 2 && !messagesReady) {
      setError('Escreva ao menos uma mensagem ou adicione uma mídia.');
      return;
    }
    if (step === 3 && (!delayReady || !scheduleReady)) {
      setError(!delayReady
        ? 'Informe um intervalo válido entre 1 e 120 minutos.'
        : 'Selecione os dias e horários de envio.');
      return;
    }
    if (step < 4) {
      setError('');
      setStep((old) => old + 1);
      return;
    }
    startCampaign();
  }

  async function startCampaign() {
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.post('/ai/marketing-campaigns', {
        instanceId: Number(instanceId),
        name: campaignName.trim(),
        sourceFolderId: Number(sourceFolderId),
        messageVariants: messageVariants.map((text) => text.trim()),
        minDelayMinutes: Number(minDelayMinutes),
        maxDelayMinutes: Number(maxDelayMinutes),
        failureAction,
        scheduleDays,
        scheduleStart,
        scheduleEnd,
        consentConfirmed,
        media: media ? { name: media.name, mimeType: media.mimeType, base64: media.base64 } : null,
      });
      toast(result.campaignIds?.length > 1
        ? `${result.campaignIds.length} campanhas foram criadas em sequência.`
        : 'Campanha iniciada. Você pode acompanhar e editar os envios.');
      setCampaignName('');
      setSourceFolderId('');
      setMessageVariants(['']);
      setFailureAction('none');
      setConsentConfirmed(false);
      removeMedia();
      setCreatingCampaign(false);
      await load(result.campaign.id);
      await onChanged?.();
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

  function beginCampaignEdit() {
    if (!current) return;
    setEditMessage(current.messageVariants?.[0] || current.message || '');
    setEditScheduleDays(current.scheduleDays || []);
    setEditScheduleStart(current.scheduleStart || '09:00');
    setEditScheduleEnd(current.scheduleEnd || '18:00');
    setEditingCampaign(true);
    setError('');
  }

  async function saveCampaignEdit(event) {
    event.preventDefault();
    if (!current) return;
    if (!editMessage.trim() || !editScheduleDays.length || editScheduleStart === editScheduleEnd) {
      setError('Informe a mensagem, ao menos um dia e uma janela de envio válida.');
      return;
    }
    setActionBusy(true);
    setError('');
    try {
      await api.patch(`/ai/marketing-campaigns/${current.id}`, {
        message: editMessage.trim(),
        scheduleDays: editScheduleDays,
        scheduleStart: editScheduleStart,
        scheduleEnd: editScheduleEnd,
      });
      setEditingCampaign(false);
      await load();
      await onChanged?.();
      toast('Campanha atualizada. As alterações se aplicam somente aos envios pendentes.');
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
    } catch (err) {
      setError(err.message);
    } finally {
      setActionBusy(false);
    }
  }

  function cancelCampaign() {
    if (window.confirm('Cancelar esta sequência? As mensagens ainda não enviadas serão descartadas.')) controlCampaign('cancel');
  }

  function renderRecipient(item, campaign, canEdit) {
    return (
      <li key={item.id} className={`is-${item.status}`}>
        <span className="cmp-recipient-select">
          <span className={`cmp-dot is-${item.status}`} />
          <span className="cmp-recipient-info">
            <strong>{item.name || formatStoredPhone(item.phone)}</strong>
            <small>{formatStoredPhone(item.phone)} · {ITEM_STATUS[item.status] || item.status}</small>
            {item.error && <small>{item.error}</small>}
          </span>
        </span>
        <span className="cmp-recipient-actions">
          {canEdit && item.status === 'pending' && <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => editRecipient(campaign.id, item, 'skip')} disabled={actionBusy} title="Não enviar este contato nesta campanha">Ignorar</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => editRecipient(campaign.id, item, 'remove')} disabled={actionBusy} title="Retirar apenas desta campanha">Remover</button>
          </>}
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

        <div className="noai-workflow-tabs" role="tablist" aria-label="Fluxos de marketing">
          <button type="button" role="tab" aria-selected={flow === 'campaign'} className={flow === 'campaign' ? 'is-active' : ''} onClick={() => { setFlow('campaign'); setError(''); }}>Campanhas WhatsApp</button>
          <button type="button" role="tab" aria-selected={flow === 'groups'} className={flow === 'groups' ? 'is-active' : ''} onClick={() => { setFlow('groups'); setGroupStep(0); setGroupRoleFilter('all'); setGroupQuery(''); setError(''); }}>Contatos de grupos</button>
          <button type="button" role="tab" aria-selected={flow === 'contacts'} className={flow === 'contacts' ? 'is-active' : ''} onClick={() => { setFlow('contacts'); setGroupStep(0); setSelectedGroupId(''); setGroupMembers([]); setSelectedGroupPhones([]); setGroupRoleFilter('all'); setGroupQuery(''); setError(''); }}>Contatos WhatsApp</button>
        </div>

        {!creatingCampaign && campaigns?.length > 1 && flow === 'campaign' && <label className="field noai-campaign-picker">
          <span>Campanhas ativas</span>
          <select className="input" value={selectedCampaignId || ''} onChange={(event) => {
            const id = Number(event.target.value);
            setCreatingCampaign(false);
            setSelectedCampaignId(id);
            setCampaignDetail(null);
            setEditingCampaign(false);
          }}>
            {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name} · {CAMPAIGN_STATUS[campaign.status]}</option>)}
          </select>
        </label>}

        {campaigns && current && flow === 'campaign' && (
          <section className="noai-campaign-monitor" aria-label="Andamento da campanha">
            <div className="cmp-head">
              <span className={`cmp-status is-${current.status}`}>{CAMPAIGN_STATUS[current.status]}</span>
              <strong>{current.sent} de {current.total} enviados</strong>
            </div>
            <h3 className="noai-current-name">{current.name}</h3>
            {current.batchCount > 1 && <p className="muted small">Lote {current.batchIndex} de {current.batchCount}</p>}
            {(() => {
              const campaignInstance = data.instances.find((item) => item.id === current.instanceId);
              const connected = campaignInstance?.connectionState === 'open';
              const connecting = campaignInstance?.connectionState === 'connecting';
              return <p className={`noai-instance-state ${connected ? 'is-connected' : connecting ? 'is-pending' : 'is-disconnected'}`}>
                <span aria-hidden="true" /> {connected ? 'Conectado' : connecting ? 'Conectando' : 'Sem conexão'} · {current.instanceName}
              </p>;
            })()}
            {current.status === 'queued'
              ? <p className="muted small">Aguardando a conclusão do lote anterior. Os envios deste lote ainda não começaram.</p>
              : <p className="muted small">{WEEKDAYS.filter((day) => current.scheduleDays.includes(day.value)).map((day) => day.label).join(', ')} · {current.scheduleStart}–{current.scheduleEnd} · intervalo aleatório de {formatDelay(current.minDelaySeconds)} a {formatDelay(current.maxDelaySeconds)}</p>}
            {current.failureAction === 'remove_from_folder' && <p className="muted small">Somente números confirmados como inexistentes no WhatsApp serão removidos da pasta.</p>}
            <progress className="cmp-progress" max={current.total} value={current.sent} />
            <div className="cmp-counts">
              <span>Enviadas: <strong>{current.sent}</strong></span>
              <span>Aguardando: <strong>{current.pending}</strong></span>
              <span>Falhas: <strong>{current.failed}</strong></span>
              <span>Ignoradas/removidas: <strong>{current.skipped + current.removed}</strong></span>
            </div>
            {(current.status === 'running' || current.status === 'scheduled') && <p className="small">Próximo envio previsto: <strong>{formatTime(current.nextRunAt)}</strong> · Término estimado: <strong>{formatTime(current.estimatedEndAt)}</strong></p>}
            {current.status === 'paused' && <p className="small">Previsão ao retomar: <strong>{current.estimatedEndAt ? formatTime(current.estimatedEndAt) : 'será recalculada ao retomar'}</strong></p>}
            {current.lastError && <p className="form-error" role="alert">{current.lastError}</p>}
            {editingCampaign && <form className="noai-campaign-edit" onSubmit={saveCampaignEdit}>
              <label className="field"><span>Mensagem para os envios pendentes</span><textarea className="input" rows="4" maxLength={current.hasMedia ? 1024 : 4096} value={editMessage} onChange={(event) => setEditMessage(event.target.value)} /></label>
              <fieldset className="noai-schedule">
                <legend>Dias e horário dos envios pendentes</legend>
                <div className="noai-weekdays">{WEEKDAYS.map((day) => <label key={day.value} className={editScheduleDays.includes(day.value) ? 'is-selected' : ''}><input type="checkbox" checked={editScheduleDays.includes(day.value)} onChange={() => toggleEditScheduleDay(day.value)} />{day.label}</label>)}</div>
                <div className="noai-delay-inputs">
                  <label className="field"><span>Início</span><input className="input" type="time" value={editScheduleStart} onChange={(event) => setEditScheduleStart(event.target.value)} /></label>
                  <label className="field"><span>Fim</span><input className="input" type="time" value={editScheduleEnd} onChange={(event) => setEditScheduleEnd(event.target.value)} /></label>
                </div>
              </fieldset>
              <div className="cmp-controls">
                <button type="submit" className="btn btn-primary btn-sm" disabled={actionBusy}>{actionBusy ? 'Salvando...' : 'Salvar alterações'}</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingCampaign(false)} disabled={actionBusy}>Cancelar edição</button>
              </div>
              <small className="muted">Os destinatários já enviados não serão alterados.</small>
            </form>}
            {!editingCampaign && <div className="cmp-controls">
              <button type="button" className="btn btn-ghost btn-sm" onClick={beginCampaignEdit} disabled={actionBusy || !OPEN.includes(current.status)}>Editar pendentes</button>
              {current.status === 'paused' && <button type="button" className="btn btn-primary btn-sm" onClick={() => controlCampaign('resume')} disabled={actionBusy}>Retomar envios</button>}
              {['running', 'scheduled'].includes(current.status) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => controlCampaign('pause')} disabled={actionBusy}>Pausar campanha</button>}
              {['running', 'scheduled', 'paused'].includes(current.status) && <button type="button" className="btn btn-ghost btn-sm icon-btn-danger" onClick={cancelCampaign} disabled={actionBusy}>Cancelar sequência</button>}
            </div>}
            <details className="noai-recipients" open>
              <summary>Destinatários desta campanha ({current.items.length})</summary>
              <p className="muted small">É possível ignorar ou remover somente os destinatários que ainda não foram enviados.</p>
              <ul className="cmp-items">{current.items.map((item) => renderRecipient(item, current, true))}</ul>
            </details>
            {!OPEN.includes(current.status) && <button type="button" className="btn btn-primary" onClick={() => {
              setCreatingCampaign(true);
              setSelectedCampaignId(null);
              setCampaignDetail(null);
              setEditingCampaign(false);
              setStep(0);
            }}>Criar nova campanha</button>}
          </section>
        )}

        {campaigns && flow === 'campaign' && !current && (
          <form className="noai-marketing-form" onSubmit={submitCampaign}>
            <ol className="noai-wizard-steps" aria-label="Etapas da campanha">
              {['Campanha', 'Contatos', 'Conteúdo', 'Envio', 'Revisão'].map((label, index) => <li className={index === step ? 'is-current' : index < step ? 'is-done' : ''} key={label}><span>{index + 1}</span>{label}</li>)}
            </ol>

            {step === 0 && <section className="noai-wizard-panel">
              <h3>Identifique a campanha</h3>
              <label className="field"><span>Nome da campanha</span><input className="input" value={campaignName} maxLength={80} onChange={(event) => setCampaignName(event.target.value)} placeholder="Ex.: Novidades de dezembro" /><small className="muted">Campanhas divididas em lotes recebem uma numeração automática.</small></label>
              <label className="field"><span>Instância WhatsApp de envio</span>
                <select className="input" value={instanceId} onChange={(event) => setInstanceId(event.target.value)}>
                  <option value="">Selecione uma instância</option>
                  {data.instances.map((item) => <option key={item.id} value={item.id}>{item.displayName} · {item.provider === 'meta' ? 'API Meta' : 'WhatsApp'}</option>)}
                </select>
                {instance && <span className={`noai-instance-state ${instance.connectionState === 'open' ? 'is-connected' : instance.connectionState === 'connecting' ? 'is-pending' : 'is-disconnected'}`}><span aria-hidden="true" />{instance.connectionState === 'open' ? 'Conectado' : instance.connectionState === 'connecting' ? 'Conectando' : 'Sem conexão'} · {instance.displayName}</span>}
                {instance?.provider === 'meta' && <small className="muted">Na API oficial, mensagens fora da janela de atendimento de 24 horas podem exigir um modelo aprovado pela Meta.</small>}
                {!data.instances.length && <small className="form-error">Conecte um WhatsApp antes de criar a campanha.</small>}
              </label>
            </section>}

            {step === 1 && <section className="noai-contact-picker noai-wizard-panel">
              <div className="noai-section-head">
                <div><strong>Destinatários</strong><small className="muted">Escolha uma pasta. Todos os números válidos dela serão incluídos automaticamente.</small></div>
              </div>
              <label className="field"><span>Pasta de contatos</span>
                <select className="input" value={sourceFolderId} onChange={(event) => { setSourceFolderId(event.target.value); setError(''); }}>
                  <option value="">Selecione uma pasta</option>
                  {campaignFolders.map((folder) => <option key={folder.folderId} value={folder.folderId}>{folder.name} · {folder.contacts.length} contatos</option>)}
                </select>
              </label>
              {selectedFolder && <div className="noai-folder-selection">
                <strong>{selectedFolder.name}</strong>
                <span>{selectedPhones.length.toLocaleString('pt-BR')} destinatário(s) selecionado(s)</span>
                {selectedPhones.length > MAX_CONTACTS && <small>Serão criadas {Math.ceil(selectedPhones.length / MAX_CONTACTS)} campanhas em sequência, com até {MAX_CONTACTS.toLocaleString('pt-BR')} destinatários cada.</small>}
              </div>}
              {!campaignFolders.length && <p className="muted small">Crie uma pasta de contatos antes de configurar a campanha.</p>}
            </section>}

            {step === 2 && <section className="noai-wizard-panel">
              <section className="noai-variants">
                <div className="noai-section-head"><div><strong>Mensagem e conteúdo</strong><small className="muted">Uma variação será escolhida aleatoriamente para cada contato.</small></div><strong>{messageVariants.length}/{MAX_VARIANTS}</strong></div>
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
            </section>}

            {step === 3 && <section className="noai-wizard-panel">
              <fieldset className="noai-schedule">
                <legend>Dias e horário de envio</legend>
                <small className="muted">A campanha respeitará esta janela e ficará agendada fora dos dias ou horários escolhidos. Fuso horário de Brasília.</small>
                <div className="noai-weekdays">{WEEKDAYS.map((day) => <label key={day.value} className={scheduleDays.includes(day.value) ? 'is-selected' : ''}><input type="checkbox" checked={scheduleDays.includes(day.value)} onChange={() => toggleScheduleDay(day.value)} />{day.label}</label>)}</div>
                <div className="noai-delay-inputs">
                  <label className="field"><span>Início</span><input className="input" type="time" value={scheduleStart} onChange={(event) => setScheduleStart(event.target.value)} /></label>
                  <label className="field"><span>Fim</span><input className="input" type="time" value={scheduleEnd} onChange={(event) => setScheduleEnd(event.target.value)} /></label>
                </div>
                {!scheduleReady && <small className="form-error">Escolha ao menos um dia e horários diferentes.</small>}
              </fieldset>
              <fieldset className="noai-delay-range">
                <legend>Intervalo aleatório entre envios</legend>
                <div className="noai-delay-inputs">
                  <label className="field"><span>Mínimo</span><div className="noai-number-unit"><input className="input" type="number" min="1" max="120" step="1" value={minDelayMinutes} onChange={(event) => setMinDelayMinutes(event.target.value)} /><span>minutos</span></div></label>
                  <label className="field"><span>Máximo</span><div className="noai-number-unit"><input className="input" type="number" min="1" max="120" step="1" value={maxDelayMinutes} onChange={(event) => setMaxDelayMinutes(event.target.value)} /><span>minutos</span></div></label>
                </div>
                <small className="muted">O intervalo de cada mensagem será sorteado entre 1 e 120 minutos.</small>
                {!delayReady && <small className="form-error">O mínimo deve ser menor ou igual ao máximo.</small>}
              </fieldset>
              <fieldset className="noai-failure-actions">
                <legend>Quando o número não estiver cadastrado no WhatsApp</legend>
                <small className="muted">Falhas da instância ou da conexão pausam a campanha e não removem contatos.</small>
                <label><input type="radio" name="failureAction" value="remove_from_folder" checked={failureAction === 'remove_from_folder'} onChange={() => setFailureAction('remove_from_folder')} /><span><strong>Excluir o contato da pasta</strong><small>Somente quando a validação confirmar que o número não existe no WhatsApp.</small></span></label>
                <label><input type="radio" name="failureAction" value="none" checked={failureAction === 'none'} onChange={() => setFailureAction('none')} /><span><strong>Nenhuma ação</strong><small>Registrar o número não encontrado e mantê-lo na pasta.</small></span></label>
              </fieldset>
            </section>}

            {step === 4 && <section className="noai-wizard-panel noai-campaign-review">
              <h3>Revise antes de iniciar</h3>
              <dl>
                <div><dt>Campanha</dt><dd>{campaignName}</dd></div>
                <div><dt>Instância</dt><dd>{instance?.displayName || 'Não selecionada'}</dd></div>
                <div><dt>Contatos</dt><dd>{selectedPhones.length}</dd></div>
                <div><dt>Conteúdo</dt><dd>{media ? media.name : `${messageVariants.length} variação(ões) de mensagem`}</dd></div>
                <div><dt>Envios</dt><dd>{WEEKDAYS.filter((day) => scheduleDays.includes(day.value)).map((day) => day.label).join(', ')} · {scheduleStart}–{scheduleEnd} · intervalo de {minDelayMinutes}–{maxDelayMinutes} min</dd></div>
                <div><dt>Término estimado</dt><dd>{estimateEndAt ? formatTime(estimateEndAt) : 'Selecione os contatos e o horário'}</dd></div>
                <div><dt>Número não encontrado</dt><dd>{failureAction === 'remove_from_folder' ? 'Excluir o contato da pasta' : 'Manter o contato na pasta'}</dd></div>
              </dl>
              {messageVariants[0] && <blockquote>{messageVariants[0]}</blockquote>}
              {media && <small className="muted">Mídia anexada: {media.name}</small>}
              <label className="noai-consent">
                <input type="checkbox" checked={consentConfirmed} onChange={(event) => setConsentConfirmed(event.target.checked)} />
                <span>Confirmo que todos os contatos selecionados autorizaram receber mensagens de marketing e que vou respeitar pedidos para não receber novas mensagens.</span>
              </label>
            </section>}

            <div className="noai-wizard-actions">
              {step > 0 && <button type="button" className="btn btn-ghost" onClick={() => { setStep((old) => old - 1); setError(''); }}>Voltar</button>}
              {step < 4
                ? <button type="submit" className="btn btn-primary">Continuar</button>
                : <button type="submit" className="btn btn-primary" disabled={!ready}><Icon name="send" size={16} /> {busy ? 'Iniciando...' : `Iniciar campanha (${selectedPhones.length})`}</button>}
            </div>
          </form>
        )}

        {(flow === 'groups' || flow === 'contacts') && <section className="noai-groups-flow">
          <ol className="noai-wizard-steps" aria-label={flow === 'groups' ? 'Etapas para contatos de grupos' : 'Etapas para contatos do WhatsApp'}>
            {(flow === 'groups' ? ['Instância e grupo', 'Participantes'] : ['Instância WhatsApp', 'Contatos']).map((label, index) => <li className={index === groupStep ? 'is-current' : index < groupStep ? 'is-done' : ''} key={label}><span>{index + 1}</span>{label}</li>)}
          </ol>
          {groupStep === 0 && <>
          <div className="noai-group-controls">
            <label className="field"><span>Instância conectada</span>
              <select className="input" value={groupInstanceId} onChange={(event) => { setGroupInstanceId(event.target.value); setGroups([]); setSelectedGroupId(''); setGroupMembers([]); setSelectedGroupPhones([]); }}>
                <option value="">Selecione WhatsApp</option>
                {data.instances.filter((item) => item.provider !== 'meta').map((item) => <option key={item.id} value={item.id}>{item.displayName}</option>)}
              </select>
              {groupInstance && <span className={`noai-instance-state ${groupInstance.connectionState === 'open' ? 'is-connected' : groupInstance.connectionState === 'connecting' ? 'is-pending' : 'is-disconnected'}`}><span aria-hidden="true" />{groupInstance.connectionState === 'open' ? 'Conectado' : groupInstance.connectionState === 'connecting' ? 'Conectando' : 'Sem conexão'} · {groupInstance.displayName}</span>}
            </label>
            <button type="button" className="btn btn-primary" onClick={flow === 'groups' ? loadGroups : loadWhatsAppContacts} disabled={!groupInstanceId || groupsBusy || groupInstance?.connectionState !== 'open'}>{groupsBusy ? (flow === 'groups' ? 'Buscando grupos...' : 'Buscando contatos...') : (flow === 'groups' ? 'Buscar grupos' : 'Buscar contatos')}</button>
          </div>
          <p className="muted small">{flow === 'groups' ? 'A lista é consultada na instância escolhida. Somente participantes com número WhatsApp disponível podem ser selecionados.' : 'Os contatos disponíveis na instância escolhida serão listados com o nome salvo no WhatsApp, quando disponível.'}</p>
          {flow === 'groups' && groups.length > 0 && <label className="field"><span>Grupo</span>
            <select className="input" value={selectedGroupId} onChange={(event) => loadGroupMembers(event.target.value)}>
              <option value="">Selecione um grupo</option>
              {groups.map((group) => <option value={group.id} key={group.id}>{group.name}{group.participantCount !== null ? ` · ${group.participantCount} participantes` : ''}</option>)}
            </select>
          </label>}
          {flow === 'groups' && groups.length === 0 && !groupsBusy && groupInstanceId && <p className="muted small">Busque os grupos para escolher participantes.</p>}
          {flow === 'groups' && groups.length === 0 && !groupsBusy && !groupInstanceId && <p className="muted small">Não há instância WhatsApp por QR Code disponível.</p>}
          {flow === 'groups' && <div className="noai-wizard-actions">
            <button type="button" className="btn btn-primary" onClick={() => setGroupStep(1)} disabled={!selectedGroupId || membersBusy || !groupMembers.length}>Continuar para participantes</button>
          </div>}
          </>}

          {groupStep === 1 && (flow === 'contacts' || selectedGroupId) && <div className="noai-group-members">
            <div className="noai-section-head">
              <div><strong>{flow === 'groups' ? 'Participantes' : 'Contatos WhatsApp'}</strong><small className="muted">{groupMembers.length} números disponíveis · limite de importação {MAX_GROUP_CONTACTS.toLocaleString('pt-BR')}</small></div>
              <strong>{selectedGroupPhones.length} selecionados</strong>
            </div>
            {membersBusy && <p className="muted">Carregando participantes...</p>}
            {!membersBusy && <>
              <div className="noai-group-filters">
                <select className="input" value={groupRoleFilter} onChange={(event) => setGroupRoleFilter(event.target.value)} aria-label="Filtrar participantes por função">
                  {flow === 'groups' ? <><option value="all">Todos</option><option value="admin">Apenas administradores</option><option value="non-admin">Sem ser administrador</option></> : <option value="all">Todos os contatos</option>}
                </select>
                <input className="input" type="search" value={groupQuery} onChange={(event) => setGroupQuery(event.target.value)} placeholder={flow === 'groups' ? 'Buscar participante...' : 'Buscar contato...'} aria-label={flow === 'groups' ? 'Buscar participante' : 'Buscar contato'} />
              </div>
              <div className="noai-group-selection-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleGroupSelection(normalizedGroupMembers.map((member) => member.phone))} disabled={!normalizedGroupMembers.length}>
                  {allFilteredGroupSelected ? 'Desmarcar todos do filtro' : 'Selecionar todos do filtro'}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={downloadGroupCsv} disabled={!selectedGroupPhones.length}>Exportar CSV selecionado</button>
              </div>
              <ul className="noai-group-member-list">
                {displayedGroupMembers.map((member) => <li key={member.phone}>
                  <label><input type="checkbox" checked={selectedGroupPhones.includes(member.phone)} onChange={() => toggleGroupSelection([member.phone])} /><span><strong>{member.name || 'Sem nome'}</strong><small>{formatStoredPhone(member.phone)}{member.isAdmin ? ' · administrador' : ''}</small></span></label>
                </li>)}
              </ul>
              {normalizedGroupMembers.length > displayedGroupMembers.length && <small className="muted">Exibindo 150 de {normalizedGroupMembers.length}. Use a busca ou o filtro para refinar.</small>}
              {!normalizedGroupMembers.length && <p className="muted small">{flow === 'groups' ? 'Nenhum participante corresponde a este filtro.' : 'Nenhum contato com número WhatsApp disponível foi encontrado.'}</p>}
              <fieldset className="noai-group-import">
                <legend>Importar participantes para contatos</legend>
                <label className="field"><span>Salvar na lista</span>
                  <select className="input" value={groupFolderId} onChange={(event) => setGroupFolderId(event.target.value)}>
                    <option value="">Criar uma nova lista</option>
                    {groupFolders.map((folder) => <option key={folder.folderId} value={folder.folderId}>{folder.name}</option>)}
                  </select>
                </label>
                {!groupFolderId && <label className="field"><span>Nome da nova lista</span><input className="input" value={newFolderName} maxLength={60} onChange={(event) => setNewFolderName(event.target.value)} placeholder="Ex.: Participantes do grupo" /></label>}
                <label className="noai-consent">
                  <input type="checkbox" checked={groupConsent} onChange={(event) => setGroupConsent(event.target.checked)} />
                  <span>Confirmo que tenho autorização para incluir estes participantes na lista de contatos e realizar comunicações de marketing.</span>
                </label>
                <button type="button" className="btn btn-primary" onClick={importGroupMembers} disabled={!selectedGroupPhones.length || !groupConsent || (!groupFolderId && newFolderName.trim().length < 2) || groupImportBusy}>
                  {groupImportBusy ? 'Importando...' : `Importar ${selectedGroupPhones.length} contato(s)`}
                </button>
              </fieldset>
            </>}
          </div>}
          {groupStep === 1 && <div className="noai-wizard-actions"><button type="button" className="btn btn-ghost" onClick={() => { setGroupStep(0); setError(''); }}>{flow === 'groups' ? 'Voltar para grupos' : 'Voltar para instância'}</button></div>}
        </section>}

      </div>
    </Modal>
  );
}
