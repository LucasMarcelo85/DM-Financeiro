import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api, getShopToken, setShopToken, setWorkspaceMode } from '../api.js';
import WorkspaceSection, { WORKSPACE_TABS } from '../components/WorkspaceSection.jsx';
import { useToast } from '../components/Toast.jsx';
import Modal from '../components/Modal.jsx';
import MenuOrderModal from '../components/MenuOrderModal.jsx';
import Products from './Products.jsx';
import Orders from './Orders.jsx';
import Api from './Api.jsx';
import Audit from './Audit.jsx';
import CatalogSettings from '../components/CatalogSettings.jsx';
import Icon from '../components/Icon.jsx';
import { SHOP_PERMISSION_GROUPS } from '../lib/shop-permissions.js';
import { copyText } from '../lib/portfolio/share.js';

const TABS = [
  ['produtos', 'Produtos'],
  ['equipe', 'Gerenciar acessos'],
  ['pedidos', 'Pedidos e clientes do catálogo e PDV'],
  ['pdv', 'Frente de caixa'],
  ['api', 'API e webhooks'],
  ['auditoria', 'Auditoria WhatsApp'],
  ['whatsapp', 'WhatsApp'],
  ['contatos', 'Clientes de cobranças'],
  ['cobrancas', 'Cobranças'],
  ['contratos', 'Contratos'],
  ['portfolio', 'Portfólio'],
  ['ia', 'IA'],
  ['marketing', 'Marketing'],
];
const tabsFor = (perms = [], isPrimary = false) => TABS.filter(([key]) => key === 'produtos'
  ? perms.includes(key) || perms.includes('estoque')
  : key === 'whatsapp'
    ? perms.includes('whatsapp') || perms.includes('entregas')
    : key === 'equipe'
      ? isPrimary
      : key === 'pedidos'
        ? ['pedidos', 'clientes', 'arquivados', 'estrategia'].some((perm) => perms.includes(perm))
        : perms.includes(key));
const firstTab = (perms, isPrimary) => tabsFor(perms, isPrimary)[0]?.[0] || '';
const TAB_ICONS = {
  produtos: 'box', equipe: 'users', pedidos: 'receipt', pdv: 'cart', api: 'link',
  auditoria: 'eye', whatsapp: 'chat', contatos: 'user', cobrancas: 'money',
  contratos: 'file', portfolio: 'globe', ia: 'sparkles', marketing: 'send',
};
const foregroundFor = (color) => {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1] || 'F2A33A';
  const channel = (offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = channel(0) * 0.2126 + channel(2) * 0.7152 + channel(4) * 0.0722;
  const darkContrast = (luminance + 0.05) / 0.017;
  const lightContrast = 1.05 / (luminance + 0.05);
  return darkContrast >= lightContrast ? '#14202E' : '#FFFFFF';
};

// Aplicativo do lojista, instalável no celular: o nome e a cor vêm da configuração da loja e o endereço é o do próprio site da loja.
export default function ShopApp() {
  const { slug } = useParams();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = slug ? `?u=${encodeURIComponent(slug)}` : '';
  const [info, setInfo] = useState(null);
  const catalogUrl = info?.catalogUrl || (info?.slug ? new URL(`/${encodeURIComponent(info.slug)}`, window.location.origin).href : '');
  const [missing, setMissing] = useState(false);
  const [authed, setAuthed] = useState(Boolean(getShopToken()));
  const [profile, setProfile] = useState(null);
  const [appStoreId, setAppStoreId] = useState(null);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [perms, setPerms] = useState(null);
  const [isPrimary, setIsPrimary] = useState(false);
  const [tab, setTab] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuOrderOpen, setMenuOrderOpen] = useState(false);
  const [auditCanSend, setAuditCanSend] = useState(false);
  const [catalogSettingsOpen, setCatalogSettingsOpen] = useState(false);
  const [catalogAvailabilityOpen, setCatalogAvailabilityOpen] = useState(false);
  const [catalogAvailabilityBusy, setCatalogAvailabilityBusy] = useState(false);
  const [form, setForm] = useState({ login: '', password: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [menuOpen]);
  const [loginError, setLoginError] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [passwordBusy, setPasswordBusy] = useState(false);

  useEffect(() => {
    if (!authed) { setPerms(null); setProfile(null); setMustChangePassword(false); return; }
    let active = true;
    api.get('/shop-app/me').then((r) => {
      if (!active) return;
      setProfile(r.user);
      setAppStoreId(r.app.id);
      setMustChangePassword(Boolean(r.user.mustChangePassword));
      setPerms(r.user.perms);
      setIsPrimary(Boolean(r.user.isPrimary));
      const allowedTabs = tabsFor(r.user.perms, r.user.isPrimary).map(([key]) => key);
      const savedTabs = [...new Set(Array.isArray(r.user.menuOrder) ? r.user.menuOrder : [])]
        .filter((key) => allowedTabs.includes(key));
      const requestedTab = new URLSearchParams(window.location.search).get('tab');
      setTab(allowedTabs.includes(requestedTab) ? requestedTab : savedTabs[0] || firstTab(r.user.perms, r.user.isPrimary));
      setAuditCanSend(Boolean(r.app.auditSend));
    }).catch((e) => { if (active && e.status !== 401) toast(e.message, 'error'); });
    return () => { active = false; };
  }, [authed]);

  useEffect(() => {
    const status = searchParams.get('instagram_status');
    if (!authed || !perms || !status) return;
    toast(
      status === 'connected'
        ? 'Conta profissional do Instagram conectada.'
        : status === 'expired'
          ? 'A autorização do Instagram expirou. Tente conectar novamente.'
          : 'Não foi possível conectar o Instagram. Confira as permissões e tente novamente.',
      status === 'connected' ? 'ok' : 'error',
    );
    const params = new URLSearchParams(searchParams);
    params.delete('instagram_status');
    setSearchParams(params, { replace: true });
  }, [authed, perms, searchParams, setSearchParams, toast]);

  useEffect(() => {
    api.get(`/shop-app/info${q}`).then(setInfo).catch(() => setMissing(true));
  }, [q]);

  useEffect(() => {
    const out = (event) => {
      setAuthed(false);
      setLoginError(event.detail?.message || 'Sua sessão expirou. Entre novamente no aplicativo.');
    };
    window.addEventListener('dm:shop-logout', out);
    return () => window.removeEventListener('dm:shop-logout', out);
  }, []);

  useEffect(() => {
    const requirePasswordChange = () => setMustChangePassword(true);
    window.addEventListener('dm:shop-password-required', requirePasswordChange);
    return () => window.removeEventListener('dm:shop-password-required', requirePasswordChange);
  }, []);

  useEffect(() => {
    if (!info) return undefined;
    document.title = info.name;
    let theme = document.querySelector('meta[name="theme-color"]');
    if (!theme) { theme = document.createElement('meta'); theme.name = 'theme-color'; document.head.appendChild(theme); }
    theme.content = info.color;
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = `/api/shop-app/manifest${q}`;
    document.head.appendChild(link);
    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.href = `/api/shop-app/icon${q}`;
    document.head.appendChild(icon);
    const appleIcon = document.createElement('link');
    appleIcon.rel = 'apple-touch-icon';
    appleIcon.href = `/api/shop-app/icon${q}`;
    document.head.appendChild(appleIcon);
    return () => { link.remove(); icon.remove(); appleIcon.remove(); };
  }, [info, q]);

  async function login(e) {
    e.preventDefault();
    setBusy(true);
    setLoginError('');
    try {
      const r = await api.post('/shop-app/login', { u: slug, login: form.login, password: form.password });
      setShopToken(r.token);
      setProfile(r.user);
      setAppStoreId(r.app.id);
      setMustChangePassword(Boolean(r.user.mustChangePassword));
      setPerms(r.user.perms);
      setIsPrimary(Boolean(r.user.isPrimary));
      const requestedTab = new URLSearchParams(window.location.search).get('tab');
      const allowedTabs = tabsFor(r.user.perms, r.user.isPrimary).map(([key]) => key);
      setTab(allowedTabs.includes(requestedTab) ? requestedTab : firstTab(r.user.perms, r.user.isPrimary));
      setAuditCanSend(Boolean(r.app.auditSend));
      setForm((current) => ({ ...current, password: '' }));
      setAuthed(true);
    } catch (err) {
      setLoginError(err.message);
      toast(err.message, 'error');
    } finally { setBusy(false); }
  }

  async function changePassword(event) {
    event.preventDefault();
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      toast('A confirmação da nova senha não confere.', 'error');
      return;
    }
    setPasswordBusy(true);
    try {
      const result = await api.post('/shop-app/password', {
        ...(!mustChangePassword ? { currentPassword: passwordForm.currentPassword } : {}),
        newPassword: passwordForm.newPassword,
      });
      setProfile(result.user);
      setMustChangePassword(false);
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setShowNewPassword(false);
      setAccountOpen(false);
      toast(mustChangePassword ? 'Senha cadastrada. Use essa senha nos próximos acessos.' : 'Senha atualizada.');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function updateCatalogAvailability(enabled) {
    setCatalogAvailabilityBusy(true);
    try {
      const result = await api.patch('/catalog/availability', { enabled });
      setInfo((current) => ({ ...current, catalogEnabled: result.catalogEnabled }));
      setCatalogAvailabilityOpen(false);
      toast(enabled ? 'Catálogo ativado.' : 'Catálogo pausado.');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setCatalogAvailabilityBusy(false);
    }
  }

  async function copyCatalogLink() {
    if (!catalogUrl) return toast('O endereço do catálogo não está disponível.', 'error');
    const copied = await copyText(catalogUrl);
    toast(copied ? 'Link do catálogo copiado.' : 'Não foi possível copiar o link do catálogo.', copied ? 'success' : 'error');
  }

  async function saveShopAppMenuOrder(order) {
    const result = await api.put('/shop-app/menu-order', { u: slug, order });
    setProfile(result.user);
    setMenuOrderOpen(false);
  }

  function logout() {
    setShopToken(null);
    setForm((current) => ({ ...current, password: '' }));
    setShowLoginPassword(false);
    setShowNewPassword(false);
    setAuthed(false);
  }

  if (missing) return <main style={{ padding: 32, textAlign: 'center' }}><h1>Aplicativo indisponível</h1><p className="muted">Confira o endereço com a loja.</p></main>;
  if (!info) return <main style={{ padding: 32 }}><p className="muted">Carregando...</p></main>;

  const color = info.color || '#F2A33A';
  const foreground = foregroundFor(color);
  const bar = { background: color, color: foreground, '--shop-app-bg': color, '--shop-app-fg': foreground, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' };

  if (!authed) {
    return (
      <>
        <header style={bar}><strong style={{ fontSize: 18 }}>{info.name}</strong></header>
        <form onSubmit={login} style={{ width: 'min(calc(100% - 32px), 26rem)', margin: 'clamp(24px, 8vh, 64px) auto', padding: 'clamp(20px, 4vw, 32px)', display: 'grid', gap: 16, background: '#fff', border: '1px solid var(--line)', borderRadius: 16, boxShadow: '0 12px 36px #0f223814' }}>
          <h1 style={{ margin: 0 }}>Entrar</h1>
          <label className="field"><span>Usuário</span><input className="input" value={form.login} onChange={(e) => { setLoginError(''); setForm({ ...form, login: e.target.value }); }} placeholder="Digite o usuário fornecido pela loja" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" aria-label="Usuário" required /></label>
          <label className="field"><span>Senha</span><input className="input" type={showLoginPassword ? 'text' : 'password'} value={form.password} onChange={(e) => { setLoginError(''); setForm({ ...form, password: e.target.value }); }} placeholder="Digite sua senha" autoComplete="current-password" aria-label="Senha" required /></label>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowLoginPassword((visible) => !visible)}>{showLoginPassword ? 'Ocultar senha' : 'Mostrar senha'}</button>
          {loginError && <p className="form-error" role="alert">{loginError}</p>}
          <button className="btn btn-primary" style={{ minHeight: 48, fontSize: 16 }} disabled={busy || !form.login.trim() || !form.password}>{busy ? 'Entrando...' : 'Entrar'}</button>
        </form>
      </>
    );
  }

  if (mustChangePassword) {
    return (
      <>
        <header style={bar}>
          <strong style={{ fontSize: 18 }}>{info.name}</strong>
          <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>Sair</button>
        </header>
        <form onSubmit={changePassword} style={{ maxWidth: 420, margin: '40px auto', padding: 16, display: 'grid', gap: 12 }}>
          <h1 style={{ margin: 0 }}>Cadastre sua senha</h1>
          <p className="muted" style={{ margin: 0 }}>Esta é uma senha provisória. Para continuar, escolha uma senha nova com pelo menos 6 caracteres.</p>
          <label className="field"><span>Nova senha</span><input className="input" type={showNewPassword ? 'text' : 'password'} value={passwordForm.newPassword}
            onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })}
            placeholder="Nova senha" autoComplete="new-password" aria-label="Nova senha" minLength={6} maxLength={72} required /></label>
          <label className="field"><span>Confirme a nova senha</span><input className="input" type={showNewPassword ? 'text' : 'password'} value={passwordForm.confirmPassword}
            onChange={(e) => setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })}
            placeholder="Confirme a nova senha" autoComplete="new-password" aria-label="Confirme a nova senha" maxLength={72} required /></label>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowNewPassword((visible) => !visible)}>{showNewPassword ? 'Ocultar senha' : 'Mostrar senha'}</button>
          <button className="btn btn-primary" disabled={passwordBusy || passwordForm.newPassword.length < 6 || !passwordForm.confirmPassword}>
            {passwordBusy ? 'Salvando...' : 'Cadastrar senha'}
          </button>
        </form>
      </>
    );
  }

  function TeamManagement() {
    const toast = useToast();
    const [data, setData] = useState(null);
    const [drafts, setDrafts] = useState({});
    const [busy, setBusy] = useState(false);
    const [createForm, setCreateForm] = useState({ name: '', login: '', perms: [], stockFlowIds: [] });
    const [temporaryPassword, setTemporaryPassword] = useState('');
    const [createOpen, setCreateOpen] = useState(false);
    const [usersOpen, setUsersOpen] = useState(false);

    async function load() {
      const result = await api.get('/team');
      setData(result);
      setDrafts(Object.fromEntries(result.users.map((user) => [user.id, {
        perms: user.perms,
        stockFlowIds: user.stockFlowIds,
        active: user.active,
      }])));
    }

    useEffect(() => {
      load().catch((error) => toast(error.message, 'error'));
    }, []);

    async function save(userId) {
      setBusy(true);
      try {
        await api.patch(`/team/users/${userId}`, drafts[userId]);
        await load();
        toast('Acesso atualizado.');
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        setBusy(false);
      }
    }

    if (!data) return <p className="muted">Carregando acessos...</p>;
    const permissionGroups = SHOP_PERMISSION_GROUPS.map(({ title, permissions }) => ({
      title,
      permissions: permissions.filter(([key]) => data.availablePerms.includes(key)),
    })).filter(({ permissions }) => permissions.length > 0);
    const availableSlots = Math.max(0, data.accessLimit - data.accessCount);

    async function createAccess(event) {
      event.preventDefault();
      setBusy(true);
      try {
        const result = await api.post('/team/users', createForm);
        setTemporaryPassword(result.temporaryPassword);
        setCreateForm({ name: '', login: '', perms: [], stockFlowIds: [] });
        setCreateOpen(false);
        setUsersOpen(true);
        toast('Acesso criado. Compartilhe a senha provisória com a pessoa.');
        await load();
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        setBusy(false);
      }
    }

    return (
      <section className="card shop-team">
        <header><div><h1>Gerenciar acessos</h1><p className="muted">Você só pode compartilhar as áreas e os fluxos de estoque liberados no seu próprio acesso. WhatsApp de envio (cobranças e notificações) e conexão de auditoria são recursos separados; liberar uma área não conecta um número.</p></div></header>
        <p className="muted small">Acessos utilizados: {data.accessCount} de {data.accessLimit}. {availableSlots} {availableSlots === 1 ? 'vaga disponível' : 'vagas disponíveis'}.</p>
        {temporaryPassword && <div className="shop-team-password" role="status">
          <div><strong>Senha provisória — exibida somente agora</strong><p>Envie esta senha à pessoa. Ela deverá cadastrar uma nova senha no primeiro acesso.</p><code>{temporaryPassword}</code></div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTemporaryPassword('')}>Fechar</button>
        </div>}
        <button type="button" className="shop-team-section-toggle" aria-expanded={createOpen} aria-controls="shop-team-create-panel" onClick={() => setCreateOpen((open) => !open)}>
          <span><strong>Criar acesso</strong><small>Adicionar uma pessoa ao aplicativo</small></span>
          <span className="shop-team-toggle-indicator" aria-hidden="true">{createOpen ? '−' : '+'}</span>
        </button>
        <form id="shop-team-create-panel" className="shop-team-user shop-team-create shop-team-expandable" hidden={!createOpen} onSubmit={createAccess}>
          <div className="shop-team-create-fields">
            <label className="small">Nome<input className="input" value={createForm.name} maxLength={80} onChange={(event) => setCreateForm((form) => ({ ...form, name: event.target.value }))} required /></label>
            <label className="small">Usuário de acesso<input className="input" value={createForm.login} maxLength={80} autoComplete="off" onChange={(event) => setCreateForm((form) => ({ ...form, login: event.target.value }))} required /></label>
          </div>
          <strong className="small">Áreas liberadas</strong>
          <div className="shop-team-create-groups">
            {permissionGroups.map(({ title, permissions }) => <section key={title}>
              <strong className="small">{title}</strong>
              <div className="shop-team-options">
                {permissions.map(([key, label, description]) => <label key={key} className="small">
                  <input type="checkbox" checked={createForm.perms.includes(key)} onChange={(event) => setCreateForm((form) => ({
                    ...form,
                    perms: event.target.checked ? [...form.perms, key] : form.perms.filter((perm) => perm !== key),
                    stockFlowIds: key === 'estoque' ? (event.target.checked ? [...data.permittedFlowIds] : []) : form.stockFlowIds,
                  }))} /> {label}
                  <small className="muted" style={{ display: 'block', marginLeft: 24 }}>{description}</small>
                </label>)}
              </div>
            </section>)}
          </div>
          {createForm.perms.includes('estoque') && <div><strong className="small">Fluxos de estoque</strong>
            <div className="shop-team-options">
              {data.flows.map((flow) => <label key={flow.id} className="small">
                <input type="checkbox" checked={createForm.stockFlowIds.includes(flow.id)} onChange={(event) => setCreateForm((form) => ({
                  ...form,
                  stockFlowIds: event.target.checked ? [...form.stockFlowIds, flow.id] : form.stockFlowIds.filter((id) => id !== flow.id),
                }))} /> {flow.name}{flow.isDefault ? ' (padrão)' : ''}
              </label>)}
            </div>
          </div>}
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || availableSlots < 1 || !createForm.perms.length}>Criar acesso</button>
          {availableSlots < 1 && <small className="muted">Para liberar uma vaga, aumente o limite de acessos ou remova um acesso existente nas configurações da loja.</small>}
        </form>
        <button type="button" className="shop-team-section-toggle" aria-expanded={usersOpen} aria-controls="shop-team-users-panel" onClick={() => setUsersOpen((open) => !open)}>
          <span><strong>Usuários</strong><small>Consultar e editar acessos existentes</small></span>
          <span className="shop-team-user-count">{data.users.length}</span>
          <span className="shop-team-toggle-indicator" aria-hidden="true">{usersOpen ? '−' : '+'}</span>
        </button>
        <div id="shop-team-users-panel" className="shop-team-user-list shop-team-expandable" hidden={!usersOpen}>
        {!data.users.length && <p className="muted">O criador ainda não cadastrou outros usuários.</p>}
        {data.users.map((user) => {
          const draft = drafts[user.id] || { perms: [], stockFlowIds: [], active: user.active };
          return (
            <article className="shop-team-user" key={user.id}>
              <div className="shop-team-user-head">
                <strong>{user.name}</strong><code>{user.login}</code>
                <label className="small"><input type="checkbox" checked={draft.active} onChange={(event) => setDrafts((rows) => ({ ...rows, [user.id]: { ...draft, active: event.target.checked } }))} /> Ativo</label>
              </div>
              <strong className="small">Áreas liberadas</strong>
              <div style={{ display: 'grid', gap: 14 }}>
                {permissionGroups.map(({ title, permissions }) => <section key={title} style={{ display: 'grid', gap: 7 }}>
                  <strong className="small">{title}</strong>
                  <div className="shop-team-options">
                    {permissions.map(([key, label, description]) => <label key={key} className="small">
                      <input type="checkbox" checked={draft.perms.includes(key)} onChange={(event) => setDrafts((rows) => ({
                        ...rows,
                        [user.id]: { ...draft, perms: event.target.checked ? [...draft.perms, key] : draft.perms.filter((perm) => perm !== key) },
                      }))} /> {label}
                      <small className="muted" style={{ display: 'block', marginLeft: 24 }}>{description}</small>
                    </label>)}
                  </div>
                </section>)}
              </div>
              {draft.perms.includes('estoque') && <><strong className="small">Fluxos de estoque</strong>
                <div className="shop-team-options">
                  {data.flows.map((flow) => <label key={flow.id} className="small">
                    <input type="checkbox" checked={draft.stockFlowIds.includes(flow.id)} onChange={(event) => setDrafts((rows) => ({
                      ...rows,
                      [user.id]: { ...draft, stockFlowIds: event.target.checked ? [...draft.stockFlowIds, flow.id] : draft.stockFlowIds.filter((id) => id !== flow.id) },
                    }))} /> {flow.name}{flow.isDefault ? ' (padrão)' : ''}
                  </label>)}
                </div>
              </>}
              <button type="button" className="btn btn-primary btn-sm" disabled={busy || !draft.perms.length} onClick={() => save(user.id)}>Salvar acesso</button>
            </article>
          );
        })}
        </div>
      </section>
    );
  }

  const allowedTabs = tabsFor(perms || [], isPrimary);
  const savedTabKeys = [...new Set(Array.isArray(profile?.menuOrder) ? profile.menuOrder : [])]
    .filter((key) => allowedTabs.some(([tabKey]) => tabKey === key));
  const savedTabKeySet = new Set(savedTabKeys);
  const tabs = [
    ...savedTabKeys.map((key) => allowedTabs.find(([tabKey]) => tabKey === key)),
    ...allowedTabs.filter(([key]) => !savedTabKeySet.has(key)),
  ];
  const otherTab = tabs.find(([key]) => key !== 'pdv')?.[0];
  setWorkspaceMode(WORKSPACE_TABS.includes(tab));

  return (
    <div className="shop-shell shell">
      <aside className={`sidebar shop-sidebar${menuOpen ? ' is-mobile-open' : ''}`}>
        <div className="sidebar-top shop-sidebar-brand">
            <button type="button" className="icon-btn shop-menu-close" onClick={() => setMenuOpen(false)} aria-label="Fechar menu">Fechar</button>
            <strong title={info.name}>{info.name}</strong>
        </div>
        {tabs.length > 1 && <button type="button" className="btn btn-ghost-light btn-sm shop-sidebar-menu-order" onClick={() => { setMenuOpen(false); setMenuOrderOpen(true); }}>
          <Icon name="edit" size={15} /> Organizar menu
        </button>}
        <nav role="tablist" aria-label="Menu principal" className="nav shop-app-nav">
            {tabs.map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} aria-controls="shop-app-panel"
                className={`nav-link ${tab === key ? 'is-active' : ''}`} onClick={() => { setTab(key); setMenuOpen(false); }}>
                <Icon name={TAB_ICONS[key] || 'list'} size={19} /><span>{label}</span>
              </button>
          ))}
        </nav>
        <div className="sidebar-user shop-sidebar-user">
            <div className="sidebar-user-info">
              <strong title={profile?.name}>{profile?.name || info.name}</strong>
              <code title={profile?.login}>{profile?.login}</code>
            </div>
            <button className="btn btn-ghost-light btn-sm" onClick={() => setAccountOpen(true)}>
              <Icon name="gear" size={16} /> Usuário e senha
            </button>
            <button className="btn btn-ghost-light btn-sm" onClick={logout}>
              <Icon name="logout" size={16} /> Sair
            </button>
        </div>
      </aside>
      {menuOpen && <button type="button" className="shop-menu-backdrop" onClick={() => setMenuOpen(false)} aria-label="Fechar menu" />}
      {menuOrderOpen && <MenuOrderModal
        items={tabs.map(([key, label]) => ({ key, label, icon: TAB_ICONS[key] || 'list' }))}
        onClose={() => setMenuOrderOpen(false)}
        onSave={saveShopAppMenuOrder}
      />}
      <main className="main shop-main">
        <header className="shop-main-head">
            <div className="shop-main-heading">
              <button type="button" className="icon-btn shop-menu-toggle" onClick={() => setMenuOpen((open) => !open)} aria-label={menuOpen ? 'Fechar menu' : 'Abrir menu'} aria-expanded={menuOpen}>
                <span className="hamburger-icon" aria-hidden="true"><i /><i /><i /></span>
              </button>
              <strong className="shop-main-title">{info.name}</strong>
            </div>
            <div>
              {isPrimary && <button type="button" className="btn btn-ghost btn-sm shop-catalog-button" onClick={() => setCatalogAvailabilityOpen(true)}
                aria-label={info.catalogEnabled ? 'Desativar catálogo' : 'Ativar catálogo'}
                title={info.catalogEnabled ? 'Desativar catálogo' : 'Ativar catálogo'}>
                <Icon name="globe" size={16} /><span>{info.catalogEnabled ? 'Catálogo ativo' : 'Catálogo pausado'}</span>
              </button>}
              {info.catalogEnabled && catalogUrl && <>
                <a className="btn btn-ghost btn-sm shop-catalog-access-button" href={catalogUrl} target="_blank" rel="noopener noreferrer" aria-label="Acessar catálogo" title="Acessar catálogo">
                  <Icon name="external" size={16} /><span>Acessar catálogo</span>
                </a>
                <button type="button" className="btn btn-ghost btn-sm shop-catalog-share-button" onClick={copyCatalogLink} aria-label="Copiar link do catálogo" title="Copiar link do catálogo">
                  <Icon name="share" size={16} /><span>Compartilhar</span>
                </button>
              </>}
              <button type="button" className="btn btn-ghost btn-sm shop-account-button" onClick={() => setAccountOpen(true)} aria-label="Configurações do usuário"><Icon name="gear" size={16} /><span>Usuário</span></button>
              <button type="button" className="btn btn-ghost btn-sm shop-logout-button" onClick={logout} aria-label="Sair"><Icon name="logout" size={16} /><span>Sair</span></button>
            </div>
        </header>
        <section id="shop-app-panel" role="tabpanel" aria-label={tabs.find(([key]) => key === tab)?.[1] || 'Área do aplicativo'} className={`shop-app-panel ${['pdv', 'pedidos', 'auditoria'].includes(tab) ? 'shop-panel-wide' : ''}`}>
            {!perms ? <p className="muted">Carregando...</p>
              : !tabs.length ? <p className="muted">Seu acesso ainda não tem nenhuma área liberada. Fale com a loja.</p>
            : tab === 'produtos' ? <Products allow={perms} isPrimaryShopUser={isPrimary} />
                : tab === 'equipe' ? <TeamManagement />
                  : tab === 'pedidos' ? <Orders key="shop-orders" allow={perms} />
                    : tab === 'pdv' ? <Orders key="shop-pdv" allow={perms} initialTab="pos" onClosePOS={otherTab ? () => setTab(otherTab) : null} />
                      : tab === 'api' ? <Api />
                        : tab === 'auditoria' ? <Audit canReply={auditCanSend} />
                          : tab === 'whatsapp' ? <>
                            {perms.includes('entregas') && <section className="card" style={{ marginBottom: 16 }}>
                              <h2>Entregas e notificações do catálogo</h2>
                              <p className="muted">Configure frete, formas de entrega e o WhatsApp que recebe os avisos de novos pedidos.</p>
                              <button type="button" className="btn btn-primary" onClick={() => setCatalogSettingsOpen(true)}>Configurar entregas e notificações</button>
                            </section>}
                            <WorkspaceSection key={tab} area={tab} />
                            {catalogSettingsOpen && <CatalogSettings storeId={appStoreId} onClose={() => setCatalogSettingsOpen(false)} />}
                          </>
                            : WORKSPACE_TABS.includes(tab) ? <WorkspaceSection key={tab} area={tab} /> : null}
        </section>
      </main>
      {accountOpen && <Modal title="Usuário e senha" onClose={() => setAccountOpen(false)}>
        <div style={{ display: 'grid', gap: 12 }}>
          <div><strong>Nome</strong><div>{profile?.name}</div></div>
          <div><strong>Usuário de acesso</strong><div><code>{profile?.login}</code></div></div>
          <hr style={{ width: '100%', border: 0, borderTop: '1px solid var(--line)' }} />
          <form onSubmit={changePassword} style={{ display: 'grid', gap: 10 }}>
            <strong>Trocar senha</strong>
            <input className="input" type="password" value={passwordForm.currentPassword}
              onChange={(e) => setPasswordForm({ ...passwordForm, currentPassword: e.target.value })}
              placeholder="Senha atual" autoComplete="current-password" aria-label="Senha atual" />
            <input className="input" type="password" value={passwordForm.newPassword}
              onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })}
              placeholder="Nova senha (mínimo 6 caracteres)" autoComplete="new-password" aria-label="Nova senha" />
            <input className="input" type="password" value={passwordForm.confirmPassword}
              onChange={(e) => setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })}
              placeholder="Confirme a nova senha" autoComplete="new-password" aria-label="Confirme a nova senha" />
            <button className="btn btn-primary" disabled={passwordBusy || !passwordForm.currentPassword || passwordForm.newPassword.length < 6 || !passwordForm.confirmPassword}>
              {passwordBusy ? 'Salvando...' : 'Trocar senha'}
            </button>
          </form>
        </div>
      </Modal>}
      {catalogAvailabilityOpen && <Modal title={info.catalogEnabled ? 'Pausar catálogo' : 'Ativar catálogo'} onClose={catalogAvailabilityBusy ? () => {} : () => setCatalogAvailabilityOpen(false)}
        footer={<>
          <button type="button" className="btn btn-ghost" onClick={() => setCatalogAvailabilityOpen(false)} disabled={catalogAvailabilityBusy}>Cancelar</button>
          <button type="button" className="btn btn-primary" onClick={() => updateCatalogAvailability(!info.catalogEnabled)} disabled={catalogAvailabilityBusy}>
            {catalogAvailabilityBusy ? 'Salvando...' : info.catalogEnabled ? 'Pausar catálogo' : 'Ativar catálogo'}
          </button>
        </>}>
        <p>{info.catalogEnabled
          ? 'O catálogo público ficará temporariamente indisponível para seus clientes. Você poderá reativá-lo por aqui quando quiser.'
          : 'O catálogo público voltará a ficar disponível para seus clientes.'}</p>
      </Modal>}
    </div>
  );
}
