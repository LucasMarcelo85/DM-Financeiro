import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FaArrowLeft, FaArrowRight, FaCalendarDays, FaCloudArrowUp, FaInstagram, FaPlus, FaWandMagicSparkles } from 'react-icons/fa6';
import { api } from '../api.js';
import StoreBar from '../components/StoreBar.jsx';
import { useToast } from '../components/Toast.jsx';
import './Marketing.css';

const TOP_UPS = [[500, 'R$ 5'], [1000, 'R$ 10'], [2000, 'R$ 20'], [5000, 'R$ 50']];
const MIME_LIMITS = { 'image/jpeg': 8 * 1024 * 1024, 'video/mp4': 20 * 1024 * 1024 };
const TYPE_LABELS = { image: 'Post', carousel: 'Carrossel', reel: 'Reel', story: 'Story' };
const STATUS_LABELS = { draft: 'Rascunho', scheduled: 'Agendado', publishing: 'Publicando', published: 'Publicado', failed: 'Falhou', cancelled: 'Cancelado' };
const currency = (micros) => (Number(micros || 0) / 1_000_000).toLocaleString('pt-BR', {
  style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 6,
});
const fileDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ''));
  reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado.'));
  reader.readAsDataURL(file);
});
const localInputDate = (date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};
const calendarDays = (month) => {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return date;
  });
};

function MediaPreview({ asset, compact = false }) {
  return asset.mimeType === 'video/mp4'
    ? <video className={compact ? 'marketing-thumb' : 'marketing-preview'} src={asset.url} controls preload="metadata" />
    : <img className={compact ? 'marketing-thumb' : 'marketing-preview'} src={asset.url} alt={asset.name} loading="lazy" />;
}

export default function Marketing() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [savingPublication, setSavingPublication] = useState(false);
  const [request, setRequest] = useState('');
  const [sourceAssetId, setSourceAssetId] = useState('');
  const [imageError, setImageError] = useState('');
  const [imageNotice, setImageNotice] = useState('');
  const [publicationType, setPublicationType] = useState('image');
  const [caption, setCaption] = useState('');
  const [locationId, setLocationId] = useState('');
  const [altText, setAltText] = useState('');
  const [instagramAccountId, setInstagramAccountId] = useState('');
  const [selectedAssets, setSelectedAssets] = useState([]);
  const [scheduledFor, setScheduledFor] = useState('');
  const [publishNow, setPublishNow] = useState(false);
  const [userTags, setUserTags] = useState([]);
  const [tagDraft, setTagDraft] = useState({ username: '', x: '0.5', y: '0.5' });
  const [editingId, setEditingId] = useState(null);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [busyAction, setBusyAction] = useState('');
  const confirmedReturn = useRef('');
  const returnQuery = searchParams.toString();

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const result = await api.get('/marketing');
      setData(result);
    } catch (error) {
      setLoadError(error.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const params = new URLSearchParams(returnQuery);
    const status = params.get('instagram_status');
    if (!status) return;
    toast(
      status === 'connected' ? 'Conta profissional do Instagram conectada.'
        : status === 'expired' ? 'A autorização do Instagram expirou. Tente conectar novamente.'
          : 'Não foi possível conectar o Instagram. Confira as permissões e tente novamente.',
      status === 'connected' ? 'ok' : 'error',
    );
    params.delete('instagram_status');
    setSearchParams(params, { replace: true });
    if (status === 'connected') load();
  }, [load, returnQuery, setSearchParams, toast]);

  useEffect(() => {
    const params = new URLSearchParams(returnQuery);
    const orderNsu = params.get('order_nsu') || params.get('credit_order_nsu');
    const transactionNsu = params.get('transaction_nsu');
    const slug = params.get('slug');
    if (!orderNsu || !transactionNsu || !slug || confirmedReturn.current === orderNsu) return;
    confirmedReturn.current = orderNsu;
    api.post('/marketing/credits/confirm', {
      order_nsu: orderNsu, transaction_nsu: transactionNsu, slug, receipt_url: params.get('receipt_url'),
    }).then(() => {
      toast('Pagamento confirmado. Seus créditos já estão disponíveis.');
      params.delete('order_nsu');
      params.delete('credit_order_nsu');
      params.delete('transaction_nsu');
      params.delete('slug');
      params.delete('receipt_url');
      setSearchParams(params, { replace: true });
      load();
    }).catch((error) => {
      confirmedReturn.current = '';
      toast(error.message, 'error');
    });
  }, [load, returnQuery, setSearchParams, toast]);

  const accounts = data?.accounts || [];
  const publishableAccounts = accounts.filter((account) => account.canPublish);
  const assets = data?.assets || [];
  const publications = data?.publications || [];
  const selectedAccount = publishableAccounts.find((account) => String(account.id) === instagramAccountId);
  const currentMonthPosts = useMemo(() => publications.filter((publication) => {
    const timestamp = publication.scheduledAt || publication.publishedAt;
    if (!timestamp) return false;
    const date = new Date(timestamp);
    return date.getFullYear() === month.getFullYear() && date.getMonth() === month.getMonth();
  }), [month, publications]);
  const eventsByDay = useMemo(() => {
    const map = new Map();
    currentMonthPosts.forEach((publication) => {
      const date = new Date(publication.scheduledAt || publication.publishedAt);
      const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
      map.set(key, [...(map.get(key) || []), publication]);
    });
    return map;
  }, [currentMonthPosts]);
  const days = useMemo(() => calendarDays(month), [month]);

  const resetComposer = () => {
    setEditingId(null);
    setPublicationType('image');
    setCaption('');
    setLocationId('');
    setAltText('');
    setSelectedAssets([]);
    setScheduledFor('');
    setPublishNow(false);
    setUserTags([]);
    setTagDraft({ username: '', x: '0.5', y: '0.5' });
    setInstagramAccountId('');
  };

  const uploadFile = async (file, asSource = false) => {
    if (!Object.prototype.hasOwnProperty.call(MIME_LIMITS, file.type)) {
      toast('Envie imagem JPEG ou vídeo MP4.', 'error');
      return;
    }
    if (file.size > MIME_LIMITS[file.type]) {
      toast(`O arquivo deve ter no máximo ${MIME_LIMITS[file.type] / (1024 * 1024)} MB.`, 'error');
      return;
    }
    setUploading(true);
    try {
      const result = await api.post('/marketing/assets', {
        name: file.name,
        mimeType: file.type,
        data: await fileDataUrl(file),
      });
      setData((current) => current ? { ...current, assets: [result.asset, ...current.assets].slice(0, 100) } : current);
      if (asSource && file.type === 'image/jpeg') setSourceAssetId(String(result.asset.id));
      if (!asSource) setSelectedAssets((current) => [...current, result.asset.id]);
      toast('Mídia adicionada à biblioteca.');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const generateImages = async (event) => {
    event.preventDefault();
    if (!request.trim()) return;
    setGenerating(true);
    setImageError('');
    setImageNotice('');
    try {
      const result = await api.post('/marketing/images/generate', {
        prompt: request.trim(),
        ...(sourceAssetId ? { sourceAssetId: Number(sourceAssetId) } : {}),
      });
      setData((current) => current ? {
        ...current,
        assets: [...result.assets, ...current.assets].slice(0, 100),
        credits: result.credits || current.credits,
      } : current);
      setImageNotice(result.failures?.length
        ? `${result.assets.length} imagem(ns) criada(s). ${result.failures.map((item) => `${item.label}: ${item.message}`).join(' ')}`
        : `${result.assets.length} imagem(ns) pronta(s) na sua biblioteca.`);
      if (result.failures?.length) setImageError('Algumas variações não ficaram prontas.');
      setRequest('');
    } catch (error) {
      setImageError(error.message);
    } finally {
      setGenerating(false);
    }
  };

  const connectInstagram = async () => {
    setConnecting(true);
    try {
      const result = await api.post('/marketing/instagram/connect');
      window.location.assign(result.url);
    } catch (error) {
      toast(error.message, 'error');
      setConnecting(false);
    }
  };

  const buyCredits = async (amountCents) => {
    setCheckout(true);
    try {
      const result = await api.post('/marketing/credits/checkout', { amountCents });
      window.location.assign(result.url);
    } catch (error) {
      toast(error.message, 'error');
      setCheckout(false);
    }
  };

  const startEditing = (publication) => {
    setEditingId(publication.id);
    setPublicationType(publication.type);
    setCaption(publication.caption);
    setLocationId(publication.locationId);
    setAltText(publication.altText);
    setInstagramAccountId(publication.instagramAccountId ? String(publication.instagramAccountId) : '');
    setSelectedAssets(publication.media.map((asset) => asset.id));
    setScheduledFor(publication.scheduledAt ? localInputDate(new Date(publication.scheduledAt)) : '');
    setPublishNow(false);
    setUserTags(publication.userTags || []);
    document.getElementById('marketing-publisher')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const savePublication = async (event) => {
    event.preventDefault();
    if (!instagramAccountId && (publishNow || scheduledFor)) {
      toast('Conecte e selecione uma conta do Instagram para agendar ou publicar.', 'error');
      return;
    }
    setSavingPublication(true);
    const payload = {
      type: publicationType,
      caption: publicationType === 'story' ? '' : caption,
      locationId: publicationType === 'story' ? '' : locationId,
      altText: publicationType === 'image' ? altText : '',
      userTags: ['carousel', 'story'].includes(publicationType) ? [] : userTags,
      instagramAccountId: instagramAccountId ? Number(instagramAccountId) : null,
      assetIds: selectedAssets,
      scheduledAt: scheduledFor ? new Date(scheduledFor).toISOString() : null,
    };
    try {
      const result = editingId
        ? await api.patch(`/marketing/publications/${editingId}`, payload)
        : await api.post('/marketing/publications', payload);
      const publication = result.publication;
      if (publishNow) {
        try {
          await api.post(`/marketing/publications/${publication.id}/publish`);
          toast('Publicação enviada ao Instagram.');
        } catch (error) {
          toast(`A publicação foi salva, mas o Instagram não a publicou: ${error.message}`, 'error');
        }
      } else {
        toast(payload.scheduledAt ? 'Publicação agendada.' : 'Rascunho salvo.');
      }
      resetComposer();
      await load();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setSavingPublication(false);
    }
  };

  const managePublication = async (publication, action) => {
    setBusyAction(`${publication.id}:${action}`);
    try {
      if (action === 'cancel') {
        await api.del(`/marketing/publications/${publication.id}`);
        toast('Publicação cancelada.');
      } else if (action === 'publish') {
        await api.post(`/marketing/publications/${publication.id}/publish`);
        toast('Publicação enviada ao Instagram.');
      }
      await load();
    } catch (error) {
      toast(error.message, 'error');
      await load();
    } finally {
      setBusyAction('');
    }
  };

  const addUserTag = () => {
    const username = tagDraft.username.trim().replace(/^@/, '');
    const x = Number(tagDraft.x);
    const y = Number(tagDraft.y);
    if (!username || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
      toast('Informe o perfil e as coordenadas entre 0 e 1.', 'error');
      return;
    }
    setUserTags((current) => [...current, { username, x, y }]);
    setTagDraft({ username: '', x: '0.5', y: '0.5' });
  };

  const canChooseAsset = (asset) => {
    if (publicationType === 'image') return asset.mimeType === 'image/jpeg';
    if (publicationType === 'reel') return asset.mimeType === 'video/mp4';
    return asset.mimeType === 'image/jpeg' || asset.mimeType === 'video/mp4';
  };

  if (loading) return <><StoreBar /><div className="marketing-loading">Carregando Marketing…</div></>;

  return (
    <>
      <StoreBar />
      <div className="marketing-page">
        <header className="page-head marketing-heading">
          <div>
            <span className="marketing-eyebrow">DM SOLUÇÕES</span>
            <h1>Marketing</h1>
            <p className="muted">Crie conteúdos com IA e organize suas publicações do Instagram em um só lugar.</p>
          </div>
          <div className="marketing-credit-card">
            <span>Saldo de créditos IA</span>
            <strong>{data?.credits?.unlimited ? 'Ilimitado' : currency(data?.credits?.balanceMicros)}</strong>
            {!data?.credits?.unlimited && <div className="marketing-credit-actions">
              {TOP_UPS.map(([amountCents, label]) => (
                <button key={amountCents} type="button" className="btn btn-ghost btn-sm" disabled={checkout} onClick={() => buyCredits(amountCents)}>
                  {label}
                </button>
              ))}
            </div>}
          </div>
        </header>

        {loadError && <div className="marketing-alert marketing-alert-error"><p>{loadError}</p><button className="btn btn-ghost" onClick={load}>Tentar novamente</button></div>}

        <section className="marketing-grid">
          <article className="marketing-panel marketing-studio">
            <div className="marketing-panel-heading">
              <div><span className="marketing-step">01</span><h2>Estúdio de imagens</h2></div>
              <FaWandMagicSparkles aria-hidden="true" />
            </div>
            <p className="muted">Descreva sua ideia. Para editar, escolha uma imagem JPEG da biblioteca. Peça variações de cores no mesmo pedido.</p>
            <form className="marketing-form" onSubmit={generateImages}>
              <label className="field">
                <span>O que você quer criar ou editar?</span>
                <textarea value={request} onChange={(event) => setRequest(event.target.value)} rows="4" maxLength="4000" placeholder="Ex.: crie uma imagem de divulgação deste produto em azul, verde e coral, mantendo o mesmo enquadramento..." required />
              </label>
              <label className="field">
                <span>Imagem de referência <small>(opcional, JPEG)</small></span>
                <select value={sourceAssetId} onChange={(event) => setSourceAssetId(event.target.value)}>
                  <option value="">Criar uma imagem do zero</option>
                  {assets.filter((asset) => asset.mimeType === 'image/jpeg').map((asset) => (
                    <option key={asset.id} value={asset.id}>{asset.name}</option>
                  ))}
                </select>
              </label>
              <div className="marketing-form-actions">
                <label className="btn btn-ghost marketing-upload-label">
                  <FaCloudArrowUp /> {uploading ? 'Enviando…' : 'Enviar mídia'}
                  <input type="file" accept="image/jpeg,video/mp4" disabled={uploading} onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) uploadFile(file, true);
                    event.target.value = '';
                  }} />
                </label>
                <button className="btn btn-primary" type="submit" disabled={generating || !request.trim() || !data?.imageConfigured}>
                  {generating ? 'Criando imagens…' : <><FaWandMagicSparkles /> Gerar imagem</>}
                </button>
              </div>
            </form>
            <div className="marketing-alert marketing-alert-info">
              <strong>Vídeo com IA indisponível</strong>
              <span>Você pode enviar vídeos MP4 para publicá-los no Instagram; a edição ou criação de vídeo por IA não está disponível.</span>
            </div>
            {imageError && <p className="marketing-inline-error" role="alert">{imageError} {imageNotice}</p>}
            {!data?.imageConfigured && <p className="marketing-inline-error">A geração de imagens não está configurada no momento. Tente novamente mais tarde.</p>}
            {!imageError && imageNotice && <p className="marketing-inline-success">{imageNotice}</p>}
          </article>

          <article className="marketing-panel marketing-instagram">
            <div className="marketing-panel-heading">
              <div><span className="marketing-step">02</span><h2>Instagram</h2></div>
              <FaInstagram aria-hidden="true" />
            </div>
            <p className="muted">Use a conta profissional já conectada ao Atendimento com IA ou conecte uma nova.</p>
            {!accounts.length ? (
              <div className="marketing-connect-box">
                <FaInstagram aria-hidden="true" />
                <strong>Nenhuma conta conectada</strong>
                <p>Conecte uma conta profissional do Instagram. Para publicar, será necessário autorizar o novo acesso de publicação.</p>
                <button className="btn btn-primary" type="button" onClick={connectInstagram} disabled={!data?.instagramConfigured || connecting}>
                  {connecting ? 'Conectando…' : 'Conectar Instagram'}
                </button>
                {!data?.instagramConfigured && <small className="muted">A integração ainda não foi configurada pelo administrador.</small>}
              </div>
            ) : <div className="marketing-account-list">
              {accounts.map((account) => (
                <div className="marketing-account" key={account.id}>
                  <span className="marketing-instagram-avatar"><FaInstagram /></span>
                  <div className="marketing-account-info">
                    <strong>@{account.username}</strong>
                    <small>{account.canPublish ? 'Publicação autorizada' : 'Reconecte para autorizar publicação'}</small>
                  </div>
                  {account.canPublish ? <span className="marketing-status-pill status-published">Conectado</span>
                    : <button className="btn btn-ghost btn-sm" type="button" onClick={connectInstagram} disabled={connecting}>Reconectar</button>}
                </div>
              ))}
              <button className="btn btn-ghost" type="button" onClick={connectInstagram} disabled={!data?.instagramConfigured || connecting}>
                <FaPlus /> Conectar outra conta
              </button>
            </div>}
            <div className="marketing-instagram-notes">
              <strong>Recursos suportados</strong>
              <span>Posts, carrosséis, Reels e Stories em conta profissional. Marque perfis e informe um ID numérico de localização quando disponível.</span>
              <small>O Instagram impõe limites de formato e publicação. Stories não aceitam legenda ou localização pela API.</small>
            </div>
          </article>
        </section>

        <section className="marketing-panel marketing-publisher" id="marketing-publisher">
          <div className="marketing-panel-heading">
            <div><span className="marketing-step">03</span><h2>{editingId ? 'Editar publicação' : 'Preparar publicação'}</h2></div>
            {editingId && <button className="btn btn-ghost btn-sm" type="button" onClick={resetComposer}>Cancelar edição</button>}
          </div>
          <form className="marketing-publish-form" onSubmit={savePublication}>
            <div className="marketing-publish-controls">
              <label className="field">
                <span>Formato</span>
                <select value={publicationType} onChange={(event) => {
                  setPublicationType(event.target.value);
                  setSelectedAssets([]);
                  if (event.target.value === 'story') { setCaption(''); setLocationId(''); setAltText(''); }
                }}>
                  <option value="image">Post de imagem</option>
                  <option value="carousel">Carrossel</option>
                  <option value="reel">Reel (MP4)</option>
                  <option value="story">Story</option>
                </select>
              </label>
              <label className="field">
                <span>Conta do Instagram</span>
                <select value={instagramAccountId} onChange={(event) => setInstagramAccountId(event.target.value)}>
                  <option value="">Selecione uma conta</option>
                  {publishableAccounts.map((account) => <option value={account.id} key={account.id}>@{account.username}</option>)}
                </select>
              </label>
              <label className="field">
                <span>Data e horário</span>
                <input type="datetime-local" value={scheduledFor} min={localInputDate(new Date(Date.now() + 60000))} onChange={(event) => setScheduledFor(event.target.value)} />
                <small className="muted">Deixe vazio para salvar como rascunho. Agendamentos são individuais, sem repetição automática.</small>
              </label>
            </div>
            <div className="marketing-media-picker">
              <div className="marketing-subheading">
                <div><h3>Escolha as mídias</h3><span className="muted">{publicationType === 'carousel' ? 'Selecione de 2 a 20 itens.' : 'Selecione um arquivo compatível.'}</span></div>
                <label className="btn btn-ghost btn-sm marketing-upload-label"><FaCloudArrowUp /> Adicionar arquivo
                  <input type="file" accept="image/jpeg,video/mp4" disabled={uploading} onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) uploadFile(file);
                    event.target.value = '';
                  }} />
                </label>
              </div>
              {!assets.length ? <p className="marketing-empty">Sua biblioteca está vazia. Envie uma imagem ou crie uma com IA.</p> : (
                <div className="marketing-asset-grid">
                  {assets.map((asset) => {
                    const checked = selectedAssets.includes(asset.id);
                    const available = canChooseAsset(asset);
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        disabled={!available}
                        className={`marketing-asset-card${checked ? ' is-selected' : ''}${!available ? ' is-unavailable' : ''}`}
                        onClick={() => setSelectedAssets((current) => checked
                          ? current.filter((id) => id !== asset.id)
                          : publicationType !== 'carousel' ? [asset.id] : current.length >= 20 ? current : [...current, asset.id])}
                        aria-pressed={checked}
                        title={available ? asset.name : 'Formato incompatível com esta publicação'}
                      >
                        <MediaPreview asset={asset} compact />
                        <span className="marketing-asset-meta"><strong>{asset.name}</strong><small>{asset.source === 'generated' || asset.source === 'edited' ? 'Criada com IA' : asset.mimeType === 'video/mp4' ? 'Vídeo MP4' : 'JPEG'}</small></span>
                        <span className="marketing-check">{checked ? '✓' : '+'}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {selectedAssets.length > 0 && <p className="marketing-selected-count">{selectedAssets.length} mídia(s) selecionada(s)</p>}
            </div>
            {publicationType !== 'story' && <div className="marketing-publish-fields">
              <label className="field marketing-caption-field">
                <span>Legenda e menções</span>
                <textarea rows="3" maxLength="2200" value={caption} onChange={(event) => setCaption(event.target.value)} placeholder="Escreva sua legenda. Use @ para mencionar perfis e # para hashtags." />
                <small>{caption.length}/2200 caracteres</small>
              </label>
              {publicationType === 'image' && <label className="field">
                <span>Descrição alternativa <small>(acessibilidade)</small></span>
                <input value={altText} onChange={(event) => setAltText(event.target.value)} maxLength="1000" placeholder="Descreva a imagem para pessoas com deficiência visual" />
              </label>}
              <label className="field">
                <span>ID da localização <small>(opcional)</small></span>
                <input inputMode="numeric" value={locationId} onChange={(event) => setLocationId(event.target.value.replace(/\D/g, ''))} maxLength="100" placeholder="ID numérico informado pelo Instagram" />
              </label>
              {publicationType !== 'carousel' && <div className="field marketing-tag-field">
                <span>Marcação de perfil <small>(opcional, em publicações de imagem)</small></span>
                <div className="marketing-tag-inputs">
                  <input value={tagDraft.username} onChange={(event) => setTagDraft((current) => ({ ...current, username: event.target.value }))} placeholder="@perfil" aria-label="Perfil para marcar" />
                  <input type="number" min="0" max="1" step="0.01" value={tagDraft.x} onChange={(event) => setTagDraft((current) => ({ ...current, x: event.target.value }))} aria-label="Posição horizontal da marcação" />
                  <input type="number" min="0" max="1" step="0.01" value={tagDraft.y} onChange={(event) => setTagDraft((current) => ({ ...current, y: event.target.value }))} aria-label="Posição vertical da marcação" />
                  <button className="btn btn-ghost btn-sm" type="button" onClick={addUserTag}>Adicionar</button>
                </div>
                <small className="muted">Posições relativas de 0 a 1 (0,5 = centro da imagem).</small>
                {userTags.length > 0 && <div className="marketing-tags">{userTags.map((tag, index) => (
                  <button type="button" key={`${tag.username}-${index}`} onClick={() => setUserTags((current) => current.filter((_, itemIndex) => itemIndex !== index))}>
                    @{tag.username} ({tag.x}, {tag.y}) ×
                  </button>
                ))}</div>}
              </div>}
            </div>}
            {publicationType === 'story' && <p className="marketing-inline-note">Stories não permitem legenda, localização ou descrição alternativa nesta integração.</p>}
            <div className="marketing-publish-footer">
              <label className="marketing-now-toggle"><input type="checkbox" checked={publishNow} onChange={(event) => {
                setPublishNow(event.target.checked);
                if (event.target.checked) setScheduledFor('');
              }} /> Publicar agora</label>
              <div className="marketing-form-actions">
                <button className="btn btn-ghost" type="button" onClick={resetComposer} disabled={savingPublication}>Limpar</button>
                <button className="btn btn-primary" type="submit" disabled={savingPublication || (publishNow && !selectedAccount)}>
                  {savingPublication ? 'Salvando…' : publishNow ? 'Publicar no Instagram' : editingId ? 'Salvar alterações' : scheduledFor ? 'Agendar publicação' : 'Salvar rascunho'}
                </button>
              </div>
            </div>
          </form>
        </section>

        <section className="marketing-panel marketing-calendar-panel">
          <div className="marketing-calendar-heading">
            <div className="marketing-panel-heading">
              <div><span className="marketing-step">04</span><h2>Calendário de publicações</h2></div>
              <FaCalendarDays aria-hidden="true" />
            </div>
            <div className="marketing-month-nav">
              <button type="button" className="btn btn-ghost btn-sm" aria-label="Mês anterior" onClick={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))}><FaArrowLeft /></button>
              <strong>{month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</strong>
              <button type="button" className="btn btn-ghost btn-sm" aria-label="Próximo mês" onClick={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))}><FaArrowRight /></button>
            </div>
          </div>
          <div className="marketing-calendar" role="grid" aria-label={`Publicações em ${month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}`}>
            {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((day) => <div className="marketing-weekday" key={day}>{day}</div>)}
            {days.map((date) => {
              const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
              const events = eventsByDay.get(key) || [];
              const inMonth = date.getMonth() === month.getMonth();
              return (
                <div className={`marketing-calendar-day${inMonth ? '' : ' is-outside'}${date.toDateString() === new Date().toDateString() ? ' is-today' : ''}`} role="gridcell" key={key}>
                  <span>{date.getDate()}</span>
                  {events.slice(0, 2).map((publication) => (
                    <button type="button" disabled={!['draft', 'scheduled', 'failed'].includes(publication.status)} className={`marketing-calendar-event status-${publication.status}`} key={publication.id} title={`${TYPE_LABELS[publication.type]} — ${STATUS_LABELS[publication.status]}`} onClick={() => startEditing(publication)}>
                      <b>{publication.scheduledAt ? new Date(publication.scheduledAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '✓'}</b> {TYPE_LABELS[publication.type]}
                    </button>
                  ))}
                  {events.length > 2 && <small>+{events.length - 2} mais</small>}
                </div>
              );
            })}
          </div>
          <div className="marketing-scheduled-list">
            <h3>Agendadas e recentes neste mês <span>{currentMonthPosts.length}</span></h3>
            {!currentMonthPosts.length ? <p className="marketing-empty">Nenhuma publicação neste mês.</p> : currentMonthPosts.map((publication) => (
              <article className="marketing-post-row" key={publication.id}>
                <div className="marketing-post-date">
                  <strong>{new Date(publication.scheduledAt || publication.publishedAt).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</strong>
                  <small>{publication.scheduledAt ? new Date(publication.scheduledAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : 'Publicado'}</small>
                </div>
                <div className="marketing-post-info">
                  <strong>{TYPE_LABELS[publication.type]} · {publication.media.length} mídia(s)</strong>
                  <span>{publication.caption || 'Sem legenda'} </span>
                  {publication.lastError && <small className="marketing-inline-error">{publication.lastError}</small>}
                </div>
                <span className={`marketing-status-pill status-${publication.status}`}>{STATUS_LABELS[publication.status]}</span>
                <div className="marketing-post-actions">
                  {['draft', 'scheduled', 'failed'].includes(publication.status) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => startEditing(publication)}>Editar</button>}
                  {publication.status === 'failed' && <button type="button" className="btn btn-ghost btn-sm" disabled={busyAction === `${publication.id}:publish`} onClick={() => managePublication(publication, 'publish')}>Tentar de novo</button>}
                  {['draft', 'scheduled', 'failed'].includes(publication.status) && <button type="button" className="btn btn-ghost btn-sm" disabled={busyAction === `${publication.id}:cancel`} onClick={() => managePublication(publication, 'cancel')}>Cancelar</button>}
                  {publication.permalink && <a className="btn btn-ghost btn-sm" href={publication.permalink} target="_blank" rel="noreferrer">Ver no Instagram</a>}
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
