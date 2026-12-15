import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import BarcodeScanner from './BarcodeScanner.jsx';
import { sameCode } from '../lib/barcode.js';
import { useToast } from './Toast.jsx';
import { brl, centsToMasked, digits, formatStoredPhone, maskMoney, maskPhone, moneyToCents } from '../lib/format.js';
import { selectDiscountPriceOption } from '../../../shared/price-tiers.js';

const METHODS = [
  ['dinheiro', 'Dinheiro'],
  ['cartao', 'Cartão'],
  ['pix', 'Pix'],
];
const POS_LAYOUT_FIELDS = [
  ['customerName', 'Cliente'],
  ['customerPhone', 'Telefone do cliente'],
  ['notes', 'Observações'],
  ['discount', 'Desconto'],
  ['surcharge', 'Acréscimo'],
  ['paymentMethod', 'Forma de pagamento'],
  ['cashReceived', 'Valor recebido em dinheiro'],
  ['mixedFirst', 'Primeira forma de pagamento'],
  ['mixedAmount', 'Valor da primeira forma'],
  ['mixedSecond', 'Segunda forma de pagamento'],
];
const DEFAULT_POS_LAYOUT = Object.fromEntries(POS_LAYOUT_FIELDS.map(([key]) => [
  key,
  { width: ['customerName', 'customerPhone'].includes(key) ? 'half' : 'full', size: 'normal' },
]));
const imageUrl = (image) => image?.url || '';
const tierPrice = (product, cart, basePriceCents = product.priceCents, quantityIncrement = 0) => {
  if (!(basePriceCents > 0)) return null;
  const qty = cart.filter((line) => line.productId === product.id).reduce((sum, line) => sum + line.qty, 0) + quantityIncrement;
  const cartQty = cart.reduce((sum, line) => sum + line.qty, 0);
  const cartCents = cart.reduce((sum, line) => sum + line.baseCents * line.qty, 0) + basePriceCents * quantityIncrement;
  return selectDiscountPriceOption(product.priceOptions, (option) => option.scope === 'cart_quantity'
    ? cartQty + quantityIncrement >= (option.minQuantity || 1)
    : option.scope === 'cart_value'
      ? cartCents >= (option.minCartCents || 0)
      : qty >= (option.minQuantity || 1), basePriceCents);
};

function moneyInput(value, onChange, label) {
  return <input className="input" inputMode="numeric" aria-label={label} value={value} onChange={(event) => onChange(maskMoney(event.target.value))} placeholder="0,00" />;
}

function receiptMarkup(receipt, order) {
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const lines = order.items.map((item) => `<tr><td>${esc(item.qty)}× ${esc(item.name)}${item.variation ? `<small>${esc(item.variation)}</small>` : ''}</td><td>${esc(brl(item.totalCents))}</td></tr>`).join('');
  const payments = (order.paymentBreakdown || []).map((payment) => `<p>${esc(METHODS.find(([method]) => method === payment.method)?.[1] || payment.method)}: ${esc(brl(payment.amountCents))}</p>`).join('');
  return `<!doctype html><html lang="pt-br"><meta charset="utf-8"><title>Comprovante ${esc(order.code)}</title>
  <style>body{font:14px Arial,sans-serif;max-width:360px;margin:20px auto;color:#111}h1,h2,p{text-align:center;margin:5px 0}h1{font-size:20px}.tag{border:1px solid #111;padding:6px;margin:14px 0;text-align:center;font-weight:bold}table{width:100%;border-collapse:collapse;margin:12px 0}td{padding:6px 0;border-bottom:1px dashed #aaa}td:last-child{text-align:right}small{display:block;color:#444}.total{font-weight:bold;font-size:18px;border-top:2px solid #111;padding-top:8px}.muted{color:#555;font-size:12px}@media print{body{margin:0 auto}}</style>
  <body><h1>${esc(receipt.storeName)}</h1>${receipt.document ? `<p>${esc(receipt.document)}</p>` : ''}${receipt.address ? `<p>${esc(receipt.address)}</p>` : ''}${receipt.phone ? `<p>${esc(receipt.phone)}</p>` : ''}
  <div class="tag">COMPROVANTE NÃO FISCAL<br>Não substitui documento fiscal</div><p>Pedido ${esc(order.code)}</p><p>${new Date(order.createdAt).toLocaleString('pt-BR')}</p><p>${esc(order.customerName)}${order.customerPhone ? ` · ${esc(formatStoredPhone(order.customerPhone))}` : ''}</p>
  <table>${lines}</table><p>Subtotal: ${esc(brl(order.subtotalCents))}</p>${order.discountCents ? `<p>Desconto: −${esc(brl(order.discountCents))}</p>` : ''}${order.surchargeCents ? `<p>Acréscimo: +${esc(brl(order.surchargeCents))}</p>` : ''}<p class="total">Total: ${esc(brl(order.totalCents))}</p>${payments}${order.notes ? `<p class="muted">Observações: ${esc(order.notes)}</p>` : ''}${receipt.footer ? `<p>${esc(receipt.footer)}</p>` : ''}<p class="muted">Obrigado pela preferência!</p></body></html>`;
}

export default function PointOfSale({ onClose, allowCustomers = true, canSelectStockFlow = true }) {
  const toast = useToast();
  const [products, setProducts] = useState([]);
  const [stockFlows, setStockFlows] = useState([]);
  const [stockFlowId, setStockFlowId] = useState('');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState([]);
  const [autoCatalogPricing, setAutoCatalogPricing] = useState(() => {
    try { return localStorage.getItem('dm:pos:catalog-pricing') === 'catalog'; }
    catch { return false; }
  });
  const [scanning, setScanning] = useState(false);
  const pageRef = useRef(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', sync);
    return () => { document.removeEventListener('fullscreenchange', sync); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
  }, []);
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else pageRef.current?.requestFullscreen?.().catch(() => toast('Seu navegador não permitiu a tela cheia.', 'error'));
  }
  const [selection, setSelection] = useState(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customers, setCustomers] = useState([]);
  const [customerSuggestions, setCustomerSuggestions] = useState(false);
  const [suggestionField, setSuggestionField] = useState('');
  const [notes, setNotes] = useState('');
  const [discount, setDiscount] = useState('');
  const [surcharge, setSurcharge] = useState('');
  const [method, setMethod] = useState('dinheiro');
  const [mixedFirst, setMixedFirst] = useState('dinheiro');
  const [mixedSecond, setMixedSecond] = useState('pix');
  const [mixedAmount, setMixedAmount] = useState('');
  const [cashReceived, setCashReceived] = useState('');
  const [reserved, setReserved] = useState(false);
  const [layout, setLayout] = useState(DEFAULT_POS_LAYOUT);
  const [layoutForm, setLayoutForm] = useState(null);
  const [checkoutStep, setCheckoutStep] = useState(0);
  const [receipt, setReceipt] = useState(null);
  const [receiptForm, setReceiptForm] = useState(null);
  const [lastOrder, setLastOrder] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);

  const loadProducts = useCallback(() => api.get('/products').then((result) => {
    setProducts((result.products || []).filter((product) => product.active));
    if (!canSelectStockFlow) {
      const flows = result.stockFlows || [];
      setStockFlows(flows);
      setStockFlowId((current) => flows.some((flow) => String(flow.id) === current)
        ? current
        : String(flows.find((flow) => flow.isDefault)?.id || flows[0]?.id || ''));
    }
  }).catch((error) => toast(error.message, 'error')), [toast, canSelectStockFlow]);
  const loadStockFlows = useCallback(() => api.get('/inventory/flows').then((result) => {
    const flows = result.flows || [];
    setStockFlows(flows);
    setStockFlowId((current) => flows.some((flow) => String(flow.id) === current)
      ? current
      : String(flows.find((flow) => flow.isDefault)?.id || flows[0]?.id || ''));
  }).catch((error) => toast(error.message, 'error')), [toast]);
  useEffect(() => {
    loadProducts();
    api.get('/catalog/pos/settings').then((result) => {
      setReceipt(result.receipt);
      setLayout({ ...DEFAULT_POS_LAYOUT, ...(result.layout || {}) });
    }).catch((error) => toast(error.message, 'error'));
    api.get('/catalog/customers?days=3650').then((result) => {
      setCustomers(Array.isArray(result.customers) ? result.customers : []);
    }).catch((error) => toast(error.message, 'error'));
    if (canSelectStockFlow) loadStockFlows();
  }, [loadProducts, loadStockFlows, toast, canSelectStockFlow]);

  const selectedStockFlow = stockFlows.find((flow) => flow.id === Number(stockFlowId));
  const selectedStockFlowId = selectedStockFlow?.id || stockFlows.find((flow) => flow.isDefault)?.id;
  const barcodePrefixMatches = (barcode, query) => {
    const code = String(barcode || '').trim().toLocaleLowerCase('pt-BR');
    const prefix = String(query || '').trim().toLocaleLowerCase('pt-BR');
    if (!code || !prefix) return false;
    const normalizedCode = code.replace(/^0+/, '');
    const normalizedPrefix = prefix.replace(/^0+/, '');
    return code.startsWith(prefix) || (normalizedPrefix && normalizedCode.startsWith(normalizedPrefix));
  };
  const matchingProducts = products.filter((product) => (
    (selectedStockFlowId === undefined || !product.activeFlowIds || product.activeFlowIds.includes(selectedStockFlowId))
    && (
      `${product.name} ${product.category} ${product.description || ''}`.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR'))
      || barcodePrefixMatches(product.barcode, search)
      || (product.images || []).some((image) => barcodePrefixMatches(image.barcode, search))
    )
  ));
  const stockFor = (product, imageId = null) => {
    if (!canSelectStockFlow || !selectedStockFlow) return imageId
      ? product.images?.find((image) => image.id === imageId)?.stockQuantity ?? 0
      : product.stockQuantity;
    const variantKey = imageId ? `image:${imageId}` : 'product';
    return selectedStockFlow.levels.find((level) => level.productId === product.id && level.variantKey === variantKey)?.quantity ?? 0;
  };
  const availableVariations = (product) => (product.images || []).filter((image) => (
    !product.stockEnabled || stockFor(product, image.id) > 0
  ));
  const visibleProducts = matchingProducts.filter((product) => (
    !product.stockEnabled || !product.images?.length || availableVariations(product).length > 0
  ));
  const pricedCart = cart.map((line) => {
    if (!autoCatalogPricing) return line;
    const product = products.find((row) => row.id === line.productId);
    const tier = product ? tierPrice(product, cart, line.baseCents) : null;
    return { ...line, appliedPriceOption: tier, appliedPriceOptionId: tier?.id || null, unitCents: tier?.priceCents ?? line.baseCents };
  });
  const subtotalCents = pricedCart.reduce((sum, line) => sum + line.unitCents * line.qty, 0);
  const discountCents = moneyToCents(discount);
  const surchargeCents = moneyToCents(surcharge);
  const totalCents = Math.max(0, subtotalCents - discountCents + surchargeCents);
  const cartCount = cart.reduce((sum, line) => sum + line.qty, 0);
  function upcomingTierProgress(product) {
    const productQty = cart.filter((line) => line.productId === product.id).reduce((sum, line) => sum + line.qty, 0);
    const cartQty = cart.reduce((sum, line) => sum + line.qty, 0);
    const cartCents = cart.reduce((sum, line) => sum + line.baseCents * line.qty, 0);
    return (product.priceOptions || [])
      .filter((option) => option.priceCents > 0)
      .map((option) => {
        const isEligible = option.scope === 'cart_quantity'
          ? cartQty >= (option.minQuantity || 1)
          : option.scope === 'cart_value'
            ? cartCents >= (option.minCartCents || 0)
            : productQty >= (option.minQuantity || 1);
        if (isEligible) return null;
        const current = option.scope === 'cart_quantity' ? cartQty
          : option.scope === 'cart_value' ? cartCents : productQty;
        const target = option.scope === 'cart_value' ? option.minCartCents || 0 : option.minQuantity || 1;
        return { option, current, target, progress: Math.min(100, target > 0 ? current / target * 100 : 100) };
      })
      .filter(Boolean)
      .sort((a, b) => b.progress - a.progress)[0] || null;
  }
  const cashValue = moneyToCents(cashReceived);
  const splitFirstCents = moneyToCents(mixedAmount);
  const paymentBreakdown = useMemo(() => {
    if (method !== 'misto') return [{ method, amountCents: totalCents, receivedCents: method === 'dinheiro' ? Math.max(totalCents, cashValue) : totalCents }];
    return [
      { method: mixedFirst, amountCents: splitFirstCents, receivedCents: mixedFirst === 'dinheiro' ? (cashReceived ? cashValue : splitFirstCents) : splitFirstCents },
      { method: mixedSecond, amountCents: Math.max(0, totalCents - splitFirstCents), receivedCents: mixedSecond === 'dinheiro' ? (cashReceived ? cashValue : Math.max(0, totalCents - splitFirstCents)) : Math.max(0, totalCents - splitFirstCents) },
    ];
  }, [method, totalCents, cashValue, cashReceived, mixedFirst, mixedSecond, splitFirstCents]);
  const splitInvalid = method === 'misto' && (splitFirstCents < 1 || splitFirstCents >= totalCents || mixedFirst === mixedSecond);
  const splitError = splitFirstCents < 1
    ? totalCents < 2 ? 'O total precisa ser maior que R$ 0,01 para dividir o pagamento.' : 'Informe um valor maior que zero para a primeira forma.'
    : splitFirstCents >= totalCents
      ? 'O valor da primeira forma precisa ser menor que o total; o restante será pago pela segunda forma.'
      : mixedFirst === mixedSecond ? 'Escolha duas formas de pagamento diferentes.' : '';
  const changeCents = paymentBreakdown.filter((payment) => payment.method === 'dinheiro').reduce((sum, payment) => sum + Math.max(0, payment.receivedCents - payment.amountCents), 0);

  const activeLayout = layoutForm || layout;
  const fieldStyle = (key) => ({ gridColumn: activeLayout[key]?.width === 'half' ? 'span 1' : '1 / -1' });
  const fieldClass = (key) => `pos-configurable-field pos-field-size-${activeLayout[key]?.size || 'normal'}`;

  useEffect(() => {
    if (method === 'misto' && totalCents > 1 && (splitFirstCents < 1 || splitFirstCents >= totalCents)) {
      setMixedAmount(centsToMasked(Math.floor(totalCents / 2)));
    }
  }, [method, totalCents, splitFirstCents]);

  useEffect(() => {
    if (!cart.length) setCheckoutStep(0);
  }, [cart.length]);

  function chooseProduct(product) {
    const variations = availableVariations(product);
    if (variations.length || (!autoCatalogPricing && product.priceOptions?.some((option) => option.priceCents !== null))) {
      setSelection({ product, imageId: variations.length ? variations[0].id : null, priceOptionId: null });
      return;
    }
    addToCart(product, null, null);
  }

  function scanCode(raw) {
    const code = String(raw || '').trim();
    if (!code) return false;
    for (const product of products) {
      const image = (product.images || []).find((row) => sameCode(row.barcode, code));
      if (image) { addToCart(product, image.id, null); setSearch(''); return true; }
      if (sameCode(product.barcode, code)) { chooseProduct(product); setSearch(''); return true; }
    }
    toast(`Código ${code} não encontrado nos produtos.`, 'error');
    return false;
  }

  function addToCart(product, imageId, priceOptionId) {
    const image = (product.images || []).find((row) => row.id === imageId) || null;
    const variations = (product.images || []).length > 0;
    const baseCents = image?.priceCents ?? product.priceCents;
    const qtyInCart = cart.filter((line) => line.productId === product.id && line.imageId === imageId).reduce((sum, line) => sum + line.qty, 0);
    const stock = stockFor(product, image?.id || null);
    if (product.stockEnabled && qtyInCart + 1 > stock) {
      toast('Estoque insuficiente para essa opção.', 'error');
      return;
    }
    const tier = !autoCatalogPricing && priceOptionId ? product.priceOptions.find((option) => option.id === priceOptionId) : null;
    const unitCents = tier?.priceCents ?? baseCents;
    const key = `${product.id}-${image?.id || 'product'}-${tier?.id || 'base'}`;
    const variation = image ? [image.label, image.size, image.color].filter(Boolean).join(' · ') : '';
    setCart((current) => {
      const found = current.find((line) => line.key === key);
      if (found) return current.map((line) => line.key === key ? { ...line, qty: line.qty + 1, unitCents } : line);
      return [...current, {
        key, productId: product.id, imageId: variations ? image?.id : null, priceOptionId: tier?.id || null,
        name: product.name, variation, qty: 1, unitCents, baseCents, stockEnabled: Boolean(product.stockEnabled), stock,
      }];
    });
    setSelection(null);
    setCheckoutStep(0);
    setCartOpen(true);
  }

  function changeQty(key, delta) {
    setCart((current) => current.map((line) => {
      if (line.key !== key) return line;
      const qty = line.qty + delta;
      if (qty < 1) return line;
      if (line.stockEnabled && qty > line.stock) {
        toast('Estoque insuficiente para essa opção.', 'error');
        return line;
      }
      return { ...line, qty };
    }));
  }

  async function saveReceipt() {
    try {
      const result = await api.put('/catalog/pos/settings', { receipt: receiptForm });
      setReceipt(result.receipt);
      setReceiptForm(null);
      toast('Configuração do comprovante salva.');
    } catch (error) { toast(error.message, 'error'); }
  }

  async function saveLayout() {
    try {
      const result = await api.put('/catalog/pos/settings', { layout: layoutForm });
      setLayout({ ...DEFAULT_POS_LAYOUT, ...(result.layout || {}) });
      setLayoutForm(null);
      toast('Layout dos campos salvo.');
    } catch (error) { toast(error.message, 'error'); }
  }

  function cancelLayout() {
    setLayoutForm(null);
  }

  function continueToFinalization() {
    if (discountCents > subtotalCents) return toast('O desconto não pode superar o subtotal.', 'error');
    setCheckoutStep(2);
  }

  function selectCustomer(customer) {
    setCustomerName(customer.name || '');
    setCustomerPhone(formatStoredPhone(customer.phone || ''));
    setCustomerSuggestions(false);
    setSuggestionField('');
  }

  const customerMatches = useMemo(() => {
    if (!customerSuggestions) return [];
    const nameQuery = customerName.trim().toLocaleLowerCase('pt-BR');
    const phoneQuery = digits(customerPhone);
    const matches = customers.filter((customer) => {
      const name = String(customer.name || '').toLocaleLowerCase('pt-BR');
      const phone = digits(customer.phone);
      if (suggestionField === 'name') return !nameQuery || name.includes(nameQuery);
      if (suggestionField === 'phone') return !phoneQuery || phone.includes(phoneQuery) || name.includes(customerPhone.trim().toLocaleLowerCase('pt-BR'));
      return (!nameQuery || name.includes(nameQuery)) && (!phoneQuery || phone.includes(phoneQuery));
    });
    return matches.slice(0, 8);
  }, [customerSuggestions, suggestionField, customerName, customerPhone, customers]);

  async function checkout() {
    if (!cart.length) return toast('Adicione produtos ao carrinho.', 'error');
    if (discountCents > subtotalCents) return toast('O desconto não pode superar o subtotal.', 'error');
    if (!reserved && method === 'misto' && splitInvalid) return toast('Confira os valores e formas do pagamento misto.', 'error');
    if (!reserved && paymentBreakdown.some((payment) => payment.amountCents < 1 || payment.receivedCents < payment.amountCents)) return toast('Confira os valores recebidos.', 'error');
    if (!reserved && method === 'dinheiro' && cashReceived && cashValue < totalCents) return toast('O valor recebido é menor que o total.', 'error');
    setBusy(true);
    try {
      const result = await api.post('/catalog/pos/checkout', {
        items: pricedCart.map((line) => ({ productId: line.productId, imageId: line.imageId, priceOptionId: autoCatalogPricing ? line.appliedPriceOptionId : line.priceOptionId, qty: line.qty })),
        ...(canSelectStockFlow && stockFlowId ? { stockFlowId: Number(stockFlowId) } : {}),
        customerName, customerPhone, notes, discountCents, surchargeCents, payments: paymentBreakdown, reserved,
      });
      setLastOrder(result.order);
      setCart([]);
      setCustomerName('');
      setCustomerPhone('');
      setNotes('');
      setDiscount('');
      setSurcharge('');
      setCashReceived('');
      setMixedAmount('');
      setMethod('dinheiro');
      setReserved(false);
      setCheckoutStep(0);
      setCartOpen(false);
      loadProducts();
      if (canSelectStockFlow) loadStockFlows();
      if (receipt?.enabled) toast('Venda finalizada. Deseja imprimir o comprovante não fiscal?', 'success');
      else toast('Venda finalizada.');
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
  }

  function printReceipt(order) {
    if (!receipt?.enabled) return;
    const popup = window.open('', '_blank', 'width=420,height=720');
    if (!popup) {
      toast('Permita janelas pop-up para imprimir o comprovante.', 'error');
      return;
    }
    popup.onload = () => popup.print();
    popup.document.open();
    popup.document.write(receiptMarkup(receipt, order));
    popup.document.close();
  }

  function changeMethod(value) {
    setMethod(value);
    if (value === 'misto') setMixedAmount(centsToMasked(Math.floor(totalCents / 2)));
    else if (value === 'dinheiro') setCashReceived('');
  }

  function changeMixedFirst(value) {
    if (value === mixedSecond) setMixedSecond(mixedFirst);
    setMixedFirst(value);
  }

  function changeMixedSecond(value) {
    if (value === mixedFirst) setMixedFirst(mixedSecond);
    setMixedSecond(value);
  }

  function renderCart() {
    const steps = ['Venda atual', 'Opcionais', 'Finalização'];
    return (
      <>
        <div className="pos-cart-head">
          <h2>{steps[checkoutStep]}</h2>
          <button className="pos-cart-close" type="button" onClick={() => setCartOpen(false)} aria-label="Fechar carrinho">×</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setCart([]); setCheckoutStep(0); setCartOpen(false); }}>Limpar</button>
        </div>
        <ol className="pos-checkout-progress" aria-label="Etapas da venda">
          {steps.map((step, index) => <li key={step} className={index === checkoutStep ? 'is-current' : index < checkoutStep ? 'is-complete' : ''} aria-current={index === checkoutStep ? 'step' : undefined}>
            <span>{index + 1}</span>{step}
          </li>)}
        </ol>
        {checkoutStep === 0 && <>
          <div className="pos-cart-lines">
            {!cart.length ? <p className="muted">Escolha produtos para iniciar a venda.</p> : pricedCart.map((line) => (
              <article className="pos-cart-line" key={line.key}>
                <div><strong>{line.name}</strong>{line.variation && <small>{line.variation}</small>}{line.appliedPriceOption && <small>{line.appliedPriceOption.label} aplicado</small>}<small>{brl(line.unitCents)} cada</small></div>
                <div className="pos-line-actions">
                  <button type="button" className="pos-qty-btn" onClick={() => changeQty(line.key, -1)} aria-label={`Diminuir ${line.name}`}>−</button>
                  <strong>{line.qty}</strong>
                  <button type="button" className="pos-qty-btn" onClick={() => changeQty(line.key, 1)} aria-label={`Aumentar ${line.name}`}>+</button>
                  <button type="button" className="pos-remove" onClick={() => setCart((items) => items.filter((item) => item.key !== line.key))} aria-label={`Remover ${line.name}`}>×</button>
                </div>
                <b>{brl(line.unitCents * line.qty)}</b>
              </article>
            ))}
          </div>
          <div className="pos-total pos-grand-total"><span>Subtotal</span><strong>{brl(subtotalCents)}</strong></div>
          <button type="button" className="btn btn-primary pos-step-action" onClick={() => setCheckoutStep(1)} disabled={!cart.length}>Confirmar itens e continuar</button>
        </>}
        {checkoutStep === 1 && <div className="pos-checkout-fields">
          <p className="pos-step-description">Inclua os dados opcionais da venda antes de escolher o pagamento.</p>
          <label className={`${fieldClass('customerName')} pos-customer-field`} style={fieldStyle('customerName')}>Cliente (opcional)
            <input
              className="input"
              value={customerName}
              onChange={(event) => { setCustomerName(event.target.value); setCustomerSuggestions(true); setSuggestionField('name'); }}
              onFocus={() => { setCustomerSuggestions(true); setSuggestionField('name'); }}
              onBlur={() => window.setTimeout(() => setCustomerSuggestions(false), 150)}
              placeholder="Digite o nome do cliente"
              maxLength={120}
              autoComplete="off"
            />
          </label>
          {(allowCustomers || customerPhone) && <label className={`${fieldClass('customerPhone')} pos-customer-field`} style={fieldStyle('customerPhone')}>Telefone do cliente
            <input
              className="input"
              value={customerPhone}
              onChange={(event) => { setCustomerPhone(maskPhone(event.target.value)); setCustomerSuggestions(true); setSuggestionField('phone'); }}
              onFocus={() => { setCustomerSuggestions(true); setSuggestionField('phone'); }}
              onBlur={() => window.setTimeout(() => setCustomerSuggestions(false), 150)}
              placeholder="DDD + telefone"
              inputMode="tel"
              maxLength={20}
              autoComplete="off"
            />
          </label>}
          {customerSuggestions && customerMatches.length > 0 && (
            <div className="pos-customer-suggestions" role="listbox" aria-label="Clientes encontrados">
              {customerMatches.map((customer) => (
                <button type="button" role="option" aria-selected="false" key={customer.phone} onMouseDown={(event) => event.preventDefault()} onClick={() => selectCustomer(customer)}>
                  <span><strong>{customer.name}</strong><small>{formatStoredPhone(customer.phone)}</small></span>
                  {customer.orders > 0 && <small>{customer.orders === 1 ? '1 pedido' : `${customer.orders} pedidos`}</small>}
                </button>
              ))}
            </div>
          )}
          <label className={fieldClass('notes')} style={fieldStyle('notes')}>Observações do pedido
            <textarea className="input" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} rows={2} placeholder="Opcional" />
          </label>
          <div className="pos-adjustments">
            <label className={fieldClass('discount')} style={fieldStyle('discount')}>Desconto {moneyInput(discount, setDiscount, 'Valor do desconto')}</label>
            <label className={fieldClass('surcharge')} style={fieldStyle('surcharge')}>Acréscimo {moneyInput(surcharge, setSurcharge, 'Valor do acréscimo')}</label>
          </div>
          <div className="pos-step-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setCheckoutStep(0)}>Voltar à venda</button>
            <button type="button" className="btn btn-primary" onClick={continueToFinalization}>Continuar para pagamento</button>
          </div>
        </div>}
        {checkoutStep === 2 && <div className="pos-checkout-fields">
          <label className="pos-reserved-toggle">
            <input type="checkbox" checked={reserved} onChange={(event) => setReserved(event.target.checked)} />
            <span className="pos-reserved-copy"><strong>Criar venda reservada</strong><small className="muted">Fica pendente de pagamento e retém o estoque.</small></span>
          </label>
          {!reserved && <label className={fieldClass('paymentMethod')} style={fieldStyle('paymentMethod')}>Forma de pagamento
            <select className="input" value={method} onChange={(event) => changeMethod(event.target.value)}>
              {METHODS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              <option value="misto">Pagamento misto</option>
            </select>
          </label>}
          {!reserved && (method === 'misto' ? (
            <div className="pos-mixed">
              <label className={fieldClass('mixedFirst')} style={fieldStyle('mixedFirst')}>Primeira forma
                <select className="input" value={mixedFirst} onChange={(event) => changeMixedFirst(event.target.value)}>{METHODS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select>
              </label>
              <label className={fieldClass('mixedAmount')} style={fieldStyle('mixedAmount')}>Valor da primeira forma {moneyInput(mixedAmount, setMixedAmount, 'Valor da primeira forma de pagamento')}</label>
              <label className={fieldClass('mixedSecond')} style={fieldStyle('mixedSecond')}>Segunda forma
                <select className="input" value={mixedSecond} onChange={(event) => changeMixedSecond(event.target.value)}>{METHODS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select>
              </label>
              <p className="muted">Restante: {brl(Math.max(0, totalCents - splitFirstCents))}</p>
              {splitError && <p className="form-error" role="alert">{splitError}</p>}
              {(mixedFirst === 'dinheiro' || mixedSecond === 'dinheiro') && <label className={fieldClass('cashReceived')} style={fieldStyle('cashReceived')}>Valor recebido em dinheiro (opcional)
                {moneyInput(cashReceived, setCashReceived, 'Valor recebido em dinheiro')}
              </label>}
            </div>
          ) : method === 'dinheiro' ? (
            <label className={fieldClass('cashReceived')} style={fieldStyle('cashReceived')}>Valor recebido (opcional)
              {moneyInput(cashReceived, setCashReceived, 'Valor recebido em dinheiro')}
            </label>
          ) : null)}
          <div className="pos-total"><span>Subtotal</span><strong>{brl(subtotalCents)}</strong></div>
          {discountCents > 0 && <div className="pos-total"><span>Desconto</span><strong>− {brl(discountCents)}</strong></div>}
          {surchargeCents > 0 && <div className="pos-total"><span>Acréscimo</span><strong>+ {brl(surchargeCents)}</strong></div>}
          <div className="pos-total pos-grand-total"><span>Total</span><strong>{brl(totalCents)}</strong></div>
          {changeCents > 0 && <p className="pos-change">Troco: {brl(changeCents)}</p>}
          <div className="pos-step-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setCheckoutStep(1)}>Voltar aos opcionais</button>
            <button type="button" className="btn btn-primary" onClick={checkout} disabled={busy || !cart.length}>{busy ? 'Finalizando...' : reserved ? `Salvar venda reservada · ${brl(totalCents)}` : `Finalizar venda · ${brl(totalCents)}`}</button>
          </div>
        </div>}
      </>
    );
  }

  return (
    <section className="pos-page" ref={pageRef}>
      <header className="pos-header">
        <div>{onClose && <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>← Voltar</button>}<div><h1>Frente de caixa</h1><p className="muted">Venda rápida, estoque atualizado automaticamente.</p></div></div>
        <div className="pos-header-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setLayoutForm({ ...layout })}>Campos do caixa</button><button type="button" className="btn btn-ghost btn-sm" onClick={toggleFullscreen}>{fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => receipt && setReceiptForm({ ...receipt })} disabled={!receipt}>Comprovante</button><button type="button" className="btn btn-primary pos-mobile-cart" onClick={() => setCartOpen(true)}>Carrinho · {cartCount}</button></div>
      </header>
      <div className="pos-layout">
        <section className="pos-products-panel">
          <div className="pos-products-head"><h2>Produtos</h2>          <div className="pos-search-row"><input className="input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => {
                        // Leitor USB digita o código e envia Enter.
                        if (event.key !== 'Enter' || !search.trim()) return;
                        event.preventDefault();
                        const hit = products.some((p) => sameCode(p.barcode, search) || (p.images || []).some((i) => sameCode(i.barcode, search)));
                        if (hit) scanCode(search);
                      }} placeholder="Buscar produto, descrição, categoria ou código" aria-label="Buscar produtos do PDV" />
                      <button type="button" className="btn btn-ghost pos-scan-btn" onClick={() => setScanning(true)} aria-label="Bipar com a câmera" title="Bipar com a câmera"><Icon name="camera" size={20} /></button></div>
                      <button type="button" className={`btn btn-sm pos-pricing-toggle${autoCatalogPricing ? ' is-active' : ''}`} onClick={() => setAutoCatalogPricing((enabled) => {
                        const next = !enabled;
                        try { localStorage.setItem('dm:pos:catalog-pricing', next ? 'catalog' : 'manual'); }
                        catch { /* Mantém a preferência apenas nesta visita quando o armazenamento estiver indisponível. */ }
                        return next;
                      })} aria-pressed={autoCatalogPricing} title="Alternar cálculo automático conforme as faixas de preço do catálogo">
                        <Icon name="gear" size={17} /> Preço do catálogo {autoCatalogPricing ? 'ativo' : 'manual'}
                      </button>
                      {autoCatalogPricing && <small className="pos-pricing-hint">O preço é atualizado automaticamente conforme as quantidades e faixas do catálogo.</small>}
                      {canSelectStockFlow && stockFlows.length > 1 && <label className="pos-stock-flow">Fluxo de estoque
              <select className="input" value={stockFlowId} disabled={cart.length > 0} onChange={(event) => setStockFlowId(event.target.value)}>
                {stockFlows.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}{flow.isDefault ? ' (padrão do catálogo)' : ''}</option>)}
              </select>
              {cart.length > 0 && <small>Finalize ou limpe o carrinho para trocar o fluxo.</small>}
            </label>}
          </div>
          {!visibleProducts.length ? <div className="empty-hero"><h2>Nenhum produto disponível</h2><p>Cadastre e ative produtos para vender no caixa.</p></div> : (
            <div className="pos-product-grid">
              {visibleProducts.map((product) => {
                const image = product.mainImage || product.images?.find((row) => row.url);
                const baseCents = image?.priceCents ?? product.priceCents;
                const tier = autoCatalogPricing ? tierPrice(product, cart, baseCents, 1) : null;
                const unit = tier?.priceCents ?? baseCents;
                const availableStock = stockFor(product);
                const variantStocks = availableVariations(product).map((variant) => stockFor(product, variant.id));
                const unavailable = product.stockEnabled && (product.images?.length ? !variantStocks.some((stock) => stock > 0) : availableStock < 1);
                const progress = autoCatalogPricing ? upcomingTierProgress(product) : null;
                if (product.stockEnabled && product.images?.length && unavailable) return null;
                return (
                  <button type="button" className="pos-product-card" key={product.id} onClick={() => chooseProduct(product)} disabled={unavailable}>
                    <span className="pos-product-image">{imageUrl(image) ? <img src={imageUrl(image)} alt="" loading="lazy" /> : <span>{product.name.slice(0, 1).toUpperCase()}</span>}</span>
                    <span className="pos-product-name">{product.name}</span>
                    <span className="pos-product-category">{product.category}</span>
                    <strong>{unit > 0 ? brl(unit) : 'Preço não informado'}</strong>
                    {progress && <span className="pos-tier-progress" aria-label={`${progress.option.label}: ${Math.ceil(progress.progress)}% atingido`}>
                      <span className="pos-tier-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(progress.progress)}><span style={{ width: `${progress.progress}%` }} /></span>
                      <small>{progress.option.scope === 'cart_value'
                        ? `Faltam ${brl(Math.max(0, progress.target - progress.current))} para ${progress.option.label}`
                        : `Faltam ${Math.max(0, progress.target - progress.current)} ${progress.option.scope === 'cart_quantity' ? 'itens no carrinho' : 'unidades'} para ${progress.option.label}`}</small>
                    </span>}
                    {product.stockEnabled && <small>{unavailable ? 'Sem estoque' : `${product.images?.length ? variantStocks.reduce((sum, stock) => sum + stock, 0) : availableStock} em estoque`}</small>}
                  </button>
                );
              })}
            </div>
          )}
        </section>
        <aside className={`pos-cart-panel${cartOpen ? ' is-mobile-open' : ''}`}>
          {renderCart()}
        </aside>
      </div>
      {scanning && <BarcodeScanner onDetected={scanCode} onClose={() => setScanning(false)} />}
      {layoutForm && <Modal title="Dimensões dos campos do caixa" onClose={() => setLayoutForm(null)} wide
        footer={<><button className="btn btn-ghost" onClick={cancelLayout}>Cancelar</button><button className="btn btn-primary" onClick={saveLayout}>Salvar layout</button></>}>
        <p className="muted">Ajuste a largura e o tamanho de cada campo. O layout fica salvo separadamente para a loja atual.</p>
        <div className="pos-layout-settings">
          {POS_LAYOUT_FIELDS.map(([key, label]) => (
            <fieldset key={key}>
              <legend>{label}</legend>
              <label>Largura
                <select className="input" value={layoutForm[key]?.width || 'full'} onChange={(event) => setLayoutForm((current) => ({ ...current, [key]: { ...current[key], width: event.target.value } }))}>
                  <option value="full">Largura total</option>
                  <option value="half">Metade da linha</option>
                </select>
              </label>
              <label>Tamanho
                <select className="input" value={layoutForm[key]?.size || 'normal'} onChange={(event) => setLayoutForm((current) => ({ ...current, [key]: { ...current[key], size: event.target.value } }))}>
                  <option value="compact">Compacto</option>
                  <option value="normal">Normal</option>
                  <option value="large">Amplo</option>
                </select>
              </label>
            </fieldset>
          ))}
        </div>
      </Modal>}
      {selection && (
        <Modal title={`Adicionar ${selection.product.name}`} onClose={() => setSelection(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setSelection(null)}>Cancelar</button><button className="btn btn-primary" onClick={() => addToCart(selection.product, selection.imageId, selection.priceOptionId)} disabled={selection.product.stockEnabled && stockFor(selection.product, selection.imageId) < 1}>Adicionar ao carrinho</button></>}>
          <div className="pos-option-list">
            {(selection.product.images || []).length > 0 && <label>Variação
              <select className="input" value={selection.imageId || ''} onChange={(event) => setSelection((current) => ({ ...current, imageId: Number(event.target.value) }))}>
                {availableVariations(selection.product).map((image) => <option key={image.id} value={image.id}>{[image.label, image.size, image.color].filter(Boolean).join(' · ') || 'Opção'} · {brl(image.priceCents ?? selection.product.priceCents)}{selection.product.stockEnabled ? ` · estoque ${stockFor(selection.product, image.id)}` : ''}</option>)}
              </select>
            </label>}
            {!autoCatalogPricing && (selection.product.priceOptions || []).some((option) => option.priceCents !== null) && <label>Preço especial
              <select className="input" value={selection.priceOptionId || ''} onChange={(event) => setSelection((current) => ({ ...current, priceOptionId: event.target.value ? Number(event.target.value) : null }))}>
                <option value="">Preço padrão</option>
                {selection.product.priceOptions.filter((option) => option.priceCents !== null).map((option) => <option value={option.id} key={option.id}>{option.label} · {brl(option.priceCents)}</option>)}
              </select>
            </label>}
          </div>
        </Modal>
      )}
      {receiptForm && <Modal title="Comprovante não fiscal" onClose={() => setReceiptForm(null)}
        footer={<><button className="btn btn-ghost" onClick={() => setReceiptForm(null)}>Cancelar</button><button className="btn btn-primary" onClick={saveReceipt}>Salvar</button></>}>
        <p className="muted">Este comprovante não é nota fiscal e não substitui documento fiscal.</p>
        <label className="pos-check"><input type="checkbox" checked={receiptForm.enabled} onChange={(event) => setReceiptForm((value) => ({ ...value, enabled: event.target.checked }))} /> Oferecer impressão ao finalizar uma venda</label>
        {['storeName', 'document', 'address', 'phone', 'footer'].map((field) => <label className="pos-receipt-field" key={field}>{({ storeName: 'Nome da loja', document: 'Documento', address: 'Endereço', phone: 'Telefone', footer: 'Mensagem final' })[field]}<input className="input" value={receiptForm[field] || ''} onChange={(event) => setReceiptForm((value) => ({ ...value, [field]: event.target.value }))} maxLength={field === 'footer' ? 300 : 240} /></label>)}
      </Modal>}
      {lastOrder && <Modal title="Venda finalizada" onClose={() => setLastOrder(null)}
        footer={<><button className="btn btn-ghost" onClick={() => setLastOrder(null)}>Fechar</button>{receipt?.enabled && <button className="btn btn-primary" onClick={() => printReceipt(lastOrder)}>Imprimir comprovante</button>}</>}>
        <p>Pedido <strong>#{lastOrder.code}</strong> · {brl(lastOrder.totalCents)}</p>
        {receipt?.enabled ? <p>Deseja imprimir o comprovante não fiscal?</p> : <p className="muted">Configure um comprovante não fiscal para disponibilizar a impressão.</p>}
      </Modal>}
    </section>
  );
}
