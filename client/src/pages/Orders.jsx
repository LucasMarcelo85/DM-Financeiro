import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, getActiveStore, isShopMode, shopSlug } from '../api.js';
import CatalogSettings from '../components/CatalogSettings.jsx';
import HelpNote from '../components/HelpNote.jsx';
import Icon from '../components/Icon.jsx';
import StoreBar from '../components/StoreBar.jsx';
import CsvTransfer from '../components/CsvTransfer.jsx';
import Modal from '../components/Modal.jsx';
import PointOfSale from '../components/PointOfSale.jsx';
import RomaneioModal from '../components/RomaneioModal.jsx';
import BarcodeScanner from '../components/BarcodeScanner.jsx';
import { useToast } from '../components/Toast.jsx';
import { brl, centsToMasked, dateTimeBR, formatDoc, formatStoredPhone, maskMoney, moneyToCents, plural, whatsappPhone } from '../lib/format.js';
import { sameCode } from '../lib/barcode.js';
import { importCsvBatches } from '../lib/csv.js';
import { BRAZIL_MAP } from '../lib/brazilMap.js';
import { matchOrderVariation, orderVariationLabel } from '../lib/order-edit.js';

const DAY = 86400000;
const TYPE = { retirada: 'Retirada', excursao: 'Excursão', motoboy: 'Motoboy', correios: 'Correios' };
const PAYMENT_PROVIDER = { infinitepay: 'InfinitePay', manual: 'manualmente' };
const ORDER_CSV_COLUMNS = [
  { key: 'code', type: 'string' }, { key: 'customerName', type: 'string' }, { key: 'customerPhone', type: 'string' },
  { key: 'deliveryType', type: 'string' }, { key: 'delivery', type: 'json' }, { key: 'items', type: 'json' },
  { key: 'subtotalCents', type: 'number' }, { key: 'shippingCents', type: 'number' }, { key: 'totalCents', type: 'number' },
  { key: 'notes', type: 'string' }, { key: 'labels', type: 'json' }, { key: 'internalNote', type: 'string' },
  { key: 'status', type: 'string' }, { key: 'paymentStatus', type: 'string' },
  { key: 'source', type: 'string' }, { key: 'paymentMethod', type: 'string' }, { key: 'paymentBreakdown', type: 'json' },
  { key: 'discountCents', type: 'number' }, { key: 'surchargeCents', type: 'number' },
  { key: 'paymentProvider', type: 'string' }, { key: 'paymentId', type: 'string' }, { key: 'paymentProofUrl', type: 'string' },
  { key: 'sent', type: 'boolean' }, { key: 'paidAt', type: 'date' }, { key: 'createdAt', type: 'date' }, { key: 'deletedAt', type: 'date' },
];
const CUSTOMER_CSV_COLUMNS = [
  { key: 'name', type: 'string' }, { key: 'phone', type: 'string' }, { key: 'labels', type: 'json' },
  { key: 'notes', type: 'string' }, { key: 'updatedAt', type: 'date' },
];
const timeSince = (timestamp) => {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes === 0) return 'agora';
  if (minutes < 60) return `há ${plural(minutes, 'minuto', 'minutos')}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${plural(hours, 'hora', 'horas')}`;
  return `há ${plural(Math.floor(hours / 24), 'dia', 'dias')}`;
};
const compareByOldestOrder = (a, b) => {
  if (!a.lastOrderAt && !b.lastOrderAt) return a.name.localeCompare(b.name, 'pt-BR');
  if (!a.lastOrderAt) return 1;
  if (!b.lastOrderAt) return -1;
  return a.lastOrderAt - b.lastOrderAt || a.name.localeCompare(b.name, 'pt-BR');
};

function CustomerKindFilters({ value, onChange, counts }) {
  const options = [
    { key: 'all', label: 'Todos' },
    { key: 'recurring', label: 'Recorrentes' },
    { key: 'once', label: 'Uma compra' },
    { key: 'none', label: 'Sem compra' },
  ];
  return (
    <div className="od-kind-filters" role="group" aria-label="Filtrar clientes por compras">
      {options.map((option) => (
        <button key={option.key} type="button" className={value === option.key ? 'is-on' : ''} aria-pressed={value === option.key} onClick={() => onChange(option.key)}>
          <span>{option.label}</span><b>{counts[option.key]}</b>
        </button>
      ))}
    </div>
  );
}

const SALES_REGIONS = [
  { key: 'norte', name: 'Norte', ddds: [63, 68, 69, 91, 92, 93, 94, 95, 96, 97], color: '#0e9f6e' },
  { key: 'nordeste', name: 'Nordeste', ddds: [71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 98, 99], color: '#d97706' },
  { key: 'centro-oeste', name: 'Centro-Oeste', ddds: [61, 62, 64, 65, 66, 67], color: '#7c3aed' },
  { key: 'sudeste', name: 'Sudeste', ddds: [11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38], color: '#2563eb' },
  { key: 'sul', name: 'Sul', ddds: [41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55], color: '#db2777' },
];
const regionForPhone = (phone) => {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) digits = digits.slice(2);
  const ddd = Number(digits.slice(0, 2));
  return SALES_REGIONS.find((region) => region.ddds.includes(ddd)) || null;
};

function salesDaysInRange(salesByDay, days, from, to) {
  const salesByDate = new Map((salesByDay || []).map((day) => [day.date, day]));
  const today = new Date();
  const end = from && to
    ? new Date(`${to}T00:00:00Z`)
    : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const start = from && to
    ? new Date(`${from}T00:00:00Z`)
    : days === '0' && salesByDay?.length
      ? new Date(`${salesByDay[0].date}T00:00:00Z`)
      : new Date(end.getTime() - (Math.max(1, Number(days) || 7) - 1) * DAY);
  const rows = [];
  for (let date = start.getTime(); date <= end.getTime(); date += DAY) {
    const key = new Date(date).toISOString().slice(0, 10);
    const day = salesByDate.get(key) || {};
    rows.push({
      date: key,
      catalog: Number(day.catalog) || 0,
      pdv: Number(day.pdv) || 0,
      ai: Number(day.ai) || 0,
    });
  }
  return rows;
}

function StrategyDashboard({ data, days, from, to, periodLabel, query, sort, onSortChange, kind, onKindChange, onOpenCustomer }) {
  const [strategyView, setStrategyView] = useState('sales');
  const [activeRegion, setActiveRegion] = useState(null);
  const [selectedRegion, setSelectedRegion] = useState(null);
  const [visibleCount, setVisibleCount] = useState(100);
  const [salesDayPage, setSalesDayPage] = useState(0);
  useEffect(() => setVisibleCount(100), [query, sort, kind, days]);
  useEffect(() => setSalesDayPage(0), [days, from, to]);
  const customersByRegion = new Map(SALES_REGIONS.map((region) => [region.key, []]));
  const regionByPhone = new Map();
  let customersWithoutRegion = 0;
  for (const customer of data.customers) {
    const region = regionForPhone(customer.phone);
    regionByPhone.set(customer.phone, region);
    if (region) customersByRegion.get(region.key).push(customer);
    else customersWithoutRegion += 1;
  }
  const regions = SALES_REGIONS.map((region) => {
    const customers = customersByRegion.get(region.key);
    return {
      ...region,
      ...BRAZIL_MAP.centers[region.key],
      customers: customers.length,
      buyers: customers.filter((customer) => customer.orders > 0).length,
      salesCents: customers.reduce((sum, customer) => sum + customer.totalCents, 0),
      dddList: region.ddds.join(', '),
    };
  });
  const rankedRegions = [...regions].sort((a, b) => b.salesCents - a.salesCents);
  const regionColor = Object.fromEntries(regions.map((region) => [region.key, region.color]));
  const maxRegionCustomers = Math.max(1, ...regions.map((region) => region.customers));
  const highlight = (key) => ({ onMouseEnter: () => setActiveRegion(key), onMouseLeave: () => setActiveRegion(null), onFocus: () => setActiveRegion(key), onBlur: () => setActiveRegion(null) });
  const filtered = data.customers
    .filter((customer) => !query.trim() || `${customer.name} ${customer.phone} ${customer.labels.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()))
    .filter((customer) => kind === 'recurring' ? customer.orders > 1 : kind === 'once' ? customer.orders === 1 : kind === 'none' ? customer.orders === 0 : true)
    .sort((a, b) => {
      if (sort === 'low') return a.totalCents - b.totalCents;
      if (sort === 'recent') return (b.lastOrderAt || 0) - (a.lastOrderAt || 0);
      if (sort === 'oldest') return compareByOldestOrder(a, b);
      return b.totalCents - a.totalCents;
    });
  const salesChannels = (data.salesBreakdown || []).filter((channel) => channel.amountCents > 0);
  const maxChannelSales = Math.max(0, ...salesChannels.map((channel) => channel.amountCents));
  const salesDays = salesDaysInRange(data.salesByDay, days, from, to);
  const salesDayPageCount = Math.max(1, Math.ceil(salesDays.length / 7));
  const salesDayEnd = Math.max(0, salesDays.length - salesDayPage * 7);
  const salesDayStart = Math.max(0, salesDayEnd - 7);
  const visibleSalesDays = salesDays.slice(salesDayStart, salesDayEnd);
  const maxDailySales = Math.max(1, ...salesDays.map((day) => day.catalog + day.pdv + day.ai));

  return (
    <section className="od-strategy">
      <div className="od-strategy-heading">
        <div><h2>Estratégia de vendas</h2><p className="muted">Clientes, oportunidades e faturamento · {periodLabel || `últimos ${days} dias`}.</p></div>
      </div>
      <nav className="od-strategy-tabs" role="tablist" aria-label="Relatórios de estratégia de vendas">
        <button type="button" role="tab" id="od-strategy-tab-sales" aria-selected={strategyView === 'sales'} aria-controls="od-strategy-panel-sales" className={strategyView === 'sales' ? 'is-on' : ''} onClick={() => setStrategyView('sales')}>Faturamento</button>
        <button type="button" role="tab" id="od-strategy-tab-customers" aria-selected={strategyView === 'customers'} aria-controls="od-strategy-panel-customers" className={strategyView === 'customers' ? 'is-on' : ''} onClick={() => setStrategyView('customers')}>Clientes e oportunidades</button>
        <button type="button" role="tab" id="od-strategy-tab-regions" aria-selected={strategyView === 'regions'} aria-controls="od-strategy-panel-regions" className={strategyView === 'regions' ? 'is-on' : ''} onClick={() => setStrategyView('regions')}>Clientes por região</button>
      </nav>

      {strategyView === 'sales' && <section id="od-strategy-panel-sales" className="od-strategy-panel" role="tabpanel" aria-labelledby="od-strategy-tab-sales">
        <div className="od-stats od-strategy-stats">
          <article><span>Vendas pagas no período</span><strong>{brl(data.salesCents)}</strong></article>
          <article><span>Clientes que compraram</span><strong>{data.buyingCustomers}</strong></article>
          <article><span>Clientes cadastrados</span><strong>{data.totalCustomers}</strong></article>
        </div>
        <section className="od-strategy-sales-card">
          <div className="od-strategy-subhead"><div><h3>Faturamento por canal</h3><p className="muted small">Vendas pagas no período selecionado.</p></div></div>
          {salesChannels.length ? <div className="od-sales-chart-scroll">
            <div className="od-sales-chart" role="list" aria-label="Gráfico de colunas do faturamento pago por canal">
              {salesChannels.map((channel) => (
                <article key={channel.key} className={`od-sales-column is-${channel.source}`} role="listitem" title={`${channel.label}: ${brl(channel.amountCents)}`}>
                  <strong>{brl(channel.amountCents)}</strong>
                  <div className="od-sales-track" aria-hidden="true"><span className="od-sales-bar" style={{ height: `${Math.max(4, Math.round((channel.amountCents / maxChannelSales) * 100))}%` }} /></div>
                  <span>{channel.label}</span>
                </article>
              ))}
            </div>
          </div> : <p className="od-sales-empty muted">Ainda não há vendas pagas neste período.</p>}
        </section>
        <section className="od-strategy-sales-card od-daily-sales-card">
          <div className="od-strategy-subhead od-daily-sales-head">
            <div><h3>Faturamento diário</h3><p className="muted small">{periodLabel} · mostrando {salesDayStart + 1}–{salesDayEnd} de {salesDays.length} dias.</p></div>
            <div className="od-sales-day-pagination" aria-label="Navegar pelos dias de faturamento">
              <button type="button" className="btn btn-ghost btn-sm icon-btn" onClick={() => setSalesDayPage((page) => Math.min(salesDayPageCount - 1, page + 1))} disabled={salesDayPage >= salesDayPageCount - 1} aria-label="Mostrar dias anteriores" title="Mostrar dias anteriores"><Icon name="left" size={16} /></button>
              <span className="muted small">{salesDayPage + 1}/{salesDayPageCount}</span>
              <button type="button" className="btn btn-ghost btn-sm icon-btn" onClick={() => setSalesDayPage((page) => Math.max(0, page - 1))} disabled={salesDayPage === 0} aria-label="Mostrar dias seguintes" title="Mostrar dias seguintes"><Icon name="right" size={16} /></button>
            </div>
          </div>
          <div className="od-sales-days" role="list" aria-label="Colunas de faturamento por dia">
            {visibleSalesDays.map((day) => {
              const total = day.catalog + day.pdv + day.ai;
              return <article key={day.date} role="listitem" title={`${day.date}: ${brl(total)}`}>
                <strong>{brl(total)}</strong>
                <div className="od-sales-day-track" aria-hidden="true">
                  <div className="od-sales-day-bar" style={{ height: `${total ? Math.max(4, Math.round(total / maxDailySales * 100)) : 0}%` }}>
                    {day.catalog > 0 && <span className="is-catalog" style={{ height: `${day.catalog / total * 100}%` }} />}
                    {day.pdv > 0 && <span className="is-pdv" style={{ height: `${day.pdv / total * 100}%` }} />}
                    {day.ai > 0 && <span className="is-ai" style={{ height: `${day.ai / total * 100}%` }} />}
                  </div>
                </div>
                <small>{day.date.slice(8)}/{day.date.slice(5, 7)}</small>
              </article>;
            })}
          </div>
          <div className="od-sales-day-legend" aria-label="Canais de venda">
            <span className="is-catalog">Catálogo</span><span className="is-pdv">PDV</span><span className="is-ai">IA</span>
          </div>
        </section>
      </section>}

      {strategyView === 'customers' && <section id="od-strategy-panel-customers" className="od-strategy-panel od-strategy-customers" role="tabpanel" aria-labelledby="od-strategy-tab-customers">
        <div className="od-stats od-strategy-stats">
          <article><span>Clientes cadastrados</span><strong>{data.totalCustomers}</strong></article>
          <article><span>Compraram no período</span><strong>{data.buyingCustomers}</strong></article>
          <article><span>Recorrentes · 2+ pedidos</span><strong>{data.recurringCustomers}</strong></article>
          <article><span>Uma compra</span><strong>{data.oneTimeCustomers}</strong></article>
          <article><span>Oportunidades · sem compra</span><strong>{data.nonBuyingCustomers}</strong></article>
        </div>
          <div className="od-strategy-subhead"><div><h3>Clientes e oportunidades</h3><p className="muted small">Compare valor comprado e frequência neste período.</p></div></div>
          <div className="od-strategy-filters">
            <CustomerKindFilters value={kind} onChange={onKindChange} counts={{ all: data.totalCustomers, recurring: data.recurringCustomers, once: data.oneTimeCustomers, none: data.nonBuyingCustomers }} />
            <select className="input" value={sort} onChange={(event) => onSortChange(event.target.value)} aria-label="Ordenar clientes">
              <option value="high">Maior valor comprado</option><option value="low">Menor valor comprado</option><option value="recent">Pedido mais recente</option><option value="oldest">Pedido mais antigo</option>
            </select>
          </div>
          {!filtered.length ? <p className="muted">Nenhum cliente nesta categoria e período.</p> : (
            <ul className="od-strategy-customer-list">
              {filtered.slice(0, visibleCount).map((customer) => (
                <li key={customer.phone}>
                  {onOpenCustomer ? <button type="button" className="od-strategy-customer" onClick={() => onOpenCustomer(customer.phone)}>
                    <span className="od-strategy-customer-main"><strong>{customer.name}</strong><small>{formatStoredPhone(customer.phone)}{regionByPhone.get(customer.phone) ? ` · ${regionByPhone.get(customer.phone).name}` : ''}</small></span>
                    <span><small>Valor pago</small><b>{brl(customer.totalCents)}</b></span>
                    <span><small>Pedidos</small><b>{customer.orders}</b></span>
                    <span><small>Último pedido</small><b>{customer.lastOrderAt ? timeSince(customer.lastOrderAt) : '—'}</b></span>
                  </button> : <div className="od-strategy-customer">
                    <span className="od-strategy-customer-main"><strong>{customer.name}</strong><small>{formatStoredPhone(customer.phone)}{regionByPhone.get(customer.phone) ? ` · ${regionByPhone.get(customer.phone).name}` : ''}</small></span>
                    <span><small>Valor pago</small><b>{brl(customer.totalCents)}</b></span>
                    <span><small>Pedidos</small><b>{customer.orders}</b></span>
                    <span><small>Último pedido</small><b>{customer.lastOrderAt ? timeSince(customer.lastOrderAt) : '—'}</b></span>
                  </div>}
                </li>
              ))}
            </ul>
          )}
          {filtered.length > visibleCount && <button type="button" className="btn btn-ghost btn-sm od-load-more" onClick={() => setVisibleCount((count) => count + 100)}>Carregar mais clientes ({filtered.length - visibleCount} restantes)</button>}
      </section>}

      {strategyView === 'regions' && <section id="od-strategy-panel-regions" className="od-strategy-panel od-strategy-map-card" role="tabpanel" aria-labelledby="od-strategy-tab-regions">
          <div className="od-strategy-subhead"><div><h3>Clientes por região</h3><p className="muted small">Selecione um pino para explorar os DDDs e as cidades registradas nos pedidos. A região é aproximada pelo DDD.</p></div></div>
          <div className="od-brazil-map">
            <svg viewBox={`0 0 ${BRAZIL_MAP.width} ${BRAZIL_MAP.height}`} role="img" aria-label="Mapa do Brasil com os estados e os clientes agrupados por região">
              <g className="od-map-states">
                {BRAZIL_MAP.states.map((state) => (
                  <path key={state.uf} d={state.d} fill={regionColor[state.region]} className={`od-map-state${activeRegion === state.region ? ' is-active' : activeRegion ? ' is-dim' : ''}`}>
                    <title>{`${state.name} (${state.uf})`}</title>
                  </path>
                ))}
              </g>
              {[...regions].sort((a, b) => (a.key === activeRegion) - (b.key === activeRegion)).map((region) => {
                const scale = 0.8 + 0.5 * Math.sqrt(region.customers / maxRegionCustomers);
                const digits = String(region.customers).length;
                return (
                  <g key={region.key} className={`od-map-pin${activeRegion === region.key ? ' is-active' : ''}${region.customers === 0 ? ' is-empty' : ''}`} transform={`translate(${region.x} ${region.y})`} tabIndex={0} role="button" aria-pressed={selectedRegion === region.key} aria-label={`Ver detalhes de ${region.name}: ${region.customers} clientes`} onClick={() => setSelectedRegion((current) => current === region.key ? null : region.key)} onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelectedRegion((current) => current === region.key ? null : region.key);
                    }
                  }} {...highlight(region.key)}>
                    <ellipse className="od-map-pin-shadow" cx="0" cy="0" rx={6 * scale} ry={2.2 * scale} />
                    <g transform={`scale(${scale})`}>
                      <path className="od-map-pin-body" fill={region.color} d="M0 0C-4 -7 -13 -13 -13 -24a13 13 0 0 1 26 0C13 -13 4 -7 0 0Z" />
                      <circle cx="0" cy="-24" r="9.5" fill="#fff" fillOpacity="0.18" />
                      <text className="od-map-count" x="0" y="-24" textAnchor="middle" dominantBaseline="central" fontSize={digits > 3 ? 7.5 : digits > 2 ? 9 : 11.5}>{region.customers}</text>
                    </g>
                    <text className="od-map-label-halo" x="0" y={13 * scale} textAnchor="middle" fontSize="9" aria-hidden="true">{region.name}</text>
                    <text className="od-map-label" x="0" y={13 * scale} textAnchor="middle" fontSize="9">{region.name}</text>
                    <title>{`${region.name}: ${region.customers} clientes, ${brl(region.salesCents)} em vendas pagas`}</title>
                  </g>
                );
              })}
            </svg>
          </div>
          <div className="od-region-ranking">
            <article className="is-best"><span>Mais vende</span><strong>{rankedRegions[0].name}</strong><b>{brl(rankedRegions[0].salesCents)}</b></article>
              <article className="is-low"><span>Menos vende</span><strong>{rankedRegions[rankedRegions.length - 1].name}</strong><b>{brl(rankedRegions[rankedRegions.length - 1].salesCents)}</b></article>
          </div>
          {customersWithoutRegion > 0 && <p className="muted small">{customersWithoutRegion} {plural(customersWithoutRegion, 'cliente sem DDD identificado', 'clientes sem DDD identificado')} não aparecem no mapa.</p>}
          <ul className="od-region-list">
            {rankedRegions.map((region) => <li key={region.key} className={`${activeRegion === region.key ? 'is-active' : ''}${selectedRegion === region.key ? ' is-selected' : ''}`} tabIndex={0} role="button" aria-pressed={selectedRegion === region.key} onClick={() => setSelectedRegion((current) => current === region.key ? null : region.key)} onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setSelectedRegion((current) => current === region.key ? null : region.key);
              }
            }} {...highlight(region.key)}><span className="od-region-dot" style={{ background: region.color }} /><strong>{region.name}</strong><span>{region.customers} clientes · {region.buyers} compradores</span><b>{brl(region.salesCents)}</b></li>)}
          </ul>
          {selectedRegion && (() => {
            const region = regions.find((item) => item.key === selectedRegion);
            const customersInRegion = customersByRegion.get(selectedRegion);
            const cities = [...new Set(customersInRegion.map((customer) => customer.city).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
            return (
              <section className="od-region-detail" aria-live="polite">
                <div className="od-region-detail-heading">
                  <span className="od-region-dot" style={{ background: region.color }} />
                  <div><h4>{region.name}</h4><p className="muted small">DDDs: {region.dddList}</p></div>
                  <button type="button" className="icon-btn" onClick={() => setSelectedRegion(null)} aria-label="Fechar detalhes da região">×</button>
                </div>
                <p className="muted small">{customersInRegion.length} clientes · {cities.length ? `${cities.length} ${plural(cities.length, 'cidade registrada', 'cidades registradas')} nos pedidos` : 'Ainda não há cidade registrada nos pedidos desta região.'}</p>
                {cities.length > 0 && <p className="od-region-cities">{cities.join(' · ')}</p>}
                {customersInRegion.length > 0 && <ul className="od-region-detail-list">
                  {customersInRegion.map((customer) => <li key={customer.phone}>
                    <span><strong>{customer.name}</strong><small>{formatStoredPhone(customer.phone)}</small></span>
                    <span>{customer.city || 'Cidade não informada'}</span>
                    {onOpenCustomer && <button type="button" className="link-btn" onClick={() => onOpenCustomer(customer.phone)}>Ver cliente</button>}
                  </li>)}
                </ul>}
                <p className="muted small">As cidades vêm do endereço dos pedidos e podem não representar a cidade atual do cliente.</p>
              </section>
            );
          })()}
      </section>}
    </section>
  );
}

function deliveryText(o) {
  const d = o.delivery || {};
  if (o.deliveryType === 'retirada') return `${d.name || 'Retirada na loja'} · ${d.address || 'Endereço não informado'}`;
  if (o.deliveryType === 'excursao') return `Galpão ${d.warehouse} · ${d.address}, ${d.city}`;
  const addr = [d.street, d.number, d.district, d.city && `${d.city}${d.state ? `/${d.state}` : ''}`].filter(Boolean).join(', ');
  if (o.deliveryType === 'motoboy') return `${addr || 'Endereço não informado'}${d.zip ? ` · CEP ${d.zip}` : ''}${d.km ? ` · ${String(d.km).replace('.', ',')} km${d.approx ? ' (aprox.)' : ''}` : ''}${d.note ? ` · ${d.note}` : ''}`;
  return `${d.service || 'Correios'} · CEP ${d.zip}${d.days ? ` · prazo até ${d.days.max} dias` : ''}${addr ? ` · ${addr}` : ''}${d.cpf ? ` · CPF ${formatDoc(d.cpf)}` : ''}`;
}

function OrderProductThumb({ item, className = 'od-item-icon' }) {
  const src = item.photoUrl || item.imageUrl;
  return (
    <span className={className} aria-hidden="true">
      <Icon name="box" size={17} />
      {src && <img src={src} alt="" loading="lazy" decoding="async" />}
    </span>
  );
}

function OrderEditItemThumb({ item, products }) {
  const product = (products || []).find((row) => row.id === item.productId);
  const image = product?.images?.find((row) => row.id === item.imageId)
    || product?.images?.find((row) => row.url);
  const src = image?.url || product?.mainImage?.url;
  return (
    <span className="order-edit-item-thumb" aria-hidden="true">
      <Icon name="box" size={22} />
      {src && <img src={src} alt="" loading="lazy" decoding="async" />}
    </span>
  );
}

function OrderProductLightbox({ item, onClose }) {
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopImmediatePropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const src = item.photoUrl || item.imageUrl;
  return createPortal(
    <div className="od-product-lightbox" role="dialog" aria-modal="true" aria-label={`Produto ${item.name}`} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="od-product-lightbox-card">
        <button type="button" className="od-product-lightbox-close" onClick={onClose} aria-label="Fechar imagem" autoFocus>×</button>
        <div className="od-product-lightbox-image">
          {src ? <img src={src} alt={item.name} loading="eager" decoding="async" /> : <Icon name="box" size={64} />}
        </div>
        <div className="od-product-lightbox-info">
          <span className="muted small">Produto do pedido</span>
          <h3>{item.name}</h3>
          <p><strong>Variação</strong><span>{item.variation || 'Sem variação'}</span></p>
          <p><strong>Quantidade</strong><span>{item.qty}</span></p>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function Orders({ allow, initialTab, onClosePOS }) {
  const can = (key) => !allow || allow.includes(key);
  const toast = useToast();
  const [data, setData] = useState(null);
  const [customers, setCustomers] = useState(null);
  const [strategy, setStrategy] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [previewItem, setPreviewItem] = useState(null);
  const [customerForm, setCustomerForm] = useState(false);
  const [customerDelete, setCustomerDelete] = useState(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [period, setPeriod] = useState('30');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [deliveryType, setDeliveryType] = useState('');
  const [source, setSource] = useState('');
  const [orderSort, setOrderSort] = useState('recent');
  const [tab, setTab] = useState(() => initialTab || (can('pedidos') ? 'orders' : can('clientes') ? 'customers' : can('estrategia') ? 'strategy' : can('pdv') ? 'pos' : 'log'));
  const [customerKind, setCustomerKind] = useState('all');
  const [customerSort, setCustomerSort] = useState('high');
  const [customerVisibleCount, setCustomerVisibleCount] = useState(100);
  const [orderVisibleCount, setOrderVisibleCount] = useState(50);
  const [strategyKind, setStrategyKind] = useState('all');
  const [strategySort, setStrategySort] = useState('high');
  const [sel, setSel] = useState(new Set());
  const [confirm, setConfirm] = useState(null);
  const [settings, setSettings] = useState(false);
  const [romaneioRequest, setRomaneioRequest] = useState(null);
  const [editingOrder, setEditingOrder] = useState(null);
  const [expandedOrders, setExpandedOrders] = useState(new Set());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => setExpandedOrders(new Set()), [tab]);
  const toggleOrderItems = (orderId) => setExpandedOrders((current) => {
    const next = new Set(current);
    if (next.has(orderId)) next.delete(orderId);
    else next.add(orderId);
    return next;
  });

  const periodLabel = from && to
    ? `${new Date(`${from}T00:00:00`).toLocaleDateString('pt-BR')} a ${new Date(`${to}T00:00:00`).toLocaleDateString('pt-BR')}`
    : period === '0' ? 'todo o histórico' : `últimos ${period} dias`;
  const addDateRange = (params) => {
    if (from && to) {
      params.set('from', from);
      params.set('to', to);
    }
  };
  const load = useCallback(() => {
    if (tab === 'customers' || tab === 'strategy' || tab === 'pos' || !can('pedidos')) return Promise.resolve();
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    if (tab === 'log' && status) qs.set('status', status);
    qs.set('days', tab === 'paid' ? '30' : period);
    if (deliveryType) qs.set('deliveryType', deliveryType);
    if (source) qs.set('source', source);
    if (orderSort === 'oldest') qs.set('sort', orderSort);
    if (tab === 'log') qs.set('view', 'log');
    else if (tab === 'paid') qs.set('view', 'paid');
    else if (tab === 'reserved') qs.set('view', 'reserved');
    else if (tab === 'orders') qs.set('view', 'new');
    if (tab !== 'paid') addDateRange(qs);
    return api.get(`/catalog/orders?${qs}`).then((r) => alive.current && setData(r)).catch((e) => toast(e.message, 'error'));
  }, [q, status, period, from, to, deliveryType, source, orderSort, tab, toast, allow]);
  const loadCustomers = useCallback(() => {
    const params = new URLSearchParams({ days: period });
    addDateRange(params);
    return api.get(`/catalog/customers?${params}`).then((r) => alive.current && setCustomers(r)).catch((e) => toast(e.message, 'error'));
  }, [period, from, to, toast]);
  const loadStrategy = useCallback(() => {
    const params = new URLSearchParams({ days: period });
    addDateRange(params);
    return api.get(`/catalog/strategy?${params}`).then((r) => alive.current && setStrategy(r)).catch((e) => toast(e.message, 'error'));
  }, [period, from, to, toast]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q]);
  useEffect(() => { const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  useEffect(() => { if (tab === 'customers') loadCustomers(); }, [tab, loadCustomers]);
  useEffect(() => { if (tab === 'strategy') loadStrategy(); }, [tab, loadStrategy]);
  useEffect(() => setCustomerVisibleCount(100), [q, period, customerKind, customerSort]);
  useEffect(() => setOrderVisibleCount(50), [q, status, period, from, to, deliveryType, source, orderSort, tab]);

  const toggleSel = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function setDone(o) {
    try { await api.patch(`/catalog/orders/${o.id}`, { status: o.status === 'novo' ? 'atendido' : 'novo' }); load(); } catch (e) { toast(e.message, 'error'); }
  }
  function orderEdited() {
    setEditingOrder(null);
    toast('Itens do pedido atualizados.');
    load();
  }
  async function setSent(o) {
    try {
      await api.patch(`/catalog/orders/${o.id}/sent`, { sent: !o.sent });
      toast(o.sent ? 'Pedido desmarcado como enviado.' : 'Pedido marcado como enviado.');
      load();
    } catch (e) { toast(e.message, 'error'); }
  }
  async function restoreOrder(o) {
    try {
      await api.post(`/catalog/orders/${o.id}/restore`);
      toast('Pedido voltou para Pedidos e o estoque foi atualizado.');
      load();
    } catch (e) { toast(e.message, 'error'); }
  }
  async function doDelete(c) {
    setConfirm(null);
    try {
      const r = await api.post('/catalog/orders/bulk-delete', c.all ? { all: true, view: 'new', days: period, from, to, deliveryType, source, q } : { ids: c.ids });
      toast(`${plural(r.removed, 'pedido cancelado e enviado para Cancelados', 'pedidos cancelados e enviados para Cancelados')}.`);
      setSel(new Set());
      load();
    } catch (e) { toast(e.message, 'error'); }
  }
  async function openCustomer(phone) {
    const params = new URLSearchParams({ days: period });
    addDateRange(params);
    try { setCustomer(await api.get(`/catalog/customers/${encodeURIComponent(phone)}?${params}`)); } catch (e) { toast(e.message, 'error'); }
  }
  async function saveCustomer(patch) {
    if (!customer) return;
    try {
      const r = await api.patch(`/catalog/customers/${encodeURIComponent(customer.customer.phone)}`, patch);
      await openCustomer(r.customer.phone);
      await loadCustomers();
      if (tab === 'strategy') await loadStrategy();
      else load();
      toast('Dados do cliente salvos.');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function createCustomer(data) {
    try {
      await api.post('/catalog/customers', data);
      setCustomerForm(false);
      loadCustomers();
      toast('Cliente cadastrado.');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function deleteCustomer() {
    if (!customerDelete) return;
    try {
      await api.del(`/catalog/customers/${encodeURIComponent(customerDelete.phone)}`, { pin: customerDelete.pin });
      setCustomerDelete(null);
      setCustomer(null);
      loadCustomers();
      toast('Cadastro do cliente excluído. Os pedidos e relatórios históricos foram preservados.');
    } catch (e) { toast(e.message, 'error'); }
  }

  const shownCustomers = (customers?.customers || [])
    .filter((c) => !q.trim() || `${c.name} ${c.phone} ${c.labels.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()))
    .filter((c) => customerKind === 'recurring' ? c.orders > 1 : customerKind === 'once' ? c.orders === 1 : customerKind === 'none' ? c.orders === 0 : true)
    .sort((a, b) => {
      if (customerSort === 'low') return a.totalCents - b.totalCents;
      if (customerSort === 'recent') return (b.lastOrderAt || 0) - (a.lastOrderAt || 0);
      if (customerSort === 'oldest') return compareByOldestOrder(a, b);
      return b.totalCents - a.totalCents;
    });
  const isLog = tab === 'log';
  const isPaid = tab === 'paid';
  const isReserved = tab === 'reserved';
  const paidVisibleDays = data?.paidVisibleDays || 30;
  const hasActiveFilters = Boolean(q.trim() || status || from || to || deliveryType || source
    || ((tab === 'orders' || tab === 'log' || tab === 'paid') && orderSort !== 'recent')
    || (tab !== 'paid' && period !== '30')
    || (tab === 'customers' && (customerKind !== 'all' || customerSort !== 'high'))
    || (tab === 'strategy' && (strategyKind !== 'all' || strategySort !== 'high')));
  const clearFilters = () => {
    setQ('');
    setStatus('');
    setPeriod('30');
    setFrom('');
    setTo('');
    setDeliveryType('');
    setSource('');
    setOrderSort('recent');
    setCustomerKind('all');
    setCustomerSort('high');
    setStrategyKind('all');
    setStrategySort('high');
  };

  if (tab === 'pos') return <PointOfSale
    onClose={onClosePOS || (can('pedidos') ? () => setTab('orders') : can('clientes') ? () => setTab('customers') : can('estrategia') ? () => setTab('strategy') : null)}
    allowCustomers={can('clientes')}
    canSelectStockFlow={!allow || allow.includes('estoque')}
  />;

  return (
    <>
      <header className="page-head head-row">
        <div>
          <h1>Pedidos e clientes</h1>
          <HelpNote topic="pedidos" />
        </div>
        <div className="btn-group">
          {tab !== 'strategy' && can(tab === 'customers' ? 'clientes' : 'pedidos') && (
            <CsvTransfer
              resource={tab === 'customers' ? 'order-customers' : 'orders'}
              title={tab === 'customers' ? 'clientes' : 'pedidos'}
              filename={tab === 'customers' ? 'clientes-da-loja.csv' : 'pedidos.csv'}
              exportUrl={tab === 'customers' ? '/catalog/customers/export' : '/catalog/orders/export'}
              columns={tab === 'customers' ? CUSTOMER_CSV_COLUMNS : ORDER_CSV_COLUMNS}
              dateDescription={tab === 'customers' ? 'última atualização' : 'criação'}
              description={tab === 'customers'
                ? 'Exporte os clientes da loja, incluindo etiquetas e observações.'
                : 'Exporte pedidos ativos e cancelados, com itens, entrega e informações de pagamento.'}
              onImport={async (rows) => {
                const result = tab === 'customers'
                  ? await importCsvBatches(rows, (batch) => api.post('/catalog/customers/import', { customers: batch }), 500, 2 * 1024 * 1024)
                  : await importCsvBatches(rows, (batch) => api.post('/catalog/orders/import', { orders: batch }), 500, 5 * 1024 * 1024);
                if (tab === 'customers') loadCustomers();
                else load();
                return result;
              }}
            />
          )}
          {!isShopMode() && <button className="btn btn-ghost" onClick={() => setSettings(true)}><Icon name="gear" size={18} /> Entregas e frete</button>}
          {tab === 'orders' && can('pedidos') && <button className="btn btn-ghost" onClick={() => setRomaneioRequest({ orderId: null, archived: false })}><Icon name="printer" size={18} /> PDF / Romaneio</button>}
          {!isShopMode() && can('pdv') && <button className="btn btn-primary" onClick={() => setTab('pos')}>Abrir frente de caixa</button>}
          {tab === 'customers' && can('clientes') && <button className="btn btn-primary" onClick={() => setCustomerForm(true)}>Novo cliente</button>}
        </div>
      </header>
      <StoreBar />

      <nav className="od-tabs" aria-label="Área de pedidos">
        {can('pedidos') && (data?.fresh > 0 || tab === 'orders') && <button type="button" className={tab === 'orders' ? 'is-on' : ''} onClick={() => { setTab('orders'); setSel(new Set()); }}>Pedidos {data && <span>{data.fresh}</span>}</button>}
        {can('pedidos') && (data?.paidCount > 0 || tab === 'paid') && <button type="button" className={isPaid ? 'is-on' : ''} onClick={() => { setTab('paid'); setSel(new Set()); }}>Vendas {data && <span>{data.paidCount}</span>}</button>}
        {can('pedidos') && (data?.reservedCount > 0 || tab === 'reserved') && <button type="button" className={isReserved ? 'is-on' : ''} onClick={() => { setTab('reserved'); setSel(new Set()); }}>Reservados {data && <span>{data.reservedCount}</span>}</button>}
        {can('arquivados') && (data?.archived > 0 || tab === 'log') && <button type="button" className={tab === 'log' ? 'is-on' : ''} onClick={() => { setTab('log'); setSel(new Set()); }}>Cancelados {data && <span>{data.archived}</span>}</button>}
        {can('clientes') && <button type="button" className={tab === 'customers' ? 'is-on' : ''} onClick={() => { setTab('customers'); setSel(new Set()); }}>Cliente</button>}
        {can('estrategia') && <button type="button" className={tab === 'strategy' ? 'is-on' : ''} onClick={() => { setTab('strategy'); setSel(new Set()); }}>Estratégia</button>}
      </nav>

      {tab === 'orders' && data && (
        <div className="od-stats">
          <article><span>Pedidos novos</span><strong>{data.total}</strong></article>
          <article><span>Clientes cadastrados</span><strong>{data.customerCount}</strong></article>
          <article><span>Pedidos pagos ({paidVisibleDays} dias)</span><strong>{data.paidCount}</strong></article>
          <article><span>Vendido (pagos)</span><strong>{brl(data.stats.totalCents)}</strong></article>
          <article><span>Ticket médio</span><strong>{brl(data.stats.averageCents)}</strong></article>
        </div>
      )}

      {(tab !== 'customers' || customers) && (
        <div className={`od-bar${tab === 'strategy' ? ' od-bar-strategy' : ' od-bar-orders'}`}>
          <input className="input" type="search" placeholder={tab === 'customers' || tab === 'strategy' ? 'Buscar cliente, telefone ou etiqueta' : 'Buscar por nome, telefone, código ou etiqueta'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" />
          {tab === 'log' && (
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação">
              <option value="">Todas as situações</option>
              <option value="novo">Novos ({data?.fresh || 0})</option>
              <option value="atendido">Atendidos</option>
            </select>
          )}
          {tab !== 'paid' && <select className="input" value={period} onChange={(e) => { setPeriod(e.target.value); setFrom(''); setTo(''); }} aria-label="Período">
            <option value="7">Últimos 7 dias</option>
            <option value="30">Últimos 30 dias</option>
            <option value="60">Últimos 60 dias</option>
            <option value="90">Últimos 90 dias</option>
            <option value="180">Últimos 6 meses</option>
            <option value="365">Último ano</option>
            <option value="0">Todo o histórico</option>
          </select>}
          {tab !== 'paid' && <label className="od-date-filter"><span>De</span><input className="input" type="date" value={from} onChange={(event) => setFrom(event.target.value)} aria-label="Data inicial do período" /></label>}
          {tab !== 'paid' && <label className="od-date-filter"><span>Até</span><input className="input" type="date" value={to} onChange={(event) => setTo(event.target.value)} aria-label="Data final do período" /></label>}
          {tab !== 'paid' && (from || to) && (!from || !to) && <small className="muted">Informe as duas datas para aplicar o período personalizado.</small>}
          {(tab === 'orders' || tab === 'log' || tab === 'paid' || tab === 'reserved') && <select className="input" value={deliveryType} onChange={(e) => setDeliveryType(e.target.value)} aria-label="Forma de entrega">
            <option value="">Todas as entregas</option><option value="retirada">Retirada</option><option value="excursao">Excursão</option><option value="motoboy">Motoboy</option><option value="correios">Correios</option>
          </select>}
          {(tab === 'orders' || tab === 'paid' || tab === 'reserved') && <select className="input" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Origem do pedido">
            <option value="">Todas as origens</option><option value="catalog">Catálogo</option><option value="pdv">Frente de caixa (PDV)</option><option value="ai">Atendimento IA</option>
          </select>}
          {(tab === 'orders' || tab === 'log' || tab === 'paid' || tab === 'reserved') && <select className="input" value={orderSort} onChange={(event) => setOrderSort(event.target.value)} aria-label="Ordenar pedidos">
            <option value="recent">Pedidos mais recentes</option><option value="oldest">Pedidos mais antigos</option>
          </select>}
          {tab === 'customers' && <>
            <CustomerKindFilters value={customerKind} onChange={setCustomerKind} counts={{ all: customers?.totalCustomers || 0, recurring: customers?.recurringCustomers || 0, once: customers?.oneTimeCustomers || 0, none: customers?.nonBuyingCustomers || 0 }} />
            <select className="input" value={customerSort} onChange={(e) => setCustomerSort(e.target.value)} aria-label="Ordenar clientes">
              <option value="high">Maior valor</option><option value="low">Menor valor</option><option value="recent">Pedido mais recente</option><option value="oldest">Pedido mais antigo</option>
            </select>
          </>}
          {tab === 'orders' && sel.size > 0 && !isShopMode() && <button className="btn btn-danger btn-sm" onClick={() => setConfirm({ ids: [...sel] })}>Cancelar {plural(sel.size, 'pedido selecionado', 'pedidos selecionados')}</button>}
          {tab === 'orders' && data?.total > 0 && !isShopMode() && <button className="btn btn-ghost btn-sm" onClick={() => setConfirm({ all: true })}>Cancelar todos</button>}
          <button type="button" className="btn btn-ghost btn-sm od-clear-filters" onClick={clearFilters} disabled={!hasActiveFilters}><Icon name="x" size={16} /> Limpar filtros</button>
        </div>
      )}

      {tab === 'strategy' ? (
        strategy === null ? <p className="muted">Carregando estratégia...</p> : <StrategyDashboard
          data={strategy} days={period} from={from} to={to} periodLabel={periodLabel} query={q} sort={strategySort} onSortChange={setStrategySort}
          kind={strategyKind} onKindChange={setStrategyKind} onOpenCustomer={can('clientes') ? openCustomer : null}
        />
      ) : tab === 'customers' ? (
        customers === null ? <p className="muted">Carregando clientes...</p> : (
          <>
            {shownCustomers.length ? <div className="od-customer-list">
              {shownCustomers.slice(0, customerVisibleCount).map((c) => (
                <button type="button" key={c.phone} className="od-customer" onClick={() => openCustomer(c.phone)}>
                  <span className="od-customer-main"><strong>{c.name}</strong><small>{formatStoredPhone(c.phone)}</small><span>{c.labels.map((label) => <i className="od-customer-label" key={label}>{label}</i>)}</span></span>
                  <span><small>Total comprado</small><strong>{brl(c.totalCents)}</strong></span>
                  <span><small>Ticket médio</small><strong>{brl(c.averageCents)}</strong></span>
                  <span><small>Compras ({periodLabel})</small><strong>{c.orders}</strong></span>
                  <span><small>Último pedido</small><strong title={c.lastOrderAt ? dateTimeBR(c.lastOrderAt) : undefined}>{c.lastOrderAt ? timeSince(c.lastOrderAt) : 'Sem pedidos recentes'}</strong></span>
                </button>
              ))}
            </div> : <section className="empty-hero"><h2>Nenhum cliente encontrado</h2><p>Ajuste a busca ou o filtro de clientes.</p></section>}
            {shownCustomers.length > customerVisibleCount && <button type="button" className="btn btn-ghost btn-sm od-load-more" onClick={() => setCustomerVisibleCount((count) => count + 100)}>Carregar mais clientes ({shownCustomers.length - customerVisibleCount} restantes)</button>}
          </>
        )
      ) : isPaid && <p className="muted small">Pedidos pagos ficam visíveis nesta aba por até {paidVisibleDays} dias após a confirmação do pagamento.</p>}

      {tab !== 'strategy' && tab !== 'customers' && (data === null ? <p className="muted">Carregando...</p> : data.orders.length === 0 ? (
        <section className="empty-hero">
          <span className="action-icon action-icon-lg"><Icon name="receipt" size={32} /></span>
          <h2>{isLog ? 'Nenhum pedido cancelado' : isPaid ? `Nenhum pedido pago nos últimos ${paidVisibleDays} dias` : data.total ? 'Nada encontrado' : 'Nenhum pedido novo'}</h2>
          <p>{isLog ? `Pedidos cancelados aparecem aqui por até ${data.archivedRetentionDays} dias; os clientes e relatórios estratégicos são mantidos.` : isPaid ? `Os pedidos pagos deixam esta lista após ${paidVisibleDays} dias, mas os dados históricos e estratégicos permanecem preservados.` : data.total ? 'Tente outra busca ou filtro.' : 'Quando um cliente finalizar um pedido no seu catálogo, ele aparece aqui. Configure as entregas em “Entregas e frete”.'}</p>
        </section>
      ) : (
        <ul className={`od-list${isLog ? ' is-log' : ''}`}>
          {data.orders.slice(0, orderVisibleCount).map((o) => {
            const daysLeft = Math.max(0, Math.ceil(((o.deletedAt || o.createdAt) + data.archivedRetentionDays * DAY - Date.now()) / DAY));
            const freightToArrange = ['excursao', 'motoboy'].includes(o.deliveryType) && !o.shippingCents;
            const waPhone = whatsappPhone(o.customerPhone);
            const wa = waPhone ? `https://wa.me/${waPhone}?text=${encodeURIComponent(`Olá, ${o.customerName}! Sobre o seu pedido ${o.code}:`)}` : '';
            return (
              <li key={o.id} className={`od-card ${o.status === 'novo' ? 'is-new' : ''} ${o.sent ? 'is-sent' : ''}`}>
                <div className="od-head">
                  {!isLog && <label className="od-check"><input type="checkbox" checked={sel.has(o.id)} onChange={() => toggleSel(o.id)} aria-label={`Selecionar pedido ${o.code}`} /></label>}
                  <strong className="od-code">#{o.code}</strong>
                  {o.delivery?.serviceRecipientCount > 1 && o.delivery?.serviceRecipientName && <span className="tag">Atendimento · {o.delivery.serviceRecipientName}</span>}
                  <span className={`pill ${o.status === 'novo' ? 'pill-partial' : 'pill-sent'}`}>{o.status === 'novo' ? 'Novo' : 'Atendido'}</span>
                  <span className={`pill ${o.paymentStatus === 'paid' ? 'pill-sent' : 'pill-partial'}`}>{o.paymentStatus === 'paid' ? `Pago · ${PAYMENT_PROVIDER[o.paymentProvider] || 'online'}` : o.paymentStatus === 'pending' ? 'Pagamento pendente' : 'Não pago'}</span>
                  {o.source === 'pdv' ? <span className="tag">Frente de caixa</span> : <span className="tag">{o.source === 'ai' ? 'Atendimento IA' : TYPE[o.deliveryType]}</span>}
                  <span className="muted small od-date">{dateTimeBR(o.createdAt)}{isLog ? ` · apaga em ${plural(daysLeft, 'dia', 'dias')}` : ''}</span>
                </div>
                <div className="od-cust">
                  <span className="od-order-customer">{can('clientes') && o.customerPhone ? <button type="button" className="od-customer-link" onClick={() => openCustomer(o.customerPhone)}>{o.customerName}</button> : <strong>{o.customerName}</strong>}{o.customerPhone && <a href={wa} target="_blank" rel="noopener noreferrer">{formatStoredPhone(o.customerPhone)}</a>}<button type="button" className={`od-eye-toggle${expandedOrders.has(o.id) ? ' is-open' : ''}`} onClick={() => toggleOrderItems(o.id)} aria-expanded={expandedOrders.has(o.id)} aria-label={`${expandedOrders.has(o.id) ? 'Ocultar' : 'Mostrar'} produtos do pedido ${o.code}`} title={expandedOrders.has(o.id) ? 'Ocultar produtos' : 'Mostrar produtos'}><Icon name="eye" size={17} /></button></span>
                </div>
                {!isLog && <div className="od-actions od-actions-below-customer">
                  {waPhone && <a className="btn btn-primary btn-sm" href={wa} target="_blank" rel="noopener noreferrer"><Icon name="chat" size={16} /> Chamar no WhatsApp</a>}
                  <button className="btn btn-ghost btn-sm" onClick={() => setRomaneioRequest({ orderId: o.id, archived: false })}><Icon name="printer" size={16} /> Gerar romaneio</button>
                  {(o.paymentStatus !== 'paid' || o.source === 'pdv') && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingOrder(o)}><Icon name="edit" size={16} /> Editar pedido</button>}
                  {isPaid && <button type="button" className={`btn ${o.sent ? 'btn-ghost' : 'btn-success'} btn-sm`} onClick={() => setSent(o)}><Icon name="check" size={16} /> {o.sent ? 'Desmarcar enviado' : 'Marcar como enviado'}</button>}
                  {!isPaid && (o.source !== 'pdv' || o.historyImported || o.paymentStatus !== 'paid') && <button className={`btn ${o.status === 'novo' && o.paymentStatus !== 'paid' ? 'btn-success' : 'btn-ghost'} btn-sm`} onClick={() => setDone(o)}><Icon name="check" size={16} /> {o.status === 'novo' ? (o.paymentStatus === 'paid' ? 'Marcar como atendido' : 'Marcar como pago e atendido') : 'Voltar para novo'}</button>}
                  <button className="btn btn-danger btn-sm" onClick={() => setConfirm({ ids: [o.id] })} aria-label={`Cancelar pedido ${o.code}`} title="Cancelar"><Icon name="x" size={17} /> Cancelar</button>
                </div>}
                {isLog && <div className="od-actions od-actions-below-customer">
                  <button className="btn btn-ghost btn-sm" onClick={() => setRomaneioRequest({ orderId: o.id, archived: true })}><Icon name="printer" size={16} /> Gerar romaneio</button>
                  <button className="btn btn-primary btn-sm" onClick={() => restoreOrder(o)}><Icon name="undo" size={16} /> Voltar para pedido</button>
                </div>}
                {can('clientes') && o.customerLabels?.length > 0 && <div className="od-order-labels" aria-label="Etiquetas do cliente">{o.customerLabels.map((label, index) => <span className="od-customer-label" key={`${o.id}-${label}-${index}`}>{label}</span>)}</div>}
                {can('clientes') && o.customerNotes && <p className="od-notes is-internal"><Icon name="note" size={16} /><strong>Anotação interna do cliente:</strong><span>{o.customerNotes}</span></p>}
                {o.labels?.length > 0 && <div className="od-order-labels" aria-label="Etiquetas do pedido">{o.labels.map((label, index) => <span className="od-customer-label" key={`${o.id}-order-${label}-${index}`}>{label}</span>)}</div>}
                {o.internalNote && <p className="od-notes is-internal"><Icon name="note" size={16} /><strong>Anotação interna do pedido:</strong><span>{o.internalNote}</span></p>}
                {o.lastEditedByName && <p className="muted small">Última alteração por {o.lastEditedByName}{o.lastEditedAt ? ` · ${dateTimeBR(o.lastEditedAt)}` : ''}</p>}
                <p className="od-deliv">{deliveryText(o)}</p>
                {expandedOrders.has(o.id) && <ul className="od-items" aria-label="Produtos pedidos">{o.items.map((i, n) => (
                  <li key={n}>
                    <button type="button" className="od-item-image-trigger" onClick={() => setPreviewItem(i)} aria-label={`Ampliar ${i.name}${i.variation ? `, ${i.variation}` : ''}`} title="Clique para ampliar a imagem">
                      <OrderProductThumb item={i} className="od-item-icon" />
                    </button>
                    <span className="od-item-main">
                      <strong><span className="od-item-qty">{i.qty}×</span> {i.name}</strong>
                      {i.variation && <small>{i.variation}</small>}
                    </span>
                    <strong className="od-item-total">{brl(i.totalCents)}</strong>
                  </li>
                ))}</ul>}
                {o.notes && <p className="od-notes"><Icon name="note" size={16} /><strong>Observação do cliente:</strong><span>{o.notes}</span></p>}
                {o.source === 'pdv' && <p className="muted small">Pagamento: {(o.paymentBreakdown || []).map((payment) => `${payment.method}: ${brl(payment.amountCents)}`).join(' · ')}</p>}
                {o.paymentStatus === 'paid' && <p className="muted small">Pagamento confirmado{o.paymentId ? ` · ID ${o.paymentId}` : ''}{o.paidAt ? ` · ${dateTimeBR(o.paidAt)}` : ''}{o.paymentProofUrl ? <> · <a href={o.paymentProofUrl} download={`comprovante-${o.code}`}>Baixar comprovante</a></> : o.source !== 'pdv' ? ' · Comprovante ainda não disponibilizado pela InfinitePay.' : ''}</p>}
                <div className="od-total"><span>Subtotal {brl(o.subtotalCents)}</span>{o.discountCents > 0 && <span>Desconto −{brl(o.discountCents)}</span>}{o.surchargeCents > 0 && <span>Acréscimo +{brl(o.surchargeCents)}</span>}<span>{freightToArrange ? 'Frete a combinar' : `Frete ${brl(o.shippingCents)}${o.deliveryType === 'correios' ? ' (SuperFrete)' : ''}`}</span><strong>Total {brl(o.totalCents)}{freightToArrange ? ' + frete' : ''}</strong></div>
              </li>
            );
          })}
        </ul>
      ))}
      {(tab === 'orders' || tab === 'log' || tab === 'paid') && data && data.orders.length > orderVisibleCount && (
        <button type="button" className="btn btn-ghost btn-sm od-load-more" onClick={() => setOrderVisibleCount((count) => count + 50)}>
          Carregar mais pedidos ({data.orders.length - orderVisibleCount} restantes)
        </button>
      )}

      {settings && <CatalogSettings onClose={() => setSettings(false)} />}
      {editingOrder && <OrderEditModal order={editingOrder} onClose={() => setEditingOrder(null)} onSaved={orderEdited} />}
      {romaneioRequest && <RomaneioModal
        key={romaneioRequest.orderId || 'all'}
        products={[]}
        allowProducts={false}
        selectedOrderId={romaneioRequest.orderId}
        archived={romaneioRequest.archived}
        orderDays={period}
        dateFrom={from}
        dateTo={to}
        onClose={() => setRomaneioRequest(null)}
      />}
      {customer && <CustomerModal value={customer} periodLabel={periodLabel} onClose={() => setCustomer(null)} onSave={saveCustomer} onDelete={(phone) => setCustomerDelete({ phone, pin: '', pinRequired: customer.pinRequired })} />}
      {customerForm && <CustomerCreateModal onClose={() => setCustomerForm(false)} onSave={createCustomer} />}
      {customerDelete && <Modal title="Excluir cadastro do cliente?" onClose={() => setCustomerDelete(null)}
        footer={<><button className="btn btn-ghost" onClick={() => setCustomerDelete(null)}>Cancelar</button><button className="btn btn-danger" onClick={deleteCustomer}>Excluir cadastro</button></>}>
        <p>O cadastro do cliente será removido. Pedidos e relatórios históricos permanecem salvos.</p>
        {customerDelete.pinRequired && <label className="ce-field"><span>Confirme com seu PIN</span><input className="input" type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={customerDelete.pin} onChange={(event) => setCustomerDelete((current) => ({ ...current, pin: event.target.value }))} /></label>}
      </Modal>}
      {confirm && (
        <Modal title={confirm.all ? 'Cancelar todos os pedidos?' : 'Cancelar pedido(s)?'} onClose={() => setConfirm(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setConfirm(null)}>Voltar</button><button className="btn btn-danger" onClick={() => doDelete(confirm)}>Confirmar cancelamento</button></>}>
          <p>{confirm.all
            ? 'Todos os pedidos que correspondem aos filtros ativos serão cancelados e movidos para Cancelados.'
            : `${plural(confirm.ids.length, 'O pedido selecionado será cancelado', 'Os pedidos selecionados serão cancelados')} e movidos para Cancelados.`} O histórico dos pedidos cancelados fica por até 20 dias; os dados dos clientes e os relatórios estratégicos são mantidos.</p>
        </Modal>
      )}
      {previewItem && <OrderProductLightbox item={previewItem} onClose={() => setPreviewItem(null)} />}
    </>
  );
}

function orderEditDraftKey(order) {
  let scope;
  try {
    scope = isShopMode() ? `app:${shopSlug()}` : `panel:${getActiveStore() || 'main'}`;
  } catch {
    scope = isShopMode() ? `app:${shopSlug()}` : 'panel:main';
  }
  return `dm:order-edit-draft:v1:${scope}:${order.id}:${encodeURIComponent(order.code || '')}`;
}

function loadOrderEditDraft(order, key) {
  let saved;
  try {
    saved = localStorage.getItem(key);
  } catch {
    return { draft: null, error: 'O navegador bloqueou o armazenamento local. O rascunho não poderá ser salvo neste dispositivo.' };
  }
  if (!saved) return { draft: null, error: '' };
  try {
    const draft = JSON.parse(saved);
    const validItems = Array.isArray(draft?.items) && draft.items.every((item) => (
      Number.isSafeInteger(item.productId) && item.productId > 0
      && (item.imageId === null || Number.isSafeInteger(item.imageId) && item.imageId > 0)
      && Number.isSafeInteger(item.qty) && item.qty >= 1 && item.qty <= 99
      && Number.isSafeInteger(item.unitCents) && item.unitCents >= 0
      && Number.isSafeInteger(item.totalCents) && item.totalCents >= 0
    ));
    if (draft?.version !== 1 || draft.orderId !== order.id || !validItems
      || typeof draft.shipping !== 'string' || typeof draft.discount !== 'string'
      || typeof draft.surcharge !== 'string' || typeof draft.observation !== 'string') {
      return { draft: null, error: 'O rascunho salvo está inválido e não pôde ser recuperado.' };
    }
    if ((draft.orderLastEditedAt || null) !== (order.lastEditedAt || null)) return { draft: null, error: '' };
    return { draft, error: '' };
  } catch {
    return { draft: null, error: 'O rascunho salvo está corrompido e não pôde ser recuperado.' };
  }
}

function OrderEditModal({ order, onClose, onSaved }) {
  const toast = useToast();
  const barcodeInputRef = useRef(null);
  const [draftKey] = useState(() => orderEditDraftKey(order));
  const [initialDraft] = useState(() => loadOrderEditDraft(order, draftKey));
  const restoredDraft = initialDraft.draft;
  const [products, setProducts] = useState([]);
  const [items, setItems] = useState(() => restoredDraft?.items || (order.items || []).map((item) => ({
    productId: Number(item.productId),
    imageId: Number(item.imageId) || null,
    qty: Number(item.qty) || 1,
    name: item.name,
    variation: item.variation || '',
    unitCents: item.unitCents || 0,
    totalCents: item.totalCents || 0,
  })));
  const [barcode, setBarcode] = useState('');
  const [manualProductId, setManualProductId] = useState('');
  const [manualSearch, setManualSearch] = useState('');
  const [pendingProduct, setPendingProduct] = useState(null);
  const [pendingImageId, setPendingImageId] = useState('');
  const [removalMode, setRemovalMode] = useState(false);
  const [shipping, setShipping] = useState(restoredDraft?.shipping ?? centsToMasked(order.shippingCents));
  const [discount, setDiscount] = useState(restoredDraft?.discount ?? centsToMasked(order.discountCents || 0));
  const [surcharge, setSurcharge] = useState(restoredDraft?.surcharge ?? centsToMasked(order.surchargeCents || 0));
  const [observation, setObservation] = useState(restoredDraft?.observation ?? '');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draftDirty, setDraftDirty] = useState(false);
  const [draftStatus, setDraftStatus] = useState(initialDraft.error
    || (restoredDraft ? 'Rascunho anterior recuperado neste dispositivo.' : ''));

  useEffect(() => {
    let active = true;
    api.get(`/catalog/orders/${order.id}/edit-options`)
      .then((result) => {
        if (!active) return;
        const available = result.products || [];
        setProducts(available);
        if (restoredDraft) return;
        setItems((current) => current.flatMap((item) => {
          const product = available.find((row) => row.id === item.productId)
            || available.find((row) => row.name === item.name);
          if (!product) return [item];
          const productId = product.id;
          const variation = matchOrderVariation(product.images || [], item);
          const imageId = variation?.id || item.imageId || null;
          const unitCents = variation?.priceCents ?? product.priceCents ?? item.unitCents ?? 0;
          return [{ ...item, productId, imageId, name: product.name, variation: variation ? orderVariationLabel(variation) : item.variation, unitCents, totalCents: unitCents * item.qty }];
        }));
      })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [order.id, restoredDraft]);

  useEffect(() => {
    if (!draftDirty) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify({
        version: 1,
        orderId: order.id,
        orderLastEditedAt: order.lastEditedAt || null,
        items,
        shipping,
        discount,
        surcharge,
        observation,
      }));
      setDraftStatus('Rascunho salvo neste dispositivo.');
    } catch {
      setDraftStatus('Não foi possível salvar o rascunho neste dispositivo. Mantenha esta tela aberta para não perder as alterações.');
    }
  }, [draftDirty, draftKey, order.id, order.lastEditedAt, items, shipping, discount, surcharge, observation]);

  function addProduct(product, imageId = null) {
    if (product.images?.length && imageId === null) {
      setPendingProduct(product);
      setPendingImageId(String(product.images[0].id));
      return;
    }
    const image = product.images?.find((row) => row.id === imageId);
    const variation = image ? orderVariationLabel(image) : '';
    setDraftDirty(true);
    setItems((current) => {
      const existing = current.find((item) => item.productId === product.id && item.imageId === imageId);
      if (existing) return current.map((item) => item === existing
        ? { ...item, qty: Math.min(99, item.qty + 1), totalCents: item.unitCents * Math.min(99, item.qty + 1) }
        : item);
      return [...current, {
        productId: product.id,
        imageId,
        qty: 1,
        name: product.name,
        variation,
        unitCents: image?.priceCents ?? product.priceCents,
        totalCents: image?.priceCents ?? product.priceCents,
      }];
    });
    setError('');
  }

  function scanCode(raw) {
    const code = String(raw || '').trim();
    if (!code) return false;
    if (removalMode) {
      let itemIndex = -1;
      for (const product of products) {
        const image = (product.images || []).find((row) => sameCode(row.barcode, code));
        if (image) {
          itemIndex = items.findIndex((item) => item.productId === product.id && item.imageId === image.id);
          break;
        }
      }
      if (itemIndex < 0) {
        const product = products.find((row) => sameCode(row.barcode, code));
        if (product) itemIndex = items.findIndex((item) => item.productId === product.id);
      }
      if (itemIndex < 0) {
        toast('O produto bipado não está no pedido.', 'error');
        return false;
      }
      const removedName = items[itemIndex].name;
      setItems((current) => current.flatMap((item, index) => {
        if (index !== itemIndex) return [item];
        if (item.qty <= 1) return [];
        const qty = item.qty - 1;
        return [{ ...item, qty, totalCents: item.unitCents * qty }];
      }));
      setDraftDirty(true);
      setBarcode('');
      toast(`Uma unidade de ${removedName} foi retirada do pedido.`);
      return true;
    }
    for (const product of products) {
      if (product.active === false) continue;
      const image = (product.images || []).find((row) => sameCode(row.barcode, code));
      if (image) {
        addProduct(product, image.id);
        setBarcode('');
        return true;
      }
    }
    const product = products.find((row) => row.active !== false && sameCode(row.barcode, code));
    if (product) {
      if (product.images?.length) setScannerOpen(false);
      addProduct(product);
      setBarcode('');
      return true;
    }
    toast(`Código ${code} não encontrado nos produtos ativos.`, 'error');
    return false;
  }

  function toggleRemovalMode() {
    setRemovalMode((current) => !current);
    setBarcode('');
    requestAnimationFrame(() => barcodeInputRef.current?.focus());
  }

  function addManualProduct() {
    const product = products.find((row) => row.id === Number(manualProductId));
    if (!product || product.active === false) return;
    addProduct(product);
    setManualProductId('');
    setManualSearch('');
  }

  function changeQuantity(index, raw) {
    const qty = Number(raw);
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > 99) return;
    setDraftDirty(true);
    setItems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, qty, totalCents: item.unitCents * qty } : item));
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      await api.patch(`/catalog/orders/${order.id}/items`, {
        items: items.map(({ productId, imageId, qty }) => ({ productId, imageId, qty })),
        shippingCents: moneyToCents(shipping),
        discountCents: moneyToCents(discount),
        surchargeCents: moneyToCents(surcharge),
        notes: observation,
      });
      try {
        localStorage.removeItem(draftKey);
      } catch {
        setDraftStatus('Pedido salvo, mas não foi possível remover o rascunho local.');
      }
      onSaved();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  const subtotalCents = items.reduce((sum, item) => sum + item.unitCents * item.qty, 0);
  const shippingCents = moneyToCents(shipping);
  const discountCents = moneyToCents(discount);
  const surchargeCents = moneyToCents(surcharge);
  const totalCents = subtotalCents + shippingCents - discountCents + surchargeCents;

  return (
    <Modal title={`Editar itens do pedido #${order.code}`} onClose={busy ? () => {} : onClose}
      footer={<><button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button><button type="button" className="btn btn-primary" onClick={save} disabled={busy || loading || !items.length}>{busy ? 'Salvando...' : 'Salvar pedido'}</button></>}>
      <p className="muted small">{removalMode ? 'Modo de retirada ativo: cada bipagem retira uma unidade do produto identificado no pedido.' : 'Bipe para adicionar unidades ou escolha um produto manualmente.'} O valor total é calculado automaticamente e o estoque reservado é atualizado ao salvar.</p>
      {draftStatus && <p className={initialDraft.error || draftStatus.startsWith('Não foi possível') ? 'alert alert-warning' : 'muted small'} role={initialDraft.error || draftStatus.startsWith('Não foi possível') ? 'alert' : undefined}>{draftStatus}</p>}
      {order.paymentStatus === 'pending' && <p className="alert alert-warning">Ao salvar, o link de pagamento pendente será invalidado e o pedido voltará para “Não pago”.</p>}
      {order.paymentStatus === 'paid' && order.source === 'pdv' && <p className="alert alert-warning">Esta venda já foi paga no caixa. A edição não cobra nem estorna valores; trate manualmente qualquer diferença entre o total atualizado e o pagamento registrado.</p>}
      <form className="order-edit-barcode" onSubmit={(event) => { event.preventDefault(); scanCode(barcode); }}>
        <input ref={barcodeInputRef} className="input" autoFocus value={barcode} onChange={(event) => setBarcode(event.target.value)} placeholder={removalMode ? 'Bipe o produto para retirar uma unidade' : 'Bipe ou digite o código de barras'} aria-label={removalMode ? 'Código de barras para retirar produto' : 'Código de barras do produto'} disabled={loading || busy} />
        <button type="submit" className={`btn ${removalMode ? 'btn-danger' : 'btn-primary'}`} disabled={loading || busy || !barcode.trim()}>{removalMode ? 'Retirar unidade' : 'Adicionar'}</button>
        <button type="button" className="btn btn-ghost" onClick={() => setScannerOpen(true)} disabled={loading || busy} aria-label="Bipar com a câmera" title="Bipar com a câmera"><Icon name="camera" size={18} /></button>
        <button type="button" className={`btn ${removalMode ? 'btn-danger' : 'btn-ghost'}`} onClick={toggleRemovalMode} disabled={loading || busy} aria-label={removalMode ? 'Desativar modo de retirada' : 'Ativar modo de retirada'} title={removalMode ? 'Desativar modo de retirada' : 'Ativar modo de retirada'} aria-pressed={removalMode}><Icon name="gear" size={18} /></button>
      </form>
      <div className="order-edit-manual-product">
        <label className="field"><span>Adicionar produto manualmente</span>
          <div className="order-edit-product-search">
            <input className="input" type="search" value={manualSearch} onChange={(event) => {
              setManualSearch(event.target.value);
              setManualProductId('');
            }} placeholder="Digite nome, categoria, descrição, cor ou tamanho" aria-label="Buscar produto para adicionar" disabled={loading || busy} autoComplete="off" />
            {manualSearch.trim() && <ul className="order-edit-product-results" role="listbox" aria-label="Produtos encontrados">
              {products.filter((product) => {
                if (product.active === false) return false;
                const term = manualSearch.trim().toLocaleLowerCase('pt-BR');
                const variationText = (product.images || []).map((image) => [image.label, image.size, image.color, image.variationType, image.variationValue].filter(Boolean).join(' ')).join(' ');
                return [product.name, product.category, product.description, product.barcode, variationText]
                  .filter(Boolean)
                  .some((value) => String(value).toLocaleLowerCase('pt-BR').includes(term));
              }).slice(0, 20).map((product) => (
                <li key={product.id}>
                  <button type="button" className={manualProductId === String(product.id) ? 'is-selected' : ''} onClick={() => {
                    setManualProductId(String(product.id));
                    setManualSearch(product.name);
                  }} role="option" aria-selected={manualProductId === String(product.id)}>
                    <strong>{product.name}</strong>
                    <small>{[product.category, product.description].filter(Boolean).join(' · ')}</small>
                  </button>
                </li>
              ))}
              {products.filter((product) => {
                if (product.active === false) return false;
                const term = manualSearch.trim().toLocaleLowerCase('pt-BR');
                const variationText = (product.images || []).map((image) => [image.label, image.size, image.color, image.variationType, image.variationValue].filter(Boolean).join(' ')).join(' ');
                return [product.name, product.category, product.description, product.barcode, variationText]
                  .filter(Boolean)
                  .some((value) => String(value).toLocaleLowerCase('pt-BR').includes(term));
              }).length === 0 && <li className="muted">Nenhum produto encontrado.</li>}
            </ul>}
          </div>
        </label>
        <button type="button" className="btn btn-ghost" onClick={addManualProduct} disabled={loading || busy || !manualProductId}>Adicionar produto</button>
      </div>
      {loading ? <p className="muted">Carregando produtos disponíveis...</p> : items.length ? (
        <ul className="order-edit-items">
          {items.map((item, index) => (
            <li key={`${item.productId}-${item.imageId || 'product'}-${index}`}>
              <OrderEditItemThumb item={item} products={products} />
              <span className="order-edit-item-info"><strong>{item.name}</strong>{item.variation && <small>{item.variation}</small>}<small>{brl(item.unitCents)} cada</small></span>
              <label className="order-edit-qty"><span>Qtd.</span><input className="input" type="number" min="1" max="99" value={item.qty} onChange={(event) => changeQuantity(index, event.target.value)} aria-label={`Quantidade de ${item.name}`} disabled={busy} /></label>
              <strong>{brl(item.totalCents)}</strong>
              <button type="button" className="order-edit-remove" onClick={() => { setDraftDirty(true); setItems((current) => current.filter((_, itemIndex) => itemIndex !== index)); }} disabled={busy} aria-label={`Retirar ${item.name} do pedido`} title="Retirar do pedido"><Icon name="trash" size={18} /></button>
            </li>
          ))}
        </ul>
      ) : <p className="muted">O pedido precisa ter pelo menos um item. Bipe ou selecione um produto para adicioná-lo.</p>}
      {pendingProduct && <div className="order-edit-variant-select">
        <label className="field"><span>Escolha uma variação de {pendingProduct.name}</span><select className="input" value={pendingImageId} onChange={(event) => setPendingImageId(event.target.value)}>
          {(pendingProduct.images || []).map((image) => <option key={image.id} value={image.id}>{orderVariationLabel(image) || 'Opção'} · {brl(image.priceCents ?? pendingProduct.priceCents)}</option>)}
        </select></label>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => {
          addProduct(pendingProduct, Number(pendingImageId));
          setPendingProduct(null);
        }}>Adicionar variação</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPendingProduct(null)}>Cancelar</button>
      </div>}
      <div className="order-edit-financials">
        <label className="field"><span>Frete (R$)</span><input className="input" inputMode="numeric" value={shipping} onChange={(event) => { setDraftDirty(true); setShipping(maskMoney(event.target.value)); }} aria-label="Valor do frete" disabled={busy} /></label>
        <label className="field"><span>Desconto (R$)</span><input className="input" inputMode="numeric" value={discount} onChange={(event) => { setDraftDirty(true); setDiscount(maskMoney(event.target.value)); }} aria-label="Desconto do pedido" disabled={busy} /></label>
        <label className="field"><span>Acréscimo (R$)</span><input className="input" inputMode="numeric" value={surcharge} onChange={(event) => { setDraftDirty(true); setSurcharge(maskMoney(event.target.value)); }} aria-label="Acréscimo do pedido" disabled={busy} /></label>
        <label className="field"><span>Observação adicional <small>(opcional)</small></span><textarea className="input" rows="2" maxLength="500" value={observation} onChange={(event) => { setDraftDirty(true); setObservation(event.target.value); }} placeholder="Adicione uma observação sobre a alteração" disabled={busy} /></label>
        {order.notes && <p className="muted small order-edit-existing-note"><strong>Observação atual:</strong> {order.notes}</p>}
        <div className="order-edit-total"><span>Subtotal {brl(subtotalCents)}</span>{discountCents > 0 && <span>Desconto −{brl(discountCents)}</span>}{surchargeCents > 0 && <span>Acréscimo +{brl(surchargeCents)}</span>}<span>Frete {brl(shippingCents)}</span><strong>Total calculado {brl(totalCents)}</strong></div>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {scannerOpen && <BarcodeScanner onDetected={scanCode} onClose={() => setScannerOpen(false)} />}
    </Modal>
  );
}

function CustomerModal({ value, periodLabel, onClose, onSave, onDelete }) {
  const { customer, orders } = value;
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone);
  const [labels, setLabels] = useState(customer.labels.join(', '));
  const [notes, setNotes] = useState(customer.notes);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewItem, setPreviewItem] = useState(null);
  useEffect(() => {
    setName(customer.name);
    setPhone(customer.phone);
    setLabels(customer.labels.join(', '));
    setNotes(customer.notes);
    setPin('');
  }, [customer.phone, customer.name, customer.labels, customer.notes]);
  async function save() {
    setBusy(true);
    try { await onSave({ name, phone, labels: [...new Set(labels.split(',').map((x) => x.trim()).filter(Boolean))], notes, ...(value.pinRequired ? { pin } : {}) }); } finally { setBusy(false); }
  }
  return (
    <Modal title={customer.name} onClose={onClose} wide footer={<><button className="btn btn-ghost" onClick={onClose}>Fechar</button><button className="btn btn-danger" onClick={() => onDelete(customer.phone)}>Excluir cadastro</button><button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Salvando...' : 'Salvar cliente'}</button></>}>
      <p className="muted">{formatStoredPhone(customer.phone)} · {periodLabel}</p>
      <div className="form">
        <label className="ce-field"><span>Nome</span><input className="input input-sm" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
        <label className="ce-field"><span>Telefone</span><input className="input input-sm" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} inputMode="tel" /></label>
        <label className="ce-field"><span>Etiquetas separadas por vírgula</span><input className="input input-sm" value={labels} onChange={(e) => setLabels(e.target.value)} maxLength={620} placeholder="VIP, recorrente, atacado" /></label>
        <label className="ce-field"><span>Anotações</span><textarea className="input input-sm" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></label>
        {value.pinRequired && <label className="ce-field"><span>PIN de confirmação</span><input className="input input-sm" type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value)} /></label>}
      </div>
      <h3>Pedidos recentes</h3>
      {!orders.length ? <p className="muted">Nenhum pedido no período de retenção.</p> : (
        <ul className="od-customer-orders">{orders.map((o) => (
          <li key={o.id}>
            <strong>#{o.code}</strong><span>{dateTimeBR(o.createdAt)}</span><span>{o.items.reduce((sum, item) => sum + item.qty, 0)} itens</span><strong>{brl(o.totalCents)}</strong>
            <div className="od-recent-items" aria-label="Prévia dos produtos pedidos">
              {o.items.slice(0, 4).map((item, index) => <span key={`${item.productId}-${index}`} title={`${item.qty}× ${item.name}`}><OrderProductThumb item={item} className="od-recent-thumb" /><small>{item.qty}× {item.name}</small></span>)}
              {o.items.length > 4 && <b>+{o.items.length - 4}</b>}
            </div>
            <details><summary>Ver itens e entrega</summary>
              <ul className="od-customer-order-items">{o.items.map((item, index) => (
                <li key={`${item.productId}-${index}`}>
                  <button type="button" className="od-customer-product-card" onClick={() => setPreviewItem(item)} aria-label={`Ampliar ${item.name}${item.variation ? `, ${item.variation}` : ''}`}>
                    <OrderProductThumb item={item} className="od-customer-item-thumb" />
                    <span className="od-customer-item-info">
                      <strong>{item.name}</strong>
                      <small>{item.variation || 'Sem variação'}</small>
                      <small>{item.qty}× {brl(item.unitCents)}</small>
                      <b>{brl(item.totalCents)}</b>
                    </span>
                  </button>
                </li>
              ))}</ul>
              <p>{deliveryText(o)}</p>
            </details>
          </li>
        ))}</ul>
      )}
      {previewItem && <OrderProductLightbox item={previewItem} onClose={() => setPreviewItem(null)} />}
    </Modal>
  );
}

function CustomerCreateModal({ onClose, onSave }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  return <Modal title="Cadastrar cliente" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={name.trim().length < 2 || !phone.trim()} onClick={() => onSave({ name, phone })}>Salvar cliente</button></>}>
    <div className="form">
      <label className="ce-field"><span>Nome</span><input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} autoFocus /></label>
      <label className="ce-field"><span>Telefone</span><input className="input" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={20} inputMode="tel" /></label>
    </div>
  </Modal>;
}
