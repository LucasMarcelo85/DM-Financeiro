import { parseCsv } from './csv.js';

export function normalizeMarketingPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  return digits.length >= 12 && digits.length <= 15 ? digits : '';
}

function csvHeader(value) {
  return String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

export function parseMarketingContactCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('O CSV precisa conter cabeçalho e pelo menos um contato.');
  const headers = rows[0].map(csvHeader);
  const phoneIndex = headers.findIndex((header) => ['telefone', 'telefonemovel', 'telefonewhatsapp', 'tel', 'numero', 'numerotelefone', 'numerowhatsapp', 'number', 'numbers', 'phone', 'phonenumber', 'whatsapp', 'whatsappnumber', 'celular', 'fone', 'mobile', 'mobilephone'].includes(header));
  if (phoneIndex < 0) throw new Error('O CSV precisa ter uma coluna de telefone (ex.: telefone, número, phone ou whatsapp).');
  const nameIndex = headers.findIndex((header) => ['nome', 'name', 'contato', 'contact'].includes(header));
  const contacts = new Map();
  let invalid = 0;
  let duplicates = 0;
  for (const row of rows.slice(1)) {
    const phone = normalizeMarketingPhone(row[phoneIndex]);
    if (!phone) {
      invalid += 1;
      continue;
    }
    if (contacts.has(phone)) duplicates += 1;
    contacts.set(phone, { phone, name: nameIndex >= 0 ? String(row[nameIndex] || '').trim().slice(0, 120) : '' });
  }
  if (!contacts.size) throw new Error('Nenhum número válido foi encontrado no CSV.');
  return { contacts: [...contacts.values()], invalid, duplicates };
}

export function estimateScheduledMarketingEnd(count, minSeconds, maxSeconds, days, start, end, now = new Date()) {
  if (!count || !days.length) return null;
  const [startHour, startMinute] = start.split(':').map(Number);
  const [endHour, endMinute] = end.split(':').map(Number);
  const startAt = startHour * 60 + startMinute;
  const endAt = endHour * 60 + endMinute;
  const allowedDays = new Set(days);
  const partsAt = (date) => Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', weekday: 'short',
  }).formatToParts(date).map((part) => [part.type, part.value]));
  const weekdayNumber = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const within = (date) => {
    const parts = partsAt(date);
    const minute = Number(parts.hour) * 60 + Number(parts.minute);
    const day = weekdayNumber[parts.weekday];
    if (startAt < endAt) return allowedDays.has(day) && minute >= startAt && minute < endAt;
    return (allowedDays.has(day) && minute >= startAt) || (allowedDays.has((day + 6) % 7) && minute < endAt);
  };
  const nextAllowed = (date) => {
    if (within(date)) return date;
    const parts = partsAt(date);
    const firstDate = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
    for (let offset = 0; offset <= 7; offset += 1) {
      const calendarDate = new Date(firstDate);
      calendarDate.setUTCDate(calendarDate.getUTCDate() + offset);
      const dateString = `${calendarDate.getUTCFullYear()}-${String(calendarDate.getUTCMonth() + 1).padStart(2, '0')}-${String(calendarDate.getUTCDate()).padStart(2, '0')}`;
      const candidate = new Date(`${dateString}T${start}:00-03:00`);
      const day = weekdayNumber[partsAt(candidate).weekday];
      if (allowedDays.has(day) && candidate >= date) return candidate;
    }
    return date;
  };
  let cursor = nextAllowed(new Date(now));
  const delayMs = ((Number(minSeconds) + Number(maxSeconds)) / 2) * 1000;
  for (let i = 1; i < count; i += 1) cursor = nextAllowed(new Date(cursor.getTime() + delayMs));
  return cursor;
}
