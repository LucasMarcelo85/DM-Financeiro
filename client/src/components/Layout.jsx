import { useEffect, useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';
import Icon from './Icon.jsx';
import PlanBadge from './PlanBadge.jsx';
import PinPrompt, { PinUnlockModal } from './PinPrompt.jsx';
import MenuOrderModal from './MenuOrderModal.jsx';
import { isTabInPlan, isTabLocked, tabOfPath } from '../lib/pin.js';
import { lockBodyScroll } from '../lib/bodyScrollLock.js';

const NAV = [
  { to: '/', label: 'Início', icon: 'home', end: true },
  { to: '/clientes', label: 'Clientes', icon: 'user' },
  { to: '/cobrancas', label: 'Cobranças', icon: 'money' },
  { to: '/contratos', label: 'Contratos', icon: 'file' },
  { to: '/auditoria', label: 'Auditoria', icon: 'eye' },
  { to: '/portfolio', label: 'Portfólio', icon: 'globe' },
  { to: '/produtos', label: 'Produtos', icon: 'box', feature: 'catalog' },
  { to: '/pedidos', label: 'Pedidos', icon: 'receipt', feature: 'catalog' },
  { to: '/api', label: 'API', icon: 'link' },
  { to: '/ia', label: 'IA', icon: 'sparkles' },
  { to: '/marketing', label: 'Marketing', icon: 'send' },
  { to: '/plano', label: 'Plano', icon: 'card', always: true },
  { to: '/perfil', label: 'Perfil', icon: 'gear', always: true },
];

export function getOrderedMenuItems(user, pinUnlocked, menuOrder = user.menuOrder) {
  const base = NAV.filter((item) => item.feature !== 'catalog' || (user.limits?.catalogProducts ?? 0) > 0);
  const all = user.role === 'admin'
    ? [...base, { to: '/admin', label: 'Usuários', icon: 'users', always: true, end: true }, { to: '/admin/planos', label: 'Gerir planos', icon: 'tag', always: true }]
    : base;
  const planOrder = user?.limits?.tabs || [];
  const planItems = all
    .filter((item) => isTabInPlan(user, tabOfPath(item.to)) && !isTabLocked(user, pinUnlocked, tabOfPath(item.to)))
    .sort((a, b) => {
      const aIndex = planOrder.indexOf(tabOfPath(a.to));
      const bIndex = planOrder.indexOf(tabOfPath(b.to));
      return (aIndex < 0 ? Number.MAX_SAFE_INTEGER : aIndex) - (bIndex < 0 ? Number.MAX_SAFE_INTEGER : bIndex);
    });
  const savedPaths = [...new Set(Array.isArray(menuOrder) ? menuOrder : [])]
    .filter((path) => planItems.some((item) => item.to === path));
  const savedPathSet = new Set(savedPaths);
  return [
    ...savedPaths.map((path) => planItems.find((item) => item.to === path)),
    ...planItems.filter((item) => !savedPathSet.has(item.to)),
  ];
}

export function Brand({ light }) {
  return (
    <span className={`brand ${light ? 'brand-light' : ''}`}>
      <span className="brand-mark">DM</span>
      <span className="brand-name">Gerenciador</span>
    </span>
  );
}

// Cadeado: com o PIN ativo, mostra ou esconde as abas protegidas.
function PinToggle({ className = '' }) {
  const { user, pinUnlocked, lockPin } = useAuth();
  const [open, setOpen] = useState(false);
  if (!user.pin?.enabled) return null;
  const label = pinUnlocked ? 'Esconder abas protegidas' : 'Mostrar abas protegidas (pede o PIN)';
  return (
    <>
      <button type="button" className={`icon-btn pin-toggle ${className}`} onClick={() => (pinUnlocked ? lockPin() : setOpen(true))} aria-label={label} title={label}>
        <Icon name={pinUnlocked ? 'unlock' : 'lock'} size={18} />
      </button>
      {open && <PinUnlockModal onClose={() => setOpen(false)} />}
    </>
  );
}

export default function Layout() {
  const { user, logout, pinUnlocked } = useAuth();
  const { pathname } = useLocation();
  const [openOrders, setOpenOrders] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuOrderOpen, setMenuOrderOpen] = useState(false);
  const [customMenuOrder, setCustomMenuOrder] = useState(() => (Array.isArray(user.menuOrder) ? user.menuOrder : []));
  const items = getOrderedMenuItems(user, pinUnlocked, customMenuOrder);
  // Aba protegida por código PIN e ainda não destravada: mostra o pedido do PIN no lugar da página.
  const tab = tabOfPath(pathname);
  const locked = isTabLocked(user, pinUnlocked, tab);
  const outOfPlan = !isTabInPlan(user, tab);
  const blocked = !user.access.hasAccess;
  const fallbackPath = items[0]?.to || '/perfil';

  useEffect(() => { setMenuOpen(false); }, [pathname]);
  useEffect(() => { setCustomMenuOrder(Array.isArray(user.menuOrder) ? user.menuOrder : []); }, [user.menuOrder]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const releaseBodyScroll = lockBodyScroll();
    const closeOnEscape = (event) => { if (event.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      releaseBodyScroll();
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menuOpen]);

  useEffect(() => {
    if ((user.limits?.catalogProducts ?? 0) < 1) return undefined;
    let alive = true;
    const refresh = () => api.get('/catalog/orders')
      .then((r) => { if (alive) setOpenOrders(r.fresh || 0); })
      .catch((e) => console.error('[menu] não foi possível atualizar o contador de pedidos:', e.message));
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => { alive = false; clearInterval(timer); };
  }, [user.limits?.catalogProducts]);

  async function saveMenuOrder(order) {
    const result = await api.put('/auth/menu-order', { order });
    setCustomMenuOrder(result.user.menuOrder);
    setMenuOrderOpen(false);
  }

  return (
    <div className="shell">
      <aside className={`sidebar${menuOpen ? ' is-mobile-open' : ''}`}>
        <div className="sidebar-top">
          <button type="button" className="icon-btn mobile-menu-toggle" onClick={() => setMenuOpen((open) => !open)} aria-label={menuOpen ? 'Fechar menu' : 'Abrir menu'} aria-expanded={menuOpen}>
            <span className="hamburger-icon" aria-hidden="true"><i /><i /><i /></span>
          </button>
          <Brand light />
          <PinToggle className="topbar-pin" />
          <button className="icon-btn topbar-logout" onClick={logout} aria-label="Sair">
            <Icon name="logout" />
          </button>
        </div>

        {items.length > 1 && <button type="button" className="btn btn-ghost-light btn-sm sidebar-menu-order" onClick={() => { setMenuOpen(false); setMenuOrderOpen(true); }}>
          <Icon name="edit" size={15} /> Organizar menu
        </button>}
        <nav className="nav" aria-label="Menu principal">
          {items.map((item) =>
            blocked && !item.always ? (
              <span key={item.to} className="nav-link is-locked" aria-disabled="true" title="Faça o pagamento para liberar">
                <Icon name={item.icon} />
                <span>{item.label}</span>
                <Icon name="lock" size={14} />
              </span>
            ) : (
              <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link ${isActive ? 'is-active' : ''}`}>
                {item.to === '/pedidos' && openOrders > 0
                  ? <span className="nav-icon-notice"><Icon name={item.icon} /><i>{openOrders > 99 ? '99+' : openOrders}</i></span>
                  : <Icon name={item.icon} />}
                <span>{item.label}</span>
              </NavLink>
            )
          )}
        </nav>

        <div className="sidebar-user">
          <div className="sidebar-user-info">
            <span className="sidebar-user-name"><strong title={user.name}>{user.name}</strong><PinToggle className="side-pin" /></span>
            {user.role === 'admin' ? <span className="badge plan-admin">Admin</span> : <PlanBadge plan={user.plan} name={user.planName} color={user.planColor} />}
          </div>
          <button className="btn btn-ghost-light btn-sm" onClick={logout}>
            <Icon name="logout" size={16} /> Sair
          </button>
        </div>
      </aside>
      {menuOpen && <button type="button" className="mobile-menu-backdrop" onClick={() => setMenuOpen(false)} aria-label="Fechar menu" />}
      {menuOrderOpen && <MenuOrderModal
        items={items.map((item) => ({ key: item.to, label: item.label, icon: item.icon }))}
        onClose={() => setMenuOrderOpen(false)}
        onSave={saveMenuOrder}
      />}

      <main className="main">
        <div className={`page ${pathname.startsWith('/auditoria') || pathname.startsWith('/produtos') ? 'page-wide' : ''}`}>
          {outOfPlan ? <Navigate to={fallbackPath} replace /> : locked ? <PinPrompt tab={tab} /> : <Outlet />}
        </div>
      </main>
    </div>
  );
}
