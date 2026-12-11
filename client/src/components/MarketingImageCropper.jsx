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

function cropBounds(image, zoom, aspect) {
  const imageAspect = image.naturalWidth / image.naturalHeight;
  const width = (imageAspect > aspect ? image.naturalHeight * aspect : image.naturalWidth) / zoom;
  const height = (imageAspect > aspect ? image.naturalHeight : image.naturalWidth / aspect) / zoom;
  return {
    width,
    height,
    minX: width / 2 / image.naturalWidth,
    maxX: 1 - width / 2 / image.naturalWidth,
    minY: height / 2 / image.naturalHeight,
    maxY: 1 - height / 2 / image.naturalHeight,
  };
}

export default function MarketingImageCropper({ asset, format, busy = false, onCancel, onApply }) {
  const canvasRef = useRef(null);
  const imageRef = useRef(null);
  const dragRef = useRef(null);
  const [dimensions, setDimensions] = useState(null);
  const [center, setCenter] = useState({ x: 0.5, y: 0.5 });
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const aspect = format.width / format.height;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    loadCropImage(asset)
      .then((image) => {
        if (!active) return;
        imageRef.current = image;
        setDimensions({ width: image.naturalWidth, height: image.naturalHeight });
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [asset.id, asset.url]);

  useEffect(() => {
    const image = imageRef.current;
    const canvas = canvasRef.current;
    if (!image || !canvas) return;
    const outputWidth = format.width;
    const outputHeight = format.height;
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const context = canvas.getContext('2d');
    const bounds = cropBounds(image, zoom, aspect);
    const centerX = clamp(center.x, bounds.minX, bounds.maxX) * image.naturalWidth;
    const centerY = clamp(center.y, bounds.minY, bounds.maxY) * image.naturalHeight;
    context.drawImage(
      image,
      centerX - bounds.width / 2,
      centerY - bounds.height / 2,
      bounds.width,
      bounds.height,
      0,
      0,
      outputWidth,
      outputHeight,
    );
  }, [aspect, center, dimensions, zoom]);

  const updateCenter = (x, y) => {
    const image = imageRef.current;
    if (!image) return;
    const bounds = cropBounds(image, zoom, aspect);
    setCenter({
      x: clamp(x, bounds.minX, bounds.maxX),
      y: clamp(y, bounds.minY, bounds.maxY),
    });
  };

  const startDrag = (event) => {
    if (!imageRef.current || busy) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, center };
  };

  const drag = (event) => {
    if (!dragRef.current || !canvasRef.current || !imageRef.current) return;
    const bounds = cropBounds(imageRef.current, zoom, aspect);
    const rect = canvasRef.current.getBoundingClientRect();
    const deltaX = (event.clientX - dragRef.current.x) * bounds.width / rect.width;
    const deltaY = (event.clientY - dragRef.current.y) * bounds.height / rect.height;
    updateCenter(
      dragRef.current.center.x - deltaX / imageRef.current.naturalWidth,
      dragRef.current.center.y - deltaY / imageRef.current.naturalHeight,
    );
  };

  const finishDrag = () => { dragRef.current = null; };

  async function applyCrop() {
    const canvas = canvasRef.current;
    if (!canvas || busy || error) return;
    try {
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Não foi possível gerar o recorte.')), 'image/jpeg', 0.92);
      });
      const baseName = asset.name.replace(/\.[^.]+$/, '').trim() || 'imagem';
      onApply(new File([blob], `${baseName}-instagram.jpg`, { type: 'image/jpeg' }));
    } catch (cropError) {
      setError(cropError.message);
    }
  }

  const bounds = imageRef.current ? cropBounds(imageRef.current, zoom, aspect) : null;

  return (
    <div className="marketing-crop-editor">
      <p className="muted small">Arraste a imagem para posicionar o corte. O resultado será convertido para JPEG no formato {format.label}.</p>
      {loading ? <p className="marketing-empty">Carregando imagem…</p> : error && !dimensions ? <p className="marketing-inline-error" role="alert">{error}</p> : (
        <>
          <canvas
            ref={canvasRef}
            className="marketing-crop-canvas"
            style={{ aspectRatio: `${format.width} / ${format.height}` }}
            onPointerDown={startDrag}
            onPointerMove={drag}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            aria-label={`Prévia do recorte ${format.label}`}
          />
          {dimensions && bounds && <>
            <label className="field">
              <span>Zoom · {zoom.toFixed(1)}×</span>
              <input type="range" min="1" max="3" step="0.05" value={zoom} disabled={busy} onChange={(event) => setZoom(Number(event.target.value))} />
            </label>
            <label className="field">
              <span>Posição horizontal</span>
              <input type="range" min={bounds.minX * 100} max={bounds.maxX * 100} step="0.1" value={clamp(center.x, bounds.minX, bounds.maxX) * 100} disabled={busy} onChange={(event) => updateCenter(Number(event.target.value) / 100, center.y)} />
            </label>
            <label className="field">
              <span>Posição vertical</span>
              <input type="range" min={bounds.minY * 100} max={bounds.maxY * 100} step="0.1" value={clamp(center.y, bounds.minY, bounds.maxY) * 100} disabled={busy} onChange={(event) => updateCenter(center.x, Number(event.target.value) / 100)} />
            </label>
          </>}
        </>
      )}
      {error && dimensions && <p className="marketing-inline-error" role="alert">{error}</p>}
      <div className="marketing-form-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button type="button" className="btn btn-primary" onClick={applyCrop} disabled={busy || loading || Boolean(error) || !dimensions}>{busy ? 'Salvando recorte…' : 'Aplicar recorte'}</button>
      </div>
    </div>
  );
}
