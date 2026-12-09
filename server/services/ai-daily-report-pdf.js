const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const COLORS = {
  navy: [0.07, 0.12, 0.21],
  gold: [0.88, 0.62, 0.18],
  text: [0.12, 0.17, 0.25],
  muted: [0.40, 0.45, 0.53],
  line: [0.86, 0.88, 0.91],
  card: [0.97, 0.98, 0.99],
  white: [1, 1, 1],
};
const CP1252 = new Map([
  [0x20ac, 0x80], [0x201a, 0x82], [0x192, 0x83], [0x201e, 0x84], [0x2026, 0x85],
  [0x2020, 0x86], [0x2021, 0x87], [0x2c6, 0x88], [0x2030, 0x89], [0x160, 0x8a],
  [0x2039, 0x8b], [0x152, 0x8c], [0x17d, 0x8e], [0x2018, 0x91], [0x2019, 0x92],
  [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
  [0x2dc, 0x98], [0x2122, 0x99], [0x161, 0x9a], [0x203a, 0x9b], [0x153, 0x9c],
  [0x17e, 0x9e], [0x178, 0x9f],
]);

function pdfBytes(value) {
  const bytes = [];
  for (const char of String(value || '').normalize('NFC')) {
    const code = char.codePointAt(0);
    const byte = code < 0x80 || (code >= 0xa0 && code <= 0xff) ? code : CP1252.get(code);
    bytes.push(byte && byte >= 0x20 && byte !== 0x7f ? byte : 0x3f);
  }
  return Buffer.from(bytes);
}

function pdfHex(value) {
  return pdfBytes(value).toString('hex').toUpperCase();
}

function colorCommand(color, stroke = false) {
  return `${color.map((part) => part.toFixed(3)).join(' ')} ${stroke ? 'RG' : 'rg'}`;
}

function textCommand(text, x, y, size, color = COLORS.text, bold = false) {
  return `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${colorCommand(color)} 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm <${pdfHex(text)}> Tj ET`;
}

function rectCommand(x, y, width, height, fill, stroke = null) {
  const commands = [];
  if (fill) commands.push(colorCommand(fill), `${x} ${y} ${width} ${height} re f`);
  if (stroke) commands.push(colorCommand(stroke, true), `${x} ${y} ${width} ${height} re S`);
  return commands.join('\n');
}

function wrapText(value, maxLength) {
  const words = String(value || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    if (word.length > maxLength) {
      if (line) lines.push(line);
      line = '';
      for (let index = 0; index < word.length; index += maxLength) lines.push(word.slice(index, index + maxLength));
      continue;
    }
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxLength && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function formatDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? 'Horário não disponível' : new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short',
  }).format(date);
}

function startPage(pageNumber, companyName, reportDate, businessType) {
  const commands = [];
  const reportTitle = businessType === 'services' ? 'RELATÓRIO DIÁRIO DE SERVIÇOS' : 'RELATÓRIO DIÁRIO DE VENDAS';
  if (pageNumber === 1) {
    commands.push(rectCommand(0, PAGE_HEIGHT - 135, PAGE_WIDTH, 135, COLORS.navy));
    commands.push(rectCommand(0, PAGE_HEIGHT - 139, PAGE_WIDTH, 4, COLORS.gold));
    commands.push(textCommand(reportTitle, MARGIN, 790, 18, COLORS.white, true));
    commands.push(textCommand(String(companyName || 'Empresa').slice(0, 80), MARGIN, 766, 10, [0.86, 0.89, 0.94]));
    commands.push(textCommand(`Período: ${reportDate} · Horário de Brasília`, MARGIN, 744, 9, [0.86, 0.89, 0.94]));
  } else {
    commands.push(rectCommand(0, PAGE_HEIGHT - 64, PAGE_WIDTH, 64, COLORS.navy));
    commands.push(rectCommand(0, PAGE_HEIGHT - 68, PAGE_WIDTH, 4, COLORS.gold));
    commands.push(textCommand(`${reportTitle} · ${reportDate}`, MARGIN, 800, 12, COLORS.white, true));
    commands.push(textCommand(String(companyName || 'Empresa').slice(0, 80), MARGIN, 780, 9, [0.86, 0.89, 0.94]));
  }
  commands.push(textCommand(`Página ${pageNumber}`, PAGE_WIDTH - 72, 22, 8, COLORS.muted));
  return commands;
}

function addMetrics(commands, metrics, businessType) {
  const cards = businessType === 'services'
    ? [['Conversas', metrics.conversations], ['Agendamentos', metrics.appointments]]
    : [['Conversas', metrics.conversations], ['Pedidos', metrics.orders], ['Pedidos finalizados', metrics.finalizedOrders]];
  const gap = 10;
  const width = (CONTENT_WIDTH - gap * (cards.length - 1)) / cards.length;
  const y = 620;
  cards.forEach(([label, value], index) => {
    const x = MARGIN + (width + gap) * index;
    commands.push(rectCommand(x, y, width, 70, COLORS.card, COLORS.line));
    commands.push(textCommand(label, x + 9, y + 46, 7.5, COLORS.muted));
    commands.push(textCommand(String(value), x + 9, y + 20, 12, COLORS.navy, true));
  });
  commands.push(textCommand(businessType === 'services' ? 'Atendimentos e agendamentos' : 'Conversas e resultados de vendas', MARGIN, 599, 13, COLORS.navy, true));
}

function conversationCardHeight(conversation) {
  const summaryLines = wrapText(conversation.summary || 'Não houve mensagens suficientes para resumir esta conversa.', 100).slice(0, 3);
  const observationLines = wrapText(conversation.observation || 'Nenhuma observação registrada no período.', 100).slice(0, 2);
  return 54 + (2 + summaryLines.length + observationLines.length) * 10;
}

function addConversation(commands, conversation, y, businessType) {
  const summaryLines = wrapText(conversation.summary || 'Não houve mensagens suficientes para resumir esta conversa.', 100).slice(0, 3);
  const observationLines = wrapText(conversation.observation || 'Nenhuma observação registrada no período.', 100).slice(0, 2);
  const height = conversationCardHeight(conversation);
  const bottom = y - height;
  commands.push(rectCommand(MARGIN, bottom, CONTENT_WIDTH, height - 6, COLORS.card, COLORS.line));
  const title = `${conversation.name || 'Nome não identificado'} · ${conversation.phone || 'Telefone não identificado'}`;
  commands.push(textCommand(title.slice(0, 100), MARGIN + 11, y - 18, 9, COLORS.navy, true));
  commands.push(textCommand(`${conversation.channel || 'Atendimento'} · Último atendimento: ${formatDate(conversation.lastAttendedAt)}`, MARGIN + 11, y - 34, 7.5, COLORS.muted));
  let lineY = y - 49;
  commands.push(textCommand('Resumo da conversa:', MARGIN + 11, lineY, 7.5, COLORS.navy, true));
  lineY -= 10;
  for (const line of summaryLines) {
    commands.push(textCommand(line, MARGIN + 11, lineY, 7.5));
    lineY -= 10;
  }
  const observationTitle = businessType === 'services' ? 'Observação de serviço:' : 'Observação de venda:';
  commands.push(textCommand(observationTitle, MARGIN + 11, lineY, 7.5, COLORS.navy, true));
  lineY -= 10;
  for (const line of observationLines) {
    commands.push(textCommand(line, MARGIN + 11, lineY, 7.5));
    lineY -= 10;
  }
  return bottom - 8;
}

export function buildDailyReportPdf({ companyName, reportDate, businessType = 'products', conversations = [], metrics }) {
  const isServiceReport = businessType === 'services';
  const normalizedMetrics = metrics || (isServiceReport
    ? {
      conversations: conversations.length,
      appointments: conversations.reduce((total, item) => total + (item.appointments || []).filter((appointment) => appointment.status === 'booked').length, 0),
    }
    : {
      conversations: conversations.length,
      orders: conversations.reduce((total, item) => total + (item.orders || []).length, 0),
      finalizedOrders: conversations.reduce((total, item) => total + (item.orders || []).filter((order) => order.finalized).length, 0),
    });
  const pageContents = [];
  let pageNumber = 1;
  let commands = startPage(pageNumber, companyName, reportDate, businessType);
  addMetrics(commands, normalizedMetrics, businessType);
  let cursor = 578;
  if (!conversations.length) {
    commands.push(textCommand(
      isServiceReport ? 'Nenhum atendimento ou agendamento foi registrado no período.' : 'Nenhuma conversa de venda foi atendida no período.',
      MARGIN, cursor, 9, COLORS.muted,
    ));
  } else {
    for (const conversation of conversations) {
      const estimatedHeight = conversationCardHeight(conversation);
      if (cursor - estimatedHeight < 48) {
        pageContents.push(commands.join('\n'));
        pageNumber += 1;
        commands = startPage(pageNumber, companyName, reportDate, businessType);
        cursor = 770;
      }
      cursor = addConversation(commands, conversation, cursor, businessType);
    }
  }
  pageContents.push(commands.join('\n'));

  const totalPages = pageContents.length;
  const objects = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageContents.map((_, index) => `${5 + index * 2} 0 R`).join(' ')}] /Count ${totalPages} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  pageContents.forEach((content, index) => {
    const pageId = 5 + index * 2;
    const streamId = pageId + 1;
    const stream = Buffer.from(content, 'latin1');
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamId} 0 R >>`;
    objects[streamId] = Buffer.concat([
      Buffer.from(`<< /Length ${stream.length} >>\nstream\n`, 'latin1'),
      stream,
      Buffer.from('\nendstream', 'latin1'),
    ]);
  });

  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const offsets = [0];
  let offset = chunks[0].length;
  for (let id = 1; id < objects.length; id += 1) {
    const body = Buffer.isBuffer(objects[id]) ? objects[id] : Buffer.from(objects[id], 'latin1');
    const object = Buffer.concat([Buffer.from(`${id} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
    offsets[id] = offset;
    chunks.push(object);
    offset += object.length;
  }
  const xrefOffset = offset;
  const xref = [`xref\n0 ${objects.length}\n`, '0000000000 65535 f \n'];
  for (let id = 1; id < objects.length; id += 1) xref.push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  xref.push(`trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  chunks.push(Buffer.from(xref.join(''), 'latin1'));
  return Buffer.concat(chunks);
}
