import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  FaArrowLeft, FaArrowRight, FaCalendarDays, FaCloudArrowUp, FaDownload,
  FaFolderOpen, FaInstagram, FaTrash,
} from 'react-icons/fa6';
import { api } from '../api.js';
import HelpNote from '../components/HelpNote.jsx';
import Modal from '../components/Modal.jsx';
import MarketingMediaCropper from '../components/MarketingMediaCropper.jsx';
import StoreBar from '../components/StoreBar.jsx';
import { useToast } from '../components/Toast.jsx';
import { createMarketingObservances, marketingDateKey } from '../lib/marketing-calendar.js';
import './Marketing.css';

const MEDIA_UPLOAD_LIMIT = 200 * 1024 * 1024;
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
const FEED_CROP_FORMATS = [
  { id: 'portrait', label: 'Retrato · 4:5', width: 1080, height: 1350 },
  { id: 'square', label: 'Quadrado · 1:1', width: 1080, height: 1080 },
  { id: 'landscape', label: 'Paisagem · 1,91:1', width: 1080, height: 566 },
];
const VERTICAL_CROP_FORMAT = { id: 'vertical', label: 'Vertical · 9:16', width: 1080, height: 1920 };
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
  const [connecting, setConnecting] = useState(false);
  const [instagramOpen, setInstagramOpen] = useState(false);
  const [instagramDisconnecting, setInstagramDisconnecting] = useState(null);
  const [savingPublication, setSavingPublication] = useState(false);
  const [activeTab, setActiveTab] = useState('calendar');
  const [composerOpen, setComposerOpen] = useState(false);
  const [publicationType, setPublicationType] = useState('story');
  const [caption, setCaption] = useState('');
  const [altText, setAltText] = useState('');
  const [instagramAccountId, setInstagramAccountId] = useState('');
  const [selectedAssets, setSelectedAssets] = useState([]);
  const [selectedMedia, setSelectedMedia] = useState([]);
  const [coverAssetId, setCoverAssetId] = useState(null);
  const [coverAsset, setCoverAsset] = useState(null);
  const [cropTarget, setCropTarget] = useState(null);
  const [cropProcessing, setCropProcessing] = useState(false);
  const [feedCropFormat, setFeedCropFormat] = useState('portrait');
  const [scheduledFor, setScheduledFor] = useState('');
  const [publishNow, setPublishNow] = useState(false);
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
  const [draggedAssetId, setDraggedAssetId] = useState(null);
  const [dropTargetFolder, setDropTargetFolder] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(() => new Date());
  const [busyAction, setBusyAction] = useState('');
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

  const accounts = data?.accounts || [];
  const publishableAccounts = accounts.filter((account) => account.canPublish);
  const publications = data?.publications || [];
  const selectedAccount = publishableAccounts.find((account) => String(account.id) === instagramAccountId);
  const currentMonthPosts = useMemo(() => publications.filter((publication) => {
    const timestamp = publication.scheduledAt || publication.publishedAt;
    if (!timestamp) return false;
    const date = new Date(timestamp);
    return date.getFullYear() === month.getFullYear() && date.getMonth() === month.getMonth();
  }), [month, publications]);
  const publicationsByDay = useMemo(() => {
    const map = new Map();
    currentMonthPosts.forEach((publication) => {
      const date = new Date(publication.scheduledAt || publication.publishedAt);
      const key = marketingDateKey(date);
      map.set(key, [...(map.get(key) || []), publication]);
    });
    return map;
  }, [currentMonthPosts]);
  const observancesByDay = useMemo(() => createMarketingObservances(month.getFullYear()), [month]);
  const days = useMemo(() => calendarDays(month), [month]);
  const selectedDateKey = marketingDateKey(selectedCalendarDate);
  const selectedObservances = observancesByDay.get(selectedDateKey) || [];
  const selectedDayPosts = publicationsByDay.get(selectedDateKey) || [];
  const selectedDateEnd = new Date(selectedCalendarDate);
  selectedDateEnd.setHours(23, 59, 59, 999);
  const canScheduleSelectedDate = selectedDateEnd.getTime() > Date.now() + 120000;

  const resetComposer = () => {
    setEditingId(null);
    setPublicationType('story');
    setCaption('');
    setAltText('');
    setSelectedAssets([]);
    setSelectedMedia([]);
    setCoverAssetId(null);
    setCoverAsset(null);
    setCropTarget(null);
    setCropProcessing(false);
    setFeedCropFormat('portrait');
    setScheduledFor('');
    setPublishNow(false);
    setInstagramAccountId('');
  };

  const closeComposer = () => {
    if (cropProcessing || uploading) return;
    setComposerOpen(false);
    resetComposer();
  };

  const uploadFile = async (file, selectForPublication = false) => {
    let upload = file;
    let mimeType = getMediaMimeType(file);
    if (!mimeType) {
      toast('Formato não reconhecido. Envie uma imagem ou vídeo em formato comum.', 'error');
      return;
    }
    if (file.size > MEDIA_UPLOAD_LIMIT) {
      toast('O arquivo deve ter no máximo 200 MB.', 'error');
      return;
    }
    setUploading(true);
    try {
      const result = await api.postFile(`/marketing/assets?name=${encodeURIComponent(upload.name)}`, upload, mimeType);
      let cropNeeded = false;
      let selectionLimitReached = false;
      if (selectForPublication && publicationType === 'reel' && result.asset.mimeType.startsWith('image/')) {
        if (result.asset.mimeType === 'image/jpeg') {
          setCoverAssetId(result.asset.id);
          setCoverAsset(result.asset);
        } else {
          cropNeeded = true;
          openMediaFraming(result.asset, { asCover: true });
        }
      } else if (selectForPublication && canChooseAsset(result.asset)) {
        if (publicationType === 'carousel' && selectedAssets.length >= 20) {
          selectionLimitReached = true;
        } else {
          setSelectedAssets((current) => publicationType === 'carousel' ? [...current, result.asset.id] : [result.asset.id]);
          setSelectedMedia((current) => publicationType === 'carousel' ? [...current, result.asset] : [result.asset]);
        }
      } else if (selectForPublication && result.asset.mimeType.startsWith('image/')) {
        cropNeeded = true;
        openMediaFraming(result.asset);
      }
      if (assetFolder === 'all' && assetPage === 1) {
        await loadAssetPage(1, 'all');
      } else {
        setAssetFolder('all');
        setAssetPage(1);
      }
      toast(cropNeeded
        ? 'Imagem adicionada à biblioteca. Ajuste o recorte para prepará-la para o Instagram.'
        : selectionLimitReached
          ? 'Arquivo adicionado à biblioteca. O carrossel já está com o máximo de 20 mídias.'
        : selectForPublication && !canChooseAsset(result.asset) && !(publicationType === 'reel' && result.asset.mimeType.startsWith('image/'))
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

  const moveAssetToFolder = async (asset, folderName) => {
    if (asset.folderName === folderName) return true;
    setAssetAction(`${asset.id}:folder`);
    try {
      await api.patch(`/marketing/assets/${asset.id}`, { folderName });
      toast(folderName ? 'Mídia movida para a pasta.' : 'Mídia removida da pasta.');
      await loadAssetPage(assetPage, assetFolder);
      return true;
    } catch (error) {
      toast(error.message, 'error');
      return false;
    } finally {
      setAssetAction('');
    }
  };

  const saveAssetFolder = async () => {
    if (!organizingAsset) return;
    const folderName = folderChoice === '__new' ? newFolderName.trim() : folderChoice;
    if (folderChoice === '__new' && !folderName) {
      toast('Digite o nome da nova pasta.', 'error');
      return;
    }
    if (await moveAssetToFolder(organizingAsset, folderName)) setOrganizingAsset(null);
  };

  const handleFolderDrop = (event, folderName) => {
    event.preventDefault();
    const id = Number(event.dataTransfer.getData('text/plain'));
    const asset = assetLibrary.assets.find((item) => item.id === id);
    setDropTargetFolder(null);
    if (!asset || assetAction.startsWith(`${asset.id}:`)) return;
    if (folderName === '__create') {
      openFolderEditor(asset);
      setFolderChoice('__new');
      return;
    }
    void moveAssetToFolder(asset, folderName === '__unfiled' ? '' : folderName);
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
      setSelectedMedia((current) => current.filter((item) => item.id !== asset.id));
      if (coverAssetId === asset.id) {
        setCoverAssetId(null);
        setCoverAsset(null);
      }
      toast('Mídia excluída.');
      await loadAssetPage(assetPage, assetFolder);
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

  const startEditing = (publication) => {
    const publicationDate = publication.scheduledAt || publication.publishedAt;
    if (publicationDate) {
      const date = new Date(publicationDate);
      setSelectedCalendarDate(date);
      setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
    }
    setEditingId(publication.id);
    setPublicationType(publication.type);
    setCaption(publication.caption);
    setAltText(publication.altText);
    setInstagramAccountId(publication.instagramAccountId ? String(publication.instagramAccountId) : '');
    setSelectedAssets(publication.media.map((asset) => asset.id));
    setSelectedMedia(publication.media);
    setCoverAssetId(publication.cover?.id || null);
    setCoverAsset(publication.cover || null);
    setScheduledFor(publication.scheduledAt ? localInputDate(new Date(publication.scheduledAt)) : '');
    setPublishNow(false);
    setActiveTab('calendar');
    setComposerOpen(true);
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
      coverAssetId: publicationType === 'reel' ? coverAssetId : null,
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
      setComposerOpen(false);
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

  const togglePublicationAsset = (asset) => {
    if (publicationType === 'reel' && asset.mimeType.startsWith('image/')) {
      if (coverAssetId === asset.id) {
        setCoverAssetId(null);
        setCoverAsset(null);
        return;
      }
      if (asset.mimeType === 'image/jpeg') {
        setCoverAssetId(asset.id);
        setCoverAsset(asset);
      } else {
        openMediaFraming(asset, { asCover: true });
      }
      return;
    }
    if (selectedAssets.includes(asset.id)) {
      setSelectedAssets((current) => current.filter((id) => id !== asset.id));
      setSelectedMedia((current) => current.filter((item) => item.id !== asset.id));
      return;
    }
    if (!canChooseAsset(asset)) {
      if (asset.mimeType.startsWith('image/')) {
        if (publicationType === 'carousel' && selectedAssets.length >= 20) {
          toast('O carrossel já está com o máximo de 20 mídias.', 'error');
          return;
        }
        openMediaFraming(asset);
      }
      return;
    }
    setSelectedAssets((current) => publicationType === 'carousel'
      ? current.length >= 20 ? current : [...current, asset.id]
      : [asset.id]);
    setSelectedMedia((current) => publicationType === 'carousel'
      ? current.length >= 20 ? current : [...current, asset]
      : [asset]);
  };

  const openMediaFraming = (asset, { asCover = false, replaceId = null } = {}) => {
    setCropProcessing(false);
    setCropTarget({ asset, asCover, replaceId });
  };

  const moveSelectedMedia = (index, offset) => {
    const target = index + offset;
    if (target < 0 || target >= selectedMedia.length) return;
    const move = (items) => {
      const next = [...items];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    };
    setSelectedMedia(move);
    setSelectedAssets(move);
  };

  const applyImageCrop = async (file) => {
    if (!cropTarget || uploading) return;
    const target = cropTarget;
    if (!target.asCover && !target.replaceId && publicationType === 'carousel' && selectedAssets.length >= 20) {
      toast('O carrossel já está com o máximo de 20 mídias.', 'error');
      return;
    }
    setUploading(true);
    try {
      const result = await api.postFile(`/marketing/assets?name=${encodeURIComponent(file.name)}`, file, file.type);
      const cropped = result.asset;
      if (target.asCover) {
        setCoverAssetId(cropped.id);
        setCoverAsset(cropped);
      } else if (target.replaceId) {
        setSelectedAssets((current) => current.map((id) => id === target.replaceId ? cropped.id : id));
        setSelectedMedia((current) => current.map((item) => item.id === target.replaceId ? cropped : item));
      } else {
        setSelectedAssets((current) => publicationType === 'carousel' ? [...current, cropped.id] : [cropped.id]);
        setSelectedMedia((current) => publicationType === 'carousel' ? [...current, cropped] : [cropped]);
      }
      setCropProcessing(false);
      setCropTarget(null);
      if (assetFolder === 'all' && assetPage === 1) {
        await loadAssetPage(1, 'all');
      } else {
        setAssetFolder('all');
        setAssetPage(1);
      }
      toast(file.type.startsWith('video/')
        ? 'Enquadramento aplicado. O vídeo MP4 está pronto para o Instagram.'
        : 'Enquadramento aplicado. A imagem está pronta para o Instagram.');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setUploading(false);
    }
  };
  const activeCropFormat = cropTarget?.asCover || publicationType === 'story' || publicationType === 'reel'
    ? VERTICAL_CROP_FORMAT
    : FEED_CROP_FORMATS.find((format) => format.id === feedCropFormat) || FEED_CROP_FORMATS[0];

  const createPublicationForDate = (date = selectedCalendarDate) => {
    const now = new Date();
    const scheduledDate = new Date(date);
    scheduledDate.setHours(10, 0, 0, 0);
    if (scheduledDate.getTime() < Date.now() + 120000) {
      scheduledDate.setTime(Date.now() + 120000);
    }
    const selectedDate = new Date(date);
    selectedDate.setHours(23, 59, 59, 999);
    if (selectedDate < now) {
      toast('Esse dia já passou. A data foi ajustada para o próximo horário disponível.');
      selectedDate.setTime(scheduledDate.getTime());
    }
    resetComposer();
    setSelectedCalendarDate(selectedDate);
    setMonth(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1));
    setInstagramAccountId(String(publishableAccounts[0]?.id || ''));
    setScheduledFor(localInputDate(scheduledDate));
    setActiveTab('calendar');
    setComposerOpen(true);
  };

  const navigateCalendarMonth = (offset) => {
    const nextMonth = new Date(month.getFullYear(), month.getMonth() + offset, 1);
    setMonth(nextMonth);
    setSelectedCalendarDate(nextMonth);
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
            <p className="muted">Organize suas mídias e agende publicações no Instagram em um só lugar.</p>
          </div>
          <div className="btn-group marketing-toolbar">
            <button type="button" className="btn btn-ghost" onClick={() => setInstagramOpen(true)}>
              <FaInstagram aria-hidden="true" /> Instagram{accounts.length ? ` (${accounts.length})` : ''}
            </button>
          </div>
        </header>

        {loadError && <div className="marketing-alert marketing-alert-error"><p>{loadError}</p><button className="btn btn-ghost" onClick={load}>Tentar novamente</button></div>}

        <div className="marketing-tabs" role="tablist" aria-label="Seções do Marketing">
          {[
            ['calendar', 'Calendário'],
            ['library', 'Biblioteca'],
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

        {activeTab === 'library' && <section className="marketing-panel marketing-library-panel" role="tabpanel">
          <div className="marketing-panel-heading">
            <div><span className="marketing-step">01</span><h2>Biblioteca de mídias</h2></div>
            <label className="btn btn-primary btn-sm marketing-upload-label">
              <FaCloudArrowUp /> {uploading ? 'Enviando…' : 'Adicionar mídia'}
              <input type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.avif,.bmp,.tif,.tiff,.heic,.heif,.mp4,.mov,.webm,.avi,.mkv,.mpeg,.mpg,.3gp,.3g2,.ogv,.wmv" disabled={uploading} onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) uploadFile(file);
                event.target.value = '';
              }} />
            </label>
          </div>
          <p className="marketing-inline-note">Envie imagens e vídeos de até 200 MB, filtre por pasta e arraste uma mídia para organizá-la. No celular, use o botão “Mover” em cada arquivo.</p>
          <div className="marketing-library-tools">
            <label className="field">
              <span>Exibir</span>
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
          <div className="marketing-folder-drop-list">
            {assetLibrary.folders.map((folder) => (
              <button
                type="button"
                key={folder}
                className={`marketing-folder-drop${assetFolder === folder ? ' is-active' : ''}${dropTargetFolder === folder ? ' is-drop-over' : ''}`}
                onClick={() => { setAssetFolder(folder); setAssetPage(1); }}
                onDragOver={(event) => { event.preventDefault(); setDropTargetFolder(folder); }}
                onDragLeave={() => setDropTargetFolder(null)}
                onDrop={(event) => handleFolderDrop(event, folder)}
              >
                <FaFolderOpen /> {folder}
              </button>
            ))}
            <button
              type="button"
              className={`marketing-folder-drop${assetFolder === '__unfiled' ? ' is-active' : ''}${dropTargetFolder === '__unfiled' ? ' is-drop-over' : ''}`}
              onClick={() => { setAssetFolder('__unfiled'); setAssetPage(1); }}
              onDragOver={(event) => { event.preventDefault(); setDropTargetFolder('__unfiled'); }}
              onDragLeave={() => setDropTargetFolder(null)}
              onDrop={(event) => handleFolderDrop(event, '__unfiled')}
            >
              <FaFolderOpen /> Sem pasta
            </button>
            <button
              type="button"
              className={`marketing-folder-drop marketing-folder-drop-create${dropTargetFolder === '__create' ? ' is-drop-over' : ''}`}
              onClick={() => {
                const asset = assetLibrary.assets[0];
                if (!asset) {
                  toast('Adicione uma mídia antes de criar uma pasta.', 'error');
                  return;
                }
                openFolderEditor(asset);
                setFolderChoice('__new');
              }}
              onDragOver={(event) => { event.preventDefault(); setDropTargetFolder('__create'); }}
              onDragLeave={() => setDropTargetFolder(null)}
              onDrop={(event) => handleFolderDrop(event, '__create')}
            >
              + Criar pasta
            </button>
          </div>
          {assetLibraryLoading ? <p className="marketing-empty">Carregando mídias…</p>
            : !assetLibrary.assets.length ? <p className="marketing-empty">Nenhuma mídia nesta pasta. Envie um arquivo ou escolha outra pasta.</p> : (
            <div className="marketing-asset-grid marketing-library-grid">
              {assetLibrary.assets.map((asset) => (
                <article
                  key={asset.id}
                  className={`marketing-asset-card marketing-library-card${draggedAssetId === asset.id ? ' is-dragging' : ''}`}
                  draggable={!assetAction.startsWith(`${asset.id}:`)}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(asset.id));
                    setDraggedAssetId(asset.id);
                  }}
                  onDragEnd={() => { setDraggedAssetId(null); setDropTargetFolder(null); }}
                >
                  <MediaPreview asset={asset} compact />
                  <span className="marketing-asset-meta">
                    <strong title={asset.name}>{asset.name}</strong>
                    <small>{asset.folderName || 'Sem pasta'} · {mediaFormatLabel(asset)}</small>
                  </span>
                  <div className="marketing-asset-actions">
                    <button type="button" className="btn btn-ghost btn-sm" aria-label={`Mover ${asset.name} para uma pasta`} onClick={() => openFolderEditor(asset)} disabled={assetAction.startsWith(`${asset.id}:`)}>
                      <FaFolderOpen /> <span>Mover</span>
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" aria-label={`Baixar ${asset.name}`} onClick={() => downloadAsset(asset)} disabled={assetAction.startsWith(`${asset.id}:`)}>
                      <FaDownload /> <span>Baixar</span>
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm icon-btn-danger" aria-label={`Excluir ${asset.name}`} onClick={() => deleteAsset(asset)} disabled={assetAction.startsWith(`${asset.id}:`)}>
                      <FaTrash /> <span>Excluir</span>
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {assetLibrary.pagination.pageCount > 1 && <div className="marketing-pagination marketing-media-pagination">
            <button type="button" className="btn btn-ghost btn-sm" disabled={assetLibraryLoading || assetPage <= 1} onClick={() => setAssetPage((page) => page - 1)}><FaArrowLeft /> Anterior</button>
            <span>Página {assetLibrary.pagination.page} de {assetLibrary.pagination.pageCount}</span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={assetLibraryLoading || assetPage >= assetLibrary.pagination.pageCount} onClick={() => setAssetPage((page) => page + 1)}>Próxima <FaArrowRight /></button>
          </div>}
        </section>}

        {composerOpen && <Modal
          title={editingId ? 'Editar publicação' : 'Agendar publicação'}
          wide
          onClose={closeComposer}
        >
          <form className="marketing-publish-form marketing-composer" onSubmit={savePublication}>
            <div className="marketing-publish-controls">
              <label className="field">
                <span>Formato</span>
                <select value={publicationType} onChange={(event) => {
                  setPublicationType(event.target.value);
                  setSelectedAssets([]);
                  setSelectedMedia([]);
                  setCoverAssetId(null);
                  setCoverAsset(null);
                  setCropTarget(null);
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
                    if (file) uploadFile(file, true);
                    event.target.value = '';
                  }} />
                </label>
              </div>
              <p className="marketing-inline-note">A biblioteca aceita JPG, PNG, GIF, WebP, AVIF, BMP, TIFF, HEIC/HEIF e vídeos MP4, MOV, WebM, AVI, MKV e outros formatos comuns. Para publicar diretamente, o Instagram exige JPEG para imagens e MP4/MOV para vídeos.</p>
              {(publicationType === 'image' || publicationType === 'carousel') && <div className="marketing-crop-format">
                <label className="field">
                  <span>Formato do recorte para o Feed</span>
                  <select value={feedCropFormat} onChange={(event) => setFeedCropFormat(event.target.value)}>
                    {FEED_CROP_FORMATS.map((format) => <option value={format.id} key={format.id}>{format.label}</option>)}
                  </select>
                </label>
                <small className="muted">Use “Ajustar recorte” em uma imagem para posicionar e preparar o JPEG. A primeira mídia do carrossel será a capa.</small>
              </div>}
              {publicationType === 'story' && <p className="marketing-inline-note">O recorte de Story e a capa de Reel usam o formato vertical 9:16.</p>}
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
              <div className="marketing-folder-drop-list marketing-composer-folders" aria-label="Pastas da biblioteca">
                {[
                  ['all', 'Todas'],
                  ['__unfiled', 'Sem pasta'],
                  ...assetLibrary.folders.map((folder) => [folder, folder]),
                ].map(([folder, label]) => (
                  <button
                    type="button"
                    key={folder}
                    className={`marketing-folder-drop${assetFolder === folder ? ' is-active' : ''}`}
                    aria-pressed={assetFolder === folder}
                    onClick={() => { setAssetFolder(folder); setAssetPage(1); }}
                  >
                    {folder !== 'all' && <FaFolderOpen aria-hidden="true" />} {label}
                  </button>
                ))}
              </div>
              {assetLibraryLoading ? <p className="marketing-empty">Carregando mídias…</p>
                : !assetLibrary.assets.length ? <p className="marketing-empty">Nenhuma mídia nesta pasta. Envie um arquivo ou escolha outra pasta.</p> : (
                <div className="marketing-asset-grid">
                  {assetLibrary.assets.map((asset) => {
                    const checked = selectedAssets.includes(asset.id);
                    const isCover = coverAssetId === asset.id;
                    const isReelCover = publicationType === 'reel' && asset.mimeType.startsWith('image/');
                    const available = canChooseAsset(asset);
                    return (
                      <article
                        key={asset.id}
                        className={`marketing-asset-card${checked || isCover ? ' is-selected' : ''}${!available && !isReelCover ? ' is-unavailable' : ''}`}
                      >
                        <button
                          type="button"
                          className="marketing-asset-select"
                          disabled={!available && !isReelCover}
                          onClick={() => togglePublicationAsset(asset)}
                          aria-pressed={checked || isCover}
                          title={isReelCover ? 'Selecionar ou remover como capa do Reel' : available ? asset.name : 'Recorte a imagem para converter para JPEG'}
                        >
                          <MediaPreview asset={asset} compact />
                          <span className="marketing-asset-meta">
                            <strong>{asset.name}</strong>
                            <small>{asset.folderName || 'Sem pasta'} · {mediaFormatLabel(asset)}</small>
                          </span>
                          <span className="marketing-check">{isCover ? 'Capa' : checked ? '✓' : isReelCover ? 'Usar capa' : '+'}</span>
                        </button>
                        {asset.mimeType.startsWith('image/') && (checked || isCover || !available) && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm marketing-crop-action"
                            onClick={() => openMediaFraming(asset, { asCover: isReelCover, replaceId: checked ? asset.id : null })}
                          >
                            {isReelCover ? 'Enquadrar capa' : available ? 'Enquadrar' : 'Enquadrar e converter'}
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
              {assetLibrary.pagination.pageCount > 1 && <div className="marketing-pagination marketing-media-pagination">
                <button type="button" className="btn btn-ghost btn-sm" disabled={assetLibraryLoading || assetPage <= 1} onClick={() => setAssetPage((page) => page - 1)}><FaArrowLeft /> Anterior</button>
                <span>Página {assetLibrary.pagination.page} de {assetLibrary.pagination.pageCount}</span>
                <button type="button" className="btn btn-ghost btn-sm" disabled={assetLibraryLoading || assetPage >= assetLibrary.pagination.pageCount} onClick={() => setAssetPage((page) => page + 1)}>Próxima <FaArrowRight /></button>
              </div>}
              {publicationType === 'reel' && <section className="marketing-cover-panel" aria-label="Capa do Reel">
                <div>
                  <h4>Capa do Reel <span className="muted">(opcional)</span></h4>
                  <p className="muted small">Escolha uma imagem JPEG ou enquadre uma imagem em proporção diferente para criar a capa vertical.</p>
                </div>
                {coverAsset ? <div className="marketing-cover-preview">
                  <MediaPreview asset={coverAsset} compact />
                  <span className="marketing-asset-meta">
                    <strong>{coverAsset.name}</strong>
                    <small>Capa · vertical 9:16</small>
                  </span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => openMediaFraming(coverAsset, { asCover: true })}>Ajustar</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setCoverAssetId(null); setCoverAsset(null); }}>Remover capa</button>
                </div> : <p className="marketing-empty">Nenhuma capa personalizada. O Instagram usará uma imagem do próprio vídeo.</p>}
              </section>}
              {selectedMedia.length > 0 && <section className="marketing-selected-media">
                <div className="marketing-selected-media-heading">
                  <strong>{selectedAssets.length} mídia(s) selecionada(s)</strong>
                  {publicationType === 'carousel' && <small className="muted">A primeira mídia será a capa do carrossel. Reordene com as setas.</small>}
                </div>
                <ol>
                  {selectedMedia.map((asset, index) => (
                    <li key={`${asset.id}-${index}`}>
                      <span className="marketing-selected-position">{index + 1}</span>
                      <MediaPreview asset={asset} compact />
                      <span className="marketing-asset-meta">
                        <strong title={asset.name}>{asset.name}</strong>
                        <small>{mediaFormatLabel(asset)}{publicationType === 'carousel' && index === 0 ? ' · capa do carrossel' : ''}</small>
                      </span>
                      {publicationType === 'carousel' && <div className="marketing-selected-order">
                        <button type="button" className="btn btn-ghost btn-sm" aria-label={`Mover ${asset.name} para cima`} disabled={index === 0} onClick={() => moveSelectedMedia(index, -1)}>↑</button>
                        <button type="button" className="btn btn-ghost btn-sm" aria-label={`Mover ${asset.name} para baixo`} disabled={index === selectedMedia.length - 1} onClick={() => moveSelectedMedia(index, 1)}>↓</button>
                      </div>}
                      {(asset.mimeType.startsWith('image/') || asset.mimeType.startsWith('video/')) && <button type="button" className="btn btn-ghost btn-sm marketing-selected-crop" onClick={() => openMediaFraming(asset, { replaceId: asset.id })}>Enquadrar</button>}
                      <button type="button" className="btn btn-ghost btn-sm icon-btn-danger marketing-selected-remove" aria-label={`Remover ${asset.name}`} onClick={() => togglePublicationAsset(asset)}><FaTrash /></button>
                    </li>
                  ))}
                </ol>
              </section>}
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
                <button className="btn btn-ghost" type="button" onClick={closeComposer} disabled={savingPublication}>Cancelar</button>
                <button className="btn btn-primary" type="submit" disabled={savingPublication || (publishNow && !selectedAccount)}>
                  {savingPublication ? 'Salvando…' : publishNow ? 'Publicar no Instagram' : editingId ? 'Salvar alterações' : scheduledFor ? 'Agendar publicação' : 'Salvar rascunho'}
                </button>
              </div>
            </div>
          </form>
        </Modal>}

        {cropTarget && <Modal
          title={cropTarget.asCover ? 'Ajustar capa do Reel' : 'Enquadrar mídia para o Instagram'}
          wide
          onClose={() => { if (!cropProcessing && !uploading) setCropTarget(null); }}
        >
          <MarketingMediaCropper
            key={`${cropTarget.asset.id}-${activeCropFormat.id}`}
            asset={cropTarget.asset}
            format={activeCropFormat}
            busy={uploading}
            onCancel={() => { if (!cropProcessing && !uploading) setCropTarget(null); }}
            onProcessingChange={setCropProcessing}
            onApply={applyImageCrop}
          />
        </Modal>}

        {activeTab === 'calendar' && <section className="marketing-panel marketing-calendar-panel" role="tabpanel">
          <div className="marketing-calendar-heading">
            <div className="marketing-panel-heading">
              <div><span className="marketing-step">04</span><h2>Calendário de publicações</h2></div>
              <FaCalendarDays aria-hidden="true" />
            </div>
            <div className="marketing-month-nav">
              <button type="button" className="btn btn-ghost btn-sm" aria-label="Mês anterior" onClick={() => navigateCalendarMonth(-1)}><FaArrowLeft /></button>
              <strong>{month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</strong>
              <button type="button" className="btn btn-ghost btn-sm" aria-label="Próximo mês" onClick={() => navigateCalendarMonth(1)}><FaArrowRight /></button>
            </div>
          </div>
          <div className="marketing-calendar" role="grid" aria-label={`Publicações em ${month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}`}>
            {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((day) => <div className="marketing-weekday" key={day}>{day}</div>)}
            {days.map((date) => {
              const key = marketingDateKey(date);
              const events = publicationsByDay.get(key) || [];
              const observances = observancesByDay.get(key) || [];
              const inMonth = date.getMonth() === month.getMonth();
              const isSelected = selectedDateKey === key;
              return (
                <div className={`marketing-calendar-day${inMonth ? '' : ' is-outside'}${date.toDateString() === new Date().toDateString() ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}`} role="gridcell" key={key}>
                  <button
                    type="button"
                    className="marketing-calendar-date"
                    aria-label={`Agendar publicação para ${date.toLocaleDateString('pt-BR', { dateStyle: 'full' })}`}
                    aria-pressed={isSelected}
                    title={`Criar publicação em ${date.toLocaleDateString('pt-BR')}`}
                    onClick={() => createPublicationForDate(date)}
                  >{date.getDate()}</button>
                  {observances.slice(0, 1).map((observance) => (
                    <span className="marketing-calendar-observance" key={observance.name} title={`${observance.category}: ${observance.description}`}>{observance.name}</span>
                  ))}
                  {observances.length > 1 && <small>+{observances.length - 1} data(s)</small>}
                  {events.slice(0, 1).map((publication) => (
                    <button type="button" disabled={!['draft', 'scheduled', 'failed'].includes(publication.status)} className={`marketing-calendar-event status-${publication.status}`} key={publication.id} title={`${TYPE_LABELS[publication.type]} — ${STATUS_LABELS[publication.status]}`} onClick={() => startEditing(publication)}>
                      <b>{publication.scheduledAt ? new Date(publication.scheduledAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '✓'}</b> {TYPE_LABELS[publication.type]}
                    </button>
                  ))}
                  {events.length > 1 && <small>+{events.length - 1} publicação(ões)</small>}
                </div>
              );
            })}
          </div>
          <section className="marketing-calendar-details" aria-live="polite">
            <div className="marketing-calendar-details-main">
              <div>
                <span className="marketing-calendar-details-label">Dia selecionado</span>
                <h3>{selectedCalendarDate.toLocaleDateString('pt-BR', { dateStyle: 'full' })}</h3>
              </div>
              {selectedObservances.length ? selectedObservances.map((observance) => (
                <article className="marketing-observance-card" key={observance.name}>
                  <div><strong>{observance.name}</strong><span>{observance.category}</span></div>
                  <p>{observance.description}</p>
                  <p><strong>Oportunidade:</strong> {observance.opportunity}</p>
                </article>
              )) : <p className="marketing-empty">Sem feriados ou datas especiais cadastradas para este dia. Também é uma boa oportunidade para destacar novidades e conteúdos da sua marca.</p>}
              <button type="button" className="btn btn-primary btn-sm" disabled={!canScheduleSelectedDate} onClick={() => createPublicationForDate()}>
                Planejar publicação neste dia
              </button>
            </div>
            <div className="marketing-calendar-details-posts">
              <h4>Publicações neste dia <span>{selectedDayPosts.length}</span></h4>
              {!selectedDayPosts.length ? <p className="muted small">Nenhuma publicação registrada.</p> : selectedDayPosts.map((publication) => (
                <button type="button" className="marketing-calendar-detail-post" key={publication.id} disabled={!['draft', 'scheduled', 'failed'].includes(publication.status)} onClick={() => startEditing(publication)}>
                  <strong>{publication.scheduledAt ? new Date(publication.scheduledAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : 'Publicado'} · {TYPE_LABELS[publication.type]}</strong>
                  <span>{STATUS_LABELS[publication.status]} · {publication.caption || `${publication.media.length} mídia(s)`}</span>
                </button>
              ))}
            </div>
          </section>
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
        title="Mover mídia"
        onClose={() => setOrganizingAsset(null)}
        footer={<>
          <button type="button" className="btn btn-ghost" onClick={() => setOrganizingAsset(null)} disabled={assetAction === `${organizingAsset.id}:folder`}>Cancelar</button>
          <button type="button" className="btn btn-primary" onClick={saveAssetFolder} disabled={assetAction === `${organizingAsset.id}:folder`}>
            {assetAction === `${organizingAsset.id}:folder` ? 'Movendo…' : 'Mover para pasta'}
          </button>
        </>}
      >
        <div className="marketing-folder-dialog">
          <p className="muted">Escolha uma pasta para <strong>{organizingAsset.name}</strong>.</p>
          <label className="field">
            <span>Destino</span>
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
