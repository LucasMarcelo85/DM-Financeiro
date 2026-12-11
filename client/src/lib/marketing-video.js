import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, VideoSample,
  canEncodeAudio, canEncodeVideo,
} from 'mediabunny';

const VIDEO_LIMIT = 200 * 1024 * 1024;

export async function frameMarketingVideo({ url, name, format, zoom, center, onProgress }) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Não foi possível carregar o vídeo para o enquadramento.');
  const input = new Input({ source: new BlobSource(await response.blob()), formats: ALL_FORMATS });
  try {
    if (!await input.canRead()) throw new Error('Este vídeo não pode ser processado pelo navegador.');
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) throw new Error('O arquivo não contém uma faixa de vídeo válida.');
    const audioTrack = await input.getPrimaryAudioTrack();
    if (!await canEncodeVideo('avc')) {
      throw new Error('Este navegador não oferece suporte à exportação de vídeo MP4. Tente usar Chrome ou Safari atualizados.');
    }
    if (audioTrack && !await canEncodeAudio('aac')) {
      throw new Error('Este navegador não oferece suporte à conversão do áudio do vídeo para MP4.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = format.width;
    canvas.height = format.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Não foi possível preparar o vídeo para o enquadramento.');
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: {
        codec: 'avc',
        bitrate: 2500000,
        frameRate: 30,
        forceTranscode: true,
        processedWidth: format.width,
        processedHeight: format.height,
        process(sample) {
          context.clearRect(0, 0, format.width, format.height);
          context.save();
          context.filter = `blur(${Math.round(Math.min(format.width, format.height) * 0.025)}px) brightness(0.65)`;
          sample.drawWithFit(context, { fit: 'cover' });
          context.restore();

          context.save();
          context.translate(
            format.width / 2 + (0.5 - center.x) * format.width,
            format.height / 2 + (0.5 - center.y) * format.height,
          );
          context.scale(zoom, zoom);
          context.translate(-format.width / 2, -format.height / 2);
          sample.drawWithFit(context, { fit: 'contain' });
          context.restore();
          return new VideoSample(canvas, { timestamp: sample.timestamp, duration: sample.duration });
        },
      },
      ...(audioTrack ? { audio: { codec: 'aac', bitrate: 128000, forceTranscode: true } } : {}),
    });
    conversion.onProgress = (progress) => onProgress?.(Math.max(0, Math.min(1, progress)));
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer?.byteLength) throw new Error('Não foi possível gerar o vídeo enquadrado.');
    if (buffer.byteLength > VIDEO_LIMIT) throw new Error('O vídeo preparado ultrapassou o limite de 200 MB. Tente diminuir o zoom ou use um vídeo menor.');
    const verificationInput = new Input({
      source: new BlobSource(new Blob([buffer], { type: 'video/mp4' })),
      formats: ALL_FORMATS,
    });
    try {
      if (!await verificationInput.canRead() || !await verificationInput.getPrimaryVideoTrack()) {
        throw new Error('Não foi possível validar o vídeo MP4 gerado.');
      }
      const outputAudioTrack = await verificationInput.getPrimaryAudioTrack();
      if (audioTrack && (!outputAudioTrack || !(await outputAudioTrack.computeDuration() > 0))) {
        throw new Error('O navegador não conseguiu preservar o áudio. Tente usar outro navegador atualizado.');
      }
    } finally {
      verificationInput.dispose();
    }
    const baseName = name.replace(/\.[^.]+$/, '').trim() || 'video';
    return new File([buffer], `${baseName}-instagram.mp4`, { type: 'video/mp4' });
  } finally {
    input.dispose();
  }
}
