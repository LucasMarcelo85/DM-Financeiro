import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api.js';
import InfinitePayMark from '../InfinitePayMark.jsx';
import { ProductCard, minPrice } from './Canvas.jsx';
import { IconSvg } from './Canvas.jsx';
import { catgridMetrics } from '../../lib/portfolio/doc.js';
import { themeVars } from '../../lib/portfolio/model.js';
import { brl, isValidCPF, maskCPF, maskPhone } from '../../lib/format.js';
import { track } from '../../lib/portfolio/pixel.js';
import { catalogProductUrl, copyText } from '../../lib/portfolio/share.js';
import { selectDiscountPriceOption, upcomingPriceTiers } from '../../../../shared/price-tiers.js';
import { TOAST_DURATION_MS, useToast } from '../Toast.jsx';
import { lockBodyScroll } from '../../lib/bodyScrollLock.js';

function catalogBarcodePrefixMatches(barcode, query) {
  const code = String(barcode || '').trim().toLocaleLowerCase('pt-BR');
  const prefix = String(query || '').trim().toLocaleLowerCase('pt-BR');
  if (!code || !prefix) return false;
  const normalizedCode = code.replace(/^0+/, '');
  const normalizedPrefix = prefix.replace(/^0+/, '');
  return code.startsWith(prefix) || (normalizedPrefix && normalizedCode.startsWith(normalizedPrefix));
}


// ---------------------------------------------------------------- carrinho (guardado no aparelho do cliente)
export function useCart(slug) {
  const key = `dm:cart:${slug}`;
  const [items, setItems] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key)) || [];
      const merged = new Map();
      for (const item of saved) {
        const id = `${item.productId}:${item.imageId || 0}:0`;
        const old = merged.get(id);
        merged.set(id, { id, productId: item.productId, imageId: item.imageId || null, qty: Math.min(99, (old?.qty || 0) + (Number(item.qty) || 1)) });
      }
      return [...merged.values()];
    } catch { return []; }
  });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(items)); } catch { /* sem armazenamento: o carrinho vale só nesta visita */ } }, [key, items]);
  const idOf = (productId, imageId) => `${productId}:${imageId || 0}:0`;
  return {
    items,
    add: (productId, imageId, _priceOptionId, qty = 1) => setItems((l) => {
      const id = idOf(productId, imageId);
      const f = l.find((x) => x.id === id);
      return f ? l.map((x) => (x.id === id ? { ...x, qty: Math.min(99, x.qty + qty) } : x)) : [...l, { id, productId, imageId: imageId || null, qty: Math.min(99, qty) }];
    }),
    setQty: (id, qty) => setItems((l) => (qty < 1 ? l.filter((x) => x.id !== id) : l.map((x) => (x.id === id ? { ...x, qty: Math.min(99, qty) } : x)))),
    remove: (id) => setItems((l) => l.filter((x) => x.id !== id)),
    clear: () => setItems([]),
  };
}

// Por critério, aplica a faixa de maior limite alcançado; entre critérios, prevalece a última cadastrada.
const tierReached = (option, productQty, cartQty, cartCents) => option.scope === 'cart_quantity'
  ? (option.minQuantity || 1) <= cartQty
  : option.scope === 'cart_value'
    ? (option.minCartCents || 0) <= cartCents
    : (option.minQuantity || 1) <= productQty;
export const pickTier = (options, productQty, cartQty = productQty, cartCents = 0, basePriceCents = 0) =>
  selectDiscountPriceOption(options, (option) => tierReached(option, productQty, cartQty, cartCents), basePriceCents);
// Junta o carrinho com os dados atuais dos produtos (preço e imagem sempre vêm do cadastro).
export function priced(items, products) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const qtyByProduct = new Map();
  for (const item of items) qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) || 0) + item.qty);
  const cartQty = items.reduce((sum, item) => sum + item.qty, 0);
  const cartBaseCents = items.reduce((sum, item) => {
    const product = byId.get(item.productId);
    const image = product?.images.find((row) => row.id === item.imageId);
    return sum + (product ? (image?.priceCents ?? product.priceCents) * item.qty : 0);
  }, 0);
  const lines = [];
  for (const it of items) {
    const p = byId.get(it.productId);
    if (!p) continue;
    const img = p.images.find((i) => i.id === it.imageId) || null;
    const legacyMainImage = Boolean(it.imageId && p.mainImage?.id === it.imageId);
    const staleSelection = Boolean((it.imageId && !img && !legacyMainImage) || (p.images.length > 0 && !img));
    const baseUnit = img && img.priceCents !== null ? img.priceCents : p.priceCents;
    const priceOption = pickTier(p.priceOptions, qtyByProduct.get(p.id) || it.qty, cartQty, cartBaseCents, baseUnit);
    const upcoming = baseUnit > 0 ? upcomingPriceTiers(p.priceOptions, {
      productQuantity: qtyByProduct.get(p.id) || it.qty,
      cartQuantity: cartQty,
      cartSubtotalCents: cartBaseCents,
    }) : [];
    const unit = staleSelection ? 0 : priceOption ? priceOption.priceCents : baseUnit;
    const stockQuantity = img ? img.stockQuantity : p.stockQuantity;
    const reservedInCart = items.filter((item) => item.productId === p.id && (item.imageId === (img?.id || null) || (!img && item.imageId === p.mainImage?.id))).reduce((sum, item) => sum + item.qty, 0);
    const stockAvailable = p.stockEnabled ? Math.max(0, stockQuantity - reservedInCart) : 99;
    lines.push({ ...it, p, img, priceOption, upcoming, staleSelection, unit, total: unit * it.qty, stockAvailable, stockExceeded: p.stockEnabled && it.qty > stockQuantity });
  }
  return { lines, subtotal: lines.reduce((s, l) => s + l.total, 0), count: lines.reduce((s, l) => s + l.qty, 0), cartQty, cartBaseCents };
}

const Qty = ({ value, onChange, label, max = 99 }) => (
  <span className="cat-qty" role="group" aria-label={label}>
    <button type="button" onClick={() => onChange(value - 1)} aria-label="Diminuir">−</button>
    <span aria-live="polite">{value}</span>
    <button type="button" onClick={() => onChange(value + 1)} aria-label="Aumentar" disabled={value >= max}>+</button>
  </span>
);

// ---------------------------------------------------------------- início: busca, categorias e produtos
function ProductModal({ p, addLabel, onAdd, onClose, cartItems = [], products = [], theme, directOrder = false, storeWhatsapp = '', onDirectOrder, initialVariationId }) {
  const initialIndex = p.images.findIndex((image) => image.id === initialVariationId);
  const [idx, setIdx] = useState(initialIndex >= 0 ? initialIndex : 0);
  useEffect(() => { setIdx(initialIndex >= 0 ? initialIndex : 0); }, [p.id, initialVariationId]);
  const [qty, setQty] = useState(1);
  const selectedVariation = idx >= 0 ? p.images[idx] : null;
  const img = selectedVariation?.url ? selectedVariation : p.mainImage || p.images.find((image) => image.url) || selectedVariation || null;
  const productQty = cartItems.filter((item) => item.productId === p.id).reduce((sum, item) => sum + item.qty, 0) + qty;
  const cartQty = cartItems.reduce((sum, item) => sum + item.qty, 0) + qty;
  const productById = new Map(products.map((product) => [product.id, product]));
  const cartBaseCents = cartItems.reduce((sum, item) => {
    const product = productById.get(item.productId);
    const image = product?.images.find((row) => row.id === item.imageId);
    return sum + (product ? item.qty * (image?.priceCents ?? product.priceCents) : 0);
  }, 0) + qty * (img?.priceCents ?? p.priceCents);
  const baseUnit = selectedVariation && selectedVariation.priceCents !== null ? selectedVariation.priceCents : p.priceCents;
  const priceOption = pickTier(p.priceOptions, productQty, cartQty, cartBaseCents, baseUnit);
  const unit = priceOption ? priceOption.priceCents : baseUnit;
  const stockQuantity = selectedVariation ? selectedVariation.stockQuantity : p.images.length ? 99 : p.stockQuantity;
  const inCart = cartItems.filter((item) => item.productId === p.id && (item.imageId === (selectedVariation?.id || null) || (!selectedVariation && item.imageId === p.mainImage?.id))).reduce((sum, item) => sum + item.qty, 0);
  const maxQty = p.stockEnabled ? Math.max(0, stockQuantity - inCart) : 99;
  const phone = String(storeWhatsapp || '').replace(/\D/g, '');
  const whatsapp = phone.length === 10 || phone.length === 11 ? `55${phone}` : phone;
  const variationLabel = (image) => {
    const attributes = [image.color?.trim(), image.size?.trim()].filter(Boolean);
    const otherAttributes = (image.label || '').split(' · ')
      .map((part) => part.trim().replace(/^(?:Cor|Tamanho):\s*/i, ''))
      .filter((part) => part && !attributes.includes(part));
    return [...attributes, ...otherAttributes].join(' · ') || 'Variação';
  };
  const directMessage = [
    `Olá! Tenho interesse em: ${p.name}`,
    selectedVariation?.label ? `Variação: ${selectedVariation.label}` : '',
    `Quantidade: ${qty}`,
    `Valor unitário: ${unit > 0 ? brl(unit) : 'sob consulta'}`,
  ].filter(Boolean).join('\n');
  const directUrl = /^55\d{10,11}$/.test(whatsapp) ? `https://wa.me/${whatsapp}?text=${encodeURIComponent(directMessage)}` : '';
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    const releaseBodyScroll = lockBodyScroll();
    return () => { document.removeEventListener('keydown', onKey); releaseBodyScroll(); };
  }, [onClose]);
  return createPortal(
    <div className="cat-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cat-modal" style={themeVars(theme)} role="dialog" aria-modal="true" aria-label={p.name}>
        <button type="button" className="cat-x" onClick={onClose} aria-label="Fechar">×</button>
        <div className="cat-modal-img">
          {img?.url ? <img src={img.url} alt={p.name} loading="eager" fetchPriority="high" decoding="async" /> : <span className="cat-product-no-image">Sem imagem</span>}
        </div>
        <div className="cat-modal-body">
          <span className="pv-card-cat">{p.category}</span>
          <h2>{p.name}</h2>
          {p.images.length > 0 && (
            <div className="cat-vars" role="radiogroup" aria-label="Variação">
              {p.images.map((i, n) => (
                <button key={i.id} type="button" role="radio" aria-checked={n === idx} className={`cat-var${n === idx ? ' is-on' : ''}`} onClick={() => setIdx(n)}>
                  {i.url || p.mainImage?.url ? <img src={i.url || p.mainImage.url} alt="" loading="lazy" decoding="async" /> : <span className="cat-var-no-image" aria-hidden="true">—</span>}<span>{variationLabel(i)}</span>
                </button>
              ))}
            </div>
          )}
          {p.priceOptions.some((option) => option.priceCents !== 0) && <div className="cat-price-options" aria-label="Valores por quantidade">
            <strong>Descontos por quantidade</strong>
            {p.priceOptions.filter((option) => option.priceCents !== 0).map((option) => <span key={option.id}>{option.label} {option.scope === 'cart_value' ? `a partir de ${brl(option.minCartCents || 0)} no carrinho` : `a partir de ${option.minQuantity || 1} ${option.scope === 'cart_quantity' ? 'peças no carrinho' : 'peças deste produto'}`} — {option.priceCents === null ? 'Sob consulta' : `${brl(option.priceCents)} cada`}</span>)}
            <small>As faixas por valor consideram o subtotal dos itens antes da aplicação dessa faixa.</small>
          </div>}
          {p.description && <p className="cat-desc">{p.description}</p>}
          {p.images.length > 0 && idx < 0 && <small>Escolha uma variação para continuar.</small>}
          {p.stockEnabled && (!p.images.length || selectedVariation) && <small className={maxQty ? '' : 'cat-error'}>{maxQty ? `${maxQty} unidade(s) disponível(is) para adicionar` : 'Esta opção está sem estoque.'}</small>}
          <div className="cat-buy">
            <strong className="cat-price">{unit > 0 ? brl(unit) : 'Sob consulta'}</strong>
            {maxQty > 0 && <Qty value={qty} onChange={(n) => setQty(Math.max(1, Math.min(maxQty, n)))} label="Quantidade" />}
          </div>
          {directOrder ? (
            <a className={`cat-btn${!directUrl || maxQty < 1 || (p.images.length > 0 && !selectedVariation) ? ' is-disabled' : ''}`}
              href={directUrl || undefined} target="_blank" rel="noopener noreferrer"
              aria-disabled={!directUrl || maxQty < 1 || (p.images.length > 0 && !selectedVariation)}
              onClick={(event) => {
                if (!directUrl || maxQty < 1 || (p.images.length > 0 && !selectedVariation)) { event.preventDefault(); return; }
                onDirectOrder?.();
              }}>
              {directUrl ? addLabel : 'Configure o WhatsApp da loja'}
            </a>
          ) : (
            <button type="button" className="cat-btn" disabled={maxQty < 1 || (p.images.length > 0 && !selectedVariation)} onClick={() => { onAdd(p, selectedVariation, qty); onClose(); }}>{addLabel}</button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------- elementos do catálogo (busca e produtos são colocados na página pelo usuário)
const CatCtx = createContext(null);
const sortBR = (a, b) => a.localeCompare(b, 'pt-BR');

// Compartilha busca, categoria e carrinho entre os elementos "Busca" e "Produtos" da mesma página.
export function CatalogScope({ doc, products, shop, mode, filter, onFilterChange, children }) {
  const { q, cat } = filter;
  const claimedProductLink = useRef(false);
  const sharedProductId = useMemo(() => {
    const productId = Number(new URLSearchParams(window.location.search).get('produto'));
    return Number.isSafeInteger(productId) && productId > 0 ? productId : null;
  }, []);
  const claimProductLink = useCallback(() => {
    if (claimedProductLink.current) return false;
    claimedProductLink.current = true;
    return true;
  }, []);
  const setQ = (value) => onFilterChange((current) => ({ ...current, q: value }));
  const setCat = (value) => onFilterChange((current) => ({ ...current, cat: value }));
  const value = useMemo(() => ({
    catalog: doc.catalog, theme: doc.theme, products: products || [], shop, mode, q, setQ, cat, setCat,
    sharedProductId, claimProductLink,
  }), [doc.catalog, doc.theme, products, shop, mode, q, cat, sharedProductId, claimProductLink]);
  return <CatCtx.Provider value={value}>{children}</CatCtx.Provider>;
}

export function CatSearchView({ el, mode }) {
  const ctx = useContext(CatCtx);
  const products = ctx?.catalog?.display === 'selected'
    ? ctx.products.filter((p) => ctx.catalog.selectedProductIds.includes(p.id))
    : ctx?.products;
  const categories = useMemo(() => [...new Set((products || []).map((p) => p.category))].sort(sortBR), [products]);
  if (!ctx) return null;
  const { catalog, q, setQ, cat, setCat } = ctx;
  const only = catalog?.display === 'only' && catalog.onlyCategory ? catalog.onlyCategory : '';
  const edit = mode === 'edit';
  const showChips = el.showCategories && !only && categories.length > 0;
  return (
    <div className="cg-tools" style={{ pointerEvents: edit ? 'none' : undefined }}>
      {el.showSearch && <input className="cat-search" type="search" placeholder={el.placeholder || 'Buscar produtos'} value={q} readOnly={edit} tabIndex={edit ? -1 : undefined} onChange={(e) => setQ(e.target.value)} aria-label="Buscar produtos" />}
      {showChips && (
        <div className="cat-chips" role="group" aria-label="Categorias">
          <button type="button" tabIndex={edit ? -1 : undefined} className={`cat-chip${!cat ? ' is-on' : ''}`} onClick={() => setCat('')}>Todas</button>
          {categories.map((c) => <button key={c} type="button" tabIndex={edit ? -1 : undefined} className={`cat-chip${cat === c ? ' is-on' : ''}`} onClick={() => setCat(c)}>{c}</button>)}
        </div>
      )}
      {!el.showSearch && !showChips && edit && <p className="cat-empty">Ative a busca ou as categorias no painel.</p>}
    </div>
  );
}

export function CatGridView({ el, device, mode }) {
  const ctx = useContext(CatCtx);
  const [open, setOpen] = useState(null);
  const [copiedProductId, setCopiedProductId] = useState(null);
  const copiedTimer = useRef(null);
  const [visibleCount, setVisibleCount] = useState(24);
  const loadMoreRef = useRef(null);
  const toast = useToast();
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  const { catalog: cfg = {}, theme, products = [], shop, q = '', cat = '' } = ctx || {};
  const edit = mode === 'edit';
  const m = catgridMetrics(el, device, products, cfg);
  const only = cfg.display === 'only' && cfg.onlyCategory ? cfg.onlyCategory : '';
  const selected = cfg.display === 'selected' ? new Set(cfg.selectedProductIds || []) : null;
  const t = q.trim().toLowerCase();
  const shown = products.filter((p) => (!only || p.category === only)
    && (!selected || selected.has(p.id))
    && (!cat || p.category === cat)
    && (!t || p.name.toLowerCase().includes(t)
      || p.category.toLowerCase().includes(t)
      || String(p.description || '').toLowerCase().includes(t)
      || catalogBarcodePrefixMatches(p.barcode, t)
      || (p.images || []).some((image) => catalogBarcodePrefixMatches(image.barcode, t))));
  const groups = cfg.display !== 'category'
    ? [{ title: '', list: [...shown].sort((a, b) => sortBR(a.name, b.name)) }]
    : [...shown.reduce((map, p) => map.set(p.category, [...(map.get(p.category) || []), p]), new Map()).entries()].sort((a, b) => sortBR(a[0], b[0])).map(([title, list]) => ({ title, list }));
  const selectedKey = selected ? [...selected].sort((a, b) => a - b).join(',') : '';
  useEffect(() => {
    if (edit || !ctx?.sharedProductId || !ctx.claimProductLink()) return;
    const product = products.find((candidate) => candidate.id === ctx.sharedProductId);
    if (product) setOpen({ product });
  }, [ctx, edit, products]);
  useEffect(() => {
    setVisibleCount(24);
  }, [products, q, cat, cfg.display, only, selectedKey]);
  const shownCount = edit ? shown.length : Math.min(visibleCount, shown.length);
  let remaining = shownCount;
  const visibleGroups = groups.map((group) => {
    const list = group.list.slice(0, remaining);
    remaining -= list.length;
    return { ...group, list };
  }).filter((group) => group.list.length);
  const priorityProductIds = new Set(visibleGroups.flatMap((group) => group.list).slice(0, 3).map((product) => product.id));
  useEffect(() => {
    const button = loadMoreRef.current;
    if (edit || shownCount >= shown.length || !button || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisibleCount((count) => Math.min(shown.length, count + 24));
      }
    }, { rootMargin: '700px 0px' });
    observer.observe(button);
    return () => observer.disconnect();
  }, [edit, shown.length, shownCount]);
  if (!ctx) return null;
  const pixelOn = Boolean(shop?.pixelOn);
  const add = (p, img, qty) => {
    shop?.cart?.add(p.id, img?.id || null, null, qty);
    const baseUnit = img && img.priceCents !== null ? img.priceCents : p.priceCents;
    const tier = pickTier(p.priceOptions, qty, qty, 0, baseUnit);
    const unit = tier ? tier.priceCents : baseUnit;
    if (pixelOn) track('AddToCart', { value: (unit * qty) / 100, name: p.name, id: p.id });
  };
  const directOrder = cfg.orderMode === 'direct';
  const trackDirectOrder = () => { if (pixelOn) track('Contact'); };
  const view = (p, variationId) => { setOpen({ product: p, variationId }); if (pixelOn) track('ViewContent', { value: minPrice(p) / 100, name: p.name, id: p.id }); };
  const shareProduct = async (product) => {
    const url = catalogProductUrl(window.location.href, product.id, cfg.cartLink);
    if (await copyText(url)) {
      setCopiedProductId(product.id);
      toast('Link do produto copiado.');
      clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopiedProductId(null), TOAST_DURATION_MS);
    } else {
      toast('Não foi possível copiar o link do produto.', 'error');
    }
  };
  const closeProduct = () => {
    setOpen(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has('produto')) {
      url.searchParams.delete('produto');
      window.history.replaceState(window.history.state, '', url.href);
    }
  };
  return (
    <div className="cg-groups" style={{ gap: m.groupGap, pointerEvents: edit ? 'none' : undefined }}>
      {!shown.length ? <p className="cat-empty">{products.length ? 'Nenhum produto encontrado.' : edit ? 'Cadastre produtos na aba Produtos/Serviços para vê-los aqui.' : 'Em breve novidades por aqui.'}</p> : visibleGroups.map((g) => (
        <div key={g.title || 'all'}>
          {g.title && <h2 className="cg-title" style={{ height: m.titleH, lineHeight: `${m.titleH}px` }}>{g.title}</h2>}
          <div className="cg-grid" style={{ gridTemplateColumns: `repeat(${m.cols}, minmax(0, 1fr))`, gridAutoRows: m.cardH, gap: m.gap }}>
            {g.list.map((p) => (
              <div key={p.id} className="cat-card" onClick={(event) => {
                if (!edit && !event.target.closest('button')) view(p);
              }}>
                <ProductCard p={p} cardStyle={cfg.cardStyle} card={cfg.card} zoomImage={!edit} showAllPriceOptions imagePriority={!edit && priorityProductIds.has(p.id)} onColorSelect={!edit ? (variationId) => view(p, variationId) : undefined}
                  action={edit
                    ? <span className="pv-card-btn">{directOrder ? 'Pedir pelo WhatsApp' : cfg.addLabel}</span>
                    : <button type="button" className="pv-card-btn" onClick={() => view(p)}>{directOrder ? 'Pedir pelo WhatsApp' : cfg.addLabel}</button>}
                  shareAction={!edit && <button type="button" className={`cat-card-share${copiedProductId === p.id ? ' is-copied' : ''}`} aria-label={copiedProductId === p.id ? 'Link copiado' : `Copiar link de ${p.name}`} title={copiedProductId === p.id ? 'Link copiado' : `Copiar link de ${p.name}`} onClick={(event) => { event.stopPropagation(); shareProduct(p); }}>
                    <IconSvg name="share" size={18} />
                  </button>} />
              </div>
            ))}
          </div>
        </div>
      ))}
      {!edit && shownCount < shown.length && <div className="cg-load-more">
        <small>Exibindo {shownCount} de {shown.length} produtos</small>
        <button ref={loadMoreRef} type="button" className="cat-btn" onClick={() => setVisibleCount((count) => Math.min(shown.length, count + 24))}>Carregar mais produtos</button>
      </div>}
      {open && !edit && <ProductModal
        p={open.product}
        initialVariationId={open.variationId}
        addLabel={cfg.addLabel}
        onAdd={add}
        onClose={closeProduct}
        cartItems={shop?.cart?.items || []}
        products={products}
        theme={theme}
        directOrder={directOrder}
        storeWhatsapp={shop?.whatsapp}
        onDirectOrder={trackDirectOrder}
      />}
    </div>
  );
}

// Barra fixa "Ver carrinho" da página pública do catálogo.
export function CartBar({ products, cart, onOpenCart }) {
  const { count, subtotal } = priced(cart.items, products);
  if (!count) return null;
  return (
    <button type="button" className="cat-cartbar" onClick={onOpenCart}>
      <IconSvg name="cart" size={20} /><span>Ver carrinho ({count})</span><strong>{brl(subtotal)}</strong>
    </button>
  );
}

// ---------------------------------------------------------------- carrinho e finalização
const cepMask = (v) => { const d = v.replace(/\D/g, '').slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };
const TYPES = [['retirada', 'Retirada', 'Retire o pedido no endereço da loja.'], ['motoboy', 'Motoboy', 'Entrega na sua cidade por motoboy.'], ['excursao', 'Excursão', 'Você informa o galpão; o frete é combinado com a loja.'], ['correios', 'Correios', 'Envio pelos Correios (PAC, SEDEX...).']];
const loadCustomer = (slug) => {
  try {
    const value = JSON.parse(localStorage.getItem(`dm:checkout:${slug}`));
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
};

export function CartPage({ doc, products, store, slug, cart, onBack, pixelOn }) {
  const cfg = doc.catalog;
  const { lines, subtotal } = priced(cart.items, products);
  const excursionShipping = Number(store.excursion?.fixedCents) > 0 ? Number(store.excursion.fixedCents) : null;
  const whatsappCheckoutEnabled = store.whatsappCheckoutEnabled !== false && Boolean(store.whatsapp);
  const enabled = TYPES.filter(([key]) => (key === 'excursao' ? store.excursion : key === 'retirada' ? store.pickup : store[key])?.enabled);
  const [saved] = useState(() => loadCustomer(slug));
  const skipNextSave = useRef(false);
  const [customerRevision, setCustomerRevision] = useState(0);
  const [name, setName] = useState(saved.name || '');
  const [phone, setPhone] = useState(saved.phone || '');
  const [customerDocument, setCustomerDocument] = useState(() => maskCPF(saved.customerDocument || ''));
  const cpfInputRef = useRef(null);
  const savedPhoneDigits = String(saved.phone || '').replace(/\D/g, '');
  const [type, setType] = useState(enabled.some(([key]) => key === saved.type) ? saved.type : enabled[0]?.[0] || '');
  const [exc, setExc] = useState(saved.exc || { warehouse: '', city: '', address: '' });
  const [addr, setAddr] = useState(saved.addr || { zip: '', street: '', number: '', district: '', city: '', state: '', complement: '' });
  const [quote, setQuote] = useState(null); // { options, provider }
  const [serviceId, setServiceId] = useState('');
  const [quoting, setQuoting] = useState(false);
  const [quoteErr, setQuoteErr] = useState('');
  const [notes, setNotes] = useState(() => {
    try {
      const key = `dm:modal-result:${slug}`;
      const result = localStorage.getItem(key) || '';
      if (result) localStorage.removeItem(key);
      return result;
    } catch { return ''; }
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [serviceRecipientPhone, setServiceRecipientPhone] = useState(store.serviceRecipients?.[0]?.phone || '');
  const [paymentMethod, setPaymentMethod] = useState(whatsappCheckoutEnabled ? 'whatsapp' : 'online');
  const [paymentProvider, setPaymentProvider] = useState(store.paymentMethods?.[0] || 'infinitepay');
  const [paymentReturn, setPaymentReturn] = useState(() => {
    const qs = new URLSearchParams(window.location.search);
    return qs.get('payment') === 'return' && qs.get('order') ? { code: qs.get('order'), paid: false, query: Object.fromEntries(qs.entries()) } : null;
  });
  const [step, setStep] = useState(0);
  const tracked = useRef(false);
  const clearSavedCustomer = () => {
    try { localStorage.removeItem(`dm:checkout:${slug}`); } catch { /* Dados locais indisponíveis. */ }
    skipNextSave.current = true;
    setCustomerRevision((revision) => revision + 1);
    setName('');
    setPhone('');
    setCustomerDocument('');
    setType(enabled[0]?.[0] || '');
    setExc({ warehouse: '', city: '', address: '' });
    setAddr({ zip: '', street: '', number: '', district: '', city: '', state: '', complement: '' });
  };

  useEffect(() => {
    if (skipNextSave.current) {
      skipNextSave.current = false;
      return;
    }
    try { localStorage.setItem(`dm:checkout:${slug}`, JSON.stringify({ name, phone, customerDocument, type, exc, addr })); } catch { /* Dados mantidos apenas durante esta visita. */ }
  }, [slug, name, phone, customerDocument, type, exc, addr, customerRevision]);
  useEffect(() => { if (pixelOn && lines.length && !tracked.current) { tracked.current = true; track('InitiateCheckout', { value: subtotal / 100 }); } }, [pixelOn, lines.length, subtotal]);
  useEffect(() => { setQuote(null); setQuoteErr(''); setServiceId(''); }, [type, addr.zip, addr.street, addr.city, addr.number, subtotal]);
  useEffect(() => {
    if (!whatsappCheckoutEnabled) {
      setPaymentMethod('online');
      return;
    }
    if (type === 'excursao' && excursionShipping === null) setPaymentMethod('whatsapp');
  }, [type, excursionShipping, whatsappCheckoutEnabled]);
  useEffect(() => {
    if (!paymentReturn?.code) return undefined;
    let active = true;
    const check = async () => {
      try {
        const qs = new URLSearchParams(paymentReturn.query);
        const result = await api.get(`/public/catalog/payment-status/${encodeURIComponent(slug)}/${encodeURIComponent(paymentReturn.code)}?${qs}`);
        if (active) {
          if (result.paid) cart.clear();
          setPaymentReturn((current) => ({ ...current, ...result, error: '' }));
          if (result.paid && timer) clearInterval(timer);
        }
      } catch (e) {
        if (active) setPaymentReturn((current) => ({ ...current, error: e.message }));
      }
    };
    const timer = setInterval(check, 5000);
    check();
    return () => { active = false; clearInterval(timer); };
  }, [slug, paymentReturn?.code]);

  const setA = (k) => (e) => setAddr((a) => ({ ...a, [k]: e.target.value }));
  const setCustomerPhone = (e) => {
    const nextPhone = maskPhone(e.target.value);
    const nextDigits = nextPhone.replace(/\D/g, '');
    if (nextDigits.length >= 10 && nextDigits !== savedPhoneDigits) setCustomerDocument('');
    setPhone(nextPhone);
  };

  async function fillZip(zip) {
    const d = zip.replace(/\D/g, '');
    if (d.length !== 8) return;
    try {
      const { address } = await api.get(`/public/cep/${d}`);
      setAddr((a) => ({ ...a, street: a.street || address.street, district: a.district || address.district, city: a.city || address.city, state: a.state || address.state }));
    } catch (e) { setQuoteErr(e.message); }
  }

  async function calc() {
    setQuoting(true); setQuoteErr('');
    try {
      const body = { u: slug, type, subtotalCents: subtotal, ...(type === 'correios' ? { zip: addr.zip } : addr) };
      const r = await api.post('/public/catalog/shipping/quote', body);
      setQuote(r);
      setServiceId(r.options[0]?.id || '');
      if (type === 'motoboy') setAddr((a) => ({ ...a, street: a.street || r.address.street || '', district: a.district || r.address.district || '', city: a.city || r.address.city || '', state: a.state || r.address.state || '' }));
    } catch (e) { setQuoteErr(e.message); } finally { setQuoting(false); }
  }

  const option = quote?.options.find((o) => o.id === serviceId) || null;
  const shipping = type === 'excursao' ? excursionShipping : option?.priceCents ?? null;
  const total = subtotal + (shipping || 0);
  const needsQuote = type === 'motoboy' || type === 'correios';
  const feeToArrange = (type === 'excursao' && shipping === null)
    || (type === 'motoboy' && Boolean(option) && shipping === null);
  const onlineProviders = feeToArrange ? [] : store.paymentMethods || [];
  const paymentChoiceAvailable = (paymentMethod === 'whatsapp' && whatsappCheckoutEnabled)
    || (paymentMethod === 'online' && onlineProviders.includes(paymentProvider));
  const customerChoosesService = store.serviceRouting === 'customer_choice' && whatsappCheckoutEnabled;
  const selectedServiceRecipient = store.serviceRecipients?.find((recipient) => recipient.phone === serviceRecipientPhone);
  const zipOk = addr.zip.replace(/\D/g, '').length === 8;
  const canQuote = type === 'correios' ? zipOk : zipOk || (addr.street.trim() && addr.city.trim());

  async function submit(e) {
    e?.preventDefault();
    setError('');
    if (!lines.length) return setError('O carrinho está vazio.');
    if (lines.some((line) => line.stockExceeded)) return setError('A quantidade de algum item ultrapassa o estoque disponível. Ajuste o carrinho antes de finalizar.');
    if (name.trim().length < 2) return setError('Informe o seu nome.');
    if (phone.replace(/\D/g, '').length < 10) return setError('Informe o seu telefone com DDD.');
    if (!type) return setError('Escolha a forma de entrega.');
    if (type === 'retirada' && !store.pickup?.enabled) return setError('A retirada não está disponível nesta loja.');
    if (type === 'excursao' && (exc.warehouse.trim().length < 2 || exc.city.trim().length < 2 || exc.address.trim().length < 3)) return setError('Excursão: informe o nome da Excursão, a cidade e o endereço do galpão.');
    if (type === 'motoboy' && !canQuote) return setError('Motoboy: informe o CEP ou o endereço de entrega.');
    if (type === 'correios' && !isValidCPF(customerDocument)) return setError('Correios: informe um CPF válido do cliente.');
    if (type === 'correios' && !zipOk) return setError('Correios: informe o CEP de destino.');
    if (type === 'correios' && !String(addr.number || '').trim()) return setError('Correios: informe o número do endereço de entrega.');
    if (needsQuote && !option) return setError('Calcule o frete antes de finalizar.');
    if (paymentMethod === 'whatsapp' && !whatsappCheckoutEnabled) return setError('A finalização pelo WhatsApp está desativada. Escolha InfinitePay.');
    if (customerChoosesService && !selectedServiceRecipient) return setError('Escolha uma vendedora para continuar.');
    if (paymentMethod === 'online' && (feeToArrange || !store.paymentMethods?.includes(paymentProvider))) return setError('O frete a combinar precisa ser acertado com a loja antes de finalizar com InfinitePay.');
    if (!paymentChoiceAvailable) return setError('Escolha uma forma de pagamento disponível para finalizar o pedido.');
    setBusy(true);
    try {
      const delivery = type === 'retirada' ? { type }
        : type === 'excursao' ? { type, ...exc }
          : type === 'motoboy' ? { type, ...addr }
            : { type, zip: addr.zip, number: addr.number, complement: addr.complement, serviceId };
      const r = await api.post(`/webhooks/orders/${encodeURIComponent(slug)}`, {
        customer: { name, phone, document: customerDocument }, delivery, notes, paymentMethod, paymentProvider: paymentMethod === 'online' ? paymentProvider : undefined,
        serviceRecipientPhone: customerChoosesService ? serviceRecipientPhone : undefined,
        items: lines.map((l) => ({ productId: l.productId, imageId: l.imageId, qty: l.qty })),
      });
      if (paymentMethod === 'online' && r.checkoutUrl) {
        window.location.assign(r.checkoutUrl);
        return;
      }
      if (pixelOn && paymentMethod === 'whatsapp') track('Purchase', { value: r.order.totalCents / 100, transaction: r.order.code });
      cart.clear();
      setDone({ ...r, paymentError: paymentMethod === 'online' ? r.paymentError || 'O link de pagamento não foi gerado.' : '' });
      window.scrollTo({ top: 0 });
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  if (done) {
    return (
      <section className="cat-cart cat-done">
        <div className="cat-doneicon"><IconSvg name="check-circle" size={56} color="var(--p)" /></div>
        <h1>{done.paymentError ? 'Pedido registrado, pagamento pendente' : 'Pedido enviado!'}</h1>
        <p>Seu pedido <strong>#{done.order.code}</strong> foi registrado. Total: <strong>{brl(done.order.totalCents)}</strong>{['excursao', 'motoboy'].includes(done.order.deliveryType) && !done.order.shippingCents ? ' + frete a combinar' : ''}.</p>
        {done.paymentError && <p className="cat-error">{done.paymentError} O pedido ainda não está pago; tente novamente ou fale com a loja.</p>}
        <p className="cat-muted">A loja vai entrar em contato pelo telefone informado.</p>
        {done.whatsappUrl && <a className="cat-btn" href={done.whatsappUrl} target="_blank" rel="noopener noreferrer" onClick={() => pixelOn && track('Contact')}>Enviar o pedido pelo WhatsApp</a>}
        <button type="button" className="cat-btn cat-btn-ghost" onClick={onBack}>Voltar ao catálogo</button>
      </section>
    );
  }

  if (paymentReturn) {
    const providerLabel = 'InfinitePay';
    return (
      <section className="cat-cart cat-done">
        <div className="cat-doneicon"><IconSvg name={paymentReturn.paid ? 'check-circle' : 'clock'} size={56} color="var(--p)" /></div>
        <h1>{paymentReturn.paid ? 'Pagamento confirmado' : 'Confirmando pagamento'}</h1>
        <p>Pedido <strong>#{paymentReturn.code}</strong>: {paymentReturn.paid ? `pagamento confirmado pelo ${providerLabel}.` : 'aguardando confirmação segura do provedor. Esta página consulta o status diretamente no servidor.'}</p>
        {paymentReturn.paid && paymentReturn.paymentId && <p className="cat-muted">ID do pagamento: <strong>{paymentReturn.paymentId}</strong></p>}
        {paymentReturn.paid && paymentReturn.proofUrl && <a className="cat-btn" href={paymentReturn.proofUrl} download={`comprovante-${paymentReturn.code}`}>Baixar comprovante</a>}
        {paymentReturn.error && <p className="cat-muted">{paymentReturn.error} Atualize esta página para consultar novamente.</p>}
        <button type="button" className="cat-btn cat-btn-ghost" onClick={onBack}>Voltar ao catálogo</button>
      </section>
    );
  }

  const minimumItems = Number(store.checkout?.minItems) || 1;
  const minimumSubtotal = Number(store.checkout?.minSubtotalCents) || 0;
  const itemCount = lines.reduce((total, line) => total + line.qty, 0);
  const itemsMet = itemCount >= minimumItems;
  const subtotalMet = subtotal >= minimumSubtotal;
  const meetsMinimum = itemsMet && subtotalMet;
  const progress = Math.round(Math.min(1, minimumItems > 0 ? itemCount / minimumItems : 1, minimumSubtotal > 0 ? subtotal / minimumSubtotal : 1) * 100);
  const STEPS = ['Carrinho', 'Seus dados', 'Entrega', 'Pagamento', 'Revisão'];
  const STEP_HINTS = ['Confira os itens e as quantidades.', 'Diga quem está fazendo o pedido.', 'Escolha como quer receber.', whatsappCheckoutEnabled ? 'Escolha WhatsApp ou pagamento online.' : 'Finalize o pedido pela InfinitePay.', 'Confirme tudo e finalize.'];
  const stepError = (n) => {
    if (n === 0) return !lines.length ? 'O carrinho está vazio.' : !meetsMinimum ? 'Continue adicionando itens para atingir o mínimo do pedido.' : lines.some((l) => l.staleSelection) ? 'Uma opção mudou. Remova e adicione o item novamente.' : lines.some((l) => l.stockExceeded) ? 'A quantidade de algum item ultrapassa o estoque disponível. Ajuste o carrinho.' : '';
    if (n === 1) return name.trim().length < 2 ? 'Informe o seu nome.' : phone.replace(/\D/g, '').length < 10 ? 'Informe o seu telefone com DDD.' : '';
    if (n === 2) {
      if (!type) return 'Escolha a forma de entrega.';
      if (type === 'excursao' && (exc.warehouse.trim().length < 2 || exc.city.trim().length < 2 || exc.address.trim().length < 3)) return 'Excursão: informe o nome da Excursão, a cidade e o endereço do galpão.';
      if (type === 'motoboy' && !canQuote) return 'Motoboy: informe o CEP ou o endereço de entrega.';
      if (type === 'correios' && !isValidCPF(customerDocument)) return 'Correios: informe um CPF válido do cliente.';
      if (type === 'correios' && !zipOk) return 'Correios: informe o CEP de destino.';
      if (type === 'correios' && !String(addr.number || '').trim()) return 'Correios: informe o número do endereço de entrega.';
      if (needsQuote && !option) return 'Calcule o frete e escolha uma opção para continuar.';
    }
    if (n === 3 && paymentMethod === 'whatsapp' && !whatsappCheckoutEnabled) return 'A finalização pelo WhatsApp está desativada. Escolha InfinitePay.';
    if (n === 3 && customerChoosesService && !selectedServiceRecipient) return 'Escolha uma vendedora para o atendimento.';
    if (n === 3 && paymentMethod === 'online' && (((type === 'excursao' || type === 'motoboy') && shipping === null) || !store.paymentMethods?.includes(paymentProvider))) return (type === 'excursao' || type === 'motoboy') && shipping === null
      ? 'O frete a combinar precisa ser acertado com a loja antes de finalizar com InfinitePay.'
      : 'Escolha um provedor de pagamento online conectado para esta entrega.';
    if (n === 3 && !paymentChoiceAvailable) return 'Conecte a InfinitePay nas configurações do catálogo para receber pedidos online.';
    return '';
  };
  const goTo = (n) => { setStep(n); setError(''); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const next = () => {
    for (let n = 0; n <= step; n++) {
      const msg = stepError(n);
      if (msg) {
        if (n !== step) goTo(n);
        setError(msg);
        if (n === 2 && type === 'correios' && !isValidCPF(customerDocument)) {
          requestAnimationFrame(() => {
            cpfInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            cpfInputRef.current?.focus();
          });
        }
        return;
      }
    }
    goTo(step + 1);
  };
  const onSubmit = (e) => { e.preventDefault(); if (step < STEPS.length - 1) next(); else submit(); };
  const typeLabel = TYPES.find(([key]) => key === type)?.[1] || '';
  return (
    <section className={`cat-cart is-${cfg.cartLayout || 'standard'}`}>
      <button type="button" className="cat-back" onClick={onBack}>← Continuar comprando</button>
      <h1>{cfg.cartTitle}</h1>
      {cfg.cartButtonLabel && cfg.cartButtonUrl && <a className="cat-btn cat-btn-custom" href={cfg.cartButtonUrl} target="_blank" rel="noopener noreferrer">{cfg.cartButtonLabel}</a>}
      {!lines.length ? <p className="cat-empty">Seu carrinho está vazio.</p> : (
        <form className="cat-form" onSubmit={onSubmit} noValidate>
          <ol className="cat-steps" aria-label="Etapas do pedido">
            {STEPS.map((label, n) => (
              <li key={label} className={n === step ? 'is-on' : n < step ? 'is-done' : ''}>
                <button type="button" disabled={n > step} onClick={() => goTo(n)} aria-current={n === step ? 'step' : undefined}><b>{n < step ? '✓' : n + 1}</b><span>{label}</span></button>
              </li>
            ))}
          </ol>
          <div className="cat-stepbar" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1}><span style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div>
          <p className="cat-stephead"><strong>Etapa {step + 1} de {STEPS.length}: {STEPS[step]}</strong><span>{STEP_HINTS[step]}</span></p>
          {step > 0 && <p className="cat-minisum"><span>{itemCount} {itemCount === 1 ? 'item' : 'itens'} · {brl(subtotal)}</span><button type="button" onClick={() => goTo(0)}>Editar itens</button></p>}
          {step === 0 && <>
          <ul className="cat-lines">
            {lines.map((l) => (
              <li key={l.id}>
                <span className="cat-line-img">{(l.img?.url || l.p.mainImage?.url || l.p.images.find((image) => image.url)?.url) && <img src={l.img?.url || l.p.mainImage?.url || l.p.images.find((image) => image.url).url} alt="" loading="lazy" decoding="async" />}</span>
                <span className="cat-line-info"><strong>{l.p.name}</strong>{l.img?.label && <small>{l.img.label}</small>}{l.priceOption && <small>{l.priceOption.label} · {l.priceOption.scope === 'cart_value' ? `carrinho a partir de ${brl(l.priceOption.minCartCents)}` : `a partir de ${l.priceOption.minQuantity || 1} ${l.priceOption.scope === 'cart_quantity' ? 'itens no carrinho' : 'un. deste produto'}`}</small>}{l.upcoming.map((tier) => <small key={tier.id} className="cat-tier-hint">{tier.scope === 'cart_value' ? `Faltam ${brl(tier.remaining)} no carrinho` : `Faltam ${tier.remaining} ${tier.scope === 'cart_quantity' ? (tier.remaining === 1 ? 'item no carrinho' : 'itens no carrinho') : (tier.remaining === 1 ? 'unidade deste produto' : 'unidades deste produto')}`} para o desconto {tier.label} ({brl(tier.priceCents)} cada)</small>)}{l.p.stockEnabled && <small>{l.stockExceeded ? 'Quantidade acima do estoque disponível.' : `${l.img ? l.img.stockQuantity : l.p.stockQuantity} em estoque`}</small>}{l.staleSelection ? <small className="cat-error">Esta opção mudou. Remova e adicione o item novamente.</small> : <small>{l.unit > 0 ? `${brl(l.unit)} cada` : 'Sob consulta'}</small>}</span>
                <Qty value={l.qty} onChange={(n) => cart.setQty(l.id, n)} max={l.p.stockEnabled ? (l.img ? l.img.stockQuantity : l.p.stockQuantity) : 99} label={`Quantidade de ${l.p.name}`} />
                <strong className="cat-line-total">{brl(l.total)}</strong>
                <button type="button" className="cat-line-x" onClick={() => cart.remove(l.id)} aria-label={`Remover ${l.p.name}`}>×</button>
              </li>
            ))}
          </ul>
          <div className="cat-totals"><span className="cat-grand">Subtotal <strong>{brl(subtotal)}</strong></span></div>
          {!meetsMinimum && <div className="cat-checkout-progress" role="status" aria-live="polite">
            <div className="cat-checkout-progress-head"><strong>Quase lá!</strong></div>
            <div className="cat-progress-track"><span style={{ width: `${progress}%` }} /></div>
            <ul>
              {!itemsMet && <li>Adicione mais {minimumItems - itemCount} {minimumItems - itemCount === 1 ? 'item' : 'itens'} para atingir o mínimo de {minimumItems}.</li>}
              {!subtotalMet && <li>Faltam {brl(minimumSubtotal - subtotal)} para atingir o valor mínimo.</li>}
            </ul>
          </div>}
          </>}

          {step === 1 && <>
          <h2>Seus dados</h2>
          <p className="cat-saved-hint">Seus dados de contato, endereço e CPF são salvos apenas neste aparelho para agilizar os próximos pedidos. <button type="button" onClick={clearSavedCustomer}>Apagar dados salvos</button></p>
          <div className="cat-fields">
            <label><span>Nome *</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" /></label>
            <label><span>Telefone (WhatsApp) *</span><input value={phone} onChange={setCustomerPhone} inputMode="tel" placeholder="(85) 99999-9999" autoComplete="tel" /></label>
          </div>

          </>}

          {step === 2 && <>
          <h2>Entrega</h2>
          {!enabled.length ? <p className="cat-error">Esta loja ainda não configurou as formas de entrega. Fale com a loja pelo WhatsApp.</p> : (
            <div className="cat-types" role="radiogroup" aria-label="Forma de entrega">
              {enabled.map(([k, label, hint]) => (
                <label key={k} className={`cat-type${type === k ? ' is-on' : ''}`}>
                  <input type="radio" name="delivery" checked={type === k} onChange={() => setType(k)} />
                  <strong>{label}</strong><small>{hint}</small>
                  {k === 'retirada' && <em className="cat-type-tag">Sem frete</em>}
                </label>
              ))}
            </div>
          )}

          {type === 'retirada' && <div className="cat-pickup-info"><IconSvg name="map-pin" size={22} /><span><strong>{store.pickup?.name || store.storeName || 'Retirada na loja'}</strong><small>{store.pickup?.address}</small></span></div>}
          {type === 'excursao' && (
            <div className="cat-fields">
              <label><span>Nome da Excursão *</span><input value={exc.warehouse} onChange={(e) => setExc({ ...exc, warehouse: e.target.value })} maxLength={120} /></label>
              <label><span>Sua Cidade *</span><input value={exc.city} onChange={(e) => setExc({ ...exc, city: e.target.value })} maxLength={80} /></label>
              <label className="wide"><span>Endereço do galpão *</span><input value={exc.address} onChange={(e) => setExc({ ...exc, address: e.target.value })} maxLength={200} /></label>
            </div>
          )}

          {needsQuote && (
            <>
              <div className="cat-fields">
                <label><span>{type === 'correios' ? 'CEP de destino *' : 'CEP'}</span>
                  <input value={addr.zip} onChange={(e) => { const v = cepMask(e.target.value); setAddr((a) => ({ ...a, zip: v })); if (type === 'motoboy' && v.replace(/\D/g, '').length === 8) fillZip(v); }} inputMode="numeric" placeholder="00000-000" autoComplete="postal-code" />
                </label>
                {type === 'motoboy' && (
                  <>
                    <label className="wide"><span>Rua</span><input value={addr.street} onChange={setA('street')} maxLength={120} autoComplete="address-line1" /></label>
                    <label><span>Número</span><input value={addr.number} onChange={setA('number')} maxLength={20} /></label>
                    <label><span>Bairro</span><input value={addr.district} onChange={setA('district')} maxLength={80} /></label>
                    <label><span>Cidade</span><input value={addr.city} onChange={setA('city')} maxLength={80} /></label>
                    <label><span>Estado</span><input value={addr.state} onChange={(e) => setAddr((a) => ({ ...a, state: e.target.value.toUpperCase().slice(0, 2) }))} maxLength={2} /></label>
                  </>
                )}
                {type === 'correios' && (
                  <>
                    <label className="wide"><span>CPF do cliente *</span><input ref={cpfInputRef} value={customerDocument} onChange={(e) => setCustomerDocument(maskCPF(e.target.value))} inputMode="numeric" placeholder="000.000.000-00" maxLength={14} autoComplete="off" required aria-invalid={error.includes('CPF')} aria-describedby={error.includes('CPF') ? 'cat-checkout-error' : undefined} /></label>
                    <label><span>Número *</span><input value={addr.number} onChange={setA('number')} maxLength={20} required /></label>
                    <label><span>Complemento</span><input value={addr.complement} onChange={setA('complement')} maxLength={80} /></label>
                  </>
                )}
              </div>
              {type === 'correios' && <p className="cat-muted">O CPF digitado fica salvo neste aparelho e será preenchido nos próximos pedidos.</p>}
              {type === 'motoboy' && <p className="cat-muted">Informe o CEP ou o endereço completo (o resto é preenchido sozinho).</p>}
              <button type="button" className="cat-btn cat-btn-ghost" onClick={calc} disabled={quoting || !canQuote}>{quoting ? 'Calculando...' : 'Calcular frete'}</button>
              {quoteErr && <p className="cat-error" role="alert">{quoteErr}</p>}
              {quote && (
                <div className="cat-quote">
                  {quote.options.map((o) => (
                    <label key={o.id} className={`cat-opt${serviceId === o.id ? ' is-on' : ''}`}>
                      <input type="radio" name="service" checked={serviceId === o.id} onChange={() => setServiceId(o.id)} />
                      <span><strong>{o.name}</strong>{o.days && <small>até {o.days.max} {o.days.max === 1 ? 'dia útil' : 'dias úteis'}</small>}{o.km ? <small>{String(o.km).replace('.', ',')} km{o.approx ? ' (aproximado)' : ''}</small> : null}</span>
                      <strong>{o.priceCents == null ? 'A combinar' : brl(o.priceCents)}</strong>
                    </label>
                  ))}
                  {quote.provider && <small className="cat-muted">Frete simulado pelo {quote.provider}.</small>}
                </div>
              )}
            </>
          )}

          </>}

          {step === 3 && <>
          <h2>Como deseja finalizar?</h2>
          <div className="cat-types" role="radiogroup" aria-label="Forma de pagamento">
            {whatsappCheckoutEnabled && <label className={`cat-type${paymentMethod === 'whatsapp' ? ' is-on' : ''}`}>
              <input type="radio" name="payment-method" checked={paymentMethod === 'whatsapp'} onChange={() => setPaymentMethod('whatsapp')} />
              <strong>Enviar pedido pelo WhatsApp</strong><small>O pedido é registrado como não pago e enviado para a loja conversar com você.</small>
            </label>}
            {onlineProviders.map((provider) => (
              <label key={provider} className={`cat-type${paymentMethod === 'online' && paymentProvider === provider ? ' is-on' : ''}`}>
                <input type="radio" name="payment-method" checked={paymentMethod === 'online' && paymentProvider === provider} onChange={() => { setPaymentMethod('online'); setPaymentProvider(provider); }} />
                <span className="cat-payment-label"><strong>Pagar online ·</strong> <InfinitePayMark /></span>
                <small>Você será redirecionado ao ambiente seguro do provedor.</small>
              </label>
            ))}
          </div>
          {whatsappCheckoutEnabled && !store.paymentMethods?.length && <p className="cat-muted">Esta loja ainda não oferece pagamento online.</p>}
          {!whatsappCheckoutEnabled && !onlineProviders.length && <p className="cat-error">Esta loja aceita somente InfinitePay, mas o pagamento online não está disponível para a entrega selecionada. Fretes a combinar devem ser acertados com a loja.</p>}
          {feeToArrange && store.paymentMethods?.length > 0 && <p className="cat-muted">Como o frete é combinado depois, pagamento online não está disponível para esta entrega.</p>}
          {customerChoosesService && <div className="cat-service-recipients">
            <h3>Quem deseja que faça seu atendimento?</h3>
            <div className="cat-types" role="radiogroup" aria-label="Vendedora para atendimento">
              {(store.serviceRecipients || []).map((recipient) => (
                <label key={recipient.phone} className={`cat-type${serviceRecipientPhone === recipient.phone ? ' is-on' : ''}`}>
                  <input type="radio" name="service-recipient" value={recipient.phone} checked={serviceRecipientPhone === recipient.phone} onChange={() => setServiceRecipientPhone(recipient.phone)} />
                  <strong>{recipient.name}</strong>
                </label>
              ))}
            </div>
          </div>}
          </>}

          {step === 4 && <>
          <h2>Revise o pedido</h2>
          <dl className="cat-review">
            <div><dt>Cliente</dt><dd>{name} · {phone}</dd></div>
            <div><dt>Entrega</dt><dd>{typeLabel}{type === 'retirada' && store.pickup?.address ? ` · ${store.pickup.address}` : ''}{type === 'excursao' ? ` · ${exc.warehouse}, ${exc.city}` : ''}{type === 'motoboy' ? ` · ${[addr.street, addr.number, addr.city].filter(Boolean).join(', ') || addr.zip}` : ''}{type === 'correios' ? ` · CEP ${addr.zip}${option ? ` · ${option.name}` : ''}${customerDocument ? ` · CPF ${customerDocument}` : ''}` : ''}</dd></div>
            <div><dt>Itens</dt><dd>{lines.map((l) => `${l.qty}× ${l.p.name}${l.img?.label ? ` (${l.img.label})` : ''}`).join(' · ')}</dd></div>
            <div><dt>Pagamento</dt><dd>{paymentMethod === 'whatsapp' ? 'Enviar pelo WhatsApp' : 'Online · InfinitePay'}</dd></div>
            {selectedServiceRecipient && <div><dt>Atendimento</dt><dd>{selectedServiceRecipient.name}</dd></div>}
          </dl>
          <label className="cat-notes"><span>Observações (opcional)</span><textarea rows={2} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} /></label>
          {cfg.checkoutNote && <p className="cat-muted cat-note">{cfg.checkoutNote}</p>}
          </>}

          <div className="cat-totals">
            <span>Subtotal <strong>{brl(subtotal)}</strong></span>
            {step >= 2 && type && <span>Frete <strong>{type === 'retirada' ? 'grátis' : shipping === null ? 'a combinar' : brl(shipping)}</strong></span>}
            {step >= 2 && <span className="cat-grand">Total <strong>{brl(total)}{(type === 'excursao' || type === 'motoboy') && shipping === null ? ' + frete' : ''}</strong></span>}
          </div>
          {error && <p id="cat-checkout-error" className="cat-error" role="alert">{error}</p>}
          <div className="cat-nav">
            {step > 0 && <button type="button" className="cat-btn cat-btn-ghost" onClick={() => goTo(step - 1)}>Voltar</button>}
            {step < STEPS.length - 1
              ? <button type="submit" className={`cat-btn cat-submit${step === 0 && !meetsMinimum ? ' is-locked' : ''}`} disabled={step === 0 && (!meetsMinimum || lines.some((l) => l.staleSelection))}>{step === 0 && !meetsMinimum ? 'Continue adicionando para avançar' : 'Continuar'}</button>
              : <button type="submit" className="cat-btn cat-submit" disabled={busy || !enabled.length || !meetsMinimum || !paymentChoiceAvailable}>{busy ? 'Enviando...' : paymentMethod === 'online' ? 'Criar pedido e pagar' : 'Finalizar pedido'}</button>}
          </div>
        </form>
      )}
    </section>
  );
}

// Cartões da vitrine pública usam o mesmo `useCallback` de navegação do carrinho pela barra de endereço.
export function useCartView(cartLink = 'carrinho') {
  const key = /^[a-z0-9_-]{1,24}$/i.test(cartLink) ? cartLink : 'carrinho';
  const read = () => { const qs = new URLSearchParams(window.location.search); return qs.has(key) || qs.has('carrinho'); };
  const [cartOpen, setCartOpen] = useState(read);
  useEffect(() => {
    const on = () => setCartOpen(read());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const go = useCallback((open) => {
    const url = new URL(window.location.href);
    if (open) url.searchParams.set(key, '1'); else { url.searchParams.delete(key); url.searchParams.delete('carrinho'); }
    window.history.pushState({}, '', url);
    setCartOpen(open);
    window.scrollTo({ top: 0 });
  }, [key]);
  return [cartOpen, go];
}
