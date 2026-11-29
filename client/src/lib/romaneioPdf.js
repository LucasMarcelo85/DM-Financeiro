// PDF do romaneio gerado direto no navegador, sem bibliotecas externas.
// Texto em Helvetica (WinAnsi); fotos e códigos de barras entram como imagens JPEG.

const MM = 72 / 25.4;
const A4 = { w: 595.28, h: 841.89 };
const WIN_ANSI = new Map([['€', 0x80], ['…', 0x85], ['‘', 0x91], ['’', 0x92], ['“', 0x93], ['”', 0x94], ['•', 0x95], ['–', 0x96], ['—', 0x97], ['™', 0x99]]);
const RIGHT = new Set(['qty', 'unit', 'total']);
const FLEX = new Set(['name', 'variation', 'category']);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const supported = (ch) => {
  const code = ch.codePointAt(0);
  return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI.has(ch);
};
// Troca o que a fonte padrão do PDF não tem (emojis, por exemplo) por "?".
const clean = (value) => Array.from(String(value ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, ' '))
  .map((ch) => (ch === '\n' || supported(ch) ? ch : '?')).join('');
const encode = (value) => Array.from(value).map((ch) => (WIN_ANSI.has(ch) ? String.fromCharCode(WIN_ANSI.get(ch)) : ch)).join('');
const escapePdf = (value) => value.replace(/[\\()]/g, '\\$&');
const num = (value) => String(Math.round(value * 100) / 100);

function wrap(value, width, measure, bold, size) {
  const text = clean(value);
  if (text === '') return [];
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate, bold, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) {
        lines.push(line);
        line = '';
      }
      let rest = word;
      while (rest.length > 1 && measure(rest, bold, size) > width) {
        let cut = rest.length - 1;
        while (cut > 1 && measure(rest.slice(0, cut), bold, size) > width) cut -= 1;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

// Parte pura: recebe os dados já preparados e devolve os bytes do PDF.
// measure(texto, negrito, tamanho) => largura em pt; photos[i] / barcodes[i] => { w, h, bytes } (JPEG) ou null.
export function renderRomaneioPdf({ config, rows, header, store, money, measure, photos = [], barcodes = [] }) {
  const narrow = config.paper === '80mm';
  const pageW = narrow ? 80 * MM : A4.w;
  const margin = (narrow ? 3 : 10) * MM;
  const pageLimit = narrow ? Infinity : A4.h - margin;
  const contentW = pageW - margin * 2;
  const fs = clamp(Number(config.fontSize) || 10, 6, 20);
  const small = fs * 0.85;
  const lead = fs * 1.25;
  const pad = 3;
  const vpad = 2.5;
  const photoSide = clamp(Number(config.imageSize) || 12, 6, 40) * MM;
  const barMode = config.barcodeMode || 'both';

  const images = [];
  const pages = [];
  let ops;
  let y;
  const newPage = () => {
    ops = [];
    pages.push(ops);
    y = margin;
  };
  const imageIndex = (image) => {
    let index = images.indexOf(image);
    if (index < 0) index = images.push(image) - 1;
    return index;
  };
  const put = (str, x, top, size, bold = false, line = size * 1.25) => {
    if (str !== '') ops.push({ t: 'text', str, x, y: top + (line - size) / 2 + size * 0.8, size, bold });
  };
  const drawLine = (x1, y1, x2, y2, width, gray) => ops.push({ t: 'line', x1, y1, x2, y2, width, gray });
  const putBlock = (value, x, width, size, bold) => {
    for (const line of wrap(value, width, measure, bold, size)) {
      put(line, x, y, size, bold, size * 1.25);
      y += size * 1.25;
    }
  };

  const cols = (config.columns || []).filter((c) => c.visible);
  const fields = (config.fields || []).filter((f) => f.visible && header[f.key]);
  const cellText = (col, row) => {
    switch (col.key) {
      case 'name': return row.name;
      case 'variation': return row.variation;
      case 'category': return row.category;
      case 'qty': return row.qty;
      case 'unit': return row.unitCents ? money(row.unitCents) : '';
      case 'total': return row.totalCents ? money(row.totalCents) : '';
      default: return '';
    }
  };

  // ----- largura das colunas -----
  const widths = (() => {
    const info = cols.map((col) => {
      const label = measure(clean(col.label), true, fs) + pad * 2;
      const texts = rows.map((row) => clean(cellText(col, row)));
      const widest = (size) => texts.reduce((max, t) => Math.max(max, ...t.split('\n').map((p) => measure(p, false, size))), 0);
      if (col.key === 'photo') return { fixed: Math.max(label, photoSide + pad * 2) };
      if (col.key === 'check') return { fixed: Math.max(label, 4 * MM + pad * 2) };
      if (col.key === 'barcode') {
        const codes = rows.map((row) => String(row.code || ''));
        const codeW = codes.reduce((max, c) => Math.max(max, measure(clean(c), false, small)), 0);
        return { fixed: Math.max(label, (barMode === 'text' ? codeW : Math.max(28 * MM, codeW)) + pad * 2) };
      }
      if (FLEX.has(col.key)) {
        const ideal = Math.min(Math.max(label, widest(fs) + pad * 2), contentW * 0.5);
        return { ideal, min: Math.min(60, ideal) };
      }
      return { fixed: Math.max(label, widest(fs) + pad * 2) };
    });
    const fixedSum = info.reduce((sum, c) => sum + (c.fixed || 0), 0);
    const idealSum = info.reduce((sum, c) => sum + (c.ideal || 0), 0);
    const minSum = info.reduce((sum, c) => sum + (c.min || 0), 0);
    const total = fixedSum + idealSum;
    if (total <= contentW) {
      const extra = contentW - total;
      const grow = idealSum ? (c) => (c.ideal ? (c.ideal / idealSum) * extra : 0) : (c) => ((c.fixed || 0) / (total || 1)) * extra;
      return info.map((c) => (c.fixed || c.ideal) + grow(c));
    }
    const available = contentW - fixedSum;
    if (idealSum && available >= minSum) {
      const t = idealSum > minSum ? (available - minSum) / (idealSum - minSum) : 1;
      return info.map((c) => (c.fixed ? c.fixed : c.min + (c.ideal - c.min) * t));
    }
    const k = contentW / total;
    return info.map((c) => (c.fixed || c.ideal) * k);
  })();
  const xs = widths.reduce((list, w, i) => [...list, i ? list[i - 1] + widths[i - 1] : margin], []);

  const drawHead = () => {
    const lines = cols.map((col, i) => wrap(col.label, widths[i] - pad * 2, measure, true, fs));
    const height = Math.max(1, ...lines.map((l) => l.length)) * lead + vpad * 2;
    cols.forEach((col, i) => {
      lines[i].forEach((line, n) => {
        const x = RIGHT.has(col.key) ? xs[i] + widths[i] - pad - measure(line, true, fs) : xs[i] + pad;
        put(line, x, y + vpad + n * lead, fs, true, lead);
      });
    });
    drawLine(margin, y + height, margin + contentW, y + height, 0.8, 0);
    y += height;
  };

  const drawRow = (row, i) => {
    const barcode = barMode !== 'text' ? barcodes[i] : null;
    const cells = cols.map((col, c) => {
      const inner = widths[c] - pad * 2;
      if (col.key === 'photo') {
        const side = Math.min(photoSide, inner);
        return { height: photos[i] ? side : 0, side };
      }
      if (col.key === 'barcode') {
        if (!row.code) return { height: 0 };
        const barW = Math.min(28 * MM, inner);
        const barH = barcode ? barW * (barcode.h / barcode.w) : 0;
        const showText = barMode !== 'bars' || !barcode;
        const codeLines = showText ? wrap(row.code, inner, measure, false, small) : [];
        return { barW, barH, codeLines, height: barH + codeLines.length * small * 1.25 };
      }
      if (col.key === 'check') return { height: 4 * MM };
      if (FLEX.has(col.key)) {
        const lines = wrap(cellText(col, row), inner, measure, false, fs);
        return { lines, height: lines.length * lead };
      }
      const value = clean(cellText(col, row));
      return { lines: value === '' ? [] : [value], height: value === '' ? 0 : lead };
    });
    const height = Math.max(lead, ...cells.map((c) => c.height)) + vpad * 2;
    if (y + height > pageLimit && y > margin) {
      newPage();
      drawHead();
    }
    const top = y + vpad;
    cols.forEach((col, c) => {
      const cell = cells[c];
      const x = xs[c] + pad;
      const inner = widths[c] - pad * 2;
      if (col.key === 'photo' && photos[i]) ops.push({ t: 'image', index: imageIndex(photos[i]), x, y: top, w: cell.side, h: cell.side });
      else if (col.key === 'barcode' && row.code) {
        const startX = x + (inner - cell.barW) / 2;
        let at = top;
        if (barcode && barMode !== 'text') {
          ops.push({ t: 'image', index: imageIndex(barcode), x: startX, y: at, w: cell.barW, h: cell.barH });
          at += cell.barH;
        }
        cell.codeLines.forEach((line) => {
          put(line, x + (inner - measure(line, false, small)) / 2, at, small, false, small * 1.25);
          at += small * 1.25;
        });
      } else if (col.key === 'check') ops.push({ t: 'rect', x, y: top, w: 4 * MM, h: 4 * MM, width: 0.7 });
      else if (cell.lines) {
        cell.lines.forEach((line, n) => {
          const lx = RIGHT.has(col.key) ? x + inner - measure(line, false, fs) : x;
          put(line, lx, top + n * lead, fs, false, lead);
        });
      }
    });
    y += height;
    drawLine(margin, y, margin + contentW, y, 0.4, 0.75);
  };

  // ----- documento -----
  newPage();
  const titleSize = fs * 1.6;
  for (const line of wrap(config.title, contentW, measure, true, titleSize)) {
    put(line, margin, y, titleSize, true);
    y += titleSize * 1.25;
  }
  y += 2 * MM;
  if (store && fields.some((f) => f.key === 'store')) putBlock(store, margin, contentW, fs, true);
  for (const field of fields.filter((f) => f.key !== 'store')) {
    const label = `${clean(field.label)}: `;
    const labelW = measure(label, true, fs);
    const lines = wrap(header[field.key], Math.max(contentW - labelW, 20), measure, false, fs);
    put(label, margin, y, fs, true, lead);
    (lines.length ? lines : ['']).forEach((line, n) => {
      put(line, margin + labelW, y + n * lead, fs, false, lead);
    });
    y += Math.max(1, lines.length) * lead;
  }
  y += 3 * MM;

  if (cols.length) drawHead();
  if (!rows.length) {
    put('Nenhum item.', margin, y + vpad, fs, false, lead);
    y += lead + vpad * 2;
  }
  rows.forEach(drawRow);

  const qty = rows.reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
  const total = rows.reduce((sum, row) => sum + (Number(row.totalCents) || 0), 0);
  if (config.showTotals) {
    y += 2 * MM;
    if (y + lead > pageLimit && y > margin) newPage();
    const itemsText = `Itens: ${qty}`;
    put(itemsText, margin, y, fs, true, lead);
    if (total > 0) put(` · Total: ${money(total)}`, margin + measure(itemsText, true, fs), y, fs, true, lead);
    y += lead;
  }
  if (config.footer) {
    y += 2 * MM;
    const lines = wrap(config.footer, contentW, measure, false, fs);
    for (const line of lines) {
      if (y + lead > pageLimit && y > margin) newPage();
      put(line, margin, y, fs, false, lead);
      y += lead;
    }
  }
  if (config.signatures) {
    if (y + 16 * MM + lead > pageLimit && y > margin) newPage();
    y += 14 * MM;
    const gap = 8 * MM;
    const w = (contentW - gap) / 2;
    ['Separado por', 'Conferido por'].forEach((label, k) => {
      const x = margin + k * (w + gap);
      drawLine(x, y, x + w, y, 0.6, 0);
      put(label, x, y + 2, small, false, small * 1.25);
    });
    y += small * 1.25 + 2;
  }

  const pageH = narrow ? Math.max(y + margin, 60) : A4.h;
  return writePdf({ pages, images, pageW, pageH });
}

function writePdf({ pages, images, pageW, pageH }) {
  const chunks = [];
  const offsets = [];
  let offset = 0;
  const bytesOf = (str) => {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i += 1) out[i] = str.charCodeAt(i) & 0xff;
    return out;
  };
  const push = (data) => {
    const bytes = typeof data === 'string' ? bytesOf(data) : data;
    chunks.push(bytes);
    offset += bytes.length;
  };
  const begin = (id) => {
    offsets[id] = offset;
    push(`${id} 0 obj\n`);
  };
  const imageId = (index) => 5 + index;
  const pageId = (index) => 5 + images.length + index * 2;

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  begin(1);
  push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  begin(2);
  push(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>\nendobj\n`);
  begin(3);
  push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
  begin(4);
  push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');
  images.forEach((image, index) => {
    begin(imageId(index));
    push(`<< /Type /XObject /Subtype /Image /Width ${image.w} /Height ${image.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>\nstream\n`);
    push(image.bytes);
    push('\nendstream\nendobj\n');
  });
  pages.forEach((ops, index) => {
    const used = [...new Set(ops.filter((op) => op.t === 'image').map((op) => op.index))];
    const content = `0 g\n${ops.map((op) => {
      if (op.t === 'text') return `BT /${op.bold ? 'F2' : 'F1'} ${num(op.size)} Tf ${num(op.x)} ${num(pageH - op.y)} Td (${escapePdf(encode(op.str))}) Tj ET`;
      if (op.t === 'line') return `q ${num(op.gray)} G ${num(op.width)} w ${num(op.x1)} ${num(pageH - op.y1)} m ${num(op.x2)} ${num(pageH - op.y2)} l S Q`;
      if (op.t === 'rect') return `q 0 G ${num(op.width)} w ${num(op.x)} ${num(pageH - op.y - op.h)} ${num(op.w)} ${num(op.h)} re S Q`;
      return `q ${num(op.w)} 0 0 ${num(op.h)} ${num(op.x)} ${num(pageH - op.y - op.h)} cm /Im${op.index} Do Q`;
    }).join('\n')}\n`;
    begin(pageId(index));
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(pageW)} ${num(pageH)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${used.map((i) => `/Im${i} ${imageId(i)} 0 R`).join(' ')} >> >> /Contents ${pageId(index) + 1} 0 R >>\nendobj\n`);
    const body = bytesOf(content);
    begin(pageId(index) + 1);
    push(`<< /Length ${body.length} >>\nstream\n`);
    push(body);
    push('endstream\nendobj\n');
  });
  const count = 5 + images.length + pages.length * 2;
  const xref = offset;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id += 1) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);

  const out = new Uint8Array(offset);
  let at = 0;
  chunks.forEach((chunk) => {
    out.set(chunk, at);
    at += chunk.length;
  });
  return out;
}

// ---------- Parte do navegador: medir texto, carregar fotos e transformar os códigos de barras em imagem ----------
const dataUrlBytes = (url) => {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
};

function makeMeasure() {
  const ctx = document.createElement('canvas').getContext('2d');
  const cache = new Map();
  return (text, bold, size) => {
    const key = `${bold ? 1 : 0}|${text}`;
    let width = cache.get(key);
    if (width === undefined) {
      ctx.font = `${bold ? 'bold ' : ''}100px Helvetica, Arial, "Liberation Sans", sans-serif`;
      width = ctx.measureText(text).width;
      cache.set(key, width);
    }
    return (width * size) / 100 * 1.02;
  };
}

const loadImage = (src, crossOrigin = true) => new Promise((resolve, reject) => {
  const img = new Image();
  const timer = setTimeout(() => reject(new Error('timeout')), 10000);
  if (crossOrigin) img.crossOrigin = 'anonymous';
  img.onload = () => { clearTimeout(timer); resolve(img); };
  img.onerror = () => { clearTimeout(timer); reject(new Error('imagem')); };
  img.src = src;
});

// Foto recortada em quadrado (como "cover" na tela) e comprimida em JPEG.
async function photoToJpeg(url, side) {
  try {
    const img = await loadImage(url);
    const size = clamp(Math.ceil(side), 64, 480);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    const crop = Math.min(img.naturalWidth, img.naturalHeight);
    ctx.drawImage(img, (img.naturalWidth - crop) / 2, (img.naturalHeight - crop) / 2, crop, crop, 0, 0, size, size);
    return { w: size, h: size, bytes: dataUrlBytes(canvas.toDataURL('image/jpeg', 0.85)) };
  } catch {
    return null; // Foto de outro site sem permissão: o PDF sai sem ela.
  }
}

async function loadPhotos(rows, imageSizeMm) {
  const side = clamp(Number(imageSizeMm) || 12, 6, 40) * 8.5;
  const cache = new Map();
  const urls = [...new Set(rows.map((row) => row.photo).filter(Boolean))];
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const url = urls[next];
      next += 1;
      cache.set(url, await photoToJpeg(url, side));
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, urls.length) }, worker));
  return rows.map((row) => (row.photo ? cache.get(row.photo) || null : null));
}

async function svgToJpeg(svg) {
  try {
    const rect = svg.getBoundingClientRect();
    const view = svg.viewBox?.baseVal;
    const w = rect.width > 0 ? rect.width : view?.width || 106;
    const h = rect.height > 0 ? rect.height : view?.height || 30;
    const clone = svg.cloneNode(true);
    const from = [svg, ...svg.querySelectorAll('*')];
    const to = [clone, ...clone.querySelectorAll('*')];
    from.forEach((el, i) => {
      const style = getComputedStyle(el);
      if (!to[i].style) return;
      if (style.fill && style.fill !== 'none') to[i].style.fill = style.fill;
      if (style.stroke && style.stroke !== 'none') to[i].style.stroke = style.stroke;
    });
    if (!clone.getAttribute('viewBox')) {
      const aw = parseFloat(svg.getAttribute('width'));
      const ah = parseFloat(svg.getAttribute('height'));
      if (aw > 0 && ah > 0) clone.setAttribute('viewBox', `0 0 ${aw} ${ah}`);
    }
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(w));
    clone.setAttribute('height', String(h));
    clone.style.width = `${w}px`;
    clone.style.height = `${h}px`;
    const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`, false);
    const scale = 4;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w * scale);
    canvas.height = Math.ceil(h * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { w: canvas.width, h: canvas.height, bytes: dataUrlBytes(canvas.toDataURL('image/jpeg', 0.95)) };
  } catch {
    return null; // Sem a imagem das barras, o PDF mostra só o número do código.
  }
}

// `barcodeRoot`: elemento já renderizado com o romaneio (de onde saem os SVGs dos códigos de barras, uma linha da tabela por item).
async function loadBarcodes(barcodeRoot, count) {
  const trs = barcodeRoot ? [...barcodeRoot.querySelectorAll('tbody tr')] : [];
  return Promise.all(Array.from({ length: count }, (_, i) => {
    const svg = trs[i]?.querySelector('svg');
    return svg ? svgToJpeg(svg) : null;
  }));
}

export async function createRomaneioPdf({ config, rows, header, store, money, barcodeRoot }) {
  const measure = makeMeasure();
  const needBars = (config.columns || []).some((c) => c.key === 'barcode' && c.visible) && config.barcodeMode !== 'text';
  const needPhotos = (config.columns || []).some((c) => c.key === 'photo' && c.visible);
  const [photos, barcodes] = await Promise.all([
    needPhotos ? loadPhotos(rows, config.imageSize) : [],
    needBars ? loadBarcodes(barcodeRoot, rows.length) : [],
  ]);
  const bytes = renderRomaneioPdf({ config, rows, header, store, money, measure, photos, barcodes });
  return new Blob([bytes], { type: 'application/pdf' });
}