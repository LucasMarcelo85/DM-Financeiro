import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { FaInstagram, FaWhatsapp } from 'react-icons/fa6';
import { api } from '../api.js';
import ContactsPanel from '../components/ai/ContactsPanel.jsx';
import ActionsModal from '../components/ai/ActionsModal.jsx';
import CampaignModal from '../components/ai/CampaignModal.jsx';
import NoAiMarketingModal from '../components/ai/NoAiMarketingModal.jsx';
import HelpNote from '../components/HelpNote.jsx';
import Icon from '../components/Icon.jsx';
import Modal from '../components/Modal.jsx';
import StoreBar from '../components/StoreBar.jsx';
import WhatsAppManagerModal from '../components/WhatsAppManagerModal.jsx';
import { useToast } from '../components/Toast.jsx';
import { formatStoredPhone } from '../lib/format.js';
import { instagramOAuthNotice } from '../lib/instagram-oauth-status.js';
import { AI_AGENT_PROMPT_MAX_LENGTH, buildAgentPrompt } from '../../../shared/ai-agent-prompt.js';

const fmtDate = (timestamp) => new Date(timestamp).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const formatCredits = (micros) => (Number(micros || 0) / 1_000_000).toLocaleString('pt-BR', {
  style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 6,
});
const formatDuration = (seconds) => `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
const TOP_UPS = [500, 1000, 2000, 5000];
const formatUsd = (cents) => (Number(cents || 0) / 100).toLocaleString('pt-BR', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const brlForUsdCents = (usdCents, rate) => Math.round(Number(usdCents) * Number(rate || 0));
const typedPhone = (value) => {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  return digits.length >= 12 && digits.length <= 15 ? digits : '';
};
const MAX_CAMPAIGN_CONTACTS = 3000;
const hasServiceOffering = (setup = {}) => setup.businessType === 'services';
const agentDraftsInMemory = new Map();
const defaultBotFlow = () => [{
  id: 'inicio',
  name: 'Boas-vindas',
  message: 'Olá! Escolha uma opção digitando o número ou a palavra correspondente.',
  choices: [],
}];

function readAgentDraft(key) {
  try {
    const stored = sessionStorage.getItem(key);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed?.form && typeof parsed.form === 'object' && parsed.form.setup && parsed.form.schedule) return parsed;
    }
  } catch {
    return agentDraftsInMemory.get(key) || null;
  }
  return agentDraftsInMemory.get(key) || null;
}

function AgentEditor({ initial, data, onClose, onSaved, onManageActions, onConnectInstagram, instagramConnecting }) {
  const toast = useToast();
  const editing = Boolean(initial?.id);
  const draftStore = new URLSearchParams(window.location.search).get('store') || window.location.pathname;
  const draftKey = `dm:ai-agent-editor:${draftStore}:${initial?.id || 'new'}`;
  const [restoredDraft] = useState(() => readAgentDraft(draftKey));
  const [form, setForm] = useState(() => { const draft = restoredDraft?.form || ({
    name: initial?.name || '',
    mode: initial?.mode || 'atendimento',
    prompt: initial?.prompt || data.templates.atendimento,
    instanceId: initial?.instanceId || '',
    instagramAccountId: initial?.instagramAccountId ? String(initial.instagramAccountId) : '',
    respondInstagramDirect: initial?.respondInstagramDirect || false,
    respondInstagramComments: initial?.respondInstagramComments || false,
    contactIds: initial?.contactIds || [],
    active: initial?.active ?? true,
    dataAccess: initial?.setup?.businessType === 'services'
      ? { orders: false, products: false, billing: false }
      : { orders: true, products: false, ...(initial?.dataAccess || {}), billing: false },
    schedule: { enabled: false, days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00', from: '', until: '', ...(initial?.schedule || {}) },
    setup: {
      companyName: '',
      businessType: 'products',
      serviceName: '',
      serviceDescription: '',
      serviceLocation: 'office',
      paymentRequired: initial?.setup?.paymentRequired ?? Boolean(initial?.id),
      storeAddress: '',
      humanPhone: '',
      paymentAccountTag: '',
      ...(initial?.setup || {}),
      firstMessage: initial?.setup?.firstMessage || 'Olá! Obrigado por entrar em contato. Como posso ajudar?',
      firstMessageVariants: Array.isArray(initial?.setup?.firstMessageVariants) ? initial.setup.firstMessageVariants : [],
      economyMode: initial?.setup?.economyMode === true,
      botFallback: initial?.setup?.botFallback || 'Não entendi essa opção. Escolha uma das alternativas acima.',
      botFlow: Array.isArray(initial?.setup?.botFlow) ? initial.setup.botFlow : defaultBotFlow(),
      pixForwardKey: initial?.setup?.pixForwardKey || initial?.setup?.registeredPixKey || '',
      registeredPixKey: '',
      storeHours: {
        enabled: false, days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00',
        ...(initial?.setup?.storeHours || {}),
      },
      dailyReport: {
        enabled: false, days: [1, 2, 3, 4, 5], time: '18:00',
        ...(initial?.setup?.dailyReport || {}),
      },
    },
  }); return { ...draft, mode: draft.mode === 'bot' ? 'bot' : 'atendimento' }; });
  const [step, setStep] = useState(() => Number.isInteger(restoredDraft?.step)
    ? Math.max(0, Math.min(4, restoredDraft.step))
    : initial?.editorStep || 0);
  const [promptExpanded, setPromptExpanded] = useState(() => restoredDraft?.promptExpanded || false);
  const formRef = useRef(null);
  useEffect(() => {
    formRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);
  const [selectedChannels, setSelectedChannels] = useState(() => ({
    ...(restoredDraft?.selectedChannels || {
      whatsapp: Boolean(initial?.instanceId),
      instagram: Boolean(initial?.instagramAccountId),
    }),
  }));
  const toggleChannel = (channel, enabled) => {
    setSelectedChannels((current) => ({ ...current, [channel]: enabled }));
    if (channel === 'instagram') {
      setForm((current) => ({
        ...current,
        ...(!enabled ? { instagramAccountId: '' } : {}),
        respondInstagramDirect: enabled && current.mode === 'bot',
        respondInstagramComments: false,
      }));
    } else if (!enabled) {
      setForm((current) => channel === 'whatsapp'
        ? { ...current, instanceId: '' }
        : current);
    }
  };
  const setSchedule = (key, value) => setForm((current) => ({ ...current, schedule: { ...current.schedule, [key]: value } }));
  const setSetup = (key, value) => setForm((current) => ({ ...current, setup: { ...current.setup, [key]: value } }));
  const setBotFlow = (update) => setForm((current) => ({
    ...current,
    setup: {
      ...current.setup,
      botFlow: typeof update === 'function' ? update(current.setup.botFlow || []) : update,
    },
  }));
  const updateBotStep = (stepId, updates) => setBotFlow((steps) => steps.map((item) => item.id === stepId ? { ...item, ...updates } : item));
  const addBotStep = () => setBotFlow((steps) => [...steps, {
    id: `etapa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: `Etapa ${steps.length + 1}`,
    message: '',
    choices: [],
  }]);
  const removeBotStep = (stepId) => setBotFlow((steps) => {
    if (steps.length <= 1) return steps;
    return steps
    .filter((item) => item.id !== stepId)
    .map((item) => ({
      ...item,
      choices: item.choices.map((choice) => choice.nextStepId === stepId ? { ...choice, nextStepId: '' } : choice),
    }));
  });
  const addBotChoice = (stepId) => updateBotStep(stepId, {
    choices: [...(form.setup.botFlow.find((item) => item.id === stepId)?.choices || []), { keywords: '', nextStepId: '', response: '' }],
  });
  const updateBotChoice = (stepId, index, updates) => updateBotStep(stepId, {
    choices: (form.setup.botFlow.find((item) => item.id === stepId)?.choices || [])
      .map((choice, choiceIndex) => choiceIndex === index ? { ...choice, ...updates } : choice),
  });
  const removeBotChoice = (stepId, index) => updateBotStep(stepId, {
    choices: (form.setup.botFlow.find((item) => item.id === stepId)?.choices || []).filter((_, choiceIndex) => choiceIndex !== index),
  });
  const setStoreHours = (key, value) => setForm((current) => ({
    ...current, setup: { ...current.setup, storeHours: { ...current.setup.storeHours, [key]: value } },
  }));
  const toggleStoreHourDay = (day) => setStoreHours(
    'days',
    form.setup.storeHours.days.includes(day)
      ? form.setup.storeHours.days.filter((item) => item !== day)
      : [...form.setup.storeHours.days, day].sort(),
  );
  const setDailyReport = (key, value) => setForm((current) => ({
    ...current, setup: { ...current.setup, dailyReport: { ...current.setup.dailyReport, [key]: value } },
  }));
  const toggleReportDay = (day) => setDailyReport(
    'days',
    form.setup.dailyReport.days.includes(day)
      ? form.setup.dailyReport.days.filter((item) => item !== day)
      : [...form.setup.dailyReport.days, day].sort(),
  );
  const toggleDay = (day) => setSchedule('days', form.schedule.days.includes(day) ? form.schedule.days.filter((item) => item !== day) : [...form.schedule.days, day]);
  const [saving, setSaving] = useState(false);
  const contactFolders = data.folders.filter((item) => !item.system || item.contacts.length > 0);
  const [folderId, setFolderId] = useState(restoredDraft?.folderId || contactFolders[0]?.id || '');
  const [manualNumber, setManualNumber] = useState(restoredDraft?.manualNumber || '');
  const [editorError, setEditorError] = useState('');
  const [improvePromptOpen, setImprovePromptOpen] = useState(() => restoredDraft?.improvePromptOpen || false);
  const [improvePromptRequest, setImprovePromptRequest] = useState(() => restoredDraft?.improvePromptRequest || '');
  const [improvePromptError, setImprovePromptError] = useState('');
  const [improvingPrompt, setImprovingPrompt] = useState(false);
  const showEditorError = (message) => {
    setEditorError(message);
    formRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };
  useEffect(() => {
    const draft = { form, step, promptExpanded, selectedChannels, folderId, manualNumber, improvePromptOpen, improvePromptRequest };
    agentDraftsInMemory.set(draftKey, draft);
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(draft));
    } catch (error) {
      console.warn(`[ia] não foi possível salvar o rascunho do agente: ${error.message}`);
    }
  }, [draftKey, form, step, promptExpanded, selectedChannels, folderId, manualNumber, improvePromptOpen, improvePromptRequest]);
  useEffect(() => {
    if (!improvePromptOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape' && !improvingPrompt) setImprovePromptOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [improvePromptOpen, improvingPrompt]);
  const selectedContacts = useMemo(() => new Set(form.contactIds), [form.contactIds]);
  const folder = contactFolders.find((item) => item.id === folderId) || contactFolders[0];
  const namesByPhone = useMemo(() => {
    const map = new Map();
    for (const item of data.folders) for (const contact of item.contacts) if (!map.has(contact.phone)) map.set(contact.phone, contact.name);
    return map;
  }, [data.folders]);
  const promptOptions = useMemo(() => [
    ...data.prompts.filter((item) => item.mode === form.mode).map((item) => ({ ...item, key: `u${item.id}`, group: 'Meus prompts' })),
    ...data.agents.filter((item) => item.mode === form.mode).map((item) => ({
      id: item.id, name: `${item.name} — prompt do agente`, content: item.prompt,
      key: `a${item.id}`, group: 'Prompts dos agentes',
    })),
    ...data.builtinPrompts.filter((item) => item.mode === form.mode).map((item) => ({ ...item, key: item.id, group: 'Modelos prontos' })),
  ], [data.agents, data.prompts, data.builtinPrompts, form.mode]);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const toggleDataAccess = (key) => (event) => setForm((current) => ({
    ...current, dataAccess: { ...current.dataAccess, [key]: event.target.checked },
  }));
  const usePrompt = (key) => {
    const chosen = promptOptions.find((item) => item.key === key);
    if (!chosen) return;
    if (form.prompt.trim() && ![...data.builtinPrompts, ...data.prompts, ...data.agents].some((item) => item.content === form.prompt) && !window.confirm('Substituir o prompt atual pelo prompt escolhido?')) return;
    setForm((current) => ({ ...current, prompt: chosen.content }));
  };
  const makePrompt = (current = form) => buildAgentPrompt({
    name: current.name,
    setup: current.setup,
    dataAccess: current.dataAccess,
    schedule: current.schedule,
    channels: [
      ...(selectedChannels.whatsapp ? ['WhatsApp'] : []),
      ...(selectedChannels.instagram ? ['Instagram'] : []),
    ],
  });
  const resetPrompt = () => setForm((current) => ({
    ...current,
    prompt: current.mode === 'atendimento' ? makePrompt(current) : data.templates.marketing,
  }));
  const validateChannels = () => {
    if (!selectedChannels.whatsapp && !selectedChannels.instagram) {
      showEditorError('Escolha WhatsApp, Instagram ou os dois canais.');
      return false;
    }
    if (hasServiceOffering(form.setup) && !selectedChannels.whatsapp) {
      showEditorError('Agentes de serviço precisam de um WhatsApp conectado para avisar a ajuda humana após um agendamento.');
      return false;
    }
    if (selectedChannels.whatsapp && !form.instanceId) {
      showEditorError('Selecione uma conexão de WhatsApp.');
      return false;
    }
    if (selectedChannels.instagram && !form.instagramAccountId) {
      showEditorError('Conecte e selecione uma conta profissional do Instagram.');
      return false;
    }
    if (selectedChannels.instagram && !form.respondInstagramDirect && !form.respondInstagramComments) {
      showEditorError('Escolha se o agente responderá ao Direct, aos comentários ou a ambos.');
      return false;
    }
    return true;
  };
  const advanceStep = () => {
    setEditorError('');
    if (step === 0 && (form.name.trim().length < 2 || !form.setup.companyName.trim())) {
      showEditorError(`Informe o nome do agente e do ${form.setup.businessType === 'services' ? 'escritório ou consultório' : 'loja ou empresa'} para continuar.`);
      return;
    }
    if (step === 1 && !validateChannels()) return;
    if (step === 2 && !form.setup.humanPhone.trim()) {
      showEditorError('Informe o número que receberá os pedidos de atendimento humano.');
      return;
    }
    const serviceName = String(form.setup.serviceName || '').trim();
    const serviceDescription = String(form.setup.serviceDescription || '').trim();
    if (step === 2 && form.setup.businessType === 'services'
      && Boolean(serviceName) !== Boolean(serviceDescription)) {
      showEditorError('Preencha o nome e a descrição do serviço.');
      return;
    }
    if (step === 2 && form.setup.businessType === 'services'
      && (!serviceName || !serviceDescription)) {
      showEditorError('Cadastre o nome e a descrição do serviço.');
      return;
    }
    if (step === 2 && hasServiceOffering(form.setup) && !form.setup.storeHours.enabled) {
      showEditorError('Informe os dias e horários de funcionamento do serviço.');
      return;
    }
    if (step === 2 && form.schedule.enabled && !form.schedule.days.length) {
      showEditorError('Escolha ao menos um dia para o horário de funcionamento.');
      return;
    }
    if (step === 2 && form.setup.storeHours.enabled && !form.setup.storeHours.days.length) {
      showEditorError('Escolha ao menos um dia de funcionamento.');
      return;
    }
    if (step === 2 && form.setup.businessType === 'services'
      && form.setup.storeHours.end <= form.setup.storeHours.start) {
      showEditorError('O horário de fechamento precisa ser depois do horário de abertura.');
      return;
    }
    if (step === 3 && form.setup.dailyReport.enabled) {
      if (!form.setup.dailyReport.days.length) {
        showEditorError('Escolha ao menos um dia para receber o relatório.');
        return;
      }
      if (!selectedChannels.whatsapp || !form.instanceId) {
        showEditorError('O relatório em PDF precisa de uma conexão WhatsApp ativa no agente.');
        return;
      }
    }
    if (step === 3) {
      const baseSetup = {
        companyName: '', businessType: 'products', serviceLocation: 'office',
        serviceName: '', serviceDescription: '',
        paymentRequired: initial?.setup?.paymentRequired ?? Boolean(initial?.id),
        storeAddress: '', humanPhone: '',
        paymentAccountTag: '',
        ...(initial?.setup || {}),
        pixForwardKey: initial?.setup?.pixForwardKey || initial?.setup?.registeredPixKey || '',
        registeredPixKey: '',
        storeHours: {
          enabled: false, days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00',
          ...(initial?.setup?.storeHours || {}),
        },
        dailyReport: {
          enabled: false, days: [1, 2, 3, 4, 5], time: '18:00',
          ...(initial?.setup?.dailyReport || {}),
        },
      };
      const baseAccess = initial?.setup?.businessType === 'services'
        ? { orders: false, products: false, billing: false }
        : { orders: true, products: false, ...(initial?.dataAccess || {}), billing: false };
      const baseSchedule = { enabled: false, days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00', from: '', until: '', ...(initial?.schedule || {}) };
      const profileChanged = !editing
        || form.name !== (initial?.name || '')
        || JSON.stringify(form.setup) !== JSON.stringify(baseSetup)
        || JSON.stringify(form.dataAccess) !== JSON.stringify(baseAccess)
        || JSON.stringify(form.schedule) !== JSON.stringify(baseSchedule)
        || selectedChannels.whatsapp !== Boolean(initial?.instanceId)
        || selectedChannels.instagram !== Boolean(initial?.instagramAccountId)
        || Boolean(initial?.setup?.registeredPixKey)
        || Boolean(initial?.setup?.calendarUrl)
        || initial?.dataAccess?.billing === true;
      if (profileChanged) setForm((current) => ({ ...current, prompt: makePrompt(current) }));
    }
    setStep((current) => Math.min(current + 1, 4));
  };
  const addPhones = (phones) => {
    const fresh = phones.filter((phone) => !selectedContacts.has(phone));
    if (selectedContacts.size + fresh.length > MAX_CAMPAIGN_CONTACTS) {
      showEditorError(`Cada agente de marketing pode ter até ${MAX_CAMPAIGN_CONTACTS.toLocaleString('pt-BR')} contatos selecionados.`);
      return;
    }
    setForm((current) => ({ ...current, contactIds: [...current.contactIds, ...fresh] }));
  };
  const toggleContact = (phone) => {
    if (selectedContacts.has(phone)) setForm((current) => ({ ...current, contactIds: current.contactIds.filter((item) => item !== phone) }));
    else addPhones([phone]);
  };
  const folderAllSelected = Boolean(folder?.contacts.length) && folder.contacts.every((contact) => selectedContacts.has(contact.phone));
  const toggleFolder = () => {
    if (!folder) return;
    if (folderAllSelected) {
      const phones = new Set(folder.contacts.map((contact) => contact.phone));
      setForm((current) => ({ ...current, contactIds: current.contactIds.filter((item) => !phones.has(item)) }));
    } else addPhones(folder.contacts.map((contact) => contact.phone));
  };
  const allFolderContacts = [...new Set(contactFolders.flatMap((item) => item.contacts.map((contact) => contact.phone)))];
  const allContactsSelected = allFolderContacts.length > 0 && allFolderContacts.every((phone) => selectedContacts.has(phone));
  const toggleAllContacts = () => {
    if (allContactsSelected) {
      const phones = new Set(allFolderContacts);
      setForm((current) => ({ ...current, contactIds: current.contactIds.filter((phone) => !phones.has(phone)) }));
    } else addPhones(allFolderContacts);
  };
  const addManual = () => {
    const phone = typedPhone(manualNumber);
    if (!phone) {
      showEditorError('Informe um telefone válido com DDD, por exemplo (85) 99999-9999.');
      return;
    }
    addPhones([phone]);
    setManualNumber('');
  };
  async function submit(event) {
    event.preventDefault();
    if (form.mode === 'atendimento') {
      if (step < 4) advanceStep();
      return;
    }
    await saveAgent();
  }
  async function saveAgent() {
    setEditorError('');
    if (form.mode === 'atendimento') {
      if (!validateChannels()) return;
      if (!form.setup.companyName.trim() || !form.setup.humanPhone.trim()) {
        showEditorError('Informe o nome da empresa e o número de atendimento humano.');
        return;
      }
      if (form.setup.dailyReport.enabled && (!form.setup.dailyReport.days.length || !selectedChannels.whatsapp || !form.instanceId)) {
        showEditorError('Configure os dias do relatório e uma conexão WhatsApp para o envio do PDF.');
        return;
      }
    }
    setSaving(true);
    try {
      const { setup: agentSetup, ...agentFields } = form;
      const payload = {
        ...agentFields,
        ...(['atendimento', 'bot'].includes(form.mode) ? { setup: agentSetup } : {}),
        instanceId: form.mode === 'atendimento' && !selectedChannels.whatsapp ? null : form.instanceId || null,
        instagramAccountId: form.mode === 'atendimento' && !selectedChannels.instagram ? null : form.instagramAccountId ? Number(form.instagramAccountId) : null,
        respondInstagramDirect: form.mode === 'bot' ? Boolean(form.instagramAccountId) : form.mode === 'atendimento' && selectedChannels.instagram && form.respondInstagramDirect,
        respondInstagramComments: form.mode === 'atendimento' && selectedChannels.instagram && form.respondInstagramComments,
      };
      if (editing) await api.put(`/ai/agents/${initial.id}`, payload);
      else await api.post('/ai/agents', payload);
      agentDraftsInMemory.delete(draftKey);
      try {
        sessionStorage.removeItem(draftKey);
      } catch (error) {
        console.warn(`[ia] não foi possível limpar o rascunho do agente: ${error.message}`);
      }
      toast(editing ? 'Agente atualizado.' : 'Agente criado.');
      await onSaved();
      onClose();
    } catch (error) {
      showEditorError(error.message);
    } finally {
      setSaving(false);
    }
  }
  async function improvePrompt() {
    const request = improvePromptRequest.trim();
    if (request.length < 5) {
      setImprovePromptError('Explique com pelo menos 5 caracteres o que deseja melhorar.');
      return;
    }
    setImprovingPrompt(true);
    setImprovePromptError('');
    try {
      const result = await api.post('/ai/prompts/improve', {
        prompt: form.prompt, request, businessType: form.setup.businessType, setup: form.setup,
      });
      setForm((current) => ({ ...current, prompt: result.prompt }));
      setImprovePromptOpen(false);
      setImprovePromptRequest('');
      toast(`Prompt melhorado. Créditos utilizados: ${formatCredits(result.chargedMicros)}.`);
    } catch (error) {
      setImprovePromptError(error.message);
    } finally {
      setImprovingPrompt(false);
    }
  }

  return (
    <div className="ai-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="ai-editor" role="dialog" aria-modal="true" aria-labelledby="ai-editor-title">
        <div className="ai-editor-head">
          <div><h2 id="ai-editor-title">{editing ? 'Editar agente' : 'Criar agente da Dm Soluções'}</h2><p className="muted small">{form.mode === 'atendimento' ? 'Configure o agente em etapas. O prompt profissional será montado com os dados informados.' : 'Configure o fluxo automático do bot para WhatsApp e Instagram.'}</p></div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar"><Icon name="x" /></button>
        </div>
        <form className="ai-form" ref={formRef} onSubmit={submit}>
          {restoredDraft && <p className="ai-draft-notice" role="status">Rascunho recuperado. Suas alterações continuam salvas nesta sessão.</p>}
          {editorError && <div className="ai-editor-error" role="alert" aria-live="assertive">{editorError}</div>}
          <fieldset className="ai-schedule"><legend>Tipo</legend><div className="ai-business-options">{[['atendimento', 'Atendimento com IA'], ['bot', 'Bot']].map(([value, label]) => <label key={value} className={`ai-business-option ${form.mode === value ? 'is-selected' : ''}`}><input type="radio" name="agentMode" checked={form.mode === value} onChange={() => setForm((current) => ({ ...current, mode: value }))} /><span><strong>{label}</strong><small>{value === 'bot' ? 'Fluxo de respostas fixas para WhatsApp e Instagram.' : 'Respostas geradas pela inteligência artificial.'}</small></span></label>)}</div></fieldset>
          {form.mode === 'atendimento' ? (
            <>
              <nav className="ai-wizard-steps" aria-label="Etapas da configuração do agente">
                {['Identidade', 'Canais', 'Atendimento', 'Relatórios', 'Prompt'].map((label, index) => (
                  <button type="button" key={label} className={index === step ? 'is-current' : index < step ? 'is-complete' : ''} onClick={() => { if (index < step) setStep(index); }} aria-current={index === step ? 'step' : undefined}>
                    <span>{index + 1}</span><small>{label}</small>
                  </button>
                ))}
              </nav>
              {step === 0 && <div className="ai-wizard-panel">
                <label className="field"><span>Nome do agente</span><input className="input" value={form.name} onChange={set('name')} required minLength={2} maxLength={80} placeholder="Ex.: Lia, atendimento da loja" /><small>É o nome que o agente usará ao se apresentar aos clientes.</small></label>
                <label className="field"><span>{form.setup.businessType === 'services' ? 'Nome do escritório ou consultório' : 'Nome da loja ou empresa'}</span><input className="input" value={form.setup.companyName} onChange={(event) => setSetup('companyName', event.target.value)} required maxLength={120} placeholder={form.setup.businessType === 'services' ? 'Ex.: Clínica Exemplo' : 'Ex.: Loja Exemplo'} /><small>Ajuda o agente a se apresentar corretamente.</small></label>
                <fieldset className="ai-schedule">
                  <legend>O que sua empresa oferece?</legend>
                  <div className="ai-business-options">
                    {[['products', 'Venda de produtos', 'O agente poderá consultar os dados de produtos e pedidos que você autorizar.'], ['services', 'Prestação de serviços', 'O agente atenderá clientes e fará agendamentos no calendário interno.']].map(([value, title, description]) => (
                      <label key={value} className={`ai-business-option ${form.setup.businessType === value ? 'is-selected' : ''}`}>
                        <input type="radio" name="businessType" checked={form.setup.businessType === value} onChange={() => setForm((current) => ({
                          ...current,
                          setup: {
                            ...current.setup,
                            businessType: value,
                            serviceLocation: value === 'services' ? current.setup.serviceLocation || 'office' : 'office',
                            ...(value === 'products' ? { serviceName: '', serviceDescription: '', storeAddress: '' } : {}),
                            storeHours: value === 'services' && !current.setup.storeHours.enabled
                              ? { ...current.setup.storeHours, enabled: true }
                              : current.setup.storeHours,
                          },
                          dataAccess: value === 'services'
                            ? { orders: false, products: false, billing: false }
                            : { ...current.dataAccess, billing: false },
                        }))} />
                        <span><strong>{title}</strong><small>{description}</small></span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>}
              {step === 1 && <div className="ai-wizard-panel">
              <fieldset className="ai-schedule ai-channel-selection">
                <legend>Canais de atendimento</legend>
                <small>Ative um canal ou os dois. O agente responderá somente nos canais selecionados.</small>
                {form.setup.businessType === 'services' && <small>Para avisar a ajuda humana quando um horário for agendado, conecte o WhatsApp do agente.</small>}
                <div className="ai-channel-options">
                  <label className={`ai-channel-option ${selectedChannels.whatsapp ? 'is-selected' : ''}`}>
                    <input type="checkbox" checked={selectedChannels.whatsapp} onChange={(event) => toggleChannel('whatsapp', event.target.checked)} />
                    <FaWhatsapp className="ai-channel-icon whatsapp" size={24} />
                    <span><strong>WhatsApp</strong><small>Responder mensagens</small></span>
                  </label>
                  <label className={`ai-channel-option ${selectedChannels.instagram ? 'is-selected' : ''}`}>
                    <input type="checkbox" checked={selectedChannels.instagram} onChange={(event) => toggleChannel('instagram', event.target.checked)} />
                    <FaInstagram className="ai-channel-icon instagram" size={24} />
                    <span><strong>Instagram</strong><small>Direct e comentários</small></span>
                  </label>
                </div>
                {selectedChannels.whatsapp && (data.instances.length ? (
                  <label className="field"><span>Conexão do WhatsApp</span>
                    <select className="input" value={form.instanceId} onChange={set('instanceId')} required>
                      <option value="">Selecione uma conexão</option>
                      {data.instances.map((instance) => <option key={instance.id} value={instance.id}>{instance.displayName} · {instance.provider === 'meta' ? 'API Meta' : 'QR Code'}</option>)}
                    </select>
                  </label>
                ) : <p className="muted small">Nenhum WhatsApp conectado. Conecte um número antes de selecionar este canal.</p>)}
                {selectedChannels.instagram && (data.instagramAccounts.length ? (
                  <>
                    <label className="field"><span>Conta profissional do Instagram</span>
                      <select className="input" value={form.instagramAccountId} onChange={(event) => setForm((current) => ({
                        ...current,
                        instagramAccountId: event.target.value,
                        respondInstagramDirect: false,
                        respondInstagramComments: false,
                      }))} required>
                        <option value="">Selecione uma conta conectada</option>
                        {data.instagramAccounts.map((account) => <option key={account.id} value={account.id}>@{account.username}</option>)}
                      </select>
                    </label>
                    {(() => {
                      const account = data.instagramAccounts.find((item) => String(item.id) === form.instagramAccountId);
                      return account && <>
                        <label className="ai-checkbox"><input type="checkbox" checked={form.respondInstagramDirect} disabled={!account.canReceiveMessages} onChange={(event) => setForm((current) => ({ ...current, respondInstagramDirect: event.target.checked }))} /> Responder mensagens do Direct</label>
                        <label className="ai-checkbox"><input type="checkbox" checked={form.respondInstagramComments} disabled={!account.canReplyToComments} onChange={(event) => setForm((current) => ({ ...current, respondInstagramComments: event.target.checked }))} /> Responder comentários nas publicações</label>
                        {(!account.canReceiveMessages || !account.canReplyToComments) && <small className="form-error">Algumas permissões não foram concedidas. Reconecte a conta para autorizar os canais desativados.</small>}
                      </>;
                    })()}
                  </>
                ) : (
                  <div className="ai-channel-connect">
                    <p className="muted small">Nenhuma conta profissional conectada nesta loja.</p>
                    {data.instagramConfigured
                      ? <button type="button" className="btn btn-ghost btn-sm" onClick={onConnectInstagram} disabled={instagramConnecting}>{instagramConnecting ? 'Conectando...' : 'Conectar Instagram'}</button>
                      : <small className="muted">A conexão não está disponível. Fale com o suporte.</small>}
                  </div>
                ))}
                <small>O agente responde quando alguém envia uma mensagem ou comenta. A Meta não permite iniciar Direct automaticamente para novos seguidores.</small>
              </fieldset>
              </div>}
              {step === 2 && <div className="ai-wizard-panel">
                <fieldset className="ai-schedule">
                  <legend>Modo econômico</legend>
                  <label className="ai-checkbox"><input type="checkbox" checked={form.setup.economyMode} onChange={(event) => setSetup('economyMode', event.target.checked)} /> Enviar a primeira mensagem antes de processar com a IA</label>
                  <small>Na primeira mensagem do WhatsApp ou Instagram, o texto abaixo é enviado sem usar IA. A IA só será acionada quando o contato enviar outra mensagem, reduzindo o consumo de tokens.</small>
                  {form.setup.economyMode && <>
                    <label className="field"><span>Primeira mensagem</span><textarea className="input" rows={3} value={form.setup.firstMessage} onChange={(event) => setSetup('firstMessage', event.target.value)} maxLength={1000} required placeholder="Olá! Obrigado por entrar em contato. Como posso ajudar?" /><small>Você pode usar: <code>{'{{nome_empresa}}'}</code>, <code>{'{{horario_funcionamento}}'}</code>, <code>{'{{link_catalogo}}'}</code>, <code>{'{{endereco_retirada}}'}</code>, <code>{'{{nome_retirada}}'}</code> e <code>{'{{telefone_humano}}'}</code>.</small></label>
                    <fieldset className="ai-schedule"><legend>Variações da primeira mensagem</legend><small>Uma variação será escolhida aleatoriamente a cada nova conversa. As mesmas variáveis do prompt podem ser usadas nas mensagens.</small>
                      {(form.setup.firstMessageVariants || []).map((message, index) => <div className="form-row" key={`first-message-${index}`}><textarea className="input" rows={2} value={message} maxLength={1000} onChange={(event) => setSetup('firstMessageVariants', (form.setup.firstMessageVariants || []).map((item, itemIndex) => itemIndex === index ? event.target.value : item))} /><button type="button" className="btn btn-ghost btn-sm" onClick={() => setSetup('firstMessageVariants', (form.setup.firstMessageVariants || []).filter((_, itemIndex) => itemIndex !== index))}>Remover</button></div>)}
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSetup('firstMessageVariants', [...(form.setup.firstMessageVariants || []), ''])}>Adicionar variação</button>
                    </fieldset>
                  </>}
                </fieldset>
                {form.setup.businessType === 'services' && <fieldset className="ai-schedule">
                  <legend>Serviço oferecido</legend>
                  <small>Cadastre o serviço que o agente apresentará e poderá agendar.</small>
                  <label className="field"><span>Nome do serviço</span><input className="input" value={form.setup.serviceName || ''} onChange={(event) => setSetup('serviceName', event.target.value)} maxLength={120} placeholder="Ex.: Consulta de avaliação" required={form.setup.businessType === 'services'} /></label>
                  <label className="field"><span>Descrição do serviço</span><textarea className="input" rows={3} value={form.setup.serviceDescription || ''} onChange={(event) => setSetup('serviceDescription', event.target.value)} maxLength={4000} placeholder="Explique o que está incluído e as informações importantes para o cliente." required={form.setup.businessType === 'services'} /></label>
                </fieldset>}
                {form.setup.businessType === 'products' ? (
                  <fieldset className="ai-schedule">
                    <legend>Quais dados o agente pode consultar?</legend>
                    <small>As consultas são limitadas ao cliente identificado e à loja configurada.</small>
                    <label className="ai-checkbox"><input type="checkbox" checked={form.dataAccess.orders} onChange={toggleDataAccess('orders')} /> Pedidos, itens e status de pagamento</label>
                    <label className="ai-checkbox"><input type="checkbox" checked={form.dataAccess.products} onChange={toggleDataAccess('products')} /> Produtos ativos, preços e estoque da loja</label>
                    <small>Comprovantes enviados pelo cliente não confirmam pagamentos.</small>
                  </fieldset>
                ) : null}
                {hasServiceOffering(form.setup) && <>
                  <fieldset className="ai-schedule">
                    <legend>Onde o serviço será realizado?</legend>
                    <div className="ai-business-options">
                      {[
                        ['office', 'No escritório ou consultório', 'O agente informa o endereço cadastrado abaixo.'],
                        ['client', 'No endereço do cliente', 'O agente pergunta e registra o endereço ao agendar.'],
                      ].map(([value, title, description]) => (
                        <label key={value} className={`ai-business-option ${form.setup.serviceLocation === value ? 'is-selected' : ''}`}>
                          <input type="radio" name="serviceLocation" checked={form.setup.serviceLocation === value} onChange={() => setForm((current) => ({
                            ...current,
                            setup: { ...current.setup, serviceLocation: value, ...(value === 'client' ? { storeAddress: '' } : {}) },
                          }))} />
                          <span><strong>{title}</strong><small>{description}</small></span>
                        </label>
                      ))}
                    </div>
                    {form.setup.serviceLocation === 'office' && <label className="field"><span>Endereço do escritório ou consultório</span><textarea className="input" rows={2} value={form.setup.storeAddress} onChange={(event) => setSetup('storeAddress', event.target.value)} maxLength={500} placeholder="Rua, número, bairro e cidade" /><small>O agente informa somente este endereço, sem completar detalhes.</small></label>}
                  </fieldset>
                  <fieldset className="ai-schedule">
                    <legend>Pagamento do serviço</legend>
                    <label className="ai-checkbox"><input type="checkbox" checked={form.setup.paymentRequired} onChange={(event) => setForm((current) => ({
                      ...current,
                      setup: {
                        ...current.setup,
                        paymentRequired: event.target.checked,
                        ...(event.target.checked ? {} : { paymentAccountTag: '', pixForwardKey: '' }),
                      },
                    }))} /> Será solicitado pagamento pelo serviço</label>
                    <small>Quando desativado, os campos de pagamento não são exibidos nem usados pelo agente.</small>
                    {form.setup.paymentRequired && <>
                      {!data.infinitePayConnected || form.setup.paymentAccountTag
                        ? <label className="field"><span>InfiniteTag da conta (opcional)</span><input className="input" value={form.setup.paymentAccountTag} onChange={(event) => setSetup('paymentAccountTag', event.target.value)} maxLength={100} placeholder="Nome da tag da InfinitePay" /><small>{data.infinitePayConnected ? 'A InfinitePay da loja já está conectada.' : 'A conexão necessária para criar links é configurada em Entregas e frete.'}</small></label>
                        : <p className="ai-payment-connected"><Icon name="check" size={16} /> InfinitePay conectada à loja.</p>}
                      <label className="field"><span>Chave Pix para encaminhar (opcional)</span><input className="input" value={form.setup.pixForwardKey} onChange={(event) => setSetup('pixForwardKey', event.target.value)} maxLength={140} placeholder="Chave Pix da empresa" /><small>O agente só encaminha a chave quando uma função Pix estiver configurada. O pagamento precisa ser confirmado pela equipe ou pelo sistema.</small></label>
                    </>}
                  </fieldset>
                </>}
                <label className="field"><span>Número da ajuda humana</span><input className="input" type="tel" value={form.setup.humanPhone} onChange={(event) => setSetup('humanPhone', event.target.value)} required maxLength={20} placeholder="Ex.: (85) 99999-9999" /><small>{selectedChannels.whatsapp ? 'Recebe encaminhamentos pelo WhatsApp e, se ativado, os relatórios diários.' : 'Contato que o agente compartilhará com o cliente; selecione WhatsApp para receber avisos automáticos.'}</small></label>
                <fieldset className="ai-schedule">
                  <legend>{hasServiceOffering(form.setup) ? 'Funcionamento do serviço' : 'Horário de funcionamento da loja'}</legend>
                  {form.setup.businessType !== 'services' && <label className="ai-checkbox"><input type="checkbox" checked={form.setup.storeHours.enabled} onChange={(event) => setStoreHours('enabled', event.target.checked)} /> {hasServiceOffering(form.setup) ? 'Informar dias e horários do serviço' : 'Informar dias e horários em que a loja está aberta'}</label>}
                  {hasServiceOffering(form.setup) || form.setup.storeHours.enabled ? <>
                    <div className="ai-days">{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((label, day) => <button type="button" key={day} className={form.setup.storeHours.days.includes(day) ? 'is-on' : ''} aria-pressed={form.setup.storeHours.days.includes(day)} onClick={() => toggleStoreHourDay(day)}>{label}</button>)}</div>
                    <div className="form-row">
                      <label className="field"><span>{hasServiceOffering(form.setup) ? 'Abre às' : 'Loja abre às'}</span><input className="input" type="time" value={form.setup.storeHours.start} onChange={(event) => setStoreHours('start', event.target.value)} required /></label>
                      <label className="field"><span>{hasServiceOffering(form.setup) ? 'Fecha às' : 'Loja fecha às'}</span><input className="input" type="time" value={form.setup.storeHours.end} onChange={(event) => setStoreHours('end', event.target.value)} required /></label>
                    </div>
                    <small>{hasServiceOffering(form.setup) ? 'A agenda só oferece horários livres dentro deste período.' : 'O agente usa esses horários para orientar o cliente sobre quando a equipe responsável poderá entrar em contato.'}</small>
                  </> : <small>Se não informar os horários, o agente não prometerá quando a equipe estará disponível.</small>}
                  <label className="ai-checkbox"><input type="checkbox" checked={form.schedule.enabled} onChange={(event) => setSchedule('enabled', event.target.checked)} /> Limitar o atendimento automático a dias e horários</label>
                  {form.schedule.enabled ? <>
                    <div className="ai-days">{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((label, day) => <button type="button" key={day} className={form.schedule.days.includes(day) ? 'is-on' : ''} aria-pressed={form.schedule.days.includes(day)} onClick={() => toggleDay(day)}>{label}</button>)}</div>
                    <div className="form-row">
                      <label className="field"><span>Das</span><input className="input" type="time" value={form.schedule.start} onChange={(event) => setSchedule('start', event.target.value)} required /></label>
                      <label className="field"><span>Até</span><input className="input" type="time" value={form.schedule.end} onChange={(event) => setSchedule('end', event.target.value)} required /></label>
                    </div>
                    <small>Fora do horário, o agente não responde; as mensagens ficam salvas. Horários que cruzam meia-noite são aceitos.</small>
                  </> : <small>Sem limite: o agente funciona 24 horas, todos os dias.</small>}
                </fieldset>
              </div>}
              {step === 3 && <div className="ai-wizard-panel">
                <fieldset className="ai-schedule">
                  <legend>Relatório diário em PDF</legend>
                  <label className="ai-checkbox"><input type="checkbox" checked={form.setup.dailyReport.enabled} onChange={(event) => setDailyReport('enabled', event.target.checked)} /> Enviar relatório diário para o número da ajuda humana</label>
                  <small>
                    {form.setup.businessType === 'services'
                      ? 'O PDF traz resumos das conversas do dia, quantidade de conversas e agendamentos, com observações específicas dos serviços.'
                      : 'O PDF traz resumos das conversas do dia, quantidade de conversas e pedidos e quantos foram finalizados, com observações específicas das vendas.'}
                    {' '}A geração dos resumos com IA pode consumir créditos; sem saldo ou se a IA estiver indisponível, o relatório ainda será enviado com um resumo extraído do histórico. O envio usa o WhatsApp selecionado na etapa Canais.
                  </small>
                  {form.setup.dailyReport.enabled && <>
                    <span className="small">Dias em que o relatório será enviado (horário de Brasília)</span>
                    <div className="ai-days">{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((label, day) => <button type="button" key={day} className={form.setup.dailyReport.days.includes(day) ? 'is-on' : ''} aria-pressed={form.setup.dailyReport.days.includes(day)} onClick={() => toggleReportDay(day)}>{label}</button>)}</div>
                    <label className="field"><span>Horário de envio</span><input className="input" type="time" value={form.setup.dailyReport.time} onChange={(event) => setDailyReport('time', event.target.value)} required /><small>Selecione um horário para cada dia marcado.</small></label>
                  </>}
                </fieldset>
              </div>}
              {step === 4 && <div className="ai-wizard-panel">
                <div className={`field ai-prompt-field ${promptExpanded ? 'is-expanded' : ''}`}>
                  <span>Prompt profissional do agente</span>
                  <div className="ai-prompt-toolbar">
                    <small>O texto foi montado com os dados do formulário. Você pode editá-lo livremente.</small>
                    <button type="button" className="btn btn-ghost btn-sm" aria-expanded={promptExpanded} aria-controls="ai-agent-prompt" onClick={() => setPromptExpanded((current) => !current)}>{promptExpanded ? 'Reduzir campo' : 'Expandir campo'}</button>
                  </div>
                  <textarea id="ai-agent-prompt" className={`input ai-prompt ai-prompt-tall ${promptExpanded ? 'is-expanded' : ''}`} aria-label="Prompt profissional do agente" value={form.prompt} onChange={set('prompt')} minLength={20} maxLength={AI_AGENT_PROMPT_MAX_LENGTH} required />
                </div>
                <div className="ai-prompt-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setImprovePromptError(''); setImprovePromptOpen(true); }}><Icon name="sparkles" size={16} /> Melhorar prompt</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={resetPrompt}>Redefinir</button>
                  <small>“Redefinir” substitui o texto atual pelas instruções geradas com os campos preenchidos.</small>
                </div>
                {editing && <label className="ai-checkbox"><input type="checkbox" checked={form.active} onChange={(event) => setForm((current) => ({ ...current, active: event.target.checked }))} /> Agente ativo</label>}
              </div>}
              <div className="ai-editor-actions ai-wizard-actions">
                <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
                {step > 0 && <button type="button" className="btn btn-ghost" onClick={() => setStep((current) => Math.max(0, current - 1))} disabled={saving}>Voltar</button>}
                {step < 4
                  ? <button type="button" className="btn btn-primary" onClick={advanceStep}>Continuar <Icon name="right" size={16} /></button>
                  : <button type="button" className="btn btn-primary" onClick={saveAgent} disabled={saving}>{saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Criar agente'}</button>}
              </div>
            </>
          ) : form.mode === 'bot' ? <>
            <label className="field"><span>Nome do bot</span><input className="input" value={form.name} onChange={set('name')} required minLength={2} maxLength={80} /></label>
            <label className="field"><span>WhatsApp</span><select className="input" value={form.instanceId} onChange={set('instanceId')}><option value="">Selecione uma conexão</option>{data.instances.map((instance) => <option key={instance.id} value={instance.id}>{instance.displayName}</option>)}</select></label>
            <label className="field"><span>Instagram (Direct)</span><select className="input" value={form.instagramAccountId} onChange={(event) => setForm((current) => ({ ...current, instagramAccountId: event.target.value }))}><option value="">Nenhum</option>{data.instagramAccounts.map((account) => <option key={account.id} value={account.id}>@{account.username}</option>)}</select></label>
            <label className="field"><span>Resposta alternativa</span><textarea className="input" rows={2} value={form.setup.botFallback} onChange={(event) => setSetup('botFallback', event.target.value)} maxLength={1000} /></label>
            <fieldset className="ai-schedule"><legend>Etapas do bot</legend><small>Na primeira mensagem, o bot envia a mensagem da etapa inicial. Depois, o cliente pode responder com uma das palavras/números configurados.</small>{form.setup.botFlow.map((item) => <div className="ai-schedule" key={item.id}><label className="field"><span>Nome da etapa</span><input className="input" value={item.name} onChange={(event) => updateBotStep(item.id, { name: event.target.value })} /></label><label className="field"><span>Mensagem</span><textarea className="input" rows={2} value={item.message} onChange={(event) => updateBotStep(item.id, { message: event.target.value })} placeholder="Ex.: Olá, seja bem-vinda à {{loja}}! Veja nosso catálogo: {{link do catálogo}}" /></label>{item.choices.map((choice, index) => <div className="form-row" key={`${item.id}-${index}`}><input className="input" placeholder="Palavras/números" value={choice.keywords} onChange={(event) => updateBotChoice(item.id, index, { keywords: event.target.value })} /><select className="input" value={choice.nextStepId || ''} onChange={(event) => updateBotChoice(item.id, index, { nextStepId: event.target.value, response: event.target.value ? '' : choice.response })}><option value="">Enviar resposta final</option>{form.setup.botFlow.filter((step) => step.id !== item.id).map((step) => <option value={step.id} key={step.id}>Ir para: {step.name}</option>)}</select>{!choice.nextStepId && <input className="input" placeholder="Resposta final" value={choice.response} onChange={(event) => updateBotChoice(item.id, index, { response: event.target.value, nextStepId: '' })} />}<button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBotChoice(item.id, index)}>Remover</button></div>)}<div className="ai-editor-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={() => addBotChoice(item.id)}>Adicionar opção</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBotStep(item.id)} disabled={form.setup.botFlow.length <= 1}>Remover etapa</button></div></div>)}<button type="button" className="btn btn-ghost btn-sm" onClick={addBotStep}>Adicionar etapa</button><small>Variáveis: <code>{'{{loja}}'}</code>, <code>{'{{link do catálogo}}'}</code>, <code>{'{{horário de funcionamento}}'}</code>, <code>{'{{endereço de retirada}}'}</code>.</small></fieldset>
            <div className="ai-editor-actions"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={saving}>{saving ? 'Salvando...' : 'Salvar bot'}</button></div>
          </> : <>
            <label className="field"><span>Nome do agente</span><input className="input" value={form.name} onChange={set('name')} required minLength={2} maxLength={80} placeholder="Ex.: Campanha de verão" /></label>
            <label className="field"><span>Instância para envio</span>
              <select className="input" value={form.instanceId} onChange={set('instanceId')} required>
                <option value="">Selecione uma instância WhatsApp</option>
                {data.instances.map((instance) => <option key={instance.id} value={instance.id}>{instance.displayName} · {instance.provider === 'meta' ? 'API Meta' : 'QR Code'}</option>)}
              </select>
            </label>
            <fieldset className="ai-contact-select">
              <legend>Contatos da campanha <small>({selectedContacts.size}/{MAX_CAMPAIGN_CONTACTS.toLocaleString('pt-BR')} selecionados)</small></legend>
              <button type="button" className="btn btn-ghost btn-sm" onClick={toggleAllContacts} disabled={!allFolderContacts.length}>{allContactsSelected ? 'Desmarcar todos os contatos' : 'Selecionar todos os contatos das pastas'}</button>
              {!allFolderContacts.length && <p className="muted small">Nenhum contato disponível. Na aba Contatos, crie uma pasta e importe os contatos antes de selecioná-los aqui.</p>}
              <div className="ai-folder-picker">
                <select className="input" value={folder?.id || ''} onChange={(event) => setFolderId(event.target.value)} aria-label="Pasta de contatos">{contactFolders.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.contacts.length})</option>)}</select>
                <button type="button" className="btn btn-ghost btn-sm" onClick={toggleFolder} disabled={!folder?.contacts.length}>{folderAllSelected ? 'Desmarcar a pasta' : 'Selecionar a pasta toda'}</button>
              </div>
              <div className="ai-contact-options">
                {folder?.contacts.map((contact) => <label className="ai-contact-option" key={contact.id}><input type="checkbox" checked={selectedContacts.has(contact.phone)} onChange={() => toggleContact(contact.phone)} /><span><strong>{contact.name}</strong><small>{formatStoredPhone(contact.phone)}</small>{contact.labels?.length > 0 && <span className="ai-contact-labels">{contact.labels.map((label) => <small key={label}>{label}</small>)}</span>}</span></label>)}
                {!folder?.contacts.length && <p className="muted small">Esta pasta está vazia. Adicione números na aba Contatos ou digite um número abaixo.</p>}
              </div>
              <div className="ai-manual-number"><input className="input" value={manualNumber} onChange={(event) => setManualNumber(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addManual(); } }} placeholder="Adicionar número agora: (85) 99999-9999" inputMode="tel" aria-label="Adicionar número" /><button type="button" className="btn btn-ghost btn-sm" onClick={addManual}><Icon name="plus" size={16} /> Adicionar</button></div>
              {form.contactIds.length > 0 && <div className="ai-selected-chips" aria-label="Contatos selecionados">{form.contactIds.map((phone) => <span className="ai-chip" key={phone}>{namesByPhone.get(phone) || formatStoredPhone(phone)}<button type="button" onClick={() => toggleContact(phone)} aria-label={`Remover ${phone}`}><Icon name="x" size={12} /></button></span>)}</div>}
            </fieldset>
            <label className="field"><span>Prompt do agente</span>
              <select className="input" value="" onChange={(event) => usePrompt(event.target.value)} aria-label="Escolher um prompt salvo, de outro agente ou modelo"><option value="">Carregar um prompt salvo, de outro agente ou modelo pronto…</option>
                {['Meus prompts', 'Prompts dos agentes', 'Modelos prontos'].map((group) => { const items = promptOptions.filter((item) => item.group === group); return items.length ? <optgroup key={group} label={group}>{items.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}</optgroup> : null; })}
              </select>
              <textarea className="input ai-prompt ai-prompt-tall" value={form.prompt} onChange={set('prompt')} minLength={20} maxLength={AI_AGENT_PROMPT_MAX_LENGTH} required />
              <div className="ai-prompt-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setImprovePromptError(''); setImprovePromptOpen(true); }}><Icon name="sparkles" size={16} /> Melhorar prompt</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={resetPrompt}>Redefinir</button>
                <small>“Redefinir” restaura o modelo inicial deste tipo de agente.</small>
              </div>
            </label>
            <fieldset className="ai-schedule"><legend>Horário de funcionamento</legend><label className="ai-checkbox"><input type="checkbox" checked={form.schedule.enabled} onChange={(event) => setSchedule('enabled', event.target.checked)} /> Limitar o funcionamento a dias e horários</label>
              {form.schedule.enabled ? <><div className="ai-days">{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((label, day) => <button type="button" key={day} className={form.schedule.days.includes(day) ? 'is-on' : ''} aria-pressed={form.schedule.days.includes(day)} onClick={() => toggleDay(day)}>{label}</button>)}</div><div className="form-row"><label className="field"><span>Das</span><input className="input" type="time" value={form.schedule.start} onChange={(event) => setSchedule('start', event.target.value)} required /></label><label className="field"><span>Até</span><input className="input" type="time" value={form.schedule.end} onChange={(event) => setSchedule('end', event.target.value)} required /></label></div></> : <small>Sem limite: o agente funciona 24 horas, todos os dias.</small>}
            </fieldset>
            {editing && <label className="ai-checkbox"><input type="checkbox" checked={form.active} onChange={(event) => setForm((current) => ({ ...current, active: event.target.checked }))} /> Agente ativo</label>}
            <div className="ai-editor-actions"><button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button><button className="btn btn-primary" disabled={saving}>{saving ? 'Salvando...' : 'Salvar alterações'}</button></div>
          </>}
        </form>
      </section>
      {improvePromptOpen && createPortal(
        <div className="ai-prompt-improve-overlay" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !improvingPrompt) setImprovePromptOpen(false);
        }}>
          <section className="ai-prompt-improve-modal" role="dialog" aria-modal="true" aria-labelledby="ai-prompt-improve-title">
            <header><h2 id="ai-prompt-improve-title">Melhorar prompt</h2><button type="button" className="icon-btn" onClick={() => setImprovePromptOpen(false)} disabled={improvingPrompt} aria-label="Fechar"><Icon name="x" /></button></header>
            <p className="muted small">A IA vai considerar o prompt atual e o que você pedir. O texto só será aplicado ao agente depois que você salvar as alterações.</p>
            <label className="field"><span>O que precisa ser melhorado?</span>
              <textarea className="input" rows={6} value={improvePromptRequest} onChange={(event) => setImprovePromptRequest(event.target.value)} maxLength={2000} autoFocus placeholder="Ex.: deixar o agente mais objetivo ao explicar o serviço e conduzir o cliente até a confirmação do horário." />
              <small>{improvePromptRequest.length}/2.000 caracteres. Esta ação usa créditos da Dm Soluções conforme o uso da IA.</small>
            </label>
            {improvePromptError && <div className="ai-editor-error" role="alert" aria-live="assertive">{improvePromptError}</div>}
            <footer>
              <button type="button" className="btn btn-ghost" onClick={() => setImprovePromptOpen(false)} disabled={improvingPrompt}>Cancelar</button>
              <button type="button" className="btn btn-primary" onClick={improvePrompt} disabled={improvingPrompt || improvePromptRequest.trim().length < 5}>{improvingPrompt ? 'Melhorando...' : 'Melhorar com créditos'}</button>
            </footer>
          </section>
        </div>,
        document.body,
      )}
    </div>
  );
}

function mergeConversationMessages(current, incoming) {
  const messages = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) messages.set(message.id, message);
  return [...messages.values()].sort((a, b) => a.createdAt - b.createdAt || a.id - b.id);
}

function ChatPanel({ conversation, onClose, onChanged }) {
  const toast = useToast();
  const [messages, setMessages] = useState([]);
  const [hasOlderMessages, setHasOlderMessages] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [text, setText] = useState('');
  const [note, setNote] = useState(conversation?.note || '');
  const [noteDirty, setNoteDirty] = useState(false);
  const [labelsText, setLabelsText] = useState((conversation?.labels || []).join(', '));
  const [sending, setSending] = useState(false);
  const messagesScroller = useRef(null);
  const keepScrollDistance = useRef(null);
  const stickToBottom = useRef(true);
  const orphan = conversation?.agentDeleted;
  const interrupted = conversation?.status === 'interrupted';
  const labelsKey = (conversation?.labels || []).join('\u0000');
  useEffect(() => {
    setNote(conversation?.note || '');
    setNoteDirty(false);
  }, [conversation?.id]);
  useEffect(() => {
    if (!noteDirty) setNote(conversation?.note || '');
  }, [conversation?.note, noteDirty]);
  useEffect(() => {
    setLabelsText(labelsKey.replaceAll('\u0000', ', '));
  }, [conversation?.id, labelsKey]);
  async function control(action) {
    try {
      if (action === 'delete') {
        if (!window.confirm('Apagar esta conversa e todas as mensagens? Isso não pode ser desfeito.')) return;
        await api.del(`/ai/conversations/${conversation.id}`);
        onClose();
      } else await api.post(`/ai/conversations/${conversation.id}/${action}`);
      await onChanged();
    } catch (error) { toast(error.message, 'error'); }
  }
  const load = useCallback(async (before = null) => {
    if (!conversation) return;
    try {
      const query = before ? `?before=${encodeURIComponent(before)}` : '';
      const result = await api.get(`/ai/conversations/${conversation.id}/messages${query}`);
      setMessages((current) => mergeConversationMessages(current, result.messages));
      if (before) setHasOlderMessages(result.hasOlder);
      else setHasOlderMessages((current) => current === null ? result.hasOlder : current);
      return true;
    } catch (error) {
      toast(error.message, 'error');
      return false;
    }
  }, [conversation?.id, toast]);
  useEffect(() => {
    setMessages([]);
    setHasOlderMessages(null);
    stickToBottom.current = true;
    load();
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    const box = messagesScroller.current;
    if (!box) return;
    if (keepScrollDistance.current !== null) {
      box.scrollTop = box.scrollHeight - keepScrollDistance.current;
      keepScrollDistance.current = null;
    } else if (stickToBottom.current) {
      box.scrollTop = box.scrollHeight;
    }
  }, [messages]);
  function onMessagesScroll() {
    const box = messagesScroller.current;
    if (box) stickToBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  }
  async function loadOlderMessages() {
    const first = messages[0];
    if (!first || loadingOlder) return;
    const box = messagesScroller.current;
    keepScrollDistance.current = box ? box.scrollHeight - box.scrollTop : null;
    setLoadingOlder(true);
    if (!await load(first.id)) keepScrollDistance.current = null;
    setLoadingOlder(false);
  }
  async function send(event) {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    setSending(true);
    try {
      await api.post(`/ai/conversations/${conversation.id}/send`, { text: value });
      setText('');
      stickToBottom.current = true;
      await load();
      await onChanged();
    } catch (error) { toast(error.message, 'error'); }
    finally { setSending(false); }
  }
  async function saveNote() {
    try {
      await api.put(`/ai/conversations/${conversation.id}/note`, { note });
      setNoteDirty(false);
      toast('Anotação salva.');
      await onChanged();
    } catch (error) { toast(error.message, 'error'); }
  }
  async function saveLabels() {
    try {
      const labels = labelsText.split(',').map((label) => label.trim()).filter(Boolean);
      const result = await api.put(`/ai/conversations/${conversation.id}/labels`, { labels });
      setLabelsText(result.labels.join(', '));
      toast('Etiquetas atualizadas.');
      await onChanged();
    } catch (error) { toast(error.message, 'error'); }
  }
  if (!conversation) return <div className="ai-chat-empty"><Icon name="chat" size={28} /><p>Selecione uma conversa para visualizar as mensagens em tempo real.</p></div>;
  const roleLabel = { user: 'Cliente', human: 'Atendente', error: 'Aviso', action: 'Função' };
  const contactLabel = conversation.channel?.startsWith('instagram_')
    ? conversation.name || 'Contato do Instagram'
    : conversation.name || formatStoredPhone(conversation.phone);
  const channelLabel = conversation.channel === 'instagram_direct' ? 'Instagram · Direct' : conversation.channel === 'instagram_comment' ? 'Instagram · Comentário' : 'WhatsApp';
  return (
    <section className="ai-chat">
      <header className="ai-chat-head">
        <button type="button" className="icon-btn ai-chat-back" onClick={onClose} aria-label="Voltar às conversas"><Icon name="left" /></button>
        <div className="ai-chat-title"><strong>{contactLabel}</strong><small>{channelLabel} · {conversation.agentName}{orphan ? ' (agente excluído)' : ''}</small></div>
        <div className="btn-group ai-chat-tools">
          {!orphan && (interrupted
            ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => control('resume')} aria-label="Retomar agente" title="Retomar agente"><Icon name="play" size={15} /><span>Retomar agente</span></button>
            : <button type="button" className="btn btn-ghost btn-sm" onClick={() => control('interrupt')} aria-label="Interromper agente" title="Interromper agente"><Icon name="pause" size={15} /><span>Interromper agente</span></button>)}
          <button type="button" className="btn btn-ghost btn-sm icon-btn-danger" onClick={() => control('delete')} aria-label="Apagar conversa" title="Apagar conversa"><Icon name="trash" size={16} /><span>Apagar</span></button>
        </div>
      </header>
      {interrupted && <div className="ai-interrupted-note">Conversa interrompida: o agente não responde automaticamente até ser retomado.</div>}
      <details className="ai-chat-context" key={conversation.id}>
        <summary className="ai-chat-context-summary">
          <span><Icon name="tag" size={16} /> Etiquetas e anotações</span>
          <small>Toque para organizar esta conversa</small>
        </summary>
        <div className="ai-chat-context-fields">
          <label className="field"><span>Etiquetas <small>(separe por vírgula)</small></span><input className="input" value={labelsText} onChange={(event) => setLabelsText(event.target.value)} maxLength={1200} disabled={orphan} placeholder="VIP, retorno, aguardando pagamento" /></label>
          {!orphan && <button type="button" className="btn btn-ghost btn-sm" onClick={saveLabels}>Salvar etiquetas</button>}
          <label className="field"><span>Bloco de anotações interno</span><textarea className="input" rows={3} value={note} onChange={(event) => { setNote(event.target.value); setNoteDirty(true); }} maxLength={20000} disabled={orphan} placeholder="Anote informações importantes desta conversa..." /></label>
          {!orphan && <button type="button" className="btn btn-ghost btn-sm" onClick={saveNote}>Salvar anotação</button>}
        </div>
      </details>
      <div className="ai-chat-messages" ref={messagesScroller} onScroll={onMessagesScroll}>
        {hasOlderMessages && <button type="button" className="btn btn-ghost btn-sm ai-chat-load-older" onClick={loadOlderMessages} disabled={loadingOlder}>
          {loadingOlder ? 'Carregando...' : 'Carregar mensagens anteriores'}
        </button>}
        {messages.map((message) => (
          <article key={message.id} className={`ai-bubble ${message.role === 'user' ? 'is-inbound' : message.role === 'human' ? 'is-human' : message.role === 'error' ? 'is-error' : message.role === 'action' ? 'is-action' : 'is-ai'}`}>
            <p>{message.content}</p><small>{roleLabel[message.role] || 'Dm Soluções'} · {fmtDate(message.createdAt)}</small>
          </article>
        ))}
        {!messages.length && <p className="muted">Ainda não há mensagens nesta conversa.</p>}
      </div>
      {orphan ? <p className="ai-interrupted-note">O agente desta conversa foi excluído. O histórico foi mantido apenas para consulta.</p> : (
        <form className="ai-chat-send" onSubmit={send}>
          <input className="input" value={text} onChange={(event) => setText(event.target.value)} maxLength={6000} placeholder="Responder manualmente (interrompe o agente)..." aria-label="Mensagem" />
          <button className="btn btn-primary" disabled={sending || !text.trim()}><Icon name="send" size={17} /> Enviar</button>
        </form>
      )}
    </section>
  );
}

export default function AiService() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const returnQuery = searchParams.toString();
  const [data, setData] = useState(null);
  const [credits, setCredits] = useState(null);
  const [creditHistoryPage, setCreditHistoryPage] = useState(1);
  const [marketingCampaigns, setMarketingCampaigns] = useState([]);
  const [noAiMarketingCampaigns, setNoAiMarketingCampaigns] = useState([]);
  const [marketingCampaignSaving, setMarketingCampaignSaving] = useState(null);
  const [noAiMarketingSaving, setNoAiMarketingSaving] = useState(null);
  const [creditError, setCreditError] = useState('');
  const [topUpAmount, setTopUpAmount] = useState(1000);
  const [topUpBusy, setTopUpBusy] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('agentes');
  const [editor, setEditor] = useState(null);
  const [selectedConversation, setSelectedConversation] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [conversationOrder, setConversationOrder] = useState('recent');
  const [conversationChannel, setConversationChannel] = useState('');
  const [conversationSearch, setConversationSearch] = useState('');
  const [campaignAgent, setCampaignAgent] = useState(null);
  const [testing, setTesting] = useState(null);
  const [agentStateSaving, setAgentStateSaving] = useState(null);
  const [actionsAgent, setActionsAgent] = useState(null);
  const [noAiMarketingOpen, setNoAiMarketingOpen] = useState(false);
  const [noAiMarketingSelection, setNoAiMarketingSelection] = useState(null);
  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [instagramOpen, setInstagramOpen] = useState(false);
  const [instagramBusy, setInstagramBusy] = useState(false);
  const [instagramDisconnecting, setInstagramDisconnecting] = useState(null);
  const [instagramConnectedNotice, setInstagramConnectedNotice] = useState(false);
  const confirmedReturn = useRef('');

  const load = useCallback(async () => {
    try {
      const result = await api.get('/ai');
      setData(result);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);
  const loadCredits = useCallback(async () => {
    try {
      setCredits(await api.get('/ai/credits'));
      setCreditError('');
    } catch (err) {
      setCreditError(err.message);
    }
  }, []);
  const loadMarketingCampaigns = useCallback(async () => {
    try {
      const result = await api.get('/ai/campaigns?active=1');
      setMarketingCampaigns(result.campaigns || []);
    } catch (err) {
      setError(err.message);
    }
  }, []);
  const loadNoAiMarketingCampaigns = useCallback(async () => {
    try {
      const result = await api.get('/ai/marketing-campaigns?active=1');
      setNoAiMarketingCampaigns(result.campaigns || []);
    } catch (err) {
      setError(err.message);
    }
  }, []);
  const loadConversations = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (conversationOrder === 'oldest') params.set('order', conversationOrder);
      const query = params.toString();
      const result = await api.get(`/ai/conversations${query ? `?${query}` : ''}`);
      setConversations(result.conversations);
      if (selectedConversation) {
        const fresh = result.conversations.find((item) => item.id === selectedConversation.id);
        if (fresh) setSelectedConversation(fresh);
      }
    } catch (err) { setError(err.message); }
  }, [conversationOrder, selectedConversation?.id]);

  useEffect(() => { load(); loadCredits(); }, [load, loadCredits]);
  useEffect(() => {
    const agendaAgentId = searchParams.get('agendaAgent');
    if (!data || !agendaAgentId) return;
    const agent = data.agents.find((item) => String(item.id) === agendaAgentId);
    if (agent) setActionsAgent(agent);
    else toast('Não foi possível localizar esse agente na loja selecionada.', 'error');
    const params = new URLSearchParams(searchParams);
    params.delete('agendaAgent');
    setSearchParams(params, { replace: true });
  }, [data, searchParams, setSearchParams, toast]);
  useEffect(() => {
    const params = new URLSearchParams(returnQuery);
    const orderNsu = params.get('order_nsu') || params.get('credit_order_nsu');
    const transactionNsu = params.get('transaction_nsu');
    const slug = params.get('slug');
    if (!orderNsu || !transactionNsu || !slug || confirmedReturn.current === orderNsu) return;
    confirmedReturn.current = orderNsu;
    api.post('/ai/credits/confirm', {
      order_nsu: orderNsu,
      transaction_nsu: transactionNsu,
      slug,
      receipt_url: params.get('receipt_url'),
    }).then((result) => {
      setCredits(result.credits);
      setCreditError('');
      toast('Pagamento confirmado. Seus créditos já estão disponíveis.');
      params.delete('order_nsu');
      params.delete('credit_order_nsu');
      params.delete('transaction_nsu');
      params.delete('slug');
      params.delete('receipt_url');
      setSearchParams(params, { replace: true });
    }).catch((err) => {
      confirmedReturn.current = '';
      toast(err.message, 'error');
    });
  }, [returnQuery, setSearchParams, toast]);
  useEffect(() => {
    const params = new URLSearchParams(returnQuery);
    const status = params.get('instagram_status');
    if (!status) return;
    const notice = instagramOAuthNotice(status, params.get('instagram_error'));
    toast(notice.message, notice.type);
    params.delete('instagram_status');
    params.delete('instagram_error');
    setSearchParams(params, { replace: true });
    if (status === 'connected') {
      setInstagramConnectedNotice(true);
      setInstagramOpen(true);
      load();
    }
  }, [returnQuery, setSearchParams, toast, load]);
  useEffect(() => {
    if (tab !== 'conversas') return undefined;
    loadConversations();
    const timer = setInterval(loadConversations, 5000);
    return () => clearInterval(timer);
  }, [tab, loadConversations]);
  useEffect(() => {
    if (tab !== 'agentes') return undefined;
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [tab, load]);
  useEffect(() => {
    if (tab !== 'contatos') return undefined;
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [tab, load]);
  useEffect(() => {
    if (tab !== 'agentes' || !data?.agents.some((agent) => agent.mode === 'marketing')) return undefined;
    loadMarketingCampaigns();
    const timer = setInterval(loadMarketingCampaigns, 5000);
    return () => clearInterval(timer);
  }, [tab, data?.agents, loadMarketingCampaigns]);

  useEffect(() => {
    if (tab !== 'agentes') return undefined;
    loadNoAiMarketingCampaigns();
    const timer = setInterval(loadNoAiMarketingCampaigns, 5000);
    return () => clearInterval(timer);
  }, [tab, loadNoAiMarketingCampaigns]);

  async function controlMarketingCampaign(campaign, action) {
    setMarketingCampaignSaving(campaign.id);
    try {
      await api.post(`/ai/campaigns/${campaign.id}/${action}`);
      await loadMarketingCampaigns();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setMarketingCampaignSaving(null);
    }
  }

  function openNoAiMarketing(campaign = null, edit = false) {
    setNoAiMarketingSelection(campaign ? { id: campaign.id, edit } : { createNew: true });
    setNoAiMarketingOpen(true);
  }

  async function controlNoAiMarketingCampaign(campaign, action) {
    setNoAiMarketingSaving(campaign.id);
    try {
      await api.post(`/ai/marketing-campaigns/${campaign.id}/${action}`);
      await loadNoAiMarketingCampaigns();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setNoAiMarketingSaving(null);
    }
  }

  async function removeNoAiMarketingCampaign(campaign) {
    if (!window.confirm(`Excluir a campanha "${campaign.name}"? Se estiver ativa, os próximos envios serão cancelados. Uma mensagem já em envio pode ser concluída. Os contatos da pasta não serão excluídos.`)) return;
    setNoAiMarketingSaving(campaign.id);
    try {
      await api.del(`/ai/marketing-campaigns/${campaign.id}`);
      toast('Campanha excluída.');
      await loadNoAiMarketingCampaigns();
    } catch (err) {
      toast(err.message, 'error');
      await loadNoAiMarketingCampaigns();
    } finally {
      setNoAiMarketingSaving(null);
    }
  }

  function openAgentEditor(initial = {}) {
    if (!initial.id) {
      if (!credits) {
        setTab('creditos');
        toast(creditError ? 'Não foi possível verificar seus créditos. Tente novamente antes de criar um agente.' : 'Verifique seu saldo de créditos antes de criar um agente.', 'error');
        return;
      }
      if (!credits.unlimited && Number(credits.balanceMicros) <= 0) {
        setTab('creditos');
        toast('Faça uma recarga para criar um agente de atendimento.', 'error');
        return;
      }
    }
    setEditor(initial);
  }

  async function refreshUsage() {
    try {
      await api.get('/ai/usage');
      await load();
      await loadCredits();
      toast('Uso atualizado.');
    } catch (err) { toast(err.message, 'error'); }
  }
  async function rechargeCredits() {
    setTopUpBusy(true);
    try {
      const { url } = await api.post('/ai/credits/checkout', { requestedUsdCents: topUpAmount });
      window.location.assign(url);
    } catch (err) {
      toast(err.message, 'error');
      setTopUpBusy(false);
    }
  }
  async function connectInstagram() {
    setInstagramConnectedNotice(false);
    setInstagramBusy(true);
    try {
      const { url } = await api.post('/ai/instagram/connect');
      window.location.assign(url);
    } catch (err) {
      toast(err.message, 'error');
      setInstagramBusy(false);
    }
  }
  async function disconnectInstagram(account) {
    if (!window.confirm(`Desconectar a conta @${account.username}? Os agentes vinculados deixarão de responder pelo Instagram.`)) return;
    setInstagramDisconnecting(account.id);
    try {
      await api.del(`/ai/instagram/${account.id}`);
      toast('Conta do Instagram desconectada.');
      await load();
    } catch (err) { toast(err.message, 'error'); }
    finally { setInstagramDisconnecting(null); }
  }
  async function testAgent(agent) {
    setTesting(agent.id);
    try {
      const result = await api.post(`/ai/agents/${agent.id}/test`);
      toast(result.message);
      await load();
      await loadCredits();
    } catch (err) { toast(err.message, 'error'); }
    finally { setTesting(null); }
  }
  async function removeAgent(agent) {
    if (!window.confirm(`Excluir o agente "${agent.name}"? As conversas dele continuam na aba Conversas e podem ser apagadas por lá.`)) return;
    try {
      await api.del(`/ai/agents/${agent.id}`);
      toast('Agente excluído.');
      await load();
      if (selectedConversation?.agentId === agent.id) setSelectedConversation(null);
    } catch (err) { toast(err.message, 'error'); }
  }
  async function toggleAgentActive(agent) {
    setAgentStateSaving(agent.id);
    try {
      await api.put(`/ai/agents/${agent.id}`, { active: !agent.active });
      toast(agent.active ? 'Agente pausado.' : 'Agente ativado.');
      await load();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setAgentStateSaving(null);
    }
  }
  const selectedInstance = (instanceId) => data?.instances.find((instance) => instance.id === instanceId);
  const orderedConversations = [...conversations].sort((a, b) => {
    const direction = conversationOrder === 'oldest' ? 1 : -1;
    const activityA = a.lastMessage?.createdAt ?? a.updatedAt;
    const activityB = b.lastMessage?.createdAt ?? b.updatedAt;
    return direction * (activityA - activityB) || direction * (a.id - b.id);
  });
  const searchTerm = conversationSearch.trim().toLocaleLowerCase('pt-BR');
  const searchDigits = conversationSearch.replace(/\D/g, '');
  const filteredConversations = orderedConversations.filter((conversation) => {
    const isInstagram = conversation.channel?.startsWith('instagram_');
    if (conversationChannel === 'instagram' && !isInstagram) return false;
    if (conversationChannel === 'whatsapp' && isInstagram) return false;
    if (!searchTerm) return true;
    const searchable = [
      conversation.name,
      conversation.phone,
      formatStoredPhone(conversation.phone),
      conversation.agentName,
      conversation.lastMessage?.content,
      ...(conversation.labels || []),
    ].join(' ').toLocaleLowerCase('pt-BR');
    return searchable.includes(searchTerm)
      || (searchDigits.length >= 4 && String(conversation.phone || '').replace(/\D/g, '').includes(searchDigits));
  });
  const creditBalance = Number(credits?.balanceMicros) || 0;
  const creditSpent = Number(credits?.monthlySpentMicros) || 0;
  const creditSpentPercent = creditBalance + creditSpent > 0
    ? Math.min(100, Math.round((creditSpent / (creditBalance + creditSpent)) * 100))
    : 0;
  const creditHistoryPageSize = 6;
  const creditHistory = credits?.transactions || [];
  const creditHistoryPageCount = Math.max(1, Math.ceil(creditHistory.length / creditHistoryPageSize));
  const visibleCreditHistory = creditHistory.slice(
    (creditHistoryPage - 1) * creditHistoryPageSize,
    creditHistoryPage * creditHistoryPageSize,
  );
  const totalAgentCreditMicros = useMemo(
    () => (data?.agents || []).reduce((total, agent) => total + (Number(agent.usage.creditMicros) || 0), 0),
    [data?.agents],
  );

  useEffect(() => { setCreditHistoryPage(1); }, [credits?.transactions]);

  return (
    <>
      <StoreBar />
      <header className="page-head head-row ai-page-head">
        <div><h1>Atendimento com IA</h1><HelpNote topic="ia" compact /></div>
        {tab === 'agentes' && <div className="btn-group">
          {credits && <button type="button" className="btn btn-ghost ai-credit-shortcut" onClick={() => setTab('creditos')}
            aria-label={credits.unlimited ? 'Abrir consumo de créditos da Dm Soluções' : `Saldo ${formatCredits(credits.balanceMicros)}; consumido neste mês ${formatCredits(credits.monthlySpentMicros)}. Abrir recarga`}
            title={credits.unlimited ? 'Abrir consumo de créditos da Dm Soluções' : `Consumido neste mês: ${formatCredits(credits.monthlySpentMicros)}`}>
            <span className="ai-credit-ring" style={{ '--ai-credit-spent': `${credits.unlimited ? 0 : creditSpentPercent}%` }} aria-hidden="true" />
            <span><strong>{credits.unlimited ? 'Sem limite' : formatCredits(credits.balanceMicros)}</strong><small>{credits.unlimited ? 'Ver consumo' : 'Recarregar'}</small></span>
          </button>}
          <button type="button" className="btn btn-ghost" onClick={() => setWhatsappOpen(true)}><Icon name="chat" size={17} /> WhatsApp</button>
          <button type="button" className="btn btn-ghost" onClick={() => setInstagramOpen(true)}><FaInstagram size={17} /> Instagram</button>
          {tab === 'agentes' && (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => openNoAiMarketing()}><Icon name="send" size={17} /> Marketing sem IA</button>
              <button type="button" className="btn btn-primary" onClick={() => openAgentEditor({})}><Icon name="plus" size={18} />{credits && !credits.unlimited && Number(credits.balanceMicros) <= 0 ? ' Recarregar para criar' : ' Criar agente'}</button>
            </>
          )}
        </div>}
      </header>
      <div className="ai-tabs" role="tablist" aria-label="Seções do atendimento com IA">
        {[['agentes', 'Agentes'], ['conversas', 'Conversas'], ['contatos', 'Contatos'], ['creditos', 'Créditos Dm Soluções']].map(([key, label]) => (
          <button type="button" role="tab" aria-label={label} aria-selected={tab === key} className={tab === key ? 'is-active' : ''} key={key} onClick={() => setTab(key)}>
            {key === 'creditos' ? <><span className="ai-tab-credit-full">{label}</span><span className="ai-tab-credit-short">Créditos</span></> : label}
          </button>
        ))}
      </div>
      {error && <div className="alert alert-error" role="alert">{error} <button type="button" className="link-btn" onClick={load}>Tentar novamente</button></div>}
      {!data && !error && tab === 'agentes' && <div className="ai-loading"><span className="lamp lamp-lg is-pending" /> Carregando agentes...</div>}
      {data && tab === 'agentes' && (
        <div className="ai-content">
          {!data.agents.length && !noAiMarketingCampaigns.length ? (
            <div className="ai-empty"><Icon name="sparkles" size={28} /><h2>Crie seu primeiro agente</h2><p className="muted">Conecte o WhatsApp ou uma conta profissional do Instagram e configure o atendimento da Dm Soluções.</p><button className="btn btn-primary" onClick={() => openAgentEditor({})}>{credits && !credits.unlimited && Number(credits.balanceMicros) <= 0 ? 'Recarregar para criar' : 'Criar agente'}</button></div>
          ) : (
            <>
            <div className="ai-agent-grid">
              {noAiMarketingCampaigns.map((campaign) => {
                const status = campaign.status === 'running'
                  ? { label: 'Ativa', className: 'is-on' }
                  : campaign.status === 'scheduled'
                    ? { label: 'Agendada', className: 'is-pending' }
                    : campaign.status === 'paused'
                      ? { label: 'Pausada', className: 'is-paused' }
                      : { label: 'Na fila', className: 'is-paused' };
                const canControl = ['running', 'scheduled', 'paused'].includes(campaign.status);
                return (
                  <article className="ai-agent-card noai-agent-card" key={`noai-${campaign.id}`}>
                    <div className="ai-agent-top"><div><span className="ai-mode marketing">Marketing sem IA</span><h2>{campaign.name}</h2></div><span className={`ai-agent-state ${status.className}`}>{status.label}</span></div>
                    <section className="ai-marketing-campaign-progress" aria-label={`Andamento da campanha ${campaign.name}`}>
                      <div><strong>{campaign.batchCount > 1 ? `Lote ${campaign.batchIndex} de ${campaign.batchCount}` : 'Campanha WhatsApp'}</strong><span>{campaign.sent} de {campaign.total} enviados</span></div>
                      <progress max={Math.max(campaign.total, 1)} value={campaign.sent} aria-label={`${campaign.sent} de ${campaign.total} contatos enviados`} />
                      {campaign.status === 'queued'
                        ? <small>Aguardando o lote anterior terminar.</small>
                        : campaign.status === 'paused'
                          ? <small>{campaign.pending} destinatário(s) aguardando · campanha pausada; previsão será recalculada ao retomar.</small>
                          : <small>{campaign.pending} destinatário(s) aguardando · término previsto: {campaign.estimatedEndAt ? fmtDate(campaign.estimatedEndAt) : 'calculando'}</small>}
                      {campaign.lastError && <small className="form-error">{campaign.lastError}</small>}
                    </section>
                    <div className="ai-agent-actions">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => openNoAiMarketing(campaign)}><Icon name="eye" size={16} /> Visualizar</button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => openNoAiMarketing(campaign, true)} disabled={!['queued', 'running', 'scheduled', 'paused'].includes(campaign.status)}><Icon name="edit" size={16} /> Editar</button>
                      {canControl && <button type="button" className="btn btn-ghost btn-sm" onClick={() => controlNoAiMarketingCampaign(campaign, campaign.status === 'paused' ? 'resume' : 'pause')} disabled={noAiMarketingSaving === campaign.id || campaign.status === 'queued'}>
                        {noAiMarketingSaving === campaign.id ? 'Atualizando...' : campaign.status === 'paused' ? 'Retomar' : campaign.status === 'queued' ? 'Na fila' : 'Pausar'}
                      </button>}
                      <button type="button" className="btn btn-ghost btn-sm icon-btn-danger" onClick={() => removeNoAiMarketingCampaign(campaign)} disabled={noAiMarketingSaving === campaign.id} aria-label={`Excluir campanha ${campaign.name}`}>
                        <Icon name="trash" size={16} /> {noAiMarketingSaving === campaign.id ? 'Excluindo...' : 'Excluir'}
                      </button>
                    </div>
                  </article>
                );
              })}
              {data.agents.map((agent) => {
                const whatsappInstance = selectedInstance(agent.instanceId);
                const instagramAccount = data.instagramAccounts.find((account) => account.id === agent.instagramAccountId);
                const marketingCampaign = marketingCampaigns.find((campaign) => campaign.agentId === agent.id);
                const channels = [
                  ...(agent.instanceId ? [{
                    key: 'whatsapp',
                    label: 'WhatsApp',
                    connectionState: whatsappInstance?.connectionState || 'missing',
                    detail: whatsappInstance?.displayName || 'WhatsApp',
                    icon: <FaWhatsapp />,
                  }] : []),
                  ...(agent.instagramAccountId ? [{
                    key: 'instagram',
                    label: 'Instagram',
                    connectionState: instagramAccount?.connectionState || 'missing',
                    detail: instagramAccount ? `@${instagramAccount.username} · ${[agent.respondInstagramDirect ? 'Direct' : '', agent.respondInstagramComments ? 'comentários' : ''].filter(Boolean).join(' + ')}` : 'Instagram',
                    icon: <FaInstagram />,
                  }] : []),
                ];
                const allChannelsConnected = channels.length > 0 && channels.every((channel) => channel.connectionState === 'open');
                const cardStatus = !agent.active
                  ? { label: 'Pausado', className: 'is-paused' }
                  : allChannelsConnected
                    ? { label: 'Ativo', className: 'is-on' }
                    : channels.some((channel) => channel.connectionState === 'connecting')
                      ? { label: 'Conectando', className: 'is-pending' }
                      : { label: 'Sem conexão', className: 'is-disconnected' };
                const consumedMicros = Number(agent.usage.creditMicros);
                return (
                  <article className="ai-agent-card" key={agent.id}>
                    <div className="ai-agent-top"><div><span className={`ai-mode ${agent.mode}`}>{agent.mode === 'marketing' ? 'Marketing' : 'Atendimento'}</span><h2>{agent.name}</h2></div><span className={`ai-agent-state ${cardStatus.className}`}>{cardStatus.label}</span></div>
                    <div className="ai-agent-channels">
                      {channels.map((channel) => {
                        const connected = channel.connectionState === 'open';
                        const channelClass = !connected
                          ? channel.connectionState === 'connecting' ? 'is-pending' : 'is-disconnected'
                          : agent.active ? 'is-connected' : 'is-paused';
                        const stateLabel = channel.connectionState === 'open'
                          ? agent.active ? 'Conectado' : 'Pausado'
                          : channel.connectionState === 'connecting' ? 'Conectando'
                            : channel.connectionState === 'unknown' ? 'Status indisponível'
                              : 'Sem conexão';
                        return <span key={channel.key} className={`ai-agent-channel ${channelClass}`} title={`${channel.label}: ${stateLabel}`} aria-label={`${channel.label}: ${stateLabel}`}>{channel.icon}</span>;
                      })}
                      <p className="ai-agent-instance">{channels.map((channel) => channel.detail).join(' · ') || 'Sem canal vinculado'}</p>
                    </div>
                    {agent.schedule?.enabled && <p className={`small ai-schedule-badge ${agent.withinSchedule ? 'is-on' : ''}`}>{agent.withinSchedule ? 'Dentro do horário' : 'Fora do horário'} · {agent.schedule.start}–{agent.schedule.end}</p>}
                    <div className="ai-usage-meter">
                      <div><span>Créditos consumidos neste mês</span><strong>{agent.usage.creditMicros === null ? 'Indisponível' : `${formatCredits(agent.usage.creditMicros)} / ${formatCredits(totalAgentCreditMicros)}`}</strong></div>
                      <progress max={Math.max(totalAgentCreditMicros, 1)} value={Number.isFinite(consumedMicros) ? consumedMicros : 0} aria-label={`Consumo de créditos do agente ${agent.name}`} />
                      <small className="ai-usage-balance">Saldo da loja: {credits?.unlimited ? 'sem limite' : credits ? formatCredits(credits.balanceMicros) : 'indisponível'}</small>
                    </div>
                    {agent.mode === 'marketing' && marketingCampaign && <section className="ai-marketing-campaign-progress" aria-label={`Andamento da campanha de ${agent.name}`}>
                      <div><strong>Campanha {marketingCampaign.status === 'paused' ? 'pausada' : marketingCampaign.status === 'scheduled' ? 'agendada' : 'em andamento'}</strong><span>{marketingCampaign.sent} de {marketingCampaign.total} enviados</span></div>
                      <progress max={Math.max(marketingCampaign.total, 1)} value={marketingCampaign.sent} aria-label={`${marketingCampaign.sent} de ${marketingCampaign.total} contatos enviados`} />
                      <small>Término previsto: {marketingCampaign.endAt ? fmtDate(marketingCampaign.endAt) : 'calculando'}</small>
                      {marketingCampaign.lastError && <small className="form-error">{marketingCampaign.lastError}</small>}
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => controlMarketingCampaign(marketingCampaign, marketingCampaign.status === 'paused' ? 'resume' : 'pause')} disabled={marketingCampaignSaving === marketingCampaign.id}>
                        {marketingCampaignSaving === marketingCampaign.id ? 'Atualizando...' : marketingCampaign.status === 'paused' ? 'Retomar campanha' : 'Pausar campanha'}
                      </button>
                    </section>}
                    <div className="ai-agent-actions">
                      {agent.mode !== 'marketing' && <button className="btn btn-ghost btn-sm" onClick={() => setEditor(agent)}><Icon name="edit" size={16} /> Editar</button>}
                      {hasServiceOffering(agent.setup) && <>
                        <button className="btn btn-ghost btn-sm" onClick={() => setEditor({ ...agent, editorStep: 2 })}><Icon name="edit" size={16} /> Serviço</button>
                        <Link className="btn btn-ghost btn-sm" to={`/ia/agenda/${agent.id}`}><Icon name="calendar" size={16} /> Agenda</Link>
                      </>}
                      <button className="btn btn-ghost btn-sm" onClick={() => toggleAgentActive(agent)} disabled={agentStateSaving === agent.id}>{agentStateSaving === agent.id ? 'Atualizando...' : agent.active ? 'Pausar' : 'Ativar'}</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => testAgent(agent)} disabled={testing === agent.id}>{testing === agent.id ? 'Testando...' : 'Testar Dm Soluções'}</button>
                      <button className="btn btn-ghost btn-sm icon-btn-danger" onClick={() => removeAgent(agent)}><Icon name="trash" size={16} /> Excluir</button>
                      {agent.mode === 'marketing' && <button className="btn btn-primary btn-sm" onClick={() => setCampaignAgent(agent)} disabled={!agent.active}><Icon name="send" size={16} /> Campanha ({agent.contactIds.length})</button>}
                    </div>
                  </article>
                );
              })}
            </div>
            </>
          )}
          {data.instances.some((instance) => instance.provider === 'meta') && (
            <details className="ai-webhook-help">
              <summary>Configurar webhook para receber mensagens da API oficial da Meta</summary>
              <p>Cadastre esta URL no painel de desenvolvedores da Meta, use o token da instância abaixo e assine o campo <strong>messages</strong>. A instância precisa ter App Secret configurado.</p>
              <code>{data.webhook}</code>
              <ul>{data.instances.filter((instance) => instance.provider === 'meta').map((instance) => <li key={instance.id}><strong>{instance.displayName}</strong> · Token: <code>{instance.metaVerifyToken}</code></li>)}</ul>
              {!data.webhookPublic && <p className="form-error">O endereço atual parece local. A Meta só consegue chamar o webhook quando o sistema está publicado em HTTPS.</p>}
            </details>
          )}
        </div>
      )}
      {tab === 'creditos' && (
        <div className="ai-content">
          <div className="ai-credit-note">
            <Icon name="sparkles" size={20} />
            <p><strong>Dm Soluções</strong><br />{credits?.unlimited
              ? 'A loja principal do administrador usa o atendimento sem recarga. O consumo fica registrado para acompanhamento.'
              : 'Seu atendimento usa créditos pré-pagos. O consumo considera tokens de entrada e saída.'}</p>
          </div>
          <section className="ai-credit-dashboard" aria-label="Saldo e consumo da Dm Soluções">
            <div className="ai-credit-dashboard-head">
              <div><h2>{credits?.unlimited ? 'Uso da Dm Soluções' : 'Créditos Dm Soluções'}</h2><p className="muted small">O consumo é calculado pelos tokens usados em cada resposta.</p></div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={refreshUsage}><Icon name="refresh" size={15} /> Atualizar</button>
            </div>
            {creditError && <p className="form-error" role="alert">{creditError}</p>}
            {!credits && !creditError && <div className="ai-loading"><span className="lamp lamp-lg is-pending" /> Carregando créditos...</div>}
            {credits && <>
              <div className="ai-credit-metrics">
                <article><span>{credits.unlimited ? 'Recarga' : 'Saldo disponível'}</span><strong>{credits.unlimited ? 'Não necessária' : formatCredits(credits.balanceMicros)}</strong></article>
                <article><span>Consumido neste mês</span><strong>{formatCredits(credits.monthlySpentMicros)}</strong></article>
                <article><span>Tokens de entrada</span><strong>{credits.monthlyTokens.input.toLocaleString('pt-BR')}</strong></article>
                <article><span>Tokens de saída</span><strong>{credits.monthlyTokens.output.toLocaleString('pt-BR')}</strong></article>
                <article><span>Áudio transcrito</span><strong>{formatDuration(credits.monthlyTokens.audioSeconds)}</strong></article>
              </div>
              {!credits.configured && <p className="ai-credit-config-warning" role="status">O atendimento ficará disponível após a configuração do serviço.</p>}
              {!credits.unlimited && credits.configured && !credits.paymentsConfigured && <p className="ai-credit-config-warning" role="status">A recarga ficará disponível após a configuração do pagamento.</p>}
              {!credits.unlimited && <div className="ai-credit-recharge">
                <label className="field"><span>Valor da recarga (cobrada em reais)</span>
                  <select className="input" value={topUpAmount} onChange={(event) => setTopUpAmount(Number(event.target.value))}>
                    {TOP_UPS.map((amount) => <option value={amount} key={amount}>{formatUsd(amount)}{credits?.usdBrlRate ? ` · ${(amount / 100 * credits.usdBrlRate).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : ''}</option>)}
                  </select>
                </label>
                <button type="button" className="btn btn-primary" onClick={rechargeCredits} disabled={topUpBusy || !credits.configured || !credits.paymentsConfigured}>
                  {topUpBusy ? 'Abrindo pagamento...' : 'Recarregar com InfinitePay'}
                </button>
              </div>}
              <div className="ai-credit-history">
                <h3>{credits.unlimited ? 'Consumo registrado' : 'Consumo e recargas recentes'}</h3>
                {!creditHistory.length ? <p className="muted small">Ainda não há consumo ou recargas.</p> : visibleCreditHistory.map((transaction) => (
                  <div className="ai-credit-history-row" key={transaction.id}>
                    <span><strong>{transaction.type === 'topup' ? 'Recarga' : transaction.type === 'admin_adjustment' ? transaction.amountMicros.startsWith('-') ? 'Ajuste administrativo (retirada)' : 'Ajuste administrativo (crédito)' : transaction.type === 'unbilled_usage' ? 'Consumo isento' : 'Consumo de IA'}</strong><small>{fmtDate(transaction.createdAt)}{transaction.channel ? ` · ${transaction.channel === 'whatsapp' ? 'WhatsApp' : transaction.channel === 'instagram_comment' ? 'Instagram · comentário' : 'Instagram · Direct'}${transaction.contactName ? ` · ${transaction.contactName}` : ''}` : ''}{['usage', 'unbilled_usage'].includes(transaction.type) ? ` · ${transaction.inputTokens.toLocaleString('pt-BR')} entrada / ${transaction.outputTokens.toLocaleString('pt-BR')} saída${transaction.audioSeconds ? ` · áudio ${formatDuration(transaction.audioSeconds)}` : ''}` : transaction.note ? ` · ${transaction.note}` : ''}</small></span>
                    <strong className={transaction.type === 'unbilled_usage' ? 'muted' : transaction.type === 'topup' || (transaction.type === 'admin_adjustment' && !transaction.amountMicros.startsWith('-')) ? 'is-credit' : 'is-charge'}>
                      {transaction.type === 'unbilled_usage' ? `Custo calculado: ${formatCredits(transaction.amountMicros.replace('-', ''))}` : `${transaction.amountMicros.startsWith('-') ? '−' : '+'}${formatCredits(transaction.amountMicros.replace('-', ''))}`}
                    </strong>
                  </div>
                ))}
                {creditHistoryPageCount > 1 && <div className="ai-credit-history-pagination" aria-label="Paginação do histórico de créditos">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCreditHistoryPage((page) => Math.max(1, page - 1))} disabled={creditHistoryPage === 1}>Anterior</button>
                  <span className="muted small" aria-live="polite">Página {creditHistoryPage} de {creditHistoryPageCount}</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCreditHistoryPage((page) => Math.min(creditHistoryPageCount, page + 1))} disabled={creditHistoryPage >= creditHistoryPageCount}>Próxima</button>
                </div>}
              </div>
            </>}
          </section>
        </div>
      )}
      {data && tab === 'conversas' && (
        <div className={`ai-inbox ${selectedConversation ? 'has-chat' : ''}`}>
          <aside className="ai-conversation-list">
            <div className="ai-conversation-filter">
              <div className="ai-conversation-list-head">
                <h2>Conversas</h2>
                <span>{filteredConversations.length} {filteredConversations.length === 1 ? 'conversa' : 'conversas'}</span>
              </div>
              <label className="field ai-conversation-search">
                <span><Icon name="search" size={15} /> Buscar por cliente, telefone ou mensagem</span>
                <div className="search-box"><Icon name="search" size={17} /><input className="input" type="search" value={conversationSearch} onChange={(event) => setConversationSearch(event.target.value)} placeholder="Ex.: Maria ou 85999999999" /></div>
              </label>
              <div className="ai-conversation-filters">
                <label className="field"><span>Filtrar por canal</span><select className="input" value={conversationChannel} onChange={(event) => setConversationChannel(event.target.value)}><option value="">WhatsApp e Instagram</option><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option></select></label>
                <label className="field"><span>Ordenar conversas</span><select className="input" value={conversationOrder} onChange={(event) => setConversationOrder(event.target.value)}><option value="recent">Mais recentes primeiro</option><option value="oldest">Mais antigas primeiro</option></select></label>
              </div>
            </div>
            {filteredConversations.map((conversation) => (
              <button type="button" className={`ai-conversation-item ${selectedConversation?.id === conversation.id ? 'is-selected' : ''}`} key={conversation.id} onClick={() => setSelectedConversation(conversation)}>
                <span className="ai-avatar">{(conversation.name || conversation.phone).slice(0, 1).toUpperCase()}</span>
                <span className="ai-conversation-summary">
                  <strong>{conversation.channel?.startsWith('instagram_') ? conversation.name || 'Contato do Instagram' : conversation.name || formatStoredPhone(conversation.phone)}{conversation.status === 'interrupted' && <em className="ai-tag-interrupted">Interrompida</em>}</strong>
                  <small className="ai-conversation-channel">
                    <span className={`ai-mode ${conversation.mode === 'marketing' ? 'marketing' : 'atendimento'}`}>{conversation.mode === 'marketing' ? 'Marketing IA' : 'Atendimento IA'}</span>
                    <Icon name={conversation.channel?.startsWith('instagram_') ? 'sparkles' : 'chat'} size={13} />
                    <span className="ai-conversation-channel-label">{conversation.channel === 'instagram_direct' ? 'Instagram · Direct' : conversation.channel === 'instagram_comment' ? 'Instagram · Comentário' : 'WhatsApp'} · {conversation.agentName}{conversation.agentDeleted ? ' (excluído)' : ''}</span>
                  </small>
                  <small className="ai-conversation-preview">{conversation.labels?.length ? `${conversation.labels.join(', ')} · ` : ''}{conversation.lastMessage?.content || 'Sem mensagens'}</small>
                </span>
                <time>{fmtDate(conversation.lastMessage?.createdAt ?? conversation.updatedAt)}</time>
              </button>
            ))}
            {!conversations.length && <p className="ai-no-conversations">As conversas de atendimento e as mensagens das campanhas de marketing com IA aparecerão aqui.</p>}
            {conversations.length > 0 && !filteredConversations.length && <p className="ai-no-conversations">Nenhuma conversa encontrada. Tente outro nome, telefone ou mensagem.</p>}
          </aside>
          <ChatPanel conversation={selectedConversation} onClose={() => setSelectedConversation(null)} onChanged={loadConversations} />
        </div>
      )}
      {data && tab === 'contatos' && <ContactsPanel folders={data.folders} onChanged={load} />}
      {campaignAgent && <CampaignModal agent={campaignAgent} onClose={() => setCampaignAgent(null)} />}
      {noAiMarketingOpen && data && <NoAiMarketingModal
        data={data}
        initialCampaignId={noAiMarketingSelection?.id}
        initialEdit={Boolean(noAiMarketingSelection?.edit)}
        initialCreate={Boolean(noAiMarketingSelection?.createNew)}
        onClose={() => { setNoAiMarketingOpen(false); setNoAiMarketingSelection(null); }}
        onChanged={async () => { await load(); await loadNoAiMarketingCampaigns(); }}
      />}
      {instagramOpen && data && (
        <Modal title="Instagram" wide onClose={() => setInstagramOpen(false)}>
          <div className="ai-instagram-manager">
            <div className="ai-instagram-manager-head">
              <p className="muted small">Conecte a conta profissional desta loja. O Instagram solicitará autorização e a conexão ficará vinculada a esta loja.</p>
              <button type="button" className="btn btn-primary" onClick={connectInstagram} disabled={instagramBusy || !data.instagramConfigured} aria-describedby={!data.instagramConfigured ? 'instagram-setup-help' : undefined}>{instagramBusy ? 'Conectando...' : data.instagramAccounts.length ? 'Conectar outra conta' : 'Conectar Instagram'}</button>
            </div>
            {instagramConnectedNotice && <div className="ai-instagram-success" role="status"><span>Instagram conectado com sucesso. Agora selecione esta conta ao configurar um agente de atendimento.</span><button type="button" className="link-btn" onClick={() => setInstagramConnectedNotice(false)}>Fechar</button></div>}
            {!data.instagramConfigured && <p className="ai-instagram-notice" id="instagram-setup-help" role="status">A conexão ainda não está disponível. Tente novamente mais tarde ou fale com o suporte.</p>}
            {data.instagramAccounts.length > 0 ? data.instagramAccounts.map((account) => (
              <div key={account.id} className="ai-credit-history-row">
                <span><strong>@{account.username}</strong><small>{account.canReceiveMessages ? 'Direct habilitado' : 'Direct sem permissão'} · {account.canReplyToComments ? 'comentários habilitados' : 'comentários sem permissão'}{!account.webhookSubscribed ? ' · ativação das mensagens pendente' : ''}</small></span>
                <button type="button" className="btn btn-ghost btn-sm icon-btn-danger" disabled={instagramDisconnecting === account.id} onClick={() => disconnectInstagram(account)}>{instagramDisconnecting === account.id ? 'Desconectando...' : 'Desconectar'}</button>
              </div>
            )) : <p className="muted small">Nenhuma conta conectada. Clique no botão acima para começar.</p>}
          </div>
        </Modal>
      )}
      {editor && data && <AgentEditor initial={editor} data={data} onClose={() => setEditor(null)} onSaved={load} onManageActions={(agent) => setActionsAgent(agent)} onConnectInstagram={connectInstagram} instagramConnecting={instagramBusy} />}
      {actionsAgent && <ActionsModal agent={actionsAgent} onClose={() => setActionsAgent(null)} />}
      {whatsappOpen && <WhatsAppManagerModal onClose={() => { setWhatsappOpen(false); load(); }} />}
    </>
  );
}
