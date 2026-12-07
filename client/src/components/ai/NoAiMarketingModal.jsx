import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api.js';
import Icon from '../Icon.jsx';
import Modal from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import { formatStoredPhone } from '../../lib/format.js';
import { stringifyCsv } from '../../lib/csv.js';
import { estimateScheduledMarketingEnd, normalizeMarketingPhone, parseMarketingContactCsv } from '../../lib/marketing-campaign.js';

const MAX_CONTACTS = 3000;
const MAX_GROUP_CONTACTS = 5000;
const MAX_VARIANTS = 10;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/3gpp']);
const OPEN = ['scheduled', 'running', 'paused'];
const CAMPAIGN_STATUS = { scheduled: 'Agendada', running: 'Em andamento', paused: 'Pausada', completed: 'Concluída', cancelled: 'Cancelada' };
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

export default function NoAiMarketingModal({ data, onClose, onChanged }) {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState(null);
  const [suppressions, setSuppressions] = useState([]);
  const [selectedSuppressionPhones, setSelectedSuppressionPhones] = useState([]);
  const [selectedBlockPhones, setSelectedBlockPhones] = useState([]);
  const [flow, setFlow] = useState('choose');
  const [step, setStep] = useState(0);
  const [campaignName, setCampaignName] = useState('');
  const [instanceId, setInstanceId] = useState(String(data.instances[0]?.id || ''));
  const [selectedPhones, setSelectedPhones] = useState([]);
  const [importedContacts, setImportedContacts] = useState([]);
  const [contactNames, setContactNames] = useState({});
  const [csvSummary, setCsvSummary] = useState(null);
  const [sourceCampaignId, setSourceCampaignId] = useState('');
  const [sourceCampaignFilter, setSourceCampaignFilter] = useState('all');
  const [query, setQuery] = useState('');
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
  useEffect(() => {
    const poll = setInterval(() => { onChanged?.(); }, 15000);
    return () => clearInterval(poll);
  }, [onChanged]);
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
  const groupInstance = data.instances.find((item) => String(item.id) === groupInstanceId);
  const groupFolders = data.folders.filter((folder) => /^\d+$/.test(String(folder.id)));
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
  const allFilteredPhones = [...new Set(filteredFolders.flatMap((folder) => folder.filteredContacts.map((contact) => phoneKey(contact.phone)).filter(Boolean)))];
  const allAvailableFiltered = allFilteredPhones.filter((phone) => !suppressed.has(phoneKey(phone)));
  const allFilteredSelected = allAvailableFiltered.length > 0 && allAvailableFiltered.every((phone) => selected.has(phone));
  const allSuppressionsSelected = suppressions.length > 0 && suppressions.every((item) => selectedSuppressionSet.has(phoneKey(item.phone)));
  const estimateEndAt = useMemo(() => estimateScheduledMarketingEnd(
    selectedPhones.length,
    (Number(minDelayMinutes) || 1) * 60,
    (Number(maxDelayMinutes) || 1) * 60,
    scheduleDays,
    scheduleStart,
    scheduleEnd,
  ), [selectedPhones.length, minDelayMinutes, maxDelayMinutes, scheduleDays, scheduleStart, scheduleEnd]);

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

  function toggleScheduleDay(day) {
    setScheduleDays((old) => old.includes(day) ? old.filter((value) => value !== day) : [...old, day].sort());
  }

  async function chooseCsv(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setError('O CSV deve ter até 20 MB.');
      return;
    }
    try {
      const parsed = parseMarketingContactCsv(await file.text());
      const fresh = parsed.contacts.filter((contact) => !suppressed.has(contact.phone));
      const freshPhones = fresh.map((contact) => contact.phone).filter((phone) => !selected.has(phone));
      if (selected.size + freshPhones.length > MAX_CONTACTS) {
        setError(`Cada campanha pode ter até ${MAX_CONTACTS.toLocaleString('pt-BR')} contatos.`);
        return;
      }
      setImportedContacts((old) => [...new Map([...old, ...fresh].map((contact) => [contact.phone, contact])).values()]);
      setContactNames((old) => ({ ...old, ...Object.fromEntries(fresh.map((contact) => [contact.phone, contact.name])) }));
      setSelectedPhones((old) => [...new Set([...old, ...freshPhones])]);
      setCsvSummary({ fileName: file.name, parsed: parsed.contacts.length, invalid: parsed.invalid, duplicates: parsed.duplicates });
      setError(parsed.contacts.length !== fresh.length
        ? `${parsed.contacts.length - fresh.length} contato(s) bloqueados foram ignorados.`
        : '');
    } catch (err) {
      setError(err.message);
    }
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

  function useEarlierList(id, filter = sourceCampaignFilter) {
    setSourceCampaignId(id);
    if (!id) {
      setSelectedPhones([]);
      setImportedContacts([]);
      setContactNames({});
      setCsvSummary(null);
      setError('');
      return;
    }
    const source = campaigns?.find((campaign) => String(campaign.id) === id);
    if (!source) return;
    const sourceItems = source.items.filter((item) => item.status !== 'removed' && (filter !== 'sent' || item.status === 'sent'));
    const contacts = [...new Set(sourceItems.map((item) => item.phone))];
    const available = contacts.filter((phone) => !suppressed.has(phoneKey(phone)));
    setSelectedPhones(available.slice(0, MAX_CONTACTS));
    setImportedContacts([]);
    setCsvSummary(null);
    setContactNames(Object.fromEntries(sourceItems.filter((item) => available.includes(item.phone)).map((item) => [item.phone, item.name || ''])));
    setError(contacts.length > available.length
      ? `${contacts.length - available.length} contato(s) bloqueados foram excluídos da lista reutilizada.`
      : '');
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
    const existingFolder = groupFolders.find((folder) => String(folder.id) === groupFolderId);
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
      await api.post('/ai/marketing-campaigns', {
        instanceId: Number(instanceId),
        name: campaignName.trim(),
        contactPhones: selectedPhones,
        importedContacts: importedContacts.filter((contact) => selected.has(contact.phone)),
        sourceCampaignId: sourceCampaignId ? Number(sourceCampaignId) : null,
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
      toast('Campanha iniciada. Você pode acompanhar e editar os destinatários aqui.');
      setCampaignName('');
      setSelectedPhones([]);
      setImportedContacts([]);
      setContactNames({});
      setCsvSummary(null);
      setSourceCampaignId('');
      setMessageVariants(['']);
      setFailureAction('none');
      setConsentConfirmed(false);
      removeMedia();
      await load();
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

        <div className="noai-workflow-tabs" role="tablist" aria-label="Fluxos de marketing">
          <button type="button" role="tab" aria-selected={flow === 'choose' || flow === 'campaign'} className={flow !== 'groups' ? 'is-active' : ''} onClick={() => { setFlow(current ? 'campaign' : 'choose'); setError(''); }}>Campanhas WhatsApp</button>
          <button type="button" role="tab" aria-selected={flow === 'groups'} className={flow === 'groups' ? 'is-active' : ''} onClick={() => { setFlow('groups'); setGroupStep(0); setError(''); }}>Contatos de grupos</button>
        </div>

        {flow === 'choose' && (
          <section className="noai-flow-cards">
            <button type="button" className="noai-flow-card" onClick={() => { setFlow('campaign'); setStep(0); }}>
              <span className="noai-flow-icon"><Icon name="send" size={20} /></span>
              <strong>{current ? 'Acompanhar campanha' : 'Criar campanha WhatsApp'}</strong>
              <small>{current ? `${current.name} · ${current.sent}/${current.total} enviados` : 'Escolha contatos, agende dias e horários e revise antes de iniciar.'}</small>
            </button>
            <button type="button" className="noai-flow-card" onClick={() => { setFlow('groups'); setGroupStep(0); }}>
              <span className="noai-flow-icon"><Icon name="users" size={20} /></span>
              <strong>Buscar contatos em grupos</strong>
              <small>Selecione participantes e importe-os para uma lista de contatos ou exporte CSV.</small>
            </button>
          </section>
        )}

        {campaigns && current && flow === 'campaign' && (
          <section className="noai-campaign-monitor" aria-label="Andamento da campanha">
            <div className="cmp-head">
              <span className={`cmp-status is-${current.status}`}>{CAMPAIGN_STATUS[current.status]}</span>
              <strong>{current.sent} de {current.total} enviados</strong>
            </div>
            <h3 className="noai-current-name">{current.name}</h3>
            {(() => {
              const campaignInstance = data.instances.find((item) => item.id === current.instanceId);
              const connected = campaignInstance?.connectionState === 'open';
              const connecting = campaignInstance?.connectionState === 'connecting';
              return <p className={`noai-instance-state ${connected ? 'is-connected' : connecting ? 'is-pending' : 'is-disconnected'}`}>
                <span aria-hidden="true" /> {connected ? 'Conectado' : connecting ? 'Conectando' : 'Sem conexão'} · {current.instanceName}
              </p>;
            })()}
            <p className="muted small">{WEEKDAYS.filter((day) => current.scheduleDays.includes(day.value)).map((day) => day.label).join(', ')} · {current.scheduleStart}–{current.scheduleEnd} · intervalo aleatório de {formatDelay(current.minDelaySeconds)} a {formatDelay(current.maxDelaySeconds)}</p>
            {current.failureAction === 'block' && <p className="muted small">Falhas serão bloqueadas para campanhas futuras; o contato permanece cadastrado.</p>}
            {current.failureAction === 'exclude' && <p className="muted small">Falhas serão excluídas apenas desta campanha; o contato permanece cadastrado.</p>}
            <progress className="cmp-progress" max={current.total} value={current.sent} />
            <div className="cmp-counts">
              <span>Enviadas: <strong>{current.sent}</strong></span>
              <span>Aguardando: <strong>{current.pending}</strong></span>
              <span>Falhas: <strong>{current.failed}</strong></span>
              <span>Ignoradas/removidas: <strong>{current.skipped + current.removed}</strong></span>
            </div>
            {(current.status === 'running' || current.status === 'scheduled') && <p className="small">Próximo envio previsto: <strong>{formatTime(current.nextRunAt)}</strong> · Término estimado: <strong>{formatTime(current.estimatedEndAt)}</strong></p>}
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

        {campaigns && flow === 'campaign' && !current && (
          <form className="noai-marketing-form" onSubmit={submitCampaign}>
            <ol className="noai-wizard-steps" aria-label="Etapas da campanha">
              {['Campanha', 'Contatos', 'Conteúdo', 'Envio', 'Revisão'].map((label, index) => <li className={index === step ? 'is-current' : index < step ? 'is-done' : ''} key={label}><span>{index + 1}</span>{label}</li>)}
            </ol>

            {step === 0 && <section className="noai-wizard-panel">
              <h3>Identifique a campanha</h3>
              <label className="field"><span>Nome da campanha</span><input className="input" value={campaignName} maxLength={80} onChange={(event) => setCampaignName(event.target.value)} placeholder="Ex.: Novidades de dezembro" /><small className="muted">Ajuda você a localizar e reutilizar esta lista depois.</small></label>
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
                <div><strong>Destinatários</strong><small className="muted">Selecione contatos cadastrados, reutilize uma campanha ou importe um CSV com uma coluna de telefone.</small></div>
                <strong>{selectedPhones.length}/{MAX_CONTACTS.toLocaleString('pt-BR')}</strong>
              </div>
              <label className="field noai-reuse-field"><span>Campanha anterior (opcional)</span>
                <select className="input" value={sourceCampaignId} onChange={(event) => useEarlierList(event.target.value)}>
                  <option value="">Escolher contatos das pastas</option>
                  {campaigns.filter((campaign) => !OPEN.includes(campaign.status)).map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name} · {formatTime(campaign.createdAt)} · {campaign.total} contatos</option>)}
                </select>
                {sourceCampaignId && <select className="input" value={sourceCampaignFilter} onChange={(event) => { setSourceCampaignFilter(event.target.value); useEarlierList(sourceCampaignId, event.target.value); }} aria-label="Filtrar contatos da campanha anterior">
                  <option value="all">Todos os contatos da campanha</option><option value="sent">Somente contatos enviados</option>
                </select>}
                <small className="muted">Contatos bloqueados e removidos da lista original não serão incluídos.</small>
              </label>
              <label className="btn btn-ghost btn-sm noai-csv-upload"><Icon name="upload" size={16} /> Importar contatos de CSV
                <input type="file" accept=".csv,text/csv" hidden onChange={chooseCsv} />
              </label>
              {csvSummary && <p className="noai-csv-summary"><strong>{csvSummary.fileName}</strong> · {csvSummary.parsed} número(s) válido(s){csvSummary.invalid ? ` · ${csvSummary.invalid} linha(s) inválida(s) ignorada(s)` : ''}{csvSummary.duplicates ? ` · ${csvSummary.duplicates} duplicado(s) consolidado(s)` : ''}</p>}
              {selectedPhones.length > 0 && <div className="noai-selected-list">
                <strong>Lista selecionada ({selectedPhones.length})</strong>
                <div>{selectedPhones.slice(0, 30).map((phone) => <button type="button" className="noai-selected-chip" key={phone} onClick={() => setSelectedPhones((old) => old.filter((selectedPhone) => selectedPhone !== phone))} title="Retirar este contato da seleção">{contactNames[phone] || formatStoredPhone(phone)} ×</button>)}{selectedPhones.length > 30 && <small className="muted">e mais {selectedPhones.length - 30} contatos</small>}</div>
              </div>}
              <input className="input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar contatos cadastrados..." aria-label="Buscar contatos" />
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
                <legend>O que fazer quando um envio falhar?</legend>
                <label><input type="radio" name="failureAction" value="block" checked={failureAction === 'block'} onChange={() => setFailureAction('block')} /><span><strong>Bloquear para campanhas futuras</strong><small>O contato permanece cadastrado e pode ser liberado depois.</small></span></label>
                <label><input type="radio" name="failureAction" value="exclude" checked={failureAction === 'exclude'} onChange={() => setFailureAction('exclude')} /><span><strong>Excluir apenas desta campanha</strong><small>O contato permanece no cadastro e não entra nesta campanha novamente.</small></span></label>
                <label><input type="radio" name="failureAction" value="none" checked={failureAction === 'none'} onChange={() => setFailureAction('none')} /><span><strong>Nenhuma ação adicional</strong><small>A falha fica registrada e o contato não será bloqueado.</small></span></label>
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
                <div><dt>Falhas</dt><dd>{failureAction === 'block' ? 'Bloquear para futuras campanhas' : failureAction === 'exclude' ? 'Excluir apenas desta campanha' : 'Registrar sem ação adicional'}</dd></div>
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

        {flow === 'groups' && <section className="noai-groups-flow">
          <ol className="noai-wizard-steps" aria-label="Etapas para contatos de grupos">
            {['Instância e grupo', 'Participantes'].map((label, index) => <li className={index === groupStep ? 'is-current' : index < groupStep ? 'is-done' : ''} key={label}><span>{index + 1}</span>{label}</li>)}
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
            <button type="button" className="btn btn-primary" onClick={loadGroups} disabled={!groupInstanceId || groupsBusy || groupInstance?.connectionState !== 'open'}>{groupsBusy ? 'Buscando grupos...' : 'Buscar grupos'}</button>
          </div>
          <p className="muted small">A lista é consultada na instância escolhida. Somente participantes com número WhatsApp disponível podem ser selecionados.</p>
          {groups.length > 0 && <label className="field"><span>Grupo</span>
            <select className="input" value={selectedGroupId} onChange={(event) => loadGroupMembers(event.target.value)}>
              <option value="">Selecione um grupo</option>
              {groups.map((group) => <option value={group.id} key={group.id}>{group.name}{group.participantCount !== null ? ` · ${group.participantCount} participantes` : ''}</option>)}
            </select>
          </label>}
          {groups.length === 0 && !groupsBusy && groupInstanceId && <p className="muted small">Busque os grupos para escolher participantes.</p>}
          {groups.length === 0 && !groupsBusy && !groupInstanceId && <p className="muted small">Não há instância WhatsApp por QR Code disponível.</p>}
          <div className="noai-wizard-actions">
            <button type="button" className="btn btn-primary" onClick={() => setGroupStep(1)} disabled={!selectedGroupId || membersBusy || !groupMembers.length}>Continuar para participantes</button>
          </div>
          </>}

          {selectedGroupId && groupStep === 1 && <div className="noai-group-members">
            <div className="noai-section-head">
              <div><strong>Participantes</strong><small className="muted">{groupMembers.length} números disponíveis · limite de importação {MAX_GROUP_CONTACTS.toLocaleString('pt-BR')}</small></div>
              <strong>{selectedGroupPhones.length} selecionados</strong>
            </div>
            {membersBusy && <p className="muted">Carregando participantes...</p>}
            {!membersBusy && <>
              <div className="noai-group-filters">
                <select className="input" value={groupRoleFilter} onChange={(event) => setGroupRoleFilter(event.target.value)} aria-label="Filtrar participantes por função">
                  <option value="all">Todos</option><option value="admin">Apenas administradores</option><option value="non-admin">Sem ser administrador</option>
                </select>
                <input className="input" type="search" value={groupQuery} onChange={(event) => setGroupQuery(event.target.value)} placeholder="Buscar participante..." aria-label="Buscar participante" />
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
              {!normalizedGroupMembers.length && <p className="muted small">Nenhum participante corresponde a este filtro.</p>}
              <fieldset className="noai-group-import">
                <legend>Importar participantes para contatos</legend>
                <label className="field"><span>Salvar na lista</span>
                  <select className="input" value={groupFolderId} onChange={(event) => setGroupFolderId(event.target.value)}>
                    <option value="">Criar uma nova lista</option>
                    {groupFolders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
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
          {groupStep === 1 && <div className="noai-wizard-actions"><button type="button" className="btn btn-ghost" onClick={() => { setGroupStep(0); setError(''); }}>Voltar para grupos</button></div>}
        </section>}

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
                  <span>{campaign.name} · {campaign.sent} enviadas · {campaign.failed} falhas · {campaign.total} contatos</span>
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
