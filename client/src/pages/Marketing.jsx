import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  FaArrowLeft, FaArrowRight, FaCalendarDays, FaCloudArrowUp, FaDownload,
  FaFolderOpen, FaInstagram, FaTrash, FaWandMagicSparkles,
} from 'react-icons/fa6';
import { api } from '../api.js';
import HelpNote from '../components/HelpNote.jsx';
import Modal from '../components/Modal.jsx';
import StoreBar from '../components/StoreBar.jsx';
import { useToast } from '../components/Toast.jsx';
import { prepareMarketingReference } from '../lib/marketing-image.js';
import './Marketing.css';

const TOP_UPS = [[500, 'R$ 5'], [1000, 'R$ 10'], [2000, 'R$ 20'], [5000, 'R$ 50']];
const TRANSACTIONS_PER_PAGE = 5;
const MEDIA_UPLOAD_LIMIT = 200 * 1024 * 1024;
const IMAGE_REFERENCE_LIMIT = 8 * 1024 * 1024;
const UPLOAD_IMAGE_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
  'image/bmp', 'image/tiff', 'image/heic', 'image/heif',
]);
const UPLOAD_VIDEO_TYPES = new Set([
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-msvideo',
  'video/x-matroska', 'video/mpeg', 'video/3gpp', 'video/3gpp2',
  'video/ogg', 'video/x-ms-wmv',
]);
const INSTAGRAM_IMAGE_TYPES = new Set(['image/jpeg']);
const INSTAGRAM_VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime']);
const MIME_BY_EXTENSION = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif', '.bmp': 'image/bmp', '.tif': 'image/tiff',
  '.tiff': 'image/tiff', '.heic': 'image/heic', '.heif': 'image/heif',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.avi': 'video/x-msvideo', '.mkv': 'video/x-matroska', '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg', '.3gp': 'video/3gpp', '.3g2': 'video/3gpp2',
  '.ogv': 'video/ogg', '.wmv': 'video/x-ms-wmv',
};
const TYPE_LABELS = { image: 'Post', carousel: 'Carrossel', reel: 'Reel', story: 'Story' };
const STATUS_LABELS = { draft: 'Rascunho', scheduled: 'Agendado', publishing: 'Publicando', published: 'Publicado', failed: 'Falhou', cancelled: 'Cancelado' };
const currency = (micros) => (Number(micros || 0) / 1_000_000).toLocaleString('pt-BR', {
  style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 6,
});
const wait = (milliseconds) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));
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
  return asset.mimeType.startsWith('video/')
    ? <video className={compact ? 'marketing-thumb' : 'marketing-preview'} src={asset.url} controls preload="metadata" />
    : <img className={compact ? 'marketing-thumb' : 'marketing-preview'} src={asset.url} alt={asset.name} loading="lazy" />;
}

function getMediaMimeType(file) {
  const reported = String(file.type || '').toLowerCase().split(';')[0];
  const normalized = reported === 'image/jpg' ? 'image/jpeg'
    : reported === 'video/avi' ? 'video/x-msvideo'
      : reported;
  if (UPLOAD_IMAGE_TYPES.has(normalized) || UPLOAD_VIDEO_TYPES.has(normalized)) return normalized;
  const extension = String(file.name || '').toLowerCase().match(/\.[^.]+$/)?.[0];
  return MIME_BY_EXTENSION[extension] || '';
}

function mediaFormatLabel(asset) {
  const format = asset.mimeType.split('/')[1] || 'arquivo';
  return format.toUpperCase().replace(/^X-/, '');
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
  const [instagramOpen, setInstagramOpen] = useState(false);
  const [instagramDisconnecting, setInstagramDisconnecting] = useState(null);
  const [checkout, setCheckout] = useState(false);
  const [savingPublication, setSavingPublication] = useState(false);
  const [request, setRequest] = useState('');
  const [sourceAssetId, setSourceAssetId] = useState('');
  const [studioMessages, setStudioMessages] = useState([]);
  const [activeTab, setActiveTab] = useState('studio');
  const [publicationType, setPublicationType] = useState('story');
  const [caption, setCaption] = useState('');
  const [altText, setAltText] = useState('');
  const [instagramAccountId, setInstagramAccountId] = useState('');
  const [selectedAssets, setSelectedAssets] = useState([]);
  const [scheduledFor, setScheduledFor] = useState('');
  const [publishNow, setPublishNow] = useState(false);
  const [transactionPage, setTransactionPage] = useState(1);
  const [assetLibrary, setAssetLibrary] = useState({
    assets: [], folders: [], pagination: { page: 1, pageCount: 1, pageSize: 24, total: 0 },
  });
  const [assetPage, setAssetPage] = useState(1);
  const [assetFolder, setAssetFolder] = useState('all');
  const [assetLibraryLoading, setAssetLibraryLoading] = useState(false);
  const [organizingAsset, setOrganizingAsset] = useState(null);
  const [folderChoice, setFolderChoice] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [assetAction, setAssetAction] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [busyAction, setBusyAction] = useState('');
  const confirmedReturn = useRef('');
  const chatInputRef = useRef(null);
  const chatEndRef = useRef(null);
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

  const loadAssetPage = useCallback(async (page, folder) => {
    setAssetLibraryLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), folder });
      const result = await api.get(`/marketing/assets?${params}`);
      setAssetLibrary(result);
      setAssetPage(result.pagination.page);
      if (folder !== 'all' && folder !== '__unfiled' && !result.folders.includes(folder)) {
        setAssetFolder('all');
        setAssetPage(1);
      }
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAssetLibraryLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadAssetPage(assetPage, assetFolder); }, [assetFolder, assetPage, loadAssetPage]);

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
    if (status === 'connected') {
      setInstagramOpen(true);
      load();
    }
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
  const referenceAssets = useMemo(() => {
    const byId = new Map(assets.map((asset) => [asset.id, asset]));
    studioMessages.forEach((message) => (message.assets || []).forEach((asset) => byId.set(asset.id, asset)));
    return [...byId.values()].filter((asset) => asset.mimeType === 'image/jpeg' && asset.size <= IMAGE_REFERENCE_LIMIT);
  }, [assets, studioMessages]);
  const sourceReference = referenceAssets.find((asset) => String(asset.id) === sourceAssetId);
  const publications = data?.publications || [];
  const transactions = data?.credits?.transactions || [];
  const transactionPageCount = Math.ceil(transactions.length / TRANSACTIONS_PER_PAGE);
  const visibleTransactionPage = Math.min(transactionPage, Math.max(transactionPageCount, 1));
  const visibleTransactions = transactions.slice(
    (visibleTransactionPage - 1) * TRANSACTIONS_PER_PAGE,
    visibleTransactionPage * TRANSACTIONS_PER_PAGE,
  );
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

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [studioMessages]);

  const resetComposer = () => {
    setEditingId(null);
    setPublicationType('story');
    setCaption('');
    setAltText('');
    setSelectedAssets([]);
    setScheduledFor('');
    setPublishNow(false);
    setInstagramAccountId('');
  };

  const uploadFile = async (file, asSource = false) => {
    let upload = file;
    let mimeType = getMediaMimeType(file);
    if (!mimeType) {
      toast('Formato não reconhecido. Envie uma imagem ou vídeo em formato comum.', 'error');
      return;
    }
    if (asSource && mimeType !== 'image/jpeg') {
      toast('A edição com IA usa imagens JPEG como referência.', 'error');
      return;
    }
    if (asSource && file.size > IMAGE_REFERENCE_LIMIT) {
      toast('A imagem de referência deve ter no máximo 8 MB.', 'error');
      return;
    }
    if (file.size > MEDIA_UPLOAD_LIMIT) {
      toast('O arquivo deve ter no máximo 200 MB.', 'error');
      return;
    }
    setUploading(true);
    try {
      if (asSource) {
        upload = await prepareMarketingReference(file);
        mimeType = upload.type;
      }
      const result = await api.postFile(`/marketing/assets?name=${encodeURIComponent(upload.name)}`, upload, mimeType);
      setData((current) => current ? { ...current, assets: [result.asset, ...current.assets].slice(0, 100) } : current);
      if (asSource && mimeType === 'image/jpeg') setSourceAssetId(String(result.asset.id));
      if (!asSource && canChooseAsset(result.asset)) setSelectedAssets((current) => [...current, result.asset.id]);
      if (assetFolder === 'all' && assetPage === 1) {
        await loadAssetPage(1, 'all');
      } else {
        setAssetFolder('all');
        setAssetPage(1);
      }
      toast(!asSource && !canChooseAsset(result.asset)
        ? 'Mídia adicionada à biblioteca. O formato precisa ser convertido antes de publicar no Instagram.'
        : 'Mídia adicionada à biblioteca.');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const openFolderEditor = (asset) => {
    setOrganizingAsset(asset);
    setFolderChoice(asset.folderName || '');
    setNewFolderName('');
  };

  const saveAssetFolder = async () => {
    if (!organizingAsset) return;
    const folderName = folderChoice === '__new' ? newFolderName.trim() : folderChoice;
    if (folderChoice === '__new' && !folderName) {
      toast('Digite o nome da nova pasta.', 'error');
      return;
    }
    setAssetAction(`${organizingAsset.id}:folder`);
    try {
      await api.patch(`/marketing/assets/${organizingAsset.id}`, { folderName });
      setOrganizingAsset(null);
      toast(folderName ? 'Mídia movida para a pasta.' : 'Mídia removida da pasta.');
      await loadAssetPage(assetPage, assetFolder);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAssetAction('');
    }
  };

  const downloadAsset = async (asset) => {
    setAssetAction(`${asset.id}:download`);
    try {
      const blob = await api.getFile(`/marketing/assets/${asset.id}/download`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = asset.name || 'midia';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAssetAction('');
    }
  };

  const deleteAsset = async (asset) => {
    if (!window.confirm(`Excluir "${asset.name}" da biblioteca? Publicações ativas que usam esta mídia precisam ser atualizadas antes.`)) return;
    setAssetAction(`${asset.id}:delete`);
    try {
      await api.del(`/marketing/assets/${asset.id}`);
      setSelectedAssets((current) => current.filter((id) => id !== asset.id));
      setSourceAssetId((current) => current === String(asset.id) ? '' : current);
      setData((current) => current ? { ...current, assets: current.assets.filter((item) => item.id !== asset.id) } : current);
      toast('Mídia excluída.');
      await loadAssetPage(assetPage, assetFolder);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAssetAction('');
    }
  };

  const generateImages = async (event) => {
    event.preventDefault();
    if (!request.trim()) return;
    const prompt = request.trim();
    const referenceId = sourceAssetId ? Number(sourceAssetId) : null;
    const referenceName = sourceReference?.name || '';
    const history = studioMessages
      .filter((message) => ['user', 'assistant'].includes(message.role) && message.status !== 'error')
      .map((message) => ({ role: message.role, content: message.content }))
      .slice(-12);
    const userMessageId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const assistantMessageId = `${userMessageId}-assistant`;
    setStudioMessages((current) => [
      ...current,
      { id: userMessageId, role: 'user', content: prompt, referenceName },
      { id: assistantMessageId, role: 'assistant', content: '', status: 'processing', assets: [], failures: [] },
    ]);
    setGenerating(true);
    try {
      const { jobId } = await api.post('/marketing/images/generate', {
        prompt,
        history,
        ...(referenceId ? { sourceAssetId: referenceId } : {}),
      });
      setRequest('');
      setSourceAssetId('');
      setStudioMessages((current) => current.map((message) => (
        message.id === assistantMessageId ? { ...message, jobId } : message
      )));
      let result;
      while (true) {
        await wait(2000);
        let lastError;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            result = await api.get(`/marketing/images/jobs/${encodeURIComponent(jobId)}`);
            lastError = null;
            break;
          } catch (error) {
            lastError = error;
            if (attempt === 2 || error.status > 0 && error.status < 500) throw error;
            await wait(1000);
          }
        }
        if (lastError) throw lastError;
        if (result.status === 'failed') {
          setStudioMessages((current) => current.map((message) => (
            message.id === assistantMessageId
              ? { ...message, content: result.error || 'Não foi possível gerar as imagens. Tente novamente mais tarde.', status: 'error' }
              : message
          )));
          return;
        }
        if (result.status === 'completed') break;
        if (!['queued', 'processing'].includes(result.status)) {
          throw new Error('A solicitação de imagem retornou um estado inválido.');
        }
      }
      setData((current) => current ? {
        ...current,
        credits: result.credits || current.credits,
      } : current);
      setStudioMessages((current) => current.map((message) => (
        message.id === assistantMessageId
          ? {
            ...message,
            content: result.assets.length
              ? `Pronto! Criei ${result.assets.length} imagem(ns). Você pode baixar, editar ou adicionar cada uma à biblioteca.`
              : 'Não foi possível criar imagens para este pedido.',
            status: 'complete',
            assets: result.assets,
            failures: result.failures || [],
          }
          : message
      )));
    } catch (error) {
      setStudioMessages((current) => current.map((message) => (
        message.id === assistantMessageId ? { ...message, content: error.message, status: 'error' } : message
      )));
    } finally {
      setGenerating(false);
    }
  };

  const startNewStudioChat = () => {
    setStudioMessages([]);
    setRequest('');
    setSourceAssetId('');
    chatInputRef.current?.focus();
  };

  const downloadStudioImage = async (asset) => {
    setAssetAction(`${asset.id}:download`);
    try {
      const blob = await api.getFile(`/marketing/assets/${asset.id}/download`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = asset.name || 'imagem.jpg';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAssetAction('');
    }
  };

  const saveStudioImage = async (message, asset) => {
    setAssetAction(`${asset.id}:save`);
    try {
      const result = await api.post(`/marketing/images/jobs/${encodeURIComponent(message.jobId)}/assets/${asset.id}/save`);
      setStudioMessages((current) => current.map((item) => (
        item.id === message.id
          ? { ...item, assets: item.assets.map((image) => image.id === asset.id ? result.asset : image) }
          : item
      )));
      setData((current) => current ? {
        ...current,
        assets: [result.asset, ...current.assets.filter((item) => item.id !== result.asset.id)].slice(0, 100),
      } : current);
      toast('Imagem adicionada à biblioteca.');
      if (assetFolder === 'all' && assetPage === 1) await loadAssetPage(1, 'all');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAssetAction('');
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

  const disconnectInstagram = async (account) => {
    if (!window.confirm(`Desconectar @${account.username}? Isso também interromperá o uso desta conta nos agentes do Atendimento com IA.`)) return;
    setInstagramDisconnecting(account.id);
    try {
      await api.del(`/marketing/instagram/${account.id}`);
      toast('Conta do Instagram desconectada.');
      await load();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setInstagramDisconnecting(null);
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
    setActiveTab('publish');
    setEditingId(publication.id);
    setPublicationType(publication.type);
    setCaption(publication.caption);
    setAltText(publication.altText);
    setInstagramAccountId(publication.instagramAccountId ? String(publication.instagramAccountId) : '');
    setSelectedAssets(publication.media.map((asset) => asset.id));
    setScheduledFor(publication.scheduledAt ? localInputDate(new Date(publication.scheduledAt)) : '');
    setPublishNow(false);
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
      locationId: '',
      altText: publicationType === 'image' ? altText : '',
      userTags: [],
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

  const canChooseAsset = (asset) => {
    if (publicationType === 'image') return INSTAGRAM_IMAGE_TYPES.has(asset.mimeType);
    if (publicationType === 'reel') return INSTAGRAM_VIDEO_TYPES.has(asset.mimeType);
    return INSTAGRAM_IMAGE_TYPES.has(asset.mimeType) || INSTAGRAM_VIDEO_TYPES.has(asset.mimeType);
  };

  if (loading) return <><StoreBar /><div className="marketing-loading">Carregando Marketing…</div></>;

  return (
    <>
      <StoreBar />
      <div className="marketing-page">
        <header className="page-head head-row marketing-heading">
          <div>
            <span className="marketing-eyebrow">DM SOLUÇÕES</span>
            <h1>Marketing</h1>
            <HelpNote topic="marketing" />
            <p className="muted">Crie conteúdos com IA e organize suas publicações do Instagram em um só lugar.</p>
          </div>
          <div className="btn-group marketing-toolbar">
            <button type="button" className="btn btn-ghost marketing-credit-shortcut" onClick={() => setActiveTab('credits')}>
              <span><strong>{data?.credits?.unlimited ? 'Sem limite' : currency(data?.credits?.balanceMicros)}</strong><small>Créditos</small></span>
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setInstagramOpen(true)}>
              <FaInstagram aria-hidden="true" /> Instagram{accounts.length ? ` (${accounts.length})` : ''}
            </button>
          </div>
        </header>

        {loadError && <div className="marketing-alert marketing-alert-error"><p>{loadError}</p><button className="btn btn-ghost" onClick={load}>Tentar novamente</button></div>}

        <div className="marketing-tabs" role="tablist" aria-label="Seções do Marketing">
          {[
            ['studio', 'Estúdio IA'],
            ['publish', 'Publicações'],
            ['calendar', 'Calendário'],
            ['credits', 'Créditos'],
          ].map(([key, label]) => (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === key}
              className={activeTab === key ? 'is-active' : ''}
              key={key}
              onClick={() => setActiveTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {activeTab === 'studio' && <section className="marketing-panel marketing-chat-panel" role="tabpanel">
          <div className="marketing-panel-heading">
            <div><span className="marketing-step">01</span><h2>Estúdio IA</h2></div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={startNewStudioChat} disabled={generating}>Nova conversa</button>
          </div>
          {!data?.imageConfigured && <p className="marketing-inline-error">A geração de imagens não está configurada no momento. Tente novamente mais tarde.</p>}
          <div className="marketing-chat-history" aria-live="polite">
            {!studioMessages.length && <div className="marketing-chat-welcome">
              <span className="marketing-chat-welcome-icon"><FaWandMagicSparkles /></span>
              <h3>O que vamos criar?</h3>
              <p>Peça uma imagem, solicite variações ou envie uma referência para editar. Você escolhe se quer baixar cada resultado ou guardá-lo na biblioteca.</p>
              <div className="marketing-chat-suggestions">
                {[
                  'Crie uma imagem promocional elegante para meu produto.',
                  'Crie três versões da mesma arte, nas cores azul, verde e coral.',
                ].map((suggestion) => <button type="button" key={suggestion} onClick={() => {
                  setRequest(suggestion);
                  chatInputRef.current?.focus();
                }}>{suggestion}</button>)}
              </div>
            </div>}
            {studioMessages.map((message) => (
              <article className={`marketing-chat-message is-${message.role}${message.status === 'error' ? ' is-error' : ''}`} key={message.id}>
                <div className="marketing-chat-avatar" aria-hidden="true">{message.role === 'assistant' ? <FaWandMagicSparkles /> : 'Você'}</div>
                <div className="marketing-chat-message-body">
                  {message.referenceName && <span className="marketing-chat-reference-label">Imagem de referência: {message.referenceName}</span>}
                  {message.role === 'assistant' && message.status === 'processing'
                    ? <p className="marketing-chat-thinking"><span />Criando suas imagens…</p>
                    : <p className="marketing-chat-copy">{message.content}</p>}
                  {message.assets?.length > 0 && <div className="marketing-chat-images">
                    {message.assets.map((asset) => (
                      <article className="marketing-chat-image-card" key={asset.id}>
                        <img src={asset.url} alt={asset.name} loading="lazy" />
                        <strong title={asset.name}>{asset.name}</strong>
                        <div className="marketing-chat-image-actions">
                          <button type="button" className="btn btn-ghost btn-sm" disabled={assetAction === `${asset.id}:download`} onClick={() => downloadStudioImage(asset)}>
                            <FaDownload /> Baixar
                          </button>
                          {!asset.inLibrary && <button type="button" className="btn btn-ghost btn-sm" disabled={assetAction === `${asset.id}:save`} onClick={() => saveStudioImage(message, asset)}>
                            <FaFolderOpen /> {assetAction === `${asset.id}:save` ? 'Salvando…' : 'Salvar na biblioteca'}
                          </button>}
                          {asset.inLibrary && <span className="marketing-chat-saved-label">Na biblioteca</span>}
                          <button type="button" className="btn btn-ghost btn-sm" disabled={generating} onClick={() => {
                            setSourceAssetId(String(asset.id));
                            chatInputRef.current?.focus();
                          }}>Editar imagem</button>
                        </div>
                      </article>
                    ))}
                  </div>}
                  {message.failures?.length > 0 && <div className="marketing-chat-failures">
                    {message.failures.map((failure, index) => <small key={`${failure.label}-${index}`}>{failure.label}: {failure.message}</small>)}
                  </div>}
                </div>
              </article>
            ))}
            <div ref={chatEndRef} />
          </div>
          <form className="marketing-chat-composer" onSubmit={generateImages}>
            {sourceReference && <div className="marketing-chat-reference">
              <img src={sourceReference.url} alt="" />
              <span><strong>Imagem para editar</strong><small>{sourceReference.name}</small></span>
              <button type="button" aria-label="Remover imagem de referência" onClick={() => setSourceAssetId('')}>×</button>
            </div>}
            <textarea
              ref={chatInputRef}
              value={request}
              onChange={(event) => setRequest(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              rows="2"
              maxLength="4000"
              placeholder="Escreva o que você quer criar ou alterar…"
              aria-label="Mensagem para o Estúdio IA"
              disabled={generating || !data?.imageConfigured}
            />
            <div className="marketing-chat-composer-footer">
              <div>
                <label className="btn btn-ghost btn-sm marketing-chat-attach">
                  <FaCloudArrowUp /> {uploading ? 'Enviando…' : 'Anexar referência'}
                  <input type="file" accept="image/jpeg" disabled={uploading || generating} onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) uploadFile(file, true);
                    event.target.value = '';
                  }} />
                </label>
                <label className="marketing-chat-reference-select">
                  <span className="marketing-sr-only">Escolher imagem da biblioteca</span>
                  <select value={sourceAssetId} disabled={generating} onChange={(event) => setSourceAssetId(event.target.value)} aria-label="Escolher imagem de referência da biblioteca">
                    <option value="">Usar imagem da biblioteca…</option>
                    {referenceAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
                  </select>
                </label>
              </div>
              <button className="btn btn-primary marketing-chat-send" type="submit" disabled={generating || uploading || !request.trim() || !data?.imageConfigured}>
                {generating ? 'Gerando…' : <><FaWandMagicSparkles /> Enviar</>}
              </button>
            </div>
            <small className="marketing-chat-hint">Enter para enviar · Shift + Enter para pular linha · até 5 imagens por pedido.</small>
          </form>
          <div className="marketing-alert marketing-alert-info">
            <strong>Vídeo com IA indisponível</strong>
            <span>O Estúdio cria e edita imagens. Vídeos MP4 ou MOV podem ser enviados na aba Publicações.</span>
          </div>
        </section>}

        {activeTab === 'publish' && <section className="marketing-panel marketing-publisher" id="marketing-publisher" role="tabpanel">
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
                  if (event.target.value === 'story') { setCaption(''); setAltText(''); }
                }}>
                  <option value="story">Story</option>
                  <option value="image">Post de imagem</option>
                  <option value="carousel">Carrossel</option>
                  <option value="reel">Reel (MP4/MOV)</option>
                </select>
              </label>
              <label className="field">
                <span>Conta do Instagram</span>
                <select value={instagramAccountId} onChange={(event) => setInstagramAccountId(event.target.value)}>
                  <option value="">Não selecionar conta agora</option>
                  {accounts.map((account) => (
                    <option value={account.id} key={account.id} disabled={!account.canPublish}>
                      @{account.username}{account.canPublish ? '' : ' · reconecte para publicar'}
                    </option>
                  ))}
                </select>
                <small className="muted">Escolha uma conta para publicar ou agendar. Rascunhos não exigem conta.</small>
              </label>
              <label className="field">
                <span>Data e horário</span>
                <input type="datetime-local" value={scheduledFor} min={localInputDate(new Date(Date.now() + 60000))} onChange={(event) => setScheduledFor(event.target.value)} />
                <small className="muted">Deixe vazio para salvar como rascunho. Agendamentos são individuais, sem repetição automática.</small>
              </label>
            </div>
            <div className="marketing-media-picker">
              <div className="marketing-subheading">
                <div><h3>Escolha as mídias</h3><span className="muted">{publicationType === 'carousel' ? 'Selecione de 2 a 20 itens.' : 'Selecione um arquivo compatível.'} Uploads de imagem e vídeo até 200 MB.</span></div>
                <label className="btn btn-ghost btn-sm marketing-upload-label"><FaCloudArrowUp /> Adicionar arquivo
                  <input type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.avif,.bmp,.tif,.tiff,.heic,.heif,.mp4,.mov,.webm,.avi,.mkv,.mpeg,.mpg,.3gp,.3g2,.ogv,.wmv" disabled={uploading} onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) uploadFile(file);
                    event.target.value = '';
                  }} />
                </label>
              </div>
              <p className="marketing-inline-note">A biblioteca aceita JPG, PNG, GIF, WebP, AVIF, BMP, TIFF, HEIC/HEIF e vídeos MP4, MOV, WebM, AVI, MKV e outros formatos comuns. Para publicar diretamente, o Instagram exige JPEG para imagens e MP4/MOV para vídeos.</p>
              <div className="marketing-library-tools">
                <label className="field">
                  <span>Filtrar por pasta</span>
                  <select value={assetFolder} onChange={(event) => {
                    setAssetFolder(event.target.value);
                    setAssetPage(1);
                  }}>
                    <option value="all">Todas as mídias</option>
                    <option value="__unfiled">Sem pasta</option>
                    {assetLibrary.folders.map((folder) => <option value={folder} key={folder}>{folder}</option>)}
                  </select>
                </label>
                <small>{assetLibrary.pagination.total} arquivo(s)</small>
              </div>
              {assetLibraryLoading ? <p className="marketing-empty">Carregando mídias…</p>
                : !assetLibrary.assets.length ? <p className="marketing-empty">Nenhuma mídia nesta pasta. Envie um arquivo ou escolha outra pasta.</p> : (
                <div className="marketing-asset-grid">
                  {assetLibrary.assets.map((asset) => {
                    const checked = selectedAssets.includes(asset.id);
                    const available = canChooseAsset(asset);
                    return (
                      <article
                        key={asset.id}
                        className={`marketing-asset-card${checked ? ' is-selected' : ''}${!available ? ' is-unavailable' : ''}`}
                      >
                        <button
                          type="button"
                          className="marketing-asset-select"
                          disabled={!available}
                          onClick={() => setSelectedAssets((current) => checked
                            ? current.filter((id) => id !== asset.id)
                            : publicationType !== 'carousel' ? [asset.id] : current.length >= 20 ? current : [...current, asset.id])}
                          aria-pressed={checked}
                          title={available ? asset.name : 'Este formato pode ser armazenado e baixado, mas não publicado diretamente neste formato'}
                        >
                          <MediaPreview asset={asset} compact />
                          <span className="marketing-asset-meta">
                            <strong>{asset.name}</strong>
                            <small>{asset.source === 'generated' || asset.source === 'edited' ? `Criada com IA · ${mediaFormatLabel(asset)}` : mediaFormatLabel(asset)}</small>
                          </span>
                          <span className="marketing-check">{checked ? '✓' : '+'}</span>
                        </button>
                        <div className="marketing-asset-actions">
                          <button type="button" className="btn btn-ghost btn-sm" aria-label={`Organizar ${asset.name} em pasta`} title="Organizar em pasta" disabled={assetAction.startsWith(`${asset.id}:`)} onClick={() => openFolderEditor(asset)}>
                            <FaFolderOpen /> <span>Pasta</span>
                          </button>
                          <button type="button" className="btn btn-ghost btn-sm" aria-label={`Baixar ${asset.name}`} title="Baixar mídia" disabled={assetAction.startsWith(`${asset.id}:`)} onClick={() => downloadAsset(asset)}>
                            <FaDownload /> <span>Baixar</span>
                          </button>
                          <button type="button" className="btn btn-ghost btn-sm icon-btn-danger" aria-label={`Excluir ${asset.name}`} title="Excluir mídia" disabled={assetAction.startsWith(`${asset.id}:`)} onClick={() => deleteAsset(asset)}>
                            <FaTrash /> <span>Excluir</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
              {assetLibrary.pagination.pageCount > 1 && <div className="marketing-credit-pagination marketing-media-pagination">
                <button type="button" className="btn btn-ghost btn-sm" disabled={assetLibraryLoading || assetPage <= 1} onClick={() => setAssetPage((page) => page - 1)}><FaArrowLeft /> Anterior</button>
                <span>Página {assetLibrary.pagination.page} de {assetLibrary.pagination.pageCount}</span>
                <button type="button" className="btn btn-ghost btn-sm" disabled={assetLibraryLoading || assetPage >= assetLibrary.pagination.pageCount} onClick={() => setAssetPage((page) => page + 1)}>Próxima <FaArrowRight /></button>
              </div>}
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
            </div>}
            {publicationType === 'story' && <p className="marketing-inline-note">Stories não permitem legenda ou descrição alternativa nesta integração.</p>}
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
        </section>}

        {activeTab === 'credits' && <section className="marketing-panel marketing-credits-panel" role="tabpanel">
          <div className="marketing-panel-heading">
            <div><span className="marketing-step">04</span><h2>Créditos Dm Soluções</h2></div>
          </div>
          <div className="marketing-credit-summary">
            <div><span>Saldo disponível</span><strong>{data?.credits?.unlimited ? 'Ilimitado' : currency(data?.credits?.balanceMicros)}</strong></div>
            <div><span>Consumo neste mês</span><strong>{currency(data?.credits?.monthlySpentMicros)}</strong></div>
          </div>
          {!data?.credits?.configured && <p className="marketing-inline-error">O serviço de IA não está configurado no momento.</p>}
          {!data?.credits?.unlimited && <div className="marketing-topups">
            <h3>Adicionar créditos</h3>
            {data?.credits?.paymentsConfigured
              ? TOP_UPS.map(([amountCents, label]) => (
                <button key={amountCents} type="button" className="btn btn-ghost" disabled={checkout} onClick={() => buyCredits(amountCents)}>
                  {checkout ? 'Abrindo pagamento…' : label}
                </button>
              ))
              : <p className="muted">A recarga ainda não está configurada.</p>}
          </div>}
          <div className="marketing-credit-history">
            <h3>Movimentações recentes</h3>
            {transactions.length ? visibleTransactions.map((transaction) => (
              <div className="marketing-credit-transaction" key={transaction.id}>
                <span>
                  <strong>{transaction.type === 'topup' ? 'Recarga' : transaction.type === 'admin_adjustment' ? 'Ajuste administrativo' : transaction.type === 'unbilled_usage' ? 'Uso sem cobrança' : 'Uso de IA'}</strong>
                  <small>{transaction.note || new Date(transaction.createdAt).toLocaleString('pt-BR')}</small>
                </span>
                <strong className={transaction.amountMicros.startsWith('-') ? 'is-debit' : 'is-credit'}>
                  {currency(transaction.amountMicros)}
                </strong>
              </div>
            )) : <p className="marketing-empty">Nenhuma movimentação recente.</p>}
            {transactionPageCount > 1 && <div className="marketing-credit-pagination" aria-label="Paginação das movimentações">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setTransactionPage((page) => Math.max(1, page - 1))}
                disabled={visibleTransactionPage <= 1}
              >
                <FaArrowLeft aria-hidden="true" /> Anterior
              </button>
              <span>Página {visibleTransactionPage} de {transactionPageCount}</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setTransactionPage((page) => Math.min(transactionPageCount, page + 1))}
                disabled={visibleTransactionPage >= transactionPageCount}
              >
                Próxima <FaArrowRight aria-hidden="true" />
              </button>
            </div>}
          </div>
        </section>}

        {activeTab === 'calendar' && <section className="marketing-panel marketing-calendar-panel" role="tabpanel">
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
        </section>}
      </div>
      {instagramOpen && <Modal title="Instagram" wide onClose={() => setInstagramOpen(false)}>
        <div className="marketing-instagram-manager">
          <div className="marketing-instagram-manager-head">
            <p className="muted small">A conta conectada é compartilhada com o Atendimento com IA. A publicação exige a permissão de conteúdo do Instagram.</p>
            <button type="button" className="btn btn-primary" onClick={connectInstagram} disabled={connecting || !data?.instagramConfigured}>
              {connecting ? 'Conectando…' : accounts.length ? 'Conectar outra conta' : 'Conectar Instagram'}
            </button>
          </div>
          {!data?.instagramConfigured && <p className="marketing-inline-note">A conexão não está disponível. Tente novamente mais tarde ou fale com o suporte.</p>}
          {accounts.length ? accounts.map((account) => (
            <div className="marketing-instagram-account-row" key={account.id}>
              <div className="marketing-instagram-avatar"><FaInstagram /></div>
              <span className="marketing-instagram-account-info">
                <strong>@{account.username}</strong>
                <small>
                  {account.canPublish ? 'Publicação autorizada' : 'Reconecte para autorizar publicação'}
                  {account.canReceiveMessages ? ' · Direct habilitado' : ''}
                  {account.canReplyToComments ? ' · comentários habilitados' : ''}
                  {!account.webhookSubscribed ? ' · mensagens pendentes' : ''}
                </small>
              </span>
              <div className="marketing-instagram-account-actions">
                {!account.canPublish && <button type="button" className="btn btn-ghost btn-sm" onClick={connectInstagram} disabled={connecting}>Reconectar</button>}
                <button type="button" className="btn btn-ghost btn-sm icon-btn-danger" disabled={instagramDisconnecting === account.id} onClick={() => disconnectInstagram(account)}>
                  {instagramDisconnecting === account.id ? 'Desconectando…' : 'Desconectar'}
                </button>
              </div>
            </div>
          )) : <p className="muted small">Nenhuma conta conectada. Conecte uma conta profissional para começar.</p>}
          <div className="marketing-instagram-notes">
            <strong>Observação</strong>
            <span>Desconectar a conta também remove o vínculo com agentes do Atendimento com IA. Posts, carrosséis, Reels e Stories exigem uma conta profissional.</span>
          </div>
        </div>
      </Modal>}
      {organizingAsset && <Modal
        title="Organizar mídia"
        onClose={() => setOrganizingAsset(null)}
        footer={<>
          <button type="button" className="btn btn-ghost" onClick={() => setOrganizingAsset(null)} disabled={assetAction === `${organizingAsset.id}:folder`}>Cancelar</button>
          <button type="button" className="btn btn-primary" onClick={saveAssetFolder} disabled={assetAction === `${organizingAsset.id}:folder`}>
            {assetAction === `${organizingAsset.id}:folder` ? 'Salvando…' : 'Salvar pasta'}
          </button>
        </>}
      >
        <div className="marketing-folder-dialog">
          <p className="muted">Escolha uma pasta para <strong>{organizingAsset.name}</strong>.</p>
          <label className="field">
            <span>Pasta</span>
            <select value={folderChoice} onChange={(event) => setFolderChoice(event.target.value)}>
              <option value="">Sem pasta</option>
              {assetLibrary.folders.map((folder) => <option value={folder} key={folder}>{folder}</option>)}
              <option value="__new">Criar nova pasta…</option>
            </select>
          </label>
          {folderChoice === '__new' && <label className="field">
            <span>Nome da nova pasta</span>
            <input value={newFolderName} onChange={(event) => setNewFolderName(event.target.value)} maxLength="80" autoFocus />
          </label>}
        </div>
      </Modal>}
    </>
  );
}
