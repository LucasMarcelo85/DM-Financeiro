import { useEffect, useState } from 'react';
import { api, getActiveStore, isShopMode } from '../api.js';
import Modal from './Modal.jsx';
import InfinitePayMark from './InfinitePayMark.jsx';
import infinitePayLogo from '../assets/infinitepay.png';
import { Check, Seg, TextField } from './portfolio/Fields.jsx';
import SiteSettingsPanel from './portfolio/SiteSettingsPanel.jsx';
import { useToast } from './Toast.jsx';
import { brl, centsToMasked, formatStoredPhone, maskMoney, maskPhone, moneyToCents } from '../lib/format.js';

// Entregas e frete do catálogo digital.
const cepMask = (v) => { const d = v.replace(/\D/g, '').slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };
const num = (v) => (v === '' || v === null || v === undefined ? '' : String(v));
const NOTIFICATION_DAYS = [[0, 'Dom'], [1, 'Seg'], [2, 'Ter'], [3, 'Qua'], [4, 'Qui'], [5, 'Sex'], [6, 'Sáb']];
const isAllowedNotificationInstance = (instance, activeStore, shopMode) => (
  activeStore
    ? instance.storeId === Number(activeStore) || (!shopMode && instance.storeId === null)
    : instance.storeId === null
);

const toForm = (c) => ({
  storeName: c.storeName,
  whatsappCheckoutEnabled: Boolean(c.whatsappCheckoutEnabled),
  serviceRouting: c.serviceRouting || 'round_robin',
  orderNotifications: {
    enabled: Boolean(c.orderNotifications?.enabled),
    instanceId: String(c.orderNotifications?.instanceId || ''),
    fallbackEnabled: Boolean(c.orderNotifications?.fallbackEnabled),
    fallbackInstanceId: String(c.orderNotifications?.fallbackInstanceId || ''),
    additionalRecipients: (c.orderNotifications?.additionalRecipients || []).map((phone) => phone ? formatStoredPhone(phone) : ''),
    recipients: (c.orderNotifications?.recipients || []).map((recipient) => ({
      phone: recipient.phone ? formatStoredPhone(recipient.phone) : '',
      name: recipient.name || '',
      days: [...recipient.days],
    })),
  },
  checkout: { minItems: String(c.checkout?.minItems || 1), minSubtotal: centsToMasked(c.checkout?.minSubtotalCents || 0) },
  pickup: { ...c.pickup },
  excursion: { ...c.excursion, fixed: centsToMasked(c.excursion?.fixedCents || 0) },
  motoboy: { ...c.motoboy, fixed: centsToMasked(c.motoboy.fixedCents), perKm: centsToMasked(c.motoboy.perKmCents), min: centsToMasked(c.motoboy.minCents), maxKm: num(c.motoboy.maxKm), originZip: cepMask(c.motoboy.originZip) },
  correios: { ...c.correios, originZip: cepMask(c.correios.originZip), heightCm: num(c.correios.heightCm), widthCm: num(c.correios.widthCm), lengthCm: num(c.correios.lengthCm), weightG: num(c.correios.weightG) },
});

const toConfig = (f) => ({
  storeName: f.storeName,
  whatsapp: f.orderNotifications.recipients[0]?.phone.replace(/\D/g, '') || '',
  whatsappCheckoutEnabled: f.whatsappCheckoutEnabled,
  serviceRouting: f.serviceRouting,
  orderNotifications: {
    enabled: f.orderNotifications.enabled,
    instanceId: f.orderNotifications.instanceId || null,
    fallbackEnabled: f.orderNotifications.fallbackEnabled,
    fallbackInstanceId: f.orderNotifications.fallbackEnabled ? f.orderNotifications.fallbackInstanceId || null : null,
    additionalRecipients: f.orderNotifications.additionalRecipients.map((phone) => phone.replace(/\D/g, '')).filter(Boolean),
    recipients: f.orderNotifications.recipients.map((recipient) => ({
      phone: recipient.phone.replace(/\D/g, ''),
      name: recipient.name.trim(),
      days: recipient.days,
    })),
  },
  checkout: { minItems: Number(f.checkout.minItems) || 1, minSubtotalCents: moneyToCents(f.checkout.minSubtotal) },
  pickup: f.pickup,
  excursion: { enabled: f.excursion.enabled, fixedCents: moneyToCents(f.excursion.fixed) },
  motoboy: {
    enabled: f.motoboy.enabled, mode: f.motoboy.mode, fixedCents: moneyToCents(f.motoboy.fixed), perKmCents: moneyToCents(f.motoboy.perKm), minCents: moneyToCents(f.motoboy.min),
    maxKm: Number(f.motoboy.maxKm) || 0, originZip: f.motoboy.originZip, originStreet: f.motoboy.originStreet, originNumber: f.motoboy.originNumber,
    originDistrict: f.motoboy.originDistrict, originCity: f.motoboy.originCity, originState: f.motoboy.originState,
  },
  correios: {
    enabled: f.correios.enabled, originZip: f.correios.originZip, heightCm: f.correios.heightCm, widthCm: f.correios.widthCm, lengthCm: f.correios.lengthCm,
    weightG: f.correios.weightG, sandbox: f.correios.sandbox,
  },
});

export default function CatalogSettings({ onClose, onSaved, storeId: configuredStoreId, portfolioId, portfolioData, onPortfolioSaved }) {
  const toast = useToast();
  const [f, setF] = useState(null);
  const [portfolio, setPortfolio] = useState(() => portfolioId && portfolioData ? { id: Number(portfolioId), data: portfolioData } : null);
  const [portfolioStatus, setPortfolioStatus] = useState(() => portfolioId && portfolioData ? 'ready' : 'loading');
  const [portfolioViaCatalogSettings, setPortfolioViaCatalogSettings] = useState(false);
  const [siteBranding, setSiteBranding] = useState(() => portfolioData?.branding || {});
  const [siteBrandingChanged, setSiteBrandingChanged] = useState(false);
  const [info, setInfo] = useState({ hasSuperfreteToken: false });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [zip, setZip] = useState('');
  const [test, setTest] = useState(null);
  const [testing, setTesting] = useState(false);
  const [paymentProviders, setPaymentProviders] = useState([]);
  const [infiniteHandle, setInfiniteHandle] = useState('');
  const [paymentBusy, setPaymentBusy] = useState('');
  const [instances, setInstances] = useState([]);
  const activeStore = configuredStoreId || (!isShopMode() ? getActiveStore() : null);
  const settingsUrl = activeStore ? `/catalog/settings?store=${activeStore}` : '/catalog/settings';

  useEffect(() => {
    api.get(settingsUrl).then((r) => { setF(toForm(r.config)); setInfo(r); }).catch((e) => setError(e.message));
    api.get('/catalog/payments').then((r) => {
      setPaymentProviders(r.providers || []);
      setInfiniteHandle(r.providers?.find((p) => p.provider === 'infinitepay')?.handle || '');
    }).catch((e) => setError(e.message));
    const instanceQuery = new URLSearchParams({ includeOwner: '1' });
    if (isShopMode()) instanceQuery.delete('includeOwner');
    if (activeStore) instanceQuery.set('store', activeStore);
    api.get(`/instances?${instanceQuery}`).then((r) => setInstances(r.instances || [])).catch((e) => setError(e.message));
    if (!portfolioId || !portfolioData) {
      let active = true;
      (async () => {
        try {
          const { portfolios = [] } = await api.get('/portfolios');
          const page = portfolios.find((item) => item.isMain) || portfolios[0];
          if (!page) {
            if (active) setPortfolioStatus('missing');
            return;
          }
          const { portfolio: fullPage } = await api.get(`/portfolios/${page.id}`);
          if (!active) return;
          setPortfolio(fullPage);
          setSiteBranding(fullPage.data?.branding || {});
          setPortfolioStatus('ready');
        } catch (loadError) {
          if (isShopMode() && loadError.status === 403) {
            try {
              const { portfolio: fullPage } = await api.get('/catalog/settings/branding');
              if (!active) return;
              setPortfolio(fullPage);
              setSiteBranding(fullPage.data?.branding || {});
              setPortfolioViaCatalogSettings(true);
              setPortfolioStatus('ready');
              return;
            } catch (brandingError) {
              if (active) {
                setError(brandingError.message);
                setPortfolioStatus(brandingError.status === 404 ? 'missing' : 'error');
              }
              return;
            }
          }
          if (active) {
            setError(loadError.message);
            setPortfolioStatus('error');
          }
        }
      })();
      return () => { active = false; };
    }
    return undefined;
  }, [settingsUrl, portfolioId, portfolioData]);

  if (!f) return <Modal title="Entregas e frete" onClose={onClose}><p className="muted">{error || 'Carregando...'}</p></Modal>;

  const setTop = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const setMo = (k) => (v) => setF((x) => ({ ...x, motoboy: { ...x.motoboy, [k]: v } }));
  const setCo = (k) => (v) => setF((x) => ({ ...x, correios: { ...x.correios, [k]: v } }));
  const digits = (n) => (v) => setCo(n)(v.replace(/[^\d.,]/g, ''));
  const updateRecipient = (index, updates) => setF((current) => ({
    ...current,
    orderNotifications: {
      ...current.orderNotifications,
      recipients: current.orderNotifications.recipients.map((recipient, i) => i === index ? { ...recipient, ...updates } : recipient),
    },
  }));
  const updateAdditionalRecipient = (index, phone) => setF((current) => ({
    ...current,
    orderNotifications: {
      ...current.orderNotifications,
      additionalRecipients: current.orderNotifications.additionalRecipients.map((value, i) => i === index ? phone : value),
    },
  }));
  const moveRecipient = (index, offset) => setF((current) => {
    const recipients = [...current.orderNotifications.recipients];
    const target = index + offset;
    if (target < 0 || target >= recipients.length) return current;
    [recipients[index], recipients[target]] = [recipients[target], recipients[index]];
    return { ...current, orderNotifications: { ...current.orderNotifications, recipients } };
  });

  async function fillOrigin() {
    try {
      const { address } = await api.get(`/public/cep/${f.motoboy.originZip.replace(/\D/g, '')}`);
      setF((x) => ({ ...x, motoboy: { ...x.motoboy, originStreet: address.street, originDistrict: address.district, originCity: address.city, originState: address.state } }));
    } catch (e) { toast(e.message, 'error'); }
  }

  async function save() {
    setBusy(true); setError('');
    try {
      const r = await api.put(settingsUrl, { config: toConfig(f) });
      setInfo(r); setF(toForm(r.config));
      if (portfolio && siteBrandingChanged) {
        const nextData = { ...portfolio.data, branding: siteBranding };
        try {
          const result = portfolioViaCatalogSettings
            ? await api.put('/catalog/settings/branding', { branding: siteBranding })
            : await api.patch(`/portfolios/${portfolio.id}`, { data: nextData });
          const savedPortfolio = result.portfolio || { ...portfolio, data: nextData };
          setPortfolio(savedPortfolio);
          setSiteBranding(savedPortfolio.data?.branding || siteBranding);
          setSiteBrandingChanged(false);
          onPortfolioSaved?.(savedPortfolio.data || nextData);
          if (result.pushNotifications?.configured === false) {
            toast('Entrega/frete salvo, mas as notificações dos avisos não estão configuradas no servidor.', 'error');
          } else if (result.pushNotifications?.failed) {
            toast(`Configurações salvas, mas falhou o envio de ${result.pushNotifications.failed} notificação(ões).`, 'error');
          }
        } catch (portfolioError) {
          setError(`Entrega e frete foram salvos, mas logo/avisos não: ${portfolioError.message}`);
          return;
        }
      }
      toast('Configurações do catálogo salvas.');
      onSaved?.(r);
      onClose();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  async function testShipping() {
    setTesting(true); setTest(null);
    try {
      setTest((await api.post('/catalog/settings/test-shipping', { zip })).options);
    } catch (e) { setTest({ error: e.message }); } finally { setTesting(false); }
  }

  async function saveInfiniteHandle() {
    setPaymentBusy('infinitepay');
    try {
      await api.put('/catalog/payments/infinitepay', { handle: infiniteHandle });
      setPaymentProviders((rows) => rows.map((row) => row.provider === 'infinitepay' ? { ...row, connected: true, handle: infiniteHandle.replace(/^\$/, '') } : row));
      toast('InfinitePay conectada.');
    } catch (e) { toast(e.message, 'error'); } finally { setPaymentBusy(''); }
  }

  async function disconnectInfinitePay() {
    setPaymentBusy('infinitepay');
    try {
      await api.del('/catalog/payments/infinitepay');
      setPaymentProviders((rows) => rows.map((row) => ({ ...row, connected: false, handle: '' })));
      setInfiniteHandle('');
      toast('Forma de pagamento desconectada.');
    } catch (e) { toast(e.message, 'error'); } finally { setPaymentBusy(''); }
  }

  const infinitePayConnection = paymentProviders.find((p) => p.provider === 'infinitepay');

  return (
    <Modal title="Entregas e frete do catálogo" onClose={onClose} wide
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancelar</button><button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Salvando...' : 'Salvar'}</button></>}>
      <div className="form cs-form">
        <TextField label="Nome da loja" value={f.storeName} onChange={setTop('storeName')} maxLength={80} id="cs-store" />
        <fieldset className="cs-box cs-site-branding">
          <legend>Logo, banners de aviso e instalação do app</legend>
          {portfolioStatus === 'loading' && <p className="muted small">Carregando as configurações do site...</p>}
          {portfolioStatus === 'error' && <p className="form-error" role="alert">Não foi possível carregar as configurações do site: {error}</p>}
          {portfolioStatus === 'missing' && <p className="muted small">Crie primeiro a página do portfólio. Depois, volte aqui para configurar o banner, a logo e a instalação do app.</p>}
          {portfolioStatus === 'ready' && <SiteSettingsPanel
            branding={siteBranding}
            onChange={(next) => {
              setSiteBranding(next);
              setSiteBrandingChanged(true);
            }}
          />}
        </fieldset>
        <fieldset className="cs-box">
          <legend>Finalização e avisos por WhatsApp</legend>
          <Check
            label="Permitir finalizar pedidos pelo WhatsApp"
            checked={f.whatsappCheckoutEnabled}
            onChange={(whatsappCheckoutEnabled) => setF((current) => ({ ...current, whatsappCheckoutEnabled }))}
          />
          <p className="muted small">Desative para exigir pagamento pela InfinitePay. O atendimento pelo WhatsApp pode ser distribuído automaticamente ou escolhido pelo cliente no catálogo.</p>
          {!f.whatsappCheckoutEnabled && !infinitePayConnection?.connected && <p className="form-error">Conecte a InfinitePay antes de desativar a finalização por WhatsApp, para que os clientes ainda possam pagar os pedidos.</p>}
          <Check
            label="Notificar pedidos feitos pelo catálogo"
            checked={f.orderNotifications.enabled}
            onChange={(enabled) => setF((current) => ({ ...current, orderNotifications: { ...current.orderNotifications, enabled } }))}
          />
          {f.orderNotifications.enabled && <>
            <label className="field">
              <span>Instância principal de envio</span>
              <select
                className="input"
                value={f.orderNotifications.instanceId}
                onChange={(e) => setF((current) => ({ ...current, orderNotifications: { ...current.orderNotifications, instanceId: e.target.value } }))}
              >
                <option value="">Nenhuma — usar a reserva, se estiver ativa</option>
                {isShopMode() && f.orderNotifications.instanceId
                  && !instances.some((instance) => String(instance.id) === f.orderNotifications.instanceId)
                  && <option value={f.orderNotifications.instanceId} disabled>Instância anterior indisponível neste acesso</option>}
                {instances.filter((instance) => isAllowedNotificationInstance(instance, activeStore, isShopMode())
                  && (instance.connected || String(instance.id) === f.orderNotifications.instanceId)).map((instance) => (
                  <option key={instance.id} value={instance.id}>
                    {instance.label || instance.metaPhoneDisplay || instance.name}
                    {activeStore && instance.storeId === null ? ' · conta do administrador' : ''}
                    {instance.connected ? '' : ' · desconectada'}
                  </option>
                ))}
              </select>
              <small className="muted">A principal é uma conexão de envio desta loja. A auditoria usa conexões próprias e não substitui esta configuração.</small>
            </label>
            {activeStore && !isShopMode() && <>
              <Check
                label="Se a instância da loja falhar, usar uma instância da conta do administrador"
                checked={f.orderNotifications.fallbackEnabled}
                onChange={(fallbackEnabled) => setF((current) => ({
                  ...current,
                  orderNotifications: { ...current.orderNotifications, fallbackEnabled },
                }))}
              />
              {f.orderNotifications.fallbackEnabled && <label className="field">
                <span>Instância reserva da conta do administrador</span>
                <select
                  className="input"
                  value={f.orderNotifications.fallbackInstanceId}
                  onChange={(e) => setF((current) => ({ ...current, orderNotifications: { ...current.orderNotifications, fallbackInstanceId: e.target.value } }))}
                >
                  <option value="">Selecione uma instância</option>
                  {instances.filter((instance) => instance.storeId === null
                    && (instance.connected || String(instance.id) === f.orderNotifications.fallbackInstanceId)).map((instance) => (
                    <option key={instance.id} value={instance.id}>
                      {instance.label || instance.metaPhoneDisplay || instance.name}{instance.connected ? '' : ' · desconectada'}
                    </option>
                  ))}
                </select>
                <small className="muted">Será usada se a conexão principal falhar ou não estiver configurada.</small>
              </label>}
            </>}
            <p className="muted small">
              Os avisos de pedidos do catálogo são enviados para os números de atendimento ativos e para os contatos extras abaixo. Vendas registradas no PDV não geram notificações. Pagamentos confirmados pela InfinitePay também são notificados; marcações manuais de pagamento não enviam aviso.
            </p>
            <div className="cs-notification-extra">
              <div>
                <strong>Contatos extras para receber avisos</strong>
                <p className="muted small">Adicione até 20 números do administrador ou da equipe. Eles recebem os avisos sem aparecer como opção de atendimento para o cliente.</p>
              </div>
              {f.orderNotifications.additionalRecipients.map((phone, index) => (
                <div className="cs-notification-extra-row" key={`extra-${index}`}>
                  <label className="field">
                    <span>Contato {index + 1}</span>
                    <input className="input" type="tel" value={phone} onChange={(event) => updateAdditionalRecipient(index, maskPhone(event.target.value))} placeholder="(85) 99999-9999" />
                  </label>
                  <button type="button" className="btn btn-ghost btn-sm icon-btn-danger" onClick={() => setF((current) => ({
                    ...current,
                    orderNotifications: {
                      ...current.orderNotifications,
                      additionalRecipients: current.orderNotifications.additionalRecipients.filter((_, i) => i !== index),
                    },
                  }))}>Remover</button>
                </div>
              ))}
              {f.orderNotifications.additionalRecipients.length < 20 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setF((current) => ({
                ...current,
                orderNotifications: {
                  ...current.orderNotifications,
                  additionalRecipients: [...current.orderNotifications.additionalRecipients, ''],
                },
              }))}>Adicionar contato para notificação</button>}
            </div>
            {!instances.some((instance) => instance.connected && isAllowedNotificationInstance(instance, activeStore, isShopMode())) && <p className="muted small">{isShopMode()
              ? f.orderNotifications.fallbackEnabled && f.orderNotifications.fallbackInstanceId
                ? 'Não há conexão de envio ativa nesta loja. Os avisos usarão a instância reserva configurada pelo criador do aplicativo.'
                : 'Conecte um WhatsApp de envio nesta loja ou solicite ao criador que configure uma instância reserva.'
              : `Conecte um WhatsApp${activeStore ? ' nesta loja ou na conta do administrador' : ' na conta'} para habilitar o envio.`}</p>}
          </>}
          <div className="cs-notification-recipients">
            <div>
              <strong>Números de WhatsApp da loja</strong>
              <p className="muted small">Adicione até 20 números e ajuste a ordem. A ordem define o rodízio automático e a sequência de exibição no catálogo.</p>
            </div>
            <Seg
              label="Distribuição do atendimento"
              value={f.serviceRouting}
              options={[['round_robin', 'Distribuir em rodízio'], ['customer_choice', 'Cliente escolhe a vendedora']]}
              onChange={(serviceRouting) => setF((current) => ({ ...current, serviceRouting }))}
              id="cs-service-routing"
            />
            {f.serviceRouting === 'customer_choice' && <p className="muted small">Os nomes e números serão exibidos no catálogo para o cliente escolher quem fará o atendimento. Informe um nome para cada número.</p>}
            {f.orderNotifications.recipients.map((recipient, index) => (
              <fieldset className="cs-notification-recipient" key={index}>
                <div className="cs-notification-recipient-head">
                  <label className="field">
                    <span>WhatsApp {index + 1}</span>
                    <input className="input" type="tel" value={recipient.phone} onChange={(event) => updateRecipient(index, { phone: maskPhone(event.target.value) })} placeholder="(85) 99999-9999" />
                  </label>
                  <div className="btn-group">
                    <button type="button" className="btn btn-ghost btn-sm" aria-label={`Mover WhatsApp ${index + 1} para cima`} onClick={() => moveRecipient(index, -1)} disabled={index === 0}>Subir</button>
                    <button type="button" className="btn btn-ghost btn-sm" aria-label={`Mover WhatsApp ${index + 1} para baixo`} onClick={() => moveRecipient(index, 1)} disabled={index === f.orderNotifications.recipients.length - 1}>Descer</button>
                    <button type="button" className="btn btn-ghost btn-sm icon-btn-danger" aria-label={`Remover WhatsApp ${index + 1}`} onClick={() => setF((current) => ({
                      ...current,
                      orderNotifications: {
                        ...current.orderNotifications,
                        recipients: current.orderNotifications.recipients.filter((_, i) => i !== index),
                      },
                    }))}>Remover</button>
                  </div>
                </div>
                <label className="field">
                  <span>Nome da vendedora{f.serviceRouting === 'customer_choice' ? ' *' : ''}</span>
                  <input className="input" value={recipient.name} onChange={(event) => updateRecipient(index, { name: event.target.value })} maxLength={80} placeholder="Ex.: Ana" required={f.serviceRouting === 'customer_choice'} />
                  {f.serviceRouting !== 'customer_choice' && <small className="muted">Opcional; aparece na etiqueta do pedido quando este atendimento for direcionado.</small>}
                </label>
                <div className="cs-notification-days" aria-label={`Dias ativos do WhatsApp ${index + 1}`}>
                  <span className="muted small">Ativo em</span>
                  {NOTIFICATION_DAYS.map(([day, label]) => (
                    <label key={day}>
                      <input
                        type="checkbox"
                        checked={recipient.days.includes(day)}
                        onChange={(event) => updateRecipient(index, {
                          days: event.target.checked
                            ? [...new Set([...recipient.days, day])].sort((a, b) => a - b)
                            : recipient.days.filter((activeDay) => activeDay !== day),
                        })}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                {!recipient.days.length && <small className="form-error">Marque ao menos um dia ativo.</small>}
              </fieldset>
            ))}
            {f.orderNotifications.recipients.length < 20 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setF((current) => ({
              ...current,
              orderNotifications: {
                ...current.orderNotifications,
                recipients: [...current.orderNotifications.recipients, { phone: '', name: '', days: [0, 1, 2, 3, 4, 5, 6] }],
              },
            }))}>Adicionar número</button>}
            <p className="muted small">A seleção dos dias usa o horário de Brasília. Se nenhum número estiver ativo no dia, não será enviado aviso.</p>
          </div>
        </fieldset>
        <fieldset className="cs-box">
          <div className="cs-payment-row">
            <span><InfinitePayMark /><small>{infinitePayConnection?.connected ? `Recebimentos ativos para a InfiniteTag ${infinitePayConnection.handle}.` : 'Receba pagamentos online diretamente na conta InfinitePay da sua loja.'}</small></span>
            {infinitePayConnection?.connected && <button type="button" className="btn btn-ghost btn-sm" onClick={disconnectInfinitePay} disabled={Boolean(paymentBusy)}>{paymentBusy ? 'Desconectando...' : 'Desconectar'}</button>}
          </div>
          <div className="cs-infinitepay-help">
            <img src={infinitePayLogo} alt="Logo do app InfinitePay" width="72" height="72" />
            <p className="small">
              Informe sua <strong>InfiniteTag</strong> (o nome de usuário da sua conta no app InfinitePay, sem o símbolo $). Você encontra a tag no app, na tela do seu perfil.
            </p>
          </div>
          <div className="cs-payment-row">
            <TextField label="InfiniteTag / handle da sua loja" value={infiniteHandle} onChange={setInfiniteHandle} placeholder="minhaloja" id="cs-infinitepay" hint="Este identificador direciona os pagamentos para sua conta InfinitePay; não informe senha ou token." />
            <button type="button" className="btn btn-ghost btn-sm" onClick={saveInfiniteHandle} disabled={Boolean(paymentBusy) || !infiniteHandle.trim()}>{paymentBusy === 'infinitepay' ? 'Salvando...' : 'Salvar handle'}</button>
          </div>
          <p className="small cs-infinitepay-signup">
            Não tenho conta:{' '}
            <a href="https://infinitepay.onelink.me/IGWD/dmsolucoesdigitais" target="_blank" rel="noopener noreferrer">criar minha conta InfinitePay</a>
          </p>
          <p className="muted small">Use a InfiniteTag da sua própria loja. Não informe senha nem dados bancários. Os pagamentos são confirmados pela InfinitePay.</p>
        </fieldset>
        <fieldset className="cs-box">
          <strong>Regras mínimas para finalizar um pedido</strong>
          <div className="grid-2">
            <TextField label="Quantidade mínima de itens" value={f.checkout.minItems} onChange={(v) => setF((x) => ({ ...x, checkout: { ...x.checkout, minItems: v.replace(/\D/g, '').slice(0, 3) } }))} id="cs-min-items" />
            <TextField label="Subtotal mínimo (R$)" value={f.checkout.minSubtotal} onChange={(v) => setF((x) => ({ ...x, checkout: { ...x.checkout, minSubtotal: maskMoney(v) } }))} id="cs-min-subtotal" hint="Use 0 para não exigir valor mínimo." />
          </div>
        </fieldset>
        <p className="muted small">Marque as formas de entrega que você oferece. O cliente sempre informa <strong>nome</strong> e <strong>telefone</strong>.</p>

        <fieldset className="cs-box">
          <Check label="Retirada no local" checked={f.pickup.enabled} onChange={(v) => setF((x) => ({ ...x, pickup: { ...x.pickup, enabled: v } }))} />
          {f.pickup.enabled && <>
            <TextField label="Nome do local (opcional)" value={f.pickup.name} onChange={(v) => setF((x) => ({ ...x, pickup: { ...x.pickup, name: v } }))} maxLength={80} id="cs-pickup-name" placeholder={f.storeName || 'Loja'} />
            <TextField label="Endereço ou instruções para retirada *" value={f.pickup.address} onChange={(v) => setF((x) => ({ ...x, pickup: { ...x.pickup, address: v } }))} maxLength={240} id="cs-pickup-address" multiline rows={2} />
          </>}
        </fieldset>

        <fieldset className="cs-box">
          <Check label="Excursão" checked={f.excursion.enabled} onChange={(v) => setF((x) => ({ ...x, excursion: { ...x.excursion, enabled: v } }))} />
          {f.excursion.enabled && <TextField label="Valor fixo do frete da excursão (R$)" value={f.excursion.fixed} onChange={(v) => setF((x) => ({ ...x, excursion: { ...x.excursion, fixed: maskMoney(v) } }))} id="cs-excursion-fixed" hint="Deixe vazio ou informe R$ 0,00 para mostrar o frete como a combinar." />}
          <p className="muted small">O cliente informa o <strong>nome do galpão</strong>, a <strong>cidade</strong> e o <strong>endereço do galpão</strong>. Se não definir um valor fixo, o frete fica a combinar.</p>
        </fieldset>

        <fieldset className="cs-box">
          <Check label="Motoboy" checked={f.motoboy.enabled} onChange={setMo('enabled')} />
          {f.motoboy.enabled && (
            <>
              <p className="muted small">O cliente informa o <strong>CEP</strong> ou o <strong>endereço</strong> de entrega (o endereço é preenchido sozinho pelo CEP).</p>
              <Seg label="Como cobrar" value={f.motoboy.mode} options={[['fixed', 'Valor fixo'], ['km', 'Por km']]} onChange={setMo('mode')} id="cs-mode" />
              {f.motoboy.mode === 'fixed' ? (
                <TextField label="Valor da entrega (R$)" value={f.motoboy.fixed} onChange={(v) => setMo('fixed')(maskMoney(v))} id="cs-fixed" hint="Deixe vazio ou informe R$ 0,00 para mostrar o frete como a combinar." />
              ) : (
                <>
                  <div className="grid-2">
                    <TextField label="Valor por km (R$)" value={f.motoboy.perKm} onChange={(v) => setMo('perKm')(maskMoney(v))} id="cs-perkm" />
                    <TextField label="Valor mínimo (R$)" value={f.motoboy.min} onChange={(v) => setMo('min')(maskMoney(v))} id="cs-min" />
                  </div>
                  <TextField label="Distância máxima em km (0 = sem limite)" value={f.motoboy.maxKm} onChange={(v) => setMo('maxKm')(v.replace(/\D/g, '').slice(0, 4))} id="cs-maxkm" />
                  <p className="muted small"><strong>De onde o motoboy sai</strong> (CEP ou endereço, necessário para calcular os km):</p>
                  <div className="cs-zip">
                    <TextField label="CEP de saída" value={f.motoboy.originZip} onChange={(v) => setMo('originZip')(cepMask(v))} placeholder="00000-000" id="cs-ozip" />
                    <button type="button" className="btn btn-ghost btn-sm" onClick={fillOrigin} disabled={f.motoboy.originZip.replace(/\D/g, '').length !== 8}>Buscar endereço</button>
                  </div>
                  <div className="grid-2">
                    <TextField label="Rua" value={f.motoboy.originStreet} onChange={setMo('originStreet')} maxLength={120} id="cs-ostreet" />
                    <TextField label="Número" value={f.motoboy.originNumber} onChange={setMo('originNumber')} maxLength={20} id="cs-onum" />
                    <TextField label="Bairro" value={f.motoboy.originDistrict} onChange={setMo('originDistrict')} maxLength={80} id="cs-odist" />
                    <TextField label="Cidade" value={f.motoboy.originCity} onChange={setMo('originCity')} maxLength={80} id="cs-ocity" />
                    <TextField label="Estado (sigla)" value={f.motoboy.originState} onChange={(v) => setMo('originState')(v.toUpperCase().slice(0, 2))} id="cs-ostate" />
                  </div>
                  <p className="muted small">Os km são calculados pela rota de carro (mapa OpenStreetMap). Se a rota não responder, usamos a distância em linha reta com um acréscimo.</p>
                </>
              )}
            </>
          )}
        </fieldset>

        <fieldset className="cs-box">
          <Check label="Correios (PAC, SEDEX e outros)" checked={f.correios.enabled} onChange={setCo('enabled')} />
          <p className="muted small">A simulação do frete é feita pelo <strong>SuperFrete</strong>. O cliente informa o CEP de destino e escolhe entre as opções que o SuperFrete devolver.</p>
          {f.correios.enabled && (
            <>
              <TextField label="CEP de origem (de onde o pacote sai) *" value={f.correios.originZip} onChange={(v) => setCo('originZip')(cepMask(v))} placeholder="00000-000" id="cs-czip" />
              <p className="muted small"><strong>Medidas e peso do pacote</strong> (obrigatórios para simular):</p>
              <div className="grid-2">
                <TextField label="Altura (cm) *" value={f.correios.heightCm} onChange={digits('heightCm')} id="cs-h" />
                <TextField label="Largura (cm) *" value={f.correios.widthCm} onChange={digits('widthCm')} id="cs-w" />
                <TextField label="Comprimento (cm) *" value={f.correios.lengthCm} onChange={digits('lengthCm')} id="cs-l" />
                <TextField label="Peso (gramas) *" value={f.correios.weightG} onChange={(v) => setCo('weightG')(v.replace(/\D/g, '').slice(0, 5))} id="cs-g" />
              </div>
              <p className="muted small">{info.hasSuperfreteToken ? 'O SuperFrete já está configurado pela administração do sistema.' : 'O SuperFrete ainda não está configurado no servidor. Avise o administrador para preencher SUPERFRETE_TOKEN.'}</p>
              {/* <Check label="Usar o ambiente de testes do SuperFrete (sandbox)" checked={f.correios.sandbox} onChange={setCo('sandbox')} /> */}
              {info.hasSuperfreteToken && (
                <div className="cs-test">
                  <TextField label="Testar com um CEP de destino" value={zip} onChange={(v) => setZip(cepMask(v))} placeholder="00000-000" id="cs-tzip" />
                  <button type="button" className="btn btn-ghost btn-sm" onClick={testShipping} disabled={testing || zip.replace(/\D/g, '').length !== 8}>{testing ? 'Simulando...' : 'Simular frete'}</button>
                  {Array.isArray(test) && <ul className="cs-test-list">{test.map((o) => <li key={o.id}><strong>{o.name}</strong> {brl(o.priceCents)}{o.days ? ` · ${o.days.max} dias` : ''}</li>)}</ul>}
                  {test?.error && <p className="form-error">{test.error}</p>}
                  <p className="muted small">Frete simulado pelo SuperFrete.</p>
                </div>
              )}
            </>
          )}
        </fieldset>
        {!f.excursion.enabled && !f.motoboy.enabled && !f.correios.enabled && <p className="banner banner-amber">Marque pelo menos uma forma de entrega para os clientes conseguirem finalizar o pedido.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
