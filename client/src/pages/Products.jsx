import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, isShopMode } from '../api.js';
import BuyMore from '../components/BuyMore.jsx';
import HelpNote from '../components/HelpNote.jsx';
import StoreBar from '../components/StoreBar.jsx';
import ProductWorkspace from '../components/ProductWorkspace.jsx';
import Icon from '../components/Icon.jsx';
import CsvTransfer from '../components/CsvTransfer.jsx';
import Modal from '../components/Modal.jsx';
import { useToast } from '../components/Toast.jsx';
import { IMAGE_ACCEPT } from '../lib/contract/image.js';
import { brl, centsToMasked, maskMoney, moneyToCents, normalizeStockQuantityInput, plural } from '../lib/format.js';
import { importCsvBatches } from '../lib/csv.js';
import { prepareProductImage } from '../lib/portfolio/imageTools.js';
import InventoryManager from '../components/InventoryManager.jsx';
import LabelPrinter from '../components/LabelPrinter.jsx';
import RomaneioModal from '../components/RomaneioModal.jsx';

// Cadastro de produtos para o catálogo digital, a frente de loja e o portfólio.
const MAX_IMAGES = 12;
const PRODUCT_VIEW_KEY = 'dm:products:view';
const DEFAULT_PRODUCT_VIEW = { cardWidth: 208, imageHeight: 150 };
const PRODUCT_CSV_COLUMNS = [
  { key: 'name', type: 'string' }, { key: 'category', type: 'string' },
  { key: 'description', type: 'string' }, { key: 'barcode', type: 'string' }, { key: 'priceCents', type: 'number' },
  { key: 'stockEnabled', type: 'boolean' }, { key: 'stockQuantity', type: 'number' },
  { key: 'active', type: 'boolean' }, { key: 'mainImage', type: 'json' }, { key: 'mainImageUrl', type: 'string', optional: true },
  { key: 'images', type: 'json' }, { key: 'priceOptions', type: 'json' },
  { key: 'sourceId', type: 'number' }, { key: 'sourceUserId', type: 'number' },
  { key: 'sourceStoreId', type: 'number' },
];

class ProductWorkspaceErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[produtos] erro ao renderizar o editor:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Modal title={this.props.title} onClose={this.props.onClose} wide>
        <div className="form-error" role="alert">
          <strong>Não foi possível exibir o editor de produto.</strong>
          <p>Os dados do rascunho anteriores a este erro foram preservados; talvez seja necessário escolher a imagem novamente. Feche e reabra o editor e, se persistir, informe esta mensagem:</p>
          <pre>{this.state.error.message || String(this.state.error)}</pre>
        </div>
      </Modal>
    );
  }
}

function productPriceLabel(product) {
  if (product.priceCents > 0) return brl(product.priceCents);
  const tier = [...product.priceOptions]
    .filter((option) => option.priceCents !== null)
    .sort((a, b) => (a.minQuantity || 1) - (b.minQuantity || 1))[0];
  if (tier) return `A partir de ${brl(tier.priceCents)} · ${tier.scope === 'cart_value' ? `carrinho ${brl(tier.minCartCents)}` : `${tier.minQuantity || 1} un.`}`;
  return 'Sob consulta';
}

export default function Products({ allow = [], isPrimaryShopUser = false }) {
  const shop = isShopMode();
  const canViewSummary = !shop || isPrimaryShopUser;
  const canManageProducts = !shop || allow.includes('produtos');
  const canConfigurePriceRules = canManageProducts && (!shop || isPrimaryShopUser);
  const canManageStock = !shop || allow.includes('estoque');
  const toast = useToast();
  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | produto
  const [confirmDel, setConfirmDel] = useState(null);
  const [confirmPermanentDel, setConfirmPermanentDel] = useState(null);
  const [showTrash, setShowTrash] = useState(false);
  const [trashProducts, setTrashProducts] = useState([]);
  const [trashBusyId, setTrashBusyId] = useState(null);
  const [managePreferences, setManagePreferences] = useState(false);
  const [manageInventory, setManageInventory] = useState(false);
  const [showLabels, setShowLabels] = useState(false);
  const [showRomaneio, setShowRomaneio] = useState(false);
  const [batchDrafts, setBatchDrafts] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [editQueue, setEditQueue] = useState([]);
  const [editSequenceTotal, setEditSequenceTotal] = useState(0);
  const [cardView, setCardView] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PRODUCT_VIEW_KEY) || '{}');
      return {
        cardWidth: Math.min(360, Math.max(160, Number(saved.cardWidth) || DEFAULT_PRODUCT_VIEW.cardWidth)),
        imageHeight: Math.min(280, Math.max(90, Number(saved.imageHeight) || DEFAULT_PRODUCT_VIEW.imageHeight)),
      };
    } catch {
      return DEFAULT_PRODUCT_VIEW;
    }
  });
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(() => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    if (category) qs.set('category', category);
    return api.get(`/products?${qs}`).then((r) => {
      if (alive.current) setData(r);
      return r;
    }).catch((e) => toast(e.message, 'error'));
  }, [q, category, toast]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q]);
  useEffect(() => { setSelectedIds(new Set()); }, [q, category]);
  useEffect(() => { localStorage.setItem(PRODUCT_VIEW_KEY, JSON.stringify(cardView)); }, [cardView]);

  const blocked = data && data.limit < 1;
  const full = data && data.limit > 0 && data.count >= data.limit;

  function editSelected() {
    const selected = (data?.products || []).filter((product) => selectedIds.has(product.id));
    if (!selected.length) return;
    setEditSequenceTotal(selected.length);
    setEditQueue(selected.slice(1).map((product) => product.id));
    setEditing(selected[0]);
  }

  async function handleProductSaved() {
    if (editQueue.length) {
      const nextId = editQueue[0];
      const refreshed = await load();
      if (!refreshed) {
        closeProductEditor();
        return;
      }
      const next = refreshed?.products.find((product) => product.id === nextId);
      if (!next) {
        setEditing(null);
        setEditQueue([]);
        setEditSequenceTotal(0);
        setSelectedIds(new Set());
        toast('O próximo produto selecionado não está mais disponível na lista.', 'error');
        return;
      }
      setEditQueue((queue) => queue.slice(1));
      setEditing(next);
      return;
    }
    setEditing(null);
    setEditSequenceTotal(0);
    setSelectedIds(new Set());
    await load();
  }

  function closeProductEditor() {
    setEditing(null);
    setEditQueue([]);
    setEditSequenceTotal(0);
    setSelectedIds(new Set());
  }

  async function runBulkAction(operation, active) {
    const ids = [...selectedIds];
    if (!ids.length || bulkBusy) return;
    setBulkBusy(true);
    const results = await Promise.allSettled(ids.map((id) => operation === 'active'
      ? api.patch(`/products/${id}`, { active })
      : api.del(`/products/${id}`)));
    const failedIds = ids.filter((id, index) => results[index].status === 'rejected');
    const completed = ids.length - failedIds.length;
    setSelectedIds(new Set(failedIds));
    if (failedIds.length) {
      toast(`${completed} produto(s) atualizado(s); ${failedIds.length} não puderam ser processados. Tente novamente.`, 'error');
    } else {
      toast(operation === 'active'
        ? `${plural(completed, active ? 'produto ativado' : 'produto desativado', active ? 'produtos ativados' : 'produtos desativados')}.`
        : `${plural(completed, 'produto enviado para a lixeira', 'produtos enviados para a lixeira')}.`);
    }
    if (operation === 'delete') setConfirmBulkDelete(false);
    await load();
    setBulkBusy(false);
  }

  if (editing) return (
    <>
      <StoreBar />
      <ProductWorkspaceErrorBoundary
        title={editing === 'new' ? 'Cadastrar produto' : 'Editar produto'}
        onClose={closeProductEditor}
      >
        <ProductWorkspace
          key={editing === 'new' ? 'new-product' : `product-${editing.id}`}
          product={editing === 'new' ? null : editing}
          products={data?.products || []}
          categories={data?.categories || []}
          preferences={data?.preferences}
          stockFlows={data?.stockFlows || []}
          available={Math.max(0, (data?.limit || 0) - (data?.count || 0))}
          sequencePosition={editSequenceTotal - editQueue.length}
          sequenceTotal={editSequenceTotal}
          onClose={closeProductEditor}
          onSaved={handleProductSaved}
        />
      </ProductWorkspaceErrorBoundary>
    </>
  );

  async function toggle(p) {
    try { await api.patch(`/products/${p.id}`, { active: !p.active }); load(); } catch (e) { toast(e.message, 'error'); }
  }
  async function remove(p) {
    setConfirmDel(null);
    try { await api.del(`/products/${p.id}`); toast('Produto enviado para a lixeira.'); load(); } catch (e) { toast(e.message, 'error'); }
  }

  async function loadTrash() {
    try {
      const result = await api.get('/products/trash');
      setTrashProducts(result.products);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function restoreTrash(p) {
    setTrashBusyId(p.id);
    try {
      await api.post(`/products/${p.id}/restore`);
      toast('Produto restaurado.');
      await Promise.all([load(), loadTrash()]);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setTrashBusyId(null);
    }
  }

  async function permanentlyDelete(p) {
    setConfirmPermanentDel(null);
    setTrashBusyId(p.id);
    try {
      await api.del(`/products/${p.id}/permanent`);
      toast('Produto excluído permanentemente.');
      await loadTrash();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setTrashBusyId(null);
    }
  }

  return (
    <>
      <header className="page-head head-row rounded-2xl border border-slate-200 bg-gradient-to-r from-white to-slate-50 p-5 shadow-sm">
        <div>
          <h1>Produtos</h1>
          <HelpNote topic="produtos">
            {data && data.limit > 0 ? `Você usou ${data.count} de ${plural(data.limit, 'item', 'itens')} do seu plano.` : ''}
          </HelpNote>
        </div>
        <div className="btn-group">
          {canManageProducts && <CsvTransfer
            resource="products" title="produtos" filename="produtos.csv" exportUrl="/products/export"
            columns={PRODUCT_CSV_COLUMNS}
            description="Exporte produtos com descrições, preços, estoque, faixas de preço, variações e imagens."
            templateDescription="Para importar com foto principal, preencha mainImageUrl com uma URL HTTPS. O campo images continua aceitando imagens das variações."
            onImport={async (products) => {
              const result = await importCsvBatches(products, (batch) => api.post('/products/import', { products: batch }), 500, 25 * 1024 * 1024);
              load();
              return result;
            }}
          />}
          {canManageProducts && <button className="btn btn-ghost shadow-sm" onClick={() => setShowLabels(true)}><Icon name="barcode" size={18} /> Etiquetas</button>}
          <button className="btn btn-ghost shadow-sm" onClick={() => setShowRomaneio(true)}><Icon name="printer" size={18} /> Romaneio</button>
          {canManageStock && <button className="btn btn-ghost shadow-sm" onClick={() => setManageInventory(true)}><Icon name="box" size={18} /> Estoques</button>}
          {canManageProducts && <button className="btn btn-primary shadow-sm transition hover:-translate-y-0.5 hover:shadow-md" onClick={() => setEditing('new')} disabled={!data || blocked || full}><Icon name="plus" size={18} /> Novo produto</button>}
        </div>
      </header>
      <StoreBar />
      {canViewSummary && data?.summary && <section className="pr-summary" aria-label="Resumo dos produtos">
        <article><span>Total de produtos</span><strong>{data.summary.total.toLocaleString('pt-BR')}</strong></article>
        <article><span>Produtos ativos</span><strong>{data.summary.active.toLocaleString('pt-BR')}</strong></article>
        <article><span>Produtos desativados</span><strong>{data.summary.inactive.toLocaleString('pt-BR')}</strong></article>
        <article><span>Valor em estoque <small>(preço base de venda)</small></span><strong>{brl(data.summary.stockValueCents)}</strong></article>
      </section>}
      {data && <div className="pr-toolbar rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <label className="pr-view-control"><span>Tamanho dos cards <strong>{cardView.cardWidth}px</strong></span><input type="range" min="160" max="360" step="8" value={cardView.cardWidth} onChange={(e) => setCardView((v) => ({ ...v, cardWidth: Number(e.target.value) }))} aria-label="Largura dos cards de produtos" /></label>
        <label className="pr-view-control"><span>Altura das fotos <strong>{cardView.imageHeight}px</strong></span><input type="range" min="90" max="280" step="10" value={cardView.imageHeight} onChange={(e) => setCardView((v) => ({ ...v, imageHeight: Number(e.target.value) }))} aria-label="Altura das fotos dos produtos" /></label>
        {canConfigurePriceRules && <button type="button" className="btn btn-primary btn-sm" onClick={() => setManagePreferences(true)}>Configurar</button>}
        {canManageProducts && <button type="button" className="btn btn-ghost btn-sm pr-trash-button" onClick={() => { setShowTrash(true); loadTrash(); }}><Icon name="trash" size={16} /> Lixeira</button>}
      </div>}
      {canManageProducts && data?.products.length > 0 && <div className="pr-selection-toolbar">
        <label className="check-line"><input type="checkbox" disabled={bulkBusy} checked={data.products.length > 0 && data.products.every((product) => selectedIds.has(product.id))} onChange={(event) => {
          const checked = event.target.checked;
          setSelectedIds((current) => {
            const next = new Set(current);
            for (const product of data.products) {
              if (checked) next.add(product.id);
              else next.delete(product.id);
            }
            return next;
          });
        }} /><span>Selecionar produtos desta lista</span></label>
        {selectedIds.size > 0 && <>
          <strong>{selectedIds.size} selecionado(s)</strong>
          <button type="button" className="btn btn-primary btn-sm" onClick={editSelected} disabled={bulkBusy}>Editar um por vez</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => runBulkAction('active', true)} disabled={bulkBusy}>Ativar selecionados</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => runBulkAction('active', false)} disabled={bulkBusy}>Desativar selecionados</button>
          <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirmBulkDelete(true)} disabled={bulkBusy}>Mover selecionados para a lixeira</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedIds(new Set())} disabled={bulkBusy}>Limpar seleção</button>
        </>}
      </div>}

      {blocked && (
        <div className="banner banner-amber">
          <div><strong>O seu plano não inclui produtos e catálogo digital.</strong><span>Mude para um plano com catálogo para cadastrar produtos.</span></div>
          {!shop && <Link className="btn btn-ghost btn-sm" to="/plano">Ver planos</Link>}
        </div>
      )}
      {full && !blocked && (
        <div className="banner banner-amber">
          <div><strong>{shop ? 'Você atingiu o limite de produtos liberado para este app.' : 'Você usou todos os itens do seu plano.'}</strong><span>{shop ? 'Peça ao criador do aplicativo para ajustar o limite.' : 'Exclua algum, adquira limite extra ou mude de plano para cadastrar mais.'}</span></div>
          {!shop && <BuyMore resource="catalogProducts" />}
          {!shop && <Link className="btn btn-ghost btn-sm" to="/plano">Ver planos</Link>}
        </div>
      )}

      {data && data.count > 0 && (
        <div className="pr-filters rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <input className="input" type="search" placeholder="Buscar por nome, descrição, categoria ou código de barras" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" />
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoria">
            <option value="">Todas as categorias</option>
            {data.categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      )}

      {data === null ? <p className="muted">Carregando...</p> : data.products.length === 0 ? (
        <section className="empty-hero">
          <span className="action-icon action-icon-lg"><Icon name="box" size={32} /></span>
          <h2>{data.count ? 'Nada encontrado' : 'Cadastre o primeiro produto'}</h2>
          <p>{data.count ? 'Tente outra busca ou outro filtro.' : 'Cadastre nome e categoria; fotos, variações e faixas de preço são opcionais.'}</p>
          {!data.count && !blocked && canManageProducts && <button className="btn btn-primary" onClick={() => setEditing('new')}>Cadastrar</button>}
        </section>
      ) : (
        <ul className="pr-grid gap-4" style={{ '--pr-card-width': `${cardView.cardWidth}px`, '--pr-image-height': `${cardView.imageHeight}px` }}>
          {data.products.map((p) => (
            <li key={p.id} className={`pr-card rounded-xl border-slate-200 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-lg ${p.active ? '' : 'is-off'}`}>
              {canManageProducts && <label className="pr-card-select"><input type="checkbox" disabled={bulkBusy} checked={selectedIds.has(p.id)} onChange={(event) => setSelectedIds((current) => {
                const next = new Set(current);
                if (event.target.checked) next.add(p.id);
                else next.delete(p.id);
                return next;
              })} aria-label={`Selecionar ${p.name}`} /></label>}
              <button type="button" className="pr-img transition duration-200 hover:brightness-95" onClick={() => canManageProducts && setEditing(p)} disabled={!canManageProducts} aria-label={`Editar ${p.name}`}>
                {(p.mainImage || p.images.find((image) => image.url)) ? <img src={(p.mainImage || p.images.find((image) => image.url)).url} alt="" loading="lazy" /> : <Icon name="box" size={28} />}
                {p.images.length > 0 && <span className="pr-var">{p.images.length} {plural(p.images.length, 'variação', 'variações')}</span>}
              </button>
              <div className="pr-body">
                <span className="pr-cat">{p.category}</span>
                <strong title={p.name}>{p.name}</strong>
                {p.barcode && <small className="muted pr-code"><Icon name="barcode" size={12} /> {p.barcode}</small>}
                <span className="pr-price">{productPriceLabel(p)}</span>
                {p.priceOptions.filter((option) => option.priceCents > 0).map((option) => (
                  <div className="pr-card-price-option" key={option.id}>
                    <span className="pr-card-price-option-main"><span>{option.label}</span><span>{brl(option.priceCents)}</span></span>
                    <small>{option.scope === 'cart_value'
                      ? `A partir de ${brl(option.minCartCents)} no carrinho`
                      : `A partir de ${option.minQuantity || 1} ${plural(option.minQuantity || 1, 'peça', 'peças')} ${option.scope === 'cart_quantity' ? 'no carrinho' : 'deste produto'}`}</small>
                  </div>
                ))}
                {p.stockEnabled && <small className="muted">Estoque: {p.images.length ? p.images.reduce((sum, image) => sum + image.stockQuantity, 0) : p.stockQuantity}</small>}
              </div>
              <div className="pr-actions">
                {canManageProducts && <>
                  <label className="pr-switch" title={p.active ? 'Visível no catálogo' : 'Escondido do catálogo'}>
                    <input type="checkbox" checked={p.active} onChange={() => toggle(p)} /><span>{p.active ? 'Ativo' : 'Inativo'}</span>
                  </label>
                  <button type="button" className="icon-btn pr-card-action" onClick={() => setEditing(p)} aria-label={`Editar ${p.name}`} title="Editar"><Icon name="edit" size={17} /><span>Editar</span></button>
                  <button type="button" className="icon-btn icon-btn-danger pr-card-action" onClick={() => setConfirmDel(p)} aria-label={`Mover ${p.name} para a lixeira`} title="Mover para a lixeira"><Icon name="trash" size={17} /><span>Lixeira</span></button>
                </>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {showLabels && data && <LabelPrinter products={data.products} onClose={() => setShowLabels(false)} onChanged={load} />}
      {showRomaneio && data && <RomaneioModal products={data.products} onClose={() => setShowRomaneio(false)} />}
      {managePreferences && <ProductPreferencesModal preferences={data?.preferences} onClose={() => setManagePreferences(false)} onSaved={(preferences, sync) => {
        setData((current) => current ? { ...current, preferences } : current);
        setManagePreferences(false);
        toast(sync?.changed ? `Faixas salvas e aplicadas em ${plural(sync.changed, 'produto', 'produtos')}.` : 'Faixas de preço salvas.');
        load();
      }} />}
      {manageInventory && <InventoryManager onClose={() => { setManageInventory(false); load(); }} />}
      {confirmDel && (
        <Modal title="Mover para a lixeira?" onClose={() => setConfirmDel(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setConfirmDel(null)}>Cancelar</button><button className="btn btn-danger" onClick={() => remove(confirmDel)}>Mover para a lixeira</button></>}>
          <p><strong>{confirmDel.name}</strong> deixará de aparecer no catálogo e poderá ser restaurado pela lixeira por até 10 dias.</p>
        </Modal>
      )}
      {confirmBulkDelete && <Modal title="Mover produtos selecionados para a lixeira?" onClose={() => setConfirmBulkDelete(false)}
        footer={<><button type="button" className="btn btn-ghost" onClick={() => setConfirmBulkDelete(false)}>Cancelar</button><button type="button" className="btn btn-danger" onClick={() => runBulkAction('delete')} disabled={bulkBusy}>{bulkBusy ? 'Processando...' : 'Mover para a lixeira'}</button></>}>
        <p>{plural(selectedIds.size, 'O produto selecionado deixará', 'Os produtos selecionados deixarão')} de aparecer no catálogo e poderão ser restaurados pela lixeira por até 10 dias.</p>
      </Modal>}
      {showTrash && (
        <Modal title="Lixeira de produtos" onClose={() => setShowTrash(false)} wide>
          <p className="muted">Os produtos são excluídos permanentemente após 10 dias na lixeira.</p>
          {trashProducts.length ? <ul className="pr-trash-list">
            {trashProducts.map((p) => <li key={p.id}>
              <span className="pr-trash-image">{(p.mainImage || p.images.find((image) => image.url)) ? <img src={(p.mainImage || p.images.find((image) => image.url)).url} alt="" /> : <Icon name="box" size={22} />}</span>
              <span className="pr-trash-info"><strong>{p.name}</strong><small>{p.category}</small></span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => restoreTrash(p)} disabled={trashBusyId === p.id}>Restaurar</button>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirmPermanentDel(p)} disabled={trashBusyId === p.id}>Excluir</button>
            </li>)}
          </ul> : <p className="muted">A lixeira está vazia.</p>}
        </Modal>
      )}
      {confirmPermanentDel && (
        <Modal title="Excluir permanentemente?" onClose={() => setConfirmPermanentDel(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setConfirmPermanentDel(null)}>Cancelar</button><button className="btn btn-danger" onClick={() => permanentlyDelete(confirmPermanentDel)}>Excluir permanentemente</button></>}>
          <p><strong>{confirmPermanentDel.name}</strong> será removido definitivamente. As imagens dos pedidos já feitos serão preservadas. Esta ação não pode ser desfeita.</p>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------- formulário
function ProductForm({ product, categories, preferences, onClose, onSaved, batchDrafts = [], setBatchDrafts = () => {} }) {
  const toast = useToast();
  const editing = Boolean(product);
  const steps = ['Fotos', 'Variações', 'Preços', 'Estoque', 'Detalhes'];
  const [step, setStep] = useState(0);
  const [name, setName] = useState(product?.name || '');
  const [category, setCategory] = useState(product?.category || '');
  const [description, setDescription] = useState(product?.description || '');
  const [price, setPrice] = useState(product ? centsToMasked(product.priceCents) : '');
  const [priceOptions, setPriceOptions] = useState(() => (product?.priceOptions || []).map((option) => ({
    id: option.id,
    key: `price-${option.id}`,
    label: option.label,
    price: option.priceCents === null ? '' : centsToMasked(option.priceCents),
    minQuantity: String(option.minQuantity || 1),
    scope: option.scope || 'same_product',
    minCartValue: centsToMasked(option.minCartCents || 0),
  })));
  const [stockEnabled, setStockEnabled] = useState(Boolean(product?.stockEnabled));
  const [stockQuantity, setStockQuantity] = useState(String(product?.stockQuantity || 0));
  const [moreProductPhotos, setMoreProductPhotos] = useState([]);
  const [active, setActive] = useState(product ? product.active : true);
  const [varied, setVaried] = useState(editing
    ? (product?.images.length || 0) > 0
    : (product?.images.length || 0) > 1 || Boolean(product?.images.some((image) => image.label || image.color || image.size)));
  const [images, setImages] = useState(() => (product?.images || []).map((i) => ({
    key: `i${i.id}`, id: i.id, url: i.url,
    color: i.color || (!i.size ? i.label : ''), colorHex: i.colorHex || '', size: i.size || '',
    stockQuantity: String(i.stockQuantity || 0),
  })));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);
  const batchFileRef = useRef(null);
  const target = useRef(null); // índice da imagem a trocar (ou null = adicionar)

  const visible = useMemo(() => images.slice(0, MAX_IMAGES), [images]);

  async function onFile(file) {
    if (!file) return;
    const imageIndex = target.current;
    target.current = null;
    setUploading(true); setError('');
    try {
      const { src } = await prepareProductImage(file);
      setImages((list) => {
        const item = { key: `n${Date.now()}${Math.random()}`, data: src, url: src, color: '', colorHex: '', size: '', stockQuantity: '0' };
        if (imageIndex !== null && list[imageIndex]) return list.map((x, n) => (n === imageIndex ? { ...x, id: undefined, data: src, url: src } : x));
        return [...list, item].slice(0, MAX_IMAGES);
      });
    } catch (e) { setError(e.message); } finally { setUploading(false); }
  }
  const pick = (i) => { target.current = i; fileRef.current?.click(); };
  const setImg = (i, patch) => setImages((list) => list.map((x, n) => (n === i ? { ...x, ...patch } : x)));

  async function onBatchPhotos(files) {
    const reserveCurrent = images.length || name.trim() ? 1 : 0;
    const available = Math.max(0, 30 - batchDrafts.length - moreProductPhotos.length - reserveCurrent);
    const selected = [...files];
    if (!selected.length) return;
    if (selected.length > available) return setError(`Você pode incluir mais ${available} foto(s) para o lote, que aceita até 30 produtos.`);
    setUploading(true);
    setError('');
    try {
      const prepared = [];
      for (const file of selected) {
        const { src } = await prepareProductImage(file);
        prepared.push({ key: `n${Date.now()}${Math.random()}`, data: src, url: src, color: '', colorHex: '', size: '', stockQuantity: '0' });
      }
      if (!images.length && !name.trim()) {
        setImages((current) => current.length ? current : [prepared[0]]);
        setMoreProductPhotos((current) => [...current, ...prepared.slice(1)]);
      } else {
        setMoreProductPhotos((current) => [...current, ...prepared]);
      }
    } catch (e) { setError(e.message); } finally { setUploading(false); }
  }

  function continueStep() {
    setError('');
    if (step === 1 && varied && visible.some((image) => !image.id && !image.color.trim() && !image.size.trim())) {
      return setError('Preencha cor ou tamanho para cada variação com foto, ou remova a foto sem variação.');
    }
    if (step === 2 && priceOptions.some((option) => !option.label.trim())) {
      return setError('Informe o nome de cada forma de preço ou remova a linha vazia.');
    }
    if (step === 2 && priceOptions.some((option) => option.scope !== 'cart_value' && (!/^\d+$/.test(option.minQuantity) || Number(option.minQuantity) < 1 || Number(option.minQuantity) > 999))) {
      return setError('Informe a quantidade mínima de cada faixa entre 1 e 999.');
    }
    if (step === 2 && priceOptions.some((option) => option.scope === 'cart_value' && moneyToCents(option.minCartValue) < 1)) {
      return setError('Informe o valor mínimo do carrinho para cada faixa baseada em valor.');
    }
    setStep((current) => current + 1);
  }

  function productBody() {
    if (name.trim().length < 2) return { error: 'Informe o nome.' };
    if (!category.trim()) return { error: 'Informe a categoria.' };
    if (varied && visible.some((i) => !i.id && !i.color.trim() && !i.size.trim())) return { error: 'Informe cor ou tamanho de cada variação com foto.' };
    if (priceOptions.some((option) => !option.label.trim())) return { error: 'Informe o nome de cada forma de preço ou remova a linha vazia.' };
    if (priceOptions.some((option) => option.scope !== 'cart_value' && (!/^\d+$/.test(option.minQuantity) || Number(option.minQuantity) < 1 || Number(option.minQuantity) > 999))) return { error: 'Informe a quantidade mínima de cada faixa entre 1 e 999.' };
    if (priceOptions.some((option) => option.scope === 'cart_value' && moneyToCents(option.minCartValue) < 1)) return { error: 'Informe o valor mínimo do carrinho para cada faixa baseada em valor.' };
    if (!/^\d+$/.test(stockQuantity) || Number(stockQuantity) > 1_000_000) return { error: 'Informe uma quantidade de estoque válida (0 a 1.000.000).' };
    if (images.some((image) => !/^\d+$/.test(image.stockQuantity) || Number(image.stockQuantity) > 1_000_000)) return { error: 'Informe uma quantidade válida no estoque de cada variação (0 a 1.000.000).' };
    return { body: {
      kind: 'produto', name: name.trim(), category: category.trim(), description: description.trim(), priceCents: moneyToCents(price), active,
      stockEnabled, stockQuantity: Number(stockQuantity) || 0,
      priceOptions: priceOptions.map((option) => ({ ...(option.id ? { id: option.id } : {}), label: option.label.trim(), priceCents: option.price === '' ? null : moneyToCents(option.price), minQuantity: Number(option.minQuantity) || 1, scope: option.scope, minCartCents: moneyToCents(option.minCartValue) })),
      ...(editing ? { mainImage: product.mainImage ? { id: product.mainImage.id } : null } : {}),
      images: (varied ? visible : visible.slice(0, 1)).map((i) => ({ ...(i.id ? { id: i.id } : { data: i.data }), ...(varied ? { color: i.color.trim(), colorHex: i.colorHex, size: i.size.trim() } : {}), stockQuantity: Number(i.stockQuantity) || 0, priceCents: null })),
    } };
  }

  function startNextDraft() {
    if (batchDrafts.length >= 29) return setError('O lote já tem espaço para 30 produtos. Finalize o produto atual para concluir o cadastro.');
    const result = productBody();
    if (result.error) return setError(result.error);
    setBatchDrafts((drafts) => [...drafts, result.body]);
    const nextPhoto = moreProductPhotos[0];
    setMoreProductPhotos((photos) => photos.slice(1));
    setKind('produto'); setName(''); setCategory(''); setDescription(''); setPrice('');
    setPriceOptions([]); setActive(true); setVaried(false); setImages(nextPhoto ? [nextPhoto] : []);
    setStockEnabled(false); setStockQuantity('0'); setStep(0); setError('');
  }

  async function save() {
    setError('');
    const result = productBody();
    if (result.error) return setError(result.error);
    const body = result.body;
    setBusy(true);
    try {
      if (editing) {
        await api.patch(`/products/${product.id}`, body);
        toast('Alterações salvas.');
      } else {
        const products = [...batchDrafts, body];
        const photoSize = products.reduce((sum, item) => sum + item.images.reduce((size, image) => size + (image.data?.length || 0), 0), 0);
        if (photoSize > 32 * 1024 * 1024) throw new Error('O lote de fotos ficou muito grande. Cadastre menos produtos ou reduza o número de imagens por produto.');
        await api.post('/products/bulk', { products });
        toast(`${plural(products.length, 'item cadastrado', 'itens cadastrados')}!`);
      }
      onSaved();
    } catch (e) { setError(e.message); setBusy(false); }
  }

  return (
    <Modal title={editing ? 'Editar produto' : 'Novo produto'} onClose={busy ? () => {} : onClose} wide
      footer={<>
        <button className="btn btn-ghost" onClick={step ? () => { setError(''); setStep((s) => s - 1); } : onClose} disabled={busy}> {step ? 'Voltar' : 'Cancelar'}</button>
        {step < steps.length - 1
          ? <button className="btn btn-primary" onClick={continueStep} disabled={busy || uploading}>Continuar</button>
          : <button className="btn btn-primary" onClick={save} disabled={busy || uploading}>{busy ? 'Salvando...' : editing ? 'Salvar alterações' : `Finalizar ${plural(batchDrafts.length + 1, 'produto', 'produtos')}`}</button>}
      </>}>
      <div className="form pr-form">
        {!editing && batchDrafts.length > 0 && <div className="pr-batch-queue">
          <strong>{batchDrafts.length} {plural(batchDrafts.length, 'produto pronto', 'produtos prontos')} para cadastrar</strong>
          <ul>{batchDrafts.map((draft, index) => <li key={`${draft.name}-${index}`}><span>{draft.name}</span><button type="button" className="link-btn" onClick={() => setBatchDrafts((list) => list.filter((_, n) => n !== index))}>Remover</button></li>)}</ul>
        </div>}
        <div className="pr-wizard-head">
          <div className="pr-wizard-steps" aria-label={`Etapa ${step + 1} de ${steps.length}`}>
            {steps.map((label, index) => <span key={label} className={index === step ? 'is-current' : index < step ? 'is-done' : ''}><i>{index + 1}</i>{label}</span>)}
          </div>
          <p className="muted small">Etapa {step + 1} de {steps.length} · Você pode deixar fotos e variações em branco.</p>
        </div>
        {step === 4 && <>
          <label className="field"><span>Nome *</span><input className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus /></label>
          <div className="grid-2">
            <label className="field">
              <span>Categoria *</span>
              <input className="input" list="pr-cats" value={category} maxLength={60} onChange={(e) => setCategory(e.target.value)} placeholder="Ex.: Camisetas" />
              <datalist id="pr-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            </label>
            <label className="field"><span>Preço base (R$)</span><input className="input" inputMode="numeric" value={price} onChange={(e) => setPrice(maskMoney(e.target.value))} placeholder="0,00" /><small>Deixe em branco para “sob consulta”.</small></label>
          </div>
          <label className="field"><span>Descrição</span><textarea className="input" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          <label className="pe-check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /><span>Ativo (aparece no catálogo)</span></label>
          {!editing && <>
            <button type="button" className="btn btn-ghost" onClick={startNextDraft} disabled={busy || uploading}><Icon name="plus" size={16} /> {moreProductPhotos.length ? `Adicionar à lista e preencher próximo produto (${moreProductPhotos.length} foto(s) restante(s))` : 'Adicionar à lista e cadastrar outro produto'}</button>
            <p className="muted small">A descrição é salva separadamente para cada produto desta lista.</p>
          </>}
        </>}
        {step === 2 && <>
        <fieldset className="field pr-price-options">
          <legend>Formas de preço (opcional)</legend>
          <small>Defina o desconto por quantidade deste produto, quantidade total no carrinho ou valor bruto mínimo dos itens no carrinho antes desta faixa. O preço correspondente é aplicado automaticamente.</small>
          {priceOptions.map((option, index) => (
            <div className="pr-price-option" key={option.key}>
              <input className="input" list="pr-price-labels" value={option.label} maxLength={40} onChange={(e) => setPriceOptions((list) => list.map((item, n) => (n === index ? { ...item, label: e.target.value } : item)))} placeholder="Nome personalizado" aria-label={`Nome da forma de preço ${index + 1}`} />
              <select className="input pr-option-scope" value={option.scope} onChange={(e) => setPriceOptions((list) => list.map((item, n) => (n === index ? { ...item, scope: e.target.value } : item)))} aria-label={`Critério da forma de preço ${index + 1}`}>
                <option value="same_product">Peças deste produto</option><option value="cart_quantity">Peças no carrinho</option><option value="cart_value">Valor do carrinho</option>
              </select>
              {option.scope === 'cart_value'
                ? <label className="pr-option-price"><span>R$</span><input className="input" inputMode="numeric" value={option.minCartValue} onChange={(e) => setPriceOptions((list) => list.map((item, n) => (n === index ? { ...item, minCartValue: maskMoney(e.target.value) } : item)))} placeholder="Mínimo" aria-label={`Valor mínimo do carrinho para a faixa ${index + 1}`} /></label>
                : <label className="pr-option-quantity"><span>A partir de</span><input className="input" inputMode="numeric" value={option.minQuantity} onChange={(e) => setPriceOptions((list) => list.map((item, n) => (n === index ? { ...item, minQuantity: e.target.value.replace(/\D/g, '').slice(0, 3) } : item)))} aria-label={`Quantidade mínima da faixa ${index + 1}`} /><span>un.</span></label>}
              <label className="pr-option-price"><span>R$</span><input className="input" inputMode="numeric" value={option.price} onChange={(e) => setPriceOptions((list) => list.map((item, n) => (n === index ? { ...item, price: maskMoney(e.target.value) } : item)))} placeholder="Opcional" aria-label={`Preço da forma ${index + 1}`} /></label>
              <button type="button" className="icon-btn icon-btn-danger" onClick={() => setPriceOptions((list) => list.filter((_, n) => n !== index))} aria-label={`Remover forma de preço ${index + 1}`}><Icon name="trash" size={17} /></button>
            </div>
          ))}
          <datalist id="pr-price-labels">{(preferences?.priceLabels || []).map((label) => <option key={label} value={label} />)}</datalist>
          {priceOptions.length < 12 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPriceOptions((list) => [...list, { key: `price-new-${Date.now()}-${Math.random()}`, label: '', price: '', minQuantity: String(Math.min(999, Math.max(1, ...list.map((item) => Number(item.minQuantity) || 1)) + 1)), scope: 'same_product', minCartValue: '' }])}><Icon name="plus" size={16} /> Adicionar faixa de preço</button>}
        </fieldset>
        </>}
        {step === 3 && <>
          <fieldset className="field pr-images">
            <legend>Estoque (opcional)</legend>
            <label className="pe-check"><input type="checkbox" checked={stockEnabled} onChange={(e) => setStockEnabled(e.target.checked)} /><span>Controlar estoque deste produto</span></label>
            <small>Quando ativado, os pedidos validam e atualizam as quantidades automaticamente.</small>
            {stockEnabled && visible.length > 0
              ? <div className="pr-stock-list">{(varied ? visible : visible.slice(0, 1)).map((image, index) => <label className="field pr-stock-row" key={image.key}>
                <span>{image.color || image.size || `Variação ${index + 1}`}</span>
                <input className="input" type="number" min="0" max="1000000" value={image.stockQuantity} onChange={(e) => setImg(index, { stockQuantity: normalizeStockQuantityInput(e.target.value.replace(/\D/g, '').slice(0, 7)) })} aria-label={`Estoque de ${image.color || image.size || `variação ${index + 1}`}`} />
              </label>)}</div>
              : stockEnabled && <label className="field"><span>Quantidade em estoque</span><input className="input" type="number" min="0" max="1000000" value={stockQuantity} onChange={(e) => setStockQuantity(normalizeStockQuantityInput(e.target.value.replace(/\D/g, '').slice(0, 7)))} /></label>}
          </fieldset>
        </>}
        {step === 0 && <>
        <fieldset className="field pr-images">
          <legend>Fotos do produto (opcional)</legend>
          <small>Adicione uma foto principal ou várias fotos para preparar as variações na próxima etapa. Você também pode continuar sem imagens.</small>
          {!editing && <button type="button" className="btn btn-ghost btn-sm" onClick={() => batchFileRef.current?.click()} disabled={uploading}>Selecionar fotos de vários produtos</button>}
          {!editing && moreProductPhotos.length > 0 && <p className="muted small">{moreProductPhotos.length} foto(s) aguardando para virar produto(s) separado(s).</p>}
          <div className="pr-slots">
            {visible.map((im, i) => (
              <div key={im.key} className="pr-slot">
                <button type="button" className="pr-slot-img" onClick={() => pick(i)} disabled={uploading} aria-label={`Trocar imagem ${i + 1}`} title="Trocar imagem"><img src={im.url} alt="" /></button>
                <button type="button" className="link-btn" onClick={() => setImages((list) => list.filter((_, n) => n !== i))}>Remover</button>
              </div>
            ))}
            {visible.length < MAX_IMAGES && (
              <button type="button" className="pr-slot pr-slot-add" onClick={() => pick(null)} disabled={uploading}>
                <Icon name="plus" size={22} /><span>{uploading ? 'Enviando...' : 'Adicionar foto'}</span>
              </button>
            )}
          </div>
          <small>A imagem é reduzida automaticamente. Formatos: PNG, JPG, WebP, GIF ou HEIC/HEIF (fotos de alguns celulares).</small>
        </fieldset>
        </>}
        {step === 1 && <>
          <fieldset className="field pr-images">
            <legend>Tipos e valores das variações (opcional)</legend>
            <label className="pe-check"><input type="checkbox" checked={varied} onChange={(e) => setVaried(e.target.checked)} /><span>Este produto tem variações</span></label>
            <small>Escolha cor, tamanho ou ambos e informe os valores de cada foto. Sem variações, basta deixar desmarcado.</small>
            {!varied && visible.length > 1 && <p className="banner banner-amber">Você selecionou {visible.length} fotos. Ative as variações para usar todas; sem variações, somente a primeira será salva.</p>}
            {varied && visible.length > 0 ? (
              <div className="pr-var-list">
                {visible.map((im, i) => (
                  <div key={im.key} className="pr-var-card">
                    <button type="button" className="pr-slot-img" onClick={() => pick(i)} disabled={uploading} aria-label={`Trocar a foto da variação ${i + 1}`} title="Trocar foto"><img src={im.url} alt="" /></button>
                    <div className="pr-var-fields">
                      <strong className="small">Variação {i + 1}</strong>
                      <label className="field"><span>Cor</span>
                        <span className="pr-var-color">
                          <input type="color" value={im.colorHex || '#cccccc'} onChange={(e) => setImg(i, { colorHex: e.target.value })} aria-label={`Escolher a cor da variação ${i + 1}`} className={im.colorHex ? '' : 'is-empty'} />
                          <input className="input input-sm" list="pr-colors" value={im.color} maxLength={20} onChange={(e) => setImg(i, { color: e.target.value })} placeholder="Ex.: Azul" />
                          {im.colorHex && <button type="button" className="link-btn" onClick={() => setImg(i, { colorHex: '' })}>Sem amostra</button>}
                        </span>
                      </label>
                      <label className="field"><span>Tamanho, litros ou unidade</span>
                        <input className="input input-sm" list="pr-sizes" value={im.size} maxLength={20} onChange={(e) => setImg(i, { size: e.target.value })} placeholder="Ex.: M, 42, 2 litros, unidade" />
                      </label>
                      <button type="button" className="link-btn" onClick={() => setImages((list) => list.filter((_, n) => n !== i))}>Remover esta variação</button>
                    </div>
                  </div>
                ))}
                {visible.length < MAX_IMAGES && <button type="button" className="btn btn-ghost" onClick={() => pick(null)} disabled={uploading}><Icon name="plus" size={16} /> Adicionar outra variação com foto</button>}
                <datalist id="pr-colors">{['Preto', 'Branco', 'Cinza', 'Azul', 'Vermelho', 'Verde', 'Amarelo', 'Rosa', 'Roxo', 'Laranja', 'Marrom', 'Bege'].map((c) => <option key={c} value={c} />)}</datalist>
                <datalist id="pr-sizes">{['PP', 'P', 'M', 'G', 'GG', 'XG', 'Único', '36', '38', '40', '42', '44'].map((s) => <option key={s} value={s} />)}</datalist>
              </div>
            ) : varied ? <p className="muted small">Nenhuma foto adicionada. Você pode voltar e adicionar fotos antes de configurar variações.</p> : null}
          </fieldset>
        </>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <input ref={fileRef} type="file" accept={IMAGE_ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; onFile(f); }} />
      <input ref={batchFileRef} type="file" accept={IMAGE_ACCEPT} multiple hidden onChange={(e) => { const files = e.target.files; e.target.value = ''; onBatchPhotos(files); }} />
    </Modal>
  );
}

const normalizeRuleLabel = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('pt-BR');

function ProductPreferencesModal({ preferences, onClose, onSaved }) {
  const toast = useToast();
  const [priceRules, setPriceRules] = useState(() => (preferences?.priceRules || []).map((rule) => ({
    key: `rule-${Math.random()}`,
    origLabel: rule.label,
    label: rule.label,
    scope: rule.scope || 'same_product',
    minQuantity: String(rule.minQuantity || 1),
    minCartValue: centsToMasked(rule.minCartCents || 0),
  })));
  const [busy, setBusy] = useState(false);
  const patchRule = (key, changes) => setPriceRules((current) => current.map((rule) => (rule.key === key ? { ...rule, ...changes } : rule)));

  function addPriceRule() {
    if (priceRules.length >= 12) return;
    const minQuantity = priceRules.length === 0 ? 6 : priceRules.length === 1 ? 12 : Math.min(999, Math.max(1, ...priceRules.map((rule) => Number(rule.minQuantity) || 1)) + 1);
    setPriceRules((current) => [...current, { key: `rule-${Date.now()}-${Math.random()}`, origLabel: '', label: '', scope: 'same_product', minQuantity: String(minQuantity), minCartValue: '' }]);
  }

  async function save() {
    if (priceRules.some((rule) => !rule.label.trim())) return toast('Informe o nome de cada faixa ou remova a linha vazia.', 'error');
    const names = priceRules.map((rule) => normalizeRuleLabel(rule.label));
    if (new Set(names).size !== names.length) return toast('Use nomes diferentes para cada faixa de preço.', 'error');
    if (priceRules.some((rule) => rule.scope !== 'cart_value' && (!/^\d+$/.test(rule.minQuantity) || Number(rule.minQuantity) < 1 || Number(rule.minQuantity) > 999))) return toast('Informe a quantidade mínima de cada faixa entre 1 e 999.', 'error');
    if (priceRules.some((rule) => rule.scope === 'cart_value' && moneyToCents(rule.minCartValue) < 1)) return toast('Informe o valor mínimo do carrinho para cada faixa baseada em valor.', 'error');
    setBusy(true);
    try {
      const rules = priceRules.map((rule) => ({
        origLabel: rule.origLabel,
        label: rule.label.replace(/\s+/g, ' ').trim(),
        scope: rule.scope,
        minQuantity: rule.scope === 'cart_value' ? 1 : Number(rule.minQuantity) || 1,
        minCartCents: rule.scope === 'cart_value' ? moneyToCents(rule.minCartValue) : 0,
      }));
      const savedPriceLabels = [...new Set([...(preferences?.priceLabels || []), ...rules.map((rule) => rule.label)])].slice(0, 30);
      const result = await api.put('/products/preferences', {
        categories: preferences?.categories || [],
        variationTypes: preferences?.variationTypes || ['Cor', 'Tamanho', 'Litros'],
        priceLabels: savedPriceLabels,
        priceRules: rules,
      });
      onSaved(result.preferences, { changed: result.updatedProducts || 0 });
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  }

  return (
    <Modal title="Configurar faixas de preço" onClose={busy ? () => {} : onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button><button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Salvando...' : 'Salvar configuração'}</button></>}>
      <div className="form pr-preferences">
        <fieldset className="field pr-preference-group">
          <legend>Faixas de preço / atacado</legend>
          <p className="muted small">Cada faixa criada aqui aparece ao lado do preço base em todos os produtos, no cadastro e na edição, só para digitar o valor por unidade. O preço da faixa é aplicado automaticamente quando o cliente atingir a regra.</p>
          <div className="pr-price-template-list">
            {priceRules.map((rule, index) => (
              <div className="pr-price-rule-card" key={rule.key}>
                <div className="pr-price-rule-fields">
                  <label className="field"><span>Nome da faixa</span><input className="input" value={rule.label} maxLength={40} onChange={(event) => patchRule(rule.key, { label: event.target.value })} placeholder="Ex.: Atacado" /></label>
                  <label className="field"><span>Critério</span>
                    <select className="input" value={rule.scope} onChange={(event) => patchRule(rule.key, { scope: event.target.value })}>
                      <option value="same_product">Peças deste produto</option>
                      <option value="cart_quantity">Peças no carrinho</option>
                      <option value="cart_value">Valor do carrinho</option>
                    </select>
                  </label>
                  {rule.scope === 'cart_value'
                    ? <label className="field"><span>A partir de (R$)</span><input className="input" inputMode="numeric" value={rule.minCartValue} onChange={(event) => patchRule(rule.key, { minCartValue: maskMoney(event.target.value) })} placeholder="0,00" /></label>
                    : <label className="field"><span>A partir de (un.)</span><input className="input" inputMode="numeric" value={rule.minQuantity} onChange={(event) => patchRule(rule.key, { minQuantity: event.target.value.replace(/\D/g, '').slice(0, 3) })} placeholder="6" /></label>}
                </div>
                <button type="button" className="btn btn-sm pr-remove-rule" onClick={() => setPriceRules((current) => current.filter((item) => item.key !== rule.key))} aria-label={`Remover faixa ${index + 1}`}><Icon name="trash" size={16} /> Remover faixa</button>
              </div>
            ))}
          </div>
          {priceRules.length < 12 && <button type="button" className="btn btn-ghost btn-sm" onClick={addPriceRule}><Icon name="plus" size={16} /> Adicionar faixa de preço</button>}
          {priceRules.length === 0 && <small className="muted">Nenhuma faixa criada: os produtos mostram apenas o preço base.</small>}
          {priceRules.some((rule) => rule.origLabel) && <small className="muted">Renomear ou alterar a regra de uma faixa atualiza todos os produtos. Remover uma faixa apaga o valor dela em todos os produtos ao salvar.</small>}
        </fieldset>
      </div>
    </Modal>
  );
}