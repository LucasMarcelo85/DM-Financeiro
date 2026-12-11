import { useEffect, useRef, useState } from 'react';
import { loadImage, prepareProductImage } from '../lib/portfolio/imageTools.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

async function loadCropImage(asset) {
  if (asset.mimeType === 'image/tiff') {
    throw new Error('O navegador não consegue recortar TIFF diretamente. Converta a imagem para JPEG ou PNG e tente novamente.');
  }
  if (asset.mimeType === 'image/heic' || asset.mimeType === 'image/heif') {
    const response = await fetch(asset.url);
    if (!response.ok) throw new Error('Não foi possível baixar a imagem para convertê-la.');
    const file = new File([await response.blob()], asset.name, { type: asset.mimeType });
    const prepared = await prepareProductImage(file, { maxDim: 6000, maxBytes: 100 * 1024 * 1024 });
    return loadImage(prepared.src);
  }
  return loadImage(asset.url);
}

function drawFramedMedia(canvas, source, dimensions, format, zoom, center) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const { width, height } = format;
  const backgroundScale = Math.max(width / dimensions.width, height / dimensions.height) * 1.15;
  const backgroundWidth = dimensions.width * backgroundScale;
  const backgroundHeight = dimensions.height * backgroundScale;
  context.clearRect(0, 0, width, height);
  context.save();
  context.filter = `blur(${Math.round(Math.min(width, height) * 0.025)}px) brightness(0.65)`;
  context.drawImage(source, (width - backgroundWidth) / 2, (height - backgroundHeight) / 2, backgroundWidth, backgroundHeight);
  context.restore();

  const scale = Math.min(width / dimensions.width, height / dimensions.height) * zoom;
  const imageWidth = dimensions.width * scale;
  const imageHeight = dimensions.height * scale;
  const x = width / 2 - center.x * imageWidth;
  const y = height / 2 - center.y * imageHeight;
  context.drawImage(source, x, y, imageWidth, imageHeight);
}

export default function MarketingMediaCropper({
  asset, format, busy = false, onCancel, onApply, onProcessingChange,
}) {
  const canvasRef = useRef(null);
  const sourceRef = useRef(null);
  const dragRef = useRef(null);
  const [dimensions, setDimensions] = useState(null);
  const [center, setCenter] = useState({ x: 0.5, y: 0.5 });
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [processError, setProcessError] = useState('');
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const isVideo = asset.mimeType.startsWith('video/');
  const working = busy || processing;

  useEffect(() => {
    onProcessingChange?.(processing);
  }, [onProcessingChange, processing]);

  useEffect(() => {
    let active = true;
    let video = null;
    setLoading(true);
    setError('');
    setProcessError('');
    sourceRef.current = null;

    const loadSource = async () => {
      if (!isVideo) {
        const image = await loadCropImage(asset);
        if (!active) return;
        sourceRef.current = image;
        setDimensions({ width: image.naturalWidth, height: image.naturalHeight });
        return;
      }

      video = document.createElement('video');
      video.crossOrigin = 'anonymous';
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = 'auto';
      await new Promise((resolve, reject) => {
        video.addEventListener('loadeddata', resolve, { once: true });
        video.addEventListener('error', () => reject(new Error('Não foi possível abrir este vídeo para a prévia.')), { once: true });
        video.src = asset.url;
        video.load();
      });
      if (!active) return;
      sourceRef.current = video;
      setDimensions({ width: video.videoWidth, height: video.videoHeight });
      await video.play();
    };

    loadSource()
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
    };
  }, [asset, isVideo]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const source = sourceRef.current;
    if (!canvas || !source || !dimensions) return undefined;
    canvas.width = format.width;
    canvas.height = format.height;
    let frameId = 0;
    const draw = () => {
      drawFramedMedia(canvas, source, dimensions, format, zoom, center);
      if (isVideo) frameId = requestAnimationFrame(draw);
    };
    draw();
    return () => { if (frameId) cancelAnimationFrame(frameId); };
  }, [center, dimensions, format, isVideo, zoom]);

  const updateCenter = (x, y) => setCenter({ x: clamp(x, 0, 1), y: clamp(y, 0, 1) });

  const startDrag = (event) => {
    if (!sourceRef.current || working) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, center };
  };

  const drag = (event) => {
    if (!dragRef.current || !canvasRef.current || !dimensions) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const scale = Math.min(format.width / dimensions.width, format.height / dimensions.height) * zoom;
    const deltaX = (event.clientX - dragRef.current.x) * format.width / rect.width;
    const deltaY = (event.clientY - dragRef.current.y) * format.height / rect.height;
    updateCenter(
      dragRef.current.center.x - deltaX / (dimensions.width * scale),
      dragRef.current.center.y - deltaY / (dimensions.height * scale),
    );
  };

  const finishDrag = () => { dragRef.current = null; };

  async function applyFraming() {
    const canvas = canvasRef.current;
    if (!canvas || working || error || !dimensions) return;
    setProcessError('');
    if (isVideo) {
      setProcessing(true);
      setProgress(0);
      try {
        const { frameMarketingVideo } = await import('../lib/marketing-video.js');
        const file = await frameMarketingVideo({
          url: asset.url,
          name: asset.name,
          format,
          zoom,
          center,
          onProgress: setProgress,
        });
        await onApply(file);
      } catch (processErrorValue) {
        setProcessError(processErrorValue.message);
      } finally {
        setProcessing(false);
      }
      return;
    }

    try {
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Não foi possível gerar a imagem enquadrada.')), 'image/jpeg', 0.92);
      });
      const baseName = asset.name.replace(/\.[^.]+$/, '').trim() || 'imagem';
      await onApply(new File([blob], `${baseName}-instagram.jpg`, { type: 'image/jpeg' }));
    } catch (processErrorValue) {
      setProcessError(processErrorValue.message);
    }
  }

  return (
    <div className="marketing-crop-editor">
      <p className="muted small">
        {isVideo
          ? `O vídeo inteiro será mantido, com fundo desfocado. Ajuste o zoom e a posição; a exportação gera MP4 ${format.label} com áudio.`
          : `A imagem inteira pode ficar menor que o quadro; o fundo desfocado preenche as bordas. O resultado será JPEG ${format.label}.`}
      </p>
      {loading ? <p className="marketing-empty">Carregando mídia…</p> : error ? <p className="marketing-inline-error" role="alert">{error}</p> : (
        <>
          <canvas
            ref={canvasRef}
            className="marketing-crop-canvas"
            style={{ aspectRatio: `${format.width} / ${format.height}` }}
            onPointerDown={startDrag}
            onPointerMove={drag}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            aria-label={`Prévia do enquadramento ${format.label}`}
          />
          {dimensions && <>
            <label className="field">
              <span>Zoom · {zoom.toFixed(1)}×</span>
              <input type="range" min="0.5" max="3" step="0.05" value={zoom} disabled={working} onChange={(event) => setZoom(Number(event.target.value))} />
            </label>
            <label className="field">
              <span>Posição horizontal</span>
              <input type="range" min="0" max="100" step="0.1" value={center.x * 100} disabled={working} onChange={(event) => updateCenter(Number(event.target.value) / 100, center.y)} />
            </label>
            <label className="field">
              <span>Posição vertical</span>
              <input type="range" min="0" max="100" step="0.1" value={center.y * 100} disabled={working} onChange={(event) => updateCenter(center.x, Number(event.target.value) / 100)} />
            </label>
          </>}
        </>
      )}
      {processError && <p className="marketing-inline-error" role="alert">{processError}</p>}
      {processing && <div className="marketing-video-progress" role="status">
        <span>Processando vídeo · {Math.round(progress * 100)}%</span>
        <progress value={progress} max="1" />
      </div>}
      <div className="marketing-form-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={working}>Cancelar</button>
        <button type="button" className="btn btn-primary" onClick={applyFraming} disabled={working || loading || Boolean(error) || !dimensions}>
          {processing ? 'Gerando MP4…' : busy ? 'Salvando mídia…' : isVideo ? 'Enquadrar vídeo e salvar' : 'Aplicar enquadramento'}
        </button>
      </div>
    </div>
  );
}
