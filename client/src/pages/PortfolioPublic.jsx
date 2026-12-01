import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import PortfolioCanvas, { ClipDefs, PageBackground, PageCredit, pvVars, usePageScale } from '../components/portfolio/Canvas.jsx';
import { CartBar, CartPage, priced, useCart, useCartView } from '../components/portfolio/Catalog.jsx';
import PortfolioPushPrompt from '../components/portfolio/PortfolioPushPrompt.jsx';
import PortfolioInstallPrompt from '../components/portfolio/PortfolioInstallPrompt.jsx';
import PortfolioDialog from '../components/portfolio/PortfolioDialog.jsx';
import ImageLightboxProvider from '../components/portfolio/ImageLightbox.jsx';
import { normalizeDoc } from '../lib/portfolio/doc.js';
import { initPixels, track } from '../lib/portfolio/pixel.js';
import { makeGrapesFrameDocument } from '../lib/portfolio/grapesPreview.js';

// Página pública do portfólio (sem login): dominio/<usuário> e dominio/<usuário>/<página>.
export default function PortfolioPublic({ fixedUser = '' }) {
  const { userSlug: routeUserSlug, pageSlug } = useParams();
  const userSlug = fixedUser || routeUserSlug;
  const [state, setState] = useState({ loading: true, page: null, owner: null, products: [], store: null });
  const [installEvent, setInstallEvent] = useState(null);
  const consumeInstallEvent = useCallback(() => setInstallEvent(null), []);

  useEffect(() => {
    const onBeforeInstall = (event) => {
      event.preventDefault();
      setInstallEvent(event);
    };
    const onInstalled = () => setInstallEvent(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setState({ loading: true, page: null, owner: null, products: [], store: null });
    const qs = `u=${encodeURIComponent(userSlug)}${pageSlug ? `&p=${encodeURIComponent(pageSlug)}` : ''}`;
    api.get(`/public/portfolio?${qs}`)
      .then((r) => {
        if (!alive) return;
        const doc = r.page.data?.editor === 'grapesjs'
          ? { ...normalizeDoc({}, r.page.kind), ...r.page.data, kind: r.page.kind, seo: { title: r.page.data.title || r.page.name || '', description: r.page.data.description || '' } }
          : normalizeDoc(r.page.data, r.page.kind);
        setState({ loading: false, owner: { ...r.owner, credit: r.credit !== false }, products: r.products || [], store: r.store || null, page: { ...r.page, doc } });
      })
      .catch(() => alive && setState({ loading: false, page: null, owner: null, products: [], store: null }));
    return () => { alive = false; };
  }, [userSlug, pageSlug]);

  const { page, owner } = state;

  // Título da aba do navegador (quem recebe o link já vê o título certo pelo HTML que o servidor entrega).
  useEffect(() => {
    if (!page) return undefined;
    const before = document.title;
    document.title = page.doc.branding?.siteName || page.doc.seo.title || owner?.siteName || page.name || owner?.name || before;
    return () => { document.title = before; };
  }, [page, owner]);

  useEffect(() => {
    if (!page || !owner?.slug) return undefined;
    const query = new URLSearchParams({ u: owner.slug });
    if (!page.isMain) query.set('p', page.slug);
    query.set('v', String(page.updatedAt || ''));
    const primary = /^#[\da-f]{6}$/i.test(page.doc.theme?.primary) ? page.doc.theme.primary : '#f2a33a';
    const fallbackIcon = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${primary}"/><text x="256" y="350" font-size="280" font-weight="700" text-anchor="middle" fill="#14202e" font-family="sans-serif">DM</text></svg>`)}`;
    const iconUrl = page.doc.branding?.logo || fallbackIcon;
    const touchIconUrl = page.doc.branding?.logo192 || page.doc.branding?.logo || fallbackIcon;
    // Tira o ícone/manifest que já estavam na página (o "DM" padrão ou os que o servidor entregou) para a logo da loja valer sozinha.
    const previous = [...document.head.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"], link[rel="manifest"]')];
    previous.forEach((link) => link.remove());
    const links = [
      ['icon', iconUrl],
      ['apple-touch-icon', touchIconUrl],
      ...(page.doc.branding?.installEnabled !== false ? [['manifest', `/api/public/portfolio/manifest?${query}`]] : []),
    ].map(([rel, href]) => {
      const link = document.createElement('link');
      link.rel = rel;
      link.href = href;
      document.head.appendChild(link);
      return link;
    });
    const themeColor = document.querySelector('meta[name="theme-color"]');
    const previousColor = themeColor?.content;
    if (themeColor) themeColor.content = page.doc.theme.primary;
    return () => {
      links.forEach((link) => link.remove());
      previous.forEach((link) => document.head.appendChild(link));
      if (themeColor && previousColor) themeColor.content = previousColor;
    };
  }, [page, owner]);

  // Pixels de rastreamento (Meta, Google, TikTok): só carregam quando o dono informou os códigos.
  useEffect(() => { if (page) initPixels(page.doc.pixel); }, [page]);

  if (state.loading) return <div className="splash"><span className="lamp lamp-lg is-pending" /></div>;

  if (!page) {
    return (
      <div className="pf-missing">
        <h1>Página não encontrada</h1>
        <p className="muted">Este endereço não existe ou a página ainda não foi publicada.</p>
        <Link to="/" className="btn btn-primary">Ir para o início</Link>
        <p className="pv-credit-plain"><span>Desenvolvido por <a href="https://www.agenciadmdigital.com.br/" target="_blank" rel="noopener">Solução DM</a></span> · <a href="https://agenciadmdigital.com.br" target="_blank" rel="noopener">agenciadmdigital.com.br</a></p>
      </div>
    );
  }
  return <ImageLightboxProvider key={page.id}><PublicPage page={page} owner={owner} products={state.products} store={state.store} slug={owner.slug} credit={owner.credit} installEvent={installEvent} onInstallEventConsumed={consumeInstallEvent} /></ImageLightboxProvider>;
}

function PublicPage({ page, products, store, slug, credit, installEvent, onInstallEventConsumed }) {
  const { doc } = page;
  const legacyFrameRef = useRef(null);
  const { device, scale } = usePageScale();
  const isCatalog = doc.kind === 'catalog' && Boolean(store);
  const cart = useCart(slug);
  const [cartOpen, goCart] = useCartView(doc.catalog?.cartLink);
  const { count: cartCount } = priced(cart.items, products);
  const pixelOn = Boolean(doc.pixel.meta || doc.pixel.google || doc.pixel.tiktok);
  const directOrder = isCatalog && doc.catalog?.orderMode === 'direct';
  const noticesExist = (doc.branding?.notices || []).some((notice) => notice.title || notice.message);
  const [noticesClosed, setNoticesClosed] = useState(false);
  const installPromptReady = !noticesExist || noticesClosed;
  const onLink = useCallback((el) => { if (pixelOn && ['whatsapp', 'phone'].includes(el.link?.kind)) track('Contact'); }, [pixelOn]);
  const style = useMemo(() => pvVars(doc.theme), [doc.theme]);
  const showCart = isCatalog && !directOrder && cartOpen;

  if (isCatalog && store.catalogEnabled === false) {
    const phone = String(store.whatsapp || '').replace(/\D/g, '');
    const displayPhone = phone.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');
    return (
      <div className="pv-root" style={style}>
        <PageBackground theme={doc.theme} />
        <main className="pv-main pv-catalog-paused-main">
          <section className="pv-catalog-paused">
            {doc.branding?.logo && <img className="pv-catalog-paused-logo" src={doc.branding.logo} alt="" />}
            <p className="pv-catalog-paused-store">{doc.branding?.siteName || store.storeName || page.name}</p>
            <h1>Estamos nos organizando para atender você ainda melhor.</h1>
            <p>Nosso catálogo está temporariamente indisponível. Aguarde: voltaremos assim que possível.</p>
            {phone
              ? <div className="pv-catalog-paused-contact">
                <p>Ficou com alguma dúvida? Fale com a gente pelo WhatsApp:</p>
                <a className="pv-catalog-paused-link" href={`https://wa.me/${phone}`} target="_blank" rel="noopener noreferrer">
                  {displayPhone || phone}
                </a>
              </div>
              : <p className="pv-catalog-paused-contact">Ficou com alguma dúvida? Entre em contato diretamente com a loja.</p>}
          </section>
        </main>
        {credit !== false && <PageCredit theme={doc.theme} />}
      </div>
    );
  }

  if (doc.editor === 'grapesjs') {
    return (
      <div className="pv-root gpe-published" style={style}>
        <PublicNotices notices={doc.branding?.notices} theme={doc.theme} onClose={() => setNoticesClosed(true)} />
        <PortfolioPushPrompt slug={slug} page={page} />
        <PortfolioInstallPrompt enabled={doc.branding?.installEnabled !== false} autoOpen={installPromptReady} installEvent={installEvent} onInstallEventConsumed={onInstallEventConsumed} theme={doc.theme} />
        <iframe ref={legacyFrameRef} title={doc.title || page.name || 'Página do portfólio'} sandbox="allow-same-origin" srcDoc={makeGrapesFrameDocument(doc.html, doc.css)} />
        {credit !== false && <PageCredit theme={doc.theme} />}
      </div>
    );
  }

  return (
    <div className="pv-root" style={style}>
      <PageBackground theme={doc.theme} />
      <ClipDefs />
      <PublicNotices notices={doc.branding?.notices} theme={doc.theme} onClose={() => setNoticesClosed(true)} />
      <PortfolioPushPrompt slug={slug} page={page} />
      <PortfolioInstallPrompt enabled={doc.branding?.installEnabled !== false} autoOpen={installPromptReady} installEvent={installEvent} onInstallEventConsumed={onInstallEventConsumed} theme={doc.theme} />
      {!showCart && (
        <main className="pv-main" style={{ flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start' }}>
          <PortfolioCanvas doc={doc} device={device} scale={scale} mode="public" animate products={products} shop={isCatalog ? { cart, pixelOn, whatsapp: store?.whatsappCheckoutEnabled === false ? '' : store?.whatsapp, slug } : undefined} onLink={onLink} onCart={isCatalog && !directOrder ? () => goCart(true) : undefined} cartCount={cartCount} />
        </main>
      )}
      {isCatalog && !directOrder && !showCart && <CartBar products={products} cart={cart} onOpenCart={() => goCart(true)} />}
      {showCart && <CartPage doc={doc} products={products} store={store} slug={slug} cart={cart} onBack={() => goCart(false)} pixelOn={pixelOn} />}
      {credit !== false && <PageCredit theme={doc.theme} />}
    </div>
  );
}

function PublicNotices({ notices = [], theme, onClose }) {
  const [open, setOpen] = useState(true);
  const active = notices.filter((notice) => notice.title || notice.message);
  if (!active.length || !open) return null;
  return (
    <PortfolioDialog title={active.length === 1 ? 'Aviso' : 'Avisos'} theme={theme} onClose={() => { setOpen(false); onClose?.(); }}>
      <div className="pv-dialog-notices">
      {active.map((notice) => (
        <section className="pv-dialog-notice" key={notice.id}>
          {notice.title && <strong>{notice.title}</strong>}
          {notice.message && <p>{notice.message}</p>}
        </section>
      ))}
      </div>
    </PortfolioDialog>
  );
}
